"""The "what" score's inputs, from the person's KPIs of the plan year (plan
R3-2A; A-190). The engine's `what_score` calculator does the arithmetic;
this module only gathers what it reads:

- every KPI of the plan year with a version in force (agreed or active, or
  with a mid-year change waiting: the agreed version stays in force);
- that version's type, weight, threshold, target, stretch and due date;
- the KPI's monthly actuals of the plan year;
- for a qualitative KPI, the newest level its manager picked.

`live` works the score out for showing (nothing kept); `record` stores it
as a calculation with its inputs and rule versions (A-163), which a
proposal and the lock name.
"""

import uuid
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, selectinload

from app.goals import kpis as kpi_service
from app.goals.models import Kpi, KpiProgress, KpiVersion
from app.ratings.models import RatingKpiLevel
from app.reward import engine, plan_years
from app.reward.calculators import what_score
from app.reward.models import Calculation

SCORED_STATES = ("agreed", "active", "submitted")


@dataclass(frozen=True)
class KpiInput:
    kpi: Kpi
    version: KpiVersion
    level: RatingKpiLevel | None


def kpis_of(session: Session, year: int, person_ref: str) -> list[KpiInput]:
    rows = session.scalars(
        select(Kpi)
        .where(
            Kpi.plan_year == year,
            Kpi.owner_person_ref == person_ref,
            Kpi.status.in_(SCORED_STATES),
        )
        .options(selectinload(Kpi.versions))
        .order_by(Kpi.created_at, Kpi.id)
    )
    found = [(kpi, kpi_service.in_force(kpi)) for kpi in rows]
    found = [(kpi, version) for kpi, version in found if version is not None]
    levels = newest_levels(session, [kpi.id for kpi, _ in found])
    return [KpiInput(kpi, version, levels.get(kpi.id)) for kpi, version in found]  # type: ignore[arg-type]


def newest_levels(session: Session, kpi_ids: list[uuid.UUID]) -> dict[uuid.UUID, RatingKpiLevel]:
    if not kpi_ids:
        return {}
    rows = session.scalars(
        select(RatingKpiLevel)
        .where(RatingKpiLevel.kpi_id.in_(kpi_ids))
        .order_by(RatingKpiLevel.kpi_id, RatingKpiLevel.set_at.desc())
        .ext(distinct_on(RatingKpiLevel.kpi_id))
    )
    return {row.kpi_id: row for row in rows}


def _actuals(session: Session, year: int, kpi_ids: list[uuid.UUID]) -> dict[uuid.UUID, list]:
    found: dict[uuid.UUID, list[dict[str, Any]]] = {k: [] for k in kpi_ids}
    if not kpi_ids:
        return found
    for row in session.scalars(
        select(KpiProgress)
        .where(
            KpiProgress.kpi_id.in_(kpi_ids),
            KpiProgress.period >= date(year, 1, 1),
            KpiProgress.period <= date(year, 12, 1),
        )
        .order_by(KpiProgress.kpi_id, KpiProgress.period)
    ):
        found[row.kpi_id].append({"period": row.period, "actual": row.actual})
    return found


def inputs(session: Session, year: int, person_ref: str) -> tuple[dict[str, Any], list[KpiInput]]:
    """The calculator's inputs, and the KPIs they came from (for showing)."""
    found = kpis_of(session, year, person_ref)
    actuals = _actuals(session, year, [k.kpi.id for k in found])
    return {
        "kpis": [
            {
                "kpi_id": str(k.kpi.id),
                "kpi_type": k.version.kpi_type,
                "weight": k.version.weight if k.version.weight is not None else Decimal(0),
                "threshold": k.version.threshold,
                "target": k.version.target,
                "stretch": k.version.stretch,
                "due_date": k.version.due_date,
                "actuals": actuals[k.kpi.id],
                "level": k.level.level if k.level else None,
            }
            for k in found
        ]
    }, found


def rule_versions(session: Session, year: int) -> dict[str, int] | None:
    """The slider the year's rules name; None when the year has none."""
    version = plan_years.curve_version_for(session, year)
    return None if version is None else {"payout_curve": int(version)}


@dataclass(frozen=True)
class Live:
    output: dict[str, Any] | None  # None: the year has no slider
    steps: dict[str, dict[str, Any]]  # each KPI's step, by KPI id
    kpis: list[KpiInput]


def live(session: Session, year: int, person_ref: str) -> Live:
    """The score as it stands now, for the screen; nothing is kept."""
    given, found = inputs(session, year, person_ref)
    versions = rule_versions(session, year)
    if versions is None:
        return Live(None, {}, found)
    calculator = engine.latest(what_score.KIND)
    outcome = engine.compute(calculator, given, engine.load_rules(session, year, versions))
    steps = {s["kpi_id"]: s for s in outcome.steps if s["step"] == "kpi"}
    return Live(outcome.output, steps, found)


def record(
    session: Session, year: int, person_ref: str, *, subject_id: str, by: str | None
) -> Calculation | None:
    """Store the score as a calculation (A-163); None when the year has no slider."""
    versions = rule_versions(session, year)
    if versions is None:
        return None
    given, _ = inputs(session, year, person_ref)
    return engine.run(
        session,
        what_score.KIND,
        given,
        rule_versions=versions,
        plan_year=year,
        subject_type="rating",
        subject_id=subject_id,
        by=by,
    )


def score_of(calculation: Calculation | None) -> Decimal | None:
    if calculation is None or calculation.output.get("score") is None:
        return None
    return Decimal(calculation.output["score"])
