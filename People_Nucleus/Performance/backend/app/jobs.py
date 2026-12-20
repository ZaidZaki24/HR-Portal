"""Background jobs (Procrastinate, queue stored in our PostgreSQL database).

Run the worker with:  procrastinate --app=app.jobs.app worker
Periodic jobs use cron in UTC.

To queue a job from a change, use `defer` with the change's own session: the
job is queued in the same transaction, so it exists only if the change is
committed, and a rolled-back change leaves no job behind (architecture.md,
flow 6). Procrastinate's own `.defer()` uses a separate connection; use it only
outside a transaction.
"""

import json
import logging
from datetime import datetime
from typing import Any

from procrastinate import App, PsycopgConnector
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import check_safe_to_start, get_settings

logger = logging.getLogger(__name__)

# The worker loads this module first: fail closed where real data is.
check_safe_to_start()
app = App(connector=PsycopgConnector(conninfo=get_settings().database_conninfo))


def defer(
    session: Session,
    task_name: str,
    args: dict[str, Any] | None = None,
    *,
    scheduled_at: datetime | None = None,
    queueing_lock: str | None = None,
    lock: str | None = None,
    queue: str = "default",
    priority: int = 0,
) -> int:
    """Queue a job in the caller's transaction. Returns the job's id.
    `scheduled_at` runs it no earlier than then (plan 3B's nudges)."""
    if task_name not in app.tasks:
        raise ValueError(f"No task named {task_name!r}")
    return session.execute(
        text(
            "SELECT unnest(procrastinate_defer_jobs_v1(ARRAY[ROW("
            ":queue, :task, :priority, :lock, :queueing_lock, CAST(:args AS jsonb), :scheduled_at"
            ")::procrastinate_job_to_defer_v1]))"
        ),
        {
            "queue": queue,
            "task": task_name,
            "priority": priority,
            "lock": lock,
            "queueing_lock": queueing_lock,
            "args": json.dumps(args or {}),
            "scheduled_at": scheduled_at,
        },
    ).scalar_one()


@app.task(name="ping")
def ping(message: str = "hello") -> str:
    """Phase 0 smoke job: proves the queue and the worker are wired up."""
    logger.info("ping job ran: %s", message)
    return message


# 21:00 UTC is 02:00 Pakistan time. Fixed in code, not a setting (A-5).
@app.periodic(cron="0 21 * * *", periodic_id="access_map_refresh")
@app.task(name="refresh_access_map", queueing_lock="refresh_access_map")
def refresh_access_map_job(timestamp: int) -> int:
    """Daily copy of position, reporting line, grade and entity into the access
    map (Proposal A, T-01)."""
    from app.db import SessionLocal
    from app.platform.access_refresh import refresh_access_map
    from app.platform.people_source import get_people_directory

    with SessionLocal.begin() as session:
        count = refresh_access_map(
            session, get_people_directory(), source=get_settings().people_source
        )
    logger.info("access map refreshed: %d people", count)
    return count


# 03:00 UTC is 08:00 Pakistan time, the start of the working day. Fixed in
# code, not a setting (A-18, owner, 9 Oct 2026).
@app.periodic(cron="0 3 * * *", periodic_id="reminders")
@app.task(name="send_reminders", queueing_lock="send_reminders")
def send_reminders_job(timestamp: int) -> int:
    """Daily nudges, escalations and reminders (plan 3B, P-02). Sends each
    message once, so a repeated or late run is safe."""
    from app.db import SessionLocal
    from app.goals import reminders

    with SessionLocal.begin() as session:
        sent = reminders.run(session)
    logger.info(
        "reminders sent: %d nudges, %d escalations, %d progress, %d weights, %d acceptance, "
        "%d feedback reminders, %d self-reflection prompts, %d upward invites, "
        "%d summary reminders, %d check-in nudges",
        sent.nudges,
        sent.escalations,
        sent.progress_reminders,
        sent.weight_reminders,
        sent.acceptance_notices,
        sent.feedback_reminders,
        sent.self_reflection_prompts,
        sent.upward_invites,
        sent.summary_reminders,
        sent.check_in_nudges,
    )
    return sent.total


# 23:00 UTC is 04:00 Pakistan time, after the access-map refresh and the key
# purge, before the working day. Fixed in code, not a setting (A-27).
@app.periodic(cron="0 23 * * *", periodic_id="audit_chain_check")
@app.task(name="check_audit_chain", queueing_lock="check_audit_chain")
def check_audit_chain_job(timestamp: int) -> bool:
    """Walk the whole audit log and keep the result; a break goes to the CPO
    (plan 3C, A-28)."""
    from app.db import SessionLocal
    from app.platform import audit_check

    with SessionLocal.begin() as session:
        result = audit_check.run(session)
    logger.info("audit chain checked: %d entries, whole=%s", result.entries_checked, result.ok)
    return result.ok


# 23:30 UTC is 04:30 Pakistan time, every day (not only working days): a
# transcript is never kept past transcript_keep_days (P-05, A-64). Fixed in
# code like the audit check (A-27).
@app.periodic(cron="30 23 * * *", periodic_id="transcript_expiry")
@app.task(name="expire_transcripts", queueing_lock="expire_transcripts")
def expire_transcripts_job(timestamp: int) -> int:
    """Delete check-in transcripts older than the setting allows (plan R2-2B)."""
    from app.checkins import check_in_reminders
    from app.db import SessionLocal

    with SessionLocal.begin() as session:
        deleted = check_in_reminders.expire_transcripts(session)
    logger.info("transcripts expired: %d", deleted)
    return deleted


# 00:00 UTC is 05:00 Pakistan time, after the audit check and before the
# working day. Fixed in code like the audit check (A-27, A-145).
@app.periodic(cron="0 0 * * *", periodic_id="forecast_snapshots")
@app.task(name="record_forecasts", queueing_lock="record_forecasts")
def record_forecasts_job(timestamp: int) -> int:
    """Keep each scorecard's forecast once per newly closed month, for the
    Forecast Agent's track record (plan R2-3C)."""
    from app.agents import forecast_agent
    from app.db import SessionLocal
    from app.platform.access_policy import AccessMapPolicy

    with SessionLocal.begin() as session:
        kept = forecast_agent.record_forecasts(AccessMapPolicy(session))
    logger.info("forecasts kept: %d", kept)
    return kept


@app.periodic(cron="*/5 * * * *", periodic_id="voice_conversation_purge")
@app.task(name="purge_voice_conversations", queueing_lock="purge_voice_conversations")
def purge_voice_conversations_job(timestamp: int) -> int:
    """Delete live voice transcripts whose session has ended (A-109): the
    backstop when a panel closed without saying so (a closed tab)."""
    from app.db import SessionLocal
    from app.voice import conversation

    with SessionLocal.begin() as session:
        deleted = conversation.purge_expired(session)
    logger.info("voice conversations purged: %d", deleted)
    return deleted


# 22:00 UTC is 03:00 Pakistan time, after the access-map refresh.
@app.periodic(cron="0 22 * * *", periodic_id="idempotency_key_purge")
@app.task(name="purge_idempotency_keys", queueing_lock="purge_idempotency_keys")
def purge_idempotency_keys_job(timestamp: int) -> int:
    """Forget write answers older than the idempotency_key_hours setting (T-14)."""
    from app.db import SessionLocal
    from app.platform import idempotency, runtime_settings

    with SessionLocal.begin() as session:
        removed = idempotency.purge(session, runtime_settings.get(session, "idempotency_key_hours"))
    logger.info("idempotency keys purged: %d", removed)
    return removed


# 22:00 UTC is 03:00 Pakistan time, after the access-map refresh (A-162).
@app.periodic(cron="0 22 * * *", periodic_id="calculation_replay")
@app.task(name="replay_calculations", queueing_lock="replay_calculations")
def replay_calculations_job(timestamp: int) -> int:
    """Replay a sample of stored calculations and tell Rewards and the CPO
    about any difference (F72; NFR-09 *; plan R3-1A)."""
    from app.db import SessionLocal
    from app.reward import replay

    with SessionLocal.begin() as session:
        run = replay.run(session)
    logger.info("calculations replayed: %d; differed: %d", run.sampled, len(run.differed))
    return len(run.differed)


# 03:00 UTC is 08:00 Pakistan time, with the reminders: the day's ratings
# release reaches people at the start of the working day (A-196).
@app.periodic(cron="0 3 * * *", periodic_id="rating_release_notices")
@app.task(name="send_rating_release_notices", queueing_lock="send_rating_release_notices")
def send_rating_release_notices_job(timestamp: int) -> int:
    """Tell each person their locked rating once the CPO's ratings release
    date has passed (plan R3-2A)."""
    from app.db import SessionLocal
    from app.ratings import release_notices

    with SessionLocal.begin() as session:
        sent = release_notices.send(session)
    logger.info("rating release notices: %d", sent)
    return sent


# 03:00 UTC is 08:00 Pakistan time: a stage past its time-box is told at the
# start of the working day (plan R3-2D slice 3, A-319).
@app.periodic(cron="0 3 * * *", periodic_id="rating_time_boxes")
@app.task(name="send_rating_time_box_notices", queueing_lock="send_rating_time_box_notices")
def send_rating_time_box_notices_job(timestamp: int) -> int:
    """Tell a stage's owner once it is past its time-box, and the next level
    and the CPO two working days later. Never blocks anything."""
    from app.db import SessionLocal
    from app.ratings import timeboxes

    with SessionLocal.begin() as session:
        sent = timeboxes.send(session)
    logger.info("rating time-box notices: %d", sent)
    return sent


# 03:00 UTC is 08:00 Pakistan time: a letter reaches people at the start of the
# working day of the pay release date, or of the day its hold or dispute ended.
@app.periodic(cron="0 3 * * *", periodic_id="bonus_letter_notices")
@app.task(name="send_bonus_letter_notices", queueing_lock="send_bonus_letter_notices")
def send_bonus_letter_notices_job(timestamp: int) -> int:
    """Tell each person their bonus letter shows (plan R3-3C, A-248)."""
    from app.bonus import letters
    from app.db import SessionLocal

    with SessionLocal.begin() as session:
        sent = letters.send(session)
    logger.info("bonus letter notices: %d", sent)
    return sent


@app.periodic(cron="0 3 * * *", periodic_id="salary_letter_notices")
@app.task(name="send_salary_letter_notices", queueing_lock="send_salary_letter_notices")
def send_salary_letter_notices_job(timestamp: int) -> int:
    """Tell each person their salary letter shows (plan R3-4B, A-258)."""
    from app.db import SessionLocal
    from app.salary_review import letters

    with SessionLocal.begin() as session:
        sent = letters.send(session)
    logger.info("salary letter notices: %d", sent)
    return sent
