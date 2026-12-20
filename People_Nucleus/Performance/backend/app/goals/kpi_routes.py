"""Individual KPI resources (docs/api_contract.md, "KPIs", plan 2B).

Weights are percentages here ("20" is 20%). Every write needs an
Idempotency-Key (T-14). `allowed_actions` says what the caller may do next,
so the browser never decides access.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints

from app.goals import kpis, views
from app.goals import progress as progress_of
from app.goals.content import CONTENT_FIELDS, KpiContent, Measure
from app.goals.models import Kpi, KpiProgress, KpiVersion, TeamKpi
from app.goals.parents import MANAGER_GOALS
from app.goals.routes import PersonRef, PlanYear, Weight
from app.platform.access import Action, Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.models import WorkflowTransition
from app.platform.problems import FieldError, ProblemError
from app.platform.units import (
    PersonName,
    default_plan_year,
    person_name,
    plain,
    to_fraction,
    to_percent,
)
from app.scorecards.models import Scorecard, ScorecardLine

router = APIRouter(prefix="/perf", tags=["goals"])

GoalState = Literal["drafted", "submitted", "agreed", "active", "closed"]
Confidence = Literal["on_track", "at_risk", "off_track"]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]


# ---- shapes ---------------------------------------------------------------------------


class ParentRef(BaseModel):
    # kpi: a goal of the owner's direct manager (A-105).
    type: Literal["scorecard_line", "team_kpi", "kpi"]
    id: uuid.UUID


class ParentOut(ParentRef):
    name: str
    path: list[str]


class KpiBody(KpiContent):
    """What a person sends for a KPI. A draft may leave the weight and the
    parent empty; submitting needs both."""

    weight_percent: Weight | None = None
    parent: ParentRef | None = None


class VersionOut(BaseModel):
    version_no: int
    state: Literal["in_force", "superseded", "pending", "not_agreed"]
    content: KpiContent
    weight_percent: Decimal | None
    parent: ParentOut | None
    created_by: PersonName
    created_at: datetime
    agreed_by: PersonName | None
    agreed_at: datetime | None
    # The Goal Agent's draft was this version's starting point.
    from_agent: bool


class ProgressOut(BaseModel):
    period: date
    actual: Decimal | None
    confidence: Confidence
    evidence_url: str | None
    entered_by: PersonName
    entered_at: datetime
    can_correct: bool  # DM-06: until a later month's row exists


class MoveOut(BaseModel):
    from_state: str | None
    to_state: str
    actor: PersonName | None  # empty when the system made the move
    acted_at: datetime
    reason: str | None


class KpiOut(BaseModel):
    id: uuid.UUID
    plan_year: int
    owner: PersonName
    status: GoalState
    # What to show: the pending version if there is one, else the one in force.
    current: VersionOut
    in_force: VersionOut | None
    pending: VersionOut | None
    from_team_kpi_id: uuid.UUID | None
    latest_progress: ProgressOut | None
    # Latest actual against the target of the version in force (A-84); not a score.
    progress_percent: Decimal | None
    last_move: MoveOut | None
    closed_reason: str | None
    allowed_actions: list[str]


class CheckInEvidence(BaseModel):
    """A confirmed check-in summary that names this KPI (section 6; F29)."""

    check_in_id: uuid.UUID
    held_at: datetime | None
    confirmed_at: datetime | None
    manager: PersonName
    went_well: str
    to_improve: str


class KpiDetail(KpiOut):
    versions: list[VersionOut]
    history: list[MoveOut]
    progress: list[ProgressOut]
    # Read under break-glass (plan 3C): every view is logged.
    via_break_glass: bool = False
    # Confirmed summaries linked to this KPI that the caller may read (plan R2-2B).
    check_ins: list[CheckInEvidence] = []


class WeightSummary(BaseModel):
    allocated_percent: Decimal  # submitted and agreed KPIs
    unallocated_percent: Decimal
    drafted_percent: Decimal  # drafts not yet submitted
    min_each_percent: Decimal
    max_each_percent: Decimal


class KpiList(BaseModel):
    plan_year: int
    owner: PersonName
    is_self: bool
    kpis: list[KpiOut]
    weights: WeightSummary
    allowed_actions: list[str]  # "create" for one's own list
    # Read under break-glass (plan 3C): every view is logged.
    via_break_glass: bool = False


class ToAgreeList(BaseModel):
    kpis: list[KpiOut]


# Up to a day; a page left open longer than that is not a measure of the form.
Elapsed = Annotated[int, Field(ge=1, le=86_400)] | None


class KpiCreate(BaseModel):
    plan_year: PlanYear
    content: KpiBody
    # Draft and submit in one step; nothing is created if it cannot be submitted.
    submit: bool = False
    # The Goal Agent's draft this KPI started from, if any (plan 2C).
    agent_suggestion_id: uuid.UUID | None = None
    # Seconds since the page opened, timed in the browser, for the 3-minute
    # measure (plan 3A). Stored with nobody's name; never needed.
    elapsed_seconds: Elapsed = None


class KpiEdit(BaseModel):
    content: KpiBody
    submit: bool = False
    # Seconds since the page opened, timed in the browser, for the 3-minute
    # measure (plan 3A). Stored with nobody's name; never needed.
    elapsed_seconds: Elapsed = None


class AgreeRequest(BaseModel):
    content: KpiBody | None = None  # the manager's edit before agreeing
    # Seconds since the page opened, timed in the browser, for the 3-minute
    # measure (plan 3A). Stored with nobody's name; never needed.
    elapsed_seconds: Elapsed = None


class ReasonRequest(BaseModel):
    reason: Reason | None = None


class ChangeRequest(BaseModel):
    content: KpiBody
    reason: Reason | None = None


class ProgressIn(BaseModel):
    actual: Measure | None = None
    confidence: Confidence
    evidence_url: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] | None
    ) = None


# ---- building answers -----------------------------------------------------------------


def _draft(body: KpiBody) -> kpis.Draft:
    return kpis.Draft(
        content=KpiContent(**{name: getattr(body, name) for name in CONTENT_FIELDS}),
        weight=to_fraction(body.weight_percent) if body.weight_percent is not None else None,
        parent_type=body.parent.type if body.parent else None,
        parent_id=body.parent.id if body.parent else None,
    )


def _parent(policy: AccessMapPolicy, version: KpiVersion) -> ParentOut | None:
    session = policy.session
    if version.parent_kpi_id is not None:
        above = session.get(Kpi, version.parent_kpi_id)
        agreed = kpis.in_force(above) if above else None
        if agreed is None:
            return None
        return ParentOut(
            type="kpi", id=above.id, name=agreed.name, path=[MANAGER_GOALS, agreed.name]
        )
    if version.parent_team_kpi_id is not None:
        team = session.get(TeamKpi, version.parent_team_kpi_id)
        line = session.get(ScorecardLine, team.parent_line_id) if team else None
        card = session.get(Scorecard, line.scorecard_id) if line else None
        if team is None or line is None or card is None:
            return None
        return ParentOut(
            type="team_kpi", id=team.id, name=team.name, path=[card.name, line.kpi_name, team.name]
        )
    if version.parent_line_id is not None:
        line = session.get(ScorecardLine, version.parent_line_id)
        card = session.get(Scorecard, line.scorecard_id) if line else None
        if line is None or card is None:
            return None
        return ParentOut(
            type="scorecard_line", id=line.id, name=line.kpi_name, path=[card.name, line.kpi_name]
        )
    return None


def _version(policy: AccessMapPolicy, kpi: Kpi, version: KpiVersion) -> VersionOut:
    return VersionOut(
        version_no=version.version_no,
        state=kpis.version_state(kpi, version),  # type: ignore[arg-type]
        content=KpiContent(
            kpi_type=version.kpi_type,  # type: ignore[arg-type]
            name=version.name,
            unit=version.unit,
            baseline=plain(version.baseline),
            threshold=plain(version.threshold),
            target=plain(version.target),
            stretch=plain(version.stretch),
            due_date=version.due_date,
            evidence_source=version.evidence_source,
        ),
        weight_percent=to_percent(version.weight),
        parent=_parent(policy, version),
        created_by=person_name(version.created_by),
        created_at=version.created_at,
        agreed_by=person_name(version.agreed_by) if version.agreed_by else None,
        agreed_at=version.agreed_at,
        from_agent=version.agent_suggestion_id is not None,
    )


def _progress(rows: list[KpiProgress]) -> list[ProgressOut]:
    last = rows[-1].period if rows else None
    return [
        ProgressOut(
            period=row.period,
            actual=plain(row.actual),
            confidence=row.confidence,  # type: ignore[arg-type]
            evidence_url=row.evidence_url,
            entered_by=person_name(row.entered_by),
            entered_at=row.entered_at,
            can_correct=row.period == last,
        )
        for row in rows
    ]


def _move(row: WorkflowTransition) -> MoveOut:
    return MoveOut(
        from_state=row.from_state,
        to_state=row.to_state,
        actor=person_name(row.actor_person_ref) if row.actor_person_ref else None,
        acted_at=row.acted_at,
        reason=row.reason,
    )


def _summary(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> dict[str, object]:
    session = policy.session
    in_force = kpis.in_force(kpi)
    pending = kpis.pending(kpi)
    progress = _progress(kpis.progress_rows(session, kpi))
    last = kpis.last_move(session, kpi)
    measured = in_force or pending or kpis.latest(kpi)
    return {
        "id": kpi.id,
        "plan_year": kpi.plan_year,
        "owner": person_name(kpi.owner_person_ref),
        "status": kpi.status,
        "current": _version(policy, kpi, pending or in_force or kpis.latest(kpi)),
        "in_force": _version(policy, kpi, in_force) if in_force else None,
        "pending": _version(policy, kpi, pending) if pending else None,
        "from_team_kpi_id": kpi.from_team_kpi_id,
        "latest_progress": progress[-1] if progress else None,
        "progress_percent": progress_of.progress_percent(
            measured.kpi_type, measured.target, progress[-1].actual if progress else None
        ),
        "last_move": _move(last) if last else None,
        "closed_reason": kpi.closed_reason,
        "allowed_actions": kpis.allowed_actions(policy, actor, kpi),
    }


def _kpi(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> KpiOut:
    return KpiOut(**_summary(policy, actor, kpi))  # type: ignore[arg-type]


def _detail(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> KpiDetail:
    session = policy.session
    session.refresh(kpi)
    return KpiDetail(
        **_summary(policy, actor, kpi),  # type: ignore[arg-type]
        versions=[_version(policy, kpi, v) for v in kpi.versions],
        history=[_move(row) for row in kpis.history(session, kpi)],
        progress=_progress(kpis.progress_rows(session, kpi)),
        via_break_glass=_via_break_glass(policy, actor, kpi.owner_person_ref),
        check_ins=_evidence(policy, actor, kpi),
    )


def _evidence(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> list[CheckInEvidence]:
    from app.checkins import check_ins  # the check-ins module builds on this one

    return [
        CheckInEvidence(
            check_in_id=e.check_in.id,
            held_at=e.check_in.held_at,
            confirmed_at=e.check_in.confirmed_at,
            manager=person_name(e.check_in.manager_person_ref),
            went_well=e.summary.went_well,
            to_improve=e.summary.to_improve,
        )
        for e in check_ins.evidence_for_kpi(policy, actor, kpi.id)
    ]


def _via_break_glass(policy: AccessMapPolicy, actor: Actor, owner_ref: str) -> bool:
    return policy.check(actor, Action.READ, kpis.resource(owner_ref)).via_break_glass


def _weights(policy: AccessMapPolicy, owner_ref: str, plan_year: int) -> WeightSummary:
    found = kpis.weights(policy.session, owner_ref, plan_year)
    return WeightSummary(
        allocated_percent=to_percent(found.allocated),  # type: ignore[arg-type]
        unallocated_percent=to_percent(found.unallocated),  # type: ignore[arg-type]
        drafted_percent=to_percent(found.drafted),  # type: ignore[arg-type]
        min_each_percent=to_percent(found.min_each),  # type: ignore[arg-type]
        max_each_percent=to_percent(found.max_each),  # type: ignore[arg-type]
    )


# ---- reading --------------------------------------------------------------------------


@router.get("/kpis", operation_id="listKpis")
def list_kpis(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    owner: Annotated[PersonRef | None, Query()] = None,
    plan_year: Annotated[PlanYear | None, Query()] = None,
    status: Annotated[GoalState | None, Query()] = None,
) -> KpiList:
    """One person's KPIs for a plan year: the caller's own, or those of anyone
    whose goals they may see (section 12). Without plan_year: the year goal
    setting is for. Closed KPIs only with status=closed."""
    year = plan_year or default_plan_year(policy.session)
    owner_ref = owner or actor.person_ref
    found = kpis.list_for(policy, actor, owner_ref, year, status)
    is_self = owner_ref == actor.person_ref
    return KpiList(
        plan_year=year,
        owner=person_name(owner_ref),
        is_self=is_self,
        kpis=[_kpi(policy, actor, kpi) for kpi in found],
        weights=_weights(policy, owner_ref, year),
        allowed_actions=["create"] if is_self else [],
        via_break_glass=_via_break_glass(policy, actor, owner_ref),
    )


@router.get("/kpis/to-agree", operation_id="listKpisToAgree")
def list_kpis_to_agree(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> ToAgreeList:
    """Submitted KPIs and proposed changes of the caller's direct reports,
    waiting for the caller to agree (section 5), oldest first."""
    return ToAgreeList(kpis=[_kpi(policy, actor, kpi) for kpi in kpis.to_agree(policy, actor)])


@router.get("/weights", operation_id="getWeights")
def get_weights(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    owner: Annotated[PersonRef | None, Query()] = None,
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> WeightSummary:
    """How much of a person's 100% is taken, and the limits in force (P-01)."""
    owner_ref = owner or actor.person_ref
    kpis.check_readable(policy, actor, owner_ref)
    return _weights(policy, owner_ref, plan_year or default_plan_year(policy.session))


@router.get("/kpis/{kpi_id}", operation_id="getKpi")
def get_kpi(
    kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> KpiDetail:
    """The KPI with its versions, state history and monthly progress."""
    return _detail(policy, actor, kpis.get_visible(policy, actor, kpi_id))


@router.get("/kpis/{kpi_id}/versions", operation_id="listKpiVersions")
def list_versions(
    kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[VersionOut]:
    kpi = kpis.get_visible(policy, actor, kpi_id)
    return [_version(policy, kpi, v) for v in kpi.versions]


@router.get("/kpis/{kpi_id}/history", operation_id="listKpiHistory")
def list_history(
    kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[MoveOut]:
    kpi = kpis.get_visible(policy, actor, kpi_id)
    return [_move(row) for row in kpis.history(policy.session, kpi)]


@router.get("/kpis/{kpi_id}/progress", operation_id="listKpiProgress")
def list_progress(
    kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[ProgressOut]:
    kpi = kpis.get_visible(policy, actor, kpi_id)
    return _progress(kpis.progress_rows(policy.session, kpi))


# ---- the owner ------------------------------------------------------------------------


@router.post("/kpis", operation_id="createKpi", status_code=201)
def create_kpi(
    body: KpiCreate,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """A KPI for oneself, as a draft. With `submit`, it goes to the line
    manager in the same step (422 with the fields to fix, and nothing created,
    if it cannot be submitted)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    kpi = kpis.create(
        policy,
        actor,
        plan_year=body.plan_year,
        draft=_draft(body.content),
        submit=body.submit,
        agent_suggestion_id=body.agent_suggestion_id,
    )
    if body.submit:
        views.record_timing(policy.session, "enter", kpi, body.elapsed_seconds)
    return idem.done(201, _detail(policy, actor, kpi))  # type: ignore[return-value]


@router.patch("/kpis/{kpi_id}", operation_id="editKpi")
def edit_kpi(
    kpi_id: uuid.UUID,
    body: KpiEdit,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """Replace a draft's content (the owner, while drafted; also after the
    manager sent it back). With `submit`, save and submit in one step."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    kpi = kpis.get_visible(policy, actor, kpi_id)
    kpis.edit(policy, actor, kpi, _draft(body.content), submit=body.submit)
    if body.submit:
        views.record_timing(policy.session, "enter", kpi, body.elapsed_seconds)
    return idem.done(200, _detail(policy, actor, kpi))  # type: ignore[return-value]


@router.post("/kpis/{kpi_id}/submit", operation_id="submitKpi")
def submit_kpi(
    kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """Send a draft to the line manager. Needs one parent (`parent_required`),
    a weight within the limits (`weight_out_of_range`) that does not take the
    person above 100% (`weight_total_exceeded`, DM-07), and the content rules."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    kpi = kpis.get_visible(policy, actor, kpi_id)
    kpis.submit(policy, actor, kpi)
    return idem.done(200, _detail(policy, actor, kpi))  # type: ignore[return-value]


@router.post("/kpis/{kpi_id}/discard", operation_id="discardKpi")
def discard_kpi(
    kpi_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """Discard a draft that was never submitted (409 `not_discardable`
    otherwise). It is closed and kept, not deleted."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    kpi = kpis.get_visible(policy, actor, kpi_id)
    kpis.discard(policy, actor, kpi)
    return idem.done(200, _detail(policy, actor, kpi))  # type: ignore[return-value]


# ---- the line manager -----------------------------------------------------------------


@router.post("/kpis/{kpi_id}/agree", operation_id="agreeKpi")
def agree_kpi(
    kpi_id: uuid.UUID,
    body: AgreeRequest,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """Agree a submitted KPI, or a proposed mid-year change: it is active at
    once (DM-08). With `content`, the manager's edit is kept as a new version
    and agreed."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    kpi = kpis.get_visible(policy, actor, kpi_id)
    kpis.agree(policy, actor, kpi, _draft(body.content) if body.content else None)
    views.record_timing(policy.session, "agree", kpi, body.elapsed_seconds)
    return idem.done(200, _detail(policy, actor, kpi))  # type: ignore[return-value]


@router.post("/kpis/{kpi_id}/request-change", operation_id="requestKpiChange")
def request_kpi_change(
    kpi_id: uuid.UUID,
    body: ReasonRequest,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """Ask for a change with a note: the KPI goes back to its owner as a
    draft. For a proposed mid-year change, the change is declined and the
    version in force stays."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    kpi = kpis.get_visible(policy, actor, kpi_id)
    kpis.request_change(policy, actor, kpi, body.reason)
    return idem.done(200, _detail(policy, actor, kpi))  # type: ignore[return-value]


# ---- mid-year change and progress -----------------------------------------------------


@router.post("/kpis/{kpi_id}/changes", operation_id="proposeKpiChange")
def propose_kpi_change(
    kpi_id: uuid.UUID,
    body: ChangeRequest,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """Propose a mid-year change to an active KPI, with a reason (the owner or
    their line manager). The agreed version stays in force until the manager
    agrees the new one; both are kept."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    kpi = kpis.get_visible(policy, actor, kpi_id)
    kpis.propose_change(policy, actor, kpi, _draft(body.content), body.reason)
    return idem.done(200, _detail(policy, actor, kpi))  # type: ignore[return-value]


@router.put("/kpis/{kpi_id}/progress/{period}", operation_id="recordKpiProgress")
def record_kpi_progress(
    kpi_id: uuid.UUID,
    period: date,
    body: ProgressIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> KpiDetail:
    """The month's progress (`period` is the first day of the month): actual,
    confidence and an optional evidence link. Sending a month again corrects
    it, until a later month is recorded (409 `progress_closed`, DM-06)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    if body.evidence_url and not body.evidence_url.lower().startswith(("http://", "https://")):
        raise ProblemError(
            422,
            "evidence_url_not_a_link",
            "Some answers need changing.",
            [
                FieldError(
                    field="evidence_url",
                    code="evidence_url_not_a_link",
                    message="Give a link starting with https://.",
                )
            ],
        )
    kpi = kpis.get_visible(policy, actor, kpi_id)
    kpis.record_progress(
        policy,
        actor,
        kpi,
        period,
        actual=body.actual,
        confidence=body.confidence,
        evidence_url=body.evidence_url,
    )
    return idem.done(200, _detail(policy, actor, kpi))  # type: ignore[return-value]
