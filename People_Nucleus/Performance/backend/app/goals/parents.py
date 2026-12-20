"""What a KPI can link to (plain BRD section 5: a KPI cannot be submitted
without a parent). Plan 2A delivers the parents; plan 2B's "add a KPI" screen
and plan 2C's Goal Agent choose from this list, so they never offer anything
the person may not see.

Two rules, by settings.goal_parent_rule:
- "manager" (owner, 20 Oct 2026, A-105): goals follow the reporting chain.
  A person links only to a goal of their direct manager: the manager's
  agreed or active KPIs, the team KPIs the manager gave, and the lines of a
  published scorecard the manager enters (the CEO's JazzWorld scorecard, a
  unit CXO's unit scorecard). Offering the manager's KPIs here is what lets
  their names be read as parents; nothing else about them is shown.
  A unit CXO has no KPIs of their own (A-116): their unit scorecard is their
  goals, and its lines name the JazzWorld line each supports.
- "cascade" (DM-05, 8 Oct 2026): any published scorecard line or team KPI the
  person may see.
"""

import uuid
from dataclasses import dataclass
from typing import Literal

from sqlalchemy import false, or_, select

from app.config import get_settings
from app.goals import team_kpis
from app.goals.models import Kpi, KpiVersion, TeamKpi
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_SCORECARD, AccessMapPolicy
from app.platform.units import unit_name
from app.scorecards.models import Scorecard, ScorecardLine

ParentType = Literal["scorecard_line", "team_kpi", "kpi"]
MANAGER_GOALS = "Your manager's goals"


@dataclass(frozen=True)
class Parent:
    type: ParentType
    id: uuid.UUID
    name: str
    # From the top, e.g. ["JazzWorld 2027", "Merchant growth"] or
    # ["JazzCash 2027", "Merchant growth", "Grow active merchants in Lahore"].
    path: list[str]
    scorecard_type: str
    unit_name: str | None


def options(
    policy: AccessMapPolicy, actor: Actor, plan_year: int, q: str | None = None
) -> list[Parent]:
    if get_settings().goal_parent_rule == "manager":
        found = _manager_goals(policy, actor, plan_year)
    else:
        found = _cascade(policy, actor, plan_year)
    if q and q.strip():
        needle = q.strip().casefold()
        found = [p for p in found if any(needle in part.casefold() for part in p.path)]
    return found


def _agreed_version(kpi: Kpi) -> KpiVersion | None:
    """The version in force: the latest agreed one."""
    return next((v for v in reversed(kpi.versions) if v.agreed_at is not None), None)


def _enters(policy: AccessMapPolicy, person: Actor, unit_ref: str | None) -> bool:
    """Whether this person enters the scorecard of this unit (None: JazzWorld)."""
    target = Resource(
        DataClass.SCORECARDS, subject_person_ref=None, unit_ref=unit_ref, kind=KIND_SCORECARD
    )
    return policy.check(person, Action.EDIT, target).allowed


def _manager_goals(policy: AccessMapPolicy, actor: Actor, plan_year: int) -> list[Parent]:
    """A-105: only goals of the person's direct manager."""
    session = policy.session
    manager_ref = policy.manager_of(actor.person_ref)
    if manager_ref is None:
        return []  # the top of the organisation enters the JazzWorld scorecard
    if policy.units_led(actor):
        return []  # a unit CXO's goals are the unit scorecard they enter (A-116)
    manager = Actor(person_ref=manager_ref, roles=policy.roles_of(manager_ref))
    found: list[Parent] = []

    cards = session.scalars(
        select(Scorecard)
        .where(Scorecard.plan_year == plan_year, Scorecard.status == "published")
        # The VEON Group scorecard measures the CFO's bonus; nobody's goals
        # link to it (section 7; A-169).
        .where(Scorecard.type != "VEON_HQ")
        .order_by(Scorecard.type, Scorecard.owner_unit_ref)
    )
    entered = {card.id: card for card in cards if _enters(policy, manager, card.owner_unit_ref)}
    if entered:
        lines = session.scalars(
            select(ScorecardLine)
            .where(ScorecardLine.scorecard_id.in_(entered))
            .order_by(ScorecardLine.scorecard_id, ScorecardLine.position)
        )
        for line in lines:
            card = entered[line.scorecard_id]
            found.append(
                Parent(
                    type="scorecard_line",
                    id=line.id,
                    name=line.kpi_name,
                    path=[card.name, line.kpi_name],
                    scorecard_type=card.type,
                    unit_name=unit_name(card.owner_unit_ref),
                )
            )

    kpis = session.scalars(
        select(Kpi)
        .where(
            Kpi.owner_person_ref == manager_ref,
            Kpi.plan_year == plan_year,
            Kpi.status.in_(("agreed", "active")),
        )
        .order_by(Kpi.created_at, Kpi.id)
    )
    for kpi in kpis:
        version = _agreed_version(kpi)
        if version is None:
            continue
        found.append(
            Parent(
                type="kpi",
                id=kpi.id,
                name=version.name,
                path=[MANAGER_GOALS, version.name],
                scorecard_type="KPI",
                unit_name=None,
            )
        )

    teams = session.scalars(
        select(TeamKpi)
        .where(
            TeamKpi.plan_year == plan_year,
            TeamKpi.closed_at.is_(None),
            TeamKpi.owner_person_ref == manager_ref,
        )
        .where(team_kpis.visible_filter(policy, actor))
        .order_by(TeamKpi.created_at)
    )
    for team in teams:
        found.append(
            Parent(
                type="team_kpi",
                id=team.id,
                name=team.name,
                path=[MANAGER_GOALS, team.name],
                scorecard_type="TEAM",
                unit_name=None,
            )
        )
    return found


def _cascade(policy: AccessMapPolicy, actor: Actor, plan_year: int) -> list[Parent]:
    """DM-05: any published scorecard line or team KPI the person may see."""
    session = policy.session
    seen = policy.visible(actor, DataClass.SCORECARDS)
    lines_stmt = (
        select(ScorecardLine, Scorecard)
        .join(Scorecard, Scorecard.id == ScorecardLine.scorecard_id)
        .where(Scorecard.plan_year == plan_year, Scorecard.status == "published")
        # The VEON Group scorecard measures the CFO's bonus; nobody's goals
        # link to it (section 7; A-169).
        .where(Scorecard.type != "VEON_HQ")
        .order_by(Scorecard.type, Scorecard.owner_unit_ref, ScorecardLine.position)
    )
    if not seen.everyone:
        lines_stmt = lines_stmt.where(
            or_(
                Scorecard.owner_unit_ref.is_(None) if seen.jazzworld else false(),
                Scorecard.owner_unit_ref.in_(seen.unit_refs),
            )
        )
    rows = list(session.execute(lines_stmt))
    order = {"JW": 0, "SBU": 1, "FUNCTION": 2, "VEON_HQ": 3}
    rows.sort(
        key=lambda r: (order.get(r[1].type, 9), unit_name(r[1].owner_unit_ref) or "", r[0].position)
    )

    found: list[Parent] = [
        Parent(
            type="scorecard_line",
            id=line.id,
            name=line.kpi_name,
            path=[card.name, line.kpi_name],
            scorecard_type=card.type,
            unit_name=unit_name(card.owner_unit_ref),
        )
        for line, card in rows
    ]
    names = {line.id: (line.kpi_name, card) for line, card in rows}
    teams = session.scalars(
        select(TeamKpi)
        .where(TeamKpi.plan_year == plan_year, TeamKpi.closed_at.is_(None))
        .where(team_kpis.visible_filter(policy, actor))
        .order_by(TeamKpi.created_at)
    )
    for team in teams:
        line_name, card = names.get(team.parent_line_id, (None, None))
        if card is None:  # its line is not one this person may see
            continue
        found.append(
            Parent(
                type="team_kpi",
                id=team.id,
                name=team.name,
                path=[card.name, line_name or "", team.name],
                scorecard_type=card.type,
                unit_name=unit_name(card.owner_unit_ref),
            )
        )
    return found
