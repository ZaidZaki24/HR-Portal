"""The Scorecard Forecast Agent's method (plan R2-3C; plain BRD section 7:
"simple, explainable methods — year-to-date run-rate adjusted for last
year's monthly pattern"; AGT-05 `*`: "statistics in code").

Pure functions over numbers: no database, no clock, no model, like
`scorecards/scoring.py`, whose slider it reuses. Nothing here is ever read
by a pay calculation (section 7; `tests/test_data_boundaries.py`).

For one line, from its closed months v1..vM (A-138):
- The pattern: last year's months as a seasonal index, s_i = x_i ÷ mean(x),
  when a matching line has all twelve (A-140) and none is zero or below;
  otherwise even months (s_i = 1), the plain year-to-date run-rate.
- The likely pace is Σv ÷ Σs over the months so far; each month's own pace
  is v_i ÷ s_i. The range goes from the weakest month's pace to the
  strongest's (A-141).
- The year: the months so far plus the pace times what is left of the
  pattern; for a line counted as an average (A-139), that divided by 12.
- The run-rate needed for threshold, target and stretch: what each month
  left must bring, on average, for the year to reach that level.
- The band (A-142): off track below threshold, at risk below target, on
  track otherwise; none without levels.
- Confidence (A-148): high with 6 or more months and last year's pattern,
  low with fewer and no pattern, medium otherwise.
- The projected score (A-147): the weighted sum of the lines' credits on the
  payout curve, only once every line has one.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from app.agents.gateway import Confidence
from app.scorecards import scoring

# Kept with every snapshot, so a change of method shows in the track record.
METHOD_VERSION = 1
MONTHS = 12
CONFIDENT_MONTHS = 6

Counted = Literal["sum", "average"]
Pattern = Literal["last_year", "even"]
Band = Literal["on_track", "at_risk", "off_track"]

NO_LAST_YEAR = "No line for the same measure last year has all 12 months closed."
LAST_YEAR_NOT_POSITIVE = "Last year's months include zero or less, so its pattern is not used."


@dataclass(frozen=True)
class Seasonality:
    indices: tuple[Decimal, ...]  # twelve, averaging 1
    pattern: Pattern
    why_even: str | None = None


def seasonality(last_year: Sequence[Decimal] | None) -> Seasonality:
    """Last year's monthly pattern, or even months and why."""
    even = tuple(Decimal(1) for _ in range(MONTHS))
    if last_year is None or len(last_year) != MONTHS:
        return Seasonality(even, "even", NO_LAST_YEAR)
    if any(x <= 0 for x in last_year):
        return Seasonality(even, "even", LAST_YEAR_NOT_POSITIVE)
    mean = sum(last_year, Decimal(0)) / MONTHS
    return Seasonality(tuple(x / mean for x in last_year), "last_year")


def level_value(levels: scoring.Levels, percent: Decimal) -> Decimal | None:
    """The value in the line's unit at a level given as a percentage of
    target (90 / 100 / 115). Lower is better: achievement is target ÷ actual,
    so the value is target × 100 ÷ percent."""
    if levels.better == "lower":
        if percent <= 0:
            return None
        return levels.target_value * scoring.HUNDRED / percent
    return levels.target_value * percent / scoring.HUNDRED


@dataclass(frozen=True)
class Needed:
    """What each month left must bring, on average; for a lower-is-better
    line, at most this much. None where it cannot be worked out."""

    threshold: Decimal | None
    target: Decimal | None
    stretch: Decimal | None


@dataclass(frozen=True)
class LineForecast:
    months_used: int
    pattern: Pattern
    why_even: str | None
    likely: Decimal  # the year's value, in the line's unit
    low: Decimal  # the range, lowest value first whichever side is better
    high: Decimal
    likely_achievement: Decimal | None  # None without levels, or beyond every level
    credit_likely: Decimal | None  # None without levels
    credit_worst: Decimal | None
    credit_best: Decimal | None
    band: Band | None
    needed: Needed | None  # None without levels, or with no month left
    confidence: Confidence


def _band(achievement: Decimal, levels: scoring.Levels) -> Band:
    if achievement < levels.threshold:
        return "off_track"
    if achievement < levels.target:
        return "at_risk"
    return "on_track"


def _confidence(months: int, pattern: Pattern) -> Confidence:
    enough = months >= CONFIDENT_MONTHS
    if enough and pattern == "last_year":
        return Confidence(
            "high", f"{months} closed months, adjusted for last year's monthly pattern."
        )
    if not enough and pattern == "even":
        return Confidence(
            "low",
            f"Only {months} closed months, and no pattern from last year to adjust for.",
        )
    if enough:
        return Confidence("medium", f"{months} closed months, but no pattern from last year.")
    return Confidence(
        "medium", f"Adjusted for last year's pattern, but only {months} closed months."
    )


def forecast_line(
    months: Sequence[Decimal],
    counted: Counted,
    last_year: Sequence[Decimal] | None,
    levels: scoring.Levels | None,
    curve: scoring.Curve,
) -> LineForecast:
    """One line's forecast from its closed months (January first)."""
    m = len(months)
    if not 1 <= m <= MONTHS:
        raise ValueError("A forecast needs between 1 and 12 closed months.")
    season = seasonality(last_year)
    s = season.indices
    done = sum(months, Decimal(0))
    rest = sum(s[m:], Decimal(0))
    paces = [v / s[i] for i, v in enumerate(months)]
    likely_pace = done / sum(s[:m], Decimal(0))

    def year(pace: Decimal) -> Decimal:
        total = done + pace * rest
        return total if counted == "sum" else total / MONTHS

    likely, low, high = year(likely_pace), year(min(paces)), year(max(paces))

    achievement = credit_likely = credit_worst = credit_best = None
    band: Band | None = None
    needed = None
    if levels is not None:
        a = scoring.achievement(likely, levels)
        achievement = None if a.is_infinite() else a
        band = _band(a, levels)
        credit_likely = scoring.credit(a, levels, curve)
        ends = [scoring.credit(scoring.achievement(v, levels), levels, curve) for v in (low, high)]
        credit_worst, credit_best = min(ends), max(ends)
        if m < MONTHS:

            def per_month(percent: Decimal) -> Decimal | None:
                value = level_value(levels, percent)
                if value is None:
                    return None
                wanted = value if counted == "sum" else value * MONTHS
                return (wanted - done) / (MONTHS - m)

            needed = Needed(
                per_month(levels.threshold), per_month(levels.target), per_month(levels.stretch)
            )
    return LineForecast(
        months_used=m,
        pattern=season.pattern,
        why_even=season.why_even,
        likely=likely,
        low=low,
        high=high,
        likely_achievement=achievement,
        credit_likely=credit_likely,
        credit_worst=credit_worst,
        credit_best=credit_best,
        band=band,
        needed=needed,
        confidence=_confidence(m, season.pattern),
    )


@dataclass(frozen=True)
class ProjectedScore:
    likely: Decimal
    low: Decimal
    high: Decimal


def projected_score(lines: Sequence[tuple[Decimal, LineForecast]]) -> ProjectedScore | None:
    """The scorecard's projected score from its lines (weight as a fraction
    of 1, forecast), with the slider's own weighted sum; None until every
    line has a credit (A-147, as A-121)."""

    def total(credit: str) -> Decimal | None:
        scores = [
            (w, scoring.LineScore("scored", credit=getattr(f, credit)))
            if getattr(f, credit) is not None
            else (w, scoring.LineScore("levels_missing"))
            for w, f in lines
        ]
        return scoring.scorecard_score(scores)

    likely, low, high = total("credit_likely"), total("credit_worst"), total("credit_best")
    if likely is None or low is None or high is None:
        return None
    return ProjectedScore(likely, low, high)
