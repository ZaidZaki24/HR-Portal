"""
Candidates routes.
"""
import json
import logging
import uuid
import threading
import time
import boto3
from fastapi import FastAPI, Depends, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core import config
from app.db import facade as db
from app.db import sqlserver
from app.infra.llm import provider as llm_mod
from app.core import security
from app.modules.agents import approvals
from app.core import access
from app.core import schemas
from app.infra.ocr import local as ocr_local
from app.core import preflight
from app.core import auth
from app.modules.jobs import service as jobs_mod
from app.modules.candidates import resume as resume_mod
from app.modules.interviews import service as interview_mod
from app.modules.integrity import service as integrity_mod
from app.modules.evaluation import ranking as ranking_mod
from app.modules.tenants import platform_admin
from app.infra.storage import media
from app.modules.candidates import service as crm_mod
from app.modules.candidates import applications
from app.infra.email import notifications
from app.modules.jobs import pipeline as pipeline_mod
from app.modules.analytics import service as analytics_mod
from app.modules.copilot import service as copilot_mod
from app.modules.workable import admin as wk_admin
from app.modules.tenants import service as tenants_mod
from app.modules.integrations import service as integrations_mod
from app.modules.agents import store as agents_store
from app.modules.agents import requisition as agent_requisition
from app.modules.agents import runtime as agent_runtime
from app.modules.interviews import pipeline as interview_pipeline
from app.modules.integrations import teams as teams
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from fastapi import APIRouter
from app.core.deps import (
    audit, rate_limit, is_staff, current_tenant, own_key, own_interview,
    norm_cnic, log, DEV_TENANT, DEV_CNICS, _sqs,
)

router = APIRouter()


# ═══ Consent + identity (face only) ════════════════════════════════════════
@router.post("/consent")
def consent(body: dict, me: dict = Depends(auth.current_candidate)):
    db.update(config.T_CANDIDATES,
              {"tenant_id": me["tenant_id"], "candidate_id": me["candidate_id"]},
              "SET consent = :c, consent_at = :t",
              {":c": to_dynamo(body.get("flags", {})), ":t": now_iso()})
    return {"recorded": True}


@router.post("/cv/upload-url")
def cv_upload_url(me: dict = Depends(auth.current_candidate)):
    key = f"tenants/{me['tenant_id']}/interviews/{me['candidate_id']}/cv/resume.pdf"
    return {"upload_url": media.presign_put(key, "application/pdf"), "cv_key": key}


@router.post("/cv/parse")
def cv_parse(body: dict, me: dict = Depends(auth.current_candidate)):
    job = jobs_mod.get_job(me["tenant_id"], me["job_id"]) or {}
    cv_key = own_key(me, body.get("cv_key"), kind="cv")
    profile = resume_mod.parse(me["tenant_id"], me["candidate_id"], job, cv_key)
    return profile


@router.get("/candidates")
def list_candidates(me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    """
    Candidates, each carrying their real assessment outcome.

    The list previously returned the bare application row, so the UI had no
    score, recommendation or risk to show — and filled the gaps with defaults
    that looked like findings: every candidate read "Low risk", "Pending",
    "Job match 0%". Those are now the actual numbers where an evaluation
    exists, and absent where it does not.
    """
    tenant = current_tenant(me, x_tenant_id)
    rows = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
    if not rows:
        return []

    profiles = {p["candidate_id"]: p for p in
                (from_dynamo(x) for x in db.tenant_query(config.T_PROFILES, tenant))}
    jobs = {j["job_id"]: j for j in
            db.project(config.T_JOBS, tenant, ["job_id", "title"])}

    # Newest evaluation per candidate. Projected: a result document holds the
    # whole evaluation payload, and four of them were 112KB — several seconds
    # across the tunnel to display six numbers per row.
    latest = {}
    for r in db.project(config.T_RESULTS, tenant,
                        ["candidate_id", "evaluated_at", "overall_score",
                         "recommendation", "integrity_score",
                         "integrity_flag_level", "task_score"]):
        cid = r.get("candidate_id")
        if not cid:
            continue
        prev = latest.get(cid)
        if not prev or str(r.get("evaluated_at", "")) > str(prev.get("evaluated_at", "")):
            latest[cid] = r

    intvs = {}
    for i in db.project(config.T_INTERVIEWS, tenant,
                        ["candidate_id", "status", "started_at"]):
        cid = i.get("candidate_id")
        if cid:
            intvs.setdefault(cid, []).append(i)

    # Prior-application history: link a person's applications across roles (by CNIC,
    # else email) so a reapplying candidate carries their past outcomes. We flag
    # anyone who was evaluated on an EARLIER role but never reached the shortlist.
    from app.modules.talent_acquisition import pipeline as ta_pipeline
    SHORTLISTED_PLUS = {"SHORTLIST", "INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2", "OFFER", "HIRED"}

    def _person_key(c):
        return (c.get("cnic") or "").strip() or (c.get("email") or c.get("account_email") or "").strip().lower()

    def _evaluated(c):
        cid = c.get("candidate_id")
        return (c.get("screening_score") is not None) or bool(latest.get(cid)) or bool(intvs.get(cid))

    by_person: dict = {}
    for c in rows:
        k = _person_key(c)
        if k:
            by_person.setdefault(k, []).append(c)

    out = []
    for c in rows:
        cid = c.get("candidate_id")
        prof = profiles.get(cid, {})
        res = latest.get(cid, {})
        mine = intvs.get(cid, [])
        # Earlier applications by the same person (strictly before this one).
        siblings = by_person.get(_person_key(c), [])
        prior = [s for s in siblings if s.get("candidate_id") != cid
                 and str(s.get("created_at") or "") < str(c.get("created_at") or "")]
        prev_eval_not_shortlisted = any(
            _evaluated(s) and ta_pipeline.derive_stage(s) not in SHORTLISTED_PLUS for s in prior)
        out.append({
            **c,
            "job_title": (jobs.get(c.get("job_id")) or {}).get("title"),
            "headline": c.get("headline") or prof.get("headline"),
            "skills": prof.get("skills") or [],
            "experience_years": prof.get("years_experience"),
            "education": prof.get("education"),
            # Only present when an evaluation actually ran. Coerced because a
            # projected JSON scalar comes back as text and the UI does maths.
            "overall_score": interview_mod._num(res.get("overall_score")),
            "recommendation": res.get("recommendation"),
            "integrity_score": interview_mod._num(res.get("integrity_score")),
            "integrity_flag_level": res.get("integrity_flag_level"),
            "task_score": interview_mod._num(res.get("task_score")),
            "evaluated_at": res.get("evaluated_at"),
            # Where they are in the hiring pipeline (the same rule the board uses).
            "pipeline_stage": ta_pipeline.derive_stage(c),
            "interview_count": len(mine),
            "interview_status": (sorted(mine, key=lambda x: str(x.get("started_at", "")))[-1]
                                 .get("status") if mine else None),
            # Reapplication history (P5) — drives the "Reapplied" / "Prev. evaluated" flags.
            "prior_applications": len(prior),
            "previously_evaluated_not_shortlisted": prev_eval_not_shortlisted,
        })
    return out


# ═══ Staff: CRM ════════════════════════════════════════════════════════════
@router.get("/candidates/{candidate_id}")
def get_candidate(candidate_id: str, me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    """
    The full application record + the role they applied to + their interviews.
    Note the assessment profile (skills/projects) is a separate record — only
    that one is ever shown to the model.
    """
    tenant = current_tenant(me, x_tenant_id)
    cand = crm_mod.get_candidate(tenant, candidate_id)
    if not cand:
        raise HTTPException(status_code=404, detail="Candidate not found")

    out = applications.with_documents(tenant, cand)
    out["job"] = jobs_mod.get_job(tenant, cand.get("job_id")) or {}
    out["profile"] = from_dynamo(db.tenant_get(
        config.T_PROFILES, tenant, "candidate_id", candidate_id)) or {}
    out["interviews"] = [
        i for i in interview_mod.list_for_tenant(tenant)
        if i.get("candidate_id") == candidate_id
    ]
    # The round-2 MS Teams panel interview + its evaluation, for the Panel tab.
    out["panel_interview"] = interview_mod.panel_interview_summary(tenant, candidate_id)
    # Every role this person applied to, not just this application row. Only
    # candidates who came through the careers site have a CNIC; anyone invited
    # by email has none, and DynamoDB rejects an empty string as a key value —
    # which made the whole candidate page 500 for every invited candidate.
    from app.modules.talent_acquisition import pipeline as ta_pipeline
    SHORTLISTED_PLUS = {"SHORTLIST", "INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2", "OFFER", "HIRED"}
    cnic = (cand.get("cnic") or "").strip()
    if cnic:
        sib_rows = [r for r in (from_dynamo(x) for x in db.query_index(
            config.T_CANDIDATES, "cnic-index", "cnic", cnic)) if r.get("tenant_id") == tenant]
    else:
        sib_rows = [cand]
    apps = []
    for r in sib_rows:
        stage = ta_pipeline.derive_stage(r)
        shortlisted = stage in SHORTLISTED_PLUS
        evaluated = (r.get("screening_score") is not None) or str(r.get("status") or "").upper() == "REJECTED"
        apps.append({
            "candidate_id": r["candidate_id"], "job_id": r.get("job_id"),
            "job_title": (jobs_mod.get_job(tenant, r.get("job_id")) or {}).get("title"),
            "status": r.get("status"), "stage": stage, "shortlisted": shortlisted,
            "applied_at": (r.get("created_at") or "")[:10]})
    apps.sort(key=lambda a: a.get("applied_at") or "", reverse=True)
    out["applications"] = apps
    # Flag a reapplying candidate who was evaluated on an EARLIER role but not shortlisted.
    prior = [r for r in sib_rows if r.get("candidate_id") != candidate_id
             and str(r.get("created_at") or "") < str(cand.get("created_at") or "")]
    out["prior_applications"] = len(prior)
    out["previously_evaluated_not_shortlisted"] = any(
        ((r.get("screening_score") is not None) or str(r.get("status") or "").upper() == "REJECTED")
        and ta_pipeline.derive_stage(r) not in SHORTLISTED_PLUS for r in prior)
    return out


@router.put("/candidates/{candidate_id}")
def update_candidate(candidate_id: str, body: dict, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    """Full application update (merge). Stage/status-only patches still work."""
    tenant = current_tenant(me, x_tenant_id)
    if set(body) <= {"status", "stage", "tags"}:
        return crm_mod.update_candidate(tenant, candidate_id, body)
    try:
        return applications.update(tenant, candidate_id, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/candidates")
def create_candidate(body: dict, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    """
    Add a person to the interview system by hand.

    `send_invite` issues the interview link in the same call — a recruiter
    adding a referral wants them invited, and making that a second trip is how
    candidates end up sitting in the system uninvited.
    """
    tenant = current_tenant(me, x_tenant_id)
    try:
        cand = crm_mod.create_candidate(tenant, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    out = {"candidate": cand}
    if body.get("send_invite"):
        token = auth.create_invite_token(tenant, cand["job_id"], cand["email"])
        out["invite_link"] = f"/start/{token}"
        out["invite_token"] = token
        try:
            job = jobs_mod.get_job(tenant, cand["job_id"]) or {}
            notifications.send_invite_email(
                tenant, cand["candidate_id"], cand["email"], out["invite_link"],
                job.get("title", "the role"), config.PUBLIC_APP_BASE_URL)
            out["invite_emailed"] = True
        except Exception as exc:  # noqa: BLE001 — the link still works if mail fails
            log.warning("invite email failed for %s: %s", cand["email"], exc)
            out["invite_emailed"] = False
    return out


@router.post("/candidates/{candidate_id}/note")
def add_note(candidate_id: str, body: dict, me: dict = Depends(auth.current_staff),
             x_tenant_id: str | None = Header(default=None)):
    return crm_mod.add_note(current_tenant(me, x_tenant_id), candidate_id,
                            me.get("sub", "staff"), body.get("text", ""))


@router.get("/candidates/{candidate_id}/timeline")
def candidate_timeline(candidate_id: str, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    return crm_mod.timeline(current_tenant(me, x_tenant_id), candidate_id)


@router.post("/candidates/{candidate_id}/message")
def message_candidate(candidate_id: str, body: dict, me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    return crm_mod.message(current_tenant(me, x_tenant_id), candidate_id,
                           body.get("channel", "email"), body.get("body", ""),
                           body.get("subject", "Update on your application"))


@router.post("/candidates/{candidate_id}/advance")
def advance_candidate(candidate_id: str, body: dict, me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    return pipeline_mod.advance(current_tenant(me, x_tenant_id), candidate_id, body["stage"])
