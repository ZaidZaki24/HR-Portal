"""Parents and team KPI resources (docs/api_contract.md, "Parents and weights"
and "Team KPIs", plan 2A).

Weights are percentages here ("20" is 20%). Every write needs an
Idempotency-Key (T-14).
"""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints

from app.goals import parents, team_kpis
from app.goals.content import KpiContent
from app.goals.models import TeamKpi
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.models import AccessMapEntry
from app.platform.units import (
    PersonName,
    default_plan_year,
    person_name,
    plain,
    to_percent,
    unit_name,
)
from app.scorecards.models import Scorecard, ScorecardLine

router = APIRouter(prefix="/perf", tags=["goals"])

PlanYear = Annotated[int, Field(ge=2020, le=2100)]
Weight = Annotated[Decimal, Field(gt=0, le=100, max_digits=7, decimal_places=4)]
PersonRef = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


# ---- parents ---------------------------------------------------------------------------


class ParentOption(BaseModel):
    type: Literal["scorecard_line", "team_kpi", "kpi"]  # kpi: A-105
    id: uuid.UUID
    name: str
    path: list[str]
    scorecard_type: str
    unit_name: str | None


class ParentList(BaseModel):
    plan_year: int
    parents: list[ParentOption]


@router.get("/parents", operation_id="listParents")
def list_parents(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
) -> ParentList:
    """Published scorecard lines and team KPIs the caller may see: what a KPI
    can link to (DM-05). Lines appear only once their scorecard is published (DM-03)."""
    year = plan_year or default_plan_year(policy.session)
    return ParentList(
        plan_year=year,
        parents=[ParentOption(**p.__dict__) for p in parents.options(policy, actor, year, q)],
    )


# ---- team KPIs -------------------------------------------------------------------------


class GivenKpi(BaseModel):
    kpi_id: uuid.UUID
    person: PersonName
    status: str
    weight_percent: Decimal | None


class TeamKpiOut(BaseModel):
    id: uuid.UUID
    plan_year: int
    owner: PersonName
    assign_scope: Literal["line", "unit"]
    unit_ref: str | None
    unit_name: str | None
    parent_line_id: uuid.UUID
    parent_path: list[str]
    content: KpiContent
    given_count: int
    created_at: datetime
    allowed_actions: list[str]


class TeamKpiDetail(TeamKpiOut):
    given: list[GivenKpi]


class TeamKpiList(BaseModel):
    plan_year: int
    team_kpis: list[TeamKpiOut]
    # How the caller may create one: "line" if they manage people; one entry
    # per unit they lead (R-01).
    can_create: list["CreateScope"]


class CreateScope(BaseModel):
    assign_scope: Literal["line", "unit"]
    unit_ref: str | None
    unit_name: str | None


TeamKpiList.model_rebuild()


class TeamKpiCreate(BaseModel):
    plan_year: PlanYear
    assign_scope: Literal["line", "unit"]
    unit_ref: str | None = None
    parent_line_id: uuid.UUID
    content: KpiContent


class Candidate(BaseModel):
    person_ref: str
    display_name: str
    unit_name: str | None
    manager: PersonName | None
    already_given: bool


class GiveRequest(BaseModel):
    person_refs: Annotated[list[PersonRef], Field(max_length=team_kpis.MAX_PEOPLE_PER_GIVE + 1)]
    weight_percent: Weight


class Refused(BaseModel):
    person: PersonName
    code: str
    message: str


class GiveResult(BaseModel):
    created: list[GivenKpi]
    refused: list[Refused]


def _parent_path(policy: AccessMapPolicy, team: TeamKpi) -> list[str]:
    line = policy.session.get(ScorecardLine, team.parent_line_id)
    card = policy.session.get(Scorecard, line.scorecard_id) if line else None
    return [card.name, line.kpi_name] if line and card else []


def _content(team: TeamKpi) -> KpiContent:
    return KpiContent(
        kpi_type=team.kpi_type,  # type: ignore[arg-type]
        name=team.name,
        unit=team.unit,
        baseline=plain(team.baseline),
        threshold=plain(team.threshold),
        target=plain(team.target),
        stretch=plain(team.stretch),
        due_date=team.due_date,
        evidence_source=team.evidence_source,
    )


def _summary(policy: AccessMapPolicy, actor: Actor, team: TeamKpi) -> dict[str, object]:
    given = team_kpis.given_kpis(policy.session, team)
    return {
        "id": team.id,
        "plan_year": team.plan_year,
        "owner": person_name(team.owner_person_ref),
        "assign_scope": team.assign_scope,
        "unit_ref": team.unit_ref,
        "unit_name": unit_name(team.unit_ref),
        "parent_line_id": team.parent_line_id,
        "parent_path": _parent_path(policy, team),
        "content": _content(team),
        "given_count": len(given),
        "created_at": team.created_at,
        "allowed_actions": ["give"] if team.owner_person_ref == actor.person_ref else [],
    }


def _given(kpi_and_version) -> GivenKpi:  # noqa: ANN001
    kpi, version = kpi_and_version
    return GivenKpi(
        kpi_id=kpi.id,
        person=person_name(kpi.owner_person_ref),
        status=kpi.status,
        weight_percent=to_percent(version.weight),
    )


def _detail(policy: AccessMapPolicy, actor: Actor, team: TeamKpi) -> TeamKpiDetail:
    given = team_kpis.given_kpis(policy.session, team)
    return TeamKpiDetail(
        **_summary(policy, actor, team),  # type: ignore[arg-type]
        given=sorted((_given(g) for g in given), key=lambda g: g.person.display_name),
    )


@router.get("/team-kpis", operation_id="listTeamKpis")
def list_team_kpis(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> TeamKpiList:
    """Team KPIs the caller created or that apply to them, and how they may create one."""
    year = plan_year or default_plan_year(policy.session)
    can_create: list[CreateScope] = []
    if "line_manager" in actor.roles:
        can_create.append(CreateScope(assign_scope="line", unit_ref=None, unit_name=None))
    for unit in sorted(policy.units_led(actor), key=lambda u: unit_name(u) or u):
        can_create.append(
            CreateScope(assign_scope="unit", unit_ref=unit, unit_name=unit_name(unit))
        )
    return TeamKpiList(
        plan_year=year,
        team_kpis=[
            TeamKpiOut(**_summary(policy, actor, t))  # type: ignore[arg-type]
            for t in team_kpis.list_visible(policy, actor, year)
        ],
        can_create=can_create,
    )


@router.get("/team-kpis/{team_kpi_id}", operation_id="getTeamKpi")
def get_team_kpi(
    team_kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> TeamKpiDetail:
    return _detail(policy, actor, team_kpis.get_visible(policy, actor, team_kpi_id))


@router.get("/team-kpis/{team_kpi_id}/candidates", operation_id="listTeamKpiCandidates")
def list_candidates(
    team_kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[Candidate]:
    """Who the creator can give it to: their line, or the unit (R-01)."""
    team = team_kpis.get_visible(policy, actor, team_kpi_id)
    if team.owner_person_ref != actor.person_ref:
        return []
    given = {
        kpi.owner_person_ref
        for kpi, _ in team_kpis.given_kpis(policy.session, team)
        if kpi.status != "closed"
    }
    people = []
    for ref in team_kpis.scope_people(policy, team):
        entry = policy.session.get(AccessMapEntry, ref)
        people.append(
            Candidate(
                person_ref=ref,
                display_name=person_name(ref).display_name,
                unit_name=unit_name(entry.unit_ref) if entry else None,
                manager=person_name(entry.manager_ref) if entry and entry.manager_ref else None,
                already_given=ref in given,
            )
        )
    return sorted(people, key=lambda c: c.display_name.casefold())


@router.post("/team-kpis", operation_id="createTeamKpi", status_code=201)
def create_team_kpi(
    body: TeamKpiCreate,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> TeamKpiDetail:
    """Create a team KPI under a published scorecard line: a line manager for
    their line, a unit CXO for a unit they lead (R-01). Nobody has it until it is given."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    team = team_kpis.create(
        policy,
        actor,
        plan_year=body.plan_year,
        assign_scope=body.assign_scope,
        unit_ref=body.unit_ref or None,
        parent_line_id=body.parent_line_id,
        content=body.content,
    )
    return idem.done(201, _detail(policy, actor, team))  # type: ignore[return-value]


@router.post("/team-kpis/{team_kpi_id}/give", operation_id="giveTeamKpi")
def give_team_kpi(
    team_kpi_id: uuid.UUID,
    body: GiveRequest,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> GiveResult:
    """Give it to many people in one action. Each gets their own KPI,
    submitted, for their line manager to agree (DM-04). People who can't have
    it come back in `refused` with the reason."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    team = team_kpis.get_visible(policy, actor, team_kpi_id)
    created, refused = team_kpis.give(
        policy, actor, team, person_refs=body.person_refs, weight_percent=body.weight_percent
    )
    session = policy.session
    result = GiveResult(
        created=[
            GivenKpi(
                kpi_id=kpi.id,
                person=person_name(kpi.owner_person_ref),
                status=kpi.status,
                weight_percent=body.weight_percent,
            )
            for kpi in created
        ],
        refused=[
            Refused(person=person_name(r.person_ref), code=r.code, message=r.message)
            for r in refused
        ],
    )
    session.flush()
    return idem.done(200, result)  # type: ignore[return-value]
