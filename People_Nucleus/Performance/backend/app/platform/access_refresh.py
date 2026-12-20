"""Daily refresh of the access map from the people source (Proposal A, T-01).

Access is worked out every day from the HR record (plain BRD section 12). The
whole map is replaced in one transaction, so an access check sees either the
old map or the new one, never half of each.

A person whose manager changes is handed to the ratings module, which asks the
old manager for a hand-over note (plan R3-2A, A-198).
"""

from datetime import UTC, datetime

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.platform import audit
from app.platform.models import AccessMapEntry, AccessMapRefresh
from app.platform.people import PeopleDirectory

# Counts the refreshes made in a session. AccessMapPolicy keeps what it has
# read from the map until this changes (app/platform/access_policy.py).
ACCESS_MAP_GENERATION = "access_map_generation"


def refresh_access_map(session: Session, people: PeopleDirectory, source: str) -> int:
    """Replace the access map with everyone in `people`. Returns how many rows
    were written. The caller commits, so the swap is one transaction."""
    run = AccessMapRefresh(source=source)
    session.add(run)

    now = datetime.now(UTC)
    rows = [
        {
            "person_ref": p.ref,
            "position_ref": p.position_ref,
            "grade": p.grade,
            "manager_ref": p.manager_ref,
            "entity_ref": p.entity_ref,
            "unit_ref": p.unit_ref,
            "hod_ref": p.hod_ref,
            "refreshed_at": now,
        }
        for p in people.all()
    ]
    managers = dict(
        session.execute(select(AccessMapEntry.person_ref, AccessMapEntry.manager_ref)).all()
    )
    session.execute(delete(AccessMapEntry))
    session.info[ACCESS_MAP_GENERATION] = session.info.get(ACCESS_MAP_GENERATION, 0) + 1
    if rows:
        session.execute(insert(AccessMapEntry), rows)

    run.finished_at = datetime.now(UTC)
    run.people_count = len(rows)
    session.flush()
    # Who can see what has changed for everyone: a system change in the log.
    audit.record(
        session,
        who=audit.SYSTEM,
        action="change",
        subject_type="access_map",
        subject_id=str(run.id),
        reason="Daily refresh from the people source",
        detail={"source": source, "people_count": len(rows)},
    )
    changes = [
        (row["person_ref"], managers[row["person_ref"]], row["manager_ref"])
        for row in rows
        if row["person_ref"] in managers and managers[row["person_ref"]] != row["manager_ref"]
    ]
    if changes:
        from app.ratings import handover  # the ratings module builds on the platform

        handover.ask(session, changes)
    return len(rows)
