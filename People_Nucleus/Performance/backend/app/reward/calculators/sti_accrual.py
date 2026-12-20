"""The quarterly accrual of the bonus for FP&A, in one currency (plan R3-3B;
Developer BRD 6.6 *, STI-08 *; owner's answers A-229, A-230).

Pure: nothing here reads the database or the clock, and it never reads a
forecast: the score it is given arrives as a plain number, whichever source
Finance chose (the Forecast Agent's likely value or Finance's own estimate).

    projected pool = pool at target × score
    accrued so far = projected pool × days gone ÷ days in the year
    this quarter's charge = accrued so far − what the last accrual booked

The pool at target is the eligible population's, pro-rated by days and FTE
(`sti_pool`). Accruing in a straight line over the year is the proposal
(A-229): a joiner's part-year target is accrued from January, and the
difference is made good by the year-end.

The movement against the last accrual is explained by driver, in this fixed
order, each step changing one thing (Developer BRD 6.6 *: headcount, salary,
score), plus the time that has gone by:

    time       = last projected pool × (days gone now − days gone then)
    headcount  = (people now − people then) × last target per person
    salary     = (pool at target now − people now × last target per person)
    score      = pool at target now × (score now − score then)

where headcount, salary and score are each × last score and × days gone now,
except the score, which is × days gone now only. Together they add up to the
change in the accrued amount. Each is rounded on its own, and the score line
takes the rounding left over, so the lines add up to the booked charge.

Inputs: {"days_in_year", "elapsed_days", "currency", "score_percent",
"people": [as in sti_pool], "previous": None or {"people", "amount",
"score_percent", "elapsed_days", "accrued_minor"}}. Rules: sti_tiers, rounding.
"""

from decimal import Decimal
from typing import Any

from app.reward import money, rules
from app.reward.calculators import sti_pool

KIND = "sti_accrual"
VERSION = 1
HUNDRED = Decimal(100)
ZERO = Decimal(0)


def _minor(value: Decimal, currency: str, places: int, mode: str) -> int:
    return money.to_money(value, currency, places, mode).minor


def movement(
    *,
    amount: Decimal,
    people: int,
    score: Decimal,
    elapsed: int,
    days_in_year: Decimal,
    previous: dict[str, Any],
    charge_minor: int,
    currency: str,
    places: int,
    mode: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(the drivers in minor units, the steps at full precision)."""
    then_people = Decimal(previous["people"])
    then_amount = Decimal(previous["amount"])
    then_score = Decimal(previous["score_percent"]) / HUNDRED
    gone_then = Decimal(previous["elapsed_days"]) / days_in_year
    gone_now = Decimal(elapsed) / days_in_year
    now_score = score / HUNDRED
    per_person = then_amount / then_people if then_people else ZERO
    parts = {
        "time": then_amount * then_score * (gone_now - gone_then),
        "headcount": gone_now * then_score * (Decimal(people) - then_people) * per_person,
        "salary": gone_now * then_score * (amount - Decimal(people) * per_person),
        "score": gone_now * amount * (now_score - then_score),
    }
    rounded = {k: _minor(v, currency, places, mode) for k, v in parts.items() if k != "score"}
    rounded["score"] = charge_minor - sum(rounded.values())
    drivers = [{"driver": k, "minor": rounded[k]} for k in ("time", "headcount", "salary", "score")]
    steps = [{"step": "movement", "driver": k, "amount": parts[k]} for k in parts]
    return drivers, steps


def compute(inputs: dict[str, Any], loaded: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    tiers: rules.StiTiers = loaded["sti_tiers"]
    rounding: rules.Rounding = loaded["rounding"]
    currency = inputs["currency"]
    places = sti_pool.places_of(rounding, currency)
    days_in_year = Decimal(inputs["days_in_year"])
    elapsed = int(inputs["elapsed_days"])
    score = Decimal(inputs["score_percent"])
    amount, _salaries, counted, without = sti_pool.target_amount(
        inputs["people"], days_in_year, currency, tiers
    )
    projected = amount * score / HUNDRED
    accrued = projected * Decimal(elapsed) / days_in_year
    projected_minor = _minor(projected, currency, places, rounding.mode)
    accrued_minor = _minor(accrued, currency, places, rounding.mode)
    previous = inputs.get("previous")
    booked = int(previous["accrued_minor"]) if previous else 0
    charge = accrued_minor - booked
    steps: list[dict[str, Any]] = [
        {
            "step": "pool_at_target",
            "people": counted,
            "without_target": without,
            "amount": amount,
            "currency": currency,
        },
        {
            "step": "projected_pool",
            "score_percent": score,
            "projected": projected,
            "projected_minor": projected_minor,
        },
        {
            "step": "accrued",
            "elapsed_days": elapsed,
            "days_in_year": inputs["days_in_year"],
            "accrued": accrued,
            "accrued_minor": accrued_minor,
            "booked_before_minor": booked,
            "charge_minor": charge,
        },
    ]
    drivers = None
    if previous:
        drivers, more = movement(
            amount=amount,
            people=counted,
            score=score,
            elapsed=elapsed,
            days_in_year=days_in_year,
            previous=previous,
            charge_minor=charge,
            currency=currency,
            places=places,
            mode=rounding.mode,
        )
        steps += more
    return steps, {
        "currency": currency,
        "people": counted,
        "without_target": without,
        "amount": amount,
        "pool_at_target_minor": _minor(amount, currency, places, rounding.mode),
        "score_percent": score,
        "elapsed_days": elapsed,
        "projected_minor": projected_minor,
        "accrued_ytd_minor": accrued_minor,
        "booked_before_minor": booked,
        "charge_minor": charge,
        "movement": drivers,
    }
