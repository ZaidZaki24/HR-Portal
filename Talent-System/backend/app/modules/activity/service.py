"""Write and read hiring activity log rows (see the package docstring)."""
import logging
import re
import time

from app.core import config
from app.core.utils import from_dynamo, new_id, now_iso, to_dynamo
from app.db import facade as db
from app.modules.talent_acquisition import pipeline as ta_pipeline
from app.modules.talent_acquisition import scope
from app.modules.talent_acquisition import service as ta

log = logging.getLogger("moxiv.activity")

STAGE_LABELS = {s["key"]: s["label"] for s in config.TA_PIPELINE_STAGES}

ROLE_LABELS = {
    "admin": "HR / TA", "recruiter": "HR / TA", "tenant_admin": "HR / TA",
    "super_admin": "HR / TA", "line_manager": "Line manager", "hod": "HOD",
    "approver": "Approver", "automation": "Automation",
}


def actor_of(me: dict) -> dict:
    """Who did it, from the token. The admin token's `sub` is a CNIC — a national
    ID — so it is never copied into the log."""
    role = me.get("role") or "staff"
    email = (me.get("email") or "").lower() or None
    name = me.get("name") or email or ROLE_LABELS.get(role, "Staff")
    return {"actor_email": email, "actor_name": name, "actor_role": role}


def record(tenant_id: str, actor: dict, action: str, message: str, *,
           requisition: dict | None = None, requisition_id: str | None = None,
           job_id: str | None = None, candidate: dict | None = None,
           meta: dict | None = None) -> None:
    """
    Append one log row. Never raises: a logging failure must not fail the action
    that was just performed.
    """
    try:
        req = requisition
        if req is None and requisition_id:
            req = ta.get_requisition(tenant_id, requisition_id)
        if req is None and job_id:
            req = scope.requisition_for_job(tenant_id, job_id)
        now = now_iso()
        item = {
            "tenant_id": tenant_id,
            # Nanosecond clock keeps same-second actions in the order they happened.
            "sk": f"{now}#{time.time_ns():020d}#{new_id('lg')[-4:]}",
            "at": now,
            "action": action,
            "message": message,
            **{k: actor.get(k) for k in ("actor_email", "actor_name", "actor_role")},
            "requisition_id": (req or {}).get("requisition_id") or requisition_id,
            "job_id": (req or {}).get("job_id") or job_id,
            "job_title": (req or {}).get("job_title"),
            "owner_emails": sorted(scope.owner_emails(req or {})),
            "candidate_id": (candidate or {}).get("candidate_id"),
            "candidate_name": (candidate or {}).get("name") or (candidate or {}).get("full_name"),
            "meta": meta or {},
        }
        db.put(config.T_ACTIVITY_LOGS, to_dynamo(item))
    except Exception as exc:  # noqa: BLE001
        log.warning("activity log write failed (%s): %s", action, exc)


def record_for(me: dict, tenant_id: str, action: str, message: str, **kw) -> None:
    record(tenant_id, actor_of(me), action, message, **kw)


# ── Actions logged automatically by the API middleware ─────────────────────
# (method, path regex, action, message). `{candidate}` / `{stage}` are filled
# from the candidate record after the action ran. Read-only calls and fetches
# are deliberately absent — the log is for decisions and changes.
_REQ = r"/ta/requisitions/(?P<rid>[^/]+)"
_JOB = r"/ta/jobs/(?P<job>[^/]+)"
_CAND = r"/ta/candidates/(?P<cand>[^/]+)"
_ROUTES = [
    ("POST", _REQ + r"/approve", "requisition_approved", "Approved the requisition and its JD"),
    ("POST", _REQ + r"/resend", "approvals_resent", "Re-sent the approval emails"),
    ("POST", _REQ + r"/post", "jd_drafted", "Drafted the job description"),
    ("PUT", _REQ + r"/jd", "jd_edited", "Edited the job description"),
    ("POST", _REQ + r"/jd/edit", "jd_edited", "Edited the job description with Alex"),
    ("POST", _REQ + r"/jd/regenerate", "jd_regenerated", "Regenerated the JD and re-sent it for approval"),
    ("POST", _REQ + r"/jd/approve", "jd_approved", "Approved the job description"),
    ("POST", _JOB + r"/shortlist/run", "shortlist_run", "Ran the shortlisting agent"),
    ("POST", _JOB + r"/shortlist/undo", "shortlist_undone", "Sent the shortlist back to the longlist"),
    ("POST", _CAND + r"/pipeline-stage", "candidate_moved", "Moved {candidate} to {stage}"),
    ("POST", _CAND + r"/culture-quotient/schedule", "cq_scheduled", "Scheduled a Culture Quotient assessment for {candidate}"),
    ("POST", _CAND + r"/culture-quotient/result", "cq_recorded", "Recorded a Culture Quotient result for {candidate}"),
    ("POST", _CAND + r"/ai-interview/schedule", "ai_interview_scheduled", "Scheduled an AI interview for {candidate}"),
    ("POST", _CAND + r"/ai-interview/resend", "ai_interview_resent", "Re-sent the AI interview link to {candidate}"),
    ("POST", _CAND + r"/ai-interview/re-evaluate", "ai_interview_reevaluated", "Re-evaluated {candidate}'s AI interview"),
    ("POST", _CAND + r"/ai-interview/again", "ai_interview_again", "Gave {candidate} another AI interview attempt"),
    ("DELETE", _CAND + r"/ai-interview", "ai_interview_deleted", "Deleted {candidate}'s AI interview"),
]
_ROUTES_RX = [(m, re.compile(f"^{rx}/?$"), a, msg) for m, rx, a, msg in _ROUTES]


def record_from_request(me: dict, method: str, path: str) -> None:
    """Log a successful hiring action identified by its route (see _ROUTES)."""
    for m, rx, action, message in _ROUTES_RX:
        hit = rx.match(path)
        if m != method or not hit:
            continue
        tenant = me.get("tenant_id")
        if not tenant:
            return
        g = hit.groupdict()
        cand = scope.candidate(tenant, g["cand"]) if g.get("cand") else None
        if g.get("cand") and not cand:
            return
        stage_key = ta_pipeline.derive_stage(cand) if cand else ""
        text = message.format(
            candidate=(cand or {}).get("name") or (cand or {}).get("email") or "a candidate",
            stage=STAGE_LABELS.get(stage_key, stage_key.title()))
        record_for(me, tenant, action, text, requisition_id=g.get("rid"),
                   job_id=g.get("job") or (cand or {}).get("job_id"), candidate=cand)
        return


def list_for(me: dict, tenant_id: str, requisition_id: str | None = None,
             limit: int = 300) -> list[dict]:
    """Newest first, only rows on requisitions the viewer can see."""
    visible = {r["requisition_id"] for r in scope.visible_requisitions(me, tenant_id)}
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, tenant_id)]
    rows = [r for r in rows if r.get("requisition_id") in visible
            and (not requisition_id or r.get("requisition_id") == requisition_id)]
    rows.sort(key=lambda r: r.get("sk") or "", reverse=True)
    for r in rows:
        r["actor_role_label"] = ROLE_LABELS.get(r.get("actor_role"), r.get("actor_role") or "")
    return rows[:limit]
