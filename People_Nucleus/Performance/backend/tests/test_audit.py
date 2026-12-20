"""The audit log is append-only and hash-chained (plain BRD section 13;
SEC-11 *): every entry links to the one before, and any change to a past
entry is found by walking the chain."""

import dataclasses
import threading
import time

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.db import engine
from app.platform import audit
from app.platform.models import AuditEntry


def snapshot(entry: AuditEntry):
    """A plain copy of an entry, to tamper with outside the database."""
    fields = [
        "id",
        "occurred_at",
        "actor_kind",
        "actor_person_ref",
        "on_behalf_of_person_ref",
        "action",
        "subject_type",
        "subject_id",
        "reason",
        "detail",
        "prev_hash",
        "entry_hash",
    ]
    return dataclasses.make_dataclass("Row", fields)(*(getattr(entry, f) for f in fields))


def test_each_entry_links_to_the_one_before(session):
    first = audit.record(
        session, who=audit.person("P011"), action="create", subject_type="kpi", subject_id="k1"
    )
    second = audit.record(
        session,
        who=audit.person("P012"),
        action="approve",
        subject_type="kpi",
        subject_id="k1",
        reason="Agreed in our one-to-one",
    )
    assert second.prev_hash == first.entry_hash
    assert second.entry_hash == audit.entry_hash(first.entry_hash, second)
    assert len(second.entry_hash) == 32  # SHA-256


def test_the_whole_chain_verifies(session):
    audit.record(session, who=audit.SYSTEM, action="change", subject_type="x", subject_id="1")
    audit.record(
        session,
        who=audit.agent(on_behalf_of="P012"),
        action="create",
        subject_type="agent_suggestion",
        subject_id="s1",
        detail={"text": "زیادہ صارفین", "n": 3},
    )
    assert audit.verify(session) is None


def test_a_changed_entry_is_named(session):
    for i in range(3):
        audit.record(
            session, who=audit.person("P011"), action="change", subject_type="x", subject_id=str(i)
        )
    rows = [snapshot(e) for e in session.scalars(select(AuditEntry).order_by(AuditEntry.id))]
    rows[-2].reason = "edited afterwards"
    found = audit.verify_entries(rows)
    assert found == audit.ChainBreak(rows[-2].id, "entry_hash_mismatch")


def test_a_removed_entry_breaks_the_chain(session):
    for i in range(3):
        audit.record(
            session, who=audit.person("P011"), action="change", subject_type="x", subject_id=str(i)
        )
    rows = [snapshot(e) for e in session.scalars(select(AuditEntry).order_by(AuditEntry.id))]
    del rows[-2]
    found = audit.verify_entries(rows)
    assert found == audit.ChainBreak(rows[-1].id, "prev_hash_mismatch")


def test_detail_hashes_as_it_reads_back(session):
    # Values that are not JSON are stored as text, so the hash recomputed
    # from the stored row matches the one computed when it was written.
    from datetime import date
    from decimal import Decimal

    entry = audit.record(
        session,
        who=audit.person("P002"),
        action="change",
        subject_type="setting",
        subject_id="kpi_weight_max",
        detail={"old": Decimal("40"), "new": Decimal("35"), "on": date(2027, 1, 1)},
    )
    session.expire(entry)
    stored = session.get(AuditEntry, entry.id)
    assert stored.detail == {"old": "40", "new": "35", "on": "2027-01-01"}
    assert stored.entry_hash == audit.entry_hash(stored.prev_hash, stored)


@pytest.mark.parametrize(
    "statement", ["UPDATE audit_entry SET reason = 'x'", "DELETE FROM audit_entry"]
)
def test_the_app_login_cannot_change_or_remove_entries(session, statement):
    audit.record(session, who=audit.SYSTEM, action="change", subject_type="x", subject_id="1")
    with pytest.raises(DBAPIError, match="append-only"), session.begin_nested():
        session.execute(text(statement))


def test_two_writers_at_once_chain_in_order():
    """While one transaction holds an uncommitted entry, a second writer waits
    for it, then links to it: the chain stays one line. Committed for real."""
    first_written = threading.Event()
    found: dict[str, bytes | None] = {}

    def second_writer() -> None:
        first_written.wait()
        with Session(engine) as two:
            b = audit.record(
                two, who=audit.SYSTEM, action="change", subject_type="t", subject_id="b"
            )
            found["b_prev"] = b.prev_hash
            two.commit()

    thread = threading.Thread(target=second_writer)
    thread.start()
    with Session(engine) as one:
        a = audit.record(one, who=audit.SYSTEM, action="change", subject_type="t", subject_id="a")
        a_hash = a.entry_hash
        first_written.set()
        time.sleep(0.3)  # the second writer is now waiting on the lock
        assert "b_prev" not in found
        one.commit()
    thread.join(timeout=10)
    assert found["b_prev"] == a_hash
    with Session(engine) as check:
        assert audit.verify(check) is None
