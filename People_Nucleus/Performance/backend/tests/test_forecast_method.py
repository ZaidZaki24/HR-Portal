"""The Forecast Agent's method (plan R2-3C; section 7; A-138 to A-148), on
worked examples. Pure functions: no database."""

from decimal import Decimal

import pytest

from app.agents import forecast_method as fm
from app.scorecards import scoring

D = Decimal

CURVE = scoring.Curve(1, D(0), D(60), D(100), D(150))
LEVELS = scoring.Levels(D(120), D(90), D(100), D(115))  # 108 / 120 / 138 in the unit


def months(*values: int) -> list[D]:
    return [D(v) for v in values]


def close(value: D | None, expected: str) -> bool:
    return value is not None and abs(value - D(expected)) < D("0.0001")


def test_a_steady_pace_lands_on_the_run_rate():
    f = fm.forecast_line(months(10, 10, 10), "sum", None, LEVELS, CURVE)
    assert (f.likely, f.low, f.high) == (D(120), D(120), D(120))
    assert f.likely_achievement == D(100)
    assert f.credit_likely == D(100)
    assert f.band == "on_track"
    assert f.pattern == "even" and f.why_even == fm.NO_LAST_YEAR
    # What each of the 9 months left must bring: (108 - 30) / 9, (120 - 30) / 9, (138 - 30) / 9.
    assert close(f.needed.threshold, "8.6667")
    assert f.needed.target == D(10)
    assert f.needed.stretch == D(12)


def test_the_range_runs_from_the_weakest_month_to_the_strongest():
    f = fm.forecast_line(months(8, 10, 12), "sum", None, LEVELS, CURVE)
    assert f.likely == D(120)
    assert f.low == D(30 + 8 * 9)  # 102: 85% of target, below threshold
    assert f.high == D(30 + 12 * 9)  # 138: 115%, the stretch
    assert (f.credit_worst, f.credit_best) == (D(0), D(150))


def test_last_years_pattern_adjusts_the_run_rate():
    # Last year: a quiet first half and a busy second (mean 10).
    last_year = months(5, 5, 5, 5, 5, 5, 15, 15, 15, 15, 15, 15)
    f = fm.forecast_line(months(6, 6, 6), "sum", last_year, LEVELS, CURVE)
    # 18 so far at half pace: 12 a "normal" month; the rest holds 10.5 of them.
    assert f.likely == D(18 + 12 * D("10.5"))
    assert f.pattern == "last_year" and f.why_even is None
    # The plain run-rate would have said 72.
    assert fm.forecast_line(months(6, 6, 6), "sum", None, LEVELS, CURVE).likely == D(72)


def test_a_pattern_with_a_month_at_zero_is_not_used():
    last_year = months(0, 5, 5, 5, 5, 5, 15, 15, 15, 15, 15, 15)
    f = fm.forecast_line(months(10, 10, 10), "sum", last_year, LEVELS, CURVE)
    assert f.pattern == "even" and f.why_even == fm.LAST_YEAR_NOT_POSITIVE
    assert f.likely == D(120)


def test_an_average_line_is_projected_on_its_monthly_level():
    levels = scoring.Levels(D(45), D(90), D(100), D(115))  # NPS 45 for the year
    f = fm.forecast_line(months(40, 42, 44), "average", None, levels, CURVE)
    assert f.likely == D(42)
    assert f.low == D("40.5") and f.high == D("43.5")
    # For a year average of 45, the nine months left must average (540 - 126) / 9.
    assert f.needed.target == D(46)


def test_lower_is_better_lines_read_the_levels_the_other_way():
    levels = scoring.Levels(D(100), D(90), D(100), D(115), "lower")
    f = fm.forecast_line(months(9, 9, 9), "sum", None, levels, CURVE)
    assert f.likely == D(108)
    assert close(f.likely_achievement, "92.5926")  # 100 ÷ 108
    assert f.band == "at_risk"
    # At most 100 × 100 ÷ 90 = 111.11 for the year to stay at threshold.
    assert close(f.needed.threshold, str((D(100) * 100 / 90 - 27) / 9))
    assert f.needed.target == D("73") / 9


def test_below_threshold_is_off_track():
    f = fm.forecast_line(months(8, 8, 8), "sum", None, LEVELS, CURVE)
    assert f.likely == D(96)  # 80% of target
    assert f.band == "off_track" and f.credit_likely == D(0)


def test_a_line_without_levels_is_projected_but_not_banded():
    f = fm.forecast_line(months(10, 10, 10), "sum", None, None, CURVE)
    assert f.likely == D(120)
    assert f.band is None and f.needed is None and f.credit_likely is None


def test_a_closed_year_is_its_own_forecast():
    f = fm.forecast_line(months(*[10] * 12), "sum", None, LEVELS, CURVE)
    assert (f.likely, f.low, f.high) == (D(120), D(120), D(120))
    assert f.needed is None


@pytest.mark.parametrize(
    ("count", "pattern", "level"),
    [(6, True, "high"), (5, True, "medium"), (6, False, "medium"), (3, False, "low")],
)
def test_confidence_comes_from_the_months_and_the_pattern(count, pattern, level):
    last_year = months(*[10] * 12) if pattern else None
    f = fm.forecast_line(months(*[10] * count), "sum", last_year, LEVELS, CURVE)
    assert f.confidence.level == level
    assert f.confidence.reason


def test_the_projected_score_is_the_weighted_sum_once_every_line_has_a_credit():
    on_target = fm.forecast_line(months(10, 10, 10), "sum", None, LEVELS, CURVE)  # 100
    spread = fm.forecast_line(months(8, 10, 12), "sum", None, LEVELS, CURVE)  # 100, 0..150
    score = fm.projected_score([(D("0.6"), on_target), (D("0.4"), spread)])
    assert score == fm.ProjectedScore(D(100), D(60), D(120))
    no_levels = fm.forecast_line(months(10, 10, 10), "sum", None, None, CURVE)
    assert fm.projected_score([(D("0.6"), on_target), (D("0.4"), no_levels)]) is None


def test_no_months_no_forecast():
    with pytest.raises(ValueError):
        fm.forecast_line([], "sum", None, LEVELS, CURVE)
