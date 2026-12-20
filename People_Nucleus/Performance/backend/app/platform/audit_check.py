"""The scheduled check that the audit log's chain is unbroken (plain BRD
section 13: "tamper-evident"; SEC-11 *; owner's answers A-27 and A-28,
9 Oct 2026).

Every day at 04:00 Pakistan time (app/jobs.py) the whole log is walked in id
order with `audit.verify_entries`, so a change to an old entry is never
missed. Each run is kept in `audit_check` (append-only): when, how many
entries were walked (up to the break, if any), and whether the chain was
whole or the first entry that no longer matches. A break is logged as an
error for operations and sent to the CPO, once per broken entry: the next
day's run finding the same break does not send it again.

The check writes nothing to the audit log itself.
"""

import logging
from collections.abc import Iterator
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform import audit, notifications
from app.platform.access import Role
from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditCheck, AuditEntry

logger = logging.getLogger(__name__)


def latest(session: Session, limit: int = 1) -> list[AuditCheck]:
    return list(session.scalars(select(AuditCheck).order_by(AuditCheck.id.desc()).limit(limit)))


def run(session: Session) -> AuditCheck:
    """Walk the whole chain once and keep the result."""
    started = datetime.now(UTC)
    previous = next(iter(latest(session)), None)
    checked = 0

    def entries() -> Iterator[AuditEntry]:
        nonlocal checked
        for entry in session.scalars(
            select(AuditEntry).order_by(AuditEntry.id).execution_options(yield_per=1000)
        ):
            checked += 1
            yield entry

    broken = audit.verify_entries(entries())
    result = AuditCheck(
        started_at=started,
        finished_at=datetime.now(UTC),
        entries_checked=checked,
        ok=broken is None,
        broken_entry_id=broken.entry_id if broken else None,
        problem=broken.problem if broken else None,
    )
    session.add(result)
    session.flush()
    if broken is None:
        return result

    logger.error("audit chain broken at entry %d: %s", broken.entry_id, broken.problem)
    if previous is not None and previous.broken_entry_id == broken.entry_id:
        return result  # already reported
    for cpo in AccessMapPolicy(session).people_with_role(Role.CPO):
        notifications.notify(
            session,
            recipient=cpo,
            kind="audit_chain_broken",
            title="The audit log's chain is broken",
            body=(
                f"The daily check found that audit entry {broken.entry_id} no longer matches "
                "the chain: an entry was changed, removed or reordered. Tell the technology "
                "team; entries before it are still whole."
            ),
            link_path="/oversight/audit",
            subject_type="audit_check",
            subject_id=str(result.id),
        )
    return result
