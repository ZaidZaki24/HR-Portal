"""One person's increase in the salary review (plan R3-4B; plain BRD section
10; Developer BRD 6.8 and increment_recommendation *; owner's answers A-254
and A-257).

Pure: nothing here reads the database or the clock.

1. A promotion Rewards recorded comes first, as its own line (A-257): the
   monthly base after it is the base x (1 + the promotion increase).
2. The compa-ratio is the annual base after the promotion over the reference
   of the person's job at their new grade, x 100 (Developer BRD 6.7 *).
3. The recommendation is their cell in the approved matrix, raised to the
   minimum for their grade and rating where it applies (`asr.recommend`),
   shown to the year's places (one decimal in 2026).
4. The manager may set the final increase within the recommendation +/- N
   points (`matrix_design.adjustment_points`), never below the minimum where
   it applies and never below 0 (A-254). Without a change the final is the
   recommendation.
5. Merit applies after the promotion: the new monthly base is the base x (1 +
   promotion) x (1 + final), rounded once, at the end, to whole PKR or USD
   cents (A-157). The promotion's amount is rounded the same way and the
   merit amount is the rest, so the lines add up.
6. Cost, for the budget bars: the annual base after the promotion x FTE, in
   minor units; the recommendation's spend is the cost x the recommendation,
   the final's the cost x the final (A-256).

Inputs: {"currency", "monthly_base_minor", "fte", "reference_minor",
"grade" (after any promotion), "rating", "promotion_percent" (or None),
"floor_exempt", "cells": {"RATING|CR_BAND": percent} (the person's grade band
in the approved matrix), "manager_percent" (or None)}. Rules: matrix_design,
rounding.
"""

from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from app.reward import asr, money

KIND = "asr_increment"
VERSION = 1
HUNDRED = Decimal(100)
ZERO = Decimal(0)
MINOR_PER_MAJOR = Decimal(100)  # paisa, cents


def _minor(value: Decimal) -> int:
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def _to_minor(major: Decimal, currency: str, rounding: Any) -> int:
    places = rounding.pkr_places if currency == "PKR" else rounding.usd_places
    return money.to_money(major, currency, places, rounding.mode).minor  # type: ignore[arg-type]


def limits(recommended: Decimal, floor: Decimal | None, points: Decimal) -> tuple[Decimal, Decimal]:
    """The lowest and highest final increase a manager may set (A-254)."""
    low = max(recommended - points, floor if floor is not None else ZERO, ZERO)
    return low, recommended + points


def compute(inputs: dict[str, Any], loaded: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    design = loaded["matrix_design"]
    rounding = loaded["rounding"]
    currency = inputs["currency"]
    monthly = Decimal(inputs["monthly_base_minor"])
    promotion = (
        None if inputs["promotion_percent"] is None else Decimal(inputs["promotion_percent"])
    )
    after = monthly * (1 + promotion / HUNDRED) if promotion is not None else monthly
    cr = after * 12 * HUNDRED / Decimal(inputs["reference_minor"])
    band = asr.grade_band_of(inputs["grade"], design)
    cells = {
        (band, *key.split("|", 1)): Decimal(value)
        for key, value in inputs["cells"].items()
        if value is not None
    }
    found = asr.recommend(
        grade=inputs["grade"],
        rating=inputs["rating"],
        cr=cr,
        matrix=cells,  # type: ignore[arg-type]
        design=design,
        floor_exempt=bool(inputs["floor_exempt"]),
    )
    steps: list[dict[str, Any]] = [
        {"step": "promotion", "percent": promotion, "monthly_base_after": after},
        {"step": "compa_ratio", "cr": cr, "cr_band": found.cr_band, "grade_band": band},
        {
            "step": "recommendation",
            "cell_percent": found.cell_percent,
            "floor_percent": found.floor_percent,
            "floor_applies": found.floor_applies,
            "percent": found.percent,
            "problem": found.problem,
        },
    ]
    base = {
        "currency": currency,
        "grade_band": band,
        "cr": cr,
        "cr_shown": asr.rounded(cr, rounding),
        "cr_band": found.cr_band,
        "cell_percent": found.cell_percent,
        "floor_percent": found.floor_percent,
        "floor_applies": found.floor_applies,
        "floor_exempt": found.floor_exempt,
        "lifted_by_floor": found.lifted_by_floor,
        "problem": found.problem,
        "promotion_percent": promotion,
        "monthly_base_minor": int(inputs["monthly_base_minor"]),
    }
    if found.percent is None:
        return steps, {**base, "recommended_percent": None, "final_percent": None}
    recommended = asr.rounded(found.percent, rounding)
    floor = found.floor_percent if found.floor_applies else None
    low, high = limits(recommended, floor, Decimal(design.adjustment_points))
    given = inputs["manager_percent"]
    final = recommended if given is None else asr.rounded(Decimal(given), rounding)
    within = low <= final <= high
    major = monthly / MINOR_PER_MAJOR
    new_monthly = _to_minor(
        major * (1 + (promotion or ZERO) / HUNDRED) * (1 + final / HUNDRED), currency, rounding
    )
    promoted = _to_minor(major * (promotion or ZERO) / HUNDRED, currency, rounding)
    cost = after * 12 * Decimal(inputs["fte"])
    steps += [
        {"step": "limits", "points": design.adjustment_points, "low": low, "high": high},
        {"step": "final", "manager_percent": given, "percent": final, "within_limit": within},
        {"step": "amounts", "new_monthly_base": new_monthly, "promotion": promoted},
    ]
    return steps, {
        **base,
        "recommended_percent": recommended,
        "low_percent": low,
        "high_percent": high,
        "final_percent": final,
        "manager_changed": given is not None,
        "within_limit": within,
        "promotion_minor": promoted,
        "merit_minor": new_monthly - int(inputs["monthly_base_minor"]) - promoted,
        "new_monthly_base_minor": new_monthly,
        "cost_minor": _minor(cost),
        "recommended_spend_minor": _minor(cost * recommended / HUNDRED),
        "spend_minor": _minor(cost * final / HUNDRED),
    }
