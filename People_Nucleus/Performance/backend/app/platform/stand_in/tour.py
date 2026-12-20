"""The guided walkthrough of the local demo (owner, 21 Oct 2026, A-117).

The web app's `/tour` leads a viewer through the portal and Alex as the
people of one reporting chain, and runs one change from end to end: an
employee submits a draft KPI by voice, their line manager agrees it by voice.
Who those people are, and the draft, come from the demo's git-ignored file
(settings.demo_tour_file, e.g. local/demo_2026.json, written for
scripts/demo/seed_2026.py), so no real name is in the code:

    {"plan_year": 2026,
     "chain": {"ceo": ref, "cpo": ref, "hrbp": ref, "line_manager": ref,
               "employee": ref, "employee_2": ref},
     "tour": {"person": "employee_2", "weight_percent": "20",
              "kpi": {...the KPI's content, as the API takes it...}}}

`reset` puts the draft back before each run, so the walkthrough can be shown
again: the person's draft and waiting KPIs for the year, and any earlier
run's KPI, are removed (with their versions and progress), and the draft is
entered again as them, under their manager's first goal. Development only:
the routes answer 404 unless dev sign-in is on and the file is set.
"""

import json
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.goals import kpis as kpi_service
from app.goals.content import KpiContent
from app.goals.models import Kpi, KpiVersion
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError

ROLES = ("ceo", "cpo", "hrbp", "line_manager", "employee", "employee_2")


@dataclass(frozen=True)
class TourPerson:
    key: str
    person_ref: str
    display_name: str


@dataclass(frozen=True)
class Tour:
    plan_year: int
    people: list[TourPerson]
    kpi_name: str


def _file() -> dict[str, Any] | None:
    name = get_settings().demo_tour_file
    if not name or not Path(name).is_file():
        return None
    return json.loads(Path(name).read_text(encoding="utf-8"))


def load(policy: AccessMapPolicy) -> Tour | None:
    """The tour's people, as the access map knows them; None when there is none."""
    data = _file()
    if data is None or "tour" not in data:
        return None
    directory = get_people_directory()
    people = []
    for key in ROLES:
        ref = data["chain"].get(key)
        if not ref or policy.entry(ref) is None:
            return None  # the file is for another organisation
        person = directory.get(ref)
        people.append(TourPerson(key, ref, person.display_name if person else ref))
    return Tour(int(data["plan_year"]), people, data["tour"]["kpi"]["name"])


def reset(policy: AccessMapPolicy) -> Kpi:
    """The walkthrough's draft, entered again as it was before any run."""
    data = _file()
    if data is None or "tour" not in data or load(policy) is None:
        raise ProblemError(404, "no_tour", "There is no walkthrough set up here.")
    session = policy.session
    year = int(data["plan_year"])
    tour = data["tour"]
    person = data["chain"][tour["person"]]
    manager = policy.manager_of(person)
    content = KpiContent.model_validate(tour["kpi"])

    named = select(KpiVersion.kpi_id).where(KpiVersion.name == content.name)
    earlier = list(
        session.scalars(
            select(Kpi.id).where(
                Kpi.owner_person_ref == person,
                Kpi.plan_year == year,
                or_(Kpi.status.in_(("drafted", "submitted")), Kpi.id.in_(named)),
            )
        )
    )
    if earlier:
        try:
            with session.begin_nested():
                # Versions, progress and timings go with the KPI (ON DELETE CASCADE).
                session.execute(delete(Kpi).where(Kpi.id.in_(earlier)))
        except IntegrityError as error:
            raise ProblemError(
                409,
                "tour_kpi_in_use",
                "The walkthrough's KPI has feedback or a check-in pointing to it; "
                "it cannot be put back.",
            ) from error
        session.expire_all()

    parent = session.scalar(
        select(Kpi)
        .where(
            Kpi.owner_person_ref == manager,
            Kpi.plan_year == year,
            Kpi.status.in_(("agreed", "active")),
        )
        .order_by(Kpi.created_at, Kpi.id)
        .limit(1)
    )
    if parent is None:
        raise ProblemError(409, "no_parent", "Their manager has no agreed goal to link to.")
    actor = kpi_service.actor_of(policy, person)
    return kpi_service.create(
        policy,
        actor,
        plan_year=year,
        draft=kpi_service.Draft(
            content=content,
            weight=Decimal(str(tour["weight_percent"])) / 100,
            parent_type="kpi",
            parent_id=parent.id,
        ),
    )
