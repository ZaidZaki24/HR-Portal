"""Individual KPIs: the lifecycle from draft to active, mid-year changes and
monthly progress (plain BRD section 5; plan 2B; docs/domain_model.md, "Goals
and KPIs" and "Goal state machine").

- The employee drafts a KPI for themselves and submits it. Submitting needs
  exactly one parent the employee may see (DM-05), the content rules of
  `goals/content.py`, and a weight within the limits in force (P-01).
- Weights (DM-07, owner, 8 Oct 2026): each KPI is submitted on its own; the
  total is shown as "unallocated" and never blocks a single submit, except
  that a submit taking the person above 100% is refused.
- The line manager agrees it, edits it and agrees (the edit is a new
  version), or asks for a change with a note. Agreeing makes it active at
  once (DM-08).
- Mid-year change: the employee or the manager proposes new content with a
  reason; the agreed version stays in force until the manager agrees the new
  one, and both are kept.
- A draft that was never submitted may be discarded by its owner (owner, 8 Oct
  2026): it is closed with the reason "discarded", not deleted.
- Monthly progress: the owner, once a version is in force. A month's row may
  be corrected until a later month's row exists (DM-06, owner, 8 Oct 2026);
  each correction is audited with the old and new values.
- The goal-setting window blocks nothing here (owner, 8 Oct 2026).

A version is edited in place only while the KPI is drafted. Every state change
goes through the workflow engine (GOAL_MACHINE), which checks who may make it
and records who, when and why.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Literal

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.goals import parents
from app.goals.content import CONTENT_FIELDS, KpiContent, as_columns, content_errors
from app.goals.models import Kpi, KpiProgress, KpiVersion
from app.platform import audit, notifications, runtime_settings, workflow
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_FEEDBACK_REQUEST, KIND_KPI, AccessMapPolicy
from app.platform.models import AccessMapEntry, WorkflowTransition
from app.platform.problems import FieldError, ProblemError
from app.platform.units import percent_text, person_name
from app.platform.workflow import GOAL_MACHINE

ZERO = Decimal(0)
ONE = Decimal(1)
DISCARDED = "discarded"

ParentType = Literal["scorecard_line", "team_kpi", "kpi"]  # kpi: A-105


@dataclass(frozen=True)
class Draft:
    """What a person sends for a KPI: its content, weight (a fraction) and parent."""

    content: KpiContent
    weight: Decimal | None
    parent_type: ParentType | None
    parent_id: uuid.UUID | None

    def columns(self) -> dict[str, object]:
        return {
            **as_columns(self.content),
            "weight": self.weight,
            "parent_line_id": self.parent_id if self.parent_type == "scorecard_line" else None,
            "parent_team_kpi_id": self.parent_id if self.parent_type == "team_kpi" else None,
            "parent_kpi_id": self.parent_id if self.parent_type == "kpi" else None,
        }


VERSION_FIELDS = (
    *CONTENT_FIELDS,
    "weight",
    "parent_line_id",
    "parent_team_kpi_id",
    "parent_kpi_id",
)


def invalid(errors: list[FieldError]) -> ProblemError:
    code = errors[0].code if len({e.code for e in errors}) == 1 else "validation_failed"
    return ProblemError(422, code, "Some answers need changing.", errors)


def resource(owner_ref: str) -> Resource:
    return Resource(DataClass.GOALS, subject_person_ref=owner_ref, unit_ref=None, kind=KIND_KPI)


def actor_of(policy: AccessMapPolicy, person_ref: str) -> Actor:
    return Actor(person_ref=person_ref, roles=policy.roles_of(person_ref))


# ---- versions -------------------------------------------------------------------------


def latest(kpi: Kpi) -> KpiVersion:
    return kpi.versions[-1]


def in_force(kpi: Kpi) -> KpiVersion | None:
    """The version in force: the latest agreed one."""
    return next((v for v in reversed(kpi.versions) if v.agreed_at is not None), None)


def pending(kpi: Kpi) -> KpiVersion | None:
    """The draft, the submitted version or the proposed change, if there is one."""
    version = latest(kpi)
    if kpi.status in ("drafted", "submitted") and version.agreed_at is None:
        return version
    return None


def version_state(kpi: Kpi, version: KpiVersion) -> str:
    if version.agreed_at is not None:
        return "in_force" if version is in_force(kpi) else "superseded"
    return "pending" if version is pending(kpi) else "not_agreed"


def _values(version: KpiVersion) -> dict[str, object]:
    return {name: getattr(version, name) for name in VERSION_FIELDS}


def _same(left: dict[str, object], right: dict[str, object]) -> bool:
    return all(left[name] == right[name] for name in VERSION_FIELDS)


def _add_version(session: Session, kpi: Kpi, draft: Draft, actor: Actor) -> KpiVersion:
    version = KpiVersion(
        kpi_id=kpi.id,
        version_no=(latest(kpi).version_no + 1) if kpi.versions else 1,
        created_by=actor.person_ref,
        **draft.columns(),
    )
    session.add(version)
    session.flush()
    session.refresh(kpi, ["versions"])
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="kpi_version",
        subject_id=str(version.id),
        detail={"kpi_id": str(kpi.id), "version_no": version.version_no, **draft.columns()},
    )
    return version


# ---- reading --------------------------------------------------------------------------


def get_visible(policy: AccessMapPolicy, actor: Actor, kpi_id: uuid.UUID) -> Kpi:
    """The KPI, or 404 if it does not exist or the person may not see it (section 12)."""
    kpi = policy.session.get(Kpi, kpi_id)
    if kpi is None or not policy.check(actor, Action.READ, resource(kpi.owner_person_ref)).allowed:
        raise ProblemError(404, "not_found")
    return kpi


def check_readable(policy: AccessMapPolicy, actor: Actor, owner_ref: str) -> None:
    if not policy.check(actor, Action.READ, resource(owner_ref)).allowed:
        raise ProblemError(404, "not_found")


def list_for(
    policy: AccessMapPolicy,
    actor: Actor,
    owner_ref: str,
    plan_year: int,
    status: str | None = None,
) -> list[Kpi]:
    """One person's KPIs for a plan year, oldest first. Discarded drafts are
    left out unless closed ones are asked for."""
    check_readable(policy, actor, owner_ref)
    stmt = select(Kpi).where(Kpi.owner_person_ref == owner_ref, Kpi.plan_year == plan_year)
    stmt = stmt.where(Kpi.status == status) if status else stmt.where(Kpi.status != "closed")
    return list(policy.session.scalars(stmt.order_by(Kpi.created_at, Kpi.id)))


def to_agree(policy: AccessMapPolicy, actor: Actor) -> list[Kpi]:
    """Submitted KPIs waiting for this person: those of their direct reports
    (section 5: the line manager agrees), oldest first."""
    stmt = (
        select(Kpi)
        .join(AccessMapEntry, AccessMapEntry.person_ref == Kpi.owner_person_ref)
        .where(AccessMapEntry.manager_ref == actor.person_ref, Kpi.status == "submitted")
        .order_by(Kpi.created_at, Kpi.id)
    )
    return list(policy.session.scalars(stmt))


def history(session: Session, kpi: Kpi) -> list[WorkflowTransition]:
    stmt = (
        select(WorkflowTransition)
        .where(
            WorkflowTransition.subject_type == GOAL_MACHINE.subject_type,
            WorkflowTransition.subject_id == kpi.id,
        )
        .order_by(WorkflowTransition.id)
    )
    return list(session.scalars(stmt))


def last_move(session: Session, kpi: Kpi) -> WorkflowTransition | None:
    stmt = (
        select(WorkflowTransition)
        .where(
            WorkflowTransition.subject_type == GOAL_MACHINE.subject_type,
            WorkflowTransition.subject_id == kpi.id,
        )
        .order_by(WorkflowTransition.id.desc())
        .limit(1)
    )
    return session.scalars(stmt).first()


def was_submitted(session: Session, kpi: Kpi) -> bool:
    return bool(
        session.scalar(
            select(
                exists().where(
                    WorkflowTransition.subject_type == GOAL_MACHINE.subject_type,
                    WorkflowTransition.subject_id == kpi.id,
                    WorkflowTransition.to_state == "submitted",
                )
            )
        )
    )


def progress_rows(session: Session, kpi: Kpi) -> list[KpiProgress]:
    stmt = select(KpiProgress).where(KpiProgress.kpi_id == kpi.id).order_by(KpiProgress.period)
    return list(session.scalars(stmt))


def allowed_actions(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> list[str]:
    """What this person may do next, so the browser never decides access: the
    Goal machine's moves from here that the access policy lets them make, plus
    editing a draft and recording progress."""
    res = resource(kpi.owner_person_ref)
    agreed = in_force(kpi) is not None
    own = kpi.owner_person_ref == actor.person_ref
    actions: list[str] = []
    if own and kpi.status == "drafted":
        actions.append("edit")
    for name in GOAL_MACHINE.moves_from(kpi.status, agreed):
        move = GOAL_MACHINE.transition(name)
        if not move.access or not any(policy.check(actor, a, res).allowed for a in move.access):
            continue
        if name == "discard" and not _discardable(policy.session, kpi):
            continue
        actions.append(name)
    if own and agreed and kpi.status != "closed":
        actions.append("record_progress")
    # Asking named people for feedback on it (plan R2-2A; A-34): the owner or
    # their line manager, as the access policy says.
    ask = Resource(
        DataClass.FEEDBACK,
        subject_person_ref=kpi.owner_person_ref,
        unit_ref=None,
        kind=KIND_FEEDBACK_REQUEST,
        author_person_ref=actor.person_ref,
    )
    if kpi.status != "closed" and policy.check(actor, Action.CREATE, ask).allowed:
        actions.append("ask_feedback")
    return actions


# ---- weights (P-01, DM-07) ------------------------------------------------------------


@dataclass(frozen=True)
class Weights:
    allocated: Decimal  # submitted and agreed KPIs
    drafted: Decimal  # drafts not yet submitted
    min_each: Decimal
    max_each: Decimal

    @property
    def unallocated(self) -> Decimal:
        return max(ONE - self.allocated, ZERO)


def counted_weight(kpi: Kpi) -> Decimal:
    """What a KPI takes of the person's 100%: the submitted weight while it
    waits for the manager (also for a proposed change), otherwise the weight
    in force."""
    if kpi.status == "submitted":
        return latest(kpi).weight or ZERO
    version = in_force(kpi)
    if kpi.status in ("agreed", "active") and version is not None:
        return version.weight or ZERO
    return ZERO


def weights(
    session: Session, owner_ref: str, plan_year: int, without: uuid.UUID | None = None
) -> Weights:
    stmt = select(Kpi).where(
        Kpi.owner_person_ref == owner_ref, Kpi.plan_year == plan_year, Kpi.status != "closed"
    )
    allocated = drafted = ZERO
    for kpi in session.scalars(stmt):
        if kpi.id == without:
            continue
        if kpi.status == "drafted":
            drafted += latest(kpi).weight or ZERO
        else:
            allocated += counted_weight(kpi)
    return Weights(
        allocated=allocated,
        drafted=drafted,
        min_each=runtime_settings.get(session, "kpi_weight_min"),
        max_each=runtime_settings.get(session, "kpi_weight_max"),
    )


# ---- rules ----------------------------------------------------------------------------


def _parent_errors(
    policy: AccessMapPolicy, owner_ref: str, plan_year: int, draft: Draft, required: bool
) -> list[FieldError]:
    """The parent is a published scorecard line or a team KPI of the plan year
    that the KPI's owner may see (DM-03, DM-05)."""
    if draft.parent_id is None or draft.parent_type is None:
        if not required:
            return []
        return [
            FieldError(
                field="content.parent",
                code="parent_required",
                message="Choose what this KPI links to.",
            )
        ]
    owner = actor_of(policy, owner_ref)
    offered = {(p.type, p.id) for p in parents.options(policy, owner, plan_year)}
    if (draft.parent_type, draft.parent_id) in offered:
        return []
    return [
        FieldError(
            field="content.parent",
            code="parent_not_available",
            message="Choose a published scorecard line or a team KPI for this plan year.",
        )
    ]


def _weight_errors(session: Session, kpi: Kpi, draft: Draft) -> list[FieldError]:
    """Checked here, never in the browser: the limits are run-time settings."""

    def error(code: str, message: str) -> list[FieldError]:
        return [FieldError(field="content.weight_percent", code=code, message=message)]

    if draft.weight is None:
        return error("weight_required", "Give this KPI a weight.")
    others = weights(session, kpi.owner_person_ref, kpi.plan_year, without=kpi.id)
    if draft.weight < others.min_each or draft.weight > others.max_each:
        return error(
            "weight_out_of_range",
            f"Weight must be between {percent_text(others.min_each)} "
            f"and {percent_text(others.max_each)}.",
        )
    if others.allocated + draft.weight > ONE:
        return error(
            "weight_total_exceeded",
            f"Only {percent_text(others.unallocated)} is unallocated; "
            "weights can total at most 100%.",
        )
    return []


def check_draft(policy: AccessMapPolicy, kpi: Kpi, draft: Draft) -> None:
    """A draft may be incomplete, but a parent it names must be one it can have."""
    errors = _parent_errors(policy, kpi.owner_person_ref, kpi.plan_year, draft, required=False)
    if errors:
        raise invalid(errors)


def check_submittable(policy: AccessMapPolicy, kpi: Kpi, draft: Draft) -> None:
    errors = [
        *content_errors(draft.content),
        *_parent_errors(policy, kpi.owner_person_ref, kpi.plan_year, draft, required=True),
        *_weight_errors(policy.session, kpi, draft),
    ]
    if errors:
        raise invalid(errors)


def draft_of(version: KpiVersion) -> Draft:
    if version.parent_line_id is not None:
        parent: tuple[ParentType | None, uuid.UUID | None] = (
            "scorecard_line",
            version.parent_line_id,
        )
    elif version.parent_team_kpi_id is not None:
        parent = ("team_kpi", version.parent_team_kpi_id)
    elif version.parent_kpi_id is not None:
        parent = ("kpi", version.parent_kpi_id)
    else:
        parent = (None, None)
    return Draft(
        content=KpiContent(**{name: getattr(version, name) for name in CONTENT_FIELDS}),
        weight=version.weight,
        parent_type=parent[0],
        parent_id=parent[1],
    )


# ---- telling people -------------------------------------------------------------------


def _manager_of(policy: AccessMapPolicy, person_ref: str) -> str | None:
    entry = policy.entry(person_ref)
    return entry.manager_ref if entry else None


def _tell(
    session: Session,
    kpi: Kpi,
    *,
    recipient: str | None,
    actor: Actor,
    kind: notifications.NotificationKind,
    title: str,
    body: str,
) -> None:
    if recipient is None or recipient == actor.person_ref:
        return
    notifications.notify(
        session,
        recipient=recipient,
        kind=kind,
        title=title,
        body=body,
        link_path=f"/kpis/{kpi.id}",
        subject_type="kpi",
        subject_id=str(kpi.id),
    )


def _weight_text(version: KpiVersion) -> str:
    return f"Weight {percent_text(version.weight)}." if version.weight is not None else ""


# ---- drafting and submitting ----------------------------------------------------------


def _move(
    policy: AccessMapPolicy, actor: Actor, kpi: Kpi, name: str, reason: str | None = None
) -> None:
    kpi.status = workflow.apply(
        policy.session,
        policy,
        GOAL_MACHINE,
        subject_id=kpi.id,
        state=kpi.status,
        name=name,
        actor=actor,
        resource=resource(kpi.owner_person_ref),
        reason=reason,
        in_force=in_force(kpi) is not None,
    )
    policy.session.flush()


def _submit(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> None:
    version = latest(kpi)
    check_submittable(policy, kpi, draft_of(version))
    _move(policy, actor, kpi, "submit")
    owner = person_name(kpi.owner_person_ref).display_name
    _tell(
        policy.session,
        kpi,
        recipient=_manager_of(policy, kpi.owner_person_ref),
        actor=actor,
        kind="kpi_submitted",
        title=f"{owner} submitted a KPI: {version.name}",
        body=f"{_weight_text(version)} Agree it, edit it, or ask for a change.".strip(),
    )


def create(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    plan_year: int,
    draft: Draft,
    submit: bool = False,
    agent_suggestion_id: uuid.UUID | None = None,
) -> Kpi:
    """A KPI for oneself, as a draft; with `submit`, drafted and submitted in
    one step, or not created at all if it cannot be submitted. With
    `agent_suggestion_id`, the Goal Agent's draft was the starting point: the
    outcome (accepted or edited) is recorded with the KPI (plan 2C)."""
    session = policy.session
    kpi_id = uuid.uuid4()
    status = workflow.apply(
        session,
        policy,
        GOAL_MACHINE,
        subject_id=kpi_id,
        state=None,
        name="create",
        actor=actor,
        resource=resource(actor.person_ref),
    )
    kpi = Kpi(
        id=kpi_id,
        plan_year=plan_year,
        owner_person_ref=actor.person_ref,
        status=status,
        created_by=actor.person_ref,
    )
    check_draft(policy, kpi, draft)
    session.add(kpi)
    session.flush()
    version = _add_version(session, kpi, draft, actor)
    if agent_suggestion_id is not None:
        from app.agents import goal_agent  # the agent module builds on this one

        suggestion = goal_agent.used_for_kpi(policy, actor, agent_suggestion_id, draft.content)
        version.agent_suggestion_id = suggestion.id
        session.flush()
    if submit:
        _submit(policy, actor, kpi)
    return kpi


def _own_draft(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> None:
    if not policy.check(actor, Action.EDIT, resource(kpi.owner_person_ref)).allowed:
        raise ProblemError(403, "forbidden", "Only the KPI's owner changes a draft.")
    if kpi.status != "drafted":
        raise ProblemError(
            409, "invalid_transition", f"This can't be edited while it is {kpi.status}."
        )


def edit(
    policy: AccessMapPolicy, actor: Actor, kpi: Kpi, draft: Draft, *, submit: bool = False
) -> Kpi:
    """Change a draft in place (also one the manager sent back); with `submit`,
    save and submit in one step, or change nothing if it cannot be submitted."""
    session = policy.session
    _own_draft(policy, actor, kpi)
    check_draft(policy, kpi, draft)
    version = latest(kpi)
    new = draft.columns()
    diff = {k: {"from": getattr(version, k), "to": v} for k, v in new.items()}
    diff = {k: v for k, v in diff.items() if v["from"] != v["to"]}
    if diff:
        for column, value in new.items():
            setattr(version, column, value)
        session.flush()
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="change",
            subject_type="kpi_version",
            subject_id=str(version.id),
            detail={"kpi_id": str(kpi.id), "version_no": version.version_no, **diff},
        )
    if submit:
        _submit(policy, actor, kpi)
    return kpi


def submit(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> Kpi:
    _own_draft(policy, actor, kpi)
    _submit(policy, actor, kpi)
    return kpi


def _discardable(session: Session, kpi: Kpi) -> bool:
    return (
        kpi.status == "drafted" and kpi.from_team_kpi_id is None and not was_submitted(session, kpi)
    )


def discard(policy: AccessMapPolicy, actor: Actor, kpi: Kpi) -> Kpi:
    """Close a draft its owner never submitted. It is kept, with the audit
    entry, and no longer counts towards the weights."""
    discardable = _discardable(policy.session, kpi)
    _move(policy, actor, kpi, "discard")
    if not discardable:
        raise ProblemError(
            409,
            "not_discardable",
            "Only a draft that was never submitted can be discarded.",
        )
    kpi.closed_at = datetime.now(UTC)
    kpi.closed_reason = DISCARDED
    policy.session.flush()
    return kpi


# ---- the manager ----------------------------------------------------------------------


def agree(policy: AccessMapPolicy, actor: Actor, kpi: Kpi, edited: Draft | None = None) -> Kpi:
    """Agree a submitted KPI or a proposed change; with `edited`, the manager's
    edit becomes a new version first (old and new values both kept)."""
    session = policy.session
    change = in_force(kpi) is not None
    _move(policy, actor, kpi, "agree_change" if change else "agree")
    was_edited = edited is not None and not _same(edited.columns(), _values(latest(kpi)))
    if edited is not None and was_edited:
        check_submittable(policy, kpi, edited)
        _add_version(session, kpi, edited, actor)
    version = latest(kpi)
    version.agreed_by = actor.person_ref
    version.agreed_at = datetime.now(UTC)
    session.flush()
    manager = person_name(actor.person_ref).display_name
    what = "the change to your KPI" if change else "your KPI"
    _tell(
        session,
        kpi,
        recipient=kpi.owner_person_ref,
        actor=actor,
        kind="kpi_agreed",
        title=f"{manager} agreed {what}: {version.name}",
        body=(
            "Edited before agreeing: open it to see what changed."
            if was_edited
            else f"{_weight_text(version)} It is now active.".strip()
        ),
    )
    return kpi


def request_change(policy: AccessMapPolicy, actor: Actor, kpi: Kpi, reason: str | None) -> Kpi:
    """Send a submitted KPI back with a note; for a proposed mid-year change,
    decline it, so the version in force stays."""
    change = in_force(kpi) is not None
    name = latest(kpi).name
    _move(policy, actor, kpi, "decline_change" if change else "request_change", reason)
    manager = person_name(actor.person_ref).display_name
    _tell(
        policy.session,
        kpi,
        recipient=kpi.owner_person_ref,
        actor=actor,
        kind="kpi_sent_back",
        title=(
            f"{manager} declined the change to your KPI: {name}"
            if change
            else f"{manager} asked for a change to your KPI: {name}"
        ),
        body=(reason or "").strip(),
    )
    return kpi


# ---- mid-year change ------------------------------------------------------------------


def propose_change(
    policy: AccessMapPolicy, actor: Actor, kpi: Kpi, draft: Draft, reason: str | None
) -> Kpi:
    """The owner or their line manager proposes new content for an active KPI.
    The agreed version stays in force until the manager agrees the new one."""
    session = policy.session
    current = in_force(kpi)
    _move(policy, actor, kpi, "propose_change", reason)
    if current is not None and _same(draft.columns(), _values(current)):
        raise ProblemError(422, "nothing_changed", "Change something before proposing it.")
    check_submittable(policy, kpi, draft)
    version = _add_version(session, kpi, draft, actor)
    who = person_name(actor.person_ref).display_name
    by_owner = actor.person_ref == kpi.owner_person_ref
    _tell(
        session,
        kpi,
        recipient=_manager_of(policy, kpi.owner_person_ref) if by_owner else kpi.owner_person_ref,
        actor=actor,
        kind="kpi_submitted",
        title=(
            f"{who} proposed a change to a KPI: {version.name}"
            if by_owner
            else f"{who} proposed a change to your KPI: {version.name}"
        ),
        body=(reason or "").strip(),
    )
    return kpi


# ---- monthly progress -----------------------------------------------------------------


def _progress_values(row: KpiProgress) -> dict[str, object]:
    return {
        "actual": row.actual,
        "confidence": row.confidence,
        "evidence_url": row.evidence_url,
    }


def record_progress(
    policy: AccessMapPolicy,
    actor: Actor,
    kpi: Kpi,
    period: date,
    *,
    actual: Decimal | None,
    confidence: str,
    evidence_url: str | None,
) -> KpiProgress:
    """The month's row: actual, confidence, optional evidence link (section 5)."""
    session = policy.session
    if kpi.owner_person_ref != actor.person_ref or not (
        policy.check(actor, Action.EDIT, resource(kpi.owner_person_ref)).allowed
    ):
        raise ProblemError(403, "forbidden", "Only the KPI's owner records its progress.")
    if kpi.status == "closed" or in_force(kpi) is None:
        raise ProblemError(409, "not_active", "Progress is recorded once the KPI is agreed.")
    if period.day != 1 or period.year != kpi.plan_year:
        raise invalid(
            [
                FieldError(
                    field="period",
                    code="period_outside_plan_year",
                    message=f"Choose a month of {kpi.plan_year}.",
                )
            ]
        )
    values = {"actual": actual, "confidence": confidence, "evidence_url": evidence_url or None}
    rows = progress_rows(session, kpi)
    row = next((r for r in rows if r.period == period), None)
    if row is None:
        row = KpiProgress(kpi_id=kpi.id, period=period, entered_by=actor.person_ref, **values)
        session.add(row)
        session.flush()
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="create",
            subject_type="kpi_progress",
            subject_id=str(row.id),
            detail={"kpi_id": str(kpi.id), "period": period, **values},
        )
        return row
    # A correction (DM-06): until a later month's row exists.
    if any(r.period > period for r in rows):
        raise ProblemError(
            409,
            "progress_closed",
            "This month can't be corrected now that a later month is recorded.",
        )
    before = _progress_values(row)
    diff = {k: {"from": before[k], "to": v} for k, v in values.items() if before[k] != v}
    if diff:
        for column, value in values.items():
            setattr(row, column, value)
        row.entered_by = actor.person_ref
        row.entered_at = datetime.now(UTC)
        session.flush()
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="change",
            subject_type="kpi_progress",
            subject_id=str(row.id),
            detail={"kpi_id": str(kpi.id), "period": period, **diff},
        )
    return row
