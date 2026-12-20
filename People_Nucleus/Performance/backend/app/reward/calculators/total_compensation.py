"""The total-compensation view of a committee pack, in one currency (plan
R3-5C; Developer BRD ASR-11 *: "Total-compensation and RemCo views generated
from the same data"; owner's answer A-304).

Pure: nothing here reads the database or the clock. It reports pay already
decided (the bonus of a run, the increases of the pay review desk) and sets
none, so it is not a pay calculation and needs no pay gate.

For each person:
- the annual base before the review is the monthly base x 12 x FTE (12: the
  rule the bonus target and the compa-ratio use);
- after it, the new monthly base x 12 x FTE, or the same as before for
  someone outside the salary review;
- the bonus is their payout in the run, as calculated, or none;
- the total is the annual base after the review plus the bonus.
Each amount is rounded once, at the end, to the year's places (A-157); the
sums add the rounded amounts, so the lines add up.

With `name_elt` (the People Committee and VEON RemCo packs, A-299) each ELT
member is a line of their own and everyone else is summed by entity and grade
band; without it (the Board pack) everyone is summed, ELT members included.
Long-term incentives, commission and allowances are not in this system and
are not counted (A-304).

Inputs: {"currency", "name_elt", "people": [{"person_ref", "entity_ref",
"grade_band" (None outside the salary review), "elt", "monthly_base_minor",
"new_monthly_base_minor" (None outside the salary review), "fte",
"bonus_minor" (None: no bonus calculated), "increase_percent" and
"promotion_percent" (None outside the salary review, or no promotion)}]}.
Rules: rounding.
"""

from decimal import Decimal
from typing import Any

from app.reward import money

KIND = "total_compensation"
VERSION = 1
MONTHS = Decimal(12)
MINOR_PER_MAJOR = Decimal(100)  # paisa, cents
AMOUNTS = ("annual_base_minor", "new_annual_base_minor", "bonus_minor", "total_minor")


def _annual(monthly_minor: Any, fte: Any, currency: str, rounding: Any) -> int:
    major = Decimal(monthly_minor) / MINOR_PER_MAJOR * MONTHS * Decimal(fte)
    places = rounding.pkr_places if currency == "PKR" else rounding.usd_places
    return money.to_money(major, currency, places, rounding.mode).minor  # type: ignore[arg-type]


def _person(row: dict[str, Any], currency: str, rounding: Any) -> dict[str, Any]:
    before = _annual(row["monthly_base_minor"], row["fte"], currency, rounding)
    in_review = row["new_monthly_base_minor"] is not None
    after = (
        _annual(row["new_monthly_base_minor"], row["fte"], currency, rounding)
        if in_review
        else before
    )
    bonus = None if row["bonus_minor"] is None else int(row["bonus_minor"])
    return {
        "person_ref": row["person_ref"],
        "entity_ref": row["entity_ref"],
        "grade_band": row["grade_band"],
        "in_review": in_review,
        "increase_percent": row["increase_percent"],
        "promotion_percent": row["promotion_percent"],
        "annual_base_minor": before,
        "new_annual_base_minor": after,
        "bonus_minor": bonus,
        "total_minor": after + (bonus or 0),
    }


def _empty_sum() -> dict[str, Any]:
    return {"people": 0, "in_review": 0, "with_bonus": 0, **dict.fromkeys(AMOUNTS, 0)}


def _add(into: dict[str, Any], line: dict[str, Any]) -> None:
    into["people"] += 1
    into["in_review"] += line["in_review"]
    into["with_bonus"] += line["bonus_minor"] is not None
    for key in AMOUNTS:
        into[key] += line[key] or 0


def compute(inputs: dict[str, Any], loaded: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    rounding = loaded["rounding"]
    currency = inputs["currency"]
    name_elt = bool(inputs["name_elt"])
    lines = [
        (row["elt"], _person(row, currency, rounding))
        for row in sorted(inputs["people"], key=lambda r: r["person_ref"])
    ]
    named = [line for elt, line in lines if elt and name_elt]
    groups: dict[tuple[str, str], dict[str, Any]] = {}
    total = _empty_sum()
    for elt, line in lines:
        _add(total, line)
        if elt and name_elt:
            continue
        key = (line["entity_ref"], line["grade_band"] or "")
        group = groups.setdefault(
            key,
            {"entity_ref": line["entity_ref"], "grade_band": line["grade_band"], **_empty_sum()},
        )
        _add(group, line)
    steps = [
        {"step": "people", "count": len(lines), "in_review": total["in_review"]},
        {"step": "named", "count": len(named), "name_elt": name_elt},
        {"step": "groups", "count": len(groups)},
    ]
    return steps, {
        "currency": currency,
        "name_elt": name_elt,
        "elt": named,
        "groups": [groups[k] for k in sorted(groups)],
        "total": total,
    }
