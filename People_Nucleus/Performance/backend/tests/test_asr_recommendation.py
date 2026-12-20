"""The salary review's per-person arithmetic (plan R3-4A; plain BRD section 10;
Developer BRD 6.1, 6.7, 6.8 and TST-14 to TST-17 *): compa-ratio, its band,
the matrix cell and the minimum increase, on the BRD's 2026 Finance matrix and
2026 design rules. The Matrix Builder is the rest of plan R3-4A."""

from decimal import Decimal

import pytest

from app.platform.stand_in import plan_year_rules
from app.reward import asr, rules

DESIGN = rules.parse("matrix_design", plan_year_rules.RULES_2025["matrix_design"])
SCALE = rules.parse("rating_scale", plan_year_rules.RULES_2025["rating_scale"])
ROUNDING = rules.parse("rounding", plan_year_rules.RULES_2025["rounding"])
BANDS = ["below_70", "70_90", "90_110", "110_130", "above_130"]

# The plain BRD's table "What the 2026 matrix looked like (Finance, awarded
# increments)"; "-" is a blank cell.
FINANCE_2026 = {
    ("L1_L2", "EE"): "24.0 21.0 19.5 15.7 15.2",
    ("L1_L2", "ME"): "17.2 14.6 12.2 10.4 10.0",
    ("L1_L2", "NI"): "6.0 5.4 4.7 3.5 -",
    ("L3_L4", "EE"): "22.3 19.7 16.0 11.6 9.2",
    ("L3_L4", "ME"): "15.5 14.2 11.5 10.4 8.6",
    ("L3_L4", "NI"): "4.0 4.5 4.0 3.5 -",
    ("L5", "EE"): "16.1 18.4 15.0 15.0 -",
    ("L5", "ME"): "18.8 11.6 9.2 10.1 6.0",
}
MATRIX = {
    (grade_band, rating, band): Decimal(value)
    for (grade_band, rating), row in FINANCE_2026.items()
    for band, value in zip(BANDS, row.split(), strict=True)
    if value != "-"
}


def cr_of(value: str) -> Decimal:
    return Decimal(value)


# ---- the BRD's golden tests --------------------------------------------------------------


def test_tst_14_the_cell_for_an_l3_ee_on_a_compa_ratio_of_85_is_19_7():
    found = asr.recommend(grade="L3", rating="EE", cr=cr_of("85"), matrix=MATRIX, design=DESIGN)
    assert (found.grade_band, found.cr_band) == ("L3_L4", "70_90")
    assert found.cell_percent == Decimal("19.7")
    # The floor (L3 EE 15%) is below the cell: the cell stands (plain BRD, worked example).
    assert found.floor_percent == Decimal("15") and found.floor_applies
    assert found.percent == Decimal("19.7") and not found.lifted_by_floor


def test_tst_15_an_l1_me_on_100_is_lifted_from_12_2_to_the_14_floor():
    found = asr.recommend(grade="L1", rating="ME", cr=cr_of("100"), matrix=MATRIX, design=DESIGN)
    assert found.cell_percent == Decimal("12.2")
    assert found.percent == Decimal("14") and found.lifted_by_floor
    assert asr.rounded(found.percent, ROUNDING) == Decimal("14.0")


def test_tst_16_the_same_person_exempt_from_minimums_keeps_the_cell():
    found = asr.recommend(
        grade="L1", rating="ME", cr=cr_of("100"), matrix=MATRIX, design=DESIGN, floor_exempt=True
    )
    assert found.percent == Decimal("12.2")
    assert found.floor_exempt and not found.floor_applies and not found.lifted_by_floor


def test_tst_17_there_is_no_floor_from_a_compa_ratio_of_110():
    found = asr.recommend(grade="L5", rating="ME", cr=cr_of("120"), matrix=MATRIX, design=DESIGN)
    assert found.cr_band == "110_130" and found.cell_percent == Decimal("10.1")
    assert not found.floor_applies and found.percent == Decimal("10.1")


# ---- compa-ratio and its bands ------------------------------------------------------------


def test_the_compa_ratio_is_salary_over_the_reference_times_100_at_full_precision():
    cr = asr.compa_ratio(salary_minor=1_066_981_00, reference_minor=1_300_000_00)
    assert cr.quantize(Decimal("0.0001")) == Decimal("82.0755")
    assert asr.compa_ratio(500, 500) == Decimal(100)
    with pytest.raises(ValueError):
        asr.compa_ratio(1, 0)


@pytest.mark.parametrize(
    ("cr", "band"),
    [
        ("0", "below_70"),
        ("69.999", "below_70"),
        ("70", "70_90"),  # lower-inclusive: the edge belongs to the band above it
        ("89.99", "70_90"),
        ("90", "90_110"),
        ("109.99", "90_110"),
        ("110", "110_130"),
        ("130", "above_130"),
        ("250", "above_130"),
    ],
)
def test_bands_are_lower_inclusive_by_default(cr, band):
    assert asr.cr_band_of(cr_of(cr), DESIGN) == band


def test_upper_inclusive_is_the_other_answer_to_u_03_and_a_setting_only():
    upper = DESIGN.model_copy(update={"band_edges": "upper_inclusive"})
    assert [asr.cr_band_of(cr_of(v), upper) for v in ("70", "90", "110", "130")] == [
        "below_70",
        "70_90",
        "90_110",
        "110_130",
    ]
    assert asr.cr_band_of(cr_of("130.01"), upper) == "above_130"


# ---- floors ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("grade", "rating", "floor"),
    [
        ("L1", "ME", "14"),
        ("L1", "EE", "19"),
        ("L2", "ME", "12"),
        ("L2", "EE", "17"),
        ("L3", "ME", "10"),
        ("L4", "EE", "15"),
        ("L5", "ME", "10"),
    ],
)
def test_the_2026_floors_by_grade_and_rating(grade, rating, floor):
    assert asr.floor_for(grade, rating, DESIGN).min_increase_percent == Decimal(floor)


def test_ni_has_no_floor_and_keeps_its_cell_below_110():
    found = asr.recommend(grade="L3", rating="NI", cr=cr_of("60"), matrix=MATRIX, design=DESIGN)
    assert found.floor_percent is None and not found.floor_applies
    assert found.percent == Decimal("4.0")


def test_the_floor_applies_strictly_below_its_line():
    below = asr.recommend(grade="L4", rating="ME", cr=cr_of("109.99"), matrix=MATRIX, design=DESIGN)
    assert below.floor_applies and below.percent == Decimal("11.5")  # the cell is above 10
    on_line = asr.recommend(grade="L4", rating="ME", cr=cr_of("110"), matrix=MATRIX, design=DESIGN)
    assert not on_line.floor_applies


def test_a_floor_above_the_cell_lifts_it_and_below_it_does_not():
    # L3 EE below 70: cell 22.3, floor 15: the cell. L5 ME at 90-110: cell 9.2, floor 10: the floor.
    high = asr.recommend(grade="L3", rating="EE", cr=cr_of("50"), matrix=MATRIX, design=DESIGN)
    assert high.percent == Decimal("22.3") and not high.lifted_by_floor
    low = asr.recommend(grade="L5", rating="ME", cr=cr_of("100"), matrix=MATRIX, design=DESIGN)
    assert low.cell_percent == Decimal("9.2")
    assert low.percent == Decimal("10") and low.lifted_by_floor


# ---- cells the matrix does not hold -------------------------------------------------------


def test_a_blank_cell_is_never_guessed():
    # The 2026 grid has no L5 EE cell above 130 (C-07): no number, and the reason.
    found = asr.recommend(grade="L5", rating="EE", cr=cr_of("140"), matrix=MATRIX, design=DESIGN)
    assert found.cell_percent is None and found.percent is None
    assert found.problem == "cell_blank" and found.cr_band == "above_130"


def test_an_explicit_zero_is_a_cell_not_a_blank():
    matrix = MATRIX | {("L3_L4", "NI", "above_130"): Decimal(0)}
    found = asr.recommend(grade="L3", rating="NI", cr=cr_of("140"), matrix=matrix, design=DESIGN)
    assert found.problem is None and found.percent == Decimal(0)


def test_a_grade_no_band_lists_has_no_recommendation():
    found = asr.recommend(grade="ELT", rating="ME", cr=cr_of("100"), matrix=MATRIX, design=DESIGN)
    assert found.problem == "no_grade_band" and found.percent is None


# ---- who takes part, and rounding ------------------------------------------------------------


def test_u_takes_no_part_in_the_review_and_the_others_do():
    assert [asr.rating_gets_a_review(SCALE, r) for r in ("EE", "ME", "NI", "U")] == [
        True,
        True,
        True,
        False,
    ]
    assert asr.rating_gets_a_review(SCALE, "XX") is False


def test_the_increment_is_rounded_once_to_one_place_half_up():
    assert asr.rounded(Decimal("12.25"), ROUNDING) == Decimal("12.3")
    assert asr.rounded(Decimal("12.24999"), ROUNDING) == Decimal("12.2")
    assert asr.rounded(Decimal("14"), ROUNDING) == Decimal("14.0")
