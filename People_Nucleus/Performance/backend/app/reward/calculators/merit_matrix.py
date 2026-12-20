"""The merit matrix of one salary-review budget, as one option (plan R3-4A;
plain BRD section 10; Developer BRD 6.8 and TST-18 *; owner's answers A-233,
A-241 and A-242).

Pure: nothing here reads the database or the clock.

Each cell is its grade band's scale x the rating's weight x the compa-ratio
band's weight (A-241). Rewards sets the weights; for each grade band the
system finds the one scale whose spend is exactly the band's share of the
budget (2026: 43 / 50 / 7), with the minimum increases counted person by
person (someone below a minimum's line gets the larger of cell and minimum):

    spend(scale) = sum of cost x max(scale x weight, minimum) / 100

rises with the scale and is a straight line between the scales at which one
person's cell passes their minimum, so the scale is found exactly by walking
those points in order: no library and no iteration limit (A-233). The same
inputs always give the same cells, so a past matrix replays.

- The orders hold by construction: the weights fall from EE to NI and from
  the lowest compa-ratio band to the highest (`problems` checks them before a
  build), so within a grade band a higher rating never gets less and a lower
  compa-ratio never less. A cell Rewards marks "no increase" is 0, and may
  not sit above a cell that is not (also checked).
- Cost is the annual base salary times FTE, in minor units; a person's spend
  is their cost times their increase.
- Cells are kept to six decimal places, half up; a person's own increase is
  rounded once, at the end, when it is applied (A-157, A-237). Spend is
  worked out from the cells as kept, and must be within 0.1% of the budget
  (Developer BRD 6.8 and TST-18 *).
- A grade band with nobody in it gets no cells ("band_empty"). One whose
  minimums alone cost more than its share keeps its cells at 0 and says so
  ("minimums_exceed_budget"); one where everyone sits in a "no increase"
  cell cannot spend ("band_cannot_spend").

Inputs: {"currency", "budget_minor", "band_split": [{"grade_band",
"share_percent"}], "grade_bands": [...], "ratings": [highest first],
"cr_bands": [lowest compa-ratio first], "rating_weights": {code: weight},
"cr_weights": {code: weight}, "zero_cells": [{"grade_band", "rating",
"cr_band"}], "people": [{"grade_band", "rating", "cr_band", "cost_minor",
"floor_percent"}]}. `floor_percent` is the person's minimum where it applies
to them, else None. No rules are read: the build passes in what it took from
the plan year's rules, and the calculation names their versions.
"""

from decimal import ROUND_HALF_UP, Decimal, localcontext
from typing import Any

KIND = "merit_matrix"
VERSION = 1
HUNDRED = Decimal(100)
ZERO = Decimal(0)
CELL_PLACES = Decimal("0.000001")
# Developer BRD 6.8 *: "iterates until spend equals budget within 0.1%".
TOLERANCE_PERCENT = Decimal("0.1")


def _cell(value: Decimal) -> Decimal:
    return value.quantize(CELL_PLACES, rounding=ROUND_HALF_UP)


def _minor(value: Decimal) -> int:
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def problems(inputs: dict[str, Any]) -> list[str]:
    """Why these inputs cannot make a matrix, as codes; empty when they can."""
    found: list[str] = []
    ratings, crs, bands = inputs["ratings"], inputs["cr_bands"], inputs["grade_bands"]
    rw, cw = inputs["rating_weights"], inputs["cr_weights"]
    if set(rw) != set(ratings) or set(cw) != set(crs):
        return ["weights_missing"]
    rating_weights = [Decimal(rw[r]) for r in ratings]
    cr_weights = [Decimal(cw[c]) for c in crs]
    if any(w <= 0 for w in rating_weights + cr_weights):
        found.append("weights_not_positive")
    if any(a < b for a, b in zip(rating_weights, rating_weights[1:], strict=False)):
        found.append("rating_weights_out_of_order")
    if any(a < b for a, b in zip(cr_weights, cr_weights[1:], strict=False)):
        found.append("cr_weights_out_of_order")
    split = [s["grade_band"] for s in inputs["band_split"]]
    total = sum((Decimal(s["share_percent"]) for s in inputs["band_split"]), ZERO)
    if sorted(split) != sorted(bands) or total != HUNDRED:
        found.append("band_split_invalid")
    zero = {(z["grade_band"], z["rating"], z["cr_band"]) for z in inputs["zero_cells"]}
    if any(g not in bands or r not in ratings or c not in crs for g, r, c in zero):
        found.append("zero_cell_unknown")
    else:
        for g, r, c in zero:
            # Everything that may not get more than this cell must be 0 too:
            # lower ratings in its column, higher compa-ratios in its row.
            lower = [(g, x, c) for x in ratings[ratings.index(r) + 1 :]]
            higher = [(g, r, x) for x in crs[crs.index(c) + 1 :]]
            if any(cell not in zero for cell in lower + higher):
                found.append("zero_cells_break_order")
                break
    return found


def solve_scale(
    budget: Decimal, rows: list[tuple[Decimal, Decimal, Decimal | None]]
) -> tuple[Decimal | None, str | None]:
    """The scale at which the band's spend equals its budget, exactly.
    `rows`: (cost, weight, minimum or None) per person."""
    if not rows:
        return None, "band_empty"
    const = sum((cost * floor / HUNDRED for cost, _, floor in rows if floor is not None), ZERO)
    if const > budget:
        return ZERO, "minimums_exceed_budget"
    slope = sum((cost * w / HUNDRED for cost, w, floor in rows if floor is None and w > 0), ZERO)
    # Where each person on a minimum leaves it for their cell, lowest first;
    # ties in a fixed order, so the walk is the same every time.
    points = sorted(
        ((floor / w, cost, w, floor) for cost, w, floor in rows if floor is not None and w > 0),
        key=lambda p: (p[0], p[1], p[2], p[3]),
    )
    for at, cost, w, floor in points:
        if const + slope * at >= budget:
            break
        const -= cost * floor / HUNDRED
        slope += cost * w / HUNDRED
    if slope == 0:
        return (ZERO, None) if const == budget else (ZERO, "band_cannot_spend")
    return (budget - const) / slope, None


def _orders(
    cells: dict[tuple[str, str], Decimal], ratings: list[str], crs: list[str]
) -> tuple[bool, bool, Decimal | None]:
    """(higher rating never less, lower compa-ratio never less, the smallest
    gap in points between neighbouring ratings) within one grade band."""
    rating_ok = all(
        cells[(a, c)] >= cells[(b, c)]
        for c in crs
        for a, b in zip(ratings, ratings[1:], strict=False)
    )
    cr_ok = all(
        cells[(r, a)] >= cells[(r, b)] for r in ratings for a, b in zip(crs, crs[1:], strict=False)
    )
    gaps = [
        cells[(a, c)] - cells[(b, c)]
        for c in crs
        for a, b in zip(ratings, ratings[1:], strict=False)
        if cells[(b, c)] > 0
    ]
    return rating_ok, cr_ok, min(gaps) if gaps else None


def compute(inputs: dict[str, Any], loaded: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    with localcontext() as context:
        context.prec = 50
        return _compute(inputs)


def _compute(inputs: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    ratings: list[str] = list(inputs["ratings"])
    crs: list[str] = list(inputs["cr_bands"])
    rw = {k: Decimal(v) for k, v in inputs["rating_weights"].items()}
    cw = {k: Decimal(v) for k, v in inputs["cr_weights"].items()}
    zero = {(z["grade_band"], z["rating"], z["cr_band"]) for z in inputs["zero_cells"]}
    budget = Decimal(inputs["budget_minor"])
    shares = {s["grade_band"]: Decimal(s["share_percent"]) for s in inputs["band_split"]}
    steps: list[dict[str, Any]] = []
    cells_out: list[dict[str, Any]] = []
    bands_out: list[dict[str, Any]] = []
    found: list[str] = []
    increases: list[Decimal] = []
    total = ZERO
    lifted_total = 0
    rating_ok = cr_ok = True
    smallest_gap: Decimal | None = None
    for band in inputs["grade_bands"]:

        def weight(rating: str, cr_band: str, band: str = band) -> Decimal:
            return ZERO if (band, rating, cr_band) in zero else rw[rating] * cw[cr_band]

        mine = [p for p in inputs["people"] if p["grade_band"] == band]
        share = budget * shares[band] / HUNDRED
        rows = [
            (
                Decimal(p["cost_minor"]),
                weight(p["rating"], p["cr_band"]),
                None if p["floor_percent"] is None else Decimal(p["floor_percent"]),
            )
            for p in mine
        ]
        scale, problem = solve_scale(share, rows)
        if problem:
            found.append(problem)
        cells: dict[tuple[str, str], Decimal] = (
            {}
            if scale is None
            else {(r, c): _cell(scale * weight(r, c)) for r in ratings for c in crs}
        )
        tally: dict[tuple[str, str], list[Any]] = {(r, c): [0, ZERO] for r in ratings for c in crs}
        spend = ZERO
        lifted = 0
        for person, (cost, _, floor) in zip(mine, rows, strict=True):
            cell = cells.get((person["rating"], person["cr_band"]), ZERO)
            percent = cell if floor is None else max(cell, floor)
            if floor is not None and floor > cell:
                lifted += 1
            spend += cost * percent / HUNDRED
            increases.append(percent)
            entry = tally[(person["rating"], person["cr_band"])]
            entry[0] += 1
            entry[1] += cost
        if cells:
            band_rating_ok, band_cr_ok, gap = _orders(cells, ratings, crs)
            rating_ok &= band_rating_ok
            cr_ok &= band_cr_ok
            if gap is not None:
                smallest_gap = gap if smallest_gap is None else min(smallest_gap, gap)
        total += spend
        lifted_total += lifted
        steps.append(
            {
                "step": "grade_band",
                "grade_band": band,
                "share_percent": shares[band],
                "budget": share,
                "people": len(mine),
                "scale": scale,
                "spend": spend,
                "lifted_by_floor": lifted,
                "problem": problem,
            }
        )
        bands_out.append(
            {
                "grade_band": band,
                "share_percent": shares[band],
                "budget_minor": _minor(share),
                "spend_minor": _minor(spend),
                "people": len(mine),
                "lifted_by_floor": lifted,
                "scale": scale,
                "problem": problem,
            }
        )
        cells_out += [
            {
                "grade_band": band,
                "rating": r,
                "cr_band": c,
                "percent": cells.get((r, c)),
                "zero": (band, r, c) in zero,
                "people": tally[(r, c)][0],
                "cost_minor": _minor(tally[(r, c)][1]),
            }
            for r in ratings
            for c in crs
        ]
    difference = total - budget
    within = abs(difference) * HUNDRED <= budget * TOLERANCE_PERCENT
    steps.append(
        {
            "step": "total",
            "budget": budget,
            "spend": total,
            "difference": difference,
            "within_tolerance": within,
        }
    )
    spread = (
        None
        if not increases
        else {
            "min": min(increases),
            "max": max(increases),
            "average": sum(increases, ZERO) / len(increases),
        }
    )
    return steps, {
        "currency": inputs["currency"],
        "budget_minor": int(inputs["budget_minor"]),
        "spend_minor": _minor(total),
        "difference_minor": _minor(total) - int(inputs["budget_minor"]),
        "within_tolerance": within,
        "people": len(inputs["people"]),
        "lifted_by_floor": lifted_total,
        "spread": spread,
        "checks": {
            "rating_order": rating_ok,
            "cr_order": cr_ok,
            "smallest_rating_gap": smallest_gap,
        },
        "bands": bands_out,
        "cells": cells_out,
        "problems": found,
    }
