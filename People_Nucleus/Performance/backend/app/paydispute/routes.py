"""Pay disputes (docs/api_contract.md, "Pay disputes"; plan R3-5B, second
half; owner's answers A-282, A-283, A-288 to A-291).

Every move is a write with a reason and an Idempotency-Key (T-14). A dispute
holds no figure: the letters show the figures, and the payroll file keeps the
disputed line out while the dispute is open.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path
from pydantic import BaseModel, StringConstraints

from app.paydispute import corrections, service
from app.paydispute.models import REASON_MAX, PayCorrection, PayDispute
from app.platform.access import Action, Actor, Role
from app.platform.access_policy import (
    KIND_PAY_DISPUTE,
    KIND_PAY_DISPUTE_ESCALATION,
    AccessMapPolicy,
)
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name
from app.reward import plan_years

router = APIRouter(prefix="/pay/disputes", tags=["pay"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Element = Literal["bonus", "merit", "promotion"]
Outcome = Literal["stands", "recalculated"]
Reason = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=REASON_MAX)
]


Grade = Annotated[str, StringConstraints(strip_whitespace=True, max_length=32)]


class PayDisputeRaiseIn(BaseModel):
    element: Element
    reason: Reason


class PayDisputeReasonIn(BaseModel):
    reason: Reason


class PayDisputeCheckIn(BaseModel):
    note: Reason


class PayDisputeDecisionIn(BaseModel):
    outcome: Outcome
    reason: Reason


class PayDisputeSettleIn(BaseModel):
    run_no: int
    note: Reason


class PayCorrectionIn(BaseModel):
    reason: Reason
    # A promotion dispute: the corrected promotion line (A-293).
    promotion_grade: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=32)] | None
    ) = None
    promotion_percent: Decimal | None = None


class PayCorrectionDecisionIn(BaseModel):
    decision: Literal["approved", "rejected"]
    reason: Reason
    # Needed when the corrected figure is lower (A-294).
    overpaid: Literal["recover", "waive"] | None = None


class PayCorrectionOut(BaseModel):
    id: str
    element: Literal["merit", "promotion"]
    status: Literal["waiting", "approved", "rejected"]
    promotion_grade: str | None
    promotion_percent: Decimal | None
    # The figures, for the person, Rewards and the CPO only; None for others.
    currency: str | None
    merit_was_minor: int | None
    merit_minor: int | None
    promotion_was_minor: int | None
    promotion_minor: int | None
    lowered: bool
    reason: str
    made_by: PersonName
    made_at: datetime
    decided_by: PersonName | None
    decided_at: datetime | None
    decision_reason: str | None
    overpaid: Literal["recover", "waive"] | None


class PayDisputeOut(BaseModel):
    id: str
    plan_year: int
    person: PersonName
    element: Element
    status: Literal["raised", "checked", "decided", "escalated", "closed"]
    # Whether it keeps the element's line out of the payroll file (A-283).
    is_open: bool
    # The outcome that stands (the CPO's, or the HRBP's once the days to
    # escalate have passed); None while it may still change.
    final: Outcome | None
    reason: str
    raised_at: datetime
    checked_by: PersonName | None
    check_note: str | None
    checked_at: datetime | None
    decided_by: PersonName | None
    outcome: Outcome | None
    decision_reason: str | None
    decided_at: datetime | None
    escalate_by: date | None
    escalation_reason: str | None
    escalated_at: datetime | None
    final_by: PersonName | None
    final_outcome: Outcome | None
    final_reason: str | None
    final_at: datetime | None
    settled_by: PersonName | None
    settled_at: datetime | None
    settlement_note: str | None
    # The bonus restatement that settled it, by its number (A-288).
    settled_run_no: int | None
    corrections: list[PayCorrectionOut]
    # check, decide, decide_escalation, escalate, settle_bonus, correct, decide_correction
    allowed_actions: list[str]


class PayDisputeMineOut(BaseModel):
    plan_year: int
    dispute_days: int
    # The last day to dispute, while it has not passed; None otherwise.
    dispute_by: date | None
    # Elements of the caller's released letters not yet disputed.
    can_dispute: list[Element]
    disputes: list[PayDisputeOut]


class PayDisputeList(BaseModel):
    plan_year: int
    disputes: list[PayDisputeOut]


def _name_or_none(ref: str | None) -> PersonName | None:
    return person_name(ref) if ref else None


def correction_out(
    policy: AccessMapPolicy, actor: Actor, found: PayCorrection, currency: str | None
) -> PayCorrectionOut:
    figures = found.person_ref == actor.person_ref or bool(actor.roles & {Role.REWARDS, Role.CPO})
    return PayCorrectionOut(
        id=str(found.id),
        element=found.element,  # type: ignore[arg-type]
        status=found.status,  # type: ignore[arg-type]
        promotion_grade=found.promotion_grade,
        promotion_percent=found.promotion_percent,
        currency=currency if figures else None,
        merit_was_minor=found.merit_was_minor if figures else None,
        merit_minor=found.merit_minor if figures else None,
        promotion_was_minor=found.promotion_was_minor if figures else None,
        promotion_minor=found.promotion_minor if figures else None,
        lowered=found.lowered,
        reason=found.reason,
        made_by=person_name(found.made_by),
        made_at=found.made_at,
        decided_by=_name_or_none(found.decided_by),
        decided_at=found.decided_at,
        decision_reason=found.decision_reason,
        overpaid=found.overpaid,  # type: ignore[arg-type]
    )


def _currency(policy: AccessMapPolicy, found: PayDispute) -> str | None:
    from app.reward.models import Calculation

    rows = corrections.of_dispute(policy.session, found)
    calc = policy.session.get(Calculation, rows[0].calculation_id) if rows else None
    return calc.inputs.get("currency") if calc else None


def dispute_out(policy: AccessMapPolicy, actor: Actor, found: PayDispute) -> PayDisputeOut:
    session = policy.session
    ref = found.person_ref
    escalate_by = service.escalate_by(session, found)
    actions: list[str] = []
    if found.status == "raised" and service.may(policy, actor, Action.EDIT, KIND_PAY_DISPUTE, ref):
        actions.append("check")
    if found.status == "checked" and service.may(
        policy, actor, Action.APPROVE, KIND_PAY_DISPUTE, ref
    ):
        actions.append("decide")
    if found.status == "escalated" and service.may(
        policy, actor, Action.APPROVE, KIND_PAY_DISPUTE_ESCALATION, ref
    ):
        actions.append("decide_escalation")
    if (
        found.status == "decided"
        and ref == actor.person_ref
        and escalate_by is not None
        and service.today() <= escalate_by
    ):
        actions.append("escalate")
    rows = corrections.of_dispute(session, found)
    to_correct = (
        service.final_outcome(session, found) == "recalculated" and found.settled_at is None
    )
    if to_correct and service.may(policy, actor, Action.EDIT, KIND_PAY_DISPUTE, ref):
        if found.element == "bonus":
            actions.append("settle_bonus")
        elif not any(c.status == "waiting" for c in rows):
            actions.append("correct")
    if any(c.status == "waiting" for c in rows) and service.may(
        policy, actor, Action.APPROVE, KIND_PAY_DISPUTE_ESCALATION, ref
    ):
        actions.append("decide_correction")
    run_no = None
    if found.settled_run_id is not None:
        from app.bonus.models import StiRun

        run = session.get(StiRun, found.settled_run_id)
        run_no = run.run_no if run else None
    currency = _currency(policy, found) if rows else None
    return PayDisputeOut(
        id=str(found.id),
        plan_year=found.plan_year,
        person=person_name(ref),
        element=found.element,  # type: ignore[arg-type]
        status=found.status,  # type: ignore[arg-type]
        is_open=service.dispute_is_open(session, found),
        final=service.final_outcome(session, found),  # type: ignore[arg-type]
        reason=found.reason,
        raised_at=found.raised_at,
        checked_by=_name_or_none(found.checked_by),
        check_note=found.check_note,
        checked_at=found.checked_at,
        decided_by=_name_or_none(found.decided_by),
        outcome=found.outcome,  # type: ignore[arg-type]
        decision_reason=found.decision_reason,
        decided_at=found.decided_at,
        escalate_by=escalate_by,
        escalation_reason=found.escalation_reason,
        escalated_at=found.escalated_at,
        final_by=_name_or_none(found.final_by),
        final_outcome=found.final_outcome,  # type: ignore[arg-type]
        final_reason=found.final_reason,
        final_at=found.final_at,
        settled_by=_name_or_none(found.settled_by),
        settled_at=found.settled_at,
        settlement_note=found.settlement_note,
        settled_run_no=run_no,
        corrections=[correction_out(policy, actor, c, currency) for c in rows],
        allowed_actions=actions,
    )


def _year(policy: AccessMapPolicy, year: int) -> None:
    if plan_years.find(policy.session, year) is None:
        raise ProblemError(404, "not_found")


def mine_out(policy: AccessMapPolicy, actor: Actor, year: int) -> PayDisputeMineOut:
    session = policy.session
    me = actor.person_ref
    rows = service.of_person(session, year, me)
    taken = {d.element for d in rows}
    deadline = service.may_raise_until(session, year, me)
    can = (
        [d.element for d in service.disputable(session, year, me) if d.element not in taken]
        if deadline is not None
        else []
    )
    return PayDisputeMineOut(
        plan_year=year,
        dispute_days=service.days(session),
        dispute_by=deadline,
        can_dispute=can,  # type: ignore[arg-type]
        disputes=[dispute_out(policy, actor, d) for d in rows],
    )


@router.get("/{plan_year}/mine", operation_id="getMyPayDisputes")
def mine(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayDisputeMineOut:
    """The caller's own disputes, and which released letters they may still dispute."""
    _year(policy, plan_year)
    return mine_out(policy, actor, plan_year)


@router.post("/{plan_year}/mine", operation_id="raisePayDispute", status_code=201)
def raise_dispute(
    plan_year: Year,
    body: PayDisputeRaiseIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeMineOut:
    """Dispute one element of one's released letters, within the working days
    set (A-290): 409 `no_letter`, `disputed_already` or `dispute_too_late`."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    _year(policy, plan_year)
    service.raise_dispute(policy, actor, year=plan_year, element=body.element, reason=body.reason)
    return idem.done(201, mine_out(policy, actor, plan_year))  # type: ignore[return-value]


@router.post("/{plan_year}/mine/{element}/escalate", operation_id="escalatePayDispute")
def escalate(
    plan_year: Year,
    element: Element,
    body: PayDisputeReasonIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeMineOut:
    """Take the HRBP's decision to the CPO, within the same working days (A-282)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.escalate(policy, actor, year=plan_year, element=element, reason=body.reason)
    return idem.done(200, mine_out(policy, actor, plan_year))  # type: ignore[return-value]


@router.get("/{plan_year}", operation_id="listPayDisputes")
def list_disputes(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayDisputeList:
    """Disputes the caller may read (Rewards, the HRBP, the CPO), newest first."""
    _year(policy, plan_year)
    return PayDisputeList(
        plan_year=plan_year,
        disputes=[dispute_out(policy, actor, d) for d in service.visible(policy, actor, plan_year)],
    )


@router.post("/{plan_year}/people/{person_ref}/{element}/check", operation_id="checkPayDispute")
def check(
    plan_year: Year,
    person_ref: str,
    element: Element,
    body: PayDisputeCheckIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeOut:
    """Rewards records what it found checking the inputs (A-282, A-291)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = service.check(
        policy, actor, year=plan_year, person_ref=person_ref, element=element, note=body.note
    )
    return idem.done(200, dispute_out(policy, actor, found))  # type: ignore[return-value]


@router.post("/{plan_year}/people/{person_ref}/{element}/decide", operation_id="decidePayDispute")
def decide(
    plan_year: Year,
    person_ref: str,
    element: Element,
    body: PayDisputeDecisionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeOut:
    """The HRBP covering the person decides, after Rewards' check: 409 `not_checked`."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = service.decide(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        element=element,
        outcome=body.outcome,
        reason=body.reason,
    )
    return idem.done(200, dispute_out(policy, actor, found))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/{element}/decide-escalation",
    operation_id="decidePayEscalation",
)
def decide_escalation(
    plan_year: Year,
    person_ref: str,
    element: Element,
    body: PayDisputeDecisionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeOut:
    """The CPO's final decision on an escalated dispute."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = service.decide_escalation(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        element=element,
        outcome=body.outcome,
        reason=body.reason,
    )
    return idem.done(200, dispute_out(policy, actor, found))  # type: ignore[return-value]


# ---- what settles a recalculated figure (A-288) ---------------------------------------------


@router.post(
    "/{plan_year}/people/{person_ref}/bonus/settle", operation_id="settlePayDisputeByRestatement"
)
def settle_bonus(
    plan_year: Year,
    person_ref: str,
    body: PayDisputeSettleIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeOut:
    """Rewards names the approved bonus restatement that corrected the figure:
    422 `no_restatement` when none approved after the decision has that number."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = corrections.settle_bonus(
        policy, actor, year=plan_year, person_ref=person_ref, run_no=body.run_no, note=body.note
    )
    return idem.done(200, dispute_out(policy, actor, found))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/{element}/correction",
    operation_id="correctPayDispute",
    status_code=201,
)
def correct(
    plan_year: Year,
    person_ref: str,
    element: Literal["merit", "promotion"],
    body: PayCorrectionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeOut:
    """Rewards asks the engine to recalculate the person's increase from the
    records (A-293); a promotion dispute gives the corrected promotion line.
    The correction waits for the CPO."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    corrections.propose(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        element=element,
        reason=body.reason,
        promotion_grade=body.promotion_grade,
        promotion_percent=body.promotion_percent,
    )
    found = service.of(policy.session, plan_year, person_ref, element)
    return idem.done(201, dispute_out(policy, actor, found))  # type: ignore[arg-type, return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/{element}/correction/decide",
    operation_id="decidePayCorrection",
)
def decide_correction(
    plan_year: Year,
    person_ref: str,
    element: Literal["merit", "promotion"],
    body: PayCorrectionDecisionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDisputeOut:
    """The CPO approves or rejects the waiting correction; a lower figure
    needs `overpaid` (A-294)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    corrections.decide(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        element=element,
        decision=body.decision,
        reason=body.reason,
        overpaid=body.overpaid,
    )
    found = service.of(policy.session, plan_year, person_ref, element)
    return idem.done(200, dispute_out(policy, actor, found))  # type: ignore[arg-type, return-value]
