"""
The Nucleus House: the Admin Console's one page for "is everything working,
and what happened?".

Two views over data that already exists, written for an admin who is not an
engineer:

  agent_health()  every agent with a plain status (Ready, Working, Needs
                  attention, Unavailable), what it does, its last completed task,
                  and each current problem explained in words: what happened,
                  what it affects, what to do and who resolves it. The raw error
                  stays available under `technical` for support staff.
  activity()      one timeline of everything done in Nucleus: people's actions
                  (the hiring activity log), agents' actions (their feeds) and
                  sign-ins (the login audit), each tagged with an area.

The house groups the areas into rooms; the frontend draws them.

Availability and the last task's result are separate facts and both are
reported: an agent can be available while one of its tasks failed.
"""
import hashlib
import logging
import re
from datetime import datetime, timedelta, timezone

from app.core import config, login_audit
from app.core.utils import from_dynamo
from app.db import facade as db
from app.modules.agents import store as agents_store

log = logging.getLogger("moxiv.activity.house")

READY, WORKING, ATTENTION, UNAVAILABLE = "ready", "working", "needs_attention", "unavailable"
_WINDOW = timedelta(hours=24)

# ── rooms and areas ─────────────────────────────────────────────────────────
AREA_LABELS = {
    "requisitions": "Requisitions", "job_descriptions": "Job descriptions",
    "jobs_postings": "Jobs & postings", "pipeline": "Candidate pipeline",
    "ai_interviews": "AI interviews", "culture_quotient": "Culture Quotient",
    "teams_interviews": "Teams interviews", "marketplace": "Talent marketplace",
    "referrals": "Referrals", "resignations": "Resignations", "alex": "Alex",
    "admin_access": "Admin & access",
}
# The house, top floor first. Each room holds one or more areas.
ROOMS = [
    {"key": "control", "name": "Control room", "floor": 3, "areas": ["admin_access"],
     "about": "Sign-ins, who has access, and assistant settings."},
    {"key": "alex", "name": "Alex's corner", "floor": 3, "areas": ["alex"],
     "about": "What people asked Alex to do."},
    {"key": "planning", "name": "Planning office", "floor": 2, "areas": ["requisitions", "job_descriptions"],
     "about": "Requisitions are raised and approved, and job descriptions are written."},
    {"key": "studio", "name": "Posting studio", "floor": 2, "areas": ["jobs_postings"],
     "about": "Approved requisitions become live jobs on the careers page and LinkedIn."},
    {"key": "marketplace", "name": "Talent marketplace", "floor": 3, "areas": ["marketplace"],
     "about": "Employees' skills, internal opportunities and career paths."},
    {"key": "pipeline", "name": "Pipeline hall", "floor": 1, "areas": ["pipeline"],
     "about": "Applications are scored, shortlisted and moved between stages."},
    {"key": "interviews", "name": "Interview room", "floor": 1, "areas": ["ai_interviews"],
     "about": "AI interviews (Moxiv) are sent, scored and ranked."},
    {"key": "cq", "name": "Culture Quotient lab", "floor": 1, "areas": ["culture_quotient"],
     "about": "Culture-fit assessments are sent and their results saved."},
    {"key": "panel", "name": "Panel room", "floor": 0, "areas": ["teams_interviews"],
     "about": "Microsoft Teams interviews are prepared and their results recorded."},
    {"key": "people", "name": "People desk", "floor": 0, "areas": ["referrals", "resignations"],
     "about": "Referrals and resignations."},
]
AREA_ROOM = {a: r["key"] for r in ROOMS for a in r["areas"]}

# ── the agents, in words a manager uses ────────────────────────────────────
AGENT_INFO = {
    "screening_ranking": ("Screening assistant", "pipeline",
                          "Reads and scores new applications against the job, invites strong fits to the "
                          "AI interview, and flags borderline ones for a recruiter."),
    "shortlist": ("Shortlisting assistant", "pipeline",
                  "Moves the highest-scoring applicants of each job from the Longlist to the Shortlist."),
    "round_one": ("Interview ranking assistant", "ai_interviews",
                  "Ranks finished AI interviews for each job and sends the top candidates on to the "
                  "Culture Quotient assessment."),
    "interview": ("Interview assistant", "ai_interviews",
                  "Checks candidate identity, turns finished AI interviews into scored reports, and "
                  "prepares and records Microsoft Teams interviews."),
    "requisition": ("Requisition intake assistant", "requisitions",
                    "Receives hiring requests sent from other company systems and turns them into requisitions."),
    "job_posting": ("Job posting assistant", "jobs_postings",
                    "Turns approved requisitions into live jobs and publishes them to the careers page and LinkedIn."),
    "cq_inbox": ("Culture Quotient results assistant", "culture_quotient",
                 "Saves incoming Culture Quotient results onto the right candidate."),
    "cq_poller": ("Culture Quotient checker", "culture_quotient",
                  "Checks every few minutes which candidates finished their Culture Quotient assessment "
                  "and fetches their results."),
    "moxiv_poller": ("AI interview results checker", "ai_interviews",
                     "Checks for newly scored AI interviews and brings the scores and integrity flags "
                     "onto the candidate."),
    "skills_inference": ("Skills assistant", "marketplace",
                         "Works out each employee's skills from their profile for the talent marketplace."),
    "marketplace_match": ("Opportunity matching assistant", "marketplace",
                          "Matches employees to internal opportunities that fit their skills."),
    "career_pathing": ("Career path assistant", "marketplace",
                       "Suggests next roles and the skills each employee needs to reach them."),
}
# The detail an admin sees when they open an assistant: what it is doing when
# busy (`task`), what starts it, each step it takes, what it relies on, and what
# it changes in Nucleus. Plain words; no internal names.
AGENT_GUIDE = {
    "screening_ranking": {
        "task": "Scoring new applications",
        "trigger": "Checks for new applications on a timer.",
        "steps": ["Finds applications that haven't been scored yet.",
                  "Reads each CV and compares it with the job's requirements.",
                  "Gives each applicant a fit score.",
                  "Invites strong fits to the AI interview.",
                  "Flags borderline applicants for a recruiter to decide."],
        "needs": ["The applicant's CV", "The job description and its competencies", "The AI model"],
        "changes": ["Fit score on the candidate", "Candidate stage (Applied → AI interview)", "Interview invitations"],
    },
    "shortlist": {
        "task": "Picking each job's shortlist",
        "trigger": "Runs on a timer, and when a recruiter clicks Run shortlist.",
        "steps": ["Looks at every open job with scored applicants.",
                  "Ranks them by fit score.",
                  "Moves the top slice (top 10% by default) from the Longlist to the Shortlist.",
                  "Leaves the rest in the Longlist for a recruiter."],
        "needs": ["Fit scores from the Screening assistant"],
        "changes": ["Candidate stage (Longlist → Shortlist)"],
    },
    "round_one": {
        "task": "Ranking finished AI interviews",
        "trigger": "Runs on a timer.",
        "steps": ["Collects finished, scored AI interviews for each job.",
                  "Ranks candidates within that job.",
                  "Sends the top candidates the Culture Quotient assessment.",
                  "Skips anyone without a score, because no transcript means not measured, not weak."],
        "needs": ["AI interview scores", "The Culture Quotient connection"],
        "changes": ["Candidate stage (AI interview → Culture Quotient)", "Assessment invitation emails"],
    },
    "interview": {
        "task": "Scoring interviews and preparing Teams panels",
        "trigger": "Runs on a timer.",
        "steps": ["Checks the identity of candidates who took an AI interview.",
                  "Turns finished AI interviews into scored, ranked reports.",
                  "Prepares the panel pack for Microsoft Teams interviews, with the candidate's earlier results.",
                  "Records the Teams interview result back on the candidate."],
        "needs": ["Interview recordings and transcripts", "The AI model", "Microsoft Teams"],
        "changes": ["Interview reports and scores", "Identity check result", "Teams interview result"],
    },
    "requisition": {
        "task": "Turning incoming hiring requests into requisitions",
        "trigger": "Starts when another company system sends a hiring request.",
        "steps": ["Receives the hiring request.",
                  "Checks it has what a requisition needs.",
                  "Creates the requisition in Nucleus and starts its approvals."],
        "needs": ["A request from the sending system"],
        "changes": ["New requisitions", "Approval emails"],
    },
    "job_posting": {
        "task": "Publishing approved jobs",
        "trigger": "Checks for approved requisitions on a timer.",
        "steps": ["Finds requisitions that were approved but aren't posted.",
                  "Writes any missing job text.",
                  "Publishes the job on the careers page and LinkedIn, sending applicants to our own form.",
                  "Marks the requisition as posted."],
        "needs": ["Approved requisitions", "The AI model", "The LinkedIn connection"],
        "changes": ["Live jobs", "Requisition status (Approved → Posted)"],
    },
    "cq_inbox": {
        "task": "Saving Culture Quotient results",
        "trigger": "Runs on a timer and empties the results inbox.",
        "steps": ["Takes the next results from the inbox.",
                  "Matches each one to its candidate.",
                  "Saves the culture-fit profile on the candidate.",
                  "Retries failures, and sets aside any that keep failing for IT support."],
        "needs": ["Results sent by Culture Quotient"],
        "changes": ["Culture-fit result on the candidate"],
    },
    "cq_poller": {
        "task": "Checking who finished the Culture Quotient assessment",
        "trigger": "Runs every few minutes.",
        "steps": ["Asks Culture Quotient which invited candidates have finished.",
                  "Fetches each finished candidate's profile.",
                  "Hands it on to be saved on the candidate."],
        "needs": ["The Culture Quotient connection"],
        "changes": ["Culture-fit results waiting to be saved"],
    },
    "moxiv_poller": {
        "task": "Fetching newly scored AI interviews",
        "trigger": "Runs every few minutes.",
        "steps": ["Asks Moxiv which AI interviews were scored since the last check.",
                  "Matches each result to the candidate by email.",
                  "Saves the score, the competency breakdown and any integrity flags on the candidate.",
                  "Reports results whose email matches no candidate."],
        "needs": ["The Moxiv connection", "The candidate's email in Nucleus matching the interview email"],
        "changes": ["AI interview score on the candidate"],
    },
    "skills_inference": {
        "task": "Working out employees' skills",
        "trigger": "Runs on a timer. Only re-checks profiles that changed.",
        "steps": ["Finds employee profiles that are new or changed.",
                  "Infers likely skills from title, department and bio.",
                  "Saves them next to the skills the employee declared."],
        "needs": ["Employee profiles", "The AI model"],
        "changes": ["Inferred skills on employee profiles"],
    },
    "marketplace_match": {
        "task": "Matching employees to internal opportunities",
        "trigger": "Runs on a timer.",
        "steps": ["Looks at every open internal opportunity.",
                  "Ranks employees against each one by skills.",
                  "Saves the top matches, so managers see a live internal shortlist and employees see recommendations."],
        "needs": ["Employee skills", "Open opportunities"],
        "changes": ["Matches on each opportunity", "Employees' recommendations"],
    },
    "career_pathing": {
        "task": "Mapping employees' next career moves",
        "trigger": "Runs on a timer.",
        "steps": ["Looks at each employee's skills.",
                  "Finds roles they fit today and roles one step up.",
                  "Lists the skills they would need to learn.",
                  "Saves the path on their profile."],
        "needs": ["Employee skills", "Roles and opportunities"],
        "changes": ["Career path and skill gaps on employee profiles"],
    },
}
# A run's counters, in words ("scored 3 applications").
_METRIC_WORDS = {
    "candidates_screened": ("scored {n} application", "scored {n} applications"),
    "invites_sent": ("sent {n} invitation", "sent {n} invitations"),
    "advanced": ("moved {n} candidate on", "moved {n} candidates on"),
    "flagged_review": ("flagged {n} for review", "flagged {n} for review"),
    "rejected": ("marked {n} not selected", "marked {n} not selected"),
    "ranked_jobs": ("ranked {n} job", "ranked {n} jobs"),
    "verifications": ("checked {n} identity", "checked {n} identities"),
    "interviews_evaluated": ("scored {n} interview", "scored {n} interviews"),
    "teams_reports": ("prepared {n} panel pack", "prepared {n} panel packs"),
    "teams_evaluated": ("recorded {n} Teams result", "recorded {n} Teams results"),
    "notifications_sent": ("sent {n} notification", "sent {n} notifications"),
    "requisitions_received": ("received {n} hiring request", "received {n} hiring requests"),
    "requisitions_processed": ("created {n} requisition", "created {n} requisitions"),
    "shortlisted": ("shortlisted {n} candidate", "shortlisted {n} candidates"),
    "profiles_enriched": ("updated {n} profile", "updated {n} profiles"),
    "opportunities_matched": ("matched {n} opportunity", "matched {n} opportunities"),
    "matches_made": ("made {n} match", "made {n} matches"),
    "recommendations_made": ("made {n} recommendation", "made {n} recommendations"),
}
_STUCK = timedelta(minutes=30)
# Some agents act in more than one area.
_ACTION_AREA = {
    ("job_posting", "drafted"): "job_descriptions",
    ("interview", "teams_report"): "teams_interviews",
    ("interview", "teams_transcribed"): "teams_interviews",
    ("interview", "teams_evaluated"): "teams_interviews",
    ("round_one", "advanced"): "culture_quotient",
}
_PROVIDER = {"cq_poller": "Culture Quotient provider", "cq_inbox": "Culture Quotient provider",
             "moxiv_poller": "Moxiv (AI interview) team", "job_posting": "LinkedIn page admin"}
WHO = {"ta_team": "TA team", "it_support": "IT support", "admin": "An admin"}

# ── people's actions (hiring activity log) ─────────────────────────────────
HUMAN_ACTIONS = {
    "requisition_raised": ("requisitions", "Raised a requisition"),
    "requisition_approved": ("requisitions", "Approved a requisition"),
    "approvals_resent": ("requisitions", "Re-sent approval emails"),
    "jd_drafted": ("job_descriptions", "Drafted the job description"),
    "jd_edited": ("job_descriptions", "Edited the job description"),
    "jd_regenerated": ("job_descriptions", "Regenerated the job description"),
    "jd_approved": ("job_descriptions", "Approved the job description"),
    "shortlist_run": ("pipeline", "Ran the shortlisting assistant"),
    "shortlist_undone": ("pipeline", "Sent the shortlist back"),
    "candidate_moved": ("pipeline", "Moved a candidate"),
    "cq_scheduled": ("culture_quotient", "Scheduled an assessment"),
    "cq_recorded": ("culture_quotient", "Recorded a result"),
    "ai_interview_scheduled": ("ai_interviews", "Scheduled an AI interview"),
    "ai_interview_resent": ("ai_interviews", "Re-sent the interview link"),
    "ai_interview_reevaluated": ("ai_interviews", "Re-evaluated an interview"),
    "ai_interview_again": ("ai_interviews", "Gave another attempt"),
    "ai_interview_deleted": ("ai_interviews", "Deleted an interview"),
    "resignation_submitted": ("resignations", "Submitted a resignation"),
    "resignation_recorded": ("resignations", "Recorded a resignation"),
    "resignation_accepted": ("resignations", "Accepted a resignation"),
    "referral_submitted": ("referrals", "Referred someone"),
    "opportunity_posted": ("marketplace", "Posted an opportunity"),
    "opportunity_matched": ("marketplace", "Ran matching for an opportunity"),
    "opportunity_status": ("marketplace", "Changed an opportunity's status"),
    "opportunity_interest": ("marketplace", "Showed interest in an opportunity"),
    "opportunity_decided": ("marketplace", "Decided on an application"),
    "access_granted": ("admin_access", "Gave access"),
    "access_removed": ("admin_access", "Removed access"),
    "ai_settings_changed": ("admin_access", "Changed AI settings"),
    "agent_toggled": ("admin_access", "Switched an assistant on or off"),
    "agent_configured": ("admin_access", "Changed an assistant's settings"),
    "agent_run_now": ("admin_access", "Ran an assistant now"),
    "alex_asked": ("alex", "Asked Alex"),
    "hub_opened": ("admin_access", "Opened an area from the home page"),
}
ROLE_LABELS = {
    "admin": "Admin", "super_admin": "Admin", "tenant_admin": "HR / TA", "recruiter": "HR / TA",
    "hr": "HR / HRBP", "hiring_manager": "Line manager", "line_manager": "Line manager", "hod": "HOD",
    "approver": "Approver", "employee": "Employee", "automation": "Automation",
}
# Who did it, grouped for the role filter and the house's people counts.
ROLE_GROUP = {
    "admin": "admin", "super_admin": "admin", "tenant_admin": "hr", "recruiter": "hr", "hr": "hr",
    "hiring_manager": "line_manager", "line_manager": "line_manager", "hod": "hod",
    "approver": "approver", "employee": "employee", "automation": "assistant",
}
ROLE_GROUP_LABELS = {
    "admin": "Admins", "hr": "HR / HRBP", "line_manager": "Line managers", "hod": "HODs",
    "approver": "Approvers", "employee": "Employees", "assistant": "Assistants",
}


# ── small helpers ───────────────────────────────────────────────────────────
def _dt(iso: str | None) -> datetime | None:
    if not iso:
        return None
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _ref(*parts) -> str:
    return "ERR-" + hashlib.sha1("|".join(str(p) for p in parts).encode()).hexdigest()[:6].upper()


def _every(seconds: int) -> str:
    s = int(seconds or 0)
    if s <= 0:
        return "on demand"
    if s < 90:
        return f"{s} seconds"
    m = round(s / 60)
    return f"{m} minute{'s' if m != 1 else ''}" if m < 90 else f"{round(m / 60)} hours"


def _clock(d: datetime | None) -> str:
    """Pakistan time, which is what every user of Nucleus reads."""
    if not d:
        return ""
    return (d + timedelta(hours=5)).strftime("%H:%M on %d %b")


def _href(entity: dict | None) -> str | None:
    e = entity or {}
    t, i = e.get("type"), e.get("id")
    if not i:
        return None
    return {"candidate": f"/candidates/{i}", "job": f"/pipeline?job={i}",
            "requisition": "/talent-acquisition", "employee": "/marketplace/talent",
            "opportunity": "/marketplace/opportunities"}.get(t)


def _subject(entity: dict | None) -> dict | None:
    e = entity or {}
    if not e.get("id") and not e.get("label"):
        return None
    return {"type": e.get("type") or "item", "id": e.get("id") or "", "label": e.get("label") or "",
            "href": _href(e)}


_NETWORK = re.compile(r"timed? ?out|timeout|could not reach|connection|unreachable|name or service|"
                      r"temporary failure|max retries|refused|ssl|503|502|504", re.I)


def _name_in(message: str, pattern: str) -> str:
    m = re.search(pattern, message or "", re.I)
    return (m.group(1).strip() if m else "").strip(" .:")


# ── problems, in plain words ────────────────────────────────────────────────
def explain(kind: str, ev: dict) -> dict | None:
    """A plain-English problem for an agent event, or None when the event is
    not a problem (successes, routine notes, and a recruiter's normal review
    queue are not problems)."""
    action, level = ev.get("action") or "", ev.get("level") or "info"
    msg = ev.get("message") or ""
    low = msg.lower()
    plain = AGENT_INFO.get(kind, (kind.replace("_", " ").title(), "", ""))[0]
    entity = ev.get("entity") or {}
    who_name = entity.get("label") if entity.get("type") == "candidate" else ""
    p = None

    if action == "unmatched":
        email = _name_in(msg, r"\(([^)]*@[^)]*)\)") or "an email address"
        p = dict(scope="item", severity="attention", category="unmatched",
                 short="A result couldn't be matched to a candidate.",
                 what_happened=f"An AI interview result arrived for {email}, but no candidate in Nucleus has that email.",
                 what_it_affects="That candidate's AI interview score isn't showing on their profile.",
                 what_to_do="Check the candidate's email in Nucleus matches the one used for the interview, then correct it.",
                 who="ta_team")
    elif action == "dead_letter":
        p = dict(scope="item", severity="attention", category="dead_letter",
                 short="A Culture Quotient result couldn't be saved.",
                 what_happened="A Culture Quotient result couldn't be saved after several tries.",
                 what_it_affects="One candidate's culture-fit result is missing from their profile.",
                 what_to_do="Ask IT support to look at the failed result using the reference below.",
                 who="it_support")
    elif action == "warning" and "needs a re-run" in low:
        p = dict(scope="item", severity="attention", category="moxiv_rerun",
                 short="An AI interview couldn't be scored.",
                 what_happened="Moxiv couldn't score one AI interview.",
                 what_it_affects="That candidate has no AI interview score yet.",
                 what_to_do="Open the candidate and choose Re-evaluate, or give them another attempt.",
                 who="ta_team")
    elif action == "warning" and "invite email" in low:
        n = who_name or _name_in(msg, r"invite email to (.+?) failed") or "a candidate"
        p = dict(scope="item", severity="attention", category="email",
                 short="One invitation failed to send.",
                 what_happened=f"The AI interview invitation to {n} didn't send.",
                 what_it_affects=f"{n} hasn't received their interview link.",
                 what_to_do=f"Check {n}'s email address on their candidate page, correct it if needed, and re-send the invitation.",
                 who="ta_team")
    elif level == "error" or action == "error":
        if "not configured" in low:
            p = dict(scope="agent", severity="blocking", category="not_configured",
                     short="Its connection isn't set up.",
                     what_happened=f"The {plain} can't work because its connection to the outside service isn't set up.",
                     what_it_affects="Results from that service won't appear in Nucleus.",
                     what_to_do="Ask IT support to finish the connection settings.",
                     who="it_support")
        elif "could not reach" in low or ("tick failed" in low and _NETWORK.search(low)):
            service = ("Culture Quotient" if kind.startswith("cq") else "Moxiv" if kind == "moxiv_poller"
                       else "a service it depends on")
            p = dict(scope="agent", severity="blocking", category="unreachable",
                     short=f"Can't reach {service}.",
                     what_happened=f"Nucleus can't reach {service}.",
                     what_it_affects=("New results won't appear until the connection is back. Nothing is lost: "
                                      "they'll be fetched automatically once it reconnects."),
                     what_to_do="No action needed from HR. If this lasts more than a day, tell IT support.",
                     who="integration_owner" if kind in _PROVIDER else "it_support")
        elif "evaluation failed" in low:
            n = who_name or _name_in(msg, r"evaluation failed for (.+?):") or "a candidate"
            teams = "teams" in low
            p = dict(scope="item", severity="attention", category="evaluation",
                     short="An interview couldn't be scored.",
                     what_happened=f"{n}'s {'Teams' if teams else 'AI'} interview couldn't be scored.",
                     what_it_affects=f"{n} has no interview report yet, so they can't move forward on score.",
                     what_to_do=(f"Open {n} and choose Re-evaluate. If it fails again, tell IT support."),
                     who="ta_team")
        elif "failed to post" in low:
            t = _name_in(msg, r"failed to post (.+?):") or "a job"
            p = dict(scope="item", severity="attention", category="posting",
                     short="A job couldn't be published.",
                     what_happened=f"{t} was approved but couldn't be published.",
                     what_it_affects="Candidates can't see or apply to this job yet.",
                     what_to_do="Check the job on the Jobs page. If it still isn't live, tell IT support.",
                     who="it_support")
        elif "screening failed" in low:
            n = who_name or _name_in(msg, r"screening failed for (.+?):") or "an applicant"
            p = dict(scope="item", severity="attention", category="screening",
                     short="An application couldn't be scored.",
                     what_happened=f"{n}'s application couldn't be scored.",
                     what_it_affects=f"{n} is waiting in Applied without a fit score.",
                     what_to_do=f"Open {n} and check their CV. If it looks fine, tell IT support.",
                     who="ta_team")
        elif "ranking failed" in low:
            t = _name_in(msg, r"ranking failed for (.+?):") or "a job"
            p = dict(scope="item", severity="attention", category="ranking",
                     short="Interviews couldn't be ranked.",
                     what_happened=f"Finished AI interviews for {t} couldn't be ranked.",
                     what_it_affects="Nobody from this job moved on to the Culture Quotient assessment this round.",
                     what_to_do="It tries again automatically. If it keeps failing, tell IT support.",
                     who="it_support")
        elif "could not be ingested" in low or "inbox item" in low:
            p = dict(scope="item", severity="attention", category="ingest",
                     short="A result couldn't be saved.",
                     what_happened="A result arrived but couldn't be saved onto the candidate.",
                     what_it_affects="One candidate's result is missing from their profile.",
                     what_to_do="Tell IT support, quoting the reference below.",
                     who="it_support")
        elif "requisition" in low and "process" in low:
            p = dict(scope="item", severity="attention", category="intake",
                     short="A hiring request couldn't be processed.",
                     what_happened="A hiring request sent from another system couldn't be turned into a requisition.",
                     what_it_affects="That requisition hasn't been created in Nucleus.",
                     what_to_do="Tell IT support, quoting the reference below.",
                     who="it_support")
        else:
            p = dict(scope="agent" if "tick failed" in low else "item", severity="attention", category="error",
                     short="Its last round of work stopped with an error." if "tick failed" in low
                     else "One task failed.",
                     what_happened=(f"The {plain} ran into an error and couldn't finish its last round of work."
                                    if "tick failed" in low else f"The {plain} couldn't finish one task."),
                     what_it_affects="Some work may be waiting until it runs again.",
                     what_to_do="It tries again automatically. If this keeps happening, tell IT support.",
                     who="it_support")
    if not p:
        return None
    p["who_label"] = _PROVIDER.get(kind, "IT support") if p["who"] == "integration_owner" else WHO[p["who"]]
    href = _href(entity)
    if href:
        label = entity.get("label") or "the item"
        p["action"] = {"label": f"Open {label}", "href": href}
    elif p["category"] == "posting":
        p["action"] = {"label": "Open Jobs", "href": "/jobs"}
    elif p["category"] in ("unmatched", "moxiv_rerun"):
        p["action"] = {"label": "Open Candidates", "href": "/candidates"}
    p["affected"] = [_subject(entity)] if _subject(entity) else []
    return p


# ── agent health ────────────────────────────────────────────────────────────
def _agent_feed(tenant_id: str, agent_id: str, limit: int = 200) -> list[dict]:
    try:
        return agents_store.recent_activity(tenant_id, agent_id, limit=limit)
    except Exception as exc:  # noqa: BLE001
        log.warning("agent feed read failed for %s: %s", agent_id, exc)
        return []


def _health_one(agent: dict, feed: list[dict], now: datetime) -> dict:
    kind = agent.get("kind") or ""
    plain, area, what = AGENT_INFO.get(kind, (agent.get("name") or kind, "pipeline", agent.get("description") or ""))
    interval = int((agent.get("config") or {}).get("interval_seconds") or 0)
    enabled = bool(agent.get("enabled", True))
    last_run = _dt(agent.get("last_run_at"))
    heartbeat = _dt(agent.get("last_heartbeat_at")) or last_run
    metrics = agent.get("metrics") or {}
    tick_s = (metrics.get("last_tick_ms") or 0) / 1000
    since = now - _WINDOW

    # Problems: item problems from the last 24 hours, grouped; agent-level
    # problems only if the most recent run hit them (it has not recovered).
    groups: dict[tuple, dict] = {}
    for ev in feed:
        at = _dt(ev.get("at"))
        if not at or at < since:
            continue
        p = explain(kind, ev)
        if not p:
            continue
        if p["scope"] == "agent" and last_run and at < last_run - timedelta(seconds=max(120, tick_s + 60)):
            continue
        key = (p["category"], (ev.get("entity") or {}).get("id") or p["what_happened"])
        g = groups.get(key)
        if g:
            g["occurrences"] += 1
            g["since"] = ev.get("at")      # feed is newest first: this is earlier
            continue
        groups[key] = {**p, "id": _ref(agent.get("agent_id"), ev.get("ts") or ev.get("at")),
                       "since": ev.get("at"), "last_seen": ev.get("at"), "occurrences": 1,
                       "technical": {"message": (ev.get("message") or "")[:1000],
                                     "action": ev.get("action"), "level": ev.get("level"),
                                     "reference": _ref(agent.get("agent_id"), ev.get("ts") or ev.get("at")),
                                     "agent_id": agent.get("agent_id"), "at": ev.get("at"),
                                     "meta": ev.get("meta") or {}}}
    problems = list(groups.values())
    problems.sort(key=lambda p: (0 if p["severity"] == "blocking" else 1, -(_dt(p["last_seen"]) or now).timestamp()))
    for p in problems:
        if p["occurrences"] > 1:
            p["what_happened"] += f" This happened {p['occurrences']} times since {_clock(_dt(p['since']))}."
    blocking = [p for p in problems if p["severity"] == "blocking"]

    # Last completed task: the newest success in the feed.
    last_ok = next((ev for ev in feed if (ev.get("level") == "success")), None)
    last_task = None
    if last_ok:
        last_task = {"at": last_ok.get("at"), "summary": last_ok.get("message") or "",
                     "outcome": "success", "subject": _subject(last_ok.get("entity"))}

    today = {"done": 0, "failed": 0, "needs_review": 0}
    for ev in feed:
        at = _dt(ev.get("at"))
        if not at or at < since:
            continue
        lvl = ev.get("level")
        if lvl == "success":
            today["done"] += 1
        elif lvl == "error":
            today["failed"] += 1
        elif lvl == "warning":
            today["needs_review"] += 1

    # Busy right now, and on what. A run that started long ago and never
    # finished is reported as stuck, not as busy.
    guide = AGENT_GUIDE.get(kind) or {}
    started = _dt(agent.get("run_started_at"))
    running = agent.get("status") == "RUNNING"
    stuck = bool(running and started and now - started > _STUCK)
    busy = bool(running and enabled and not stuck)
    current = None
    if running:
        step_ev = next((ev for ev in feed if started and (_dt(ev.get("at")) or since) >= started), None)
        step_p = explain(kind, step_ev) if step_ev else None
        current = {"task": guide.get("task") or "Working through its current round",
                   "started_at": agent.get("run_started_at"),
                   "step": (step_p["what_happened"] if step_p else (step_ev or {}).get("message")) or None}
    if stuck:
        mins = int((now - started).total_seconds() // 60)
        problems.insert(0, {
            "id": _ref(agent.get("agent_id"), "stuck", agent.get("run_started_at")), "scope": "agent",
            "severity": "attention", "category": "stuck",
            "short": f"Has been on one round of work for {mins} minutes.",
            "since": agent.get("run_started_at"), "last_seen": now.isoformat(), "occurrences": 1,
            "what_happened": f"The {plain} started a round of work at {_clock(started)} and hasn't finished it.",
            "what_it_affects": f"Work the {plain} normally does is waiting.",
            "what_to_do": "Tell IT support: the background service that runs the assistants may need a restart.",
            "who": "it_support", "who_label": "IT support", "affected": [],
            "technical": {"message": f"status=RUNNING run_started_at={agent.get('run_started_at')}",
                          "reference": _ref(agent.get("agent_id"), "stuck", agent.get("run_started_at")),
                          "agent_id": agent.get("agent_id"), "at": agent.get("run_started_at"),
                          "action": "stuck", "level": "warning", "meta": {}},
        })

    # The last finished run, in words, and when the next one is due.
    last_summary = agent.get("last_summary") or {}
    words = []
    for k, (one, many) in _METRIC_WORDS.items():
        try:
            n = int(float(last_summary.get(k) or 0))   # stored values come back as 4.0
        except (TypeError, ValueError):
            n = 0
        if n > 0:
            words.append((one if n == 1 else many).format(n=n))
    if agent.get("status") == "ERROR":
        result = "It stopped with an error before finishing."
    elif last_summary.get("skipped"):
        result = "It was skipped because another run was already going."
    elif words:
        result = "It " + (", ".join(words[:-1]) + " and " + words[-1] if len(words) > 1 else words[0]) + "."
    else:
        result = "There was nothing new to do."
    last_run_info = {"at": agent.get("last_run_at"), "took_seconds": round(tick_s, 1), "result": result} \
        if last_run else None
    next_run_at = (last_run + timedelta(seconds=interval)).isoformat() if (enabled and interval and last_run) else None
    recent = []
    for ev in feed[:10]:
        p = explain(kind, ev)
        lvl = ev.get("level") or "info"
        recent.append({"at": ev.get("at"), "message": p["what_happened"] if p else (ev.get("message") or ""),
                       "outcome": "failed" if p or lvl == "error" else "needs_review" if lvl == "warning"
                       else "done" if lvl == "success" else "info"})

    stale_after = timedelta(seconds=max(3 * interval, 900)) if interval else None
    never_ran = heartbeat is None
    stale = bool(stale_after and heartbeat and now - heartbeat > stale_after)

    if not enabled:
        status, available = UNAVAILABLE, False
        sentence = "Switched off by an admin."
        reason = "switched_off"
    elif never_ran:
        status, available, reason = UNAVAILABLE, False, "not_started"
        sentence = "Hasn't started yet, so it isn't doing any work."
    elif stale:
        status, available, reason = UNAVAILABLE, False, "stale"
        sentence = f"Hasn't checked for work since {_clock(heartbeat)}. It should check every {_every(interval)}."
    elif blocking:
        status, available, reason = UNAVAILABLE, False, "blocked"
        sentence = blocking[0]["short"]
    else:
        available, reason = True, ""
        if busy:
            status = WORKING
        elif problems:
            status = ATTENTION
        else:
            status = READY
        if status == WORKING:
            sentence = f"Busy now: {current['task'][0].lower()}{current['task'][1:]}."
            if problems:
                sentence += " " + (problems[0]["short"] if len(problems) == 1 else f"{len(problems)} problems need a look.")
        elif problems:
            extra = problems[0]["short"] if len(problems) == 1 else f"{len(problems)} problems need a look."
            sentence = f"Available. {extra}"
        elif last_task:
            sentence = "Available. Everything it did last worked."
        else:
            sentence = "Available. Waiting for work."

    if reason in ("stale", "not_started"):
        problems = [{
            "id": _ref(agent.get("agent_id"), reason), "scope": "agent", "severity": "blocking",
            "category": reason, "short": sentence, "since": agent.get("last_heartbeat_at"),
            "last_seen": agent.get("last_heartbeat_at"), "occurrences": 1,
            "what_happened": sentence,
            "what_it_affects": f"Work the {plain} normally does is waiting.",
            "what_to_do": "Tell IT support: the background service that runs the assistants may be stopped.",
            "who": "it_support", "who_label": "IT support", "affected": [],
            "technical": {"message": f"last_heartbeat_at={agent.get('last_heartbeat_at')} "
                                     f"interval_seconds={interval} status={agent.get('status')}",
                          "reference": _ref(agent.get("agent_id"), reason),
                          "agent_id": agent.get("agent_id"), "at": agent.get("last_heartbeat_at"),
                          "action": reason, "level": "error", "meta": {}},
        }] + problems

    return {
        "id": agent.get("agent_id"), "kind": kind, "name": agent.get("name") or plain,
        "plain_name": plain, "what_it_does": what, "area": area, "room": AREA_ROOM.get(area, "pipeline"),
        "area_label": AREA_LABELS.get(area, area),
        "status": status, "available": available, "status_sentence": sentence,
        "busy": busy, "current_task": current if busy else None,
        "enabled": enabled, "runs_every_seconds": interval, "runs_every": _every(interval),
        "last_checked_at": agent.get("last_heartbeat_at") or agent.get("last_run_at"),
        "last_run": last_run_info, "next_run_at": next_run_at,
        "description": agent.get("description") or what, "guide": guide, "recent": recent,
        "lifetime": {"runs": int(metrics.get("total_runs", 0) or 0),
                     "actions": int(metrics.get("total_actions", 0) or 0),
                     "errors": int(metrics.get("errors", 0) or 0)},
        "last_completed_task": last_task, "today": today, "problems": problems,
        "technical": {"status": agent.get("status"), "last_error": metrics.get("last_error"),
                      "errors_total": metrics.get("errors", 0), "total_runs": metrics.get("total_runs", 0),
                      "avg_tick_ms": metrics.get("avg_tick_ms", 0)},
    }


def agent_health(tenant_id: str) -> list[dict]:
    now = _now()
    try:
        agents = agents_store.ensure_defaults(tenant_id) or agents_store.list_agents(tenant_id)
    except Exception as exc:  # noqa: BLE001
        log.warning("agent list failed: %s", exc)
        agents = []
    out = [_health_one(a, _agent_feed(tenant_id, a["agent_id"]), now) for a in agents]
    order = {UNAVAILABLE: 0, ATTENTION: 1, WORKING: 2, READY: 3}
    out.sort(key=lambda a: (order.get(a["status"], 9), a["plain_name"]))
    return out


# ── the one timeline ────────────────────────────────────────────────────────
def _human_events(tenant_id: str) -> list[dict]:
    try:
        rows = [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, tenant_id)]
    except Exception as exc:  # noqa: BLE001
        log.warning("activity log read failed: %s", exc)
        return []
    out = []
    for r in rows:
        action = r.get("action") or ""
        meta = r.get("meta") or {}
        # Rows logged by the catch-all carry their own area (activity/service.py).
        area, label = HUMAN_ACTIONS.get(action, (meta.get("area") if meta.get("area") in AREA_LABELS else "pipeline",
                                                 meta.get("label") or action.replace("_", " ").capitalize()))
        role = r.get("actor_role") or ""
        auto = role == "automation"
        cand = {"type": "candidate", "id": r.get("candidate_id"), "label": r.get("candidate_name")} \
            if r.get("candidate_id") else None
        out.append({
            "id": "h:" + (r.get("sk") or ""), "at": r.get("at"),
            "source": "system" if auto else "person",
            "actor": {"name": r.get("actor_name") or r.get("actor_email") or ROLE_LABELS.get(role, "Someone"),
                      "role_label": ROLE_LABELS.get(role, role.replace("_", " ").title()),
                      "role": ROLE_GROUP.get(role, role or ""),
                      "email": r.get("actor_email") or None},
            "area": area, "room": AREA_ROOM.get(area), "action": action, "action_label": label,
            "message": r.get("message") or label, "outcome": "done",
            "subject": _subject(cand) or (_subject({"type": "requisition", "id": r.get("requisition_id"),
                                                     "label": r.get("job_title")})
                                          if r.get("requisition_id") else None),
            "job_title": r.get("job_title"),
            "kind": "view" if meta.get("kind") == "view" else ("assistant" if auto else "change"),
        })
    return out


_AGENT_ACTION_LABELS = {
    "screened": "Scored an application", "invited": "Invited to AI interview", "invite_ready": "Prepared an invitation",
    "advanced": "Moved a candidate on", "flagged": "Flagged for review", "rejected": "Not selected",
    "not_scored": "Couldn't score", "needs_resume": "Needs a CV", "skipped": "Skipped", "verified": "Verified identity",
    "verify_review": "Identity needs review", "evaluated": "Scored an interview", "teams_report": "Prepared the panel pack",
    "teams_transcribed": "Transcribed a Teams interview", "teams_evaluated": "Recorded a Teams result",
    "stored": "Saved a result", "unmatched": "Couldn't match a result", "dead_letter": "Couldn't save a result",
    "ingested": "Fetched results", "published": "Published a job", "job_created": "Created a job",
    "drafted": "Drafted job copy", "approval_requested": "Asked for approval", "notified": "Sent a notification",
    "shortlisted": "Shortlisted", "error": "Failed", "warning": "Warning",
}


def _agent_events(tenant_id: str, health: list[dict], limit: int = 200) -> list[dict]:
    out = []
    for a in health:
        kind = a["kind"]
        # The same thing repeated every round (a result that keeps failing to
        # match) is one line with a count, not one line per round.
        seen: dict[tuple, dict] = {}
        for ev in _agent_feed(tenant_id, a["id"], limit):
            key = (ev.get("action") or "", (ev.get("message") or "")[:300])
            if key in seen:
                seen[key]["repeats"] += 1
                seen[key]["first_at"] = ev.get("at")   # feed is newest first
                continue
            action = ev.get("action") or ""
            area = _ACTION_AREA.get((kind, action), a["area"])
            lvl = ev.get("level") or "info"
            p = explain(kind, ev)
            outcome = ("failed" if p or lvl == "error" else "needs_review" if lvl == "warning"
                       else "done" if lvl == "success" else "info")
            row = {
                "id": "a:" + (ev.get("ts") or ev.get("at") or ""), "at": ev.get("at"), "source": "agent",
                "repeats": 1, "first_at": ev.get("at"),
                "actor": {"name": a["plain_name"], "role_label": "Assistant", "role": "assistant", "agent_id": a["id"]},
                "area": area, "room": AREA_ROOM.get(area), "action": action,
                "action_label": _AGENT_ACTION_LABELS.get(action, action.replace("_", " ").capitalize()),
                # The feed's own sentence can carry a raw error; failed rows show
                # the plain one and keep the raw text under `technical`.
                "message": p["what_happened"] if p else (ev.get("message") or ""),
                "outcome": outcome, "subject": _subject(ev.get("entity")), "kind": "assistant",
                "job_title": (ev.get("meta") or {}).get("job_title"),
                "problem": {k: p[k] for k in ("what_happened", "what_it_affects", "what_to_do", "who_label")}
                | ({"action": p["action"]} if p.get("action") else {}) if p else None,
                "technical": {"message": (ev.get("message") or "")[:1000],
                              "reference": _ref(a["id"], ev.get("ts") or ev.get("at")),
                              "meta": ev.get("meta") or {}} if (p or lvl in ("error", "warning")) else None,
            }
            seen[key] = row
            out.append(row)
    return out


_LOGIN = {"login_ok": ("Signed in", "done"), "login_failed": ("Sign-in failed", "failed"),
          "otp_sent": ("Asked for a sign-in code", "info"), "logout": ("Signed out", "info")}


def _login_events(tenant_id: str, since: str | None = None) -> list[dict]:
    out = []
    for r in login_audit.recent(tenant_id, limit=100000, since=since):
        label, outcome = _LOGIN.get(r.get("event"), (str(r.get("event") or "").replace("_", " ").capitalize(), "info"))
        method = r.get("method") or ""
        out.append({
            "id": "l:" + (r.get("sk") or r.get("id") or ""), "at": r.get("ts"), "source": "person",
            "actor": {"name": r.get("email") or "Unknown", "role_label": ROLE_LABELS.get(r.get("role") or "", ""),
                      "role": ROLE_GROUP.get(r.get("role") or "", ""), "email": r.get("email") or None},
            "area": "admin_access", "room": "control", "action": r.get("event") or "", "action_label": label,
            "kind": "sign_in",
            "message": label + (f" ({method} sign-in)" if method else ""), "outcome": outcome,
            "subject": None, "job_title": None,
            "problem": {"what_happened": "Someone tried to sign in and it didn't work.",
                        "what_it_affects": "Nothing, unless it keeps happening for the same email.",
                        "what_to_do": "If you see many failures for one email, check with that person.",
                        "who_label": "An admin"} if outcome == "failed" else None,
            "technical": {"message": (r.get("detail") or "")[:300], "reference": r.get("id") or "",
                          "meta": {"ip": r.get("ip"), "user_agent": r.get("user_agent")}} if outcome == "failed" else None,
        })
    return out


def activity(tenant_id: str, health: list[dict] | None = None, *, source: str = "", area: str = "",
             room: str = "", outcome: str = "", agent: str = "", actor: str = "", job: str = "",
             role: str = "", days: int = 7, q: str = "", kind: str = "", limit: int = 300) -> dict:
    health = health if health is not None else agent_health(tenant_id)
    since = _now() - timedelta(days=max(1, min(int(days or 7), 3650)))
    # A longer range reads further back into each assistant's history.
    feed = 200 if int(days or 7) <= 1 else 2000
    events = (_human_events(tenant_id) + _agent_events(tenant_id, health, feed)
              + _login_events(tenant_id, since.isoformat(timespec="seconds")))
    events = [e for e in events if (_dt(e.get("at")) or since) >= since]
    jobs = sorted({e["job_title"] for e in events if e.get("job_title")})
    actors = sorted({e["actor"]["name"] for e in events if e["source"] == "person" and e["actor"].get("name")})

    def keep(e: dict) -> bool:
        if source and e["source"] != source and not (source == "agent" and e["source"] == "system"):
            return False
        if area and e["area"] != area:
            return False
        if room and e.get("room") != room:
            return False
        if outcome and e["outcome"] != outcome:
            return False
        if kind and e.get("kind") != kind:
            return False
        if agent and e["actor"].get("agent_id") != agent:
            return False
        if role and e["actor"].get("role") != role:
            return False
        if actor and actor.lower() not in (e["actor"].get("name") or "").lower():
            return False
        if job and (e.get("job_title") or "") != job:
            return False
        if q:
            hay = " ".join(str(x or "") for x in (e["message"], e["actor"].get("name"), e.get("job_title"),
                                                  (e.get("subject") or {}).get("label"), e["action_label"]))
            if q.lower() not in hay.lower():
                return False
        return True

    events = [e for e in events if keep(e)]
    events.sort(key=lambda e: e.get("at") or "", reverse=True)
    counts = {"total": len(events), "failed": sum(e["outcome"] == "failed" for e in events),
              "needs_review": sum(e["outcome"] == "needs_review" for e in events)}
    counts["views"] = sum(e.get("kind") == "view" for e in events)
    counts["sign_ins"] = sum(e.get("kind") == "sign_in" for e in events)
    counts["changes"] = sum(e.get("kind") == "change" for e in events)
    return {"events": events[: max(1, min(int(limit or 300), 20000))], "counts": counts,
            "jobs": jobs, "actors": actors, "days": days}


def house(tenant_id: str) -> dict:
    """Everything the house needs in one call: rooms, agents, attention list
    and the last 24 hours per room."""
    health = agent_health(tenant_id)
    feed = activity(tenant_id, health, days=1, limit=1000)["events"]
    rooms = []
    order = {UNAVAILABLE: 0, ATTENTION: 1, WORKING: 2, READY: 3}
    for r in ROOMS:
        ags = [a for a in health if a["room"] == r["key"]]
        evs = [e for e in feed if e.get("room") == r["key"]]
        worst = min((a["status"] for a in ags if a["enabled"]), key=lambda s: order[s], default=None)
        failed = sum(e["outcome"] == "failed" for e in evs)
        rooms.append({
            **r, "area_labels": [AREA_LABELS[a] for a in r["areas"]],
            "agents": [a["id"] for a in ags],
            "status": worst or (ATTENTION if failed else READY),
            "last_24h": {"events": len(evs), "people": sum(e["source"] == "person" for e in evs),
                         "agents": sum(e["source"] == "agent" for e in evs), "failed": failed,
                         "needs_review": sum(e["outcome"] == "needs_review" for e in evs)},
            "latest": evs[0]["message"] if evs else None,
            "recent": [_brief(e) for e in evs[:4]],
            "people": _people(evs),
        })
    attention = [{**p, "agent_id": a["id"], "agent": a["plain_name"], "room": a["room"]}
                 for a in health for p in a["problems"]]
    attention.sort(key=lambda p: (0 if p["severity"] == "blocking" else 1, -(_dt(p.get("last_seen")) or _now()).timestamp()))
    summary = {s: sum(a["status"] == s for a in health) for s in (READY, WORKING, ATTENTION, UNAVAILABLE)}
    summary["total"] = len(health)
    now = _now()
    active_cut = now - timedelta(minutes=15)
    active: dict[str, dict] = {}
    for e in feed:                       # newest first
        if e["source"] != "person" or (_dt(e.get("at")) or now) < active_cut:
            continue
        name = e["actor"].get("name") or ""
        if name and name not in active:
            active[name] = {**_brief(e), "room": e.get("room")}
    return {"updated_at": now.isoformat(), "summary": summary, "agents": health,
            "rooms": rooms, "attention": attention, "areas": AREA_LABELS,
            "people": {"by_role": _people(feed)["by_role"], "active_now": list(active.values())[:12],
                       "sign_ins": sum(e["action"] == "login_ok" for e in feed),
                       "actions": sum(e["source"] == "person" for e in feed)},
            "roles": ROLE_GROUP_LABELS}


def _brief(e: dict) -> dict:
    return {"name": e["actor"].get("name") or "", "role_label": e["actor"].get("role_label") or "",
            "source": e["source"], "message": e["message"], "at": e.get("at"), "outcome": e["outcome"]}


def _people(evs: list[dict]) -> dict:
    """People (not assistants) who acted, grouped by role, newest first."""
    groups: dict[str, dict] = {}
    names: list[dict] = []
    seen: set[str] = set()
    for e in evs:
        if e["source"] != "person":
            continue
        role = e["actor"].get("role") or "other"
        g = groups.setdefault(role, {"role": role, "label": ROLE_GROUP_LABELS.get(role, "Others"),
                                     "people": set(), "actions": 0})
        g["actions"] += 1
        name = e["actor"].get("name") or ""
        g["people"].add(name)
        if name and name not in seen:
            seen.add(name)
            names.append(_brief(e))
    order = list(ROLE_GROUP_LABELS)
    by_role = sorted(({**g, "people": len(g["people"])} for g in groups.values()),
                     key=lambda g: order.index(g["role"]) if g["role"] in order else 99)
    return {"by_role": by_role, "who": names[:6], "total": len(seen)}


# ── the bell (top bar) ──────────────────────────────────────────────────────
def notifications(tenant_id: str, limit: int = 15) -> list[dict]:
    """The latest assistant events for the bell, in plain words: the same
    sentences as the Logs (no internal ids), a repeated event once with a
    count, and a link to what it is about. Light: no health checks."""
    try:
        agents = agents_store.list_agents(tenant_id)
    except Exception:  # noqa: BLE001
        agents = []
    lite = []
    for a in agents:
        kind = a.get("kind") or ""
        plain, area, _ = AGENT_INFO.get(kind, (a.get("name") or kind, "pipeline", ""))
        lite.append({"id": a.get("agent_id"), "kind": kind, "plain_name": plain, "area": area})
    events = _agent_events(tenant_id, lite)
    events.sort(key=lambda e: e.get("at") or "", reverse=True)
    out = []
    for e in events[: max(1, min(int(limit or 15), 50))]:
        subj = e.get("subject") or {}
        out.append({
            "id": e["id"], "at": e.get("at"), "first_at": e.get("first_at"), "repeats": e.get("repeats", 1),
            "title": e["message"], "who": e["actor"]["name"], "agent_id": e["actor"].get("agent_id"),
            "outcome": e["outcome"],
            "href": subj.get("href") or f"/logs?agent={e['actor'].get('agent_id') or ''}",
            "what_to_do": (e.get("problem") or {}).get("what_to_do"),
        })
    return out
