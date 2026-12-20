"""Cascade and manager view resources (docs/api_contract.md, "Views", plan 3A).

Read-only. Weights and shares are percentages ("40" is 40%), worked out here.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query
from pydantic import BaseModel, Field

from app.goals import views
from app.platform import runtime_settings
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.units import (
    PersonName,
    default_plan_year,
    person_name,
    plain,
    to_percent,
    unit_name,
)

router = APIRouter(prefix="/perf", tags=["views"])

PlanYear = Annotated[int, Field(ge=2020, le=2100)]


# ---- team list ---------------------------------------------------------------------------


class OverdueOut(BaseModel):
    code: Literal["waiting_agreement", "progress_missing"]
    kpi_id: uuid.UUID
    kpi_name: str
    # waiting_agreement: when it was submitted; progress_missing: the month owed.
    since: datetime | date
    text: str


class TeamRowOut(BaseModel):
    person: PersonName
    manager: PersonName | None
    unit_name: str | None
    drafted: int
    submitted: int
    active: int
    allocated_percent: Decimal
    overdue: list[OverdueOut]
    # Feedback about the person that the viewer may read, given in the plan year (A-58).
    feedback_count: int
    # When the latest check-in the viewer may see was held (plan R2-2B); null if none.
    last_check_in: datetime | None
    # Whether the viewer may book a check-in with this person: their line manager (R-02).
    can_book_check_in: bool


class TeamList(BaseModel):
    plan_year: int
    nudge_after_working_days: int
    people: list[TeamRowOut]


def _overdue_text(item: views.OverdueItem) -> str:
    if item.code == "waiting_agreement":
        return f"“{item.kpi_name}” is waiting for agreement"
    month = item.since.strftime("%B %Y")
    return f"No progress for {month} on “{item.kpi_name}”"


@router.get("/team", operation_id="getTeamList")
def get_team_list(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> TeamList:
    """Everyone whose goals the caller may see (section 12), overdue first
    (UX-04 *): a KPI waiting for agreement beyond the nudge days in force, or
    an active KPI with no progress for last month (owner, 9 Oct 2026)."""
    session = policy.session
    year = plan_year or default_plan_year(session)
    rows = views.team_list(policy, actor, year)
    out = [
        TeamRowOut(
            person=person_name(r.person_ref),
            manager=person_name(r.manager_ref) if r.manager_ref else None,
            unit_name=unit_name(r.unit_ref),
            drafted=r.drafted,
            submitted=r.submitted,
            active=r.active,
            allocated_percent=to_percent(r.allocated) or Decimal(0),
            feedback_count=r.feedback_count,
            last_check_in=r.last_check_in,
            can_book_check_in=r.manager_ref == actor.person_ref,
            overdue=[
                OverdueOut(
                    code=o.code,
                    kpi_id=o.kpi_id,
                    kpi_name=o.kpi_name,
                    since=o.since,
                    text=_overdue_text(o),
                )
                for o in r.overdue
            ],
        )
        for r in rows
    ]
    out.sort(key=lambda r: (not r.overdue, r.person.display_name.casefold()))
    return TeamList(
        plan_year=year,
        nudge_after_working_days=runtime_settings.get(session, "kpi_nudge_after_working_days"),
        people=out,
    )


# ---- stretch heat map --------------------------------------------------------------------


class StretchPersonOut(BaseModel):
    person: PersonName
    weight_percent: Decimal
    on_stretch_percent: Decimal
    share_percent: Decimal | None  # of their counted weight; None with no KPIs counted


class StretchTeamOut(BaseModel):
    manager: PersonName
    unit_name: str | None
    people_count: int
    people_with_stretch: int
    share_percent: Decimal | None  # of the team's counted weight
    people: list[StretchPersonOut]


class HeatMap(BaseModel):
    plan_year: int
    teams: list[StretchTeamOut]


@router.get("/heat-map", operation_id="getStretchHeatMap")
def get_heat_map(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> HeatMap:
    """For each team the caller may see (their own and those below them; every
    team for the CPO and the Group CEO), the share of the team's KPI weight on
    KPIs with a stretch level set, and each person's share (F8; owner, 9 Oct 2026).
    Counts submitted and agreed KPIs, as the weight total does."""
    year = plan_year or default_plan_year(policy.session)
    teams = [
        StretchTeamOut(
            manager=person_name(t.manager_ref),
            unit_name=unit_name(t.unit_ref),
            people_count=len(t.people),
            people_with_stretch=t.people_with_stretch,
            share_percent=t.share,
            people=sorted(
                (
                    StretchPersonOut(
                        person=person_name(p.person_ref),
                        weight_percent=views._percent(p.weight),
                        on_stretch_percent=views._percent(p.on_stretch),
                        share_percent=p.share,
                    )
                    for p in t.people
                ),
                key=lambda p: p.person.display_name.casefold(),
            ),
        )
        for t in views.heat_map(policy, actor, year)
    ]
    teams.sort(key=lambda t: ((t.unit_name or "").casefold(), t.manager.display_name.casefold()))
    return HeatMap(plan_year=year, teams=teams)


# ---- KPI tree ----------------------------------------------------------------------------


class NodeOut(BaseModel):
    type: views.NodeType
    id: uuid.UUID
    name: str
    owner: PersonName | None
    status: str | None
    weight_percent: Decimal | None
    children_count: int
    # KPIs: the latest actual against the target (A-84); not a score.
    progress_percent: Decimal | None = None


class TreeOut(BaseModel):
    path: list[NodeOut]
    node: NodeOut
    children: list[NodeOut]


def _node(node: views.Node) -> NodeOut:
    return NodeOut(
        type=node.type,
        id=node.id,
        name=node.name,
        owner=person_name(node.owner_ref) if node.owner_ref else None,
        status=node.status,
        weight_percent=to_percent(node.weight),
        children_count=node.children_count,
        progress_percent=node.progress,
    )


@router.get("/tree/{node_type}/{node_id}", operation_id="getKpiTree")
def get_tree(
    node_type: views.NodeType,
    node_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> TreeOut:
    """A scorecard, line, team KPI or KPI with the path above it and what links
    to it below (F7), showing only what the caller may see (section 12)."""
    found = views.tree(policy, actor, node_type, node_id)
    return TreeOut(
        path=[_node(n) for n in found.path],
        node=_node(found.node),
        children=[_node(n) for n in found.children],
    )


# ---- entry times ---------------------------------------------------------------------------


class TimesOut(BaseModel):
    count: int
    median_seconds: int
    within_target_percent: Decimal


class MonthOut(BaseModel):
    month: date
    enter: TimesOut | None
    agree: TimesOut | None


class EntryTimes(BaseModel):
    target_seconds: int
    months: list[MonthOut]


# ---- alignment (A-85) ---------------------------------------------------------------------


class GoalOut(BaseModel):
    type: Literal["kpi", "team_kpi", "scorecard_line"]
    id: uuid.UUID
    name: str
    status: str | None
    weight_percent: Decimal | None
    progress_percent: Decimal | None


class TheirKpiOut(BaseModel):
    id: uuid.UUID
    name: str
    kpi_type: str
    status: str
    unit: str | None
    target: Decimal | None
    weight_percent: Decimal | None
    progress_percent: Decimal | None  # latest actual against the target (A-84)
    latest_actual: Decimal | None
    latest_period: date | None
    path: list[str]
    feeds: list[GoalOut]  # the viewer's goals it sits under


class AlignmentOut(BaseModel):
    person: PersonName
    plan_year: int
    # Of the person's 100%: the weight under the viewer's goals, and all counted weight.
    linked_weight_percent: Decimal
    allocated_percent: Decimal
    yours: list[GoalOut]
    theirs: list[TheirKpiOut]


def _goal(goal: views.Goal) -> GoalOut:
    return GoalOut(
        type=goal.type,
        id=goal.id,
        name=goal.name,
        status=goal.status,
        weight_percent=to_percent(goal.weight),
        progress_percent=goal.progress,
    )


@router.get("/people/{person_ref}/alignment", operation_id="getAlignment")
def get_alignment(
    person_ref: Annotated[str, Path(min_length=1, max_length=64)],
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> AlignmentOut:
    """A person's KPIs and how much of their weight sits under the caller's
    goals (A-85): team KPIs the caller gave them, scorecard lines the
    caller's own KPIs serve, or lines of a scorecard the caller enters
    (A-116). For anyone whose goals the caller may read."""
    year = plan_year or default_plan_year(policy.session)
    found = views.alignment(policy, actor, person_ref, year)
    return AlignmentOut(
        person=person_name(person_ref),
        plan_year=year,
        linked_weight_percent=to_percent(found.linked_weight) or Decimal(0),
        allocated_percent=to_percent(found.allocated) or Decimal(0),
        yours=[_goal(goal) for goal in found.yours],
        theirs=[
            TheirKpiOut(
                id=item.kpi.id,
                name=item.version.name,
                kpi_type=item.version.kpi_type,
                status=item.kpi.status,
                unit=item.version.unit,
                target=plain(item.version.target),
                weight_percent=to_percent(item.weight),
                progress_percent=item.progress,
                latest_actual=plain(item.latest_actual),
                latest_period=item.latest_period,
                path=item.path,
                feeds=[_goal(goal) for goal in item.feeds],
            )
            for item in found.theirs
        ],
    )


@router.get("/entry-times", operation_id="getEntryTimes")
def get_entry_times(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    months: Annotated[int, Query(ge=1, le=24)] = 6,
) -> EntryTimes:
    """How long entering and agreeing a KPI take, month by month: the median and
    the share done within three minutes (section 5). CPO only; nobody's name
    (owner, 9 Oct 2026)."""
    by_month: dict[date, MonthOut] = {}
    for row in views.entry_times(policy, actor, months):
        month = by_month.setdefault(row.month, MonthOut(month=row.month, enter=None, agree=None))
        times = TimesOut(
            count=row.count,
            median_seconds=row.median_seconds,
            within_target_percent=(Decimal(row.within_target) / row.count * 100).quantize(
                Decimal("0.1")
            ),
        )
        setattr(month, row.kind, times)
    return EntryTimes(
        target_seconds=views.TARGET_SECONDS,
        months=sorted(by_month.values(), key=lambda m: m.month, reverse=True),
    )
