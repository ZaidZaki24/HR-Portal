"""The fairness test on a year's ratings (plan R3-2C; plain BRD sections 8,
11 and 13; Developer BRD RAT-13 and section 12 *; owner's answers A-252 and
A-253).

- Who is in it: everyone rated in the year who has a rating, as it stands
  (or as locked). The top rating is EE (A-253).
- Groups: gender, age band (at the end of the plan year), entity and
  location. Gender, birth date and location come from the people data's
  protected characteristics, read here and nowhere else: never an agent's
  input, Alex included (AGT-13 *; tests/test_data_boundaries.py). Someone
  the people data says nothing about is counted as "not recorded", outside
  the groups.
- A group under MIN_GROUP people is "too few to test" and never named by
  person; the report holds counts by group only.
- It runs when the CPO locks the year (on the locked ratings) and whenever
  Rewards or the CPO asks (on the ratings as they stand, marked not final
  until the lock). A failure on the locked ratings is told to every People
  Committee member.
- Increments (plan R3-4B, A-259): everyone on the pay review desk in force,
  counted when their final increase is at or above the year's median final
  increase. It runs when the review is signed off (on the final increases)
  and whenever Rewards or the CPO asks (as they stand, not final); a failure
  at the sign-off is told to the People Committee.
- The Calibration Authority Matrix (plan R3-2D slice 3, A-320), for ratings
  only: beside the EE rate, the NI + U rate (a group fails above 125% of the
  lowest group's, as written: where the lowest has none, every group with any
  fails); the cuts grade, length of service, division and manager beside the
  four; groups under the run-time setting `fairness_min_group` (30) shown,
  "too small to conclude", with their size only (their counts would tell who
  holds which rating in a small group; built as proposed). Shown live as a
  warning, never kept: the unit CXO their division, the HRBP their units, the
  CPO and the Group CEO everyone. Increments keep A-259's four cuts and 5.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.fairness import four_fifths
from app.fairness.models import FairnessReport
from app.platform import audit, notifications, runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import KIND_FAIRNESS_LIVE, KIND_FAIRNESS_REPORT, AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.ratings import cycle

TOP = "EE"  # A-253
BOTTOM = ("NI", "U")  # A-320
MIN_GROUP = 5  # A-253 (A-259 for increments): a smaller group is too few to test
THRESHOLD = Decimal(80)  # four-fifths
BOTTOM_LIMIT = Decimal(125)  # A-320: no group's NI + U rate above 125% of the lowest's
DIMENSIONS = ("gender", "age_band", "entity", "location")
# A-320: the matrix's cuts, for ratings.
RATING_DIMENSIONS = (*DIMENSIONS, "grade", "service", "division", "manager")
DIMENSION_WORDS = {
    "gender": "Gender",
    "age_band": "Age band",
    "entity": "Entity",
    "location": "Location",
    "grade": "Grade",
    "service": "Length of service",
    "division": "Division",
    "manager": "Manager",
}
SERVICE_EDGES = (1, 3, 5, 10)  # the calibration flags' default bands, where the year has none
# Proposed (A-253): age at the end of the plan year.
AGE_EDGES = (30, 40, 50)


def _resource() -> Resource:
    return Resource(
        DataClass.RATINGS, subject_person_ref=None, unit_ref=None, kind=KIND_FAIRNESS_REPORT
    )


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource()).allowed


def may_run(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, _resource()).allowed


def age_band(born: date | None, year: int) -> tuple[str, str] | None:
    if born is None:
        return None
    end = date(year, 12, 31)
    age = end.year - born.year - ((end.month, end.day) < (born.month, born.day))
    if age < AGE_EDGES[0]:
        return "under_30", "Under 30"
    for low, high in zip(AGE_EDGES, AGE_EDGES[1:], strict=False):
        if low <= age < high:
            return f"{low}_{high - 1}", f"{low} to {high - 1}"
    return f"{AGE_EDGES[-1]}_plus", f"{AGE_EDGES[-1]} and over"


@dataclass(frozen=True)
class Rated:
    person_ref: str
    entity_ref: str | None
    top: bool  # EE; for increments, at or above the median increase
    bottom: bool = False  # NI or U (ratings only, A-320)
    grade: str | None = None
    unit_ref: str | None = None
    manager_ref: str | None = None


def rated(session: Session, year: int, unit_ref: str | None = None) -> list[Rated]:
    """Everyone rated in the year who has a rating (in one unit, if given)."""
    return [
        Rated(
            state.person_ref,
            state.entry.entity_ref if state.entry else None,
            state.current.code == TOP,
            state.current.code in BOTTOM,
            state.entry.grade if state.entry else None,
            state.entry.unit_ref if state.entry else None,
            state.entry.manager_ref if state.entry else None,
        )
        for state in cycle.states(session, year).values()
        if state.rated
        and state.current is not None
        and (unit_ref is None or (state.entry is not None and state.entry.unit_ref == unit_ref))
    ]


def min_group(session: Session) -> int:
    """The smallest group the ratings' test compares (A-320)."""
    return int(runtime_settings.get(session, "fairness_min_group"))


def service_edges(session: Session, year: int) -> tuple[int, ...]:
    """The length-of-service bands: the year's calibration flags' (A-251), else 1/3/5/10."""
    from app.reward import plan_years, rules

    row = plan_years.rules_in_force(session, year).get("calibration_flags")
    if row is None:
        return SERVICE_EDGES
    return tuple(rules.CalibrationFlags.model_validate(row.content).service_bands_years)


def service_band(hired: date | None, year: int, edges: tuple[int, ...]) -> tuple[str, str] | None:
    """The length-of-service band at the end of the plan year; None without a hire date."""
    if hired is None:
        return None
    end = date(year, 12, 31)
    years = end.year - hired.year - ((end.month, end.day) < (hired.month, hired.day))
    if years < edges[0]:
        return f"under_{edges[0]}", f"Under {edges[0]} year{'s' if edges[0] != 1 else ''}"
    for low, high in zip(edges, edges[1:], strict=False):
        if low <= years < high:
            return f"{low}_{high}", f"{low} to {high} years"
    return f"{edges[-1]}_plus", f"{edges[-1]} years or more"


def median(values: list[Decimal]) -> Decimal | None:
    ordered = sorted(values)
    if not ordered:
        return None
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2


def with_increments(policy: AccessMapPolicy, year: int) -> tuple[list[Rated], Decimal | None]:
    """Everyone on the pay review desk in force, and the median final increase."""
    from app.salary_review import desk

    finals = desk.final_percents(policy.session, year)
    middle = median(list(finals.values()))
    people = [
        Rated(
            ref,
            entry.entity_ref if (entry := policy.entry(ref)) else None,
            middle is not None and percent >= middle,
        )
        for ref, percent in sorted(finals.items())
    ]
    return people, middle


def _value(
    dimension: str,
    person: Rated,
    trait: Any,
    year: int,
    directory: Any,
    edges: tuple[int, ...],
) -> tuple[str, str] | None:
    """The person's group in one cut, as (key, label); None: not recorded."""
    from app.platform.units import person_name, unit_name

    if dimension == "entity" and person.entity_ref:
        return person.entity_ref, directory.entity_name(person.entity_ref) or person.entity_ref
    if dimension == "gender" and trait and trait.gender:
        return trait.gender, trait.gender.capitalize()
    if dimension == "location" and trait and trait.location:
        return trait.location, trait.location
    if dimension == "age_band" and trait:
        return age_band(trait.birth_date, year)
    if dimension == "grade" and person.grade:
        return person.grade, person.grade
    if dimension == "service":
        return service_band(directory.hire_date(person.person_ref), year, edges)
    if dimension == "division" and person.unit_ref:
        return person.unit_ref, unit_name(person.unit_ref) or person.unit_ref
    if dimension == "manager" and person.manager_ref:
        return person.manager_ref, person_name(person.manager_ref).display_name
    return None


def results_for(
    people: list[Rated],
    year: int,
    *,
    kind: str = "ratings",
    smallest: int = MIN_GROUP,
    session: Session | None = None,
    dimensions: tuple[str, ...] | None = None,
) -> tuple[list[dict], bool]:
    """Each dimension's groups and test, as the report keeps them. Ratings
    (A-320) also test NI + U and keep only the size of a group too small."""
    directory = get_people_directory()
    traits = {p.person_ref: directory.characteristics(p.person_ref) for p in people}
    ratings = kind == "ratings"
    edges = service_edges(session, year) if ratings and session is not None else SERVICE_EDGES
    found: list[dict] = []
    failed_any = False
    for dimension in dimensions or (RATING_DIMENSIONS if ratings else DIMENSIONS):
        counts: dict[str, list[int]] = {}
        labels: dict[str, str] = {}
        not_recorded = 0
        for person in people:
            value = _value(dimension, person, traits[person.person_ref], year, directory, edges)
            if value is None:
                not_recorded += 1
                continue
            key, label = value
            labels[key] = label
            tally = counts.setdefault(key, [0, 0, 0])
            tally[0] += 1
            tally[1] += person.top
            tally[2] += person.bottom
        groups, highest = four_fifths.test(
            {k: (v[0], v[1]) for k, v in counts.items()}, min_group=smallest, threshold=THRESHOLD
        )
        failed = any(g.status == "fail" for g in groups)
        shape: dict = {
            "dimension": dimension,
            "not_recorded": not_recorded,
            "highest": highest,
            "failed": failed,
        }
        rows = [
            {
                "key": g.key,
                "label": labels[g.key],
                "people": g.people,
                "top": g.top,
                "rate": four_fifths.shown(g.rate),
                "ratio": four_fifths.shown(g.ratio),
                "status": g.status,
            }
            for g in groups
        ]
        if ratings:
            bottom, lowest = four_fifths.bottom_test(
                {k: (v[0], v[2]) for k, v in counts.items()},
                min_group=smallest,
                limit=BOTTOM_LIMIT,
            )
            by_key = {g.key: g for g in bottom}
            bottom_failed = any(g.status == "fail" for g in bottom)
            shape["lowest_bottom"] = lowest
            shape["bottom_failed"] = bottom_failed
            shape["failed"] = failed or bottom_failed
            for row in rows:
                g = by_key[row["key"]]
                row["bottom"] = g.top
                row["bottom_rate"] = four_fifths.shown(g.rate)
                row["bottom_ratio"] = four_fifths.shown(g.ratio)
                row["bottom_status"] = g.status
                if row["status"] == "too_few":
                    # A small group's counts would tell who holds which rating.
                    for field in ("top", "rate", "bottom", "bottom_rate"):
                        row[field] = None
        shape["groups"] = rows
        failed_any = failed_any or shape["failed"]
        found.append(shape)
    return found, failed_any


def _run(
    policy: AccessMapPolicy, actor: Actor, year: int, trigger: str, kind: str = "ratings"
) -> FairnessReport:
    session = policy.session
    middle: Decimal | None = None
    if kind == "increments":
        from app.salary_review import desk

        people, middle = with_increments(policy, year)
        found = desk.newest(session, year)
        final = found is not None and desk.complete(session, found)
    else:
        people = rated(session, year)
        final = cycle.is_locked(session, year)
    smallest = min_group(session) if kind == "ratings" else MIN_GROUP
    results, failed = results_for(people, year, kind=kind, smallest=smallest, session=session)
    row = FairnessReport(
        plan_year=year,
        kind=kind,
        basis=("signed_off" if kind == "increments" else "locked") if final else "as_it_stands",
        trigger=trigger,
        top_code=TOP if kind == "ratings" else None,
        median_percent=middle,
        min_group=smallest,
        threshold_percent=THRESHOLD,
        people=len(people),
        results=results,
        failed=failed,
        run_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="fairness_report",
        subject_id=str(row.id),
        reason=None,
        detail={
            "plan_year": year,
            "kind": kind,
            "basis": row.basis,
            "trigger": trigger,
            "people": row.people,
            "failed": failed,
        },
    )
    if failed and final:
        what = "ratings" if kind == "ratings" else "increases"
        top = "EE ratings" if kind == "ratings" else "increases at or above the median"
        for ref in policy.people_with_role(Role.PEOPLE_COMMITTEE):
            notifications.notify(
                session,
                recipient=ref,
                kind="fairness_test_failed",
                title=f"The {year} {what} did not pass the four-fifths test",
                body=(
                    f"In at least one group the rate of {top} is below 80% of the highest "
                    "group's"
                    + (
                        ", or the rate of NI and U is above 125% of the lowest group's"
                        if kind == "ratings"
                        else ""
                    )
                    + ". A fail is a reason to look closer, not proof. The report shows the "
                    "counts by group."
                ),
                link_path=f"/ratings?tab=fairness&year={year}",
                subject_type="fairness_report",
                subject_id=str(row.id),
            )
    return row


def run(policy: AccessMapPolicy, actor: Actor, year: int, kind: str = "ratings") -> FairnessReport:
    """On demand, by Rewards or the CPO: 403 for a reader who may not run it,
    404 for anyone else; increments once the pay review desk is open."""
    if not may_run(policy, actor):
        if may_read(policy, actor):
            raise ProblemError(403, "forbidden", "Rewards or the CPO runs the fairness test.")
        raise ProblemError(404, "not_found")
    cycle.plan_year_row(policy.session, year)
    if kind == "increments":
        from app.salary_review import desk

        if desk.newest(policy.session, year) is None:
            raise ProblemError(
                409, "no_pay_review", "The pay review desk is not open for this year."
            )
    return _run(policy, actor, year, "manual", kind)


def run_on_increments(
    policy: AccessMapPolicy, actor: Actor, year: int, *, trigger: str
) -> FairnessReport:
    """When the pay review is signed off (A-259)."""
    return _run(policy, actor, year, trigger, "increments")


def run_at_lock(policy: AccessMapPolicy, actor: Actor, year: int) -> FairnessReport:
    """When the CPO locks the year (A-253)."""
    return _run(policy, actor, year, "lock")


def reports(session: Session, year: int) -> list[FairnessReport]:
    """The year's reports, newest first."""
    return list(
        session.scalars(
            select(FairnessReport)
            .where(FairnessReport.plan_year == year)
            .order_by(FairnessReport.run_at.desc())
        )
    )


# ---- shown live at S3 and S4 (A-320) ------------------------------------------------------


def _live_resource(unit_ref: str | None) -> Resource:
    return Resource(
        DataClass.RATINGS, subject_person_ref=None, unit_ref=unit_ref, kind=KIND_FAIRNESS_LIVE
    )


def may_read_live(policy: AccessMapPolicy, actor: Actor, unit_ref: str | None) -> bool:
    return policy.check(actor, Action.READ, _live_resource(unit_ref)).allowed


def live_scopes(policy: AccessMapPolicy, actor: Actor) -> list[str | None]:
    """What the actor may see live: None (everyone) first, then their units."""
    from app.platform.models import AccessMapEntry

    units = sorted(set(policy.session.scalars(select(AccessMapEntry.unit_ref).distinct())) - {None})
    found: list[str | None] = [None] if may_read_live(policy, actor, None) else []
    return found + [u for u in units if may_read_live(policy, actor, u)]


@dataclass(frozen=True)
class Live:
    unit_ref: str | None
    people: int
    min_group: int
    results: list[dict]
    failed: bool


def live(policy: AccessMapPolicy, actor: Actor, year: int, unit_ref: str | None) -> Live:
    """The test on the ratings as they stand, never kept (A-320): a warning
    at S3 and S4. 404 for a scope the actor may not see."""
    if not may_read_live(policy, actor, unit_ref):
        raise ProblemError(404, "not_found")
    session = policy.session
    cycle.plan_year_row(session, year)
    people = rated(session, year, unit_ref)
    smallest = min_group(session)
    dimensions = tuple(d for d in RATING_DIMENSIONS if not (unit_ref and d == "division"))
    results, failed = results_for(
        people, year, kind="ratings", smallest=smallest, session=session, dimensions=dimensions
    )
    return Live(unit_ref, len(people), smallest, results, failed)
