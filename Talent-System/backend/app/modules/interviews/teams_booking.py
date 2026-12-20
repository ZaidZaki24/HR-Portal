"""
Booking a human Teams interview.

One path, used by the recruiter's button and by the Shortlisting Agent alike.
It existed only inside the route handler before, which meant an agent could not
book an interview without duplicating it — and two copies of "create the
meeting, store the record, email the candidate" drift the moment one is fixed.

What happens here is deliberately the whole job: the Graph meeting, the
interview record the Interview Agent watches, and the candidate's invitation.
A booking that creates a meeting nobody was told about is worse than no
booking, because it looks done.
"""
import logging
from datetime import datetime, timedelta, timezone

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, to_dynamo
from app.infra.email import notifications
from app.modules.integrations import teams
from app.modules.interviews import pipeline as interview_pipeline
from app.modules.jobs import service as jobs_mod

log = logging.getLogger("moxiv.interviews.booking")

PKT = timezone(timedelta(hours=5))


def next_slot(lead_hours: int | None = None, hour_pkt: int | None = None) -> str:
    """A civil time to meet: `lead_hours` ahead, landed on a working hour.

    An agent ticks whenever it ticks, so without this a candidate promoted at
    01:20 gets invited to an interview at 01:20. Weekends are skipped to
    Monday — a Saturday invitation reads as carelessness.
    """
    lead = config.ROUND_ONE_LEAD_HOURS if lead_hours is None else lead_hours
    hour = config.ROUND_ONE_HOUR_PKT if hour_pkt is None else hour_pkt
    when = datetime.now(PKT) + timedelta(hours=lead)
    when = when.replace(hour=hour, minute=0, second=0, microsecond=0)
    while when.weekday() >= 5:  # Saturday, Sunday
        when += timedelta(days=1)
    return when.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def book(tenant_id: str, cand: dict, *, start: str = "", minutes: int = 0,
         line_manager_email: str = "", round_no: int = 1,
         by: str = "recruiter") -> dict:
    """Create the meeting, the interview record and the invitation.

    Returns what the caller needs to report: the interview id, the join URL,
    whether Graph or simulation produced it, and how the email went.
    """
    cid = cand["candidate_id"]
    job = jobs_mod.get_job(tenant_id, cand.get("job_id")) or {}
    start = start or next_slot()
    minutes = int(minutes or config.TEAMS_DEFAULT_MINUTES)
    line_manager = line_manager_email or job.get("hiring_manager") or ""

    iid = new_id("tmtg")
    subject = (f"Interview — {cand.get('name', 'Candidate')} — "
               f"{job.get('title', 'role')}")
    meeting = teams.schedule_meeting(subject, start, minutes,
                                     [cand.get("email"), line_manager], iid)

    db.put(config.T_INTERVIEWS, to_dynamo({
        "tenant_id": tenant_id, "interview_id": iid,
        "candidate_id": cid, "job_id": cand.get("job_id"),
        "mode": "TEAMS", "round": round_no,
        "status": "SCHEDULED", "teams_status": "SCHEDULED",
        "teams_meeting_id": meeting["meeting_id"], "join_url": meeting["join_url"],
        "teams_mode": meeting["mode"], "line_manager": line_manager,
        "scheduled_at": start, "minutes": minutes,
        "started_at": start, "created_at": now_iso(), "booked_by": by,
    }))

    email = cand.get("email") or ""
    invite_status = "SKIPPED"
    if "@" in email:
        try:
            res = notifications.send_teams_invite_email(
                tenant_id, cid, email, meeting["join_url"],
                job.get("title", "the role"), start)
            invite_status = res.get("status") or "SENT"
        except Exception as exc:  # noqa: BLE001 — the meeting exists; say so and move on
            invite_status = "FAILED"
            log.warning("Teams invite email to %s failed: %s", email, exc)
        db.update(config.T_INTERVIEWS, {"tenant_id": tenant_id, "interview_id": iid},
                  "SET invite_email_status = :e", {":e": invite_status})

    prior = interview_pipeline.latest_completed_result(tenant_id, cid)
    return {
        "interview_id": iid,
        "join_url": meeting["join_url"],
        "mode": meeting["mode"],
        "scheduled_at": start,
        "minutes": minutes,
        "candidate_email": email,
        "invite_email": invite_status,
        "teams_status": "SCHEDULED",
        "prior_report_url": (interview_pipeline.report_url_for(prior["interview_id"])
                             if prior else None),
    }
