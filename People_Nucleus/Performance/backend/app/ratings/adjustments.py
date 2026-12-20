"""The CPO's proposed changes at the leadership table (S4; the Calibration
Authority Matrix, plan R3-2D, A-314).

- The CPO facilitates the leadership table and never changes a rating
  there: they propose a change with a reason code and a comment.
- The unit CXO of the person's unit agrees (the change is made, as a version
  of step "adjust" by the CPO) or does not (the proposal goes to the Group
  CEO). Where no unit CXO covers the person, or the person is an ELT member,
  it goes straight to the Group CEO, whose ruling (upheld or declined) is
  final. Both positions are kept.
- One proposal waits per rating at a time; a proposal is carried out only if
  the rating still stands as it did when proposed. A change made at the
  table meanwhile overtakes it (status withdrawn). The CPO may withdraw one.
- The Group CEO's sign-off waits while a proposal waits for an answer.
"""

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_RATING_ADJUSTMENT,
    KIND_RATING_ADJUSTMENT_ANSWER,
    KIND_RATING_ADJUSTMENT_RULING,
    AccessMapPolicy,
)
from app.platform.problems import ProblemError
from app.ratings import cycle
from app.ratings.models import RATING_CODES, Rating, RatingAdjustment, RatingVersion

WAITING = ("open", "referred")


def _resource(kind: str, person_ref: str) -> Resource:
    return Resource(DataClass.RATINGS, subject_person_ref=person_ref, unit_ref=None, kind=kind)


def _now(session: Session):  # noqa: ANN202
    # Reading the clock needs nothing saved first. SQLAlchemy 2.1 flushes
    # before this query, which would save a half-changed record (a flag
    # with its status but not yet its close time) and break its checks.
    with session.no_autoflush:
        return session.scalar(select(func.clock_timestamp()))


def waiting(session: Session, year: int) -> list[RatingAdjustment]:
    """Every proposal of the year that waits for the unit CXO or the Group CEO."""
    return list(
        session.scalars(
            select(RatingAdjustment)
            .join(Rating, Rating.id == RatingAdjustment.rating_id)
            .where(Rating.plan_year == year, RatingAdjustment.status.in_(WAITING))
            .order_by(RatingAdjustment.proposed_at)
        )
    )


def of_rating(session: Session, rating_id: uuid.UUID) -> list[RatingAdjustment]:
    """A rating's proposals, oldest first."""
    return list(
        session.scalars(
            select(RatingAdjustment)
            .where(RatingAdjustment.rating_id == rating_id)
            .order_by(RatingAdjustment.proposed_at)
        )
    )


def open_for(session: Session, rating_id: uuid.UUID) -> RatingAdjustment | None:
    found = [a for a in of_rating(session, rating_id) if a.status in WAITING]
    return found[-1] if found else None


def overtake(policy: AccessMapPolicy, rating: Rating, version: RatingVersion) -> None:
    """A change made to the rating meanwhile closes a waiting proposal."""
    row = open_for(policy.session, rating.id)
    if row is None or row.version_id == version.id:
        return
    row.status = "withdrawn"
    row.withdrawn_at = _now(policy.session)
    policy.session.flush()


def _cxo_for(policy: AccessMapPolicy, state: cycle.PersonState) -> str | None:
    """The unit CXO who answers, or None when the Group CEO rules directly."""
    if state.elt or state.entry is None:
        return None
    unit = state.entry.unit_ref
    found = [
        ref
        for ref in policy.people_with_role(Role.UNIT_CXO)
        if unit in policy.units_covered_as(ref, Role.UNIT_CXO) and ref != state.person_ref
    ]
    return found[0] if found else None


def _tell(
    policy: AccessMapPolicy,
    people: list[str],
    kind: str,
    title: str,
    body: str,
    row: RatingAdjustment,
    year: int,
) -> None:
    for ref in dict.fromkeys(people):
        notifications.notify(
            policy.session,
            recipient=ref,
            kind=kind,  # type: ignore[arg-type]
            title=title,
            body=body,
            link_path=f"/ratings?tab=cycle&year={year}",
            subject_type="rating_adjustment",
            subject_id=str(row.id),
        )


def propose(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    code: str,
    reason_code: str | None,
    text: str,
) -> RatingAdjustment:
    from app.platform.units import person_name
    from app.ratings import service

    session = policy.session
    cycle.require_open_year(session, year)
    if code not in RATING_CODES:
        raise service._invalid("code", "code_unknown", "Choose EE, ME, NI or U.")
    state = cycle.state_of(session, year, person_ref)
    if state.entry is None:
        raise ProblemError(404, "not_found")
    if not policy.check(
        actor, Action.CREATE, _resource(KIND_RATING_ADJUSTMENT, person_ref)
    ).allowed:
        raise service._refuse(policy, actor, person_ref, year, "The CPO proposes changes.")
    if cycle.change_step(policy, actor, year, state) != "adjust":
        raise ProblemError(
            409,
            "rating_not_at_leadership_table",
            "Changes are proposed only while the rating is at the leadership table.",
        )
    current = state.current
    if state.rating is None or current is None:
        raise ProblemError(409, "rating_not_at_leadership_table", "There is no rating to change.")
    if current.code == code:
        raise service._invalid("code", "code_unchanged", f"The rating is {code} already.")
    code_given = service.checked_reason_code(reason_code, "adjust")
    words = service.comment(session, text, "comment")
    if open_for(session, state.rating.id) is not None:
        raise ProblemError(
            409, "adjustment_waiting", "A proposed change of this rating waits for an answer."
        )
    cxo = _cxo_for(policy, state)
    row = RatingAdjustment(
        rating_id=state.rating.id,
        status="open" if cxo else "referred",
        against_version_no=current.version_no,
        code=code,
        reason_code=code_given,
        comment=words,
        proposed_by=actor.person_ref,
        cxo_person_ref=cxo,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="rating_adjustment",
        subject_id=str(row.id),
        reason=words,
        detail={
            "person": person_ref,
            "plan_year": year,
            "code": code,
            "from": current.code,
            "reason_code": code_given,
            "to": "unit_cxo" if cxo else "group_ceo",
        },
    )
    name = person_name(person_ref).display_name
    if cxo:
        _tell(
            policy,
            [cxo],
            "rating_adjustment_proposed",
            f"The CPO proposes {code} for {name}",
            "Agree, or say why not: the Group CEO then rules.",
            row,
            year,
        )
    else:
        _tell(
            policy,
            policy.people_with_role(Role.GROUP_CEO),
            "rating_adjustment_referred",
            f"The CPO proposes {code} for {name}",
            "Uphold or decline the proposed change.",
            row,
            year,
        )
    return row


def _found(session: Session, adjustment_id: uuid.UUID) -> tuple[RatingAdjustment, Rating]:
    row = session.get(RatingAdjustment, adjustment_id)
    if row is None:
        raise ProblemError(404, "not_found")
    rating = session.get(Rating, row.rating_id)
    if rating is None:
        raise ProblemError(404, "not_found")
    return row, rating


def _carry_out(
    policy: AccessMapPolicy, actor: Actor, row: RatingAdjustment, rating: Rating, rule: str
) -> RatingVersion:
    """Write the proposed change as the rating's next version, if the rating
    still stands as proposed against and is still at the leadership table."""
    from app.ratings import service

    session = policy.session
    state = cycle.state_of(session, rating.plan_year, rating.person_ref)
    found = cycle.Board(policy, rating.plan_year)
    if (
        state.current is None
        or state.current.version_no != row.against_version_no
        or found.sits(state) != cycle.SITS_LEADERSHIP
        or cycle.is_locked(session, rating.plan_year)
    ):
        raise ProblemError(
            409,
            "adjustment_out_of_date",
            "The rating has moved on since the change was proposed.",
        )
    version = service.write_version(
        policy,
        actor,
        year=rating.plan_year,
        state=state,
        code=row.code,
        reason=row.comment,
        reason_code=row.reason_code,
        step="adjust",
        rule=rule,
        changed_by=row.proposed_by,
    )
    row.version_id = version.id
    return version


def answer(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    adjustment_id: uuid.UUID,
    agree: bool,
    text: str | None,
) -> RatingAdjustment:
    """The unit CXO agrees (the change is made) or not (the Group CEO rules)."""
    from app.platform.units import person_name
    from app.ratings import service

    session = policy.session
    row, rating = _found(session, adjustment_id)
    decision = policy.check(
        actor, Action.APPROVE, _resource(KIND_RATING_ADJUSTMENT_ANSWER, rating.person_ref)
    )
    if not decision.allowed or row.cxo_person_ref != actor.person_ref:
        raise service._refuse(
            policy, actor, rating.person_ref, rating.plan_year, "The unit CXO answers."
        )
    if row.status != "open":
        raise ProblemError(409, "adjustment_answered", "This proposed change has been answered.")
    cycle.require_open_year(session, rating.plan_year)
    if agree:
        words = (text or "").strip() or None
        _carry_out(policy, actor, row, rating, decision.reason)
        row.status = "agreed"
    else:
        words = service.comment(session, text, "comment")
        row.status = "referred"
    row.cxo_comment = words
    row.cxo_answered_at = _now(session)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve" if agree else "change",
        subject_type="rating_adjustment",
        subject_id=str(row.id),
        reason=words,
        detail={"person": rating.person_ref, "plan_year": rating.plan_year, "status": row.status},
    )
    name = person_name(rating.person_ref).display_name
    if agree:
        _tell(
            policy,
            [row.proposed_by],
            "rating_adjustment_decided",
            f"Your proposed {row.code} for {name} is agreed",
            "The unit CXO agreed; the rating is changed.",
            row,
            rating.plan_year,
        )
    else:
        _tell(
            policy,
            policy.people_with_role(Role.GROUP_CEO),
            "rating_adjustment_referred",
            f"The CPO and the unit CXO differ on {name}",
            "Uphold or decline the CPO's proposed change.",
            row,
            rating.plan_year,
        )
    return row


def rule(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    adjustment_id: uuid.UUID,
    uphold: bool,
    text: str,
) -> RatingAdjustment:
    """The Group CEO's ruling on a referred proposal is final (A-314)."""
    from app.platform.units import person_name
    from app.ratings import service

    session = policy.session
    row, rating = _found(session, adjustment_id)
    decision = policy.check(
        actor, Action.APPROVE, _resource(KIND_RATING_ADJUSTMENT_RULING, rating.person_ref)
    )
    if not decision.allowed:
        raise service._refuse(
            policy, actor, rating.person_ref, rating.plan_year, "The Group CEO rules."
        )
    if row.status != "referred":
        raise ProblemError(409, "adjustment_not_referred", "This proposed change is not for you.")
    cycle.require_open_year(session, rating.plan_year)
    words = service.comment(session, text, "comment")
    if uphold:
        _carry_out(policy, actor, row, rating, decision.reason)
        row.status = "upheld"
    else:
        row.status = "declined"
    row.ruled_by = actor.person_ref
    row.ruling_comment = words
    row.ruled_at = _now(session)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve" if uphold else "change",
        subject_type="rating_adjustment",
        subject_id=str(row.id),
        reason=words,
        detail={"person": rating.person_ref, "plan_year": rating.plan_year, "status": row.status},
    )
    name = person_name(rating.person_ref).display_name
    people = [row.proposed_by] + ([row.cxo_person_ref] if row.cxo_person_ref else [])
    _tell(
        policy,
        [p for p in people if p != actor.person_ref],
        "rating_adjustment_decided",
        f"The Group CEO {'upheld' if uphold else 'declined'} {row.code} for {name}",
        words,
        row,
        rating.plan_year,
    )
    return row


def withdraw(
    policy: AccessMapPolicy, actor: Actor, *, adjustment_id: uuid.UUID
) -> RatingAdjustment:
    """The CPO who proposed a change takes it back while it waits."""
    from app.ratings import service

    session = policy.session
    row, rating = _found(session, adjustment_id)
    if row.proposed_by != actor.person_ref:
        raise service._refuse(
            policy, actor, rating.person_ref, rating.plan_year, "The CPO who proposed it withdraws."
        )
    if row.status not in WAITING:
        raise ProblemError(409, "adjustment_answered", "This proposed change has been answered.")
    row.status = "withdrawn"
    row.withdrawn_at = _now(session)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_adjustment",
        subject_id=str(row.id),
        reason=None,
        detail={"person": rating.person_ref, "plan_year": rating.plan_year, "status": "withdrawn"},
    )
    return row
