"""The bonus pool through the API (docs/api_contract.md, "Bonus pool"; plan
R3-3B; owner's answers A-228 to A-231).

Money travels as integers in minor units of its currency (paisa, cents); a
score is the engine's, to two decimals for showing. The pool is read by the
people section 12 gives pool totals to; the projection and the accrual by who
reads the Forecast Agent's note and the CFO (C-03, C-04). Every write needs an
Idempotency-Key (T-14). The live cost of ratings is a read with a body, so it
takes none: it keeps nothing.
"""

import calendar
import uuid
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query
from pydantic import BaseModel, Field, StringConstraints

from app.bonus import accrual, pool
from app.bonus.models import StiAccrual, StiPoolDecision, StiRun, StiSnapshot
from app.bonus.routes import BonusRunOut, run_out
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.units import PersonName, person_name, plain
from app.reward import plan_years

router = APIRouter(prefix="/pay/bonus", tags=["bonus pool"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Currency = Literal["PKR", "USD"]
Code = Literal["EE", "ME", "NI", "U"]
TWO = Decimal("0.01")

DRIVER_WORDS = {
    "time": "Time passing: more of the year's projected pool has been earned",
    "headcount": "People joining or leaving the eligible population",
    "salary": "The salaries and targets of the people in it",
    "score": "The JazzWorld score the pool is projected at",
}


def _two(value: Decimal | str | None) -> Decimal | None:
    if value is None:
        return None
    return plain(Decimal(value).quantize(TWO, rounding=ROUND_HALF_UP))


def _month(month: int | None, year: int) -> str | None:
    return None if month is None else f"{calendar.month_name[month]} {year}"


# ---- shapes ---------------------------------------------------------------------------


class PoolDecisionOut(BaseModel):
    run_no: int
    currency: Currency
    remaining_minor: int  # what it was about, when decided
    decision: str
    reason: str
    decided_by: PersonName
    decided_at: datetime


class PoolCurrencyOut(BaseModel):
    currency: Currency
    people: int  # eligible people with a target
    without_target: int  # eligible, but their tier lists no target
    calculated: int  # payouts that make up `utilised_minor`
    pool_at_target_minor: int
    jw_score_percent: Decimal | None
    funded_minor: int | None
    utilised_minor: int
    remaining_minor: int | None  # funded minus utilised; negative: overspent
    calculation_id: uuid.UUID
    decision: PoolDecisionOut | None  # the standing decision about what remains


class PoolOut(BaseModel):
    plan_year: int
    years: list[int]
    run: BonusRunOut | None
    pools: list[PoolCurrencyOut]
    decisions: list[PoolDecisionOut]  # every decision of the year, newest first
    can_decide: bool
    can_see_projection: bool
    can_accrue: bool


class PoolDecisionIn(BaseModel):
    currency: Currency
    decision: Text
    reason: Text


class ProjectedPoolOut(BaseModel):
    currency: Currency
    people: int
    without_target: int
    pool_at_target_minor: int
    likely_minor: int | None
    low_minor: int | None
    high_minor: int | None


class ProjectionOut(BaseModel):
    plan_year: int
    snapshot_no: int | None
    scorecard_name: str | None
    basis: Literal["forecast", "locked"] | None
    as_of_month: int | None
    as_of_label: str | None
    likely: Decimal | None
    low: Decimal | None
    high: Decimal | None
    pools: list[ProjectedPoolOut]
    message: str | None


class AccrualMovementOut(BaseModel):
    driver: Literal["time", "headcount", "salary", "score"]
    words: str
    minor: int


class AccrualAmountOut(BaseModel):
    currency: Currency
    people: int
    without_target: int
    pool_at_target_minor: int
    projected_minor: int
    accrued_ytd_minor: int
    booked_before_minor: int
    charge_minor: int
    movement: list[AccrualMovementOut] | None
    calculation_id: str


class AccrualOut(BaseModel):
    quarter: int
    version_no: int
    source: Literal["forecast", "estimate"]
    score_percent: Decimal
    forecast_month_label: str | None
    reason: str | None
    elapsed_days: int
    snapshot_no: int
    amounts: list[AccrualAmountOut]
    made_by: PersonName
    made_at: datetime


class AccrualsOut(BaseModel):
    plan_year: int
    accruals: list[AccrualOut]  # the standing accrual of each quarter
    can_accrue: bool
    forecast_likely: Decimal | None  # what choosing "forecast" would book on now
    forecast_label: str | None


class AccrualIn(BaseModel):
    quarter: Annotated[int, Field(ge=1, le=4)]
    source: Literal["forecast", "estimate"]
    estimate_percent: Decimal | None = Field(default=None, ge=0, le=150, decimal_places=4)
    reason: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = None


class CostIn(BaseModel):
    # The rating each named person would have; everyone else keeps theirs.
    ratings: dict[str, Code] = Field(default_factory=dict, max_length=5000)
    unit_ref: str | None = None
    # An HOD's ref: their department's people only (A-315).
    department: str | None = Field(default=None, max_length=64)


class CostRowOut(BaseModel):
    currency: Currency
    as_it_stands_minor: int
    with_changes_minor: int
    difference_minor: int
    people: int
    changed: int
    unavailable: int


class CostOut(BaseModel):
    plan_year: int
    rows: list[CostRowOut]
    outside_the_bonus: int  # named people who are not eligible, or not in the unit
    note: str


# ---- building them --------------------------------------------------------------------


def _decision_out(policy: AccessMapPolicy, row: StiPoolDecision) -> PoolDecisionOut:
    run = policy.session.get(StiRun, row.run_id)
    return PoolDecisionOut(
        run_no=run.run_no if run else 0,
        currency=row.currency,  # type: ignore[arg-type]
        remaining_minor=row.remaining_minor,
        decision=row.decision,
        reason=row.reason,
        decided_by=person_name(row.decided_by),
        decided_at=row.decided_at,
    )


def _pool_out(policy: AccessMapPolicy, actor: Actor, found: pool.PoolView) -> PoolOut:
    return PoolOut(
        plan_year=found.year,
        years=[py.year for py in plan_years.all_years(policy.session)],
        run=run_out(policy, found.run) if found.run else None,
        pools=[
            PoolCurrencyOut(
                currency=c.pool.currency,  # type: ignore[arg-type]
                people=c.pool.people,
                without_target=c.pool.without_target,
                calculated=c.pool.calculated,
                pool_at_target_minor=c.pool.pool_at_target_minor,
                jw_score_percent=_two(c.pool.jw_score_percent),
                funded_minor=c.pool.funded_minor,
                utilised_minor=c.pool.utilised_minor,
                remaining_minor=c.remaining_minor,
                calculation_id=c.pool.calculation_id,
                decision=_decision_out(policy, c.decision) if c.decision else None,
            )
            for c in found.pools
        ],
        decisions=[_decision_out(policy, d) for d in found.decisions],
        can_decide=pool.may_decide(policy, actor),
        can_see_projection=accrual.may_read(policy, actor),
        can_accrue=accrual.may_accrue(policy, actor),
    )


def _accrual_out(policy: AccessMapPolicy, row: StiAccrual) -> AccrualOut:
    snapshot = policy.session.get(StiSnapshot, row.snapshot_id)
    month = row.score_detail.get("as_of_month") if row.source == "forecast" else None
    return AccrualOut(
        quarter=row.quarter,
        version_no=row.version_no,
        source=row.source,  # type: ignore[arg-type]
        score_percent=_two(row.score_percent),  # type: ignore[arg-type]
        forecast_month_label=_month(month, row.plan_year),
        reason=row.reason,
        elapsed_days=row.elapsed_days,
        snapshot_no=snapshot.snapshot_no if snapshot else 0,
        amounts=[
            AccrualAmountOut(
                currency=currency,  # type: ignore[arg-type]
                people=a["people"],
                without_target=a["without_target"],
                pool_at_target_minor=a["pool_at_target_minor"],
                projected_minor=a["projected_minor"],
                accrued_ytd_minor=a["accrued_ytd_minor"],
                booked_before_minor=a["booked_before_minor"],
                charge_minor=a["charge_minor"],
                movement=None
                if a["movement"] is None
                else [
                    AccrualMovementOut(
                        driver=m["driver"], words=DRIVER_WORDS[m["driver"]], minor=m["minor"]
                    )
                    for m in a["movement"]
                ],
                calculation_id=a["calculation_id"],
            )
            for currency, a in sorted(row.amounts.items())
        ],
        made_by=person_name(row.made_by),
        made_at=row.made_at,
    )


def _message(found: accrual.Projection) -> str | None:
    if found.snapshot is None:
        return "Rewards has not taken the eligibility snapshot, so there is no population yet."
    if found.card is None:
        return "The JazzWorld scorecard is not published."
    if found.basis is None:
        return (
            "The Forecast Agent has no likely score for the JazzWorld scorecard yet; it starts "
            "once the first months are closed."
        )
    return None


# ---- reading --------------------------------------------------------------------------


@router.get("/{plan_year}/pool", operation_id="getBonusPool")
def get_pool(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    run: Annotated[int | None, Query(ge=1)] = None,
) -> PoolOut:
    """The pool a run draws from, per currency: pool at target, funded pool,
    used and remaining, and what the CPO decided about the remainder."""
    return _pool_out(policy, actor, pool.view(policy, actor, plan_year, run))


@router.get("/{plan_year}/pool/projection", operation_id="getBonusPoolProjection")
def get_projection(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> ProjectionOut:
    """The pool as the Forecast Agent's likely score would fund it (C-03, C-04)."""
    found = accrual.projection(policy, actor, plan_year)
    return ProjectionOut(
        plan_year=plan_year,
        snapshot_no=found.snapshot.snapshot_no if found.snapshot else None,
        scorecard_name=found.card.name if found.card else None,
        basis=found.basis,  # type: ignore[arg-type]
        as_of_month=found.as_of_month,
        as_of_label=_month(found.as_of_month, plan_year),
        likely=_two(found.likely),
        low=_two(found.low),
        high=_two(found.high),
        pools=[
            ProjectedPoolOut(
                currency=p.currency,  # type: ignore[arg-type]
                people=p.people,
                without_target=p.without_target,
                pool_at_target_minor=p.pool_at_target_minor,
                likely_minor=p.likely_minor,
                low_minor=p.low_minor,
                high_minor=p.high_minor,
            )
            for p in found.pools
        ],
        message=_message(found),
    )


@router.get("/{plan_year}/pool/accruals", operation_id="getBonusAccruals")
def get_accruals(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> AccrualsOut:
    """The standing quarterly accrual of each quarter, with the movement."""
    rows = accrual.accruals(policy, actor, plan_year)
    card = accrual.jw_card(policy.session, plan_year)
    forecast = accrual.latest_forecast(policy.session, card) if card else None
    return AccrualsOut(
        plan_year=plan_year,
        accruals=[_accrual_out(policy, r) for r in rows],
        can_accrue=accrual.may_accrue(policy, actor),
        forecast_likely=_two(forecast.score_likely) if forecast else None,
        forecast_label=_month(forecast.as_of_month, plan_year) if forecast else None,
    )


# ---- writing --------------------------------------------------------------------------


@router.post("/{plan_year}/pool/decisions", operation_id="decideBonusPool", status_code=201)
def decide(
    plan_year: Year,
    body: PoolDecisionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PoolDecisionOut:
    """The CPO records what is to be done with what remains of the final
    run's pool in a currency (A-231). It moves no money."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = pool.decide(
        policy,
        actor,
        year=plan_year,
        currency=body.currency,
        decision=body.decision,
        reason=body.reason,
    )
    return idem.done(201, _decision_out(policy, row))  # type: ignore[return-value]


@router.post("/{plan_year}/pool/accruals", operation_id="accrueBonus", status_code=201)
def accrue(
    plan_year: Year,
    body: AccrualIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> AccrualOut:
    """Finance's accrual at the end of a quarter, on the Forecast Agent's
    likely score or its own estimate (A-229, A-230)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = accrual.accrue(
        policy,
        actor,
        year=plan_year,
        quarter=body.quarter,
        source=body.source,
        estimate_percent=body.estimate_percent,
        reason=body.reason,
    )
    return idem.done(201, _accrual_out(policy, row))  # type: ignore[return-value]


@router.post("/{plan_year}/pool/cost", operation_id="getBonusCostOfRatings")
def cost_of_ratings(
    plan_year: Year,
    body: CostIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> CostOut:
    """What the bonus would cost with the named ratings, against the ratings
    as they stand (for the calibration room). An estimate; nothing is kept."""
    rows, outside = pool.cost_of_ratings(
        policy,
        actor,
        year=plan_year,
        ratings=dict(body.ratings),
        unit_ref=body.unit_ref,
        department=body.department,
    )
    return CostOut(
        plan_year=plan_year,
        rows=[
            CostRowOut(
                currency=r.currency,  # type: ignore[arg-type]
                as_it_stands_minor=r.as_it_stands_minor,
                with_changes_minor=r.with_changes_minor,
                difference_minor=r.with_changes_minor - r.as_it_stands_minor,
                people=r.people,
                changed=r.changed,
                unavailable=r.unavailable,
            )
            for r in rows
        ],
        outside_the_bonus=outside,
        note="An estimate on what-if scores while ratings move. Nothing is kept.",
    )
