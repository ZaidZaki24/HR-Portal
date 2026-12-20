"""The manager hand-over note (plan R3-2A; plain BRD section 4: "The old
manager writes a hand-over note, which the new manager sees as evidence";
Developer BRD 5.2, RAT-10 *; owner's answer A-198).

- When the daily access refresh sees a person's manager change, the old
  manager is asked for a note for the plan year being performed: the
  earlier of last year and this year that is set up and not locked (built
  as proposed). The note is optional, up to 4,000 characters, and editable
  by its writer until the lock.
- It is read like the rating: the new manager, the skip-level, the HRBP,
  the unit CXO, Rewards, the Group CEO and the CPO; the person only after
  the ratings release. Its writer reads it too.
- The audit log keeps a fingerprint of each version, never its words.
"""

import uuid
from collections.abc import Iterable
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_RATING_HANDOVER, AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.ratings import cycle
from app.ratings.models import HANDOVER_MAX, RatingHandover
from app.reward import plan_years


def resource(handover: RatingHandover) -> Resource:
    return Resource(
        DataClass.RATINGS,
        subject_person_ref=handover.person_ref,
        unit_ref=None,
        kind=KIND_RATING_HANDOVER,
        author_person_ref=handover.writer_person_ref,
        plan_year=handover.plan_year,
    )


def _year_for(session: Session) -> int | None:
    this_year = cycle.today().year
    for year in (this_year - 1, this_year):
        if plan_years.find(session, year) is not None and not cycle.is_locked(session, year):
            return year
    return None


def _name(ref: str | None) -> str:
    from app.platform.people_source import get_people_directory

    person = get_people_directory().get(ref) if ref else None
    return person.display_name if person else (ref or "")


def ask(session: Session, changes: Iterable[tuple[str, str | None, str | None]]) -> int:
    """Ask each old manager for a note (person, old manager, new manager);
    returns how many were asked. Called by the access refresh."""
    year = None
    asked = 0
    for person_ref, old, new in changes:
        if old is None or old in (new, person_ref):
            continue
        year = year or _year_for(session)
        if year is None:
            return asked
        handover = RatingHandover(
            plan_year=year,
            person_ref=person_ref,
            writer_person_ref=old,
            new_manager_person_ref=new,
        )
        session.add(handover)
        session.flush()
        notifications.notify(
            session,
            recipient=old,
            kind="rating_handover_asked",
            title=f"Write a hand-over note for {_name(person_ref)}",
            body=(
                f"{_name(person_ref)} now reports to {_name(new) or 'someone else'}. Your note "
                f"becomes evidence for their {year} rating. It is optional."
            ),
            link_path=f"/ratings?year={year}",
            subject_type="rating_handover",
            subject_id=str(handover.id),
        )
        asked += 1
    return asked


def to_write(session: Session, actor: Actor, year: int) -> list[RatingHandover]:
    return list(
        session.scalars(
            select(RatingHandover)
            .where(
                RatingHandover.plan_year == year,
                RatingHandover.writer_person_ref == actor.person_ref,
            )
            .order_by(RatingHandover.asked_at.desc())
        )
    )


def for_person(
    policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str
) -> list[RatingHandover]:
    """The notes about a person the actor may read, written or not."""
    rows = policy.session.scalars(
        select(RatingHandover)
        .where(RatingHandover.plan_year == year, RatingHandover.person_ref == person_ref)
        .order_by(RatingHandover.asked_at)
    )
    return [h for h in rows if policy.check(actor, Action.READ, resource(h)).allowed]


def write(
    policy: AccessMapPolicy, actor: Actor, handover_id: uuid.UUID, note: str
) -> RatingHandover:
    session = policy.session
    handover = session.get(RatingHandover, handover_id)
    if handover is None or not policy.check(actor, Action.READ, resource(handover)).allowed:
        raise ProblemError(404, "not_found")
    if not policy.check(actor, Action.EDIT, resource(handover)).allowed:
        raise ProblemError(403, "forbidden", "Only the old manager writes the hand-over note.")
    if cycle.is_locked(session, handover.plan_year):
        raise ProblemError(
            409, "ratings_locked", f"The {handover.plan_year} ratings are locked: the note is kept."
        )
    text = (note or "").strip()
    errors = []
    if not text:
        errors.append(FieldError(field="note", code="note_required", message="Required."))
    elif len(text) > HANDOVER_MAX:
        errors.append(
            FieldError(field="note", code="too_long", message=f"At most {HANDOVER_MAX} characters.")
        )
    if errors:
        raise ProblemError(422, "note_invalid", "Some answers need changing.", errors)
    first = handover.note is None
    handover.note = text
    handover.written_at = datetime.now(UTC)
    session.flush()
    from app.ratings.service import fingerprint

    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create" if first else "change",
        subject_type="rating_handover",
        subject_id=str(handover.id),
        reason=None,
        detail={
            "person": handover.person_ref,
            "plan_year": handover.plan_year,
            "fingerprint": fingerprint(text),
        },
    )
    return handover
