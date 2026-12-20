"""The merit matrix calculator and who is in the salary review, pure (plan
R3-4A; plain BRD section 10; Developer BRD merit_matrix, 6.7, 6.8 and TST-18
*; owner's answers A-241 to A-245): the matrix spends its budget, higher
ratings and lower compa-ratios never get less, the minimums are kept, and the
same inputs always give the same matrix. Made-up people only."""

import random
from datetime import date
from decimal import Decimal

import pytest

from app.platform.people import PayRecord, PaySegment, Person
from app.platform.stand_in import plan_year_rules
from app.reward import canonical, rules
from app.reward.calculators import merit_matrix
from app.salary_review import population

RATINGS = ["EE", "ME", "NI"]
CRS = ["below_70", "70_90", "90_110", "110_130", "above_130"]
BANDS = ["L1_L2", "L3_L4", "L5"]
SPLIT = [
    {"grade_band": "L1_L2", "share_percent": "43"},
    {"grade_band": "L3_L4", "share_percent": "50"},
    {"grade_band": "L5", "share_percent": "7"},
]
WEIGHTS = {"EE": "1.5", "ME": "1", "NI": "0.4"}
CR_WEIGHTS = dict(zip(CRS, ("1.4", "1.2", "1", "0.8", "0.6"), strict=True))


def inputs(people, budget=1_000_000, **changes):
    found = {
        "currency": "PKR",
        "budget_minor": budget,
        "band_split": SPLIT,
        "grade_bands": BANDS,
        "ratings": RATINGS,
        "cr_bands": CRS,
        "rating_weights": WEIGHTS,
        "cr_weights": CR_WEIGHTS,
        "zero_cells": [],
        "people": people,
    }
    return canonical.plain({**found, **changes})


def person(band, rating, cr, cost, floor=None):
    return {
        "grade_band": band,
        "rating": rating,
        "cr_band": cr,
        "cost_minor": cost,
        "floor_percent": floor,
    }


def everyone(cost=10_000_000):
    """One person in every cell."""
    return [person(b, r, c, cost) for b in BANDS for r in RATINGS for c in CRS]


def solve(given):
    _, out = merit_matrix.compute(given, {})
    return out


def cells(out):
    return {
        (c["grade_band"], c["rating"], c["cr_band"]): Decimal(c["percent"]) for c in out["cells"]
    }


def assert_in_order(out):
    found = cells(out)
    for band in BANDS:
        for c in CRS:
            column = [found[(band, r, c)] for r in RATINGS]
            assert column == sorted(column, reverse=True)
        for r in RATINGS:
            row = [found[(band, r, c)] for c in CRS]
            assert row == sorted(row, reverse=True)
    assert out["checks"]["rating_order"] and out["checks"]["cr_order"]


# ---- the matrix ---------------------------------------------------------------------------


def test_the_matrix_spends_its_budget_band_by_band():
    out = solve(inputs(everyone(), budget=50_000_000))
    assert out["within_tolerance"] and out["problems"] == []
    assert abs(out["difference_minor"]) * 1000 <= 50_000_000
    shares = {b["grade_band"]: b for b in out["bands"]}
    assert shares["L1_L2"]["budget_minor"] == 21_500_000
    assert shares["L5"]["budget_minor"] == 3_500_000
    for band in out["bands"]:
        assert abs(band["spend_minor"] - band["budget_minor"]) <= 1_000
    assert_in_order(out)


def test_a_cell_is_the_scale_times_the_rating_and_compa_ratio_weights():
    out = solve(inputs(everyone(), budget=50_000_000))
    found = cells(out)
    # Within a band, EE on below 70 over ME on 90 to 110 is 1.5 x 1.4 / 1.
    ratio = found[("L3_L4", "EE", "below_70")] / found[("L3_L4", "ME", "90_110")]
    assert abs(ratio - Decimal("2.1")) < Decimal("0.0001")


def test_a_minimum_lifts_a_person_and_the_rest_share_what_remains():
    people = [
        person("L1_L2", "ME", "90_110", 10_000_000, floor="14"),
        person("L1_L2", "EE", "110_130", 10_000_000),
        person("L3_L4", "ME", "90_110", 10_000_000),
        person("L5", "ME", "90_110", 10_000_000),
    ]
    out = solve(inputs(people, budget=4_000_000))
    band = next(b for b in out["bands"] if b["grade_band"] == "L1_L2")
    assert band["lifted_by_floor"] == 1 and out["lifted_by_floor"] == 1
    # 43% of 4,000,000 is 1,720,000: the minimum costs 1,400,000, the EE gets 320,000.
    assert cells(out)[("L1_L2", "EE", "110_130")] == Decimal("3.2")
    assert out["within_tolerance"]


def test_minimums_that_cost_more_than_the_band_are_a_problem():
    people = [person(b, "ME", "90_110", 10_000_000, floor="50") for b in BANDS]
    out = solve(inputs(people, budget=1_000_000))
    assert "minimums_exceed_budget" in out["problems"]
    assert not out["within_tolerance"]


def test_a_band_with_budget_and_nobody_in_it_cannot_spend_it():
    out = solve(inputs([person("L1_L2", "ME", "90_110", 10_000_000)], budget=1_000_000))
    assert "band_empty" in out["problems"] and not out["within_tolerance"]
    empty = next(b for b in out["bands"] if b["grade_band"] == "L5")
    assert empty["problem"] == "band_empty"
    assert all(c["percent"] is None for c in out["cells"] if c["grade_band"] == "L5")


def test_a_no_increase_cell_is_zero_and_the_rest_spend_the_budget():
    zero = [{"grade_band": b, "rating": "NI", "cr_band": "above_130"} for b in BANDS]
    out = solve(inputs(everyone(), budget=50_000_000, zero_cells=zero))
    found = cells(out)
    assert all(found[(b, "NI", "above_130")] == 0 for b in BANDS)
    assert out["within_tolerance"]
    assert_in_order(out)


def test_the_same_inputs_always_give_the_same_matrix():
    given = inputs(everyone(), budget=50_000_000)
    first, second = solve(given), solve(given)
    assert canonical.digest(first) == canonical.digest(second)
    shuffled = dict(given, people=list(reversed(given["people"])))
    assert canonical.digest(solve(shuffled)["cells"]) == canonical.digest(first["cells"])


@pytest.mark.parametrize(
    ("changes", "code"),
    [
        ({"rating_weights": {"EE": "1.5", "ME": "1"}}, "weights_missing"),
        ({"rating_weights": {"EE": "0.9", "ME": "1", "NI": "0.4"}}, "rating_weights_out_of_order"),
        ({"cr_weights": {**CR_WEIGHTS, "below_70": "0.5"}}, "cr_weights_out_of_order"),
        ({"rating_weights": {"EE": "1.5", "ME": "1", "NI": "0"}}, "weights_not_positive"),
        ({"band_split": SPLIT[:2]}, "band_split_invalid"),
        (
            {"zero_cells": [{"grade_band": "L9", "rating": "NI", "cr_band": "above_130"}]},
            "zero_cell_unknown",
        ),
        (
            # ME above 130 at 0 while NI above 130 is not: NI would get more.
            {"zero_cells": [{"grade_band": "L5", "rating": "ME", "cr_band": "above_130"}]},
            "zero_cells_break_order",
        ),
    ],
)
def test_settings_that_cannot_make_a_matrix_are_named(changes, code):
    assert code in merit_matrix.problems(inputs([], **changes))


def test_tst_18_a_population_of_3000_spends_its_budget_without_an_inversion():
    """Developer BRD TST-18 *: the solver's matrix spends the budget within
    0.1% and never pays a higher rating or a lower compa-ratio less."""
    picker = random.Random(18)  # noqa: S311 (made-up people, not secrets)
    floors = {"L1_L2": {"ME": "12", "EE": "17"}, "L3_L4": {"ME": "10", "EE": "15"}}
    people = []
    for _ in range(3000):
        band = picker.choices(BANDS, weights=(55, 40, 5))[0]
        rating = picker.choices(RATINGS, weights=(20, 70, 10))[0]
        cr = picker.choices(CRS, weights=(5, 20, 45, 20, 10))[0]
        cost = picker.randint(1_500_000, 30_000_000) * 100
        below_110 = CRS.index(cr) <= 2
        floor = floors.get(band, {}).get(rating) if below_110 else None
        people.append(person(band, rating, cr, cost, floor))
    total = sum(p["cost_minor"] for p in people)
    out = solve(inputs(people, budget=total * 12 // 100, band_split=SPLIT))
    assert out["problems"] == []
    assert out["within_tolerance"]
    assert abs(out["difference_minor"]) * 1000 <= out["budget_minor"]
    assert out["people"] == 3000 and out["lifted_by_floor"] > 0
    assert_in_order(out)


# ---- who is in the review -------------------------------------------------------------------

YEAR = 2091
RULE = rules.AsrEligibility(effective_month=1, effective_day=1)
DESIGN = rules.MatrixDesign.model_validate(
    dict(plan_year_rules.RULES_2025["matrix_design"], cr_reference="market_median")
)
SCALE = rules.RatingScale.model_validate(plan_year_rules.RULES_2025["rating_scale"])
REFERENCES = {
    ("SPECIALIST", "L3"): population.Reference("PKR", 400_000_000, 380_000_000),
    ("ASSOCIATE", "L1"): population.Reference("PKR", 200_000_000, None),
    ("EXECUTIVE", "ELT"): population.Reference("PKR", 2_000_000_000, None),
}


def assess(
    *,
    grade="L3",
    entity="JAZZCASH",
    joined=date(2080, 1, 1),
    left=None,
    rating="ME",
    job="SPECIALIST",
    currency="PKR",
    monthly=30_000_000,
    design=DESIGN,
):
    who = Person("P900", "Made-up person", "POS-900", grade, "P901", entity, "SBU", joined, left)
    record = PayRecord(
        "P900",
        currency,
        monthly,
        Decimal("1.00"),
        (PaySegment(joined, left, entity, "SBU", grade),),
        job_code=job,
    )
    return population.assess(
        YEAR, who, record, rating, rule=RULE, design=design, scale=SCALE, references=REFERENCES
    )


def test_someone_ordinary_is_placed_with_their_compa_ratio_band_and_cost():
    placed = assess()
    assert placed.in_matrix and placed.reasons == []
    assert placed.grade_band == "L3_L4"
    assert placed.cr == Decimal(90)  # 360,000,000 / 400,000,000
    assert placed.cr_band == "90_110"
    assert placed.cost_minor == Decimal(360_000_000)
    assert placed.floor_percent == Decimal(10)  # L3 ME below 110


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({"entity": "MMBL"}, "entity_not_in_review"),
        ({"left": date(YEAR, 12, 31)}, "not_active_on_effective_date"),
        ({"joined": date(YEAR, 10, 1)}, "joined_after_cutoff"),
        ({"rating": None}, "no_rating"),
        ({"rating": "U"}, "rating_not_in_review"),
        ({"grade": "ELT", "job": "EXECUTIVE"}, "no_grade_band"),
        ({"job": None}, "no_job_code"),
        ({"job": "ASSOCIATE"}, "no_reference"),  # the benchmark has it at L1 only
        ({"currency": "USD"}, "no_reference"),  # never another currency's reference
    ],
)
def test_each_reason_to_be_left_out_is_named(changes, reason):
    placed = assess(**changes)
    assert not placed.in_matrix and reason in placed.reasons


def test_every_reason_that_holds_is_listed():
    placed = assess(entity="MMBL", rating="U", job=None)
    assert placed.reasons == ["entity_not_in_review", "rating_not_in_review", "no_job_code"]


def test_the_cut_off_day_itself_is_in():
    assert assess(joined=date(YEAR, 9, 30)).in_matrix


def test_a_last_quarter_joiner_of_the_year_before_gets_no_minimum():
    placed = assess(joined=date(YEAR - 1, 11, 15))
    assert placed.in_matrix and placed.floor_exempt and placed.floor_percent is None


def test_no_minimum_at_or_above_its_compa_ratio_line():
    assert assess(monthly=36_666_667).floor_percent is None  # CR just over 110


def test_the_range_midpoint_when_the_year_measures_against_it():
    design = DESIGN.model_copy(update={"cr_reference": "range_midpoint"})
    placed = assess(monthly=38_000_000, design=design)
    assert placed.cr == Decimal(120) and placed.cr_band == "110_130"


def test_a_budget_is_the_entitys_own_else_the_groups():
    placed = assess()
    own = {("JAZZCASH", "PKR"): 1, ("JAZZWORLD", "PKR"): 2}
    assert population.budget_key(placed, own) == ("JAZZCASH", "PKR")
    assert population.budget_key(placed, {("JAZZWORLD", "PKR"): 2}) == ("JAZZWORLD", "PKR")
    assert population.budget_key(placed, {("JAZZWORLD", "USD"): 2}) is None
