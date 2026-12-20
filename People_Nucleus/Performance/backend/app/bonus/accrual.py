"""The projected pool and the quarterly accrual for FP&A (plan R3-3B; plain BRD
sections 7 and 9; Developer BRD 6.6, SCR-09 and STI-08 *; owner's answers
A-228 to A-230).

This is the one module of the bonus that reads the Forecast Agent's forecast,
and it does so for the books and for planning, never for pay: it is not
imported by the run, the payouts or the pool a run keeps, and
`tests/test_data_boundaries.py` checks that nothing else in `app/bonus` reads
the forecast (plain BRD section 7: the forecast is "never used in any pay
calculation").

- The projection: the eligible population's pool at target now, times the
  JazzWorld scorecard's likely score and its range (or, once the scorecard is
  locked, its final score). Read by who reads the ELT note and the CFO, not by
  Rewards (C-03, C-04; section 7: "the CFO, the CPO and the ELT").
- The accrual: Finance's choice, each quarter, of the score to book on: the
  Forecast Agent's likely value or Finance's own estimate with a reason (A-230).
  The amount accrued so far is the projected pool for the share of the year
  gone (A-229); the charge is what is new since the last accrual, and the
  movement is explained by time, headcount, salary and score. Redoing a
  quarter is a new version. Each currency is one engine calculation
  (`sti_accrual`), so it replays.
"""

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.models import ScorecardForecast
from app.bonus import eligibility, pool_run
from app.bonus.models import StiAccrual, StiSnapshot
from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_POOL_ACCRUAL, KIND_POOL_PROJECTION, AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.reward import engine, plan_years
from app.reward.calculators import sti_accrual, sti_pool
from app.scorecards import locks
from app.scorecards.models import Scorecard

REASON_MAX = 1000
MAX_SCORE = Decimal(150)  # the payout curve's cap (section 7)


def resource(kind: str) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=kind)


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, resource(KIND_POOL_PROJECTION)).allowed


def may_accrue(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, resource(KIND_POOL_ACCRUAL)).allowed


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        "bonus_accrual_invalid",
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def jw_card(session: Session, year: int) -> Scorecard | None:
    return session.scalar(
        select(Scorecard).where(
            Scorecard.plan_year == year, Scorecard.status == "published", Scorecard.type == "JW"
        )
    )


def latest_forecast(session: Session, card: Scorecard) -> ScorecardForecast | None:
    """The newest month's forecast the daily job kept for the scorecard."""
    return session.scalar(
        select(ScorecardForecast)
        .where(ScorecardForecast.scorecard_id == card.id)
        .order_by(ScorecardForecast.as_of_month.desc())
        .limit(1)
    )


# ---- the projection --------------------------------------------------------------------


@dataclass
class ProjectedPool:
    currency: str
    people: int
    without_target: int
    pool_at_target_minor: int
    likely_minor: int | None
    low_minor: int | None
    high_minor: int | None


@dataclass
class Projection:
    year: int
    snapshot: StiSnapshot | None
    card: Scorecard | None
    basis: str | None  # "forecast" or "locked"; none while there is no score
    as_of_month: int | None
    likely: Decimal | None
    low: Decimal | None
    high: Decimal | None
    pools: list[ProjectedPool]


def _funded(
    amount: Decimal, currency: str, places: int, mode: str, score: Decimal | None
) -> int | None:
    """The pool at target funded at a score, rounded once; none without a score."""
    if score is None:
        return None
    return sti_pool.fund(amount, Decimal(score), currency, places, mode).minor


def projection(policy: AccessMapPolicy, actor: Actor, year: int) -> Projection:
    """The pool at target for the newest snapshot's population and the
    JazzWorld score it would be funded at, with the forecast's range."""
    session = policy.session
    if plan_years.find(session, year) is None or not may_read(policy, actor):
        raise ProblemError(404, "not_found")
    snapshot = eligibility.newest(session, year)
    card = jw_card(session, year)
    basis = as_of = likely = low = high = None
    if card is not None and card.locked_at is not None:
        found = locks.versions(session, card)
        if found:
            # Locked: the score is known, so there is no range.
            basis = "locked"
            likely = low = high = found[0].final_score
    elif card is not None:
        forecast = latest_forecast(session, card)
        if forecast is not None and forecast.score_likely is not None:
            basis, as_of = "forecast", forecast.as_of_month
            likely, low, high = forecast.score_likely, forecast.score_low, forecast.score_high
    pools: list[ProjectedPool] = []
    if snapshot is not None:
        _versions, loaded = eligibility.year_rules(session, year)
        calculator = engine.CALCULATORS[(sti_pool.KIND, sti_pool.VERSION)]
        days = eligibility.days_in_year(year)
        for currency, people in sorted(pool_run.population(session, year, snapshot).items()):
            out = engine.compute(
                calculator,
                {
                    "days_in_year": days,
                    "currency": currency,
                    "jw_score_percent": None,
                    "utilised_minor": 0,
                    "calculated": 0,
                    "people": people,
                },
                loaded,
            ).output
            rounding = loaded["rounding"]
            at = (Decimal(out["amount"]), currency, sti_pool.places_of(rounding, currency))
            pools.append(
                ProjectedPool(
                    currency=currency,
                    people=out["people"],
                    without_target=out["without_target"],
                    pool_at_target_minor=out["pool_at_target_minor"],
                    likely_minor=_funded(*at, rounding.mode, likely),
                    low_minor=_funded(*at, rounding.mode, low),
                    high_minor=_funded(*at, rounding.mode, high),
                )
            )
    return Projection(year, snapshot, card, basis, as_of, likely, low, high, pools)


# ---- the accrual -----------------------------------------------------------------------


def quarter_end(year: int, quarter: int) -> date:
    first_after = date(year + 1, 1, 1) if quarter == 4 else date(year, 3 * quarter + 1, 1)
    return first_after - timedelta(days=1)


def newest_per_quarter(session: Session, year: int) -> dict[int, StiAccrual]:
    """The standing accrual of each quarter: its newest version."""
    rows = session.scalars(
        select(StiAccrual)
        .where(StiAccrual.plan_year == year)
        .order_by(StiAccrual.quarter, StiAccrual.version_no.desc())
    )
    found: dict[int, StiAccrual] = {}
    for row in rows:
        found.setdefault(row.quarter, row)
    return found


def all_versions(session: Session, year: int) -> list[StiAccrual]:
    """Every accrual of the year, newest first."""
    return list(
        session.scalars(
            select(StiAccrual)
            .where(StiAccrual.plan_year == year)
            .order_by(StiAccrual.quarter.desc(), StiAccrual.version_no.desc())
        )
    )


def accruals(policy: AccessMapPolicy, actor: Actor, year: int) -> list[StiAccrual]:
    """The standing accrual of each quarter, quarter 1 first."""
    session = policy.session
    if plan_years.find(session, year) is None or not may_read(policy, actor):
        raise ProblemError(404, "not_found")
    return [row for _, row in sorted(newest_per_quarter(session, year).items())]


def _score(
    session: Session, year: int, source: str, estimate: Decimal | None, reason: str | None
) -> tuple[Decimal, dict, str | None]:
    """(the score to book on, where it came from, the reason to keep)."""
    if source == "forecast":
        card = jw_card(session, year)
        forecast = latest_forecast(session, card) if card is not None else None
        if forecast is None or forecast.score_likely is None:
            raise ProblemError(
                409,
                "no_forecast",
                "The Forecast Agent has no likely score for the JazzWorld scorecard yet: "
                "enter an estimate instead.",
            )
        detail = {
            "scorecard_id": str(card.id),  # type: ignore[union-attr]
            "as_of_month": forecast.as_of_month,
            "low": None if forecast.score_low is None else str(forecast.score_low),
            "high": None if forecast.score_high is None else str(forecast.score_high),
        }
        return Decimal(forecast.score_likely), detail, (reason or "").strip() or None
    if estimate is None:
        raise _invalid("estimate_percent", "estimate_required", "Enter the score you estimate.")
    if not Decimal(0) <= estimate <= MAX_SCORE:
        raise _invalid("estimate_percent", "out_of_range", "A score is from 0 to 150 percent.")
    why = (reason or "").strip()
    if not why:
        raise _invalid("reason", "reason_required", "Give the reason for your estimate.")
    if len(why) > REASON_MAX:
        raise _invalid("reason", "too_long", f"At most {REASON_MAX} characters.")
    return estimate, {}, why


def accrue(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    quarter: int,
    source: str,
    estimate_percent: Decimal | None,
    reason: str | None,
) -> StiAccrual:
    """Finance's accrual for the end of a quarter, over the newest snapshot's
    population: a new version of that quarter if one exists (A-230)."""
    session = policy.session
    if plan_years.find(session, year) is None:
        raise ProblemError(404, "not_found")
    if not may_accrue(policy, actor):
        if may_read(policy, actor):
            raise ProblemError(403, "forbidden", "Finance accrues the bonus.")
        raise ProblemError(404, "not_found")
    if quarter not in (1, 2, 3, 4):
        raise _invalid("quarter", "quarter_unknown", "Choose quarter 1 to 4.")
    snapshot = eligibility.newest(session, year)
    if snapshot is None:
        raise ProblemError(409, "no_snapshot", "Rewards takes the eligibility snapshot first.")
    versions, loaded = eligibility.year_rules(session, year)
    score, detail, why = _score(session, year, source, estimate_percent, reason)
    days = eligibility.days_in_year(year)
    elapsed = quarter_end(year, quarter).timetuple().tm_yday
    standing = newest_per_quarter(session, year)
    earlier = [q for q in standing if q < quarter]
    previous = standing[max(earlier)] if earlier else None
    version_no = (
        max((r.version_no for r in all_versions(session, year) if r.quarter == quarter), default=0)
        + 1
    )
    amounts: dict[str, dict] = {}
    for currency, people in sorted(pool_run.population(session, year, snapshot).items()):
        before = previous.amounts.get(currency) if previous else None
        given = {
            "days_in_year": days,
            "elapsed_days": elapsed,
            "currency": currency,
            "score_percent": score,
            "people": people,
            "previous": None
            if before is None
            else {
                "people": before["people"],
                "amount": before["amount"],
                "score_percent": previous.score_percent,  # type: ignore[union-attr]
                "elapsed_days": previous.elapsed_days,  # type: ignore[union-attr]
                "accrued_minor": before["accrued_ytd_minor"],
            },
        }
        calculation = engine.run(
            session,
            sti_accrual.KIND,
            given,
            rule_versions={k: versions[k] for k in pool_run.RULE_KINDS},
            plan_year=year,
            mode="what_if",
            subject_type="sti_accrual",
            subject_id=f"{year}-Q{quarter}-v{version_no}:{currency}",
            by=actor.person_ref,
        )
        amounts[currency] = {"calculation_id": str(calculation.id)} | calculation.output
    row = StiAccrual(
        plan_year=year,
        quarter=quarter,
        version_no=version_no,
        source=source,
        score_percent=score,
        score_detail=detail,
        reason=why,
        snapshot_id=snapshot.id,
        elapsed_days=elapsed,
        amounts=amounts,
        made_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="sti_accrual",
        subject_id=str(row.id),
        reason=why,
        detail={
            "plan_year": year,
            "quarter": quarter,
            "version_no": version_no,
            "source": source,
            "score_percent": str(score),
            "snapshot_no": snapshot.snapshot_no,
            "charge_minor": {c: a["charge_minor"] for c, a in amounts.items()},
        },
    )
    return row
