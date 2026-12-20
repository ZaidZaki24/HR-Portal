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
    "super_admin": "HR / TA", "hr": "HR / HRBP", "hiring_manager": "Line manager",
    "line_manager": "Line manager", "hod": "HOD", "approver": "Approver",
    "employee": "Employee", "automation": "Automation",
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
    # Beyond hiring: the Admin Console's Nucleus House shows these too.
    ("POST", r"/me/resignation", "resignation_submitted", "Submitted a resignation"),
    ("POST", r"/ta/resignations", "resignation_recorded", "Recorded a resignation"),
    ("POST", r"/ta/resignations/(?P<res>[^/]+)/accept", "resignation_accepted", "Accepted a resignation"),
    ("POST", r"/me/referral", "referral_submitted", "Referred someone for a job"),
    ("POST", r"/marketplace/opportunities", "opportunity_posted", "Posted an internal opportunity"),
    ("POST", r"/marketplace/opportunities/(?P<opp>[^/]+)/match", "opportunity_matched", "Ran matching for an opportunity"),
    ("POST", r"/marketplace/opportunities/(?P<opp>[^/]+)/status", "opportunity_status", "Changed an opportunity's status"),
    ("POST", r"/marketplace/opportunities/(?P<opp>[^/]+)/interest", "opportunity_interest", "Showed interest in an opportunity"),
    ("POST", r"/marketplace/applications/(?P<app>[^/]+)/decide", "opportunity_decided", "Decided on an opportunity application"),
    ("POST", r"/tenant/users", "access_granted", "Gave someone access to Nucleus"),
    ("DELETE", r"/tenant/users/(?P<user>[^/]+)", "access_removed", "Removed someone's access to Nucleus"),
    ("PUT", r"/admin/ai-settings", "ai_settings_changed", "Changed the AI settings (Alex's voice)"),
    ("POST", r"/agents/(?P<agent>[^/]+)/toggle", "agent_toggled", "Switched an assistant on or off"),
    ("PUT", r"/agents/(?P<agent>[^/]+)/config", "agent_configured", "Changed an assistant's settings"),
    ("POST", r"/agents/(?P<agent>[^/]+)/run-now", "agent_run_now", "Ran an assistant now"),
]
# Self-service routes an employee (not only staff) uses; logged for them too.
PERSON_LOGGED = re.compile(r"^/me/(resignation|referral)/?$|^/marketplace/opportunities/[^/]+/interest/?$")
_ROUTES_RX = [(m, re.compile(f"^{rx}/?$"), a, msg) for m, rx, a, msg in _ROUTES]

# ── Everything else anyone changes ─────────────────────────────────────────
# Any other successful change by a signed-in person is logged too, so the
# admin's Logs page shows every action on every page by HR, HRBPs, line
# managers, HODs and employees. (method, path regex, action, area, sentence);
# the area places it in a room of the Nucleus House.
_CQ = r"/ta/cq"
_GENERIC = [
    ("POST", r"/candidates", "candidate_added", "pipeline", "Added a candidate"),
    ("PUT", r"/candidates/(?P<cand>[^/]+)", "candidate_edited", "pipeline", "Edited {candidate}'s details"),
    ("POST", r"/candidates/(?P<cand>[^/]+)/advance", "candidate_advanced", "pipeline", "Moved {candidate} to the next stage"),
    ("POST", r"/candidates/(?P<cand>[^/]+)/message", "candidate_messaged", "pipeline", "Sent {candidate} a message"),
    ("POST", r"/candidates/(?P<cand>[^/]+)/note", "candidate_note", "pipeline", "Added a note on {candidate}"),
    ("DELETE", r"/ta/candidates/(?P<cand>[^/]+)", "candidate_deleted", "pipeline", "Removed a candidate"),
    ("POST", _CAND + r"/ai-interview/fetch-result", "ai_interview_fetched", "ai_interviews", "Fetched {candidate}'s AI interview result"),
    ("POST", _CAND + r"/ai-interview/review-room", "ai_interview_reviewed", "ai_interviews", "Opened {candidate}'s interview review"),
    ("POST", _CAND + r"/culture-quotient/fetch-report", "cq_report_fetched", "culture_quotient", "Fetched {candidate}'s Culture Quotient report"),
    ("POST", r"/jobs", "job_created", "jobs_postings", "Created a job"),
    ("PUT", r"/jobs/(?P<job>[^/]+)", "job_edited", "jobs_postings", "Edited a job"),
    ("DELETE", r"/jobs/(?P<job>[^/]+)", "job_deleted", "jobs_postings", "Deleted a job"),
    ("PUT", r"/jobs/(?P<job>[^/]+)/competencies", "job_competencies", "job_descriptions", "Changed a job's competencies"),
    ("PUT", r"/jobs/(?P<job>[^/]+)/pipeline", "job_pipeline", "pipeline", "Changed a job's hiring stages"),
    ("POST", r"/jobs/(?P<job>[^/]+)/invite", "job_invite", "pipeline", "Invited a candidate to apply"),
    ("POST", _JOB + r"/culture/run", "cq_round_run", "culture_quotient", "Sent the Culture Quotient round for a job"),
    ("POST", _JOB + r"/panel/run", "panel_round_run", "teams_interviews", "Sent candidates to the panel interview"),
    ("POST", r"/ta/moxiv/interviews/[^/]+/invite", "moxiv_invited", "ai_interviews", "Sent an AI interview invitation"),
    ("POST", r"/ta/moxiv/interviews/[^/]+/evaluate", "moxiv_evaluated", "ai_interviews", "Asked for an AI interview to be scored"),
    ("POST", r"/ta/moxiv/interviews/[^/]+/again", "moxiv_again", "ai_interviews", "Gave another AI interview attempt"),
    ("POST", r"/ta/moxiv/interviews/[^/]+/environment-review", "moxiv_env_review", "ai_interviews", "Reviewed an interview's integrity flags"),
    ("DELETE", r"/ta/moxiv/interviews/[^/]+", "moxiv_deleted", "ai_interviews", "Deleted an AI interview"),
    ("POST", r"/interviews/teams/schedule", "teams_scheduled", "teams_interviews", "Scheduled a Teams interview"),
    ("POST", r"/interviews/teams/[^/]+/transcript", "teams_transcript", "teams_interviews", "Added a Teams interview transcript"),
    ("POST", r"/interviews/scheduling/[^/]+/book", "interview_booked", "teams_interviews", "Booked an interview slot"),
    ("POST", r"/interviews/scheduling/[^/]+/reschedule", "interview_rescheduled", "teams_interviews", "Rescheduled an interview"),
    ("POST", _CQ + r"/candidates", "cq_candidate_added", "culture_quotient", "Added a candidate to Culture Quotient"),
    ("DELETE", _CQ + r"/candidates/[^/]+", "cq_candidate_removed", "culture_quotient", "Removed a Culture Quotient candidate"),
    ("POST", _CQ + r"/candidates/[^/]+/approve", "cq_approved", "culture_quotient", "Approved a Culture Quotient result"),
    ("POST", _CQ + r"/candidates/[^/]+/override", "cq_override", "culture_quotient", "Overrode a Culture Quotient result"),
    ("DELETE", _CQ + r"/candidates/[^/]+/result", "cq_result_removed", "culture_quotient", "Removed a Culture Quotient result"),
    ("PATCH", _CQ + r"/evaluation", "cq_evaluation", "culture_quotient", "Changed the Culture Quotient scoring"),
    ("POST", _CQ + r"/question-bank", "cq_question_added", "culture_quotient", "Added a Culture Quotient question"),
    ("PATCH", _CQ + r"/question-bank/[^/]+", "cq_question_edited", "culture_quotient", "Edited a Culture Quotient question"),
    ("DELETE", _CQ + r"/question-bank/[^/]+", "cq_question_removed", "culture_quotient", "Removed a Culture Quotient question"),
    ("PUT", _CQ + r"/roles/[^/]+/job-description", "cq_role_jd", "culture_quotient", "Edited a role's job description for Culture Quotient"),
    ("PUT", _CQ + r"/roles/[^/]+/mission-critical", "cq_role_critical", "culture_quotient", "Changed a role's mission-critical traits"),
    ("POST", _CQ + r"/scheduling/campaign", "cq_campaign", "culture_quotient", "Sent a Culture Quotient campaign"),
    ("POST", _CQ + r"/scheduling/sync", "cq_sync", "culture_quotient", "Synced Culture Quotient scheduling"),
    ("POST", r"/marketplace/employees", "employee_profile", "marketplace", "Updated an employee profile"),
    ("POST", r"/marketplace/seed", "marketplace_seed", "marketplace", "Loaded sample marketplace data"),
    ("PUT", r"/tenant/settings", "settings_changed", "admin_access", "Changed the organisation settings"),
    ("POST", r"/agents/approvals/[^/]+/decide", "agent_approval", "admin_access", "Decided on an assistant's request"),
    ("POST", r"/admin/platform/tenants", "tenant_created", "admin_access", "Created an organisation"),
    ("POST", r"/ta/sms/test", "sms_test", "admin_access", "Sent a test SMS"),
    ("POST", r"/workable/invite-to-interview", "workable_invite", "pipeline", "Invited a candidate to interview"),
    ("POST", r"/workable/match-roles", "workable_match", "pipeline", "Matched candidates to roles"),
    ("POST", r"/workable/rebuild-flat", "workable_rebuild", "pipeline", "Rebuilt the candidate list"),
    ("POST", _CAND + r"/decision", "candidate_decision", "pipeline", "Recorded a hiring decision for {candidate}"),
    ("POST", _REQ + r"/remind", "approval_reminder", "requisitions", "Sent the approvers a reminder"),
    ("POST", _REQ + r"/resubmit", "requisition_resubmitted", "requisitions", "Resubmitted the requisition for approval"),
    ("POST", _REQ + r"/return", "requisition_returned", "requisitions", "Sent the requisition back to the person who raised it"),
    ("POST", r"/integrations/webhooks", "webhook_added", "admin_access", "Set up a webhook to another system"),
    ("PUT", r"/admin/alex-limits", "alex_limits_changed", "alex", "Changed Alex's daily limits"),
    ("POST", r"/admin/data-reset", "data_reset", "admin_access", "Reset the data for go-live"),
    ("POST", r"/admin/db/fields", "db_field_added", "admin_access", "Added a field to a database table"),
    ("POST", r"/admin/db/rows", "db_row_added", "admin_access", "Added a row in the database"),
    ("PUT", r"/admin/db/rows", "db_row_edited", "admin_access", "Edited a row in the database"),
    ("POST", r"/admin/db/rows/delete", "db_row_deleted", "admin_access", "Deleted a row from the database"),
    ("POST", r"/admin/hr-sync/check", "hr_sync_checked", "admin_access", "Checked the HR data sync"),
    ("POST", r"/admin/hr-sync/run", "hr_sync_run", "admin_access", "Ran the HR data sync"),
    ("POST", r"/ta/admin/cleanup-demo-data", "demo_data_removed", "admin_access", "Removed the demo data"),
]
_GENERIC_RX = [(m, re.compile(f"^{rx}/?$"), a, area, msg) for m, rx, a, area, msg in _GENERIC]
# Never logged: signing in (the login audit has it), uploads and file links,
# chat turns, reads sent as POST, and paths whose endpoint logs itself.
_SKIP = re.compile(
    r"^/(auth|interview|identity|cv|blob|consent|public|careers|webhooks|integrations(?!/webhooks/?$))(/|$)"
    r"|-url/?$|^/copilot/|^/ta/requisition-chat|^/ta/requisitions/?$|^/me/hub-open"
    r"|^/ta/jobs/[^/]+/linkedin-exclude/?$"   # the endpoint logs this itself, with a clearer line
    r"|^/ta/requisitions/[^/]+/?$"            # deleting one: the endpoint logs it (requisition_deleted)
    r"|^/admin/(permissions|people)(/|$)"     # People & permissions log what changed, in words
    r"|^/me/page-open"
    r"|^/ta/(approve|reject|jd/approve|jd/reject|resignations/approve|resignations/route)/")
# Anything not listed above still gets a line, placed by its first path part.
_PREFIX_AREA = [("/ta/cq", "culture_quotient"), ("/ta/requisitions", "requisitions"), ("/ta/jobs", "pipeline"),
                ("/ta/candidates", "pipeline"), ("/ta/moxiv", "ai_interviews"), ("/ta/resignations", "resignations"),
                ("/candidates", "pipeline"), ("/jobs", "jobs_postings"), ("/interviews", "teams_interviews"),
                ("/marketplace", "marketplace"), ("/me/referral", "referrals"), ("/me/resignation", "resignations"),
                ("/tenant", "admin_access"), ("/agents", "admin_access"), ("/admin", "admin_access")]
_AREA_NAMES = {"culture_quotient": "Culture Quotient", "requisitions": "Requisitions",
               "pipeline": "the candidate pipeline", "ai_interviews": "AI interviews", "resignations": "Resignations",
               "jobs_postings": "Jobs", "teams_interviews": "Interviews", "marketplace": "the talent marketplace",
               "referrals": "Referrals", "admin_access": "settings"}


def _candidate_text(cand: dict | None) -> str:
    c = cand or {}
    return c.get("name") or c.get("full_name") or c.get("email") or "a candidate"


def record_from_request(me: dict, method: str, path: str) -> None:
    """Log a successful action identified by its route: hiring actions first
    (_ROUTES), then every other change anyone makes (_GENERIC, then a line
    placed by the path's first part)."""
    tenant = me.get("tenant_id")
    if not tenant:
        return
    for m, rx, action, message in _ROUTES_RX:
        hit = rx.match(path)
        if m != method or not hit:
            continue
        g = hit.groupdict()
        cand = scope.candidate(tenant, g["cand"]) if g.get("cand") else None
        if g.get("cand") and not cand:
            return
        stage_key = ta_pipeline.derive_stage(cand) if cand else ""
        text = message.format(
            candidate=_candidate_text(cand),
            stage=STAGE_LABELS.get(stage_key, stage_key.title()))
        record_for(me, tenant, action, text, requisition_id=g.get("rid"),
                   job_id=g.get("job") or (cand or {}).get("job_id"), candidate=cand)
        return
    if _SKIP.search(path):
        return
    for m, rx, action, area, message in _GENERIC_RX:
        hit = rx.match(path)
        if m != method or not hit:
            continue
        g = hit.groupdict()
        cand = None
        if g.get("cand"):
            try:
                cand = scope.candidate(tenant, g["cand"])
            except Exception:  # noqa: BLE001 - a lookup failure must not lose the line
                cand = None
        record_for(me, tenant, action, message.format(candidate=_candidate_text(cand)),
                   requisition_id=g.get("rid"),
                   job_id=g.get("job") or (cand or {}).get("job_id"), candidate=cand,
                   meta={"area": area, "label": message.split(" {")[0]})
        return
    area = next((a for prefix, a in _PREFIX_AREA if path.startswith(prefix)), "admin_access")
    verb = {"POST": "Made a change", "PUT": "Updated something", "PATCH": "Updated something",
            "DELETE": "Removed something"}.get(method, "Made a change")
    record_for(me, tenant, "page_action", f"{verb} in {_AREA_NAMES.get(area, 'Nucleus')}",
               meta={"area": area, "label": verb, "path": path, "method": method})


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


# ── Who opened what (views) ─────────────────────────────────────────────────
# Changes were always logged; opening things was not, so most of what managers
# and HR do (looking at candidates, reports, requisitions) never reached the
# admin's Logs page. Two kinds of view are logged now:
#   pages     the page someone opened (the app tells us: POST /me/page-open)
#   records   a sensitive record someone opened, seen by the API itself
#             (a candidate's profile, an interview report, a CQ report, ...)
# The same person opening the same thing again within VIEW_DEDUPE_SECONDS is
# one line, so moving around a page doesn't flood the log.
VIEW_DEDUPE_SECONDS = 30 * 60
_seen: dict[tuple[str, str], float] = {}
_seen_lock = __import__("threading").Lock()

# (path prefix, area, page name), longest prefix first.
PAGES = sorted([
    ("/dashboard", "admin_access", "the Dashboard"),
    ("/hub", "admin_access", "the Nucleus home page"),
    ("/talent-acquisition/new", "requisitions", "the Raise a requisition page"),
    ("/talent-acquisition", "requisitions", "the Requisition page"),
    ("/pipeline", "pipeline", "the Candidate Pipeline"),
    ("/logs", "admin_access", "the Logs page"),
    ("/jobs", "jobs_postings", "the Jobs page"),
    ("/candidates", "pipeline", "the Candidates page"),
    ("/interviews", "ai_interviews", "the Moxiv (AI interviews) page"),
    ("/evaluation", "ai_interviews", "an AI interview evaluation"),
    ("/teams-interviews", "teams_interviews", "the MS Teams Interview page"),
    ("/culture-quotient", "culture_quotient", "the Culture Quotient page"),
    ("/crm", "pipeline", "the CRM page"),
    ("/workable", "pipeline", "the candidate database"),
    ("/marketplace/opportunities", "marketplace", "the Opportunities page"),
    ("/marketplace/talent", "marketplace", "the Talent Pool"),
    ("/marketplace", "marketplace", "the Talent Marketplace"),
    ("/referral", "referrals", "the Referral page"),
    ("/resignation", "resignations", "the Resignation page"),
    ("/agents", "admin_access", "Agent Monitoring"),
    ("/automation", "admin_access", "the Automation page"),
    ("/organization", "admin_access", "the Organisation page"),
    ("/settings", "admin_access", "Settings"),
    ("/admin-console", "admin_access", "the Admin Console"),
    ("/profile", "admin_access", "their profile"),
    ("/copilot", "alex", "Alex"),
], key=lambda p: -len(p[0]))

# Records opened through the API: (path regex, area, sentence). {candidate} is
# filled from the candidate record.
_VIEWS = [(re.compile(f"^{rx}/?$"), area, msg) for rx, area, msg in [
    (r"/candidates/(?P<cand>[^/]+)", "pipeline", "Opened {candidate}'s profile"),
    (r"/candidates/(?P<cand>[^/]+)/timeline", "pipeline", "Read {candidate}'s communication log"),
    (r"/workable/candidates/[^/]+", "pipeline", "Opened a candidate in the candidate database"),
    (r"/ta/candidates/(?P<cand>[^/]+)/ai-interview/report", "ai_interviews", "Opened {candidate}'s AI interview report"),
    (r"/results/[^/]+/report", "ai_interviews", "Opened an AI interview report"),
    (r"/ta/moxiv/interviews/[^/]+", "ai_interviews", "Opened an AI interview (recording and integrity checks)"),
    (r"/ta/cq/candidates/[^/]+/(report|pdf)", "culture_quotient", "Opened a Culture Quotient report"),
    (r"/ta/cq/candidates/[^/]+/answers", "culture_quotient", "Read a candidate's Culture Quotient answers"),
    (r"/ta/requisitions/(?P<rid>[^/]+)", "requisitions", "Opened the requisition"),
    (r"/ta/jobs/(?P<job>[^/]+)/pipeline", "pipeline", "Opened the job's candidate pipeline"),
    (r"/ta/postings/(?P<job>[^/]+)/applicants", "pipeline", "Opened the job's applicants"),
    (r"/jobs/(?P<job>[^/]+)", "jobs_postings", "Opened the job"),
    (r"/ta/resignations/[^/]+", "resignations", "Opened a resignation"),
    (r"/marketplace/employees/[^/]+", "marketplace", "Opened an employee's profile"),
    (r"/admin/db/table", "admin_access", "Opened a database table in the Admin Console"),
]]


def is_view(path: str) -> bool:
    """Cheap check (no I/O) so ordinary GETs never leave the event loop."""
    return any(rx.match(path) for rx, _, _ in _VIEWS)


def _first_view(actor: str, what: str) -> bool:
    now = time.time()
    with _seen_lock:
        if len(_seen) > 20000:                       # forget old entries now and then
            for k in [k for k, t in _seen.items() if now - t > VIEW_DEDUPE_SECONDS]:
                _seen.pop(k, None)
        last = _seen.get((actor, what))
        if last and now - last < VIEW_DEDUPE_SECONDS:
            return False
        _seen[(actor, what)] = now
        return True


def _actor_key(me: dict) -> str:
    return (me.get("email") or me.get("sub") or "").lower()


def page_open(me: dict, tenant_id: str, path: str) -> bool:
    """Log the page someone opened (from the app). False when not logged."""
    path = "/" + "/".join(p for p in str(path or "").split("?")[0].split("/") if p)[:200]
    hit = next(((prefix, area, name) for prefix, area, name in PAGES
                if path == prefix or path.startswith(prefix + "/")), None)
    if not hit or not _first_view(_actor_key(me), "page:" + path):
        return False
    prefix, area, name = hit
    detail = path != prefix
    record_for(me, tenant_id, "page_opened", f"Opened {name}" + (" (a single record)" if detail else ""),
               meta={"area": area, "label": "Opened a page", "page": path, "kind": "view"})
    return True


def record_view(me: dict, path: str) -> None:
    """Log a sensitive record someone opened (called by the middleware for
    successful GETs). Never raises."""
    tenant = me.get("tenant_id")
    if not tenant:
        return
    for rx, area, message in _VIEWS:
        hit = rx.match(path)
        if not hit:
            continue
        if not _first_view(_actor_key(me), "view:" + path):
            return
        g = hit.groupdict()
        cand = None
        if g.get("cand"):
            try:
                cand = scope.candidate(tenant, g["cand"])
            except Exception:  # noqa: BLE001
                cand = None
        record_for(me, tenant, "record_viewed", message.format(candidate=_candidate_text(cand)),
                   requisition_id=g.get("rid"), job_id=g.get("job") or (cand or {}).get("job_id"),
                   candidate=cand, meta={"area": area, "label": "Opened a record", "kind": "view"})
        return
