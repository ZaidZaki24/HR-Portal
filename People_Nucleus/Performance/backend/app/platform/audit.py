"""The tamper-evident audit log (plain BRD section 13; SEC-11 *).

Every create, change, approval, override, export and sensitive read is
written here with `record`, in the same transaction as the thing it records,
so the log and the data cannot disagree. The table is append-only (a trigger
rejects UPDATE, DELETE and TRUNCATE, migration 0002) and hash-chained:

    entry_hash = SHA-256(prev_hash + canonical JSON of the entry's content)

so changing, removing or reordering any past entry breaks every hash after
it. `verify` walks the chain; plan 3C runs it on a schedule.

Entries chain in id order because writers take one transaction-level lock
before reading the last hash. The lock is held until the writer's
transaction ends, so keep audited transactions short.
"""

import hashlib
import json
from collections.abc import Iterable
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, Protocol

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.platform.models import AuditEntry

# Arbitrary, fixed: the advisory lock that orders audit writers ("AUDI").
_CHAIN_LOCK = 0x41554449

AuditAction = Literal["create", "change", "approve", "override", "export", "read"]


@dataclass(frozen=True)
class Who:
    """Who did it: a person, the system (a job), or an agent acting for a person."""

    kind: Literal["person", "system", "agent"]
    person_ref: str | None = None
    on_behalf_of: str | None = None


SYSTEM = Who("system")


def person(person_ref: str) -> Who:
    return Who("person", person_ref)


def agent(on_behalf_of: str) -> Who:
    return Who("agent", on_behalf_of=on_behalf_of)


class _Hashable(Protocol):
    occurred_at: datetime
    actor_kind: str
    actor_person_ref: str | None
    on_behalf_of_person_ref: str | None
    action: str
    subject_type: str
    subject_id: str
    reason: str | None
    detail: dict | None


def _as_stored(detail: dict[str, Any] | None) -> dict[str, Any] | None:
    """The detail as it reads back from JSONB, so the hash computed now is the
    hash recomputed later. Values that are not JSON become strings."""
    if detail is None:
        return None
    return json.loads(json.dumps(detail, default=str))


def _content(entry: _Hashable) -> bytes:
    content = {
        "occurred_at": entry.occurred_at.astimezone(UTC).isoformat(),
        "actor_kind": entry.actor_kind,
        "actor_person_ref": entry.actor_person_ref,
        "on_behalf_of_person_ref": entry.on_behalf_of_person_ref,
        "action": entry.action,
        "subject_type": entry.subject_type,
        "subject_id": entry.subject_id,
        "reason": entry.reason,
        "detail": entry.detail,
    }
    return json.dumps(content, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )


def entry_hash(prev_hash: bytes | None, entry: _Hashable) -> bytes:
    return hashlib.sha256((prev_hash or b"") + _content(entry)).digest()


# How the change reached the portal, for this request: "voice" when the
# person confirmed it on a voice assistant's card (A-87). Set by the API's
# middleware from the X-Perf-Channel header; kept in each entry's detail.
CHANNEL: ContextVar[str | None] = ContextVar("audit_channel", default=None)


def record(
    session: Session,
    *,
    who: Who,
    action: AuditAction,
    subject_type: str,
    subject_id: str,
    reason: str | None = None,
    detail: dict[str, Any] | None = None,
) -> AuditEntry:
    """Append one entry to the log, chained to the one before. The caller's
    transaction commits it together with the change it records."""
    session.execute(text("SELECT pg_advisory_xact_lock(:lock)"), {"lock": _CHAIN_LOCK})
    prev_hash = session.scalar(
        select(AuditEntry.entry_hash).order_by(AuditEntry.id.desc()).limit(1)
    )
    entry = AuditEntry(
        occurred_at=datetime.now(UTC),
        actor_kind=who.kind,
        actor_person_ref=who.person_ref,
        on_behalf_of_person_ref=who.on_behalf_of,
        action=action,
        subject_type=subject_type,
        subject_id=str(subject_id),
        reason=reason,
        detail=_as_stored(
            {**(detail or {}), "channel": CHANNEL.get()} if CHANNEL.get() else detail
        ),
        prev_hash=prev_hash,
    )
    entry.entry_hash = entry_hash(prev_hash, entry)
    session.add(entry)
    session.flush()
    return entry


@dataclass(frozen=True)
class ChainBreak:
    entry_id: int
    problem: Literal["prev_hash_mismatch", "entry_hash_mismatch"]


def verify_entries(entries: Iterable[Any]) -> ChainBreak | None:
    """The first entry, in the order given (id order), whose link or content no
    longer matches its hash; None if the chain is whole."""
    prev: bytes | None = None
    for entry in entries:
        if entry.prev_hash != prev:
            return ChainBreak(entry.id, "prev_hash_mismatch")
        if entry.entry_hash != entry_hash(prev, entry):
            return ChainBreak(entry.id, "entry_hash_mismatch")
        prev = entry.entry_hash
    return None


def verify(session: Session) -> ChainBreak | None:
    """Walk the whole log in id order (plan 3C schedules this)."""
    entries = session.scalars(
        select(AuditEntry).order_by(AuditEntry.id).execution_options(yield_per=1000)
    )
    return verify_entries(entries)
