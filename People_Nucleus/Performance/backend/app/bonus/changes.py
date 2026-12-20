"""The changes people make about one person's bonus (plan R3-3A; owner's
answers A-201, A-206 and A-208; Developer BRD STI-02 and STI-04 *).

- The HRBP covering the person (the CPO where no HRBP covers the unit)
  brings them in, leaves them out, or undoes it, with a reason (A-208).
- The same HRBP marks a leaver a good leaver or resigned, with a reason
  (A-206); a new mark replaces the one before.
- Rewards sets the person's own target, as a percent of annual base like the
  tiers', or puts them back on the tier's, with a reason (A-201).

Each change is a new row (the newest counts), audited in the caller's
transaction, and nobody makes one about themselves. Exceptions and leaver
marks act on the next snapshot; a target on the next run.
"""

from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bonus.models import (
    EXCEPTION_EFFECTS,
    LEAVER_KINDS,
    REASON_MAX,
    StiException,
    StiLeaver,
    StiTarget,
)
from app.pay import records
from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import (
    KIND_BONUS_EXCEPTION,
    KIND_BONUS_LEAVER,
    KIND_BONUS_TARGET,
    AccessMapPolicy,
)
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.reward import plan_years

Change = StiException | StiLeaver | StiTarget


def resource(kind: str, person_ref: str) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=person_ref, unit_ref=None, kind=kind)


def may(policy: AccessMapPolicy, actor: Actor, kind: str, person_ref: str) -> bool:
    return policy.check(actor, Action.EDIT, resource(kind, person_ref)).allowed


def history(session: Session, model: type[Change], year: int, person_ref: str) -> list:
    """Every change of this kind about the person, newest first."""
    return list(
        session.scalars(
            select(model)
            .where(model.plan_year == year, model.person_ref == person_ref)
            .order_by(model.set_at.desc())
        )
    )


def _newest(session: Session, model: type[Change], year: int, person_ref: str):  # noqa: ANN202
    found = history(session, model, year, person_ref)
    return found[0] if found else None


def exception_effect(session: Session, year: int, person_ref: str) -> str | None:
    row = _newest(session, StiException, year, person_ref)
    return None if row is None or row.effect == "none" else row.effect


def leaver_kind(session: Session, year: int, person_ref: str) -> str | None:
    row = _newest(session, StiLeaver, year, person_ref)
    return row.kind if row else None


def own_target(session: Session, year: int, person_ref: str) -> Decimal | None:
    row = _newest(session, StiTarget, year, person_ref)
    return row.target_percent if row else None


def is_leaver(person_ref: str) -> bool:
    """Whether the people source says the person left (their record ends)."""
    directory = get_people_directory()
    record = directory.pay_record(person_ref)
    person = directory.get(person_ref)
    if record is None or person is None:
        return False
    last = max(record.segments, key=lambda s: s.starts_on, default=None)
    return (last is not None and last.ends_on is not None) or person.active_to is not None


def _check(
    policy: AccessMapPolicy, actor: Actor, kind: str, year: int, person_ref: str, message: str
) -> None:
    if plan_years.find(policy.session, year) is None or policy.entry(person_ref) is None:
        raise ProblemError(404, "not_found")
    if not may(policy, actor, kind, person_ref):
        if records.decision(policy, actor, person_ref, year).allowed:
            raise ProblemError(403, "forbidden", message)
        raise ProblemError(404, "not_found")


def _reason(text: str | None) -> str:
    found = (text or "").strip()
    if not found:
        raise _invalid("reason", "reason_required", "Give a reason.")
    if len(found) > REASON_MAX:
        raise _invalid("reason", "too_long", f"At most {REASON_MAX} characters.")
    return found


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        "bonus_change_invalid",
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _audit(session: Session, actor: Actor, row: Change, reason: str, detail: dict) -> None:
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type=row.__tablename__,
        subject_id=str(row.id),
        reason=reason,
        detail={"plan_year": row.plan_year, "person": row.person_ref, **detail},
    )


def set_exception(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    effect: str,
    reason: str,
) -> StiException:
    """Bring in, leave out, or undo ("none"), A-208."""
    session = policy.session
    _check(
        policy,
        actor,
        KIND_BONUS_EXCEPTION,
        year,
        person_ref,
        "The HRBP covering the person brings them in or leaves them out.",
    )
    if effect not in EXCEPTION_EFFECTS:
        raise _invalid("effect", "effect_unknown", "Choose bring in, leave out or undo.")
    text = _reason(reason)
    if (exception_effect(session, year, person_ref) or "none") == effect:
        raise ProblemError(409, "no_change", "That is already so.")
    row = StiException(
        plan_year=year, person_ref=person_ref, effect=effect, reason=text, set_by=actor.person_ref
    )
    session.add(row)
    session.flush()
    _audit(session, actor, row, text, {"effect": effect})
    return row


def mark_leaver(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    kind: str,
    reason: str,
) -> StiLeaver:
    """Good leaver or resigned (A-206)."""
    session = policy.session
    _check(
        policy,
        actor,
        KIND_BONUS_LEAVER,
        year,
        person_ref,
        "The HRBP covering the person marks a leaver.",
    )
    if kind not in LEAVER_KINDS:
        raise _invalid("kind", "kind_unknown", "Choose good leaver or resigned.")
    text = _reason(reason)
    if not is_leaver(person_ref):
        raise ProblemError(409, "not_a_leaver", "The people source does not show them leaving.")
    if leaver_kind(session, year, person_ref) == kind:
        raise ProblemError(409, "no_change", "That is already so.")
    row = StiLeaver(
        plan_year=year, person_ref=person_ref, kind=kind, reason=text, set_by=actor.person_ref
    )
    session.add(row)
    session.flush()
    _audit(session, actor, row, text, {"kind": kind})
    return row


def set_target(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    target_percent: Decimal | None,
    reason: str,
) -> StiTarget:
    """The person's own target, or None for the tier's again (A-201)."""
    session = policy.session
    _check(
        policy, actor, KIND_BONUS_TARGET, year, person_ref, "Rewards sets a person's own target."
    )
    if target_percent is not None and not Decimal(0) < target_percent <= Decimal(1000):
        raise _invalid("target_percent", "out_of_range", "Between 0 and 1,000% of annual base.")
    text = _reason(reason)
    if own_target(session, year, person_ref) == target_percent:
        raise ProblemError(409, "no_change", "That is already so.")
    row = StiTarget(
        plan_year=year,
        person_ref=person_ref,
        target_percent=target_percent,
        reason=text,
        set_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    _audit(
        session,
        actor,
        row,
        text,
        {"target_percent": None if target_percent is None else str(target_percent)},
    )
    return row
