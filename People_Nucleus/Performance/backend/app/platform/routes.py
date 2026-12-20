"""Session and people resources (docs/api_contract.md, "Session and people")."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, StringConstraints

from app.config import get_settings
from app.platform import audit_check, reporting
from app.platform.access import Actor, DataClass
from app.platform.access_policy import AccessMapPolicy
from app.platform.audit_routes import AuditCheckOut
from app.platform.audit_routes import out as audit_out
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.platform.reporting import unit_name
from app.platform.stand_in import tour as tour_service
from app.scorecards import service as scorecard_service

router = APIRouter(tags=["session"])


class LinePerson(BaseModel):
    person_ref: str
    display_name: str
    unit_name: str
    # What this person is to the viewer (A-105): "Manager", "HOD",
    # "Divisional head", "CEO"; empty for anyone else in the line.
    titles: list[str] = Field(default_factory=list)


class Me(BaseModel):
    person_ref: str
    display_name: str
    roles: list[str]
    entity_ref: str
    unit_ref: str
    unit_name: str
    manager_ref: str | None
    # The person's manager, their manager, and so on to the top (A-81): the
    # line of sight upward the organisation graph shows. Names and units
    # only, read from the access map.
    reporting_line: list[LinePerson]
    # The units the person leads as unit CXO. Their department scorecard is
    # their goals, as the JazzWorld scorecard is the CEO's (A-116).
    leads_units: list[str] = Field(default_factory=list)
    # Whether any scorecard is in the person's scope (A-239: along the
    # reporting chain), so the web app hides Scorecards from those it would
    # only show empty. The scope, not this year's cards: one not yet made
    # still says "No scorecards yet", and the page stays open to the scope.
    sees_scorecards: bool = False
    # Whether a scorecard the person may see exists in any plan year (A-240):
    # only then is Scorecards in the navigation.
    has_scorecards: bool = False


class DevPerson(BaseModel):
    person_ref: str
    display_name: str
    unit_ref: str
    unit_name: str
    roles: list[str]


def reporting_line(policy: AccessMapPolicy, person_ref: str) -> list[LinePerson]:
    """From the person's manager up to the top of the access map, nearest first."""
    return [
        LinePerson(
            person_ref=above.person_ref,
            display_name=above.display_name,
            unit_name=unit_name(above.unit_ref),
            titles=above.titles,
        )
        for above in reporting.line_above(policy, person_ref)
    ]


@router.get("/me", operation_id="getMe")
def get_me(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> Me:
    entry = policy.entry(actor.person_ref)
    if entry is None:  # left the access map since sign-in was checked
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Unknown person")
    person = get_people_directory().get(actor.person_ref)
    scorecards = policy.visible(actor, DataClass.SCORECARDS)
    sees = scorecards.everyone or scorecards.jazzworld or bool(scorecards.unit_refs)
    return Me(
        person_ref=actor.person_ref,
        display_name=person.display_name if person else actor.person_ref,
        roles=sorted(actor.roles),
        entity_ref=entry.entity_ref,
        unit_ref=entry.unit_ref,
        unit_name=unit_name(entry.unit_ref),
        manager_ref=entry.manager_ref,
        reporting_line=reporting_line(policy, actor.person_ref),
        leads_units=sorted(policy.units_led(actor)),
        sees_scorecards=sees,
        has_scorecards=sees and scorecard_service.any_visible(policy, actor),
    )


def dev_tools_enabled() -> None:
    """Dev-only resources answer 404 unless dev sign-in is on, so they do not
    reveal themselves. Runs before sign-in is checked."""
    if not get_settings().dev_sign_in_allowed:
        raise HTTPException(status.HTTP_404_NOT_FOUND)


class PersonSummary(BaseModel):
    person_ref: str
    display_name: str
    unit_ref: str
    unit_name: str


class UnitSummary(BaseModel):
    unit_ref: str
    unit_name: str


class DevAccess(BaseModel):
    """What the access policy lets the caller see (plan 1B rules), for checking
    them by hand in the web app. Not a product resource."""

    goals_everyone: bool
    goals_people: list[PersonSummary]
    scorecards_everyone: bool
    # A-239: the JazzWorld scorecard is no longer open to everyone.
    scorecards_jazzworld: bool
    scorecard_units: list[UnitSummary]


@router.get("/dev/people", operation_id="listDevPeople", dependencies=[Depends(dev_tools_enabled)])
def list_dev_people(policy: Annotated[AccessMapPolicy, Depends(get_policy)]) -> list[DevPerson]:
    """Everyone a developer can act as, for the web app's person switcher."""
    return [
        DevPerson(
            person_ref=p.ref,
            display_name=p.display_name,
            unit_ref=p.unit_ref,
            unit_name=unit_name(p.unit_ref),
            roles=sorted(policy.roles_of(p.ref)),
        )
        for p in get_people_directory().all()
        if policy.entry(p.ref) is not None
    ]


@router.get("/dev/access", operation_id="getDevAccess", dependencies=[Depends(dev_tools_enabled)])
def get_dev_access(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> DevAccess:
    goals = policy.visible(actor, DataClass.GOALS)
    scorecards = policy.visible(actor, DataClass.SCORECARDS)
    directory = get_people_directory()
    people = []
    for ref in sorted(policy.people_in(goals)):
        person = directory.get(ref)
        unit_ref = entry.unit_ref if (entry := policy.entry(ref)) else ""
        people.append(
            PersonSummary(
                person_ref=ref,
                display_name=person.display_name if person else ref,
                unit_ref=unit_ref,
                unit_name=unit_name(unit_ref) if unit_ref else "",
            )
        )
    return DevAccess(
        goals_everyone=goals.everyone,
        goals_people=people,
        scorecards_everyone=scorecards.everyone,
        scorecards_jazzworld=scorecards.everyone or scorecards.jazzworld,
        scorecard_units=[
            UnitSummary(unit_ref=ref, unit_name=unit_name(ref))
            for ref in sorted(scorecards.unit_refs)
        ],
    )


RequiredText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class DevFormCheck(BaseModel):
    """A sample form for checking the web app's form pattern by hand and in
    browser tests. Its fields look like a KPI's, but its rules are examples:
    the KPI rules come with plan 2B. Not a product resource."""

    name: Annotated[RequiredText, StringConstraints(max_length=200)]
    kpi_type: Literal["quant_up", "quant_down", "milestone", "qualitative"]
    target: Annotated[Decimal, Field(max_digits=18, decimal_places=6)] | None = None
    weight_percent: Annotated[Decimal, Field(max_digits=5, decimal_places=2)]
    due_date: date | None = None
    reason: Annotated[RequiredText, StringConstraints(max_length=2000)]


# The sample's one rule error, using P-01's proposed limits.
SAMPLE_WEIGHT_MIN, SAMPLE_WEIGHT_MAX = Decimal(5), Decimal(40)


@router.post(
    "/dev/form-check",
    operation_id="checkDevForm",
    # Hidden first, then signed in, then the body: a caller who may not use it
    # learns nothing from a body's errors.
    dependencies=[Depends(dev_tools_enabled), Depends(current_actor)],
)
def check_dev_form(body: DevFormCheck) -> DevFormCheck:
    """Checks the sample form and echoes it back; stores nothing. Schema errors
    and rule errors come back in the same problem shape."""
    if not SAMPLE_WEIGHT_MIN <= body.weight_percent <= SAMPLE_WEIGHT_MAX:
        raise ProblemError(
            422,
            "weight_out_of_range",
            "Some answers need changing.",
            errors=[
                FieldError(
                    field="weight_percent",
                    code="weight_out_of_range",
                    message=(
                        f"Weight must be between {SAMPLE_WEIGHT_MIN}% and {SAMPLE_WEIGHT_MAX}%."
                    ),
                )
            ],
        )
    return body


@router.post(
    "/dev/audit-check",
    operation_id="runDevAuditCheck",
    dependencies=[Depends(dev_tools_enabled)],
)
def run_dev_audit_check(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> AuditCheckOut:
    """Development only: run the daily audit-chain check now (plan 3C), so the
    Audit log screen can be tried without waiting for 04:00."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    return idem.done(200, audit_out(audit_check.run(policy.session)))  # type: ignore[return-value]


# ---- the guided walkthrough (A-117) -------------------------------------------------------


class TourPersonOut(BaseModel):
    # ceo, cpo, hrbp, line_manager, employee, employee_2
    key: str
    person_ref: str
    display_name: str


class TourOut(BaseModel):
    plan_year: int
    people: list[TourPersonOut]
    kpi_name: str


class TourResetOut(BaseModel):
    kpi_id: uuid.UUID
    kpi_name: str


def _tour(policy: AccessMapPolicy) -> tour_service.Tour:
    found = tour_service.load(policy)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND)
    return found


@router.get("/dev/tour", operation_id="getDevTour", dependencies=[Depends(dev_tools_enabled)])
def get_dev_tour(policy: Annotated[AccessMapPolicy, Depends(get_policy)]) -> TourOut:
    """Development only: who the walkthrough goes through, from the demo's
    file (settings.demo_tour_file). 404 when there is none."""
    found = _tour(policy)
    return TourOut(
        plan_year=found.plan_year,
        people=[TourPersonOut(**vars(p)) for p in found.people],
        kpi_name=found.kpi_name,
    )


@router.post(
    "/dev/tour/reset", operation_id="resetDevTour", dependencies=[Depends(dev_tools_enabled)]
)
def reset_dev_tour(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> TourResetOut:
    """Development only: put the walkthrough's draft KPI back, so it can be
    shown again. `409 tour_kpi_in_use` once feedback or a check-in points to it."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    _tour(policy)
    kpi = tour_service.reset(policy)
    return idem.done(  # type: ignore[return-value]
        200, TourResetOut(kpi_id=kpi.id, kpi_name=kpi.versions[-1].name)
    )
