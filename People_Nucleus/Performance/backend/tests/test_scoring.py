"""The slider (plain BRD section 7; Developer BRD 6.2 and TST-01 to TST-04 *;
A-69, A-70, A-121, A-126): pure functions, no database."""

from decimal import Decimal

import pytest

from app.scorecards import scoring
from app.scorecards.scoring import Curve, Levels, LineScore

D = Decimal

V1 = Curve(1, D(0), D(60), D(100), D(150))
LEVELS = Levels(target_value=D(100), threshold=D(90), target=D(100), stretch=D(115))


def credit(actual: str, levels: Levels = LEVELS) -> D:
    return scoring.credit(scoring.achievement(D(actual), levels), levels, V1)


@pytest.mark.parametrize(
    ("actual", "expected"),
    [
        ("85", D(0)),  # TST-01: below threshold
        ("95", D(80)),  # TST-02: between threshold and target
        ("120", D(150)),  # TST-04: above stretch, capped
        ("90", D(60)),  # at threshold
        ("100", D(100)),  # at target
        ("115", D(150)),  # at stretch
    ],
)
def test_the_slider_at_the_brds_points(actual, expected):
    assert credit(actual) == expected


def test_tst_03_between_target_and_stretch():
    assert round(credit("108"), 2) == D("126.67")


def test_the_plain_brds_worked_example():
    """Revenue target PKR 100 million, threshold 90%, stretch 115% (section 7)."""
    levels = Levels(D(100_000_000), D(90), D(100), D(115))
    assert credit("95000000", levels) == D(80)
    assert round(credit("108000000", levels)) == 127  # "about 127%"
    assert credit("120000000", levels) == D(150)


def test_lower_is_better_uses_target_over_actual():
    """A-69; Developer BRD 6.2 *: target ÷ actual × 100."""
    cost = Levels(D(100), D(90), D(100), D(115), better="lower")
    assert scoring.achievement(D(80), cost) == D(125)
    assert credit("80", cost) == D(150)  # 125% beats stretch
    assert credit("100", cost) == D(100)
    assert credit("120", cost) == D(0)  # 83.3% is below threshold
    # Nothing spent beats every level.
    assert credit("0", cost) == D(150)


def test_equal_threshold_and_target_pays_target_from_there():
    flat = Levels(D(100), D(100), D(100), D(110))
    assert credit("99", flat) == D(0)
    assert credit("100", flat) == D(100)
    assert credit("105", flat) == D(125)


def test_levels_are_missing_without_all_four_or_with_a_zero_target():
    assert scoring.levels_of(None, D(90), D(100), D(115), "higher") is None
    assert scoring.levels_of(D(100), None, D(100), D(115), "higher") is None
    assert scoring.levels_of(D(100), D(90), D(100), None, "higher") is None
    assert scoring.levels_of(D(0), D(90), D(100), D(115), "higher") is None
    assert scoring.levels_of(D(100), D(90), D(100), D(115), "lower").better == "lower"


def test_a_lines_status():
    """A-70: scored only from a whole-year number; levels missing comes first."""
    assert scoring.score_line(None, D(95), True, V1).status == "levels_missing"
    assert scoring.score_line(LEVELS, None, False, V1).status == "no_result"
    assert scoring.score_line(LEVELS, None, True, V1).status == "no_full_year"
    scored = scoring.score_line(LEVELS, D(95), True, V1)
    assert (scored.status, scored.achievement, scored.credit) == ("scored", D(95), D(80))


def test_the_score_is_the_weighted_sum_once_every_line_is_scored():
    """Section 7; A-121: no partial score."""
    a = LineScore("scored", D(95), D(80))
    b = LineScore("scored", D(120), D(150))
    assert scoring.scorecard_score([(D("0.6"), a), (D("0.4"), b)]) == D(108)
    assert scoring.scorecard_score([(D("0.6"), a), (D("0.4"), LineScore("no_full_year"))]) is None
    assert scoring.scorecard_score([]) is None


def test_reached_so_far_is_a_share_of_the_years_target():
    assert scoring.reached(D(62), D(100)) == D(62)
    assert scoring.reached(D(62), None) is None
    assert scoring.reached(D(62), D(0)) is None


def test_a_later_curve_version_pays_differently_and_says_so():
    """A-126: the curve is data with a version."""
    v2 = Curve(2, D(0), D(50), D(100), D(200))
    assert scoring.credit(D(95), LEVELS, v2) == D(75)
    assert scoring.credit(D(95), LEVELS, V1) == D(80)


# ---- the final score after the underpin (section 7; A-134; TST-21 *) ----------------------


@pytest.mark.parametrize(
    ("score", "penalty", "final"),
    [
        ("103", "0.2", "82.4"),  # section 7's own example
        ("103", "0", "103"),
        ("103", "1", "0"),  # a 100% penalty removes the score
        ("103", None, "103"),  # no underpin recorded
    ],
)
def test_the_final_score_after_the_underpin(score, penalty, final):
    found = scoring.final_score(Decimal(score), None if penalty is None else Decimal(penalty))
    assert found == Decimal(final)
