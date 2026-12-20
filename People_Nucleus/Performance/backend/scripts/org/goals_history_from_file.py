"""Last year's goals for one person, for the local demo (owner, 20 Oct 2026,
A-106): the start of each person's context pack, until ENABLE history arrives
(I-12). The Goal Agent reads a person's own goals from the plan year before
as context when it drafts.

The goals come from a git-ignored JSON file in local/ (they are real company
goals: never commit the file):

    {"plan_year": 2026, "owner": "cpo",
     "goals": [{"name": "...", "measure": "how it is measured"}, ...]}

"owner" is a person ref, or a role ("cpo", "group_ceo") held by one person.
Each goal is stored as that person's KPI for the year, already agreed by
their manager, as an import of finished history would be: qualitative,
weights shared equally, "measure" kept as how it is evidenced, no parent.
Refused if the person already has KPIs that year, and outside a developer's
machine. Prints counts only.

    python scripts/org/goals_history_from_file.py --file local/goals_history.json
"""

import argparse
import json
import sys
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from sqlalchemy import select  # noqa: E402

import app.main  # noqa: E402, F401  (every model must be known before any is used)
from app.config import get_settings  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.goals.models import Kpi, KpiVersion  # noqa: E402
from app.platform import audit  # noqa: E402
from app.platform.models import AccessMapEntry, RoleMapping  # noqa: E402

NAME_MAX, EVIDENCE_MAX = 300, 500


def owner_ref(session, owner: str) -> str:
    """A person ref as given, or the one person holding that role."""
    if session.get(AccessMapEntry, owner) is not None:
        return owner
    refs = list(
        session.scalars(
            select(AccessMapEntry.person_ref)
            .join(RoleMapping, RoleMapping.position_ref == AccessMapEntry.position_ref)
            .where(RoleMapping.role == owner)
        )
    )
    if len(set(refs)) != 1:
        raise SystemExit(f"'{owner}' is not one person in the access map ({len(set(refs))} found).")
    return refs[0]


def shares(count: int) -> list[Decimal]:
    """Equal weights that add up to exactly 1."""
    each = (Decimal(1) / count).quantize(Decimal("0.000001"))
    return [each] * (count - 1) + [Decimal(1) - each * (count - 1)]


def load(session, data: dict) -> int:
    year = int(data["plan_year"])
    goals = data["goals"]
    if not goals:
        raise SystemExit("No goals in the file.")
    person = owner_ref(session, str(data["owner"]))
    if session.scalar(
        select(Kpi.id).where(Kpi.owner_person_ref == person, Kpi.plan_year == year).limit(1)
    ):
        raise SystemExit(f"That person already has KPIs for {year}; nothing loaded.")
    entry = session.get(AccessMapEntry, person)
    manager = entry.manager_ref if entry and entry.manager_ref else person
    agreed_at = datetime(year, 1, 15, 9, 0, tzinfo=UTC)
    for index, (goal, weight) in enumerate(zip(goals, shares(len(goals)), strict=True)):
        # Entered in the file's order, before they were agreed.
        created = datetime(year, 1, 10, 9, 0, tzinfo=UTC) + timedelta(minutes=index)
        kpi = Kpi(
            plan_year=year,
            owner_person_ref=person,
            status="active",
            created_by=person,
            created_at=created,
        )
        session.add(kpi)
        session.flush()
        measure = (goal.get("measure") or "").strip() or None
        session.add(
            KpiVersion(
                kpi_id=kpi.id,
                version_no=1,
                kpi_type="qualitative",
                name=goal["name"].strip()[:NAME_MAX],
                evidence_source=measure[:EVIDENCE_MAX] if measure else None,
                weight=weight,
                created_by=person,
                agreed_by=manager,
                agreed_at=agreed_at,
            )
        )
        session.flush()
        audit.record(
            session,
            who=audit.person(person),
            action="create",
            subject_type="kpi",
            subject_id=str(kpi.id),
            detail={"source": "goals history import (A-106)", "plan_year": year},
        )
    return len(goals)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--file", required=True, type=Path)
    args = ap.parse_args()
    if get_settings().deployed:
        print("refused: this is for local development only")
        return 3
    data = json.loads(args.file.read_text(encoding="utf-8"))
    with SessionLocal.begin() as session:
        count = load(session, data)
    print(f"loaded {count} goals for plan year {data['plan_year']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
