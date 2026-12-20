"""Jobs queued with a change live and die with it (architecture.md, flow 6)."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

from app import jobs


def job(session, job_id):
    return session.execute(
        text("SELECT task_name, args, scheduled_at, status FROM procrastinate_jobs WHERE id = :id"),
        {"id": job_id},
    ).one_or_none()


def test_a_job_is_queued_in_the_callers_transaction(session):
    due = datetime(2026, 10, 12, 5, 0, tzinfo=UTC)
    job_id = jobs.defer(session, "ping", {"message": "nudge"}, scheduled_at=due)
    row = job(session, job_id)
    assert (row.task_name, row.args, row.status) == ("ping", {"message": "nudge"}, "todo")
    assert row.scheduled_at == due


def test_a_rolled_back_change_leaves_no_job(session):
    with session.begin_nested() as change:
        job_id = jobs.defer(session, "ping", {"message": "lost"})
        change.rollback()
    assert job(session, job_id) is None


def test_unknown_tasks_are_refused(session):
    with pytest.raises(ValueError, match="No task"):
        jobs.defer(session, "no_such_task")


def test_the_worker_knows_the_platform_jobs():
    assert {
        "ping",
        "refresh_access_map",
        "purge_idempotency_keys",
        "check_audit_chain",
        "record_forecasts",
    } <= set(jobs.app.tasks)
    periodic = {p.periodic_id for p in jobs.app.periodic_registry.periodic_tasks.values()}
    assert {
        "access_map_refresh",
        "idempotency_key_purge",
        "audit_chain_check",
        "forecast_snapshots",
    } <= periodic


def test_jobs_scheduled_later_wait(session):
    later = datetime.now(UTC) + timedelta(days=7)
    job_id = jobs.defer(session, "ping", scheduled_at=later)
    assert job(session, job_id).scheduled_at == later
