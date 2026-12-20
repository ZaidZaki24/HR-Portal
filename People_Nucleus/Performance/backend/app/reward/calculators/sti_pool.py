"""The bonus pool of one run, in one currency (plan R3-3B; plain BRD section 9;
Developer BRD 6.6 *, STI-07 *; owner's answers A-228 to A-231).

Pure: nothing here reads the database or the clock.

    pool at target = Σ over eligible people of
                     target salaries (pro-rated by days and FTE) × monthly base
    funded pool    = pool at target × the JazzWorld score
    remaining      = funded pool − utilised (the sum of calculated payouts)

- Everyone eligible with a pay record counts, whatever their rating: the pool
  is "everyone's target" (section 9). The target is the payout's own
  (`sti_payout.target_of`: the tier's, or the person's own when Rewards set
  one), pro-rated by days and FTE like the payout (A-228), so a joiner's part
  year is not funded in full. Someone whose tier lists no target is counted
  apart ("without a target") and adds nothing.
- Each currency is its own pool (PKR and USD; section 9).
- Work is at full precision; only the money is rounded, half up, to the plan
  year's places, once (A-157). The funded pool is worked out from the
  unrounded pool at target, so it can differ by a rounding unit from the
  rounded pool times the score.
- Utilised is passed in: the payouts are already rounded, one by one.
- The engine never gives the remainder to anyone (Developer BRD 6.6 *): what
  to do with it is the CPO's decision, recorded elsewhere.

Inputs: {"days_in_year", "currency", "jw_score_percent" (or None),
"utilised_minor", "calculated", "people": [{"fte", "monthly_base_minor",
"target_override_percent", "segments": [{"starts_on", "ends_on", "days",
"tier_code", "target_tier_code", "entity_ref"}]}]}. Rules: sti_tiers, rounding.
"""

from decimal import Decimal
from typing import Any

from app.reward import money, rules
from app.reward.calculators import sti_payout

KIND = "sti_pool"
VERSION = 1
HUNDRED = Decimal(100)
ZERO = Decimal(0)


def person_salaries(
    person: dict[str, Any], days_in_year: Decimal, tiers: rules.StiTiers
) -> Decimal | None:
    """One person's target in salaries over the year, pro-rated by days and
    FTE, or None when a segment's tier lists no target."""
    fte = Decimal(person["fte"])
    total = ZERO
    for segment in person["segments"]:
        found = sti_payout.target_of(person, tiers, segment)
        if found is None:
            return None
        total += found[0] * (Decimal(segment["days"]) / days_in_year) * fte
    return total


def target_amount(
    people: list[dict[str, Any]], days_in_year: Decimal, currency: str, tiers: rules.StiTiers
) -> tuple[Decimal, Decimal, int, int]:
    """(amount in rupees or dollars, salaries, people counted, people without
    a target) for the people, at full precision."""
    amount = ZERO
    salaries_total = ZERO
    counted = without = 0
    for person in people:
        salaries = person_salaries(person, days_in_year, tiers)
        if salaries is None:
            without += 1
            continue
        base = Decimal(person["monthly_base_minor"]) / money.MINOR_PER_MAJOR[currency]
        amount += salaries * base
        salaries_total += salaries
        counted += 1
    return amount, salaries_total, counted, without


def places_of(rounding: rules.Rounding, currency: str) -> int:
    return rounding.pkr_places if currency == "PKR" else rounding.usd_places


def fund(
    amount: Decimal, score_percent: Decimal, currency: str, places: int, mode: str
) -> money.Money:
    """The funded pool: the pool at target times the JazzWorld score, rounded
    once (TST-10 *: 2,249,932,930 × 103% = 2,317,430,918 PKR)."""
    return money.to_money(amount * score_percent / HUNDRED, currency, places, mode)


def compute(inputs: dict[str, Any], loaded: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    tiers: rules.StiTiers = loaded["sti_tiers"]
    rounding: rules.Rounding = loaded["rounding"]
    currency = inputs["currency"]
    places = places_of(rounding, currency)
    amount, salaries, counted, without = target_amount(
        inputs["people"], Decimal(inputs["days_in_year"]), currency, tiers
    )
    at_target = money.to_money(amount, currency, places, rounding.mode)
    steps: list[dict[str, Any]] = [
        {
            "step": "pool_at_target",
            "people": counted,
            "without_target": without,
            "salaries": salaries,
            "amount": amount,
            "currency": currency,
            "places": places,
            "pool_at_target_minor": at_target.minor,
        }
    ]
    score = inputs.get("jw_score_percent")
    funded: money.Money | None = None
    if score is not None:
        funded = fund(amount, Decimal(score), currency, places, rounding.mode)
        steps.append(
            {
                "step": "funded_pool",
                "jw_score_percent": Decimal(score),
                "funded_minor": funded.minor,
            }
        )
    utilised = int(inputs["utilised_minor"])
    remaining = None if funded is None else funded.minor - utilised
    steps.append(
        {
            "step": "remaining",
            "utilised_minor": utilised,
            "calculated": int(inputs["calculated"]),
            "remaining_minor": remaining,
        }
    )
    return steps, {
        "currency": currency,
        "people": counted,
        "without_target": without,
        "salaries": salaries,
        "amount": amount,
        "pool_at_target_minor": at_target.minor,
        "jw_score_percent": None if score is None else Decimal(score),
        "funded_minor": None if funded is None else funded.minor,
        "utilised_minor": utilised,
        "remaining_minor": remaining,
    }
