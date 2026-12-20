"""Promotions in the salary review (plan R3-4B; plain BRD section 10:
"Promotions in the same cycle are proposed as a separate line, with the merit
increase applied after it on the new grade"; Developer BRD 6.8 *; owner's
answer A-257 of 6 Nov 2026).

Rewards records each promotion before the final build: the new grade, the
promotion increase and a reason, or withdraws one with a reason. The newest
row per person is in force. A build reads the promotions in force when it is
made and keeps their ids, so the cell, the compa-ratio and the minimum of a
promoted person use the new grade, and the desk opened from that build uses
the same promotions; one recorded after it counts from the next final build.
Nothing is recorded once the year's pay review is signed off. Made-up data
until X-17 and I-17.
"""

from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_SALARY_PROMOTION, AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.reward import plan_years
from app.salary_review import population
from app.salary_review.models import REASON_MAX, SalaryReviewPromotion

PERCENT_MAX = Decimal(100)


def _resource(person_ref: str | None = None) -> Resource:
    return Resource(
        DataClass.PAY, subject_person_ref=person_ref, unit_ref=None, kind=KIND_SALARY_PROMOTION
    )


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource()).allowed


def may_record(policy: AccessMapPolicy, actor: Actor, person_ref: str | None = None) -> bool:
    return policy.check(actor, Action.CREATE, _resource(person_ref)).allowed


def rows(session: Session, year: int) -> list[SalaryReviewPromotion]:
    """Every row of the year, newest first."""
    return list(
        session.scalars(
            select(SalaryReviewPromotion)
            .where(SalaryReviewPromotion.plan_year == year)
            .order_by(SalaryReviewPromotion.recorded_at.desc(), SalaryReviewPromotion.id)
        )
    )


def in_force(session: Session, year: int) -> dict[str, SalaryReviewPromotion]:
    """Each person's promotion in force: their newest row, unless it withdraws."""
    found: dict[str, SalaryReviewPromotion] = {}
    seen: set[str] = set()
    for row in rows(session, year):
        if row.person_ref in seen:
            continue
        seen.add(row.person_ref)
        if row.action == "record":
            found[row.person_ref] = row
    return found


def of_build(session: Session, ids: list[str]) -> dict[str, SalaryReviewPromotion]:
    """The promotions a build used, by person."""
    if not ids:
        return {}
    found = session.scalars(select(SalaryReviewPromotion).where(SalaryReviewPromotion.id.in_(ids)))
    return {row.person_ref: row for row in found}


def _refuse_unless(policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str) -> None:
    from app.salary_review import desk

    if plan_years.find(policy.session, year) is None:
        raise ProblemError(404, "not_found")
    if not may_record(policy, actor, person_ref):
        if may_record(policy, actor):
            raise ProblemError(403, "forbidden", "Another Rewards person records your promotion.")
        if may_read(policy, actor):
            raise ProblemError(403, "forbidden", "Rewards records promotions.")
        raise ProblemError(404, "not_found")
    if desk.signed_off(policy.session, year):
        raise ProblemError(
            409, "review_signed_off", "The pay review is signed off: nothing changes now."
        )


def _reason(reason: str) -> str:
    text = (reason or "").strip()
    if not text or len(text) > REASON_MAX:
        raise ProblemError(
            422,
            "promotion_invalid",
            "Some answers need changing.",
            [FieldError(field="reason", code="reason", message="Give a reason (1,000 at most).")],
        )
    return text


def record(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    new_grade: str,
    increase_percent: Decimal,
    reason: str,
) -> SalaryReviewPromotion:
    session = policy.session
    _refuse_unless(policy, actor, year, person_ref)
    directory = get_people_directory()
    person = directory.get(person_ref)
    record_ = directory.pay_record(person_ref) if person else None
    if person is None or record_ is None:
        raise ProblemError(404, "not_found")
    text = _reason(reason)
    grade = new_grade.strip()
    errors: list[FieldError] = []
    if not grade:
        errors.append(FieldError(field="new_grade", code="required", message="Give the new grade."))
    elif grade == population.where_now(person, record_)[1]:
        errors.append(
            FieldError(
                field="new_grade", code="same_grade", message="That is the grade they hold now."
            )
        )
    if not Decimal(0) < increase_percent <= PERCENT_MAX or increase_percent != round(
        increase_percent, 1
    ):
        errors.append(
            FieldError(
                field="increase_percent",
                code="percent",
                message="Above 0 and at most 100, to one decimal.",
            )
        )
    if errors:
        raise ProblemError(422, "promotion_invalid", "Some answers need changing.", errors)
    row = SalaryReviewPromotion(
        plan_year=year,
        person_ref=person_ref,
        action="record",
        new_grade=grade,
        increase_percent=increase_percent,
        reason=text,
        recorded_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="asr_promotion",
        subject_id=str(row.id),
        reason=text,
        detail={
            "plan_year": year,
            "person_ref": person_ref,
            "new_grade": grade,
            "increase_percent": str(increase_percent),
        },
    )
    return row


def withdraw(
    policy: AccessMapPolicy, actor: Actor, *, year: int, person_ref: str, reason: str
) -> SalaryReviewPromotion:
    session = policy.session
    _refuse_unless(policy, actor, year, person_ref)
    if person_ref not in in_force(session, year):
        raise ProblemError(404, "not_found")
    row = SalaryReviewPromotion(
        plan_year=year,
        person_ref=person_ref,
        action="withdraw",
        reason=_reason(reason),
        recorded_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="asr_promotion",
        subject_id=str(row.id),
        reason=row.reason,
        detail={"plan_year": year, "person_ref": person_ref, "withdrawn": True},
    )
    return row
