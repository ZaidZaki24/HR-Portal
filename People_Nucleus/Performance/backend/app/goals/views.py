"""Cascade and manager views (plan 3A; plain BRD sections 5 and 12; roadmap
F7, F8 and the 3-minute measure). Read-only: nothing here changes a KPI.

- Team list: one row per person whose goals the viewer may see, with their
  KPIs' states; overdue people first (Developer BRD UX-04 *). Overdue (owner,
  9 Oct 2026): a KPI submitted and waiting for agreement longer than the nudge
  days in force (P-02, working days), or an active KPI with no progress for
  last month.
- Stretch heat map (F8): for each line manager's team (their direct reports;
  owner, 9 Oct 2026), the share of the team's KPI weight on KPIs with a
  stretch level set (owner, 9 Oct 2026), and each person's share, so it shows
  whether stretch is shared or carried by a few. Managers see their own team
  and the teams below them; the CPO, and the Group CEO as everyone's
  manager, see every team.
- KPI tree (F7): a scorecard, line, team KPI or KPI with the path above it and
  the children below it, showing only what the viewer may see.
- Entry times: monthly medians of how long entering and agreeing a KPI take,
  for the CPO only, with nobody's name (owner, 9 Oct 2026).

Weights and shares are worked out here and sent as percentages; the browser
does no maths with them.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Literal

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.goals import kpis as kpi_service
from app.goals import progress as kpi_progress
from app.goals import team_kpis
from app.goals.models import Kpi, KpiProgress, KpiTiming, KpiVersion, TeamKpi
from app.platform import runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import KIND_ENTRY_TIMES, AccessMapPolicy
from app.platform.models import AccessMapEntry, WorkflowTransition
from app.platform.problems import ProblemError
from app.platform.reporting import line_above
from app.platform.working_days import PAKISTAN, add_working_days
from app.scorecards import service as scorecards
from app.scorecards.models import Scorecard, ScorecardLine

ZERO = Decimal(0)
TARGET_SECONDS = 180  # three minutes (section 5)


def current_version(kpi: Kpi) -> KpiVersion:
    """The version that describes the KPI now: the one in force, else the latest."""
    return kpi_service.in_force(kpi) or kpi_service.latest(kpi)


def counted_version(kpi: Kpi) -> KpiVersion | None:
    """The version whose weight counts toward the person's 100% (as in plan 2B)."""
    if kpi.status == "submitted":
        return kpi_service.latest(kpi)
    if kpi.status in ("agreed", "active"):
        return kpi_service.in_force(kpi)
    return None


def _kpis_of(session: Session, people: set[str], plan_year: int) -> dict[str, list[Kpi]]:
    """Open KPIs of these people for the plan year, with their versions, in one go."""
    by_person: dict[str, list[Kpi]] = defaultdict(list)
    if not people:
        return by_person
    stmt = (
        select(Kpi)
        .where(
            Kpi.owner_person_ref.in_(people),
            Kpi.plan_year == plan_year,
            Kpi.status != "closed",
        )
        .options(selectinload(Kpi.versions))
        .order_by(Kpi.created_at, Kpi.id)
    )
    for kpi in session.scalars(stmt):
        by_person[kpi.owner_person_ref].append(kpi)
    return by_person


def _share(part: Decimal, whole: Decimal) -> Decimal | None:
    """part / whole as a percentage with one decimal; None when there is no whole."""
    if whole <= ZERO:
        return None
    return (part / whole * 100).quantize(Decimal("0.1"))


def _percent(fraction: Decimal) -> Decimal:
    return (fraction * 100).quantize(Decimal("0.1"))


# ---- team list ---------------------------------------------------------------------------


@dataclass
class OverdueItem:
    code: Literal["waiting_agreement", "progress_missing"]
    kpi_id: uuid.UUID
    kpi_name: str
    since: datetime | date


@dataclass
class TeamRow:
    person_ref: str
    manager_ref: str | None
    unit_ref: str
    drafted: int = 0
    submitted: int = 0
    active: int = 0
    allocated: Decimal = ZERO
    overdue: list[OverdueItem] = field(default_factory=list)
    # Feedback about the person the viewer may read, given in the plan year (A-58).
    feedback_count: int = 0
    # The latest held check-in the viewer may see (UX-04 *; plan R2-2B).
    last_check_in: datetime | None = None


def last_month(now: datetime) -> date:
    """The first day of the month before `now`, in Pakistan time."""
    first = now.astimezone(PAKISTAN).date().replace(day=1)
    return (first - timedelta(days=1)).replace(day=1)


def team_list(
    policy: AccessMapPolicy, actor: Actor, plan_year: int, now: datetime | None = None
) -> list[TeamRow]:
    """Everyone whose goals the viewer may see, but not the viewer, overdue first."""
    session = policy.session
    now = now or datetime.now(PAKISTAN)
    people = policy.people_in(policy.visible(actor, DataClass.GOALS)) - {actor.person_ref}
    if not people:
        return []
    entries = {
        e.person_ref: e
        for e in session.scalars(
            select(AccessMapEntry).where(AccessMapEntry.person_ref.in_(people))
        )
    }
    by_person = _kpis_of(session, people, plan_year)
    all_kpis = [k for ks in by_person.values() for k in ks]

    # When each waiting KPI was submitted: its latest move into "submitted".
    waiting = [k.id for k in all_kpis if k.status == "submitted"]
    submitted_at: dict[uuid.UUID, datetime] = {}
    if waiting:
        stmt = (
            select(WorkflowTransition.subject_id, func.max(WorkflowTransition.acted_at))
            .where(
                WorkflowTransition.subject_type == "kpi",
                WorkflowTransition.subject_id.in_(waiting),
                WorkflowTransition.to_state == "submitted",
            )
            .group_by(WorkflowTransition.subject_id)
        )
        submitted_at = dict(session.execute(stmt).all())

    # Which active KPIs have last month's progress.
    month = last_month(now)
    month_start = datetime.combine(
        now.astimezone(PAKISTAN).date().replace(day=1), datetime.min.time(), PAKISTAN
    )
    active_ids = [k.id for k in all_kpis if k.status in ("agreed", "active")]
    reported: set[uuid.UUID] = set()
    if active_ids:
        reported = set(
            session.scalars(
                select(KpiProgress.kpi_id).where(
                    KpiProgress.kpi_id.in_(active_ids), KpiProgress.period == month
                )
            )
        )

    nudge_days = runtime_settings.get(session, "kpi_nudge_after_working_days")
    weekend = runtime_settings.get(session, "working_week_weekend_days")
    holidays = set(runtime_settings.get(session, "holidays"))

    # A-58: only what the viewer may read, given in the plan year (Pakistan time).
    from app.checkins import feedback  # the feedback module builds on this one

    year_start = datetime(plan_year, 1, 1, tzinfo=PAKISTAN)
    feedback_counts: dict[str, int] = defaultdict(int)
    for item in feedback.readable_about(
        policy, actor, people, since=year_start, until=year_start.replace(year=plan_year + 1)
    ):
        feedback_counts[item.receiver_person_ref] += 1

    from app.checkins import check_ins  # builds on this module too

    last_check_ins = check_ins.last_held(policy, actor, people)

    rows: list[TeamRow] = []
    for ref in people:
        entry = entries.get(ref)
        row = TeamRow(
            person_ref=ref,
            manager_ref=entry.manager_ref if entry else None,
            unit_ref=entry.unit_ref if entry else "",
            feedback_count=feedback_counts[ref],
            last_check_in=last_check_ins.get(ref),
        )
        for kpi in by_person.get(ref, []):
            version = counted_version(kpi)
            if kpi.status == "drafted":
                row.drafted += 1
            elif kpi.status == "submitted":
                row.submitted += 1
                since = submitted_at.get(kpi.id)
                if (
                    since is not None
                    and add_working_days(since, nudge_days, weekend, holidays) <= now
                ):
                    row.overdue.append(
                        OverdueItem("waiting_agreement", kpi.id, current_version(kpi).name, since)
                    )
            else:
                row.active += 1
                agreed = kpi_service.in_force(kpi)
                # Only KPIs in force before this month began owe last month's progress.
                if (
                    agreed is not None
                    and agreed.agreed_at is not None
                    and agreed.agreed_at < month_start
                    and kpi.id not in reported
                ):
                    row.overdue.append(OverdueItem("progress_missing", kpi.id, agreed.name, month))
            if version is not None and version.weight is not None:
                row.allocated += version.weight
        rows.append(row)
    return rows


# ---- stretch heat map --------------------------------------------------------------------


@dataclass
class StretchPerson:
    person_ref: str
    weight: Decimal  # counted weight, a fraction
    on_stretch: Decimal  # of which on KPIs with a stretch level

    @property
    def share(self) -> Decimal | None:
        return _share(self.on_stretch, self.weight)


@dataclass
class StretchTeam:
    manager_ref: str
    unit_ref: str
    people: list[StretchPerson]

    @property
    def weight(self) -> Decimal:
        return sum((p.weight for p in self.people), ZERO)

    @property
    def on_stretch(self) -> Decimal:
        return sum((p.on_stretch for p in self.people), ZERO)

    @property
    def share(self) -> Decimal | None:
        return _share(self.on_stretch, self.weight)

    @property
    def people_with_stretch(self) -> int:
        return sum(1 for p in self.people if p.on_stretch > ZERO)


def heat_map_managers(policy: AccessMapPolicy, actor: Actor) -> set[str]:
    """Whose teams the viewer sees: their own and those of managers below them;
    every team for the CPO and the Group CEO (section 5: managers and the CPO)."""
    session = policy.session
    managers = set(
        session.scalars(
            select(AccessMapEntry.manager_ref)
            .where(AccessMapEntry.manager_ref.is_not(None))
            .distinct()
        )
    )
    if actor.roles & {Role.CPO, Role.GROUP_CEO}:
        return managers
    if Role.LINE_MANAGER not in actor.roles:
        return set()
    return managers & ({actor.person_ref} | policy.line_of(actor.person_ref))


def heat_map(policy: AccessMapPolicy, actor: Actor, plan_year: int) -> list[StretchTeam]:
    session = policy.session
    managers = heat_map_managers(policy, actor)
    if not managers:
        return []
    members: dict[str, list[AccessMapEntry]] = defaultdict(list)
    for entry in session.scalars(
        select(AccessMapEntry).where(AccessMapEntry.manager_ref.in_(managers))
    ):
        members[entry.manager_ref].append(entry)  # type: ignore[index]
    units = dict(
        session.execute(
            select(AccessMapEntry.person_ref, AccessMapEntry.unit_ref).where(
                AccessMapEntry.person_ref.in_(managers)
            )
        ).all()
    )
    everyone = {e.person_ref for es in members.values() for e in es}
    by_person = _kpis_of(session, everyone, plan_year)

    teams: list[StretchTeam] = []
    for manager in managers:
        people = []
        for entry in members.get(manager, []):
            weight = on_stretch = ZERO
            for kpi in by_person.get(entry.person_ref, []):
                version = counted_version(kpi)
                if version is None or version.weight is None:
                    continue
                weight += version.weight
                if version.stretch is not None:
                    on_stretch += version.weight
            people.append(StretchPerson(entry.person_ref, weight, on_stretch))
        teams.append(StretchTeam(manager, units.get(manager, ""), people))
    return teams


# ---- KPI tree ----------------------------------------------------------------------------

NodeType = Literal["scorecard", "scorecard_line", "team_kpi", "kpi"]


@dataclass
class Node:
    type: NodeType
    id: uuid.UUID
    name: str
    # For KPIs: whose it is, its state and weight. For others: None.
    owner_ref: str | None = None
    status: str | None = None
    weight: Decimal | None = None
    children_count: int = 0  # what the viewer may see below it
    progress: Decimal | None = None  # KPIs only (A-84)


@dataclass
class Tree:
    path: list[Node]  # from the top, not including the node
    node: Node
    children: list[Node]


def _not_found() -> ProblemError:
    return ProblemError(404, "not_found")


def _kpi_node(
    session: Session,
    kpi: Kpi,
    policy: AccessMapPolicy | None = None,
    actor: Actor | None = None,
) -> Node:
    """With a policy and actor, it also counts the KPIs linked to it (A-105)."""
    version = current_version(kpi)
    node = Node(
        "kpi",
        kpi.id,
        version.name,
        owner_ref=kpi.owner_person_ref,
        status=kpi.status,
        weight=version.weight,
        progress=kpi_progress.of(session, kpi, version),
    )
    if policy is not None and actor is not None:
        node.children_count = len(_children_kpis(policy, actor, kpi_id=kpi.id))
    return node


def _children_kpis(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    line_id: uuid.UUID | None = None,
    team_id: uuid.UUID | None = None,
    kpi_id: uuid.UUID | None = None,
) -> list[Kpi]:
    """Open KPIs whose current version links here, owned by people whose goals
    the viewer may see. Discarded drafts are closed, so they never show."""
    session = policy.session
    if line_id is not None:
        column, target, field = KpiVersion.parent_line_id, line_id, "parent_line_id"
    elif team_id is not None:
        column, target, field = KpiVersion.parent_team_kpi_id, team_id, "parent_team_kpi_id"
    else:  # a manager's goal (A-105)
        column, target, field = KpiVersion.parent_kpi_id, kpi_id, "parent_kpi_id"
    candidates = session.scalars(
        select(Kpi)
        .join(KpiVersion, KpiVersion.kpi_id == Kpi.id)
        .where(column == target, Kpi.status != "closed")
        .options(selectinload(Kpi.versions))
        .distinct()
    )
    seen = policy.visible(actor, DataClass.GOALS)
    visible = None if seen.everyone else policy.people_in(seen)
    found = []
    for kpi in candidates:
        version = current_version(kpi)
        if getattr(version, field) != target:
            continue  # linked by an older version only
        if visible is not None and kpi.owner_person_ref not in visible:
            continue
        found.append(kpi)
    return sorted(found, key=lambda k: (k.owner_person_ref, k.created_at))


def _visible_team_kpis(policy: AccessMapPolicy, actor: Actor, line_id: uuid.UUID) -> list[TeamKpi]:
    stmt = (
        select(TeamKpi)
        .where(TeamKpi.parent_line_id == line_id, TeamKpi.closed_at.is_(None))
        .where(team_kpis.visible_filter(policy, actor))
        .order_by(TeamKpi.created_at)
    )
    return list(policy.session.scalars(stmt))


def _supporting_lines(
    policy: AccessMapPolicy, actor: Actor, line_id: uuid.UUID
) -> list[ScorecardLine]:
    """Unit and function lines that name this JazzWorld line (A-105), on
    scorecards the viewer may read."""
    session = policy.session
    found = []
    for line in session.scalars(
        select(ScorecardLine)
        .where(ScorecardLine.supports_line_id == line_id)
        .order_by(ScorecardLine.scorecard_id, ScorecardLine.position)
    ):
        card = session.get(Scorecard, line.scorecard_id)
        if card is not None and scorecards.may_read(policy, actor, card):
            found.append(line)
    return found


def _line_node(policy: AccessMapPolicy, actor: Actor, line: ScorecardLine, *, count: bool) -> Node:
    node = Node("scorecard_line", line.id, line.kpi_name, weight=line.weight)
    if count:
        node.children_count = (
            len(_supporting_lines(policy, actor, line.id))
            + len(_visible_team_kpis(policy, actor, line.id))
            + len(_children_kpis(policy, actor, line_id=line.id))
        )
    return node


def _team_node(policy: AccessMapPolicy, actor: Actor, team: TeamKpi, *, count: bool) -> Node:
    node = Node("team_kpi", team.id, team.name, owner_ref=team.owner_person_ref)
    if count:
        node.children_count = len(_children_kpis(policy, actor, team_id=team.id))
    return node


def _card_of_line(
    policy: AccessMapPolicy, actor: Actor, line_id: uuid.UUID
) -> tuple[Scorecard, ScorecardLine]:
    line = policy.session.get(ScorecardLine, line_id)
    card = policy.session.get(Scorecard, line.scorecard_id) if line else None
    if line is None or card is None or not scorecards.may_read(policy, actor, card):
        raise _not_found()
    return card, line


def _line_path(policy: AccessMapPolicy, actor: Actor, line: ScorecardLine) -> list[Node]:
    """Above a line: the JazzWorld line it supports, if any (A-105), then its card."""
    path: list[Node] = []
    if line.supports_line_id is not None:
        try:
            top_card, top_line = _card_of_line(policy, actor, line.supports_line_id)
            path = [
                Node("scorecard", top_card.id, top_card.name),
                _line_node(policy, actor, top_line, count=False),
            ]
        except ProblemError:
            path = []
    card = policy.session.get(Scorecard, line.scorecard_id)
    if card is not None:
        path.append(Node("scorecard", card.id, card.name))
    return path


def _chain_goal(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> bool:
    """An agreed or active goal of someone above the viewer in their line,
    under the manager rule (A-105): its name and what links to it may be
    read, so the chain of goals can be followed upward."""
    if get_settings().goal_parent_rule != "manager" or kpi.status not in ("agreed", "active"):
        return False
    return any(a.person_ref == kpi.owner_person_ref for a in line_above(policy, actor.person_ref))


def tree(policy: AccessMapPolicy, actor: Actor, node_type: NodeType, node_id: uuid.UUID) -> Tree:
    session = policy.session
    if node_type == "scorecard":
        card = scorecards.get_visible(policy, actor, node_id)
        return Tree(
            path=[],
            node=Node("scorecard", card.id, card.name),
            children=[_line_node(policy, actor, line, count=True) for line in card.lines],
        )

    if node_type == "scorecard_line":
        card, line = _card_of_line(policy, actor, node_id)
        children = [
            _line_node(policy, actor, supporting, count=True)
            for supporting in _supporting_lines(policy, actor, line.id)
        ]
        children += [
            _team_node(policy, actor, t, count=True)
            for t in _visible_team_kpis(policy, actor, line.id)
        ]
        children += [
            _kpi_node(session, k, policy, actor)
            for k in _children_kpis(policy, actor, line_id=line.id)
        ]
        return Tree(
            path=_line_path(policy, actor, line),
            node=_line_node(policy, actor, line, count=False),
            children=children,
        )

    if node_type == "team_kpi":
        team = team_kpis.get_visible(policy, actor, node_id)
        card, line = _card_of_line(policy, actor, team.parent_line_id)
        return Tree(
            path=[
                *_line_path(policy, actor, line),
                _line_node(policy, actor, line, count=False),
            ],
            node=_team_node(policy, actor, team, count=False),
            children=[
                _kpi_node(session, k, policy, actor)
                for k in _children_kpis(policy, actor, team_id=team.id)
            ],
        )

    kpi = session.get(Kpi, node_id)
    if kpi is None or not (
        policy.check(actor, Action.READ, kpi_service.resource(kpi.owner_person_ref)).allowed
        or _chain_goal(policy, actor, kpi)
    ):
        raise _not_found()
    path: list[Node] = []
    # Up through the managers' goals it links to (A-105), then to the line.
    top = current_version(kpi)
    seen = {kpi.id}
    while top.parent_kpi_id is not None and top.parent_kpi_id not in seen and len(seen) < 30:
        above = session.get(Kpi, top.parent_kpi_id)
        if above is None:
            break
        seen.add(above.id)
        path.insert(0, _kpi_node(session, above))
        top = current_version(above)
    line_id = top.parent_line_id
    if top.parent_team_kpi_id is not None:
        team = session.get(TeamKpi, top.parent_team_kpi_id)
        if team is not None:
            line_id = team.parent_line_id
            path.insert(0, _team_node(policy, actor, team, count=False))
    if line_id is not None:
        try:
            _, line = _card_of_line(policy, actor, line_id)
            path[:0] = [
                *_line_path(policy, actor, line),
                _line_node(policy, actor, line, count=False),
            ]
        except ProblemError:
            pass  # the line is not one this person may see: the goals alone
    return Tree(
        path=path,
        node=_kpi_node(session, kpi, policy, actor),
        children=[
            _kpi_node(session, k, policy, actor)
            for k in _children_kpis(policy, actor, kpi_id=kpi.id)
        ],
    )


# ---- alignment: how much a person's goals link to the viewer's (A-85) ------------------


@dataclass
class Goal:
    """One of the viewer's goals: an own KPI, a team KPI they gave, or a line
    of a scorecard they enter (the CEO's and a unit CXO's goals, A-116)."""

    type: Literal["kpi", "team_kpi", "scorecard_line"]
    id: uuid.UUID
    name: str
    status: str | None
    weight: Decimal | None
    progress: Decimal | None
    line_id: uuid.UUID | None  # the scorecard line it serves


@dataclass
class TheirKpi:
    kpi: Kpi
    version: KpiVersion
    weight: Decimal | None  # counted toward their 100%, as in the team list
    progress: Decimal | None
    latest_actual: Decimal | None
    latest_period: date | None
    path: list[str]  # scorecard and line names above it, as far as the viewer may see
    feeds: list[Goal]  # the viewer's goals it sits under


@dataclass
class Alignment:
    person_ref: str
    plan_year: int
    yours: list[Goal]
    theirs: list[TheirKpi]
    linked_weight: Decimal
    allocated: Decimal


def _line_of(session: Session, version: KpiVersion) -> uuid.UUID | None:
    """The scorecard line a KPI serves, through any managers' goals (A-105)."""
    seen: set[uuid.UUID] = set()
    while version.parent_kpi_id is not None and version.parent_kpi_id not in seen:
        seen.add(version.parent_kpi_id)
        above = session.get(Kpi, version.parent_kpi_id)
        if above is None:
            return None
        version = current_version(above)
    if version.parent_team_kpi_id is not None:
        team = session.get(TeamKpi, version.parent_team_kpi_id)
        return team.parent_line_id if team else None
    return version.parent_line_id


def alignment(policy: AccessMapPolicy, actor: Actor, person_ref: str, plan_year: int) -> Alignment:
    """A person's open KPIs and which of the viewer's goals each sits under:
    a team KPI the viewer gave, a scorecard line the viewer's own KPIs serve,
    or a line of a scorecard the viewer enters, which is their goals (A-116).
    The share is of their 100%, counting the weights that count (submitted
    and in force). Only someone who may read their goals asks."""
    session = policy.session
    kpi_service.check_readable(policy, actor, person_ref)

    yours: list[Goal] = []
    for kpi in _kpis_of(session, {actor.person_ref}, plan_year).get(actor.person_ref, []):
        version = current_version(kpi)
        yours.append(
            Goal(
                "kpi",
                kpi.id,
                version.name,
                kpi.status,
                version.weight,
                kpi_progress.of(session, kpi, version),
                _line_of(session, version),
            )
        )
    given = session.scalars(
        select(TeamKpi)
        .where(
            TeamKpi.owner_person_ref == actor.person_ref,
            TeamKpi.plan_year == plan_year,
            TeamKpi.closed_at.is_(None),
        )
        .order_by(TeamKpi.created_at)
    )
    yours += [Goal("team_kpi", t.id, t.name, None, None, None, t.parent_line_id) for t in given]
    entered = [
        card.id
        for card in session.scalars(
            select(Scorecard).where(
                Scorecard.plan_year == plan_year,
                Scorecard.status == "published",
                Scorecard.type != "VEON_HQ",
            )
        )
        if scorecards.may_edit_card(policy, actor, card)
    ]
    line_goals: dict[uuid.UUID, Goal] = {}
    if entered:
        for line in session.scalars(
            select(ScorecardLine)
            .where(ScorecardLine.scorecard_id.in_(entered))
            .order_by(ScorecardLine.scorecard_id, ScorecardLine.position)
        ):
            line_goals[line.id] = Goal(
                "scorecard_line", line.id, line.kpi_name, None, line.weight, None, line.id
            )
    yours += list(line_goals.values())

    by_line: dict[uuid.UUID, list[Goal]] = defaultdict(list)
    for goal in yours:
        if goal.type == "kpi" and goal.line_id is not None:
            by_line[goal.line_id].append(goal)
    team_goals = {goal.id: goal for goal in yours if goal.type == "team_kpi"}
    own_goals = {goal.id: goal for goal in yours if goal.type == "kpi"}

    theirs: list[TheirKpi] = []
    linked = allocated = ZERO
    for kpi in _kpis_of(session, {person_ref}, plan_year).get(person_ref, []):
        version = current_version(kpi)
        counted = counted_version(kpi)
        weight = counted.weight if counted is not None and counted.weight else None
        feeds: list[Goal] = []
        if version.parent_team_kpi_id in team_goals:
            feeds.append(team_goals[version.parent_team_kpi_id])
        if version.parent_kpi_id in own_goals:  # linked to the viewer's goal (A-105)
            feeds.append(own_goals[version.parent_kpi_id])
        line_id = _line_of(session, version)
        if line_id is not None:
            feeds += [
                goal for goal in by_line.get(line_id, []) if goal.id != kpi.id and goal not in feeds
            ]
            # Under a line of a scorecard the viewer enters, straight or
            # through the unit line that supports it (A-116).
            line = session.get(ScorecardLine, line_id)
            for above in (line_id, line.supports_line_id if line else None):
                if above in line_goals and line_goals[above] not in feeds:
                    feeds.append(line_goals[above])
        path: list[str] = []
        if line_id is not None:
            try:
                card, line = _card_of_line(policy, actor, line_id)
                path = [card.name, line.kpi_name]
            except ProblemError:
                path = []
        row = kpi_progress.latest_row(session, kpi)
        if weight is not None:
            allocated += weight
            if feeds:
                linked += weight
        theirs.append(
            TheirKpi(
                kpi,
                version,
                weight,
                kpi_progress.progress_percent(
                    version.kpi_type, version.target, row.actual if row else None
                ),
                row.actual if row else None,
                row.period if row else None,
                path,
                feeds,
            )
        )
    return Alignment(person_ref, plan_year, yours, theirs, linked, allocated)


# ---- entry times (the 3-minute measure) ---------------------------------------------------


def record_timing(
    session: Session, kind: Literal["enter", "agree"], kpi: Kpi, seconds: int | None
) -> None:
    """Store one timing, if the browser sent one. Never blocks the change it rides on."""
    if seconds is None or seconds <= 0:
        return
    session.add(KpiTiming(kind=kind, kpi_id=kpi.id, seconds=seconds))
    session.flush()


@dataclass(frozen=True)
class MonthTimes:
    month: date
    kind: str
    count: int
    median_seconds: int
    within_target: int  # how many took three minutes or less


def entry_times(policy: AccessMapPolicy, actor: Actor, months: int) -> list[MonthTimes]:
    if not policy.check(
        actor, Action.READ, Resource(DataClass.GOALS, None, None, KIND_ENTRY_TIMES)
    ).allowed:
        raise _not_found()
    local_month = func.date_trunc("month", func.timezone("Asia/Karachi", KpiTiming.recorded_at))
    since = datetime.now(PAKISTAN).date().replace(day=1)
    for _ in range(months - 1):
        since = (since - timedelta(days=1)).replace(day=1)
    stmt = (
        select(
            local_month.label("month"),
            KpiTiming.kind,
            func.count(),
            func.percentile_cont(0.5).within_group(KpiTiming.seconds),
            func.count().filter(KpiTiming.seconds <= TARGET_SECONDS),
        )
        .where(local_month >= since)
        .group_by(text("1"), KpiTiming.kind)
        .order_by(text("1 DESC"), KpiTiming.kind)
    )
    return [
        MonthTimes(month.date(), kind, count, round(median), within)
        for month, kind, count, median, within in policy.session.execute(stmt)
    ]
