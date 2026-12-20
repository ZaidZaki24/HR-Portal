"""One person's increase in the salary review, as arithmetic (plan R3-4B;
plain BRD section 10; Developer BRD 6.8 *; owner's answers A-254 and A-257):
the cell raised to the minimum, the manager's limit, a promotion first and
merit after it on the new grade, rounding once at the end; and the ordering
flags Rewards' check shows. The desk itself is in test_pay_review.py."""

from dataclasses import dataclass
from decimal import Decimal

import pytest

from app.platform.stand_in import plan_year_rules
from app.reward import rules
from app.reward.calculators import asr_increment
from app.salary_review import desk

DESIGN = rules.MatrixDesign.model_validate(
    {**plan_year_rules.RULES_2025["matrix_design"], "cr_reference": "market_median"}
)
ROUNDING = rules.Rounding()
LOADED = {"matrix_design": DESIGN, "rounding": ROUNDING}
# One grade band's cells (made up): EE above ME above NI; lower compa-ratio more.
CELLS = {
    f"{r}|{c}": str(Decimal(p) * w)
    for r, p in (("EE", "8"), ("ME", "6"), ("NI", "2"))
    for c, w in (
        ("below_70", Decimal("1.4")),
        ("70_90", Decimal("1.2")),
        ("90_110", Decimal(1)),
        ("110_130", Decimal("0.8")),
        ("above_130", Decimal("0.6")),
    )
}


def run(**given):
    inputs = {
        "currency": "PKR",
        "monthly_base_minor": 10_000_000,  # PKR 100,000 a month
        "fte": "1",
        "reference_minor": 120_000_000,  # PKR 1.2 million a year: CR 100
        "grade": "L4",
        "rating": "ME",
        "promotion_percent": None,
        "floor_exempt": False,
        "cells": CELLS,
        "manager_percent": None,
        **given,
    }
    return asr_increment.compute(inputs, LOADED)[1]


def test_the_recommendation_is_the_cell_raised_to_the_minimum():
    # L4 ME at CR 100: cell 6%, the minimum below CR 110 is 10% (section 10).
    out = run()
    assert (out["cr_band"], Decimal(out["cell_percent"])) == ("90_110", Decimal(6))
    assert out["floor_applies"] and out["lifted_by_floor"]
    assert out["recommended_percent"] == Decimal(10) and out["final_percent"] == Decimal(10)
    # Above the minimum's line the cell stands.
    high = run(monthly_base_minor=11_500_000)  # CR 115
    assert high["cr_band"] == "110_130" and not high["floor_applies"]
    assert high["recommended_percent"] == Decimal("4.8")
    # Exempt from the minimums (C-06): the cell.
    assert run(floor_exempt=True)["recommended_percent"] == Decimal(6)


def test_the_manager_moves_within_two_points_never_below_the_minimum():
    out = run(monthly_base_minor=11_500_000)  # recommended 4.8, no minimum
    assert (out["low_percent"], out["high_percent"]) == (Decimal("2.8"), Decimal("6.8"))
    lifted = run()  # recommended 10 by the minimum: the minimum holds
    assert (lifted["low_percent"], lifted["high_percent"]) == (Decimal(10), Decimal(12))
    assert run(manager_percent="11.5")["within_limit"] is True
    assert run(manager_percent="9.5")["within_limit"] is False
    # Never below 0.
    ni = run(rating="NI", monthly_base_minor=17_000_000)  # CR 170: 2 x 0.6 = 1.2
    assert ni["low_percent"] == Decimal(0)


def test_the_new_base_is_rounded_once_and_the_lines_add_up():
    out = run(monthly_base_minor=11_500_033, manager_percent="5.3")
    # 115,000.33 x 1.053 = 121,095.347... -> PKR 121,095 (whole rupees).
    assert out["new_monthly_base_minor"] == 12_109_500
    assert out["promotion_minor"] == 0
    assert out["merit_minor"] == 12_109_500 - 11_500_033
    # Cost for the budget bar: the annual base x FTE x the increase.
    assert out["cost_minor"] == 11_500_033 * 12
    assert out["spend_minor"] == round(Decimal(11_500_033 * 12) * Decimal("0.053"))


def test_a_promotion_comes_first_and_merit_follows_on_the_new_grade():
    # Promoted 10% from PKR 100,000 to L5: base 110,000, CR 110 against the
    # same reference: no minimum (below 110 only), the L5 cell.
    out = run(grade="L5", promotion_percent="10")
    assert out["grade_band"] == "L5" and out["cr_band"] == "110_130"
    assert not out["floor_applies"] and out["recommended_percent"] == Decimal("4.8")
    # 100,000 x 1.10 x 1.048 = 115,280.
    assert out["new_monthly_base_minor"] == 11_528_000
    assert out["promotion_minor"] == 1_000_000
    assert out["merit_minor"] == 528_000
    assert out["cost_minor"] == 11_000_000 * 12


def test_usd_rounds_to_cents():
    out = run(currency="USD", monthly_base_minor=1_234_567, reference_minor=14_814_804)
    # 12,345.67 x 1.10 = 13,580.237 -> 13,580.24.
    assert out["new_monthly_base_minor"] == 1_358_024


def test_the_adjustment_limit_is_a_rule():
    assert DESIGN.adjustment_points == Decimal(2)
    wide = DESIGN.model_copy(update={"adjustment_points": Decimal(3)})
    inputs = {
        "currency": "PKR",
        "monthly_base_minor": 11_500_000,
        "fte": "1",
        "reference_minor": 120_000_000,
        "grade": "L4",
        "rating": "ME",
        "promotion_percent": None,
        "floor_exempt": False,
        "cells": CELLS,
        "manager_percent": None,
    }
    out = asr_increment.compute(inputs, {"matrix_design": wide, "rounding": ROUNDING})[1]
    assert (out["low_percent"], out["high_percent"]) == (Decimal("1.8"), Decimal("7.8"))
    with pytest.raises(ValueError):
        rules.MatrixDesign.model_validate(
            {**plan_year_rules.RULES_2025["matrix_design"], "adjustment_points": "-1"}
        )


# ---- the ordering flags (A-255) ---------------------------------------------------------------


@dataclass
class Rec:
    person_ref: str
    rating: str
    cr_band: str
    budget_entity_ref: str = "JAZZWORLD"
    currency: str = "PKR"
    grade_band: str = "L3_L4"
    recommended_percent: Decimal = Decimal(0)


@dataclass
class Adjustment:
    percent: Decimal


def row(ref, rating, cr_band, final, **kw):
    return desk.Row(Rec(ref, rating, cr_band, **kw), Adjustment(Decimal(final)))  # type: ignore[arg-type]


RATINGS = ["EE", "ME", "NI"]
CRS = ["below_70", "70_90", "90_110", "110_130", "above_130"]


def test_a_higher_rating_or_a_lower_compa_ratio_given_less_is_flagged():
    rows = [
        row("A", "EE", "90_110", "5"),  # less than B, a lower rating in the same band
        row("B", "ME", "90_110", "6"),
        row("C", "ME", "70_90", "4"),  # less than B, a lower compa-ratio, the same rating
        row("D", "NI", "70_90", "1"),
    ]
    found = desk.ordering_flags(rows, RATINGS, CRS)
    assert [(f.lower.rec.person_ref, f.higher.rec.person_ref, f.why) for f in found] == [
        ("A", "B", "rating"),
        ("C", "B", "compa_ratio"),
    ]


def test_people_of_another_band_or_budget_are_never_compared():
    rows = [
        row("A", "EE", "90_110", "5"),
        row("B", "ME", "90_110", "6", grade_band="L5"),
        row("C", "ME", "90_110", "7", currency="USD"),
    ]
    assert desk.ordering_flags(rows, RATINGS, CRS) == []
