"""The scorecard score as an engine calculation (A-163): the slider applied to
each line and weighted, then the underpin (plain BRD section 7; Developer
BRD 6.2 *; TST-01 to TST-04 *).

Version 1 wraps `app/scorecards/scoring.py`, which release 2 already scores
with, so a locked score and its record are the same arithmetic. Inputs and
output are the record's JSON (decimals as strings); nothing here reads the
database or the clock.

Inputs: {"lines": [{"line_id", "value", "target_value", "threshold",
"target", "stretch", "better", "weight"}], "underpin_penalty"}, levels as
percentages of target ("90"), weight and penalty as fractions of 1.
Rules: {"payout_curve": scoring.Curve}.
"""

from decimal import Decimal
from typing import Any

from app.scorecards import scoring

KIND = "scorecard_score"
VERSION = 1


def _dec(value: str | None) -> Decimal | None:
    return None if value is None else Decimal(value)


def compute(inputs: dict[str, Any], rules: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    curve: scoring.Curve = rules["payout_curve"]
    steps: list[dict[str, Any]] = []
    weighted: list[tuple[Decimal, scoring.LineScore]] = []
    for line in inputs["lines"]:
        levels = scoring.levels_of(
            _dec(line["target_value"]),
            _dec(line["threshold"]),
            _dec(line["target"]),
            _dec(line["stretch"]),
            line["better"],
        )
        value = _dec(line["value"])
        score = scoring.score_line(levels, value, value is not None, curve)
        weighted.append((Decimal(line["weight"]), score))
        steps.append(
            {
                "step": "line",
                "line_id": line["line_id"],
                "status": score.status,
                "achievement": score.achievement,
                "credit": score.credit,
            }
        )
    total = scoring.scorecard_score(weighted)
    steps.append({"step": "score", "score": total})
    penalty = _dec(inputs.get("underpin_penalty"))
    final = None if total is None else scoring.final_score(total, penalty)
    steps.append({"step": "underpin", "penalty": penalty, "final": final})
    return steps, {"score": total, "final_score": final, "curve_version": curve.version}
