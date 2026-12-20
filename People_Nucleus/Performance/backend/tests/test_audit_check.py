"""The scheduled audit-chain check (plan 3C; section 13; SEC-11 *; owner's
answers A-27 and A-28): each run is kept; a break goes to the CPO once.

The application login cannot change an audit entry (the trigger refuses it,
test_audit.py), so a break is simulated by standing in for verify_entries."""

import uuid

import pytest
from sqlalchemy import select, text

from app import jobs
from app.platform import audit, audit_check
from app.platform.audit import ChainBreak
from app.platform.models import AuditCheck, AuditEntry, Notification

CPO, CEO = "P002", "P001"
API = "/api/v1"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def broken_at(monkeypatch, entry_id: int) -> None:
    def verify(entries):
        for entry in entries:
            if entry.id >= entry_id:
                return ChainBreak(entry.id, "entry_hash_mismatch")
        return None

    monkeypatch.setattr(audit, "verify_entries", verify)


def chain_notes(session) -> list[Notification]:
    return list(
        session.scalars(select(Notification).where(Notification.kind == "audit_chain_broken"))
    )


def test_a_whole_chain_is_kept_as_a_whole_run(session):
    audit.record(session, who=audit.SYSTEM, action="create", subject_type="t", subject_id="1")
    total = session.scalar(select(text("count(*)")).select_from(AuditEntry))
    result = audit_check.run(session)
    assert result.ok and result.broken_entry_id is None and result.problem is None
    assert result.entries_checked == total
    assert result.finished_at >= result.started_at
    assert chain_notes(session) == []


def test_a_break_is_kept_and_sent_to_the_cpo_once(session, monkeypatch):
    first = audit.record(
        session, who=audit.SYSTEM, action="create", subject_type="t", subject_id="1"
    )
    audit.record(session, who=audit.SYSTEM, action="create", subject_type="t", subject_id="2")
    broken_at(monkeypatch, first.id)
    result = audit_check.run(session)
    assert not result.ok
    assert (result.broken_entry_id, result.problem) == (first.id, "entry_hash_mismatch")
    told = chain_notes(session)
    assert [n.recipient_person_ref for n in told] == [CPO]
    assert str(first.id) in told[0].body and told[0].link_path == "/oversight/audit"
    # The next day's run finds the same break: kept, not sent again.
    again = audit_check.run(session)
    assert again.broken_entry_id == first.id
    assert len(chain_notes(session)) == 1


def test_runs_cannot_be_changed(session):
    result = audit_check.run(session)
    with pytest.raises(Exception, match="append-only"), session.begin_nested():
        session.execute(text("UPDATE audit_check SET ok = false WHERE id = :id"), {"id": result.id})


def test_the_check_writes_nothing_to_the_log(session):
    before = session.scalar(select(text("count(*)")).select_from(AuditEntry))
    audit_check.run(session)
    assert session.scalar(select(text("count(*)")).select_from(AuditEntry)) == before


def test_the_worker_runs_it_daily():
    assert "check_audit_chain" in jobs.app.tasks
    periodic = {p.periodic_id: p.cron for p in jobs.app.periodic_registry.periodic_tasks.values()}
    assert periodic["audit_chain_check"] == "0 23 * * *"  # 04:00 Pakistan time (A-27)


def test_only_the_cpo_reads_the_runs(api, session):
    audit_check.run(session)
    body = api.get(f"{API}/audit/checks", headers=as_(CPO)).json()
    assert body["latest"]["ok"] is True
    assert body["runs"][0] == body["latest"]
    for person in (CEO, "P030", "P050", "P060", "P012"):
        assert api.get(f"{API}/audit/checks", headers=as_(person)).status_code == 404


def test_the_dev_tools_run_it_now(api, session):
    response = api.post(f"{API}/dev/audit-check", headers=as_(CPO))
    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert session.get(AuditCheck, response.json()["id"]) is not None


def test_the_dev_tools_are_hidden_when_dev_sign_in_is_off(client):
    assert client.post(f"{API}/dev/audit-check", headers=as_(CPO)).status_code == 404
