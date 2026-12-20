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

from fastapi import APIRouter, Depends, Header, HTTPException, Request, BackgroundTasks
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
from app.modules.talent_acquisition import skills_taxonomy as taxonomy_mod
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
    # A Hiring Manager (line manager / HOD) raises a partial requisition that routes
    # to the division's HRBP to complete and post; HR/HRBP/admin raise the full one.
    hm_stage = scope.is_scoped(me)
    if hm_stage:
        body["owner_email"] = me.get("email")
        body["created_by"] = me.get("email")
        if not str(body.get("hiring_manager") or "").strip():
            body["hiring_manager"] = me.get("name") or me.get("email")
    try:
        req = ta.create_requisition(tenant, body, base_url=config.PUBLIC_API_BASE_URL,
                                    stage="hm" if hm_stage else "full")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    detail = (f"Raised the requisition for {req.get('job_title')} and routed it to the "
              f"{req.get('division')} HRBP"
              if hm_stage else
              f"Raised the requisition for {req.get('job_title')} and sent it to "
              f"{len(req.get('approvers') or [])} approver(s)")
    # Tell the raise UI who must sign off next. A Hiring Manager / TA raiser is NOT
    # on the approver chain — their requisition is routed for sign-off the moment it
    # is raised — so the UI must not offer them an "approve" action they can't perform.
    req["approval"] = ta.approval_view(req, me.get("email"), me.get("role"))
    activity.record_for(me, tenant, "requisition_raised", detail, requisition=req)
    return req


@router.get("/ta/requisitions")
def list_requisitions(me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    reqs = scope.visible_requisitions(me, current_tenant(me, x_tenant_id))
    # Attach the role-aware approval summary (who's pending, is it my turn, what's
    # next) so the list can say exactly whose approval each one is waiting on.
    for r in reqs:
        r["approval"] = ta.approval_view(r, me.get("email"), me.get("role"))
    return {"requisitions": reqs}


@router.get("/ta/role-competencies")
def ta_role_competencies(title: str, grade: str = "", division: str = "",
                         me: dict = Depends(auth.current_staff)):
    """Read-only: the competencies (with required levels) a role maps to in the
    JazzWorld skills taxonomy. Used by the guided tour to show a real role's
    competency profile exactly as the requisition chat does. Creates nothing."""
    r = taxonomy_mod.find_role(title or "", grade or "", division or "")
    if r.get("status") == "matched" and r.get("role"):
        return {"role": r["role"], "competencies": taxonomy_mod.role_competencies(r["role"])}
    return {"role": None, "competencies": []}


# ── Conversational requisition builder (Alex chat) ──────────────────────────────
@router.post("/ta/requisition-chat")
def requisition_chat(body: dict, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    # Each chat turn is a question to Alex and uses one of today's allowance.
    from app.modules.copilot import quota
    quota.consume(tenant, me, "text")
    b = dict(body or {})
    # A Hiring Manager (line manager / HOD) raising one gets the HM flow: no interview
    # panel question (the HRBP adds that when they complete and post it).
    return ta_chat.requisition_chat(tenant, b.get("messages") or [], b.get("slots") or {},
                                    stage="hm" if scope.is_scoped(me) else "full")


_REQ_DOC_EXT = {"pdf": "application/pdf", "doc": "application/msword",
                "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "txt": "text/plain"}


@router.post("/ta/requisitions/document-url")
def requisition_document_url(body: dict, me: dict = Depends(auth.current_staff),
                             x_tenant_id: str | None = Header(default=None)):
    """Presigned upload for a supporting document in the requisition chat (an existing
    JD, a hiring brief, an org note). The frontend PUTs the file to the returned URL,
    then calls /ta/requisitions/read-document with the returned `key`."""
    from app.infra.storage import media
    tenant = current_tenant(me, x_tenant_id)
    fn = (body or {}).get("filename") or "document.pdf"
    ext = fn.rsplit(".", 1)[-1].lower() if "." in fn else "pdf"
    if ext not in _REQ_DOC_EXT:
        raise HTTPException(status_code=400, detail="Upload a PDF, Word (.doc/.docx) or text file.")
    key = f"requisition-docs/{tenant}/{new_id('reqdoc')}.{ext}"
    return {"upload_url": media.presign_put(key, _REQ_DOC_EXT[ext]), "key": key}


@router.post("/ta/requisitions/read-document")
def requisition_read_document(body: dict, request: Request,
                              me: dict = Depends(auth.current_staff),
                              x_tenant_id: str | None = Header(default=None)):
    """Read a just-uploaded requisition document (OCR) and return its text, so Alex can
    ground the requisition and its JD in it. Rate-limited — it runs OCR."""
    rate_limit(request, "ta-read-document", config.RL_PUBLIC_POST)
    from app.modules.candidates import resume as resume_mod
    tenant = current_tenant(me, x_tenant_id)
    key = (body or {}).get("key") or ""
    # Only read a document this tenant just uploaded through document-url above.
    if not key.startswith(f"requisition-docs/{tenant}/") or ".." in key:
        raise HTTPException(status_code=400, detail="Unknown document.")
    try:
        text = (resume_mod.extract_text(key) or "").strip()
    except Exception as exc:  # noqa: BLE001
        log.warning("requisition doc read failed for %s: %s", key, exc)
        raise HTTPException(status_code=422,
                            detail="I couldn't read that document — try a PDF or Word file with selectable text.")
    if not text:
        raise HTTPException(status_code=422, detail="That document looks empty or unreadable.")
    MAX = 8000
    return {"key": key, "text": text[:MAX], "truncated": len(text) > MAX}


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
    req["approval"] = ta.approval_view(req, me.get("email"), me.get("role"))
    return req


@router.delete("/ta/requisitions/{requisition_id}")
def delete_requisition(requisition_id: str, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    """Permanently remove a requisition (a draft, a pending one, or a test that was
    never approved). A posted requisition's live job is removed with it, unless the
    job already has applicants — then it is kept and this is refused (close it)."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        result = ta.delete_requisition(tenant, requisition_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    try:
        activity.record_for(me, tenant, "requisition_deleted",
                            f"Deleted the requisition for {result.get('job_title') or 'a role'}")
    except Exception as exc:  # noqa: BLE001 — logging must never fail the action
        log.warning("requisition-delete activity log failed for %s: %s", requisition_id, exc)
    return result


@router.post("/ta/requisitions/{requisition_id}/resend")
def resend_approvals(requisition_id: str, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    req = ta.get_requisition(tenant, requisition_id)
    if not req:
        raise HTTPException(status_code=404, detail="Requisition not found")
    ta.send_approval_emails(tenant, req, base_url=config.PUBLIC_API_BASE_URL)
    return {"ok": True}


def _post_job_in_background(tenant_id: str) -> None:
    """Publish an approved requisition's job via the Job Posting Agent. Runs in a
    BackgroundTask so an interactive approve/complete returns at once: the agent's
    LLM and external-posting calls are slow, and running them inside the request
    makes a successful approval time out at the gateway and look failed to the user.
    Best-effort — the autonomous agents tick stays the backstop if this run fails."""
    try:
        agents_store.ensure_defaults(tenant_id)
        agent_runtime.run_agent_once(
            tenant_id, agents_store.agent_id_for(agents_store.KIND_JOB_POSTING))
    except Exception as exc:  # noqa: BLE001
        log.warning("job-posting run failed for %s: %s", tenant_id, exc)


@router.post("/ta/requisitions/{requisition_id}/approve")
def approve_requisition(requisition_id: str, background: BackgroundTasks,
                        me: dict = Depends(auth.current_staff),
                        x_tenant_id: str | None = Header(default=None)):
    """Approve this requisition in-app. SEQUENTIAL: only the current approver may
    approve (an admin may act for them). The chain advances; once the last
    approver signs off, the Job Posting Agent posts the role (in the background, so
    this request returns at once instead of blocking on the agent)."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        req = ta.approve_in_app(tenant, requisition_id, me.get("email") or "", me.get("role"))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if req.get("status") == ta.APPROVED:
        background.add_task(_post_job_in_background, tenant)
    out = ta.get_requisition(tenant, requisition_id) or req
    out["approval"] = ta.approval_view(out, me.get("email"), me.get("role"))
    return out


_HRBP_COMPLETE_ROLES = {"hrbp", "hr", "admin", "super_admin", "tenant_admin"}


@router.post("/ta/requisitions/{requisition_id}/hrbp-complete")
def hrbp_complete_requisition(requisition_id: str, body: dict,
                              background: BackgroundTasks,
                              me: dict = Depends(auth.current_staff),
                              x_tenant_id: str | None = Header(default=None)):
    """The division HRBP completes an HM-raised requisition — interview panel,
    internal vs external, how long to accept applications — and posts the job. The
    HRBP's submit is the gate (no separate approval). External → the Job Posting
    Agent publishes to LinkedIn + careers; internal → the internal jobs section only.
    (scope.gate already limits an HRBP to their own division's requisitions.)"""
    if (me.get("role") or "").lower() not in _HRBP_COMPLETE_ROLES:
        raise HTTPException(status_code=403, detail="Only an HRBP (or HR) can complete and post a requisition")
    tenant = current_tenant(me, x_tenant_id)
    body = dict(body or {})
    body.setdefault("completed_by", me.get("email"))
    try:
        req = ta.hrbp_complete(tenant, requisition_id, body, base_url=config.PUBLIC_API_BASE_URL)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    if req.get("post_requested") and not req.get("job_id"):
        background.add_task(_post_job_in_background, tenant)
    out = ta.get_requisition(tenant, requisition_id)
    activity.record_for(me, tenant, "requisition_posted",
                        f"Completed and posted the requisition for {out.get('job_title')} "
                        f"({'external' if out.get('posting_type') == 'external' else 'internal'})",
                        requisition=out)
    return out


@router.post("/ta/requisitions/{requisition_id}/hrbp-chat")
def hrbp_requisition_chat(requisition_id: str, body: dict,
                          me: dict = Depends(auth.current_staff),
                          x_tenant_id: str | None = Header(default=None)):
    """Conversational HRBP completion: Alex asks the panel, internal/external and the
    application window for an HM-raised requisition; the frontend then posts via
    /hrbp-complete. (scope.gate limits an HRBP to their own division's requisitions.)"""
    if (me.get("role") or "").lower() not in _HRBP_COMPLETE_ROLES:
        raise HTTPException(status_code=403, detail="Only an HRBP (or HR) can complete a requisition")
    tenant = current_tenant(me, x_tenant_id)
    if not ta.get_requisition(tenant, requisition_id):
        raise HTTPException(status_code=404, detail="Requisition not found")
    from app.modules.copilot import quota
    quota.consume(tenant, me, "text")
    b = dict(body or {})
    return ta_chat.hrbp_chat(tenant, requisition_id, b.get("messages") or [], b.get("slots") or {})


@router.post("/ta/requisitions/{requisition_id}/return")
def return_requisition(requisition_id: str, body: dict = None,
                       me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    """The current approver returns the requisition to the requester for changes."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        ta.return_for_changes(tenant, requisition_id, me.get("email") or "",
                              (body or {}).get("note") or "", me.get("role"))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    out = ta.get_requisition(tenant, requisition_id)
    out["approval"] = ta.approval_view(out, me.get("email"), me.get("role"))
    return out


@router.post("/ta/requisitions/{requisition_id}/remind")
def remind_requisition(requisition_id: str, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    """Re-send the approval request to whoever's turn it is now (a nudge)."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        return ta.remind_current_approver(tenant, requisition_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/ta/requisitions/{requisition_id}/resubmit")
def resubmit_requisition(requisition_id: str, me: dict = Depends(auth.current_staff),
                         x_tenant_id: str | None = Header(default=None)):
    """The requester re-opens the approval chain after making changes."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        ta.resubmit_for_approval(tenant, requisition_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    out = ta.get_requisition(tenant, requisition_id)
    out["approval"] = ta.approval_view(out, me.get("email"), me.get("role"))
    return out


# ═══ Offboarding Buddy (Jazzmin) single sign-on hand-off ════════════════════
@router.get("/ta/offboarding/sso-url")
def offboarding_sso_url(me: dict = Depends(auth.current_person),
                        x_tenant_id: str | None = Header(default=None)):
    """Mint a short-lived, signed token carrying the signed-in user's identity and
    return the Jazzmin URL to open with it, so Offboarding Buddy trusts who they
    are without a second sign-in. The token is signed with a secret shared only
    between the two backends and expires in 60 seconds."""
    import time
    import jwt
    if not config.SSO_SHARED_SECRET:
        raise HTTPException(status_code=503,
                            detail="Offboarding single sign-on isn't configured yet (SSO_SHARED_SECRET).")
    email = (me.get("email") or "").strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Your account has no email to hand off.")
    now = int(time.time())
    token = jwt.encode(
        {"email": email, "name": me.get("name") or "", "iss": "nucleus", "aud": "jazzmin",
         "iat": now, "exp": now + 60},
        config.SSO_SHARED_SECRET, algorithm="HS256")
    base = (config.OFFBOARDING_PUBLIC_URL or "").rstrip("/")
    return {"url": f"{base}/sso?t={token}"}


def _name_from_email(email: str) -> str:
    """A display name from a work email ("amreen.khan@jazz.com.pk" -> "Amreen Khan")
    — used only to name an HRBP when the directory has no better source."""
    local = (email or "").split("@")[0]
    parts = [re.sub(r"\d+$", "", p) for p in local.split(".") if p]
    return " ".join(w.capitalize() for w in parts if w)


@router.get("/ta/offboarding/employee-context")
def offboarding_employee_context(authorization: str | None = Header(default=None)):
    """Declared cross-module flow for Offboarding Buddy (Jazzmin): given a request
    signed with the shared SSO secret (iss "jazzmin", aud "nucleus") that names an
    employee's email, return only the HR context Jazzmin needs to personalise the exit
    interview — division, grade, region, tenure (whole years), their line manager
    (from the Entra / MS Teams directory, as TA uses) and the division's HRBP. Nucleus
    does every read; Jazzmin never touches the HR warehouse or the directory. No CNIC
    or any other sensitive field is returned."""
    import jwt
    from app.modules.talent_acquisition import hr_people
    from app.modules.integrations import org_directory as org
    if not config.SSO_SHARED_SECRET:
        raise HTTPException(status_code=503, detail="Offboarding single sign-on isn't configured yet.")
    token = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else ""
    try:
        claims = jwt.decode(token, config.SSO_SHARED_SECRET, algorithms=["HS256"],
                            issuer="jazzmin", audience="nucleus")
    except Exception:  # noqa: BLE001 — any verification failure is a 401
        raise HTTPException(status_code=401, detail="Invalid or expired request.")
    email = (claims.get("email") or "").strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="No employee email in the request.")

    ctx = hr_people.context_by_email(email) or {}
    # Line manager from the Entra / MS Teams directory (the source TA uses), with the
    # HR record's manager as a fallback when the directory has nothing.
    mgr_name, mgr_email = ctx.get("manager_name") or "", ctx.get("manager_email") or ""
    try:
        d = org.lookup(email) if org.configured() else None
        if d and d.get("manager"):
            mgr_name = d["manager"].get("name") or mgr_name
            mgr_email = d["manager"].get("email") or mgr_email
    except Exception as exc:  # noqa: BLE001 — never fail the context on a directory hiccup
        log.warning("offboarding context directory lookup failed for %s: %s", email, exc)

    division = ctx.get("division") or ""
    hrbp = [{"name": _name_from_email(e), "email": e}
            for e in config.HRBP_BY_DIVISION.get(division, [])]
    return {
        "email": email,
        "division": division,
        "grade": ctx.get("grade") or "",
        "region": ctx.get("region") or "",
        "tenure_years": ctx.get("tenure_years"),
        "tenure_months": ctx.get("tenure_months"),
        "line_manager": {"name": mgr_name, "email": mgr_email} if (mgr_name or mgr_email) else None,
        "hrbp": hrbp,
    }


# ═══ Ascend (learning platform) single sign-on hand-off ═════════════════════
@router.get("/ta/ascend/sso-url")
def ascend_sso_url(me: dict = Depends(auth.current_person),
                   x_tenant_id: str | None = Header(default=None)):
    """Mint a short-lived, signed token carrying the signed-in user's identity and
    return the Ascend URL to open with it, so Ascend trusts who they are without a
    second sign-in (it signs them into their existing learner/admin account). The
    token is signed with a secret shared only with Ascend and expires in 60 seconds."""
    import time
    import jwt
    if not config.ASCEND_SSO_SECRET:
        raise HTTPException(status_code=503,
                            detail="Ascend single sign-on isn't configured yet (ASCEND_SSO_SECRET).")
    email = (me.get("email") or "").strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Your account has no email to hand off.")
    now = int(time.time())
    token = jwt.encode(
        {"email": email, "name": me.get("name") or "", "iss": "nucleus", "aud": "ascend",
         "iat": now, "exp": now + 60},
        config.ASCEND_SSO_SECRET, algorithm="HS256")
    base = (config.ASCEND_PUBLIC_URL or "").rstrip("/")
    return {"url": f"{base}/sso?t={token}"}


# ═══ HR dashboard (live figures only) ═══════════════════════════════════════
@router.get("/ta/dashboard")
def hr_dashboard(year: int | None = None, division: str = "", me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    """The HR dashboard's figures, counted from live requisitions, candidates
    and resignations. Filters: year, division."""
    from app.modules.talent_acquisition import hr_dashboard as dash
    allowed = scope.my_divisions(me) if scope.is_division_scoped(me) else None
    return dash.dashboard(current_tenant(me, x_tenant_id), year, division, allowed_divisions=allowed)


# ═══ Admin: go-live reset (delete every hiring and people record) ═══════════
@router.get("/admin/data-reset")
def data_reset_preview(me: dict = Depends(auth.current_super_admin),
                       x_tenant_id: str | None = Header(default=None)):
    """Admin only. What a go-live reset would delete (counts only) and keep."""
    from app.modules.talent_acquisition import data_reset
    return data_reset.preview(current_tenant(me, x_tenant_id))


@router.post("/admin/data-reset")
def data_reset_start(body: dict, request: Request, me: dict = Depends(auth.current_super_admin),
                     x_tenant_id: str | None = Header(default=None)):
    """Admin only. Start the go-live reset; needs the exact confirmation phrase.
    Deletes in the background; GET shows progress."""
    from app.core.deps import audit as security_audit
    from app.modules.talent_acquisition import data_reset
    tenant = current_tenant(me, x_tenant_id)
    try:
        out = data_reset.start(tenant, str((body or {}).get("phrase") or ""), me.get("email") or "admin")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    security_audit("go_live_reset_started", request, role=me.get("role"))
    return out


# ═══ Admin: one-time demo/test-data cleanup ═════════════════════════════════
@router.post("/ta/admin/cleanup-demo-data")
def cleanup_demo_data(body: dict = None, me: dict = Depends(auth.current_super_admin),
                      x_tenant_id: str | None = Header(default=None)):
    """Admin-only. Keep only the named roles and remove every OTHER job together
    with its candidates and their interview artifacts. DRY RUN unless the body
    has confirm=true — then it actually deletes. Returns counts (never PII)."""
    tenant = current_tenant(me, x_tenant_id)
    b = body or {}
    keep = b.get("keep_titles") or ["AI Engineer"]
    confirm = bool(b.get("confirm"))
    from app.modules.talent_acquisition import demo_cleanup
    try:
        if b.get("scope") == "full":
            return demo_cleanup.full_cleanup(tenant, keep, confirm)
        return demo_cleanup.plan_and_run(tenant, keep, confirm)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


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
def approve_jd(requisition_id: str, background: BackgroundTasks,
               me: dict = Depends(auth.current_staff),
               x_tenant_id: str | None = Header(default=None)):
    """Human-in-the-loop approves the JD → the Job Posting Agent publishes (in the
    background, so this request returns at once instead of blocking on the agent)."""
    tenant = current_tenant(me, x_tenant_id)
    try:
        ta.approve_jd(tenant, requisition_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    background.add_task(_post_job_in_background, tenant)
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
    if scope.is_division_scoped(me):        # HRBP / TA: their division(s) only
        divs = scope.my_divisions(me)
        rows = [r for r in rows if (r.get("division") or "").strip() in divs]
    elif scope.is_scoped(me):               # line manager / HOD: their own people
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


@router.get("/ta/resignations/approve/{token}")
def approve_resignation_confirm(token: str):
    """Public: the line manager / HOD clicked Approve in their email. Shows a
    confirmation button; nothing is recorded until it is pressed."""
    try:
        res = ta.peek_resignation_token(token)
    except ValueError as exc:
        return _decision_page("Link invalid", str(exc), ok=False)
    if res.get("status") == ta.RES_APPROVED:
        return _decision_page(
            "Already approved",
            f"{res.get('employee_name') or 'This'}'s resignation has already been approved — "
            "the employee has been sent their exit-interview instructions.")
    return _confirm_page(
        "Approve resignation?",
        f"Confirm that you approve {res.get('employee_name') or 'this employee'}'s resignation. "
        "They will then be emailed instructions to complete their exit interview on Jazzmin.",
        "Approve resignation")


@router.post("/ta/resignations/approve/{token}")
def approve_resignation_action(token: str, request: Request):
    """Public: the line manager / HOD confirmed the approval → the employee is
    emailed their exit-interview instructions."""
    rate_limit(request, "email-decision", config.RL_PUBLIC_POST)
    try:
        res = ta.approve_resignation_by_token(token)
    except ValueError as exc:
        return _decision_page("Link invalid", str(exc), ok=False)
    return _decision_page(
        "Resignation approved",
        f"Thank you. {res.get('employee_name') or 'The employee'}'s resignation is approved, and "
        "they have been emailed instructions to complete their exit interview on Jazzmin.")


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
        res = ta.create_resignation_alert(tenant, payload)
        # Immediately email the line manager + HOD (resolved from the directory)
        # for approval; approving triggers the exit-interview email to the employee.
        return ta.request_resignation_approval(tenant, res, base_url=config.PUBLIC_API_BASE_URL)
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
        # Per-stage breakdown + the one action waiting, so the hiring overview can
        # show each role's pipeline health without a second round-trip per role.
        stage_counts: dict = {}
        for c in applicants:
            s = ta_pipeline.derive_stage(c)
            stage_counts[s] = stage_counts.get(s, 0) + 1
        owner = (r.get("requisition_owner") or r.get("hiring_manager")
                 or r.get("owner_email") or "")
        # The LIVE advertising state, not where it was first posted: a job pulled
        # off LinkedIn (linkedin_excluded) is "Careers site only" now, so the tab
        # must reflect that instead of the frozen posted_channels.
        job = jobs_mod.get_job(tenant, r["job_id"]) or {}
        linkedin_excluded = bool(job.get("linkedin_excluded"))
        out.append({
            "requisition_id": r["requisition_id"],
            "job_id": r["job_id"],
            "job_title": r["job_title"],
            "location": r.get("location"),
            "department": r.get("department") or r.get("division"),
            "apply_url": r.get("apply_url"),
            "posted_at": r.get("posted_at"),
            "posted_channels": r.get("posted_channels", []),
            "linkedin_excluded": linkedin_excluded,
            "publication": linkedin_feed_mod.publication_status(job),
            "applicant_count": len(applicants),
            "stage_counts": stage_counts,
            "owner": owner,
            "owner_email": (r.get("owner_email") or r.get("hiring_manager") or ""),
            "next_action": _posting_action(stage_counts, len(applicants)),
        })
    return {"postings": out}


# The one thing waiting to be done on a role, from its pipeline shape — shown as
# the "action" on the hiring overview so a recruiter knows where to look next.
def _posting_action(sc: dict, applicants: int) -> str:
    if applicants == 0:
        return "Waiting for applicants"
    if sc.get("INTERVIEW_2"):
        return "Decide: hire or reject"
    if sc.get("LONGLIST"):
        return "Shortlist candidates"
    if sc.get("APPLIED"):
        return "Screen new applicants"
    if sc.get("CULTURE_QUOTIENT"):
        return "Review culture fit"
    if sc.get("INTERVIEW_1"):
        return "Interviews in progress"
    if sc.get("SHORTLIST"):
        return "Invite to interview"
    if sc.get("OFFER"):
        return "Offer out"
    return "Review pipeline"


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


# ═══ Hiring decision (per job): see everyone interviewed + decide ═══════════
@router.get("/ta/jobs/{job_id}/decisions")
def job_decisions(job_id: str, me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    """Everyone interviewed for this job with their scores side by side, for the
    Hiring Decision tab."""
    tenant = current_tenant(me, x_tenant_id)
    return ta_pipeline.decisions(tenant, job_id)


@router.post("/ta/candidates/{candidate_id}/decision")
def set_candidate_decision(candidate_id: str, body: dict,
                           me: dict = Depends(auth.current_staff),
                           x_tenant_id: str | None = Header(default=None)):
    """Record the recruiter's hire / consider-later / not-selected decision — a
    tag on the candidate, not a stage move. An empty decision clears it."""
    tenant = current_tenant(me, x_tenant_id)
    cand = scope.candidate(tenant, candidate_id)
    if not cand:
        raise HTTPException(status_code=404, detail="Candidate not found")
    try:
        return ta_pipeline.set_decision(
            tenant, candidate_id, (body or {}).get("decision"),
            by=me.get("name") or me.get("email") or me.get("sub", "recruiter"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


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


@router.delete("/ta/candidates/{candidate_id}")
def delete_candidate(candidate_id: str, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    """Permanently remove a candidate and everything attached to them (ATS profile,
    interviews + results + integrity, communications). For clearing a test or
    duplicate applicant so the pipeline is clean. No undo."""
    tenant = current_tenant(me, x_tenant_id)
    if not scope.candidate(tenant, candidate_id):
        raise HTTPException(status_code=404, detail="Candidate not found")
    from app.modules.candidates import service as cand_service
    try:
        return cand_service.delete_candidate(tenant, candidate_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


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


@router.post("/ta/jobs/{job_id}/linkedin-exclude")
def set_job_linkedin_exclude(job_id: str, body: dict = None,
                             me: dict = Depends(auth.current_staff),
                             x_tenant_id: str | None = Header(default=None)):
    """Remove a job from (or add it back to) the LinkedIn XML feed.

    An excluded job stops being served in /public/feeds/linkedin.xml at once, so
    LinkedIn drops it on its next crawl (there is no instant push from LinkedIn's
    side). The job stays live on the careers site. Body: {"excluded": true|false};
    defaults to true (remove)."""
    tenant = current_tenant(me, x_tenant_id)
    excluded = bool((body or {}).get("excluded", True))
    try:
        job = jobs_mod.set_linkedin_excluded(tenant, job_id, excluded)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    title = job.get("title") or "the job"
    # The flag is already saved; logging it must never fail the action.
    try:
        activity.record_for(
            me, tenant,
            "job_linkedin_excluded" if excluded else "job_linkedin_included",
            f"Removed {title} from the LinkedIn feed" if excluded
            else f"Added {title} back to the LinkedIn feed",
            job_id=job_id)
    except Exception as exc:  # noqa: BLE001
        log.warning("linkedin-exclude activity log failed for %s: %s", job_id, exc)
    return {"ok": True, "excluded": excluded, "job_id": job_id}


@router.post("/ta/jobs/{job_id}/pause")
def pause_job_hiring(job_id: str, body: dict = None,
                     me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    """Pause or resume hiring for a job. Paused → it stops accepting applications and
    drops out of the LinkedIn feed; resume → it reopens. Body: {"paused": true|false}
    (defaults to true)."""
    tenant = current_tenant(me, x_tenant_id)
    paused = bool((body or {}).get("paused", True))
    try:
        job = jobs_mod.set_hiring_paused(tenant, job_id, paused)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    title = job.get("title") or "the job"
    try:
        activity.record_for(
            me, tenant, "job_hiring_paused" if paused else "job_hiring_resumed",
            f"Paused hiring for {title}" if paused else f"Resumed hiring for {title}",
            job_id=job_id)
    except Exception as exc:  # noqa: BLE001
        log.warning("pause-hiring activity log failed for %s: %s", job_id, exc)
    return {"ok": True, "paused": paused, "job_id": job_id, "status": job.get("status")}


@router.post("/ta/jobs/{job_id}/extend-deadline")
def extend_job_deadline(job_id: str, body: dict = None,
                        me: dict = Depends(auth.current_staff),
                        x_tenant_id: str | None = Header(default=None)):
    """Extend (or set) a job's application deadline so more candidates can apply.
    Body: {"last_date_to_apply": "2026-02-15T17:00" | "2026-02-15"}."""
    tenant = current_tenant(me, x_tenant_id)
    new_deadline = str((body or {}).get("last_date_to_apply") or "").strip()
    if not new_deadline:
        raise HTTPException(status_code=400, detail="last_date_to_apply is required")
    try:
        job = jobs_mod.set_apply_deadline(tenant, job_id, new_deadline)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    title = job.get("title") or "the job"
    try:
        activity.record_for(
            me, tenant, "job_deadline_extended",
            f"Extended the application deadline for {title} to {new_deadline}",
            job_id=job_id)
    except Exception as exc:  # noqa: BLE001
        log.warning("extend-deadline activity log failed for %s: %s", job_id, exc)
    return {"ok": True, "job_id": job_id, "last_date_to_apply": job.get("last_date_to_apply")}


# ═══ Manual stage gates — Moxiv → Culture Quotient, Culture Quotient → Panel ═
@router.post("/ta/jobs/{job_id}/culture/run")
def promote_to_culture(job_id: str, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    """Promote the top N% (by Moxiv score) of this job's Moxiv-stage candidates to
    Culture Quotient — the manual gate between the AI interview and the cultural
    assessment. Advancing sends the Culture Quotient invite."""
    tenant = current_tenant(me, x_tenant_id)
    from app.modules.talent_acquisition import flow
    return flow.promote_moxiv_to_cq(
        tenant, job_id, by=f"{me.get('name') or 'Recruiter'} · Promote to Culture Quotient")


@router.post("/ta/jobs/{job_id}/panel/run")
def promote_to_panel(job_id: str, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    """Move everyone in this job's Culture Quotient stage on to the Panel Interview.
    Advancing auto-schedules each candidate's Teams panel (slot-picker email)."""
    tenant = current_tenant(me, x_tenant_id)
    from app.modules.talent_acquisition import flow
    return flow.advance_cq_to_panel(
        tenant, job_id, by=f"{me.get('name') or 'Recruiter'} · Move to Panel Interview")


# ═══ Directory typeahead — interviewer / people picker ══════════════════════
@router.get("/ta/directory/search")
def directory_search(q: str = "", me: dict = Depends(auth.current_staff)):
    """People matching a typed name/email fragment, from the Entra/MS Teams
    directory: name, job title, team and the email to save. Powers the
    interviewer picker when raising a requisition. Returns an empty list (not an
    error) when the directory isn't configured/reachable, so the picker degrades
    to manual entry."""
    from app.modules.integrations import org_directory as org
    try:
        return {"results": org.search(q, limit=10)}
    except org.DirectoryUnavailable:
        return {"results": [], "directory": "unavailable"}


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


@router.get("/public/cq/go/{token}")
def cq_go(token: str, request: Request):
    """Send the candidate to their Culture Quotient assessment.

    The invite email links HERE (same domain as the sender) rather than straight
    to culture-quotient.jazzworld.com.pk, so the mail isn't filtered out as a
    mismatched-domain link; this 302-redirects to the assessment portal."""
    rate_limit(request, "cq-go", config.RL_PUBLIC_POST)
    from app.modules.talent_acquisition import culture_quotient as cq
    try:
        claims = cq.read_go_token(token)
        url = cq.portal_url_for(claims["tenant_id"], claims["candidate_id"])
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


def _screen_on_apply(tenant_id: str) -> None:
    """Screen a just-submitted application immediately so its ATS scorecard and
    parsed résumé profile are ready the moment a recruiter opens the card — instead
    of waiting for the next autonomous screening tick. Best-effort: runs in the
    background, swallows errors, and the autonomous tick stays the backstop."""
    try:
        from app.modules.agents import store as agents_store
        from app.modules.agents import runtime as agent_runtime
        agent_runtime.run_agent_once(
            tenant_id, agents_store.agent_id_for(agents_store.KIND_SCREENING_RANKING))
    except Exception as exc:  # noqa: BLE001 — never let screening break an application
        log.warning("screen-on-apply failed for %s: %s", tenant_id, exc)


@router.post("/careers/apply")
def careers_apply(body: dict, background: BackgroundTasks,
                  me: dict = Depends(auth.current_applicant)):
    """Apply to a job from a signed-in account (profile is saved for next time).

    A new application is screened in the background right away, so its ATS
    scorecard and parsed profile are ready when a recruiter opens the card."""
    job_id = (body.get("job_id") or "").strip()
    if not job_id:
        raise HTTPException(status_code=400, detail="job_id is required")
    try:
        res = careers.apply(me["tenant_id"], me["email"], job_id, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if res.get("ok") and not res.get("already_applied"):
        background.add_task(_screen_on_apply, me["tenant_id"])
    return res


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


@router.post("/careers/parse-resume")
def careers_parse_resume(body: dict, request: Request,
                         me: dict = Depends(auth.current_applicant)):
    """Read the applicant's just-uploaded résumé and return fields to pre-fill the
    application form. Rate-limited — it runs OCR + a model call."""
    rate_limit(request, "careers-parse-resume", config.RL_PUBLIC_POST)
    try:
        return careers.parse_resume_for_form(me["tenant_id"], me["email"], (body or {}).get("key"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
