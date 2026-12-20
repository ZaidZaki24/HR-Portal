"""
Talent Acquisition routes.

Staff (authenticated):
    POST /ta/requisitions              raise a requisition (emails the POCs)
    GET  /ta/requisitions              list
    GET  /ta/requisitions/{id}         one requisition (with approval + posting)
    POST /ta/requisitions/{id}/resend  re-send pending approval emails
    GET  /ta/postings                  requisitions that went live (+ applicants)
    GET  /ta/postings/{job_id}/applicants

Public (no auth — reached from an email link or the LinkedIn redirect):
    GET  /ta/approve/{token}           a POC approves (returns a confirmation page)
    GET  /ta/reject/{token}            a POC rejects
    GET  /public/jobs/{job_id}         job detail for the apply page
    POST /public/apply                 an applicant applies → status APPLIED
"""
import html as _html
import logging
import hmac
import re

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response

from app.core import config
from app.core import security
from app.core import auth
from app.db import facade as db
from app.core.deps import current_tenant, rate_limit, DEV_TENANT
from app.modules.talent_acquisition import service as ta
from app.modules.talent_acquisition import scope
from app.modules.activity import service as activity
from app.modules.talent_acquisition import chat as ta_chat
from app.modules.talent_acquisition import careers
from app.modules.talent_acquisition import pipeline as ta_pipeline
from app.modules.talent_acquisition import culture_quotient as cq
from app.modules.talent_acquisition import cq_admin
from app.modules.talent_acquisition import moxiv as moxiv_mod
from app.modules.talent_acquisition import linkedin_feed as linkedin_feed_mod
from app.modules.jobs import service as jobs_mod
from app.modules.agents import runtime as agent_runtime
from app.modules.agents import store as agents_store
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.ta.router")
router = APIRouter()


# ═══ Staff: requisitions ════════════════════════════════════════════════════
@router.post("/ta/requisitions")
def create_requisition(body: dict, request: Request,
                       me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    body = dict(body or {})
    body.setdefault("created_by", me.get("sub", "staff"))
    if scope.is_scoped(me):
        # A manager's own requisition: they own it, whatever they typed.
        body["owner_email"] = me.get("email")
        body["created_by"] = me.get("email")
        if not str(body.get("hiring_manager") or "").strip():
            body["hiring_manager"] = me.get("name") or me.get("email")
    try:
        req = ta.create_requisition(tenant, body, base_url=config.PUBLIC_API_BASE_URL)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "requisition_raised",
                        f"Raised the requisition for {req.get('job_title')} "
                        f"and sent it to {len(req.get('approvers') or [])} approver(s)",
                        requisition=req)
    return req


@router.get("/ta/requisitions")
def list_requisitions(me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    return {"requisitions": scope.visible_requisitions(me, current_tenant(me, x_tenant_id))}


# ── Conversational requisition builder (Alex chat) ──────────────────────────────
@router.post("/ta/requisition-chat")
def requisition_chat(body: dict, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    b = dict(body or {})
    return ta_chat.requisition_chat(tenant, b.get("messages") or [], b.get("slots") or {})


@router.post("/ta/requisitions/{requisition_id}/jd/edit")
def edit_jd(requisition_id: str, body: dict, me: dict = Depends(auth.current_staff),
            x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    try:
        return ta_chat.edit_jd(tenant, requisition_id, (body or {}).get("instruction") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/ta/requisitions/{requisition_id}")
def get_requisition(requisition_id: str, me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    req = ta.get_requisition(tenant, requisition_id)
    if not req:
        raise HTTPException(status_code=404, detail="Requisition not found")
    if req.get("job_id"):
        req["job"] = jobs_mod.get_job(tenant, req["job_id"]) or {}
        req["applicants"] = ta.applicants_for_job(tenant, req["job_id"])
    # Internal-first: attach the ranked internal candidates so the requisition
    # screen can present internal talent before the role is posted externally.
    try:
        from app.modules.marketplace import service as marketplace
        req["internal_talent"] = marketplace.matches_for_requisition(tenant, req)
    except Exception as exc:  # noqa: BLE001 — never fail the requisition view on this
        log.warning("internal talent lookup failed for %s: %s", requisition_id, exc)
        req["internal_talent"] = {"opportunity_id": None, "matches": [], "match_count": 0}
    return req


@router.post("/ta/requisitions/{requisition_id}/resend")
def resend_approvals(requisition_id: str, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    req = ta.get_requisition(tenant, requisition_id)
    if not req:
        raise HTTPException(status_code=404, detail="Requisition not found")
    ta.send_approval_emails(tenant, req, base_url=config.PUBLIC_API_BASE_URL)
    return {"ok": True}


@router.post("/ta/requisitions/{requisition_id}/approve")
def approve_requisition(requisition_id: str, me: dict = Depends(auth.current_staff),
                        x_tenant_id: str | None = Header(default=None)):
    """Single approval of the requisition + its JD → the Job Posting Agent posts it."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        ta.approve_requisition(tenant, requisition_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    try:
        agents_store.ensure_defaults(tenant)
        agent_runtime.run_agent_once(
            tenant, agents_store.agent_id_for(agents_store.KIND_JOB_POSTING))
    except Exception as exc:  # noqa: BLE001
        log.warning("job-posting run failed: %s", exc)
    return ta.get_requisition(tenant, requisition_id)


@router.post("/ta/requisitions/{requisition_id}/post")
def formulate_jd(requisition_id: str, body: dict,
                 me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    """After approval: save job details + TVD inputs and DRAFT the JD (per the JD
    template). The JD must be approved (jd/approve) before it publishes."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return ta.generate_jd(tenant, requisition_id, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.put("/ta/requisitions/{requisition_id}/jd")
def edit_jd(requisition_id: str, body: dict, me: dict = Depends(auth.current_staff),
            x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    try:
        return ta.save_jd(tenant, requisition_id, body.get("jd") or body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/ta/requisitions/{requisition_id}/jd/regenerate")
def regenerate_jd(requisition_id: str, me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    """Re-draft the AI JD and re-send it to approvers by email."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return ta.regenerate_jd(tenant, requisition_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/ta/requisitions/{requisition_id}/jd/approve")
def approve_jd(requisition_id: str, me: dict = Depends(auth.current_staff),
               x_tenant_id: str | None = Header(default=None)):
    """Human-in-the-loop approves the JD → the Job Posting Agent publishes."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        ta.approve_jd(tenant, requisition_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    try:
        agents_store.ensure_defaults(tenant)
        agent_runtime.run_agent_once(
            tenant, agents_store.agent_id_for(agents_store.KIND_JOB_POSTING))
    except Exception as exc:  # noqa: BLE001
        log.warning("job-posting run failed: %s", exc)
    return ta.get_requisition(tenant, requisition_id)


# ═══ Org directory (real HRBP / Recruiter / Stream Head per division) ═══════
@router.get("/ta/directory")
def ta_directory(me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    from app.modules.talent_acquisition import directory as org
    return {"divisions": [{"division": d, **org.for_division(d)} for d in org.divisions()]}


# ═══ Resignations (PeopleHub trigger → accept → route TM/TA) ════════════════
@router.post("/ta/resignations")
def create_resignation(body: dict, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    """Manual PeopleHub-style resignation alert (until PeopleHub is integrated)."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return ta.create_resignation_alert(tenant, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/ta/resignations")
def list_resignations(me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    rows = ta.list_resignations(current_tenant(me, x_tenant_id))
    if scope.is_scoped(me):
        mine = scope.viewer_emails(me)
        rows = [r for r in rows if (r.get("line_manager_email") or "").lower() in mine]
    return {"resignations": rows}


@router.get("/ta/resignations/{resignation_id}")
def get_resignation(resignation_id: str, me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    res = ta.get_resignation(tenant, resignation_id)
    if not res:
        raise HTTPException(status_code=404, detail="Resignation not found")
    if res.get("requisition_id"):
        res["requisition"] = ta.get_requisition(tenant, res["requisition_id"])
    return res


@router.post("/ta/resignations/{resignation_id}/accept")
def accept_resignation(resignation_id: str, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    """HRBP/Recruiter accepts the resignation → emails the Line Manager the
    TM/TA decision email."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return ta.accept_resignation(tenant, resignation_id, me.get("sub", "staff"),
                                     base_url=config.PUBLIC_API_BASE_URL)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/ta/resignations/route/{token}")
def route_resignation_confirm(token: str):
    """Public: the Line Manager clicked a TM/TA button in their email. Shows a
    button; nothing is recorded until it is pressed (see _confirm_page)."""
    try:
        res = ta.peek_resignation_token(token)
    except ValueError as exc:
        return _decision_page("Link invalid", str(exc), ok=False)
    route = "Talent Management" if res.get("route") == ta.ROUTE_TM else "Talent Acquisition"
    return _confirm_page(
        f"Choose {route}?",
        f"Confirm that {res.get('employee_name') or 'this'}'s position should go to {route}.",
        f"Confirm {route}")


@router.post("/ta/resignations/route/{token}")
def route_resignation(token: str, request: Request):
    """Public: the Line Manager confirmed their TM/TA choice."""
    rate_limit(request, "email-decision", config.RL_PUBLIC_POST)
    try:
        res = ta.route_resignation_by_token(token)
    except ValueError as exc:
        return _decision_page("Link invalid", str(exc), ok=False)
    if res.get("route") == ta.ROUTE_TM:
        return _decision_page(
            "Talent Management initiated",
            f"You chose Talent Management for {res.get('employee_name')}'s position. "
            "The internal talent-movement / succession workflow will take it from here.")
    return _decision_page(
        "Talent Acquisition initiated",
        f"You chose Talent Acquisition for {res.get('employee_name')}'s position. "
        "HR will now raise the hiring requisition in the system.")


# ═══ Employee self-service resignation (the PeopleHub-style form) ═══════════════
@router.get("/me/resignation/profile")
def my_resignation_profile(me: dict = Depends(auth.current_person)):
    """Prefill the resignation form from the directory where possible; the
    employee can edit/complete anything the directory doesn't carry."""
    email = (me.get("email") or "").strip().lower()
    prof = {"employee_name": me.get("name") or "", "employee_email": email}
    try:
        from app.modules.integrations import org_directory as org
        d = org.lookup(email) or {}
        if d:
            prof.update({
                "employee_name": d.get("name") or prof["employee_name"],
                "designation": d.get("job_title") or "",
                "department": d.get("department") or "",
                "location": d.get("location") or "",
                "line_manager_name": (d.get("manager") or {}).get("name") or "",
                "line_manager_email": (d.get("manager") or {}).get("email") or "",
            })
    except Exception as exc:  # noqa: BLE001 — directory is best-effort for prefill
        log.info("resignation prefill: directory lookup failed for %s: %s", email, exc)
    return prof


@router.post("/me/resignation")
def submit_my_resignation(body: dict, request: Request,
                          me: dict = Depends(auth.current_person),
                          x_tenant_id: str | None = Header(default=None)):
    """An employee submits their own resignation. Enters the same HR
    alert→accept→route pipeline as a PeopleHub trigger."""
    rate_limit(request, "my-resignation", config.RL_PUBLIC_POST)
    tenant = current_tenant(me, x_tenant_id)
    payload = dict(body or {})
    email = (me.get("email") or "").strip().lower()
    payload["submitted_by"] = email
    payload["employee_email"] = payload.get("employee_email") or email
    payload["employee_name"] = payload.get("employee_name") or me.get("name") or email.split("@")[0]
    payload["source"] = "Employee self-service"
    try:
        return ta.create_resignation_alert(tenant, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/me/resignations")
def my_resignations(me: dict = Depends(auth.current_person),
                    x_tenant_id: str | None = Header(default=None)):
    return {"resignations": ta.my_resignations(current_tenant(me, x_tenant_id),
                                               me.get("email"))}


# ═══ Staff: postings + applicants ═══════════════════════════════════════════
@router.get("/ta/postings")
def list_postings(me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    out = []
    for r in scope.visible_requisitions(me, tenant):
        if r.get("status") != ta.POSTED or not r.get("job_id"):
            continue
        applicants = ta.applicants_for_job(tenant, r["job_id"])
        out.append({
            "requisition_id": r["requisition_id"],
            "job_id": r["job_id"],
            "job_title": r["job_title"],
            "location": r.get("location"),
            "apply_url": r.get("apply_url"),
            "posted_at": r.get("posted_at"),
            "posted_channels": r.get("posted_channels", []),
            "applicant_count": len(applicants),
        })
    return {"postings": out}


@router.get("/ta/postings/{job_id}/applicants")
def posting_applicants(job_id: str, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    return {"applicants": ta.applicants_for_job(tenant, job_id)}


# ═══ Hiring pipeline board (per job) ════════════════════════════════════════
@router.get("/ta/jobs/{job_id}/pipeline")
def job_pipeline(job_id: str, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    return ta_pipeline.board(tenant, job_id)


@router.post("/ta/candidates/{candidate_id}/pipeline-stage")
def move_pipeline_stage(candidate_id: str, body: dict,
                        me: dict = Depends(auth.current_staff),
                        x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    stage = str((body or {}).get("stage") or "").upper()
    from app.modules.talent_acquisition import flow
    cand = scope.candidate(tenant, candidate_id)
    if not cand:
        raise HTTPException(status_code=404, detail="Candidate not found")
    try:
        flow.check_move(tenant, cand, stage)
        # Moving into the AI interview or Culture Quotient starts that assessment.
        return flow.advance(tenant, candidate_id, stage,
                            by=me.get("name") or me.get("email") or me.get("sub", "recruiter"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ═══ Shortlisting agent — manual run / undo for one job ═════════════════════
@router.post("/ta/jobs/{job_id}/shortlist/run")
def run_shortlist(job_id: str, me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    """Promote the top N% (by ATS fit) of this job's Longlist into the Shortlist.
    Same logic the autonomous Shortlisting Agent runs — triggered on demand from
    the pipeline board. Also writes the agent activity feed."""
    tenant = current_tenant(me, x_tenant_id)
    from app.modules.agents import shortlist
    from app.modules.agents import store as agents_store

    def _lg(name, rank, pool, score, pctv, c):
        agents_store.log_activity(
            tenant, "agent_shortlist", "shortlisted",
            f"Shortlisted {name} — rank #{rank} of {pool} by ATS fit "
            f"({score:.0f}/100), top {pctv:.0f}% (manual run).",
            level="success",
            entity={"type": "candidate", "id": c.get("candidate_id"), "label": name})

    return shortlist.run_for_job(tenant, job_id,
                                 by=f"{me.get('name') or 'Recruiter'} · Run Shortlisting Agent",
                                 log_fn=_lg)


@router.post("/ta/jobs/{job_id}/shortlist/undo")
def undo_shortlist(job_id: str, me: dict = Depends(auth.current_staff),
                   x_tenant_id: str | None = Header(default=None)):
    """Send this job's Shortlist back to the Longlist so the run can be re-tested."""
    tenant = current_tenant(me, x_tenant_id)
    from app.modules.agents import shortlist
    return shortlist.undo_for_job(tenant, job_id,
                                  by=f"{me.get('name') or 'Recruiter'} · Undo shortlist")


# ═══ Culture Quotient (schedule invite + fetch report) ══════════════════════
@router.get("/ta/culture-quotient/config")
def cq_config(me: dict = Depends(auth.current_staff)):
    """What the integration can do right now, so the UI can guide the recruiter."""
    from app.infra.email import mailer
    ms = mailer.status()
    return {"graph_ready": ms["graph_ready"],
            "email_ready": ms["ready"],
            "email_backend": ms["backend"],
            "api_ready": cq.api_configured(),
            "portal_url": config.CQ_PORTAL_URL,
            "sender": config.CQ_GRAPH_SENDER}


@router.post("/ta/candidates/{candidate_id}/culture-quotient/schedule")
def cq_schedule(candidate_id: str, body: dict,
                me: dict = Depends(auth.current_staff),
                x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    body = body or {}
    try:
        return cq.schedule(tenant, candidate_id,
                           scheduled_at=body.get("scheduled_at"),
                           role=body.get("role", ""),
                           message=body.get("message", ""),
                           by=me.get("sub", "recruiter"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/ta/candidates/{candidate_id}/culture-quotient/fetch-report")
def cq_fetch(candidate_id: str, me: dict = Depends(auth.current_staff),
             x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    try:
        return cq.fetch_report(tenant, candidate_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/ta/candidates/{candidate_id}/culture-quotient/result")
def cq_record(candidate_id: str, body: dict,
              me: dict = Depends(auth.current_staff),
              x_tenant_id: str | None = Header(default=None)):
    """Record a Culture Quotient profile by hand (no HR API available)."""
    tenant = current_tenant(me, x_tenant_id)
    report = (body or {}).get("report") or (body or {})
    try:
        return cq.record_result(tenant, candidate_id, report, by=me.get("sub", "recruiter"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ═══ Culture Quotient admin, driven from Nucleus ═══════════════════════════
# CQ's own console keeps working; these give Nucleus the same reach over the
# same data. The key is a full-access admin credential, so it stays on the
# server — the browser only ever talks to us, and our staff auth decides who
# may ask. Writes are grouped separately below, because several of them email
# real candidates or destroy data, and that should be obvious when reading it.
def _cq_call(fn, *args, **kwargs):
    """Run a CQ admin call, passing CQ's own status and message through — a
    recruiter can act on 'Daily limit is 500', not on 'upstream error'."""
    try:
        return fn(*args, **kwargs)
    except cq_admin.CQError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.get("/ta/cq/candidates")
def cq_admin_candidates(me: dict = Depends(auth.current_staff)):
    return {"candidates": _cq_call(cq_admin.list_candidates)}


@router.get("/ta/cq/candidates/{cq_id}/report")
def cq_admin_report(cq_id: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.report, cq_id)


@router.get("/ta/cq/candidates/{cq_id}/answers")
def cq_admin_answers(cq_id: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.answers, cq_id)


@router.get("/ta/cq/candidates/{cq_id}/star")
def cq_admin_star(cq_id: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.star_guide, cq_id)


@router.get("/ta/cq/candidates/{cq_id}/jd-fit")
def cq_admin_jd_fit(cq_id: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.jd_fit, cq_id)


@router.get("/ta/cq/candidates/{cq_id}/pdf")
def cq_admin_pdf(cq_id: str, me: dict = Depends(auth.current_staff)):
    """Stream CQ's printable report through us, so the key stays server-side.

    CQ serves this as HTML for the browser's own print dialog, not a PDF file,
    so the type is passed through rather than asserted — labelling HTML as a
    .pdf download would just produce a file nothing can open.
    """
    r = _cq_call(cq_admin.report_pdf, cq_id)
    ctype = r.headers.get("content-type", "application/octet-stream")
    headers = {}
    if "pdf" in ctype:
        headers["Content-Disposition"] = f'inline; filename="culture-quotient-{cq_id}.pdf"'
    return Response(content=r.content, media_type=ctype, headers=headers)


@router.get("/ta/cq/scheduling/applicants")
def cq_admin_applicants(request: Request, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.applicants, dict(request.query_params))


@router.get("/ta/cq/scheduling/invited")
def cq_admin_invited(me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.invited)


@router.get("/ta/cq/roles")
def cq_admin_roles(me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.roles)


@router.get("/ta/cq/roles/{role}/job-description")
def cq_admin_jd_get(role: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.get_job_description, role)


@router.get("/ta/cq/roles/{role}/mission-critical")
def cq_admin_mc_get(role: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.get_mission_critical, role)


@router.get("/ta/cq/roles/{role}/summary")
def cq_admin_role_summary(role: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.role_summary, role)


@router.get("/ta/cq/question-bank")
def cq_admin_questions(me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.questions)


@router.get("/ta/cq/evaluation")
def cq_admin_evaluation(me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.evaluation)


@router.get("/ta/cq/analytics")
def cq_admin_analytics(me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.analytics)


@router.get("/ta/cq/audit")
def cq_admin_audit(me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.audit)


# ── writes: these change CQ, and some of them email real candidates ─────────
@router.post("/ta/cq/candidates")
def cq_admin_create(body: dict, me: dict = Depends(auth.current_staff)):
    body = body or {}
    if not (body.get("name") and body.get("email")):
        raise HTTPException(status_code=400, detail="Name and email are required.")
    return _cq_call(cq_admin.create_candidate, body["name"], body["email"],
                    body.get("role", ""), bool(body.get("send_email")))


@router.delete("/ta/cq/candidates/{cq_id}")
def cq_admin_delete(cq_id: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.delete_candidate, cq_id)


@router.delete("/ta/cq/candidates/{cq_id}/result")
def cq_admin_clear_result(cq_id: str, me: dict = Depends(auth.current_staff)):
    """Clear the result so the candidate can sit the assessment again."""
    return _cq_call(cq_admin.clear_result, cq_id)


@router.post("/ta/cq/candidates/{cq_id}/approve")
def cq_admin_approve(cq_id: str, body: dict, me: dict = Depends(auth.current_staff)):
    """Approve the coaching report — CQ generates it and emails the candidate.
    Body: {role, language, email}."""
    return _cq_call(cq_admin.approve_coaching, cq_id, body or {})


@router.post("/ta/cq/candidates/{cq_id}/override")
def cq_admin_override(cq_id: str, body: dict,
                      me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.override, cq_id, body or {})


@router.post("/ta/cq/scheduling/campaign")
def cq_admin_campaign(body: dict, me: dict = Depends(auth.current_staff)):
    """Schedule invites for Workable applicants — CQ emails every recipient."""
    body = body or {}
    ids = body.get("workable_ids") or body.get("workableIds") or []
    when = body.get("scheduled_at") or body.get("scheduledAt") or ""
    if not ids or not when:
        raise HTTPException(status_code=400,
                            detail="Pick at least one applicant and a send time.")
    return _cq_call(cq_admin.campaign, ids, when, body.get("note", ""))


@router.post("/ta/cq/scheduling/sync")
def cq_admin_sync(me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.sync_workable)


@router.put("/ta/cq/roles/{role}/job-description")
def cq_admin_jd_set(role: str, body: dict, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.set_job_description, role, body or {})


@router.put("/ta/cq/roles/{role}/mission-critical")
def cq_admin_mc_set(role: str, body: dict, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.set_mission_critical, role, body or {})


@router.post("/ta/cq/question-bank")
def cq_admin_question_add(body: dict, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.add_question, body or {})


@router.patch("/ta/cq/question-bank/{qid}")
def cq_admin_question_update(qid: str, body: dict,
                             me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.update_question, qid, body or {})


@router.delete("/ta/cq/question-bank/{qid}")
def cq_admin_question_delete(qid: str, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.delete_question, qid)


@router.patch("/ta/cq/evaluation")
def cq_admin_evaluation_set(body: dict, me: dict = Depends(auth.current_staff)):
    return _cq_call(cq_admin.set_evaluation, body or {})


# ═══ Moxiv AI interview ════════════════════════════════════════════════════
@router.post("/ta/candidates/{candidate_id}/ai-interview/schedule")
def moxiv_schedule(candidate_id: str, body: dict,
                   me: dict = Depends(auth.current_staff),
                   x_tenant_id: str | None = Header(default=None)):
    """Register the interview in Moxiv and email our invite."""
    tenant = current_tenant(me, x_tenant_id)
    body = body or {}
    try:
        return moxiv_mod.schedule(tenant, candidate_id,
                                  message=body.get("message", ""),
                                  by=me.get("sub", "recruiter"),
                                  send_email=body.get("send_email", True))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.post("/ta/candidates/{candidate_id}/ai-interview/fetch-result")
def moxiv_fetch(candidate_id: str, me: dict = Depends(auth.current_staff),
                x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    try:
        return moxiv_mod.fetch_result(tenant, candidate_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.get("/ta/candidates/{candidate_id}/ai-interview/report")
def moxiv_report(candidate_id: str, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    """The live report, fetched on demand — its recording and CV links are
    signed and expire after two hours, so they are never stored."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        cand = moxiv_mod._cand(tenant, candidate_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    iid = str(cand.get("moxiv_interview_id") or "")
    if not iid:
        raise HTTPException(status_code=404,
                            detail="No AI interview has been scheduled for this candidate.")
    try:
        return moxiv_mod.report(iid)
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.post("/ta/candidates/{candidate_id}/ai-interview/resend")
def moxiv_resend(candidate_id: str, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    """A fresh link for a candidate who lost theirs, or whose invite went stale."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return {"interview_url": moxiv_mod.live_interview_url(tenant, candidate_id)}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.post("/ta/candidates/{candidate_id}/ai-interview/re-evaluate")
def moxiv_re_evaluate(candidate_id: str, me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    """Score it again — also the way to close out an abandoned interview."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        cand = moxiv_mod._cand(tenant, candidate_id)
        iid = str(cand.get("moxiv_interview_id") or "")
        if not iid:
            raise ValueError("No AI interview has been scheduled for this candidate.")
        return moxiv_mod.re_evaluate(iid)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.post("/ta/candidates/{candidate_id}/ai-interview/review-room")
def moxiv_review_room(candidate_id: str, me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    try:
        cand = moxiv_mod._cand(tenant, candidate_id)
        iid = str(cand.get("moxiv_interview_id") or "")
        if not iid:
            raise ValueError("No AI interview has been scheduled for this candidate.")
        return moxiv_mod.review_environment(iid)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.post("/ta/candidates/{candidate_id}/ai-interview/again")
def moxiv_again(candidate_id: str, me: dict = Depends(auth.current_staff),
                x_tenant_id: str | None = Header(default=None)):
    """Another attempt: same person, a new interview, the old result cleared."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return moxiv_mod.interview_again(tenant, candidate_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.delete("/ta/candidates/{candidate_id}/ai-interview")
def moxiv_delete(candidate_id: str, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    """Permanently delete the interview, its recording, photos and report."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return moxiv_mod.delete_interview(tenant, candidate_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


# ═══ Moxiv AI interview — the whole platform, for HR ═════════════════════════
# Every interview in Moxiv (not only the ones Nucleus scheduled), with the full
# report and Moxiv's admin actions. Pass-throughs: Moxiv stays the system of
# record. HR only — the line manager / HOD gate does not allow /ta/moxiv/*.
def _mask_cnic(obj):
    """Recursively mask any 'cnic' field to its last 4 digits (VAPT-009). CNIC is
    PII and doubles as the staff login id, so it must never leave in full."""
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if k == "cnic" and isinstance(v, str) and v.strip():
                digits = "".join(ch for ch in v if ch.isdigit())
                out[k] = ("•••••••••" + digits[-4:]) if len(digits) >= 4 else "••••"
            else:
                out[k] = _mask_cnic(v)
        return out
    if isinstance(obj, list):
        return [_mask_cnic(x) for x in obj]
    return obj


def _moxiv(fn, *args, **kwargs):
    try:
        return _mask_cnic(fn(*args, **kwargs))
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)


@router.get("/ta/moxiv/status")
def moxiv_status(me: dict = Depends(auth.current_staff)):
    return {"configured": moxiv_mod.configured(), "base": config.MOXIV_PUBLIC_BASE or config.MOXIV_API_BASE}


@router.get("/ta/moxiv/interviews")
def moxiv_interviews(me: dict = Depends(auth.current_staff)):
    return {"interviews": _moxiv(moxiv_mod.list_interviews, {})}


@router.get("/ta/moxiv/interviews/{iid}")
def moxiv_interview(iid: str, me: dict = Depends(auth.current_staff)):
    """Full report. Media links are signed and expire after two hours."""
    return _moxiv(moxiv_mod.report, iid)


@router.post("/ta/moxiv/interviews/{iid}/evaluate")
def moxiv_interview_evaluate(iid: str, me: dict = Depends(auth.current_staff)):
    """Score it again — also closes out an interview abandoned mid-way."""
    return _moxiv(moxiv_mod.re_evaluate, iid)


@router.post("/ta/moxiv/interviews/{iid}/environment-review")
def moxiv_interview_room(iid: str, me: dict = Depends(auth.current_staff)):
    """Have Moxiv's AI review the room-scan photos."""
    return _moxiv(moxiv_mod.review_environment, iid)


@router.post("/ta/moxiv/interviews/{iid}/invite")
def moxiv_interview_invite(iid: str, me: dict = Depends(auth.current_staff)):
    """A fresh 72-hour link for the candidate (nothing is emailed)."""
    res = _moxiv(moxiv_mod.call, "POST", f"/api/admin/interviews/{iid}/invite", json_body={})
    return {"link_url": res.get("link_url"), **{k: v for k, v in res.items() if k != "link_url"}}


@router.post("/ta/moxiv/interviews/{iid}/again")
def moxiv_interview_again(iid: str, me: dict = Depends(auth.current_staff)):
    """Another attempt: same person, a new interview."""
    return _moxiv(moxiv_mod.call, "POST", f"/api/admin/interviews/{iid}/again", json_body={},
                  timeout=moxiv_mod.SLOW_TIMEOUT)


@router.delete("/ta/moxiv/interviews/{iid}")
def moxiv_interview_delete(iid: str, me: dict = Depends(auth.current_staff)):
    """Permanently delete the interview, its recording, photos and report."""
    return _moxiv(moxiv_mod.call, "DELETE", f"/api/admin/interviews/{iid}")


# ── Public: the LinkedIn job feed ───────────────────────────────────────────
def _feed_guard(request: Request, authorization: str | None, token: str | None) -> Response | None:
    """Rate-limit + FAIL-CLOSED auth for the public job feed (VAPT VULN-001/003).

    Returns a Response to short-circuit (429/401/503) or None when the caller is
    cleared. Fail-closed: if NO feed credential is configured the endpoint denies
    (503) instead of serving the feed open — a missing server-side secret must
    never degrade into unauthenticated access.
    """
    # 1) Rate limit per source IP. Generous, so LinkedIn's periodic crawl is never
    #    throttled, but a flood gets 429.
    if config.RATE_LIMIT_ENABLED:
        ip = request.client.host if request.client else "unknown"
        limit, window, block = config.RL_LINKEDIN_FEED
        ok, retry = security.limiter.check(f"linkedin-feed:{ip}", limit, window, block)
        if not ok:
            return Response(status_code=429, headers={"Retry-After": str(retry)},
                            content=b"Too many requests", media_type="text/plain")
    # 2) Credentials MUST be configured.
    basic_on = bool(config.LINKEDIN_FEED_USER and config.LINKEDIN_FEED_PASSWORD)
    token_on = bool(config.LINKEDIN_FEED_TOKEN)
    if not (basic_on or token_on):
        return Response(status_code=503, content=b"Feed authentication is not configured",
                        media_type="text/plain")
    # 3) Validate whatever was presented (constant-time).
    ok = False
    if basic_on and authorization and authorization.startswith("Basic "):
        import base64
        expected = base64.b64encode(
            f"{config.LINKEDIN_FEED_USER}:{config.LINKEDIN_FEED_PASSWORD}".encode()).decode()
        given = authorization.removeprefix("Basic ").strip()
        if hmac.compare_digest(given, expected):
            ok = True
    if not ok and token_on and token:
        if hmac.compare_digest(token, config.LINKEDIN_FEED_TOKEN):
            ok = True
    if not ok:
        return Response(status_code=401,
                        headers=({"WWW-Authenticate": "Basic"} if basic_on else {}))
    return None


@router.get("/public/feeds/linkedin.xml")
def linkedin_feed(request: Request,
                  authorization: str | None = Header(default=None),
                  x_tenant_id: str | None = Header(default=None)):
    """Every open job, for LinkedIn to crawl.

    Authenticated and rate-limited via _feed_guard (fail-closed): the same
    access control as the /public/jobs/linkedin API, so there is no open parallel
    copy of the feed.
    """
    if not config.LINKEDIN_FEED_ENABLED:
        raise HTTPException(status_code=404, detail="Not found")

    refused = _feed_guard(request, authorization, None)
    if refused is not None:
        return refused

    tenant = _public_tenant(x_tenant_id)
    xml = linkedin_feed_mod.build(tenant)
    linkedin_feed_mod.record_crawl(tenant, request.headers.get("user-agent", ""),
                                   (request.client.host if request.client else ""))
    return Response(content=xml, media_type="application/xml; charset=utf-8",
                    headers={"Cache-Control": "public, max-age=600"})


def _public_tenant(requested: str | None) -> str:
    """The tenant a public (no sign-in) request acts for: the default, or one
    listed in PUBLIC_TENANTS. Any other is answered as not found (OWASP A01)."""
    tenant = (requested or DEV_TENANT).strip()
    if tenant not in config.PUBLIC_TENANTS:
        raise HTTPException(status_code=404, detail="Not found")
    return tenant


# ── The jobs API for LinkedIn's "Other" source (authenticated) ──────────────
@router.get("/public/jobs/linkedin")
def linkedin_jobs_api(request: Request, token: str | None = None,
                      authorization: str | None = Header(default=None),
                      x_tenant_id: str | None = Header(default=None)):
    """The endpoint to paste into LinkedIn's ATS → "Other" source.

    Same set of live jobs as the legacy feed, served from a clean API path and
    authenticated — the access control the security team asked for. Any
    configured method satisfies the request:

      * HTTP Basic auth against LINKEDIN_FEED_USER / LINKEDIN_FEED_PASSWORD —
        RECOMMENDED: the credential travels in the Authorization header, never
        in the URL/query string.
      * A shared-secret token as ?token=<LINKEDIN_FEED_TOKEN> — a fallback for
        feed setups that cannot send Basic auth.

    Fail-closed: if NEITHER credential is configured the endpoint returns 503
    (never serves open). When configured, a request with no valid credential
    gets 401. Requests are also rate-limited per source IP.

    The payload is LinkedIn's Job Postings XML, because that is the format
    LinkedIn's crawler ingests — the "Other" option is still pull-based.
    """
    if not config.LINKEDIN_FEED_ENABLED:
        raise HTTPException(status_code=404, detail="Not found")

    refused = _feed_guard(request, authorization, token)
    if refused is not None:
        return refused

    tenant = _public_tenant(x_tenant_id)
    xml = linkedin_feed_mod.build(tenant)
    linkedin_feed_mod.record_crawl(tenant, request.headers.get("user-agent", ""),
                                   (request.client.host if request.client else ""))
    return Response(content=xml, media_type="application/xml; charset=utf-8",
                    headers={"Cache-Control": "public, max-age=600"})


@router.get("/ta/linkedin/feed-status")
def linkedin_feed_status(me: dict = Depends(auth.current_staff),
                         x_tenant_id: str | None = Header(default=None)):
    """What a recruiter needs when a posting has not appeared: how many jobs are
    advertised, and whether LinkedIn has actually been reading the feed."""
    tenant = current_tenant(me, x_tenant_id)
    jobs = linkedin_feed_mod.live_jobs(tenant)
    return {
        "enabled": config.LINKEDIN_FEED_ENABLED,
        "company": config.LINKEDIN_COMPANY_NAME,
        "company_id": config.LINKEDIN_COMPANY_ID or None,
        "feed_url": f"{(config.CAREERS_PUBLIC_BASE or config.PUBLIC_API_BASE_URL).rstrip('/')}"
                    f"/public/feeds/linkedin.xml",
        "careers_base_set": bool(config.CAREERS_PUBLIC_BASE),
        "jobs_advertised": len(jobs),
        "jobs": [{"job_id": j["job_id"], "title": j.get("title"),
                  "apply_url": linkedin_feed_mod.apply_url(j["job_id"])} for j in jobs],
        "last_crawl": linkedin_feed_mod.last_crawl(tenant),
    }


@router.post("/ta/sms/test")
def sms_test(body: dict, me: dict = Depends(auth.current_staff)):
    """Staff-only: send one SMS via the PeopleHub gateway to verify the integration
    from inside the Jazz network (where the caller IP is allow-listed). Bypasses
    SMS_ENABLED because it's a manual, deliberate test. Body:
      {"phone": "0300...", "template": "invite|update|offer", "name": "...", "role": "..."}
    or {"phone": "...", "msg": "free text"}. Returns the gateway's raw result."""
    from app.infra.sms import peoplehub
    body = body or {}
    phone = str(body.get("phone") or "").strip()
    if not phone:
        raise HTTPException(status_code=400, detail="phone is required")
    name = body.get("name") or "there"
    role = body.get("role") or "the role"
    builder = {"invite": peoplehub.tpl_interview_invite,
               "update": peoplehub.tpl_application_update,
               "offer": peoplehub.tpl_offer}.get(str(body.get("template") or "invite").lower(),
                                                 peoplehub.tpl_interview_invite)
    msg = body.get("msg") or builder(name, role)
    return {"sent_to": peoplehub.normalize_msisdn(phone), "message": msg,
            "result": peoplehub.send(phone, msg)}


# ── Public: the permanent interview link we email ───────────────────────────
@router.get("/public/interview/go/{token}")
def moxiv_go(token: str, request: Request):
    """Send the candidate into their interview.

    The Moxiv invite is minted HERE, at click time, not when we scheduled:
    theirs lasts 72 hours and an invite may be opened days later. This link
    stays valid for 30 days and stops working the moment we say so.

    The redirect is not a session — Moxiv still asks for the CNIC we
    registered. A leaked link on its own gets nobody in.
    """
    rate_limit(request, "moxiv-go", config.RL_PUBLIC_POST)
    try:
        claims = moxiv_mod.read_invite_token(token)
        url = moxiv_mod.live_interview_url(claims["tenant_id"], claims["candidate_id"])
    except moxiv_mod.MoxivError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return RedirectResponse(url, status_code=302)


# ── Public webhook: Culture Quotient pushes a completed report here ──────────
@router.post("/public/culture-quotient/callback")
def cq_webhook(body: dict, request: Request,
               x_cq_token: str | None = Header(default=None)):
    """Culture Quotient calls this when a candidate finishes the assessment. The
    report is stored automatically on the matching candidate. Authenticated with
    the shared CQ_WEBHOOK_SECRET (constant-time compare)."""
    rate_limit(request, "cq-callback", config.RL_PUBLIC_POST)
    secret = config.CQ_WEBHOOK_SECRET
    if not secret or not hmac.compare_digest(str(x_cq_token or ""), secret):
        raise HTTPException(status_code=401, detail="invalid or missing webhook token")
    body = body or {}
    tenant = body.get("tenant_id") or DEV_TENANT
    email = str(body.get("email") or "")
    external_ref = str(body.get("external_ref") or "")
    if not email and not external_ref:
        raise HTTPException(status_code=400, detail="email or external_ref is required")
    report = body.get("report") if isinstance(body.get("report"), dict) else body
    # Accept-fast: durably enqueue and return immediately. The CQ inbox worker
    # matches the candidate and stores the report; a burst is absorbed here.
    return cq.enqueue_report(tenant, {"email": email, "external_ref": external_ref, "report": report})


# ═══ Public: POC approval links (from the email) ════════════════════════════
# These pages are the only HTML the API serves. Everything interpolated into
# them is escaped (job titles and names are user-entered: OWASP A03, XSS), and
# each page carries its own policy: inline styles only, no scripts, no framing,
# forms post back here only.
_PAGE_CSP = ("default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; "
             "frame-ancestors 'none'; base-uri 'none'")
_PAGE_HEADERS = {"Content-Security-Policy": _PAGE_CSP, "Cache-Control": "no-store",
                 "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex"}


def _page(title: str, body: str) -> HTMLResponse:
    t = _html.escape(title)
    doc = f"""<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{t}</title></head>
<body style="font-family:system-ui,sans-serif;background:#0b0b0c;color:#e5e7eb;
display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0">
<div style="max-width:440px;padding:40px;text-align:center">{body}</div></body></html>"""
    return HTMLResponse(content=doc, headers=_PAGE_HEADERS)


def _decision_page(title: str, msg: str, ok: bool = True) -> HTMLResponse:
    color = "#16a34a" if ok else "#dc2626"
    return _page(title, (
        f'<div style="font-size:44px;margin-bottom:8px;color:{color}">{"✓" if ok else "✕"}</div>'
        f'<h1 style="font-size:20px;margin:0 0 10px">{_html.escape(title)}</h1>'
        f'<p style="color:#9ca3af;line-height:1.5">{_html.escape(msg)}</p>'))


def _confirm_page(title: str, msg: str, button: str, danger: bool = False) -> HTMLResponse:
    """The page an email link opens. Mail security scanners (e.g. Microsoft Safe
    Links) open every link in a message to check it; if opening the link were
    the decision, a scanner would approve or reject on the approver's behalf.
    So the link shows this page and the decision is the button's POST."""
    color = "#dc2626" if danger else "#16a34a"
    return _page(title, (
        f'<h1 style="font-size:20px;margin:0 0 10px">{_html.escape(title)}</h1>'
        f'<p style="color:#9ca3af;line-height:1.5">{_html.escape(msg)}</p>'
        '<form method="post" style="margin-top:22px">'
        f'<button type="submit" style="background:{color};color:#fff;border:0;border-radius:8px;'
        f'padding:12px 22px;font:600 15px system-ui,sans-serif;cursor:pointer">{_html.escape(button)}</button>'
        '</form>'))


def _req_title(tenant: str, rid: str) -> str:
    req = ta.get_requisition(tenant, rid) or {}
    return (req.get("jd") or {}).get("title") or req.get("job_title") or "this role"


@router.get("/ta/approve/{token}")
def approve_confirm(token: str):
    try:
        tenant, rid, _email = ta.verify_approval_token(token)
    except ValueError:
        return _decision_page("Link invalid", "This approval link is not valid.", ok=False)
    return _confirm_page("Approve this requisition?",
                         f"You are approving the requisition for “{_req_title(tenant, rid)}”.", "Approve")


@router.get("/ta/reject/{token}")
def reject_confirm(token: str):
    try:
        tenant, rid, _email = ta.verify_approval_token(token)
    except ValueError:
        return _decision_page("Link invalid", "This approval link is not valid.", ok=False)
    return _confirm_page("Reject this requisition?",
                         f"You are rejecting the requisition for “{_req_title(tenant, rid)}”.",
                         "Reject", danger=True)


@router.post("/ta/approve/{token}")
def approve(token: str, request: Request):
    rate_limit(request, "email-decision", config.RL_PUBLIC_POST)
    return _decide(token, approve=True)


@router.post("/ta/reject/{token}")
def reject(token: str, request: Request):
    rate_limit(request, "email-decision", config.RL_PUBLIC_POST)
    return _decide(token, approve=False)


def _approver_log(tenant: str, email: str, req: dict, action: str, message: str):
    activity.record(tenant, {"actor_email": email, "actor_name": email, "actor_role": "approver"},
                    action, message, requisition=req)


def _decide(token: str, approve: bool):
    try:
        req = ta.decide_by_token(token, approve=approve)
    except ValueError as exc:
        return _decision_page("Link invalid", str(exc), ok=False)
    tenant, _rid, email = ta.verify_approval_token(token)
    _approver_log(tenant, email, req, "approver_approved" if approve else "approver_rejected",
                  "Approved the requisition from the email link" if approve
                  else "Rejected the requisition from the email link")

    if req["status"] == ta.APPROVED:
        # Approval does NOT post the job. The requisition owner now enters the
        # job-posting details in the app, and only then does the Job Posting
        # Agent publish it.
        return _decision_page(
            "Approved — thank you",
            f"The requisition for “{req['job_title']}” is fully approved. "
            "The requisition owner will now add the job details, after which it "
            "is published automatically.")
    if req["status"] == ta.REJECTED:
        return _decision_page(
            "Rejected", f"You rejected the requisition for “{req['job_title']}”. "
            "The requisition owner has been notified.", ok=False)
    return _decision_page(
        "Recorded — thank you",
        f"Your approval for “{req['job_title']}” is recorded. "
        "It will be posted once the remaining approvers sign off.")


# ═══ Public: JD approval links (AI-generated JD, from the email) ════════════
@router.get("/ta/jd/approve/{token}")
def jd_approve_confirm(token: str):
    try:
        tenant, rid, _email = ta.verify_jd_token(token)
    except ValueError:
        return _decision_page("Link invalid", "This approval link is not valid.", ok=False)
    return _confirm_page("Approve this job description?",
                         f"You are approving the job description for “{_req_title(tenant, rid)}”.",
                         "Approve")


@router.get("/ta/jd/reject/{token}")
def jd_reject_confirm(token: str):
    try:
        tenant, rid, _email = ta.verify_jd_token(token)
    except ValueError:
        return _decision_page("Link invalid", "This approval link is not valid.", ok=False)
    return _confirm_page("Reject this job description?",
                         f"You are rejecting the job description for “{_req_title(tenant, rid)}”.",
                         "Reject", danger=True)


@router.post("/ta/jd/approve/{token}")
def jd_approve(token: str, request: Request):
    rate_limit(request, "email-decision", config.RL_PUBLIC_POST)
    return _decide_jd(token, approve=True)


@router.post("/ta/jd/reject/{token}")
def jd_reject(token: str, request: Request):
    rate_limit(request, "email-decision", config.RL_PUBLIC_POST)
    return _decide_jd(token, approve=False)


def _decide_jd(token: str, approve: bool):
    try:
        req = ta.decide_jd_by_token(token, approve=approve)
    except ValueError as exc:
        return _decision_page("Link invalid", str(exc), ok=False)
    tenant, _rid, email = ta.verify_jd_token(token)
    _approver_log(tenant, email, req, "approver_jd_approved" if approve else "approver_jd_rejected",
                  "Approved the job description from the email link" if approve
                  else "Rejected the job description from the email link")
    title = (req.get("jd") or {}).get("title") or req.get("job_title")
    if req.get("jd_status") == "APPROVED":
        return _decision_page(
            "JD approved — thank you",
            f"The Job Description for “{title}” is approved. The Job Posting Agent "
            "will now publish the role automatically.")
    if req.get("jd_status") == "REJECTED":
        return _decision_page(
            "JD rejected",
            f"You rejected the Job Description for “{title}”. The recruiter has been notified.",
            ok=False)
    return _decision_page(
        "Recorded — thank you",
        f"Your approval for the “{title}” JD is recorded. It publishes once the "
        "remaining approvers sign off.")


# ═══ Public: careers apply flow (the LinkedIn redirect target) ══════════════
# The public job LIST lives in jobs/router.py as GET /public/jobs; this is the
# per-job detail the careers page / apply screen reads.
@router.get("/public/jobs/{job_id}")
def public_job(job_id: str, tenant_id: str = DEV_TENANT):
    tenant_id = _public_tenant(tenant_id)
    job = jobs_mod.get_job(tenant_id, job_id)
    if not job or (job.get("status") or "OPEN").upper() != "OPEN":
        raise HTTPException(status_code=404, detail="Job not found or closed")
    # Only the public-facing posting fields (no internal tenant_id — VAPT-007).
    return {
        "job_id": job["job_id"],
        "title": job.get("title"), "location": job.get("location"),
        "grade_level": job.get("grade_level"), "department": job.get("department"),
        "description": job.get("description"),
        "key_responsibilities": job.get("key_responsibilities", []),
        "requirements": job.get("requirements", []),
        "required_skills": job.get("required_skills", []),
        "benefits": job.get("benefits", ""),
        "last_date_to_apply": job.get("last_date_to_apply"),
        "work_model": job.get("work_model"),
    }


@router.post("/public/apply")
def public_apply(body: dict, request: Request):
    """An applicant applies from the (LinkedIn-redirected) careers page. Creates a
    candidate with status APPLIED — exactly what the Screening Agent picks up."""
    rate_limit(request, "public-apply", config.RL_PUBLIC_POST)
    rate_limit(request, "public-apply-global", config.RL_LOGIN_GLOBAL, subject="all")
    body = body if isinstance(body, dict) else {}
    tenant = _public_tenant(body.get("tenant_id"))

    def text(field: str, limit: int = 120) -> str:
        return str(body.get(field) or "").strip()[:limit]

    job_id = text("job_id", 64)
    name = text("name")
    email = text("email", 254).lower()
    if not job_id or not name or not re.fullmatch(r"[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}", email):
        raise HTTPException(status_code=400, detail="name, email and job_id are required")

    job = jobs_mod.get_job(tenant, job_id)
    if not job or (job.get("status") or "OPEN").upper() != "OPEN":
        raise HTTPException(status_code=404, detail="Job not found")

    # Idempotency (VAPT-003): one application per email+job. A repeat submission
    # returns the existing candidate instead of creating a duplicate record.
    for _row in db.tenant_query(config.T_CANDIDATES, tenant):
        _c = from_dynamo(_row)
        if _c.get("job_id") == job_id and (_c.get("email") or "").lower() == email:
            return {"ok": True, "candidate_id": _c["candidate_id"],
                    "job_title": job.get("title"), "already_applied": True}
    try:
        years = max(0.0, min(60.0, float(body.get("total_experience_years") or 0)))
    except (TypeError, ValueError):
        years = 0.0

    cid = new_id("cand")
    skills = body.get("skills") or []
    if isinstance(skills, str):
        skills = [s.strip() for s in skills.split(",") if s.strip()]
    if not isinstance(skills, list):
        skills = []
    cand = {
        "tenant_id": tenant, "candidate_id": cid, "job_id": job_id,
        "name": name, "email": email,
        "phone": text("phone", 32),
        "location": text("location"),
        "headline": text("headline", 200),
        "summary": text("summary", 4000),
        "current_title": text("current_title"),
        "current_company": text("current_company"),
        "total_experience_years": years,
        "linkedin": text("linkedin", 300),
        # This route has no upload step of its own, so a file key sent here can
        # only point at someone else's file (OWASP A01). Résumés come through
        # the careers account flow, which checks ownership.
        "resume_key": "",
        "source": text("source", 40) or "LinkedIn",
        "stage": "Application", "status": "APPLIED",
        "tags": [], "notes": [], "created_at": now_iso(),
    }
    db.put(config.T_CANDIDATES, to_dynamo(cand))
    # A minimal assessment profile so the Screening Agent has skills/experience to
    # score even before any CV is parsed.
    if skills or cand["total_experience_years"]:
        db.put(config.T_PROFILES, to_dynamo({
            "tenant_id": tenant, "candidate_id": cid,
            "skills": [str(s)[:60] for s in skills][:40],
            "years_experience": cand["total_experience_years"],
            "headline": cand["headline"],
        }))
    log.info("public application %s for job %s (%s)", cid, job_id, tenant)
    return {"ok": True, "candidate_id": cid, "job_title": job.get("title")}


# ═══ Careers accounts (self-serve candidate sign-up / sign-in / apply) ═══════
@router.post("/careers/signup")
def careers_signup(body: dict, request: Request, response: Response):
    """Create a candidate account, then return a token so they can apply."""
    rate_limit(request, "careers-signup", config.RL_CANDIDATE_LOGIN)
    rate_limit(request, "careers-signup-global", config.RL_LOGIN_GLOBAL, subject="all")
    tenant = _public_tenant((body or {}).get("tenant_id"))
    try:
        acct = careers.create_account(tenant, body.get("email"), body.get("password"),
                                      body.get("name"))
    except careers.EmailInUse:
        # VAPT-006: never disclose that an email is already registered. Answer the
        # same way as a fresh sign-up would (200 + generic message), so the response
        # can't be used to enumerate which applicant emails exist.
        return {"detail": "If this email isn't already registered, your account has been "
                          "created — you can now sign in."}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    session = auth.issue_session(request, response, {
        "role": "applicant", "tenant_id": tenant, "email": acct["email"], "name": acct["name"]}, "careers")
    return {**session, "account": acct}


@router.post("/careers/login")
def careers_login(body: dict, request: Request, response: Response):
    rate_limit(request, "careers-login", config.RL_LOGIN)
    rate_limit(request, "careers-login-global", config.RL_LOGIN_GLOBAL, subject="all")
    tenant = _public_tenant((body or {}).get("tenant_id"))
    rate_limit(request, "careers-login-account", config.RL_LOGIN_ACCOUNT,
               subject=str((body or {}).get("email") or "")[:254])
    acct = careers.login(tenant, body.get("email"), body.get("password"))
    if not acct:
        raise HTTPException(status_code=401, detail="Wrong email or password")
    session = auth.issue_session(request, response, {
        "role": "applicant", "tenant_id": tenant, "email": acct["email"], "name": acct["name"]}, "careers")
    return {**session, "account": acct}


@router.get("/careers/me")
def careers_me(me: dict = Depends(auth.current_applicant)):
    acct = careers.get_account(me["tenant_id"], me["email"])
    if not acct:
        raise HTTPException(status_code=404, detail="Account not found")
    return careers._public(acct)


@router.post("/careers/apply")
def careers_apply(body: dict, me: dict = Depends(auth.current_applicant)):
    """Apply to a job from a signed-in account (profile is saved for next time)."""
    job_id = (body.get("job_id") or "").strip()
    if not job_id:
        raise HTTPException(status_code=400, detail="job_id is required")
    try:
        return careers.apply(me["tenant_id"], me["email"], job_id, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/careers/applications")
def careers_applications(me: dict = Depends(auth.current_applicant)):
    return {"applications": careers.my_applications(me["tenant_id"], me["email"])}


@router.post("/careers/resume-url")
def careers_resume_url(body: dict, me: dict = Depends(auth.current_applicant)):
    """Presigned upload for the applicant's résumé. Frontend PUTs the file to the
    returned URL, then sends `key` with the application."""
    import re
    from app.infra.storage import media
    fn = (body.get("filename") or "resume.pdf")
    ext = fn.rsplit(".", 1)[-1].lower() if "." in fn else "pdf"
    if ext not in ("pdf", "doc", "docx"):
        ext = "pdf"
    key = f"{careers.resume_prefix(me['tenant_id'], me['email'])}{new_id('cv')}.{ext}"
    # The stored type follows the extension we chose, never the caller's claim.
    ct = {"pdf": "application/pdf", "doc": "application/msword",
          "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}[ext]
    return {"upload_url": media.presign_put(key, ct), "key": key}
