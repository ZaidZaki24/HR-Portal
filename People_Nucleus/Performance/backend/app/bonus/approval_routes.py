"""The People Committee's approval of the bonus, the CPO's decisions about
overpaid amounts, and the bonus letter (docs/api_contract.md, "Bonus:
approval, restatement and letters"; plan R3-3C; owner's answers A-247 to
A-249).

Money travels as integers in minor units of its currency. Every write
needs an Idempotency-Key (T-14); `can_*` says what the caller may do next.
A restatement is run through `POST /pay/bonus/{plan_year}/runs` with mode
"restatement".
"""

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path
from pydantic import BaseModel, StringConstraints

from app.bonus import approval, eligibility, letters, reading
from app.bonus.models import StiApproval, StiRecovery, StiRun
from app.bonus.routes import (
    BonusResultOut,
    BonusRunOut,
    Code,
    Reason,
    Year,
    result_out,
    run_out,
)
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name
from app.reward import gate, plan_years

router = APIRouter(prefix="/pay/bonus", tags=["bonus"])

RunNo = Annotated[int, Path(ge=1)]
Response = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]


# ---- shapes ---------------------------------------------------------------------------


class BonusTotalsOut(BaseModel):
    currency: Literal["PKR", "USD"]
    people: int  # calculated
    payout_minor: int
    difference_minor: int | None  # a restatement's net difference
    up: int
    down: int


class BonusDecisionOut(BaseModel):
    run_no: int
    mode: Literal["final", "restatement"]
    decision: Literal["approved", "rejected"]
    reason: str
    decided_by: PersonName
    decided_at: datetime


class BonusRecoveryOut(BaseModel):
    decision: Literal["recover", "waive"]
    reason: str
    decided_by: PersonName
    decided_at: datetime


class BonusOverpaidOut(BaseModel):
    run_no: int
    person: PersonName
    currency: Literal["PKR", "USD"]
    overpaid_minor: int
    recovery: BonusRecoveryOut | None
    can_decide: bool


class BonusLetterCountsOut(BaseModel):
    released: bool  # the year's pay release date has passed
    letters: int
    shown: int
    kept_back: int  # a hold or an open dispute (Rewards, the CPO, the Group CEO)
    acknowledged: int


class BonusApprovalOut(BaseModel):
    plan_year: int
    in_force: BonusRunOut | None
    in_force_totals: list[BonusTotalsOut]
    awaiting: BonusRunOut | None
    awaiting_totals: list[BonusTotalsOut]
    decisions: list[BonusDecisionOut]  # newest first
    can_decide: bool
    can_restate: bool
    # Rewards, the CPO and the Group CEO only.
    letters: BonusLetterCountsOut | None
    overpaid: list[BonusOverpaidOut] | None


class BonusDecisionIn(BaseModel):
    decision: Literal["approved", "rejected"]
    reason: Reason  # or the meeting's minute reference


class BonusRecoveryIn(BaseModel):
    decision: Literal["recover", "waive"]
    reason: Reason


class BonusLetterOut(BaseModel):
    plan_year: int
    person: PersonName
    kind: Literal["letter", "restatement"]
    run_no: int
    approved_at: datetime
    rating: Code | None
    salaries: Decimal | None  # monthly salaries, to two places
    payout_minor: int | None
    currency: Literal["PKR", "USD"] | None
    previous_minor: int | None  # a restatement: the bonus before
    difference_minor: int | None
    # The "how this was calculated" panel: the calculation's own steps (UX-10 *).
    result: BonusResultOut
    acknowledged_at: datetime | None
    response: str | None
    can_acknowledge: bool


class BonusAcknowledgementIn(BaseModel):
    response: Response | None = None


class BonusAcknowledgementOut(BaseModel):
    acknowledged_at: datetime
    response: str | None


# ---- building them --------------------------------------------------------------------


def _totals(policy: AccessMapPolicy, run: StiRun | None) -> list[BonusTotalsOut]:
    if run is None:
        return []
    return [
        BonusTotalsOut(
            currency=t.currency,  # type: ignore[arg-type]
            people=t.people,
            payout_minor=t.payout_minor,
            difference_minor=t.difference_minor,
            up=t.up,
            down=t.down,
        )
        for t in approval.totals(policy.session, run)
    ]


def _decision_out(policy: AccessMapPolicy, row: StiApproval) -> BonusDecisionOut:
    run = policy.session.get(StiRun, row.run_id)
    return BonusDecisionOut(
        run_no=run.run_no if run else 0,
        mode=run.mode if run else "final",  # type: ignore[arg-type]
        decision=row.decision,  # type: ignore[arg-type]
        reason=row.reason,
        decided_by=person_name(row.decided_by),
        decided_at=row.decided_at,
    )


def _recovery_out(row: StiRecovery | None) -> BonusRecoveryOut | None:
    if row is None:
        return None
    return BonusRecoveryOut(
        decision=row.decision,  # type: ignore[arg-type]
        reason=row.reason,
        decided_by=person_name(row.decided_by),
        decided_at=row.decided_at,
    )


def _overpaid(policy: AccessMapPolicy, actor: Actor, year: int) -> list[BonusOverpaidOut]:
    session = policy.session
    decided = approval.decisions(session, year)
    may = approval.may_decide_recovery(policy, actor)
    found: list[BonusOverpaidOut] = []
    for run in reading.runs(session, year):
        approved = decided.get(run.id)
        if run.mode != "restatement" or approved is None or approved.decision != "approved":
            continue
        for item in approval.overpaid(session, run):
            found.append(
                BonusOverpaidOut(
                    run_no=run.run_no,
                    person=person_name(item.result.person_ref),
                    currency=item.result.currency,  # type: ignore[arg-type]
                    overpaid_minor=-(item.result.difference_minor or 0),
                    recovery=_recovery_out(item.decision),
                    can_decide=may and item.result.person_ref != actor.person_ref,
                )
            )
    return found


def _year_or_404(policy: AccessMapPolicy, year: int) -> None:
    if plan_years.find(policy.session, year) is None:
        raise ProblemError(404, "not_found")


# ---- the People Committee's approval (A-247) ------------------------------------------


@router.get("/{plan_year}/approval", operation_id="getBonusApproval")
def get_approval(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> BonusApprovalOut:
    """Where the year's bonus stands with the People Committee: the run in
    force, the run that waits, every decision, and for Rewards, the CPO and
    the Group CEO the letters and the overpaid amounts after a restatement.
    Totals only, never a name, except the overpaid list (A-186)."""
    session = policy.session
    _year_or_404(policy, plan_year)
    if not approval.may_read(policy, actor):
        raise ProblemError(404, "not_found")
    sees_runs = eligibility.may_read_runs(policy, actor)
    in_force = approval.in_force(session, plan_year)
    waiting = approval.awaiting(session, plan_year)
    decided = sorted(
        approval.decisions(session, plan_year).values(), key=lambda a: a.decided_at, reverse=True
    )
    counts = letters.counts(session, plan_year) if sees_runs and in_force else None
    return BonusApprovalOut(
        plan_year=plan_year,
        in_force=run_out(policy, in_force) if in_force else None,
        in_force_totals=_totals(policy, in_force),
        awaiting=run_out(policy, waiting) if waiting else None,
        awaiting_totals=_totals(policy, waiting),
        decisions=[_decision_out(policy, a) for a in decided],
        can_decide=waiting is not None and approval.may_decide(policy, actor),
        can_restate=in_force is not None
        and eligibility.may_run(policy, actor)
        and gate.check(session, plan_year).ready,
        letters=BonusLetterCountsOut(
            released=counts.released,
            letters=counts.letters,
            shown=counts.shown,
            kept_back=counts.kept_back,
            acknowledged=counts.acknowledged,
        )
        if counts
        else None,
        overpaid=_overpaid(policy, actor, plan_year)
        if approval.may_read_recoveries(policy, actor)
        else None,
    )


@router.post("/{plan_year}/runs/{run_no}/decision", operation_id="decideBonusRun", status_code=201)
def decide_run(
    plan_year: Year,
    run_no: RunNo,
    body: BonusDecisionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusDecisionOut:
    """A People Committee member approves or rejects the run that waits, with
    a reason or the meeting's minute reference (A-247)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    _year_or_404(policy, plan_year)
    row = approval.decide(
        policy,
        actor,
        year=plan_year,
        run_no=run_no,
        decision=body.decision,
        reason=body.reason,
    )
    return idem.done(201, _decision_out(policy, row))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/runs/{run_no}/people/{person_ref}/recovery",
    operation_id="decideBonusRecovery",
    status_code=201,
)
def decide_recovery(
    plan_year: Year,
    run_no: RunNo,
    person_ref: str,
    body: BonusRecoveryIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusRecoveryOut:
    """The CPO decides whether an amount an approved restatement shows as
    overpaid is to be recovered, with a reason (D-I; A-249). It moves no money."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    _year_or_404(policy, plan_year)
    if person_ref == actor.person_ref:
        raise ProblemError(403, "forbidden", "Not about your own bonus.")
    row = approval.decide_recovery(
        policy,
        actor,
        year=plan_year,
        run_no=run_no,
        person_ref=person_ref,
        decision=body.decision,
        reason=body.reason,
    )
    return idem.done(201, _recovery_out(row))  # type: ignore[return-value]


# ---- the letter (A-248) ----------------------------------------------------------------


@router.get("/{plan_year}/letter", operation_id="getBonusLetter")
def get_letter(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> BonusLetterOut:
    """The caller's own bonus letter: 404 until the year's pay release date,
    while a hold or an open dispute keeps it back, and for anyone without one."""
    session = policy.session
    _year_or_404(policy, plan_year)
    letter = letters.shown_to_them(session, plan_year, actor.person_ref)
    if letter is None:
        raise ProblemError(404, "not_found")
    result = result_out(policy, letter.run, letter.result)
    acknowledged = letter.acknowledgement
    return BonusLetterOut(
        plan_year=plan_year,
        person=person_name(actor.person_ref),
        kind="restatement" if letter.restated else "letter",
        run_no=letter.run.run_no,
        approved_at=letter.approval.decided_at,
        rating=result.rating,
        salaries=result.salaries,
        payout_minor=letter.result.payout_minor,
        currency=letter.result.currency,  # type: ignore[arg-type]
        previous_minor=letter.result.previous_minor if letter.restated else None,
        difference_minor=letter.result.difference_minor if letter.restated else None,
        result=result,
        acknowledged_at=acknowledged.acknowledged_at if acknowledged else None,
        response=acknowledged.response if acknowledged else None,
        can_acknowledge=acknowledged is None,
    )


@router.post(
    "/{plan_year}/letter/acknowledgement",
    operation_id="acknowledgeBonusLetter",
    status_code=201,
)
def acknowledge_letter(
    plan_year: Year,
    body: BonusAcknowledgementIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusAcknowledgementOut:
    """The person acknowledges their letter once, with an optional response."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    _year_or_404(policy, plan_year)
    row = letters.acknowledge(policy, actor, year=plan_year, response=body.response)
    return idem.done(  # type: ignore[return-value]
        201, BonusAcknowledgementOut(acknowledged_at=row.acknowledged_at, response=row.response)
    )
