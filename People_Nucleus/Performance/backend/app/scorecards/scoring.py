"""The slider (plain BRD section 7; Developer BRD 6.2 *; A-70, A-121, A-126).

Pure functions over numbers: no database, no clock, no model. The same inputs
and curve version always give the same answer, so release 3's engine can
replay any score. Everything is a percentage as a Decimal ("95" is 95%), at
full precision; rounding is for display only.

- Achievement: actual ÷ target × 100, or target ÷ actual × 100 when lower is
  better (A-69).
- Credit: 0 below threshold, then straight lines through the curve's points
  at threshold, target and stretch, capped at the stretch credit.
- A line is scored only from a number covering the whole plan year (A-70);
  a line without a target value, threshold, target and stretch is "levels
  missing" (A-70).
- The scorecard's score is the weighted sum of the credits, and only once
  every line is scored (A-121).
- The final score after the underpin penalty is score × (1 − penalty)
  (section 7: 103% with a 20% penalty becomes 82.4%; A-134).
"""

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

HUNDRED = Decimal(100)

LineStatus = Literal["scored", "levels_missing", "no_result", "no_full_year"]


@dataclass(frozen=True)
class Curve:
    """A payout_curve version: the credit at each point (percentages)."""

    version: int
    below_threshold: Decimal
    at_threshold: Decimal
    at_target: Decimal
    at_stretch: Decimal  # also the cap


@dataclass(frozen=True)
class Levels:
    """A line's levels: the target value in the line's unit, and threshold,
    target and stretch as percentages of it (90 / 100 / 115)."""

    target_value: Decimal
    threshold: Decimal
    target: Decimal
    stretch: Decimal
    better: Literal["higher", "lower"] = "higher"


def levels_of(
    target_value: Decimal | None,
    threshold: Decimal | None,
    target: Decimal | None,
    stretch: Decimal | None,
    better: str,
) -> Levels | None:
    """The line's levels, or None if any is missing or the target value is
    zero (no achievement can be worked out against it)."""
    if None in (target_value, threshold, target, stretch) or target_value == 0:
        return None
    return Levels(
        target_value, threshold, target, stretch, "lower" if better == "lower" else "higher"
    )  # type: ignore[arg-type]


def achievement(actual: Decimal, levels: Levels) -> Decimal:
    """Actual against target, as a percentage of target. Lower is better:
    target ÷ actual; an actual of zero (or below) beats every level."""
    if levels.better == "lower":
        if actual <= 0:
            return Decimal("Infinity")
        return levels.target_value / actual * HUNDRED
    return actual / levels.target_value * HUNDRED


def credit(a: Decimal, levels: Levels, curve: Curve) -> Decimal:
    """The payout credit for achievement `a` (section 7's table)."""
    th, tt, ts = levels.threshold, levels.target, levels.stretch
    if a < th:
        return curve.below_threshold
    if a <= tt:
        if tt == th:
            return curve.at_target
        return curve.at_threshold + (curve.at_target - curve.at_threshold) * (a - th) / (tt - th)
    if a <= ts:  # here ts > tt, since tt < a <= ts
        return curve.at_target + (curve.at_stretch - curve.at_target) * (a - tt) / (ts - tt)
    return curve.at_stretch


def reached(value: Decimal, target_value: Decimal | None) -> Decimal | None:
    """The share of the year's target a year-to-date number has reached
    (A-70), with no payout credit; None without a non-zero target."""
    if not target_value:
        return None
    return value / target_value * HUNDRED


@dataclass(frozen=True)
class LineScore:
    status: LineStatus
    achievement: Decimal | None = None
    credit: Decimal | None = None


def score_line(
    levels: Levels | None, year_value: Decimal | None, has_any_result: bool, curve: Curve
) -> LineScore:
    """One line: its status, and its achievement and credit once scored."""
    if levels is None:
        return LineScore("levels_missing")
    if year_value is None:
        return LineScore("no_full_year" if has_any_result else "no_result")
    a = achievement(year_value, levels)
    return LineScore("scored", None if a.is_infinite() else a, credit(a, levels, curve))


def scorecard_score(lines: Sequence[tuple[Decimal, LineScore]]) -> Decimal | None:
    """The weighted sum of the credits, weights as fractions of 1; None until
    every line is scored (A-121) or with no lines."""
    if not lines or any(score.status != "scored" for _, score in lines):
        return None
    return sum((weight * score.credit for weight, score in lines), Decimal(0))  # type: ignore[operator]


def final_score(score: Decimal, penalty: Decimal | None) -> Decimal:
    """The score after the underpin penalty (section 7; Developer BRD 6.2 *),
    the penalty a fraction of 1: 103 with 0.2 gives 82.4. No penalty: the
    score itself."""
    if penalty is None:
        return score
    return score * (1 - penalty)
