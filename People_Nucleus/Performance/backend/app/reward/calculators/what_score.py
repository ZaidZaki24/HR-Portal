"""A person's "what" score as an engine calculation (plan R3-2A; plain BRD
sections 5 and 8; Developer BRD 6.3 *; A-190). Evidence for the rating, shown
to the manager and calibrators; never pay (the individual part of the bonus
pays by the final rating).

Pure: nothing here reads the database or the clock. The same slider as the
scorecards (the plan year's `payout_curve`) scores each KPI, and the score
is the weighted sum of the credits, only once every KPI is scored (as A-121):

- higher or lower is better: the latest monthly actual against the KPI's
  threshold, target and stretch, in the KPI's own unit, in straight lines
  between them (below threshold the "below" credit, past stretch the cap);
- milestone: 100 if an actual reached the target by the due date, else 0;
- qualitative: the credit of the level the manager picked (below
  threshold, threshold, target, stretch).

Inputs: {"kpis": [{"kpi_id", "kpi_type", "weight", "threshold", "target",
"stretch", "due_date", "actuals": [{"period", "actual"}], "level"}]}, the
weight a fraction of 1, the rest as entered. Rules: {"payout_curve":
scoring.Curve}.
"""

from decimal import Decimal
from typing import Any

from app.scorecards import scoring

KIND = "what_score"
VERSION = 1
HUNDRED = Decimal(100)
ZERO = Decimal(0)


def _dec(value: str | None) -> Decimal | None:
    return None if value is None else Decimal(value)


def _measured(kpi: dict[str, Any], curve: scoring.Curve) -> tuple[str, Any, Decimal | None]:
    """(status, the actual used, credit) for a higher- or lower-is-better KPI."""
    th, tt, ts = (_dec(kpi[k]) for k in ("threshold", "target", "stretch"))
    if th is None or tt is None or ts is None:
        return "levels_missing", None, None
    found = [row for row in kpi["actuals"] if row["actual"] is not None]
    if not found:
        return "no_actual", None, None
    latest = max(found, key=lambda row: row["period"])
    a = Decimal(latest["actual"])
    used = {"period": latest["period"], "actual": latest["actual"]}
    if kpi["kpi_type"] == "quant_down":
        # Lower is better: the same lines, read from the other side.
        th, tt, ts, a = -th, -tt, -ts, -a
    if a < th:
        return "scored", used, curve.below_threshold
    if a <= tt:
        if tt == th:
            return "scored", used, curve.at_target
        share = (a - th) / (tt - th)
        return "scored", used, curve.at_threshold + (curve.at_target - curve.at_threshold) * share
    if a <= ts:  # here ts > tt
        share = (a - tt) / (ts - tt)
        return "scored", used, curve.at_target + (curve.at_stretch - curve.at_target) * share
    return "scored", used, curve.at_stretch


def _milestone(kpi: dict[str, Any]) -> tuple[str, Any, Decimal | None]:
    target = _dec(kpi["target"])
    if target is None:
        return "levels_missing", None, None
    due = kpi["due_date"]
    reached = sorted(
        row["period"]
        for row in kpi["actuals"]
        if row["actual"] is not None
        and Decimal(row["actual"]) >= target
        and (due is None or row["period"] <= due)
    )
    if reached:
        return "scored", {"reached_in": reached[0]}, HUNDRED
    return "scored", {"reached_in": None}, ZERO


LEVEL_CREDIT = {
    "below_threshold": "below_threshold",
    "threshold": "at_threshold",
    "target": "at_target",
    "stretch": "at_stretch",
}


def _qualitative(kpi: dict[str, Any], curve: scoring.Curve) -> tuple[str, Any, Decimal | None]:
    level = kpi["level"]
    if level is None:
        return "level_missing", None, None
    return "scored", {"level": level}, getattr(curve, LEVEL_CREDIT[level])


def compute(inputs: dict[str, Any], rules: dict[str, Any]) -> tuple[list[dict], dict[str, Any]]:
    curve: scoring.Curve = rules["payout_curve"]
    steps: list[dict[str, Any]] = []
    scored: list[dict[str, Any]] = []
    total = ZERO
    weight_total = ZERO
    ready = bool(inputs["kpis"])
    for kpi in inputs["kpis"]:
        if kpi["kpi_type"] == "milestone":
            status, used, credit = _milestone(kpi)
        elif kpi["kpi_type"] == "qualitative":
            status, used, credit = _qualitative(kpi, curve)
        else:
            status, used, credit = _measured(kpi, curve)
        weight = Decimal(kpi["weight"])
        weight_total += weight
        if credit is None:
            ready = False
        else:
            total += weight * credit
        row = {"kpi_id": kpi["kpi_id"], "status": status, "credit": credit}
        steps.append({"step": "kpi", **row, "used": used, "weight": weight})
        scored.append(row)
    score = total if ready else None
    steps.append({"step": "score", "score": score, "weight_total": weight_total})
    return steps, {
        "score": score,
        "weight_total": weight_total,
        "curve_version": curve.version,
        "kpis": scored,
    }
