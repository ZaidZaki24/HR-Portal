"""Team KPIs: one KPI given to many people at once (plain BRD section 5; R-01;
plan 2A; docs/domain_model.md, "team_kpi").

- A line manager creates one for their own line; a unit CXO for a unit they
  lead. Its parent is a published scorecard line the creator may see.
- Giving it creates one KPI per person, each with the team KPI as its parent
  and the weight the giver proposes (DM-04, owner, 8 Oct 2026). The KPI
  starts as submitted, so the person sees it and their own line manager
  agrees it as usual; the weight must be within the run-time weight limits
  (P-01). Each person must be in the giver's line, or in the unit for a
  unit-wide team KPI, and gets it once.
- Each given KPI goes through the workflow engine (GOAL_MACHINE "give"),
  which records who and when and writes the audit entry; the person is told
  through notifications.

Plan 2B owns the individual KPI from then on; `give_one` is the single place
a team KPI turns into a person's KPI.
"""

import uuid
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import or_, select, true
from sqlalchemy.orm import Session

from app.goals.content import KpiContent, as_columns, check_content
from app.goals.models import Kpi, KpiVersion, TeamKpi
from app.platform import audit, notifications, runtime_settings, workflow
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_SCORECARD, KIND_TEAM_KPI, AccessMapPolicy
from app.platform.models import AccessMapEntry
from app.platform.problems import FieldError, ProblemError
from app.platform.units import percent_text, person_name, to_fraction
from app.platform.workflow import GOAL_MACHINE
from app.scorecards.models import Scorecard, ScorecardLine

MAX_PEOPLE_PER_GIVE = 500


def _team_resource(unit_ref: str | None) -> Resource:
    return Resource(DataClass.GOALS, subject_person_ref=None, unit_ref=unit_ref, kind=KIND_TEAM_KPI)


def _give_resource(person_ref: str) -> Resource:
    return Resource(
        DataClass.GOALS, subject_person_ref=person_ref, unit_ref=None, kind=KIND_TEAM_KPI
    )


def managers_above(session: Session, person_ref: str) -> list[str]:
    """The person's manager, their manager, and so on up (from the access map).
    Stops on a loop in bad source data."""
    chain: list[str] = []
    current = session.get(AccessMapEntry, person_ref)
    while current is not None and current.manager_ref and current.manager_ref not in chain:
        chain.append(current.manager_ref)
        current = session.get(AccessMapEntry, current.manager_ref)
    return chain


# ---- reading ------------------------------------------------------------------------


def visible_filter(policy: AccessMapPolicy, actor: Actor):  # noqa: ANN201 (SQL expression)
    """Team KPIs a person may see: those whose creator's goals they may see
    (section 12: own, line, covered unit, all); and those that apply to them,
    from anyone above them for their line, or unit-wide for their unit."""
    goals = policy.visible(actor, DataClass.GOALS)
    if goals.everyone:
        return true()
    me = policy.entry(actor.person_ref)
    above = managers_above(policy.session, actor.person_ref)
    clauses = [TeamKpi.owner_person_ref.in_(policy.people_in(goals))]
    if above:
        clauses.append((TeamKpi.assign_scope == "line") & TeamKpi.owner_person_ref.in_(above))
    if me is not None:
        clauses.append((TeamKpi.assign_scope == "unit") & (TeamKpi.unit_ref == me.unit_ref))
    return or_(*clauses)


def list_visible(policy: AccessMapPolicy, actor: Actor, plan_year: int) -> list[TeamKpi]:
    stmt = (
        select(TeamKpi)
        .where(TeamKpi.plan_year == plan_year, TeamKpi.closed_at.is_(None))
        .where(visible_filter(policy, actor))
        .order_by(TeamKpi.created_at.desc())
    )
    return list(policy.session.scalars(stmt))


def get_visible(policy: AccessMapPolicy, actor: Actor, team_kpi_id: uuid.UUID) -> TeamKpi:
    stmt = select(TeamKpi).where(TeamKpi.id == team_kpi_id).where(visible_filter(policy, actor))
    team = policy.session.scalars(stmt).first()
    if team is None:
        raise ProblemError(404, "not_found")
    return team


def given_kpis(session: Session, team: TeamKpi) -> list[tuple[Kpi, KpiVersion]]:
    """The KPIs made from this team KPI, with their first version (the weight given)."""
    stmt = (
        select(Kpi, KpiVersion)
        .join(KpiVersion, (KpiVersion.kpi_id == Kpi.id) & (KpiVersion.version_no == 1))
        .where(Kpi.from_team_kpi_id == team.id)
        .order_by(Kpi.created_at)
    )
    return [(kpi, version) for kpi, version in session.execute(stmt)]


def scope_people(policy: AccessMapPolicy, team: TeamKpi) -> set[str]:
    """Who this team KPI can be given to: the creator's line, or the unit."""
    if team.assign_scope == "line":
        return policy.line_of(team.owner_person_ref)
    people = set(
        policy.session.scalars(
            select(AccessMapEntry.person_ref).where(AccessMapEntry.unit_ref == team.unit_ref)
        )
    )
    return people - {team.owner_person_ref}


def parent_line(
    policy: AccessMapPolicy, actor: Actor, line_id: uuid.UUID, plan_year: int
) -> ScorecardLine:
    """A published scorecard line of the plan year that the person may see."""
    session = policy.session
    line = session.get(ScorecardLine, line_id)
    card = session.get(Scorecard, line.scorecard_id) if line else None
    readable = (
        card is not None
        and policy.check(
            actor,
            Action.READ,
            Resource(DataClass.SCORECARDS, None, card.owner_unit_ref, KIND_SCORECARD),
        ).allowed
    )
    if (
        line is None
        or card is None
        or card.status != "published"
        or card.type == "VEON_HQ"  # nobody's goals link to it (A-169)
        or not readable
        or card.plan_year != plan_year
    ):
        raise ProblemError(
            422,
            "parent_not_available",
            "Some answers need changing.",
            [
                FieldError(
                    field="parent_line_id",
                    code="parent_not_available",
                    message="Choose a line from a published scorecard for this plan year.",
                )
            ],
        )
    return line


# ---- creating -----------------------------------------------------------------------


def create(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    plan_year: int,
    assign_scope: str,
    unit_ref: str | None,
    parent_line_id: uuid.UUID,
    content: KpiContent,
) -> TeamKpi:
    session = policy.session
    if assign_scope == "line":
        unit_ref = None
    elif unit_ref is None:
        led = sorted(policy.units_led(actor))
        unit_ref = led[0] if len(led) == 1 else None
        if unit_ref is None:
            raise ProblemError(
                422,
                "unit_required",
                "Some answers need changing.",
                [FieldError(field="unit_ref", code="missing", message="Choose the unit.")],
            )
    decision = policy.check(actor, Action.CREATE, _team_resource(unit_ref))
    if not decision.allowed:
        raise ProblemError(
            403,
            "forbidden",
            "Line managers give team KPIs to their line; unit CXOs across their unit.",
        )
    check_content(content)
    parent_line(policy, actor, parent_line_id, plan_year)
    team = TeamKpi(
        plan_year=plan_year,
        owner_person_ref=actor.person_ref,
        assign_scope=assign_scope,
        unit_ref=unit_ref,
        parent_line_id=parent_line_id,
        created_by=actor.person_ref,
        **as_columns(content),
    )
    session.add(team)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="team_kpi",
        subject_id=str(team.id),
        detail={
            "assign_scope": assign_scope,
            "unit_ref": unit_ref,
            "parent_line_id": str(parent_line_id),
            **as_columns(content),
        },
    )
    return team


# ---- giving -------------------------------------------------------------------------


@dataclass(frozen=True)
class Refusal:
    person_ref: str
    code: str
    message: str


REFUSALS = {
    "not_in_scope": "Not in your line or unit for this team KPI.",
    "already_given": "Already has this team KPI.",
}


def weight_errors(session: Session, weight_percent: Decimal) -> list[FieldError]:
    """The weight limits in force (P-01, run-time settings; checked here, not in the browser)."""
    low = runtime_settings.get(session, "kpi_weight_min")
    high = runtime_settings.get(session, "kpi_weight_max")
    weight = to_fraction(weight_percent)
    if weight < low or weight > high:
        return [
            FieldError(
                field="weight_percent",
                code="weight_out_of_range",
                message=f"Weight must be between {percent_text(low)} and {percent_text(high)}.",
            )
        ]
    return []


def give_one(
    policy: AccessMapPolicy, actor: Actor, team: TeamKpi, person_ref: str, weight: Decimal
) -> Kpi:
    """Create one person's KPI from the team KPI, submitted (DM-04)."""
    session = policy.session
    kpi_id = uuid.uuid4()
    status = workflow.apply(
        session,
        policy,
        GOAL_MACHINE,
        subject_id=kpi_id,
        state=None,
        name="give",
        actor=actor,
        resource=_give_resource(person_ref),
    )
    kpi = Kpi(
        id=kpi_id,
        plan_year=team.plan_year,
        owner_person_ref=person_ref,
        status=status,
        from_team_kpi_id=team.id,
        created_by=actor.person_ref,
    )
    session.add(kpi)
    session.flush()
    session.add(
        KpiVersion(
            kpi_id=kpi.id,
            version_no=1,
            parent_team_kpi_id=team.id,
            weight=weight,
            created_by=actor.person_ref,
            kpi_type=team.kpi_type,
            name=team.name,
            unit=team.unit,
            baseline=team.baseline,
            threshold=team.threshold,
            target=team.target,
            stretch=team.stretch,
            due_date=team.due_date,
            evidence_source=team.evidence_source,
        )
    )
    session.flush()
    giver = person_name(actor.person_ref).display_name
    notifications.notify(
        session,
        recipient=person_ref,
        kind="kpi_given",
        title=f"{giver} gave you a KPI: {team.name}",
        body=f"Weight {percent_text(weight)}. Your line manager agrees it with you.",
        link_path=f"/kpis/{kpi.id}",
        subject_type="kpi",
        subject_id=str(kpi.id),
    )
    return kpi


def give(
    policy: AccessMapPolicy,
    actor: Actor,
    team: TeamKpi,
    *,
    person_refs: list[str],
    weight_percent: Decimal,
) -> tuple[list[Kpi], list[Refusal]]:
    """Give the team KPI to each person. Everyone who can have it gets it; the
    rest come back with the reason, so one wrong pick does not block the others."""
    session = policy.session
    if team.owner_person_ref != actor.person_ref:
        raise ProblemError(403, "forbidden", "Only the person who created this team KPI gives it.")
    errors = weight_errors(session, weight_percent)
    if not person_refs:
        errors.append(
            FieldError(field="person_refs", code="missing", message="Choose at least one person.")
        )
    elif len(person_refs) > MAX_PEOPLE_PER_GIVE:
        errors.append(
            FieldError(
                field="person_refs",
                code="too_many",
                message=f"Give to at most {MAX_PEOPLE_PER_GIVE} people at a time.",
            )
        )
    if errors:
        code = errors[0].code if len({e.code for e in errors}) == 1 else "validation_failed"
        raise ProblemError(422, code, "Some answers need changing.", errors)

    weight = to_fraction(weight_percent)
    in_scope = scope_people(policy, team)
    already = {
        kpi.owner_person_ref for kpi, _ in given_kpis(session, team) if kpi.status != "closed"
    }
    created: list[Kpi] = []
    refused: list[Refusal] = []
    for ref in dict.fromkeys(person_refs):  # once each, in the order picked
        if ref not in in_scope:
            refused.append(Refusal(ref, "not_in_scope", REFUSALS["not_in_scope"]))
        elif ref in already:
            refused.append(Refusal(ref, "already_given", REFUSALS["already_given"]))
        else:
            created.append(give_one(policy, actor, team, ref, weight))
            already.add(ref)
    return created, refused
