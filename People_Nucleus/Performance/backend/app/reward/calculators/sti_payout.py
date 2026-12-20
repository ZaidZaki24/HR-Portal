"""One person's bonus as an engine calculation (plan R3-3A; plain BRD section
9; Developer BRD 6.5 *; A-201 to A-211).

Pure: nothing here reads the database or the clock. The eligibility snapshot
has already cut the year into segments and counted each one's days; this
runs the rest of the fixed order (Developer BRD 6.1 *): scores → mix →
proration → rounding. Holds come after it, outside (A-211):

    bonus in salaries = Σ over segments of
        days ÷ days in year × FTE × target salaries × Σ (mix weight × score)
    bonus = bonus in salaries × monthly base (year-end basic, D-H)

- The target is the tier's (target % of annual base × 12 ÷ 100, so 80% is
  9.6 salaries), or the person's own when Rewards set one (A-201).
- Each part of the mix is a scorecard's score or, for the individual part,
  the rating's multiplier from the rating scale (EE 150, ME 100; A-210 for
  the CFO).
- Anyone rated NI gets the tier's flat amount instead, however the scores
  are (A-203); anyone rated U gets nothing (section 9; TST-12, TST-13 *).
- Salaries are kept at full precision; only the money is rounded, half up,
  to the plan year's places (A-157).

Inputs: {"days_in_year", "currency", "monthly_base_minor", "fte", "rating",
"target_override_percent", "segments": [{"starts_on", "ends_on", "days",
"tier_code", "target_tier_code", "entity_ref", "unit_kind", "scores":
{component: percent or None}}]}. Rules: rating_scale, sti_tiers, sti_mix,
sti_eligibility, rounding (their schemas).
"""

from decimal import Decimal
from typing import Any

from app.reward import money, rules

KIND = "sti_payout"
VERSION = 1
HUNDRED = Decimal(100)
ZERO = Decimal(0)
TWELVE = Decimal(12)
SCORECARD_PARTS = ("JW", "SBU", "FUNCTION", "VEON_HQ")


def _target(inputs: dict[str, Any], tiers: rules.StiTiers, segment: dict[str, Any]):
    """(target salaries, where it came from), or None if no tier gives one."""
    own = inputs.get("target_override_percent")
    if own is not None:
        return Decimal(own) * TWELVE / HUNDRED, "person"
    row = tiers.row(segment["target_tier_code"], segment["entity_ref"])
    if row is None:
        return None
    return rules.target_salaries(row), "tier"


def target_of(inputs: dict[str, Any], tiers: rules.StiTiers, segment: dict[str, Any]):
    """A segment's target salaries and where it came from, or None: the same
    figure the payout reads, for the pool at target (plan R3-3B)."""
    return _target(inputs, tiers, segment)


def problems(inputs: dict[str, Any], loaded: dict[str, Any]) -> list[str]:
    """What stops the calculation, as stable codes: "no_rating", "no_target",
    "no_mix", "ni_amount_missing", "score_missing:JW" and the like. Empty
    when it can run. The service shows these instead of a number (A-209)."""
    found: list[str] = []
    rating = inputs["rating"]
    tiers: rules.StiTiers = loaded["sti_tiers"]
    mixes: rules.StiMix = loaded["sti_mix"]
    eligibility: rules.StiEligibility = loaded["sti_eligibility"]
    if not inputs["segments"]:
        found.append("no_days")
    for segment in inputs["segments"]:
        if rating == "U":
            continue
        if rating == "NI":
            if eligibility.ni_salaries(segment["target_tier_code"]) is None:
                found.append("ni_amount_missing")
            continue
        if _target(inputs, tiers, segment) is None:
            found.append("no_target")
        mix = mixes.row(segment["tier_code"], segment["unit_kind"])
        if mix is None:
            found.append("no_mix")
            continue
        for part in mix.components:
            if part.component == "INDIVIDUAL":
                if rating is None:
                    found.append("no_rating")
            elif segment["scores"].get(part.component) is None:
                found.append(f"score_missing:{part.component}")
    return sorted(set(found))


def compute(inputs: dict[str, Any], loaded: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    left = problems(inputs, loaded)
    if left:
        raise ValueError(f"The bonus cannot be calculated: {', '.join(left)}.")
    scale: rules.RatingScale = loaded["rating_scale"]
    tiers: rules.StiTiers = loaded["sti_tiers"]
    mixes: rules.StiMix = loaded["sti_mix"]
    eligibility: rules.StiEligibility = loaded["sti_eligibility"]
    rounding: rules.Rounding = loaded["rounding"]
    rating = inputs["rating"]
    days_in_year = Decimal(inputs["days_in_year"])
    fte = Decimal(inputs["fte"])
    steps: list[dict[str, Any]] = []
    outputs: list[dict[str, Any]] = []
    total = ZERO
    for segment in inputs["segments"]:
        share = Decimal(segment["days"]) / days_in_year
        step: dict[str, Any] = {
            "step": "segment",
            "starts_on": segment["starts_on"],
            "ends_on": segment["ends_on"],
            "tier_code": segment["tier_code"],
            "target_tier_code": segment["target_tier_code"],
            "days": segment["days"],
            "days_in_year": inputs["days_in_year"],
            "fte": fte,
        }
        if rating == "U":
            step |= {"basis": "u_nothing", "salaries": ZERO}
            achievement = None
            salaries = ZERO
        elif rating == "NI":
            flat = eligibility.ni_salaries(segment["target_tier_code"])
            salaries = flat * share * fte  # type: ignore[operator]
            step |= {"basis": "ni_flat", "ni_salaries": flat, "salaries": salaries}
            achievement = None
        else:
            target, source = _target(inputs, tiers, segment)  # type: ignore[misc]
            mix = mixes.row(segment["tier_code"], segment["unit_kind"])
            parts = []
            achievement = ZERO
            for part in mix.components:  # type: ignore[union-attr]
                if part.component == "INDIVIDUAL":
                    value = scale.row(rating).sti_multiplier_percent
                    if value is None:
                        raise ValueError(f"{rating} has no multiplier in the rating scale.")
                else:
                    value = Decimal(segment["scores"][part.component])
                achievement += part.weight_percent * value / HUNDRED
                parts.append(
                    {"component": part.component, "weight": part.weight_percent, "score": value}
                )
            salaries = target * achievement / HUNDRED * share * fte
            step |= {
                "basis": "mix",
                "target_salaries": target,
                "target_from": source,
                "unit_kind": segment["unit_kind"],
                "parts": parts,
                "achievement": achievement,
                "salaries": salaries,
            }
        steps.append(step)
        outputs.append(
            {
                "starts_on": segment["starts_on"],
                "tier_code": segment["tier_code"],
                "achievement": achievement,
                "salaries": salaries,
            }
        )
        total += salaries
    currency = inputs["currency"]
    base = Decimal(inputs["monthly_base_minor"]) / money.MINOR_PER_MAJOR[currency]
    places = rounding.pkr_places if currency == "PKR" else rounding.usd_places
    paid = money.to_money(total * base, currency, places, rounding.mode)
    steps.append(
        {
            "step": "payout",
            "rating": rating,
            "salaries": total,
            "monthly_base": base,
            "currency": currency,
            "places": places,
            "payout_minor": paid.minor,
        }
    )
    return steps, {
        "salaries": total,
        "payout_minor": paid.minor,
        "currency": currency,
        "rating": rating,
        "segments": outputs,
    }
