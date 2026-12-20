"""
Workable routes.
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


# ═══ Workable data (read model over AI_Hiring) ═════════════════════════════
# Everything here reads SQL Server, never Workable's API — the extract already
# ran. Staff-only: this is 1.58M real people's contact details.

@router.get("/workable/overview")
def wk_overview(me: dict = Depends(auth.current_staff)):
    return wk_admin.overview()


@router.get("/workable/candidates")
def wk_candidates(request: Request, page: int = 1, size: int = 50,
                  sort: str = "created_at", direction: str = "desc",
                  me: dict = Depends(auth.current_staff)):
    """
    Filtered candidate search.

    Filters arrive as arbitrary query params and are matched against the
    declared FILTERS list, so adding a filter is a one-line change in
    workable_admin rather than a new signature here.
    """
    reserved = {"page", "size", "sort", "direction"}
    filters = {k: v for k, v in request.query_params.items()
               if k not in reserved and v not in ("", None)}
    return wk_admin.candidates(filters=filters, page=page, size=size,
                               sort=sort, direction=direction)


@router.get("/workable/candidates-facets")
def wk_candidate_facets(me: dict = Depends(auth.current_staff)):
    """Dropdown options with counts, derived from the data itself."""
    return wk_admin.facets()


@router.get("/workable/candidates-summary")
def wk_candidate_summary(request: Request, me: dict = Depends(auth.current_staff)):
    reserved = {"page", "size", "sort", "direction"}
    filters = {k: v for k, v in request.query_params.items()
               if k not in reserved and v not in ("", None)}
    return wk_admin.summary(filters)


@router.get("/workable/candidates/{candidate_id}")
def wk_candidate_360(candidate_id: str, me: dict = Depends(auth.current_staff)):
    return wk_admin.candidate_360(candidate_id=candidate_id)


@router.post("/workable/match-roles")
def wk_match_roles(body: dict, me: dict = Depends(auth.current_staff)):
    """Archive history for a set of role titles — used to enrich the jobs list."""
    return wk_admin.match_roles(body.get("titles") or [])


@router.get("/workable/jobs")
def wk_jobs(me: dict = Depends(auth.current_staff)):
    return wk_admin.jobs()


@router.get("/workable/jobs/{shortcode}")
def wk_job_detail(shortcode: str, me: dict = Depends(auth.current_staff)):
    return wk_admin.job_detail(shortcode)


@router.get("/workable/pipeline")
def wk_pipeline(me: dict = Depends(auth.current_staff)):
    return wk_admin.pipeline()


@router.get("/workable/members")
def wk_members(me: dict = Depends(auth.current_staff)):
    return wk_admin.members()


@router.get("/workable/events")
def wk_events(page: int = 1, size: int = 50, kind: str = "",
              me: dict = Depends(auth.current_staff)):
    return wk_admin.events(page=page, size=size, kind=kind)


@router.get("/workable/settings")
def wk_settings(me: dict = Depends(auth.current_staff)):
    return wk_admin.settings()


@router.get("/workable/analytics")
def wk_analytics(job: str = "", year: int | None = None,
                 me: dict = Depends(auth.current_staff)):
    """Every chart the analytics screen needs, in one round trip."""
    return {
        "funnel": wk_admin.funnel(job=job, year=year),
        "sources": wk_admin.source_effectiveness(),
        "time_to_hire": wk_admin.time_to_hire(),
        "rejections": wk_admin.rejections(),
        "trend": wk_admin.hiring_trend(),
        "recruiters": wk_admin.recruiter_activity(),
    }


@router.get("/workable/talent/silver-medallists")
def wk_silver(limit: int = 100, since_year: int = 2022,
              me: dict = Depends(auth.current_staff)):
    return wk_admin.silver_medallists(limit=limit, since_year=since_year)


@router.get("/workable/talent/repeat-applicants")
def wk_repeat(limit: int = 100, me: dict = Depends(auth.current_staff)):
    return wk_admin.repeat_applicants(limit=limit)


@router.get("/workable/talent/search")
def wk_talent_search(title: str = "", stage_kind: str = "", since_year: int = 2020,
                     limit: int = 100, me: dict = Depends(auth.current_staff)):
    return wk_admin.talent_search(title=title, stage_kind=stage_kind,
                                  since_year=since_year, limit=limit)


@router.get("/workable/insights/ai-vs-outcome")
def wk_ai_vs_outcome(me: dict = Depends(auth.current_staff)):
    return wk_admin.ai_vs_outcome()


@router.get("/workable/invite-pool")
def wk_invite_pool(job_title: str = "", stage_kind: str = "", since_year: int = 2021,
                   limit: int = 200, me: dict = Depends(auth.current_staff)):
    """Archive candidates who could be invited to an AI interview for a role."""
    return {
        "summary": wk_admin.pool_summary(job_title, since_year),
        "rows": wk_admin.invite_pool(job_title=job_title, stage_kind=stage_kind,
                                     since_year=since_year, limit=limit),
    }


@router.post("/workable/invite-to-interview")
def wk_invite_to_interview(body: dict, me: dict = Depends(auth.current_staff),
                           x_tenant_id: str | None = Header(default=None)):
    """
    Bring archive candidates into the AI interview pipeline.

    Each selected person becomes a real candidate record against the chosen
    job and is issued an interview invite. This is what makes ten years of
    history usable: without it the archive is a report, not a source of
    candidates.

    Failures are per-person and reported rather than aborting the batch — one
    bad email address should not stop the other forty-nine invitations.
    """
    tenant = current_tenant(me, x_tenant_id)
    job_id = body.get("job_id")
    people = body.get("candidates") or []
    if not job_id:
        raise HTTPException(status_code=400, detail="job_id is required")
    if not people:
        raise HTTPException(status_code=400, detail="No candidates selected")

    job = jobs_mod.get_job(tenant, job_id) or {}
    invited, failed = [], []
    for p in people[:200]:
        email = (p.get("email") or "").strip()
        if not email:
            failed.append({"name": p.get("name"), "reason": "no email on record"})
            continue
        try:
            cand = crm_mod.create_candidate(tenant, {
                "name": p.get("name") or email, "email": email,
                "phone": p.get("phone") or "", "job_id": job_id,
                "headline": p.get("headline") or p.get("job_title") or "",
                "source": f"Workable archive · {p.get('job_title') or 'previous application'}",
            })
            token = auth.create_invite_token(tenant, job_id, email)
            link = f"/start/{token}"
            emailed = False
            if body.get("send_email", True):
                try:
                    notifications.send_invite_email(
                        tenant, cand["candidate_id"], email, link,
                        job.get("title", "the role"), config.PUBLIC_APP_BASE_URL)
                    emailed = True
                except Exception as exc:  # noqa: BLE001
                    log.warning("archive invite email failed for %s: %s", email, exc)
            invited.append({"candidate_id": cand["candidate_id"], "name": cand["name"],
                            "email": email, "invite_link": link, "emailed": emailed})
        except Exception as exc:  # noqa: BLE001 — one failure must not stop the batch
            failed.append({"name": p.get("name"), "email": email, "reason": str(exc)[:160]})

    return {"invited": len(invited), "failed": len(failed),
            "rows": invited, "failures": failed}


@router.get("/workable/sync-health")
def wk_sync_health(me: dict = Depends(auth.current_staff)):
    return wk_admin.sync_health()


@router.post("/workable/rebuild-flat")
def wk_rebuild_flat(me: dict = Depends(auth.current_staff)):
    """
    Rebuild the flattened candidate projection.

    Minutes over 1.58M rows, so it is an explicit action rather than something
    a page load can trigger.
    """
    return {"rows": wk_admin.rebuild_flat()}
