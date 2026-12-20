"""Reward rules: plan years, their rules and approvals, the pay gate and the
calculation checks (docs/api_contract.md, "Reward rules", plan R3-1A).

Percentages in rule content are as people write them ("80" is 80%); money is
integer minor units; decimals travel as strings. Every write needs an
Idempotency-Key (T-14); a rule change also sends the kind's etag as
If-Match. `allowed_actions` says what the caller may do next.
"""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Path
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, JsonValue, StringConstraints
from sqlalchemy import func, select

from app.platform.access import Action, Actor
from app.platform.access_policy import (
    KIND_CALCULATION_CHECKS,
    KIND_PLAN_APPROVAL,
    KIND_PLAN_YEAR,
    AccessMapPolicy,
)
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import FieldError, ProblemError
from app.platform.units import PersonName, person_name
from app.reward import gate, plan_years, replay, rules
from app.reward.models import (
    OPTIONAL_RULE_KINDS,
    RULE_KINDS,
    Calculation,
    CalculationReplayRun,
    PlanRuleVersion,
    PlanYear,
)

router = APIRouter(prefix="/reward", tags=["reward rules"])

Year = Annotated[int, Path(ge=2020, le=2100)]
YearField = Annotated[int, Field(ge=2020, le=2100)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Reference = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
RuleKind = Literal[
    "rating_scale",
    "sti_tiers",
    "sti_mix",
    "payout_curve",
    "matrix_design",
    "budgets",
    "rounding",
    "manifesto_criteria",
    "sti_eligibility",
    "asr_eligibility",
    "calibration_flags",
    "increment_flags",
]
Status = Literal["draft", "approved", "closed"]


# ---- shapes ---------------------------------------------------------------------------


class Issue(BaseModel):
    field: str
    code: str
    message: str


class GateCheckOut(BaseModel):
    name: Literal["plan_year", "scorecards", "ratings"]
    passed: bool
    reason: str
    message: str


class GateOut(BaseModel):
    ready: bool
    checks: list[GateCheckOut]


class PlanYearSummary(BaseModel):
    plan_year: int
    status: Status
    approvals_done: int
    approvals_needed: int
    gate_ready: bool
    approved_by: PersonName | None
    approved_at: datetime | None


class PlanYearList(BaseModel):
    items: list[PlanYearSummary]
    allowed_actions: list[str]  # create


class RuleOut(BaseModel):
    kind: RuleKind
    label: str
    version_no: int | None  # None: not set yet
    content: JsonValue
    reason: str | None
    created_by: PersonName | None
    created_at: datetime | None
    missing: list[Issue]  # what blocks the year's approval in this kind
    needed_for_approval: bool  # False: the year may be approved without it (A-263)
    # sti_tiers: each row's target in monthly salaries (section 9), worked out here.
    target_salaries: list[str] | None = None
    etag: str  # send back as If-Match to change it
    allowed_actions: list[str]  # change


class ApprovalOut(BaseModel):
    item: Literal["bonus_framework", "scorecards", "salary_review_budget"]
    label: str
    state: Literal["recorded", "out_of_date", "missing"]
    body: Literal["people_committee", "cpo", "cfo"] | None
    reference: str | None
    approved_on: date | None
    recorded_by: PersonName | None
    recorded_at: datetime | None
    out_of_date: list[RuleKind]  # kinds changed since it was recorded


class PlanYearOut(BaseModel):
    plan_year: int
    status: Status
    approval_round: int
    approved_by: PersonName | None
    approved_at: datetime | None
    created_by: PersonName
    created_at: datetime
    rules: list[RuleOut]  # the kinds the caller may read (A-155)
    approvals: list[ApprovalOut] | None  # None: not the caller's to see
    blockers: list[Issue] | None  # why the CPO can't approve yet; None as for approvals
    gate: GateOut
    allowed_actions: list[str]  # record_approval, approve, reopen


class RuleVersionOut(BaseModel):
    version_no: int
    content: JsonValue
    reason: str
    created_by: PersonName
    created_at: datetime


class NewPlanYear(BaseModel):
    plan_year: YearField
    copy_from: YearField | None = None


class RuleChange(BaseModel):
    content: JsonValue
    reason: Reason


class NewApproval(BaseModel):
    item: Literal["bonus_framework", "scorecards", "salary_review_budget"]
    body: Literal["people_committee", "cpo", "cfo"]
    reference: Reference
    approved_on: date


class Reopen(BaseModel):
    reason: Reason


class ReplayRunOut(BaseModel):
    id: uuid.UUID
    trigger: Literal["nightly", "manual"]
    started_at: datetime
    finished_at: datetime
    sampled: int
    matched: int
    differed: list[dict[str, str | None]]
    skipped: list[dict[str, str | None]]
    run_by: PersonName | None


class CalculationChecks(BaseModel):
    calculations: int
    runs: list[ReplayRunOut]  # newest first


class CalculationOut(BaseModel):
    id: uuid.UUID
    kind: str
    calculator_version: int
    plan_year: int | None
    mode: Literal["final", "what_if", "check"]
    subject_type: str | None
    subject_id: str | None
    rule_versions: dict[str, int]
    inputs: JsonValue
    input_hash: str
    steps: JsonValue
    output: JsonValue
    output_hash: str
    created_by: PersonName | None
    created_at: datetime


# ---- building them --------------------------------------------------------------------


def _issues(errors: list[FieldError]) -> list[Issue]:
    return [Issue(field=e.field, code=e.code, message=e.message) for e in errors]


def _gate(found: gate.Gate) -> GateOut:
    return GateOut(
        ready=found.ready,
        checks=[
            GateCheckOut(name=c.name, passed=c.passed, reason=c.reason, message=c.message)  # type: ignore[arg-type]
            for c in found.checks
        ],
    )


def _summary(policy: AccessMapPolicy, py: PlanYear) -> PlanYearSummary:
    session = policy.session
    return PlanYearSummary(
        plan_year=py.year,
        status=py.status,  # type: ignore[arg-type]
        approvals_done=sum(s.done for s in plan_years.approval_states(session, py)),
        approvals_needed=len(rules.COVERS),
        gate_ready=gate.check(session, py.year).ready,
        approved_by=person_name(py.approved_by) if py.approved_by else None,
        approved_at=py.approved_at,
    )


def _rule(kind: str, row: PlanRuleVersion | None, may_change: bool, status: str) -> RuleOut:
    content = row.content if row else None
    salaries = None
    if kind == "sti_tiers" and row is not None:
        tiers = rules.StiTiers.model_validate(row.content)
        salaries = [format(rules.target_salaries(t).normalize(), "f") for t in tiers.rows]
    return RuleOut(
        kind=kind,  # type: ignore[arg-type]
        label=plan_years.KIND_LABELS[kind],
        version_no=row.version_no if row else None,
        content=content,
        reason=row.reason if row else None,
        created_by=person_name(row.created_by) if row else None,
        created_at=row.created_at if row else None,
        missing=_issues(rules.missing(kind, row.content))
        if row
        else []
        if kind in OPTIONAL_RULE_KINDS
        else [Issue(field=f"rules.{kind}", code="rule_missing", message="Not set yet.")],
        needed_for_approval=kind not in OPTIONAL_RULE_KINDS,
        target_salaries=salaries,
        etag=plan_years.etag(row),
        allowed_actions=["change"] if may_change and status == "draft" else [],
    )


def _approval(state: plan_years.ApprovalState) -> ApprovalOut:
    record = state.record
    return ApprovalOut(
        item=state.item,  # type: ignore[arg-type]
        label=plan_years.ITEM_LABELS[state.item],
        state="missing" if record is None else "out_of_date" if state.out_of_date else "recorded",
        body=record.body if record else None,  # type: ignore[arg-type]
        reference=record.reference if record else None,
        approved_on=record.approved_on if record else None,
        recorded_by=person_name(record.recorded_by) if record else None,
        recorded_at=record.recorded_at if record else None,
        out_of_date=state.out_of_date,  # type: ignore[arg-type]
    )


def _detail(policy: AccessMapPolicy, actor: Actor, py: PlanYear) -> PlanYearOut:
    session = policy.session
    in_force = plan_years.rules_in_force(session, py.year)
    shown = []
    for kind in RULE_KINDS:
        if not plan_years.may_read_rule(policy, actor, kind):
            continue
        may_change = policy.check(actor, Action.CREATE, plan_years.rule_resource(kind)).allowed
        shown.append(_rule(kind, in_force.get(kind), may_change, py.status))
    sees_approvals = plan_years.may(policy, actor, Action.READ, KIND_PLAN_APPROVAL)
    actions = []
    if py.status == "draft" and plan_years.may(policy, actor, Action.CREATE, KIND_PLAN_APPROVAL):
        actions.append("record_approval")
    if py.status == "draft" and plan_years.may(policy, actor, Action.APPROVE, KIND_PLAN_YEAR):
        actions.append("approve")
    if py.status == "approved" and plan_years.may(policy, actor, Action.EDIT, KIND_PLAN_YEAR):
        actions.append("reopen")
    return PlanYearOut(
        plan_year=py.year,
        status=py.status,  # type: ignore[arg-type]
        approval_round=py.approval_round,
        approved_by=person_name(py.approved_by) if py.approved_by else None,
        approved_at=py.approved_at,
        created_by=person_name(py.created_by),
        created_at=py.created_at,
        rules=shown,
        approvals=[_approval(s) for s in plan_years.approval_states(session, py)]
        if sees_approvals
        else None,
        blockers=_issues(plan_years.readiness(session, py))
        if sees_approvals and py.status == "draft"
        else None,
        gate=_gate(gate.check(session, py.year)),
        allowed_actions=actions,
    )


def _readable_year(policy: AccessMapPolicy, actor: Actor, year: int) -> PlanYear:
    if not plan_years.may(policy, actor, Action.READ, KIND_PLAN_YEAR):
        raise ProblemError(404, "not_found")
    return plan_years.get(policy.session, year)


# ---- routes ---------------------------------------------------------------------------


@router.get("/plan-years", operation_id="listPlanYears")
def list_plan_years(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PlanYearList:
    """Every plan year, newest first, with its status, approvals and gate."""
    if not plan_years.may(policy, actor, Action.READ, KIND_PLAN_YEAR):
        raise ProblemError(404, "not_found")
    return PlanYearList(
        items=[_summary(policy, py) for py in plan_years.all_years(policy.session)],
        allowed_actions=["create"]
        if plan_years.may(policy, actor, Action.CREATE, KIND_PLAN_YEAR)
        else [],
    )


@router.post("/plan-years", operation_id="createPlanYear", status_code=201)
def create_plan_year(
    body: NewPlanYear,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PlanYearOut:
    """Rewards starts a plan year in draft, optionally with another year's
    rules copied in (not its approvals)."""
    if (replay_answer := idem.begin(body)) is not None:
        return replay_answer  # type: ignore[return-value]
    py = plan_years.create(policy, actor, body.plan_year, body.copy_from)
    response: JSONResponse = idem.done(201, _detail(policy, actor, py))
    return response  # type: ignore[return-value]


@router.get("/plan-years/{year}", operation_id="getPlanYear")
def get_plan_year(
    year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PlanYearOut:
    """The year's status, the rules the caller may read, its approvals and the pay gate."""
    return _detail(policy, actor, _readable_year(policy, actor, year))


@router.get("/plan-years/{year}/rules/{kind}/versions", operation_id="listRuleVersions")
def list_rule_versions(
    year: Year,
    kind: RuleKind,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[RuleVersionOut]:
    """Every version of one kind, newest first."""
    py = _readable_year(policy, actor, year)
    if not plan_years.may_read_rule(policy, actor, kind):
        raise ProblemError(404, "not_found")
    return [
        RuleVersionOut(
            version_no=row.version_no,
            content=row.content,
            reason=row.reason,
            created_by=person_name(row.created_by),
            created_at=row.created_at,
        )
        for row in plan_years.versions(policy.session, py.year, kind)
    ]


@router.post(
    "/plan-years/{year}/rules/{kind}",
    operation_id="changeRule",
    status_code=201,
    responses={201: {"headers": {"ETag": {"schema": {"type": "string"}}}}},
)
def change_rule(
    year: Year,
    kind: RuleKind,
    body: RuleChange,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    if_match: Annotated[str | None, Header()] = None,
) -> RuleOut:
    """A new version of one kind, with a reason (Rewards; draft years only,
    A-156). Send the kind's etag as If-Match; a stale one gets 412."""
    py = _readable_year(policy, actor, year)
    if not if_match:
        raise ProblemError(428, "if_match_required", "Send the rule's etag as If-Match.")
    if (replay_answer := idem.begin({"kind": kind, **body.model_dump(mode="json")})) is not None:
        return replay_answer  # type: ignore[return-value]
    row = plan_years.change_rule(policy, actor, py, kind, body.content, body.reason, if_match)
    result = _rule(kind, row, True, py.status)
    response: JSONResponse = idem.done(201, result, headers={"ETag": result.etag})
    return response  # type: ignore[return-value]


@router.post("/plan-years/{year}/approvals", operation_id="recordPlanApproval", status_code=201)
def record_plan_approval(
    year: Year,
    body: NewApproval,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PlanYearOut:
    """Rewards records who approved an item, as written (R-03)."""
    py = _readable_year(policy, actor, year)
    if (replay_answer := idem.begin(body)) is not None:
        return replay_answer  # type: ignore[return-value]
    plan_years.record_approval(
        policy,
        actor,
        py,
        item=body.item,
        body=body.body,
        reference=body.reference,
        approved_on=body.approved_on,
    )
    response: JSONResponse = idem.done(201, _detail(policy, actor, py))
    return response  # type: ignore[return-value]


@router.post("/plan-years/{year}/approve", operation_id="approvePlanYear")
def approve_plan_year(
    year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PlanYearOut:
    """The CPO approves the year (R-03): every rule set, nothing missing, the
    three approvals recorded and up to date. Its rules are then frozen."""
    py = _readable_year(policy, actor, year)
    if (replay_answer := idem.begin({"year": year})) is not None:
        return replay_answer  # type: ignore[return-value]
    plan_years.approve(policy, actor, py)
    response: JSONResponse = idem.done(200, _detail(policy, actor, py))
    return response  # type: ignore[return-value]


@router.post("/plan-years/{year}/reopen", operation_id="reopenPlanYear")
def reopen_plan_year(
    year: Year,
    body: Reopen,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PlanYearOut:
    """Rewards reopens an approved year with a reason (A-156): back to draft,
    and the approvals are needed again."""
    py = _readable_year(policy, actor, year)
    if (replay_answer := idem.begin(body)) is not None:
        return replay_answer  # type: ignore[return-value]
    plan_years.reopen(policy, actor, py, body.reason)
    response: JSONResponse = idem.done(200, _detail(policy, actor, py))
    return response  # type: ignore[return-value]


@router.get("/plan-years/{year}/gate", operation_id="getPayGate")
def get_pay_gate(
    year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> GateOut:
    """The pay gate's three checks for the year (F57, A-160)."""
    py = _readable_year(policy, actor, year)
    return _gate(gate.check(policy.session, py.year))


def _checks_reader(policy: AccessMapPolicy, actor: Actor) -> None:
    if not plan_years.may(policy, actor, Action.READ, KIND_CALCULATION_CHECKS):
        raise ProblemError(404, "not_found")


def _replay_run(row: CalculationReplayRun) -> ReplayRunOut:
    return ReplayRunOut(
        id=row.id,
        trigger=row.trigger,
        started_at=row.started_at,
        finished_at=row.finished_at,
        sampled=row.sampled,
        matched=row.matched,
        differed=row.differed,
        skipped=row.skipped,
        run_by=person_name(row.run_by) if row.run_by else None,
    )


@router.get("/calculation-checks", operation_id="listCalculationChecks")
def list_calculation_checks(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> CalculationChecks:
    """The nightly replays, newest first (A-162): Rewards and the CPO."""
    _checks_reader(policy, actor)
    session = policy.session
    count = session.scalar(select(func.count()).select_from(Calculation)) or 0
    return CalculationChecks(
        calculations=count, runs=[_replay_run(r) for r in replay.runs(session)]
    )


@router.get("/calculations/{calculation_id}", operation_id="getCalculation")
def get_calculation(
    calculation_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> CalculationOut:
    """One calculation record: inputs, rule versions, steps, output, hashes."""
    _checks_reader(policy, actor)
    row = policy.session.get(Calculation, calculation_id)
    if row is None:
        raise ProblemError(404, "not_found")
    return CalculationOut(
        id=row.id,
        kind=row.kind,
        calculator_version=row.calculator_version,
        plan_year=row.plan_year,
        mode=row.mode,  # type: ignore[arg-type]
        subject_type=row.subject_type,
        subject_id=row.subject_id,
        rule_versions=row.rule_versions,
        inputs=row.inputs,
        input_hash=row.input_hash,
        steps=row.steps,
        output=row.output,
        output_hash=row.output_hash,
        created_by=person_name(row.created_by) if row.created_by else None,
        created_at=row.created_at,
    )
