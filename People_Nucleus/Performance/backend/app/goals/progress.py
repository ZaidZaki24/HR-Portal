"""A KPI's progress toward its target (A-84, owner, 15 Oct 2026).

Shown on cards and in the organisation graph. Worked out here, never in the
browser (CLAUDE.md section 3). It is not a score: rating and scoring are the
engine's, in release 3.

From the latest monthly progress row:
- higher is better: actual / target;
- lower is better: target / actual;
- a milestone: 0% until the latest actual reaches the target, then 100%;
- qualitative: no percentage.
Capped at 150% and never below 0%, with one decimal.
"""

from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.goals.models import Kpi, KpiProgress, KpiVersion

CAP = Decimal(150)
ZERO = Decimal(0)
HUNDRED = Decimal(100)
ONE_DECIMAL = Decimal("0.1")


def _bounded(value: Decimal) -> Decimal:
    return min(max(value, ZERO), CAP).quantize(ONE_DECIMAL, rounding=ROUND_HALF_UP)


def progress_percent(
    kpi_type: str, target: Decimal | None, actual: Decimal | None
) -> Decimal | None:
    """The share of the target reached; None when it cannot be said."""
    if actual is None or target is None:
        return None
    if kpi_type == "quant_up":
        if target <= ZERO:
            return None
        return _bounded(actual / target * HUNDRED)
    if kpi_type == "quant_down":
        if actual <= ZERO:
            # Nothing at all on a lower-is-better measure is as good as it gets.
            return CAP.quantize(ONE_DECIMAL) if target >= ZERO else None
        return _bounded(target / actual * HUNDRED)
    if kpi_type == "milestone":
        return HUNDRED.quantize(ONE_DECIMAL) if actual >= target else ZERO.quantize(ONE_DECIMAL)
    return None  # qualitative: judged with evidence, not measured


def latest_row(session: Session, kpi: Kpi) -> KpiProgress | None:
    return session.scalars(
        select(KpiProgress)
        .where(KpiProgress.kpi_id == kpi.id)
        .order_by(KpiProgress.period.desc())
        .limit(1)
    ).first()


def of(session: Session, kpi: Kpi, version: KpiVersion) -> Decimal | None:
    """The KPI's progress against this version's target."""
    row = latest_row(session, kpi)
    return progress_percent(version.kpi_type, version.target, row.actual if row else None)
