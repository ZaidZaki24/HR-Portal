"""Long leave beside the rating (plan R3-2A; plain BRD section 8: "Someone on
long leave (for example maternity leave) has a rating-protection rule, to be
defined with Legal"; Developer BRD RAT-12 *; owner's answer A-199).

The HRBP covering the person (the CPO where no HRBP covers the unit, built as
proposed) records a period of long leave: dates, a kind and a note. It is
shown beside the rating to whoever reads it. No protection rule acts on it:
the switch `long_leave_protection` stays off with nothing behind it until
D-G. A record entered in error is withdrawn with a reason, never deleted.
"""

import uuid
from datetime import UTC, date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_RATING_LEAVE, AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.ratings.models import LEAVE_KINDS, REASON_MAX, RatingLeave

KIND_WORDS = {
    "maternity": "Maternity leave",
    "paternity": "Paternity leave",
    "medical": "Medical leave",
    "other": "Other long leave",
}


def resource(person_ref: str, year: int | None = None) -> Resource:
    return Resource(
        DataClass.RATINGS,
        subject_person_ref=person_ref,
        unit_ref=None,
        kind=KIND_RATING_LEAVE,
        plan_year=year,
    )


def may_record(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> bool:
    return policy.check(actor, Action.CREATE, resource(person_ref)).allowed


def _invalid(errors: list[FieldError]) -> ProblemError:
    return ProblemError(422, "leave_invalid", "Some answers need changing.", errors)


def record(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    person_ref: str,
    kind: str,
    starts_on: date,
    ends_on: date,
    note: str | None,
) -> RatingLeave:
    session = policy.session
    if policy.entry(person_ref) is None:
        raise ProblemError(404, "not_found")
    if not may_record(policy, actor, person_ref):
        if policy.check(actor, Action.READ, resource(person_ref)).allowed:
            raise ProblemError(403, "forbidden", "The HRBP covering the person records leave.")
        raise ProblemError(404, "not_found")
    errors: list[FieldError] = []
    if kind not in LEAVE_KINDS:
        errors.append(FieldError(field="kind", code="kind_unknown", message="Choose a kind."))
    if ends_on < starts_on:
        errors.append(
            FieldError(field="ends_on", code="ends_before_start", message="Ends before it starts.")
        )
    text = (note or "").strip() or None
    if text is not None and len(text) > REASON_MAX:
        errors.append(
            FieldError(field="note", code="too_long", message=f"At most {REASON_MAX} characters.")
        )
    if errors:
        raise _invalid(errors)
    row = RatingLeave(
        person_ref=person_ref,
        kind=kind,
        starts_on=starts_on,
        ends_on=ends_on,
        note=text,
        recorded_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="rating_leave",
        subject_id=str(row.id),
        reason=None,
        detail={
            "person": person_ref,
            "kind": kind,
            "starts_on": starts_on.isoformat(),
            "ends_on": ends_on.isoformat(),
        },
    )
    return row


def withdraw(
    policy: AccessMapPolicy, actor: Actor, leave_id: uuid.UUID, reason: str
) -> RatingLeave:
    session = policy.session
    row = session.get(RatingLeave, leave_id)
    if row is None or not policy.check(actor, Action.READ, resource(row.person_ref)).allowed:
        raise ProblemError(404, "not_found")
    if not may_record(policy, actor, row.person_ref):
        raise ProblemError(403, "forbidden", "The HRBP covering the person records leave.")
    if row.withdrawn_at is not None:
        raise ProblemError(409, "withdrawn_already", "This record is withdrawn already.")
    text = (reason or "").strip()
    if not text:
        raise _invalid([FieldError(field="reason", code="reason_required", message="Required.")])
    row.withdrawn_by = actor.person_ref
    row.withdrawn_at = datetime.now(UTC)
    row.withdraw_reason = text
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_leave",
        subject_id=str(row.id),
        reason=text,
        detail={"person": row.person_ref, "withdrawn": True},
    )
    return row


def for_person(session: Session, person_ref: str, year: int) -> list[RatingLeave]:
    """Leave overlapping the plan year, withdrawn records included (shown as such)."""
    return list(
        session.scalars(
            select(RatingLeave)
            .where(
                RatingLeave.person_ref == person_ref,
                RatingLeave.starts_on <= date(year, 12, 31),
                RatingLeave.ends_on >= date(year, 1, 1),
            )
            .order_by(RatingLeave.starts_on)
        )
    )
