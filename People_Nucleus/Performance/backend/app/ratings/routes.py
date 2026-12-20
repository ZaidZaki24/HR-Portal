"""Ratings (docs/api_contract.md, "Ratings"; plan R3-2A; owner's answers
A-189 to A-200; the Calibration Authority Matrix, plan R3-2D, A-312 to A-318).

Who sees and does what is the backend's: every response carries
`allowed_actions` or `can_*`, and the screens show only those. Every look at
someone else's rating is logged by the service, never here. Every write
needs an Idempotency-Key (T-14). Scores are the engine's, to two decimals for
showing; the calculation record keeps every digit.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select

from app.fairness import service as fairness
from app.pay import release
from app.platform import runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_MANAGER_ASSESSMENT,
    KIND_RATING_ADJUSTMENT_RULING,
    KIND_RATING_DEPARTMENT_MARK,
    KIND_RATING_DISPUTE_OUTCOME,
    KIND_RATING_DISPUTE_PANEL,
    KIND_RATING_DISPUTE_STATEMENT,
    KIND_RATING_EXCLUSION,
    KIND_RATING_KPI_LEVEL,
    KIND_RATING_SIGN_OFF,
    KIND_RATING_TOTALS,
    KIND_RATING_UNIT_MARK,
    KIND_RATING_YEAR,
    KIND_SELF_ASSESSMENT,
    AccessMapPolicy,
)
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.models import AccessMapEntry
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name, plain, to_percent, unit_name
from app.ratings import (
    adjustments,
    cycle,
    disputes,
    guardrails,
    handover,
    leave,
    reading,
    service,
    timeboxes,
    what,
)
from app.ratings.models import (
    COMMENT_MAX,
    DISPUTE_OPEN,
    HANDOVER_MAX,
    RESPONSE_MAX,
    Rating,
    RatingAdjustment,
    RatingAssessment,
    RatingDispute,
    RatingHandover,
    RatingLeave,
    RatingVersion,
    RatingYearStep,
)
from app.reward import plan_years
from app.reward.models import Calculation

router = APIRouter(prefix="/ratings", tags=["ratings"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Code = Literal["EE", "ME", "NI", "U"]
Stage = Literal[
    "not_rated",
    "not_proposed",
    "proposed",
    "dept_calibrated",
    "unit_calibrated",
    "elt_calibrated",
    "locked",
    "released",
    "acknowledged",
]
Step = Literal[
    "proposal", "skip_level", "department", "unit", "elt", "adjust", "dispute", "escalation"
]
# Where a rating sits: the stage that acts on it next (A-313).
Sits = Literal["proposal", "department", "unit", "leadership", "signed_off", "locked"]
# The matrix's fixed reason codes (A-316); a proposal takes EVID-* or SCOPE.
ReasonCode = Literal["EVID-KPI", "EVID-HOW", "EVID-NEW", "CONSIST", "DIST", "SCOPE"]
AnyReasonCode = Literal[
    "EVID-KPI", "EVID-HOW", "EVID-NEW", "CONSIST", "DIST", "SCOPE", "PROTECT", "SENDBACK"
]
REASON_CODE_WORDS = {
    "EVID-KPI": "Evidence: KPI results",
    "EVID-HOW": "Evidence: how the work was done",
    "EVID-NEW": "Evidence: new information",
    "CONSIST": "Consistency with peers",
    "DIST": "Distribution",
    "SCOPE": "Scope of the role",
    "PROTECT": "Protected (long leave)",
    "SENDBACK": "Sent back",
}
KpiLevel = Literal["below_threshold", "threshold", "target", "stretch"]
Outcome = Literal["stands", "changed"]
TWO_PLACES = Decimal("0.01")


def _pct(value: Decimal | str | None) -> Decimal | None:
    return None if value is None else Decimal(value).quantize(TWO_PLACES)


# ---- shapes ---------------------------------------------------------------------------


class Window(BaseModel):
    opens: date
    closes: date


class CriterionOut(BaseModel):
    code: str
    name: str
    description: str | None


class LevelOut(BaseModel):
    code: str
    name: str


class CriteriaOut(BaseModel):
    version: int
    criteria: list[CriterionOut]
    levels: list[LevelOut]  # lowest first


class AnswerIn(BaseModel):
    criterion: Annotated[str, StringConstraints(max_length=32)]
    level: Annotated[str, StringConstraints(max_length=32)]
    comment: Annotated[str, StringConstraints(max_length=COMMENT_MAX)]


class AssessmentIn(BaseModel):
    answers: list[AnswerIn] = Field(max_length=20)


class AnswerOut(BaseModel):
    criterion: str
    criterion_name: str
    level: str
    level_name: str
    comment: str


class AssessmentOut(BaseModel):
    kind: Literal["self", "manager"]
    author: PersonName
    saved_at: datetime
    criteria_version: int
    answers: list[AnswerOut]


class RatingVersionOut(BaseModel):
    version_no: int
    code: Code
    reason: str
    reason_code: AnyReasonCode | None  # None before plan R3-2D and on dispute decisions
    reason_code_words: str | None
    step: Step
    step_words: str
    changed_by: PersonName
    changed_at: datetime
    what_score: Decimal | None


class KpiScoreOut(BaseModel):
    kpi_id: uuid.UUID
    name: str
    kpi_type: Literal["quant_up", "quant_down", "milestone", "qualitative"]
    weight: Decimal | None  # percent
    status: Literal["scored", "no_actual", "levels_missing", "level_missing"] | None
    credit: Decimal | None  # percent, two decimals
    basis: str | None  # what the credit was read from, in words
    level: KpiLevel | None
    level_reason: str | None
    can_level: bool


class WhatOut(BaseModel):
    """The "what" score as it stands (A-190): evidence, never pay."""

    score: Decimal | None  # percent, two decimals; None until every KPI is scored
    weight_total: Decimal | None  # percent
    curve_version: int | None
    kpis: list[KpiScoreOut]
    note: str | None  # why there is no score yet, in words


class ExclusionOut(BaseModel):
    reason: str
    set_by: PersonName
    set_at: datetime


class AcknowledgementOut(BaseModel):
    acknowledged_at: datetime
    response: str | None


class DisputeOut(BaseModel):
    person: PersonName
    # A-321: raised (waiting for a panel), panel, closed; decided and
    # escalated are A-197's, on cases from before.
    status: Literal["raised", "panel", "decided", "escalated", "closed"]
    status_words: str
    is_open: bool
    # The manager's view (the matrix's "statement only"): the case's state and
    # their own statement; the person's case and the panel are left out.
    statement_only: bool
    reason: str | None  # which evidence the person thinks was missed
    raised_at: datetime
    outcome_by: date  # the outcome's time-box, S8 (A-319); nothing is blocked past it
    decided_by_group_ceo: bool  # a head of department or above (A-321)
    panel_hrbp: PersonName | None
    panel_leader: PersonName | None
    panel_appointed_by: PersonName | None
    panel_appointed_at: datetime | None
    statement: str | None
    statement_by: PersonName | None
    statement_at: datetime | None
    # A-197's columns, kept on cases from before A-321.
    decided_by: PersonName | None
    skip_level: PersonName | None
    outcome: Outcome | None
    decision_reason: str | None
    decided_at: datetime | None
    escalation_reason: str | None
    escalated_at: datetime | None
    # The outcome, final: the panel's HRBP, the Group CEO (or the CPO on an A-197 escalation).
    final_by: PersonName | None
    final_outcome: Outcome | None
    final_reason: str | None
    final_at: datetime | None
    allowed_actions: list[str]  # appoint_panel, give_statement, decide


class DisputeSummaryOut(BaseModel):
    """The year's disputes in total (the matrix 10c), never a name."""

    raised: int
    waiting_for_panel: int
    with_panel: int
    upheld: int
    amended: int
    by_group_ceo: int


class DisputeList(BaseModel):
    plan_year: int
    disputes: list[DisputeOut]
    summary: DisputeSummaryOut | None  # for the People Committee, the CPO and the Group CEO


class PanelCandidatesOut(BaseModel):
    """Who may sit on the person's panel (A-322)."""

    hrbps: list[PersonName]
    leaders: list[PersonName]


class HandoverOut(BaseModel):
    id: uuid.UUID
    plan_year: int
    person: PersonName
    writer: PersonName
    new_manager: PersonName | None
    asked_at: datetime
    note: str | None
    written_at: datetime | None
    can_write: bool


class RatingLeaveOut(BaseModel):
    id: uuid.UUID
    kind: Literal["maternity", "paternity", "medical", "other"]
    kind_words: str
    starts_on: date
    ends_on: date
    note: str | None
    recorded_by: PersonName
    recorded_at: datetime
    withdrawn: bool
    withdraw_reason: str | None
    can_withdraw: bool


class RatingRowOut(BaseModel):
    person: PersonName
    unit_name: str | None
    manager: PersonName | None
    stage: Stage
    stage_words: str
    code: Code | None
    what_score: Decimal | None
    open_dispute: bool
    seen_as: str


class RatingPeople(BaseModel):
    plan_year: int
    people: list[RatingRowOut]


class SendBackOut(BaseModel):
    to_stage: Literal["proposal", "department", "unit"]
    comment: str
    sent_by: PersonName
    sent_at: datetime


class ConsultationOut(BaseModel):
    """The manager's answer on the HOD's newest change (A-316)."""

    manager: PersonName
    code: Code  # the HOD's change it is about
    asked_at: datetime
    answer: Literal["agree", "disagree"] | None
    comment: str | None
    answered_at: datetime | None


class AdjustmentOut(BaseModel):
    """The CPO's proposed change at the leadership table (A-314)."""

    id: uuid.UUID
    person: PersonName
    status: Literal["open", "referred", "agreed", "upheld", "declined", "withdrawn"]
    status_words: str
    code: Code
    from_code: Code | None
    reason_code: ReasonCode
    reason_code_words: str
    comment: str
    proposed_by: PersonName
    proposed_at: datetime
    unit_cxo: PersonName | None
    unit_cxo_comment: str | None
    unit_cxo_answered_at: datetime | None
    ruled_by: PersonName | None
    ruling_comment: str | None
    ruled_at: datetime | None
    allowed_actions: list[str]  # agree, disagree, uphold, decline, withdraw


class AdjustmentList(BaseModel):
    plan_year: int
    adjustments: list[AdjustmentOut]


ScrutinyReason = Literal["two_points", "to_or_from_u", "dist", "against_evidence", "long_leave"]
GuardrailStage = Literal["proposal", "department", "unit", "leadership"]
ConcernStage = Literal["department", "unit", "leadership", "lock"]


class ScrutinyOut(BaseModel):
    """A change the HRBP covering the person acknowledges (8c, slice 2)."""

    id: uuid.UUID
    version_no: int
    code: Code
    reasons: list[ScrutinyReason]
    reasons_words: list[str]
    raised_at: datetime
    acknowledged_by: PersonName | None
    acknowledged_at: datetime | None
    comment: str | None
    may_acknowledge: bool


class ConcernOut(BaseModel):
    """The HRBP's concern, carried to the next stage (8d, slice 2)."""

    id: uuid.UUID
    raised_by: PersonName
    raised_at: datetime
    raised_at_stage: GuardrailStage
    for_stage: ConcernStage
    for_stage_words: str
    concern: str
    closed_by: PersonName | None
    closed_at: datetime | None
    close_note: str | None
    may_close: bool


class RatingDetailOut(BaseModel):
    plan_year: int
    person: PersonName
    unit_name: str | None
    manager: PersonName | None
    department_head: PersonName | None  # the person's HOD (A-315)
    stage: Stage
    stage_words: str
    sits: Sits | None
    sits_words: str | None
    code: Code | None
    # Newest first. Before the lock someone who sees the rating as in their
    # line sees the proposal and the HOD's changes only (A-317).
    versions: list[RatingVersionOut]
    what: WhatOut
    criteria: CriteriaOut | None
    self_assessment: AssessmentOut | None
    manager_assessment: AssessmentOut | None
    exclusion: ExclusionOut | None
    acknowledgement: AcknowledgementOut | None
    dispute: DisputeOut | None
    handovers: list[HandoverOut]
    leave: list[RatingLeaveOut]
    seen_as: str
    back_with_manager: SendBackOut | None  # a return they have not answered yet
    send_backs: list[SendBackOut]  # newest first
    consultation: ConsultationOut | None
    adjustments: list[AdjustmentOut]  # newest first; for the CPO, Group CEO and unit CXO
    # The guardrails (plan R3-2D slice 2), for everyone but a reader in the
    # line: the changes the HRBP acknowledges and the HRBP's concerns.
    scrutiny: list[ScrutinyOut]  # newest first
    concerns: list[ConcernOut]  # newest first
    evidence_opened: bool  # the caller opened the person's evidence pack this year
    # The step a change by the caller would be made in, when they may make one.
    change_step: Step | None
    # give, propose_change, send_back, answer_consultation, assess, exclude,
    # include, record_leave, open_evidence, raise_concern, close_flags
    allowed_actions: list[str]


class MyRatingOut(BaseModel):
    plan_year: int
    # Before the release the person learns only that the rating is in progress.
    stage: Literal["not_rated", "in_progress", "released", "acknowledged"]
    criteria: CriteriaOut | None
    self_assessment: AssessmentOut | None
    # After the ratings release only (section 12).
    code: Code | None
    versions: list[RatingVersionOut]
    what_score: Decimal | None
    manager_assessment: AssessmentOut | None
    handovers: list[HandoverOut]
    leave: list[RatingLeaveOut]
    acknowledgement: AcknowledgementOut | None
    dispute: DisputeOut | None
    dispute_by: date | None
    allowed_actions: list[str]  # self_assess, acknowledge, dispute


class YearStepOut(BaseModel):
    step: Literal["elt_calibrated", "locked"]
    people: int
    marked_by: PersonName
    marked_at: datetime


class DepartmentOut(BaseModel):
    """An HOD's own department (S2, A-313)."""

    head: PersonName
    rated: int
    waiting: int  # no proposal yet, or back with the manager
    at_department: int  # waiting for the HOD's approval
    approved: int  # department calibrated or later
    consultations_waiting: int  # changes the manager has not answered yet
    last_marked_at: datetime | None
    can_mark: bool


class UnitOut(BaseModel):
    unit_ref: str
    unit_name: str | None
    rated: int  # an ELT member is counted at the leadership table only (A-317)
    waiting: int  # no proposal yet, or with the manager or the HOD
    proposed: int  # at the unit stage
    calibrated: int  # unit calibrated or later
    last_marked_at: datetime | None
    last_marked_by: PersonName | None
    can_mark: bool


class RatingTotalOut(BaseModel):
    unit_name: str | None
    ee: int
    me: int
    ni: int
    u: int
    none: int  # rated, no rating yet


class TimeBoxOut(BaseModel):
    """A stage's clock (A-319): past due the owner is told, two working days
    later the next level and the CPO; nothing is blocked."""

    stage: Literal["S1", "S2", "S3", "S4", "S5", "S8"]
    stage_words: str
    scope_words: str
    owners: list[PersonName]
    next_level: list[PersonName]
    working_days: int
    started_on: date
    due_on: date
    escalate_on: date
    waiting: int  # ratings still waiting at the stage; 1 for a dispute
    state: Literal["on_time", "overdue", "escalated"]


class RatingCycle(BaseModel):
    plan_year: int
    departments: list[DepartmentOut]  # the caller's own, as an HOD
    units: list[UnitOut]
    totals: list[RatingTotalOut]
    elt_marks: list[YearStepOut]  # the Group CEO's sign-off (A-314)
    locked: YearStepOut | None
    can_mark_elt: bool  # the Group CEO may sign off now
    elt_waiting: int  # not at the leadership table yet
    adjustments_waiting: int  # the CPO's proposed changes waiting for an answer
    can_lock: bool
    lock_waiting: int
    time_boxes: list[TimeBoxOut]  # the clocks the caller sees (A-319)


class WaitingOut(BaseModel):
    consultations: int  # HOD changes to their team they have not answered
    adjustments_to_answer: int  # the CPO's proposals for their unit
    adjustments_to_rule: int  # referred to the Group CEO
    sent_back: int  # ratings returned to them
    acknowledgements: int  # changes for them to acknowledge, as the HRBP (slice 2)
    concerns_to_close: int  # the HRBP's concerns waiting at their stage
    flags_to_close: int  # open flags on ratings whose stage they hold
    # Slice 3 (A-321): disputes waiting for them.
    panels_to_appoint: int  # the CPO
    statements_to_give: int  # the manager
    outcomes_to_record: int  # the panel's HRBP; the Group CEO for a head of department or above


class RatingsOverview(BaseModel):
    """What the Ratings destination shows this person (the backend decides)."""

    plan_year: int
    years: list[int]
    set_up: bool
    window: Window | None
    window_open: bool
    criteria_set: bool
    slider_set: bool
    locked: bool
    released: bool
    release_on: date | None
    dispute_days: int
    comment_min_chars: int  # the shortest comment a rating takes (A-316), a hint
    rated: bool  # the caller is rated this year
    sees_people: bool
    sees_cycle: bool
    sees_disputes: bool
    sees_calibration: bool  # the calibration room (plan R3-2B)
    sees_fairness: bool  # the four-fifths test's reports (plan R3-2C, A-253)
    handovers_to_write: list[HandoverOut]
    waiting: WaitingOut  # what waits for this person (A-313 to A-316)


class GiveIn(BaseModel):
    code: Code
    reason_code: ReasonCode
    reason: Reason  # the comment: at least `rating_comment_min_chars`


class AcknowledgeChangeIn(BaseModel):
    comment: Annotated[str, StringConstraints(max_length=2000)] | None = None


class ConcernIn(BaseModel):
    concern: Annotated[str, StringConstraints(min_length=1, max_length=2000)]


class CloseConcernIn(BaseModel):
    note: Annotated[str, StringConstraints(min_length=1, max_length=2000)]


class CloseFlagIn(BaseModel):
    outcome: Literal["acted_on", "dismissed"]
    note: Annotated[str, StringConstraints(min_length=1, max_length=300)]


FlagKind = Literal["above_evidence", "below_evidence", "repeat", "override", "thin_evidence"]


class WaitingFlagOut(BaseModel):
    id: uuid.UUID
    person: PersonName
    kind: FlagKind
    kind_words: str
    words: str
    raised_at: datetime


class WaitingAcknowledgementOut(BaseModel):
    id: uuid.UUID  # the scrutiny row, acknowledged on its own route
    person: PersonName
    version_no: int
    code: Code
    reasons: list[ScrutinyReason]
    reasons_words: list[str]
    raised_at: datetime


class WaitingConcernOut(BaseModel):
    id: uuid.UUID
    person: PersonName
    raised_by: PersonName
    raised_at: datetime
    for_stage: ConcernStage
    for_stage_words: str
    concern: str


class GuardrailsWaiting(BaseModel):
    """What waits for the caller before a stage closes (slice 2), oldest
    first: the flags they close, the changes they acknowledge as the HRBP and
    the HRBP's concerns at a stage they own."""

    plan_year: int
    flags: list[WaitingFlagOut]
    acknowledgements: list[WaitingAcknowledgementOut]
    concerns: list[WaitingConcernOut]


class GuardrailCloserOut(BaseModel):
    person: PersonName
    acted_on: int
    dismissed: int
    dismissed_percent: Decimal  # one decimal


class GuardrailDistOut(BaseModel):
    unit_ref: str
    unit_name: str | None
    dist: int  # changes coded DIST
    changes: int  # every change after the proposal


class GuardrailReport(BaseModel):
    """The CPO's reports (the matrix's 7 and 9): counts only."""

    plan_year: int
    locked: bool
    closers: list[GuardrailCloserOut]  # most dismissals first
    dist_by_unit: list[GuardrailDistOut]  # once the year is locked


class SendBackIn(BaseModel):
    comment: Reason


class ConsultationIn(BaseModel):
    agree: bool
    comment: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=COMMENT_MAX)] | None
    ) = None


class AdjustmentIn(BaseModel):
    code: Code
    reason_code: ReasonCode
    comment: Reason


class AdjustmentAnswerIn(BaseModel):
    agree: bool
    comment: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = None


class AdjustmentRulingIn(BaseModel):
    uphold: bool
    comment: Reason


class LevelIn(BaseModel):
    level: KpiLevel
    reason: Reason


class ExclusionIn(BaseModel):
    excluded: bool
    reason: Reason


class AcknowledgeIn(BaseModel):
    response: Annotated[str, StringConstraints(max_length=RESPONSE_MAX)] | None = None


class DisputeIn(BaseModel):
    reason: Reason


class PanelIn(BaseModel):
    hrbp_ref: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
    leader_ref: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
    ]


class StatementIn(BaseModel):
    statement: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=disputes.STATEMENT_MAX),
    ]


class DecisionIn(BaseModel):
    outcome: Outcome
    code: Code | None = None
    reason: Reason


class HandoverIn(BaseModel):
    note: Annotated[str, StringConstraints(max_length=HANDOVER_MAX)]


class LeaveIn(BaseModel):
    person_ref: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
    ]
    kind: Literal["maternity", "paternity", "medical", "other"]
    starts_on: date
    ends_on: date
    note: Annotated[str, StringConstraints(max_length=1000)] | None = None


class WithdrawIn(BaseModel):
    reason: Reason


# ---- building the shapes ----------------------------------------------------------------


def _name_or_none(ref: str | None) -> PersonName | None:
    return person_name(ref) if ref else None


def _may(
    policy: AccessMapPolicy,
    actor: Actor,
    action: Action,
    kind: str,
    ref: str | None,
    *,
    unit_ref: str | None = None,
    year: int | None = None,
) -> bool:
    found = Resource(
        DataClass.RATINGS, subject_person_ref=ref, unit_ref=unit_ref, kind=kind, plan_year=year
    )
    return policy.check(actor, action, found).allowed


def criteria_out(found: cycle.Criteria | None) -> CriteriaOut | None:
    if found is None:
        return None
    return CriteriaOut(
        version=found.version,
        criteria=[
            CriterionOut(code=c.code, name=c.name, description=c.description)
            for c in found.rule.criteria
        ],
        levels=[LevelOut(code=level.code, name=level.name) for level in found.rule.levels],
    )


def assessment_out(
    row: RatingAssessment | None, found: cycle.Criteria | None
) -> AssessmentOut | None:
    if row is None:
        return None
    names = {c.code: c.name for c in found.rule.criteria} if found else {}
    levels = {level.code: level.name for level in found.rule.levels} if found else {}
    return AssessmentOut(
        kind=row.kind,  # type: ignore[arg-type]
        author=person_name(row.author_person_ref),
        saved_at=row.saved_at,
        criteria_version=row.criteria_version,
        answers=[
            AnswerOut(
                criterion=a["criterion"],
                criterion_name=names.get(a["criterion"], a["criterion"]),
                level=a["level"],
                level_name=levels.get(a["level"], a["level"]),
                comment=a["comment"],
            )
            for a in row.answers
        ],
    )


def _score_of(policy: AccessMapPolicy, calculation_id: uuid.UUID | None) -> Decimal | None:
    if calculation_id is None:
        return None
    return what.score_of(policy.session.get(Calculation, calculation_id))


def versions_out(policy: AccessMapPolicy, versions: list[RatingVersion]) -> list[RatingVersionOut]:
    return [
        RatingVersionOut(
            version_no=v.version_no,
            code=v.code,  # type: ignore[arg-type]
            reason=v.reason,
            reason_code=v.reason_code,  # type: ignore[arg-type]
            reason_code_words=REASON_CODE_WORDS.get(v.reason_code) if v.reason_code else None,
            step=v.step,  # type: ignore[arg-type]
            step_words=cycle.STEP_WORDS[v.step],
            changed_by=person_name(v.changed_by),
            changed_at=v.changed_at,
            what_score=_pct(_score_of(policy, v.what_calculation_id)),
        )
        for v in reversed(versions)
    ]


def _month(period: date | str) -> str:
    """A month as shown: the live score carries dates, a stored one their text."""
    found = period if isinstance(period, date) else date.fromisoformat(period)
    return f"{found:%b} {found.year}"


LEVEL_WORDS = {
    "below_threshold": "below threshold",
    "threshold": "threshold",
    "target": "target",
    "stretch": "stretch",
}


def _basis(used: dict | None, unit: str | None) -> str | None:
    """What a KPI's credit was read from, in words."""
    if not used:
        return None
    if "actual" in used:
        value = plain(Decimal(used["actual"]))
        return f"Latest actual {value}{f' {unit}' if unit else ''} ({_month(used['period'])})"
    if "reached_in" in used:
        return f"Reached in {_month(used['reached_in'])}" if used["reached_in"] else "Not reached"
    return f"Level: {LEVEL_WORDS[used['level']]}"


def what_out(session, year: int, person_ref: str, *, can_level: bool) -> WhatOut:  # noqa: ANN001
    found = what.live(session, year, person_ref)
    output = found.output
    rows = []
    for k in found.kpis:
        step = found.steps.get(str(k.kpi.id), {})
        rows.append(
            KpiScoreOut(
                kpi_id=k.kpi.id,
                name=k.version.name,
                kpi_type=k.version.kpi_type,  # type: ignore[arg-type]
                weight=to_percent(k.version.weight),
                status=step.get("status"),
                credit=_pct(step.get("credit")),
                basis=_basis(step.get("used"), k.version.unit),
                level=k.level.level if k.level else None,  # type: ignore[arg-type]
                level_reason=k.level.reason if k.level else None,
                can_level=can_level and k.version.kpi_type == "qualitative",
            )
        )
    note = None
    if output is None:
        note = f"No slider is set for {year}, so the score cannot be worked out yet."
    elif not found.kpis:
        note = "No agreed KPIs this plan year."
    elif output["score"] is None:
        note = "The score shows once every KPI is scored."
    return WhatOut(
        score=_pct(output["score"]) if output else None,
        weight_total=to_percent(Decimal(output["weight_total"])) if output else None,
        curve_version=output["curve_version"] if output else None,
        kpis=rows,
        note=note,
    )


def dispute_out(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    person_ref: str,
    found: RatingDispute,
    rule: str | None = None,
) -> DisputeOut:
    session = policy.session
    rule = rule or disputes.read_rule(policy, actor, person_ref, year)
    statement_only = rule == "rating_dispute_statement_only"
    open_case = found.status in DISPUTE_OPEN
    by_ceo = disputes.decided_by_group_ceo(policy, found, person_ref)
    actions: list[str] = []
    if found.status in ("raised", "escalated") and disputes.may(
        policy, actor, Action.APPROVE, KIND_RATING_DISPUTE_PANEL, person_ref, year
    ):
        actions.append("appoint_panel")
    if (
        open_case
        and found.statement_by is None
        and disputes.may(
            policy, actor, Action.EDIT, KIND_RATING_DISPUTE_STATEMENT, person_ref, year
        )
    ):
        actions.append("give_statement")
    if (
        open_case
        and (by_ceo or found.status == "panel")
        and disputes.may(
            policy,
            actor,
            Action.APPROVE,
            KIND_RATING_DISPUTE_OUTCOME,
            person_ref,
            year,
            author=found.panel_hrbp_person_ref,
        )
    ):
        actions.append("decide")
    hidden = statement_only
    return DisputeOut(
        person=person_name(person_ref),
        status=found.status,  # type: ignore[arg-type]
        status_words="With the Group CEO"
        if by_ceo and open_case
        else disputes.STATUS_WORDS[found.status],
        is_open=open_case,
        statement_only=statement_only,
        reason=None if hidden else found.reason,
        raised_at=found.raised_at,
        outcome_by=disputes.outcome_by(session, found),
        decided_by_group_ceo=by_ceo,
        panel_hrbp=None if hidden else _name_or_none(found.panel_hrbp_person_ref),
        panel_leader=None if hidden else _name_or_none(found.panel_leader_person_ref),
        panel_appointed_by=None if hidden else _name_or_none(found.panel_appointed_by),
        panel_appointed_at=found.panel_appointed_at,
        statement=found.statement,
        statement_by=_name_or_none(found.statement_by),
        statement_at=found.statement_at,
        decided_by=None if hidden else _name_or_none(found.decided_by),
        skip_level=None if hidden else _name_or_none(found.skip_level_person_ref),
        outcome=None if hidden else found.outcome,  # type: ignore[arg-type]
        decision_reason=None if hidden else found.decision_reason,
        decided_at=found.decided_at,
        escalation_reason=None if hidden else found.escalation_reason,
        escalated_at=found.escalated_at,
        final_by=None if hidden else _name_or_none(found.final_by),
        final_outcome=found.final_outcome,  # type: ignore[arg-type]
        final_reason=None if hidden else found.final_reason,
        final_at=found.final_at,
        allowed_actions=actions,
    )


def handover_out(policy: AccessMapPolicy, actor: Actor, row: RatingHandover) -> HandoverOut:
    return HandoverOut(
        id=row.id,
        plan_year=row.plan_year,
        person=person_name(row.person_ref),
        writer=person_name(row.writer_person_ref),
        new_manager=_name_or_none(row.new_manager_person_ref),
        asked_at=row.asked_at,
        note=row.note,
        written_at=row.written_at,
        can_write=policy.check(actor, Action.EDIT, handover.resource(row)).allowed
        and not cycle.is_locked(policy.session, row.plan_year),
    )


def leave_out(policy: AccessMapPolicy, actor: Actor, row: RatingLeave) -> RatingLeaveOut:
    return RatingLeaveOut(
        id=row.id,
        kind=row.kind,  # type: ignore[arg-type]
        kind_words=leave.KIND_WORDS[row.kind],
        starts_on=row.starts_on,
        ends_on=row.ends_on,
        note=row.note,
        recorded_by=person_name(row.recorded_by),
        recorded_at=row.recorded_at,
        withdrawn=row.withdrawn_at is not None,
        withdraw_reason=row.withdraw_reason,
        can_withdraw=row.withdrawn_at is None and leave.may_record(policy, actor, row.person_ref),
    )


def step_out(row: RatingYearStep | None) -> YearStepOut | None:
    if row is None:
        return None
    return YearStepOut(
        step=row.step,  # type: ignore[arg-type]
        people=row.people,
        marked_by=person_name(row.marked_by),
        marked_at=row.marked_at,
    )


def _code(state: cycle.PersonState) -> Code | None:
    return state.current.code if state.current else None  # type: ignore[return-value]


def shown(
    session,
    state: cycle.PersonState,
    rule: str,
    year: int,  # noqa: ANN001
) -> tuple[list[RatingVersion], Code | None]:
    """The versions and the rating a reader sees (A-317)."""
    versions = cycle.shown_versions(state, rule, cycle.is_locked(session, year))
    return versions, (versions[-1].code if versions else None)  # type: ignore[return-value]


def stage_shown(stage: str, line_only: bool) -> tuple[str, str]:
    """(the stage, its words) a reader sees: a line reader before the lock
    sees a rating past the proposal only as in calibration (A-317)."""
    if line_only and stage not in ("not_rated", "not_proposed"):
        words = cycle.STAGE_WORDS["proposed"] if stage == "proposed" else "In calibration"
        return "proposed", words
    return stage, cycle.STAGE_WORDS[stage]


ADJUSTMENT_WORDS = {
    "open": "Waiting for the unit CXO",
    "referred": "Waiting for the Group CEO",
    "agreed": "Agreed by the unit CXO",
    "upheld": "Upheld by the Group CEO",
    "declined": "Declined by the Group CEO",
    "withdrawn": "Withdrawn",
}


def may_see_adjustments(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> bool:
    """The CPO, the Group CEO and the unit CXO asked (A-314)."""
    if actor.roles & {Role.CPO, Role.GROUP_CEO}:
        return True
    entry = policy.entry(person_ref)
    return entry is not None and entry.unit_ref in policy.units_led(actor)


def adjustment_out(
    policy: AccessMapPolicy, actor: Actor, row: RatingAdjustment, person_ref: str
) -> AdjustmentOut:
    session = policy.session
    actions: list[str] = []
    if row.status == "open" and row.cxo_person_ref == actor.person_ref:
        actions += ["agree", "disagree"]
    if row.status == "referred" and _may(
        policy, actor, Action.APPROVE, KIND_RATING_ADJUSTMENT_RULING, person_ref
    ):
        actions += ["uphold", "decline"]
    if row.status in adjustments.WAITING and row.proposed_by == actor.person_ref:
        actions.append("withdraw")
    against = session.scalar(
        select(RatingVersion).where(
            RatingVersion.rating_id == row.rating_id,
            RatingVersion.version_no == row.against_version_no,
        )
    )
    return AdjustmentOut(
        id=row.id,
        person=person_name(person_ref),
        status=row.status,  # type: ignore[arg-type]
        status_words=ADJUSTMENT_WORDS[row.status],
        code=row.code,  # type: ignore[arg-type]
        from_code=against.code if against else None,  # type: ignore[arg-type]
        reason_code=row.reason_code,  # type: ignore[arg-type]
        reason_code_words=REASON_CODE_WORDS[row.reason_code],
        comment=row.comment,
        proposed_by=person_name(row.proposed_by),
        proposed_at=row.proposed_at,
        unit_cxo=_name_or_none(row.cxo_person_ref),
        unit_cxo_comment=row.cxo_comment,
        unit_cxo_answered_at=row.cxo_answered_at,
        ruled_by=_name_or_none(row.ruled_by),
        ruling_comment=row.ruling_comment,
        ruled_at=row.ruled_at,
        allowed_actions=actions,
    )


def send_back_out(row) -> SendBackOut:  # noqa: ANN001
    return SendBackOut(
        to_stage=row.to_stage,
        comment=row.comment,
        sent_by=person_name(row.sent_by),
        sent_at=row.sent_at,
    )


def consultation_out(session, state: cycle.PersonState) -> ConsultationOut | None:  # noqa: ANN001
    from app.ratings.models import RatingConsultation

    changes = [v for v in state.versions if v.step == "department"]
    if not changes:
        return None
    row = session.scalar(
        select(RatingConsultation).where(RatingConsultation.version_id == changes[-1].id)
    )
    if row is None:
        return None
    return ConsultationOut(
        manager=person_name(row.manager_person_ref),
        code=changes[-1].code,  # type: ignore[arg-type]
        asked_at=row.asked_at,
        answer=row.answer,  # type: ignore[arg-type]
        comment=row.comment,
        answered_at=row.answered_at,
    )


def _may_total(policy: AccessMapPolicy, actor: Actor, unit_ref: str | None) -> bool:
    found = Resource(
        DataClass.RATINGS, subject_person_ref=None, unit_ref=unit_ref, kind=KIND_RATING_TOTALS
    )
    return policy.check(actor, Action.READ, found).allowed


def counted_units(policy: AccessMapPolicy, actor: Actor) -> set[str]:
    """The units whose counts the actor may see (A-186: never a name)."""
    units = set(policy.session.scalars(select(AccessMapEntry.unit_ref).distinct()))
    if _may_total(policy, actor, None):
        return units
    return {u for u in units if _may_total(policy, actor, u)}


def mark_units(policy: AccessMapPolicy, actor: Actor) -> set[str]:
    units = set(policy.session.scalars(select(AccessMapEntry.unit_ref).distinct()))
    return {
        u
        for u in units
        if _may(policy, actor, Action.APPROVE, KIND_RATING_UNIT_MARK, None, unit_ref=u)
    }


def detail_out(
    policy: AccessMapPolicy, actor: Actor, year: int, state: cycle.PersonState, rule: str
) -> RatingDetailOut:
    session = policy.session
    ref = state.person_ref
    found = cycle.criteria(session, year)
    locked = cycle.is_locked(session, year)
    open_year = not locked and cycle.window_open(session)
    year_released = cycle.released(session, year)
    stage = state.stage(year_released)
    board = cycle.Board(policy, year)
    step = cycle.change_step(policy, actor, year, state, board)
    sits = board.sits(state)
    actions: list[str] = []
    if step == "adjust":
        actions.append("propose_change")
    elif step:
        actions.append("give")
    if step in ("department", "unit") or (step == "elt" and not state.elt):
        actions.append("send_back")
    waiting_answer = service.waiting_consultation(session, state)
    if waiting_answer is not None and waiting_answer.manager_person_ref == actor.person_ref:
        actions.append("answer_consultation")
    may_assess = (
        open_year
        and state.rated
        and found is not None
        and _may(policy, actor, Action.CREATE, KIND_MANAGER_ASSESSMENT, ref)
    )
    if may_assess:
        actions.append("assess")
    has_manager = state.entry is not None and state.entry.manager_ref is not None
    if not locked and has_manager and _may(policy, actor, Action.EDIT, KIND_RATING_EXCLUSION, ref):
        actions.append("include" if state.excluded else "exclude")
    if leave.may_record(policy, actor, ref):
        actions.append("record_leave")
    opened = guardrails.pack_opened(session, year, ref, actor.person_ref)
    if step == "proposal" and not opened:
        actions.append("open_evidence")
    if (
        not locked
        and state.rating is not None
        and state.rated
        and guardrails.may_raise_concern(policy, actor, ref)
    ):
        actions.append("raise_concern")
    if state.rating is not None and step in guardrails.FLAG_CLOSING_STEPS:
        actions.append("close_flags")
    can_level = (
        open_year and state.rated and _may(policy, actor, Action.CREATE, KIND_RATING_KPI_LEVEL, ref)
    )
    dispute = disputes.of_rating(session, state.rating.id) if state.rating else None
    shown_dispute = (
        dispute if dispute and disputes.read_rule(policy, actor, ref, year) is not None else None
    )
    manager_assessment = (
        service.newest_assessment(session, year, ref, "manager")
        if _may(policy, actor, Action.READ, KIND_MANAGER_ASSESSMENT, ref, year=year)
        else None
    )
    ack = service.acknowledgement_of(session, state.rating)
    exclusion = state.exclusion
    entry = state.entry
    versions, code = shown(session, state, rule, year)
    line_only = rule == "rating_line" and not locked
    open_return = state.open_return
    return RatingDetailOut(
        plan_year=year,
        person=person_name(ref),
        unit_name=unit_name(entry.unit_ref) if entry else None,
        manager=_name_or_none(entry.manager_ref) if entry else None,
        department_head=_name_or_none(board.hod(ref)),
        stage=stage_shown(stage, line_only)[0],  # type: ignore[arg-type]
        stage_words=stage_shown(stage, line_only)[1],
        sits=sits,  # type: ignore[arg-type]
        sits_words=cycle.SITS_WORDS.get(sits) if sits else None,
        code=code,
        versions=versions_out(policy, versions),
        what=what_out(session, year, ref, can_level=can_level),
        criteria=criteria_out(found),
        self_assessment=assessment_out(
            service.newest_assessment(session, year, ref, "self"), found
        ),
        manager_assessment=assessment_out(manager_assessment, found),
        exclusion=ExclusionOut(
            reason=exclusion.reason, set_by=person_name(exclusion.set_by), set_at=exclusion.set_at
        )
        if exclusion
        else None,
        acknowledgement=AcknowledgementOut(
            acknowledged_at=ack.acknowledged_at, response=ack.response
        )
        if ack
        else None,
        dispute=dispute_out(policy, actor, year, ref, shown_dispute) if shown_dispute else None,
        handovers=[
            handover_out(policy, actor, h) for h in handover.for_person(policy, actor, year, ref)
        ],
        leave=[leave_out(policy, actor, row) for row in leave.for_person(session, ref, year)],
        seen_as=reading.RULE_WORDS.get(rule, rule),
        back_with_manager=send_back_out(open_return) if open_return else None,
        send_backs=[send_back_out(b) for b in reversed(state.send_backs)] if not line_only else [],
        consultation=consultation_out(session, state),
        adjustments=[
            adjustment_out(policy, actor, row, ref)
            for row in reversed(adjustments.of_rating(session, state.rating.id))
        ]
        if state.rating is not None and may_see_adjustments(policy, actor, ref)
        else [],
        scrutiny=scrutiny_out(policy, actor, state, locked)
        if state.rating is not None and rule != "rating_line"
        else [],
        concerns=concerns_out(policy, actor, state)
        if state.rating is not None and rule != "rating_line"
        else [],
        evidence_opened=opened,
        change_step=step,  # type: ignore[arg-type]
        allowed_actions=actions,
    )


def scrutiny_out(
    policy: AccessMapPolicy, actor: Actor, state: cycle.PersonState, locked: bool
) -> list[ScrutinyOut]:
    session = policy.session
    numbers = {v.id: v for v in state.versions}
    may = not locked and guardrails.may_acknowledge(policy, actor, state.person_ref)
    found = []
    for row in reversed(guardrails.scrutiny_of(session, state.rating.id)):  # type: ignore[union-attr]
        version = numbers.get(row.version_id) or session.get(RatingVersion, row.version_id)
        found.append(
            ScrutinyOut(
                id=row.id,
                version_no=version.version_no,  # type: ignore[union-attr]
                code=version.code,  # type: ignore[union-attr, arg-type]
                reasons=list(row.reasons),  # type: ignore[arg-type]
                reasons_words=[guardrails.SCRUTINY_WORDS[r] for r in row.reasons],
                raised_at=row.raised_at,
                acknowledged_by=_name_or_none(row.acknowledged_by),
                acknowledged_at=row.acknowledged_at,
                comment=row.comment,
                may_acknowledge=may and row.acknowledged_at is None,
            )
        )
    return found


def concerns_out(
    policy: AccessMapPolicy, actor: Actor, state: cycle.PersonState
) -> list[ConcernOut]:
    session = policy.session
    return [
        ConcernOut(
            id=row.id,
            raised_by=person_name(row.raised_by),
            raised_at=row.raised_at,
            raised_at_stage=row.raised_at_stage,  # type: ignore[arg-type]
            for_stage=row.for_stage,  # type: ignore[arg-type]
            for_stage_words=guardrails.CONCERN_STAGE_WORDS[row.for_stage],
            concern=row.concern,
            closed_by=_name_or_none(row.closed_by),
            closed_at=row.closed_at,
            close_note=row.close_note,
            may_close=row.closed_at is None
            and guardrails.may_close_concern(policy, actor, state.person_ref, row.for_stage),
        )
        for row in reversed(guardrails.concerns_of(session, state.rating.id))  # type: ignore[union-attr]
    ]


def mine_out(policy: AccessMapPolicy, actor: Actor, year: int) -> MyRatingOut:
    session = policy.session
    me = actor.person_ref
    state = cycle.state_of(session, year, me)
    found = cycle.criteria(session, year)
    shows = (
        state.rating is not None
        and state.rating.status in ("locked", "acknowledged")
        and cycle.released(session, year)
    )
    if shows:
        stage = "acknowledged" if state.rating.status == "acknowledged" else "released"  # type: ignore[union-attr]
    else:
        stage = "in_progress" if state.rated else "not_rated"
    actions: list[str] = []
    if (
        state.rated
        and found is not None
        and cycle.window_open(session)
        and not cycle.is_locked(session, year)
        and _may(policy, actor, Action.CREATE, KIND_SELF_ASSESSMENT, me)
    ):
        actions.append("self_assess")
    dispute = disputes.of_rating(session, state.rating.id) if shows else None  # type: ignore[union-attr]
    dispute_by = disputes.dispute_by(session, year) if shows else None
    if shows and state.rating.status == "locked":  # type: ignore[union-attr]
        actions.append("acknowledge")
    if shows and dispute is None and dispute_by is not None and cycle.today() <= dispute_by:
        actions.append("dispute")
    dispute_shape = dispute_out(policy, actor, year, me, dispute) if dispute else None
    ack = service.acknowledgement_of(session, state.rating) if shows else None
    return MyRatingOut(
        plan_year=year,
        stage=stage,  # type: ignore[arg-type]
        criteria=criteria_out(found),
        self_assessment=assessment_out(service.newest_assessment(session, year, me, "self"), found),
        code=_code(state) if shows else None,
        versions=versions_out(policy, state.versions) if shows else [],
        what_score=_pct(_score_of(policy, state.rating.locked_what_calculation_id))  # type: ignore[union-attr]
        if shows
        else None,
        manager_assessment=assessment_out(
            service.newest_assessment(session, year, me, "manager"), found
        )
        if shows
        else None,
        handovers=[
            handover_out(policy, actor, h) for h in handover.for_person(policy, actor, year, me)
        ]
        if shows
        else [],
        leave=[leave_out(policy, actor, row) for row in leave.for_person(session, me, year)]
        if shows
        else [],
        acknowledgement=AcknowledgementOut(
            acknowledged_at=ack.acknowledged_at, response=ack.response
        )
        if ack
        else None,
        dispute=dispute_shape,
        dispute_by=dispute_by,
        allowed_actions=actions,
    )


def department_out(
    policy: AccessMapPolicy, actor: Actor, board: cycle.Board, locked: bool
) -> DepartmentOut | None:
    me = actor.person_ref
    people = board.department(me)
    if not people:
        return None
    marks = cycle.department_marks(policy.session, board.year).get(me, [])
    ready = service.department_readiness(board, me)
    waiting_answers = service.waiting_consultations(policy.session, people)
    allowed = _may_mark_department(policy, actor)
    where = [board.sits(p) for p in people]
    return DepartmentOut(
        head=person_name(me),
        rated=len(people),
        waiting=sum(1 for w in where if w == cycle.SITS_PROPOSAL),
        at_department=sum(1 for w in where if w == cycle.SITS_DEPARTMENT),
        approved=sum(
            1 for w in where if w not in (cycle.SITS_PROPOSAL, cycle.SITS_DEPARTMENT, None)
        ),
        consultations_waiting=len(waiting_answers),
        last_marked_at=marks[0].marked_at if marks else None,
        can_mark=allowed and not locked and ready.ready and not waiting_answers,
    )


def _may_mark_department(policy: AccessMapPolicy, actor: Actor) -> bool:
    found = Resource(
        DataClass.RATINGS,
        subject_person_ref=None,
        unit_ref=None,
        kind=KIND_RATING_DEPARTMENT_MARK,
        author_person_ref=actor.person_ref,
    )
    return policy.check(actor, Action.APPROVE, found).allowed


def cycle_out(policy: AccessMapPolicy, actor: Actor, year: int) -> RatingCycle:
    session = policy.session
    board = cycle.Board(policy, year)
    counted = counted_units(policy, actor)
    markable = mark_units(policy, actor)
    marks = cycle.unit_marks(session, year)
    locked = board.locked
    units = []
    for unit in sorted(counted | markable, key=lambda u: (unit_name(u) or u).casefold()):
        people = board.unit(unit)
        if not people:
            continue
        last = marks.get(unit, [None])[0]
        readiness = service.unit_readiness(board, unit) if unit in markable else None
        where = [board.sits(p) for p in people]
        units.append(
            UnitOut(
                unit_ref=unit,
                unit_name=unit_name(unit),
                rated=len(people),
                waiting=sum(1 for w in where if w in (cycle.SITS_PROPOSAL, cycle.SITS_DEPARTMENT)),
                proposed=sum(1 for w in where if w == cycle.SITS_UNIT),
                calibrated=sum(
                    1
                    for w in where
                    if w not in (cycle.SITS_PROPOSAL, cycle.SITS_DEPARTMENT, cycle.SITS_UNIT, None)
                ),
                last_marked_at=last.marked_at if last else None,
                last_marked_by=person_name(last.marked_by) if last else None,
                can_mark=not locked and readiness is not None and readiness.ready,
            )
        )
    totals = []
    for unit, counter in sorted(
        service.totals(session, year, counted).items(),
        key=lambda item: (unit_name(item[0]) or item[0]).casefold(),
    ):
        totals.append(
            RatingTotalOut(
                unit_name=unit_name(unit),
                ee=counter["EE"],
                me=counter["ME"],
                ni=counter["NI"],
                u=counter["U"],
                none=counter["none"],
            )
        )
    sign_off = _may(policy, actor, Action.APPROVE, KIND_RATING_SIGN_OFF, None)
    lock_mark = _may(policy, actor, Action.APPROVE, KIND_RATING_YEAR, None)
    elt = service.elt_readiness(board)
    waiting_adjustments = len(adjustments.waiting(session, year))
    lock_ready = service.lock_readiness(board)
    department = department_out(policy, actor, board, locked)
    return RatingCycle(
        plan_year=year,
        departments=[department] if department else [],
        units=units,
        totals=totals,
        elt_marks=[s for s in (step_out(r) for r in cycle.elt_marks(session, year)) if s],
        locked=step_out(cycle.lock_row(session, year)),
        can_mark_elt=sign_off and not locked and elt.ready and not waiting_adjustments,
        elt_waiting=len(elt.waiting),
        adjustments_waiting=waiting_adjustments,
        can_lock=lock_mark and not locked and lock_ready.ready,
        lock_waiting=len(lock_ready.waiting),
        time_boxes=[time_box_out(policy, c) for c in timeboxes.visible(policy, actor, year)],
    )


def time_box_out(policy: AccessMapPolicy, clock: timeboxes.Clock) -> TimeBoxOut:
    if clock.stage == "S1":
        scope = f"{person_name(clock.scope).display_name}'s team"
    elif clock.stage == "S2":
        scope = f"{person_name(clock.scope).display_name}'s department"
    elif clock.stage == "S3":
        scope = unit_name(clock.scope) or clock.scope
    elif clock.stage == "S8":
        scope = f"{person_name(clock.scope).display_name}'s dispute"
    else:
        scope = "Everyone rated"
    return TimeBoxOut(
        stage=clock.stage,  # type: ignore[arg-type]
        stage_words=timeboxes.STAGE_WORDS[clock.stage],
        scope_words=scope,
        owners=[person_name(r) for r in clock.owners],
        next_level=[person_name(r) for r in clock.next_level],
        working_days=timeboxes.days(policy.session, clock.stage),
        started_on=clock.started_on,
        due_on=clock.due_on,
        escalate_on=clock.escalate_on,
        waiting=clock.waiting,
        state=clock.state(cycle.today()),  # type: ignore[arg-type]
    )


def waiting_out(policy: AccessMapPolicy, actor: Actor, year: int) -> WaitingOut:
    """What waits for this person in the year's ratings (A-313 to A-316)."""
    session = policy.session
    me = actor.person_ref
    consultations = sum(
        1
        for s in cycle.states(session, year).values()
        if (w := service.waiting_consultation(session, s)) is not None
        and w.manager_person_ref == me
    )
    rows = adjustments.waiting(session, year)
    to_answer = sum(1 for a in rows if a.status == "open" and a.cxo_person_ref == me)
    to_rule = sum(1 for a in rows if a.status == "referred") if Role.GROUP_CEO in actor.roles else 0
    board = cycle.Board(policy, year)
    returned = 0
    for state in board.states.values():
        back = state.open_return
        if back is not None and state.entry is not None and state.entry.manager_ref == me:
            returned += 1
    guarded = guardrails.waiting_for(policy, actor, year)
    cases = [
        dispute_out(policy, actor, year, ref, found, rule).allowed_actions
        for ref, found, rule in disputes.visible(policy, actor, year)
    ]
    return WaitingOut(
        consultations=consultations,
        adjustments_to_answer=to_answer,
        adjustments_to_rule=to_rule,
        sent_back=returned,
        acknowledgements=guarded.acknowledgements,
        concerns_to_close=guarded.concerns,
        flags_to_close=guarded.flags,
        panels_to_appoint=sum("appoint_panel" in a for a in cases),
        statements_to_give=sum("give_statement" in a for a in cases),
        outcomes_to_record=sum("decide" in a for a in cases),
    )


# ---- the destination ------------------------------------------------------------------


@router.get("", operation_id="getRatingsOverview")
def get_overview(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    year: Annotated[int | None, Query(ge=2020, le=2100)] = None,
) -> RatingsOverview:
    """Which parts of Ratings this person may use, and where the year stands."""
    session = policy.session
    year = year or cycle.default_year(session)
    window = runtime_settings.get(session, "rating_window")
    found = plan_years.find(session, year)
    dates = release.dates(session, year) if found else None
    others = policy.people_in(policy.visible(actor, DataClass.RATINGS)) - {actor.person_ref}
    return RatingsOverview(
        plan_year=year,
        years=sorted({py.year for py in plan_years.all_years(session)} | {year}, reverse=True),
        set_up=found is not None,
        window=Window(opens=window.opens, closes=window.closes) if window else None,
        window_open=cycle.window_open(session),
        criteria_set=found is not None and cycle.criteria(session, year) is not None,
        slider_set=found is not None and what.rule_versions(session, year) is not None,
        locked=cycle.is_locked(session, year),
        released=cycle.released(session, year),
        release_on=dates.ratings.release_on if dates and dates.ratings else None,
        dispute_days=int(runtime_settings.get(session, "rating_dispute_working_days")),
        comment_min_chars=service.comment_min(session),
        rated=cycle.state_of(session, year, actor.person_ref).rated,
        sees_people=bool(others),
        sees_cycle=bool(
            counted_units(policy, actor)
            or mark_units(policy, actor)
            or policy.department_of(actor.person_ref)
        ),
        sees_disputes=found is not None
        and (
            disputes.may_read_summary(policy, actor) or bool(disputes.visible(policy, actor, year))
        ),
        sees_calibration=found is not None and bool(policy.calibration_units(actor)),
        sees_fairness=found is not None
        and (fairness.may_read(policy, actor) or bool(fairness.live_scopes(policy, actor))),
        handovers_to_write=[
            handover_out(policy, actor, h) for h in handover.to_write(session, actor, year)
        ],
        waiting=waiting_out(policy, actor, year)
        if found is not None
        else WaitingOut(
            consultations=0,
            adjustments_to_answer=0,
            adjustments_to_rule=0,
            sent_back=0,
            acknowledgements=0,
            concerns_to_close=0,
            flags_to_close=0,
            panels_to_appoint=0,
            statements_to_give=0,
            outcomes_to_record=0,
        ),
    )


@router.get("/{plan_year}/mine", operation_id="getMyRating")
def get_mine(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> MyRatingOut:
    """The caller's own: their self-assessment always; the rating, its "what"
    score, the manager's assessment and notes only after the release."""
    cycle.plan_year_row(policy.session, plan_year)
    return mine_out(policy, actor, plan_year)


@router.put("/{plan_year}/mine/self-assessment", operation_id="saveSelfAssessment")
def save_self_assessment(
    plan_year: Year,
    body: AssessmentIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> MyRatingOut:
    """The person's "how", a level and a comment per criterion (A-191)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.save_self(
        policy,
        actor,
        year=plan_year,
        answers=[service.Answer(a.criterion, a.level, a.comment) for a in body.answers],
    )
    return idem.done(200, mine_out(policy, actor, plan_year))  # type: ignore[return-value]


@router.post("/{plan_year}/mine/acknowledge", operation_id="acknowledgeRating")
def acknowledge_rating(
    plan_year: Year,
    body: AcknowledgeIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> MyRatingOut:
    """Acknowledge one's released rating, with a response if wished (A-196)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.acknowledge(policy, actor, year=plan_year, response=body.response)
    return idem.done(200, mine_out(policy, actor, plan_year))  # type: ignore[return-value]


@router.post("/{plan_year}/mine/dispute", operation_id="disputeRating")
def dispute_rating(
    plan_year: Year,
    body: DisputeIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> MyRatingOut:
    """Dispute one's released rating within the working days set (A-197)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    disputes.raise_dispute(policy, actor, year=plan_year, reason=body.reason)
    return idem.done(200, mine_out(policy, actor, plan_year))  # type: ignore[return-value]


# ---- other people's ratings -----------------------------------------------------------


@router.get("/{plan_year}/people", operation_id="listRatings")
def list_ratings(
    plan_year: Year,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> RatingPeople:
    """Everyone whose rating the caller may see (section 12), each look logged."""
    session = policy.session
    cycle.plan_year_row(session, plan_year)
    year_released = cycle.released(session, plan_year)
    rows = reading.people(policy, actor, plan_year, request.url.path)
    out = []
    locked = cycle.is_locked(session, plan_year)
    for row in rows:
        state = row.state
        stage = state.stage(year_released)
        versions, code = shown(session, state, row.rule, plan_year)
        current = versions[-1] if versions else None
        entry = state.entry
        stage, words = stage_shown(stage, row.rule == "rating_line" and not locked)
        out.append(
            RatingRowOut(
                person=person_name(state.person_ref),
                unit_name=unit_name(entry.unit_ref) if entry else None,
                manager=_name_or_none(entry.manager_ref) if entry else None,
                stage=stage,  # type: ignore[arg-type]
                stage_words=words,
                code=code,
                what_score=_pct(_score_of(policy, current.what_calculation_id))
                if current
                else None,
                open_dispute=state.rating is not None
                and disputes.is_open(session, plan_year, state.person_ref),
                seen_as=reading.RULE_WORDS.get(row.rule, row.rule),
            )
        )
    out.sort(key=lambda r: r.person.display_name.casefold())
    return RatingPeople(plan_year=plan_year, people=out)


@router.get("/{plan_year}/people/{person_ref}", operation_id="getRating")
def get_rating(
    plan_year: Year,
    person_ref: str,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> RatingDetailOut:
    """One person's rating: 404 unless the caller may see it; the look is logged."""
    state, allowed = reading.one(policy, actor, person_ref, plan_year, request.url.path)
    return detail_out(policy, actor, plan_year, state, allowed.reason)


def _detail_after(policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str, page: str):  # noqa: ANN202
    state, allowed = reading.one(policy, actor, person_ref, year, page)
    return detail_out(policy, actor, year, state, allowed.reason)


@router.post(
    "/{plan_year}/people/{person_ref}/versions", operation_id="giveRating", status_code=201
)
def give_rating(
    plan_year: Year,
    person_ref: str,
    body: GiveIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """Propose a rating, or change one in the step the caller may act in,
    with a reason code and a comment (A-313, A-316)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.give(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        code=body.code,
        reason=body.reason,
        reason_code=body.reason_code,
    )
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(201, out)  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/evidence/opened",
    operation_id="openEvidencePack",
    status_code=201,
)
def open_evidence_pack(
    plan_year: Year,
    person_ref: str,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """Record that the caller opened the person's evidence pack: a proposal
    waits for it (the matrix's P1, plan R3-2D slice 2)."""
    if (replay := idem.begin({"plan_year": plan_year, "person": person_ref})) is not None:
        return replay  # type: ignore[return-value]
    guardrails.open_pack(policy, actor, plan_year, person_ref)
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(201, out)  # type: ignore[return-value]


@router.post(
    "/{plan_year}/scrutiny/{scrutiny_id}/acknowledge", operation_id="acknowledgeRatingChange"
)
def acknowledge_rating_change(
    plan_year: Year,
    scrutiny_id: uuid.UUID,
    body: AcknowledgeChangeIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The HRBP covering the person acknowledges a change that needs it
    (8c); they cannot refuse it."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = guardrails.acknowledge(
        policy, actor, year=plan_year, scrutiny_id=scrutiny_id, comment=body.comment
    )
    person = policy.session.get(Rating, row.rating_id).person_ref  # type: ignore[union-attr]
    out = _detail_after(policy, actor, plan_year, person, request.url.path)
    return idem.done(200, out)  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/concerns",
    operation_id="raiseRatingConcern",
    status_code=201,
)
def raise_rating_concern(
    plan_year: Year,
    person_ref: str,
    body: ConcernIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The HRBP covering the person records a concern; it travels to the
    next stage, whose owner closes it with a note (8d)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    guardrails.raise_concern(
        policy, actor, year=plan_year, person_ref=person_ref, concern=body.concern
    )
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(201, out)  # type: ignore[return-value]


@router.post("/{plan_year}/concerns/{concern_id}/close", operation_id="closeRatingConcern")
def close_rating_concern(
    plan_year: Year,
    concern_id: uuid.UUID,
    body: CloseConcernIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The owner of the stage the concern travelled to closes it with a note."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = guardrails.close_concern(
        policy, actor, year=plan_year, concern_id=concern_id, note=body.note
    )
    person = policy.session.get(Rating, row.rating_id).person_ref  # type: ignore[union-attr]
    out = _detail_after(policy, actor, plan_year, person, request.url.path)
    return idem.done(200, out)  # type: ignore[return-value]


@router.post("/{plan_year}/flags/{flag_id}/close", operation_id="closeRatingFlag")
def close_rating_flag(
    plan_year: Year,
    flag_id: uuid.UUID,
    body: CloseFlagIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """Whoever holds the rating's stage closes one of its flags: acted on, or
    dismissed, with one line (slice 2)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = guardrails.close_flag(
        policy, actor, year=plan_year, flag_id=flag_id, outcome=body.outcome, note=body.note
    )
    person = policy.session.get(Rating, row.rating_id).person_ref  # type: ignore[union-attr]
    out = _detail_after(policy, actor, plan_year, person, request.url.path)
    return idem.done(200, out)  # type: ignore[return-value]


@router.get("/{plan_year}/guardrails/waiting", operation_id="listGuardrailsWaiting")
def list_guardrails_waiting(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> GuardrailsWaiting:
    """The open flags on the ratings whose stage the caller holds, the
    changes they acknowledge and the concerns they close (slice 2); each is
    closed on its own route."""
    cycle.plan_year_row(policy.session, plan_year)
    return GuardrailsWaiting(
        plan_year=plan_year,
        acknowledgements=[
            WaitingAcknowledgementOut(
                id=row.id,
                person=person_name(ref),
                version_no=version.version_no,
                code=version.code,  # type: ignore[arg-type]
                reasons=list(row.reasons),  # type: ignore[arg-type]
                reasons_words=[guardrails.SCRUTINY_WORDS[r] for r in row.reasons],
                raised_at=row.raised_at,
            )
            for row, version, ref in guardrails.acknowledgements_waiting(policy, actor, plan_year)
        ],
        concerns=[
            WaitingConcernOut(
                id=row.id,
                person=person_name(ref),
                raised_by=person_name(row.raised_by),
                raised_at=row.raised_at,
                for_stage=row.for_stage,  # type: ignore[arg-type]
                for_stage_words=guardrails.CONCERN_STAGE_WORDS[row.for_stage],
                concern=row.concern,
            )
            for row, ref in guardrails.concerns_waiting(policy, actor, plan_year)
        ],
        flags=[
            WaitingFlagOut(
                id=row.id,
                person=person_name(ref),
                kind=row.kind,  # type: ignore[arg-type]
                kind_words=guardrails.FLAG_KIND_WORDS[row.kind],
                words=row.words,
                raised_at=row.raised_at,
            )
            for row, ref in guardrails.flags_waiting(policy, actor, plan_year)
        ],
    )


@router.get("/{plan_year}/guardrails/report", operation_id="getRatingGuardrailReport")
def get_guardrail_report(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> GuardrailReport:
    """The CPO's reports: flags closed per person with the dismissal rate,
    and once the year is locked the changes coded DIST per unit."""
    found = guardrails.report(policy, actor, plan_year)
    return GuardrailReport(
        plan_year=found.plan_year,
        locked=found.locked,
        closers=[
            GuardrailCloserOut(
                person=person_name(c.person_ref),
                acted_on=c.acted_on,
                dismissed=c.dismissed,
                dismissed_percent=c.dismissed_percent,
            )
            for c in found.closers
        ],
        dist_by_unit=[
            GuardrailDistOut(unit_ref=u, unit_name=unit_name(u), dist=d, changes=n)
            for u, d, n in found.dist_by_unit
        ],
    )


@router.post(
    "/{plan_year}/people/{person_ref}/send-back", operation_id="sendRatingBack", status_code=201
)
def send_rating_back(
    plan_year: Year,
    person_ref: str,
    body: SendBackIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """Return the rating to the stage below, with a comment (A-316)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.send_back(policy, actor, year=plan_year, person_ref=person_ref, text=body.comment)
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(201, out)  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/consultation", operation_id="answerRatingConsultation"
)
def answer_consultation(
    plan_year: Year,
    person_ref: str,
    body: ConsultationIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The manager agrees or not with the HOD's newest change (A-316)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.answer_consultation(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        agree=body.agree,
        text=body.comment,
    )
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(200, out)  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/adjustments",
    operation_id="proposeRatingChange",
    status_code=201,
)
def propose_change(
    plan_year: Year,
    person_ref: str,
    body: AdjustmentIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The CPO proposes a change at the leadership table (A-314)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    adjustments.propose(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        code=body.code,
        reason_code=body.reason_code,
        text=body.comment,
    )
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(201, out)  # type: ignore[return-value]


def _adjustments_for(policy: AccessMapPolicy, actor: Actor, year: int) -> AdjustmentList:
    from app.ratings.models import Rating

    session = policy.session
    rows = []
    for row in session.scalars(
        select(RatingAdjustment)
        .join(Rating, Rating.id == RatingAdjustment.rating_id)
        .where(Rating.plan_year == year)
        .order_by(RatingAdjustment.proposed_at.desc())
    ):
        rating = session.get(Rating, row.rating_id)
        if rating is None or not may_see_adjustments(policy, actor, rating.person_ref):
            continue
        rows.append(adjustment_out(policy, actor, row, rating.person_ref))
    return AdjustmentList(plan_year=year, adjustments=rows)


@router.get("/{plan_year}/adjustments", operation_id="listRatingAdjustments")
def list_adjustments(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> AdjustmentList:
    """The CPO's proposed changes the caller may see: all of them for the CPO
    and the Group CEO, their unit's for a unit CXO (A-314). Newest first."""
    cycle.plan_year_row(policy.session, plan_year)
    return _adjustments_for(policy, actor, plan_year)


@router.post(
    "/{plan_year}/adjustments/{adjustment_id}/answer", operation_id="answerRatingAdjustment"
)
def answer_adjustment(
    plan_year: Year,
    adjustment_id: uuid.UUID,
    body: AdjustmentAnswerIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> AdjustmentList:
    """The unit CXO agrees (the change is made) or not (the Group CEO rules)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    adjustments.answer(
        policy, actor, adjustment_id=adjustment_id, agree=body.agree, text=body.comment
    )
    return idem.done(200, _adjustments_for(policy, actor, plan_year))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/adjustments/{adjustment_id}/ruling", operation_id="ruleOnRatingAdjustment"
)
def rule_on_adjustment(
    plan_year: Year,
    adjustment_id: uuid.UUID,
    body: AdjustmentRulingIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> AdjustmentList:
    """The Group CEO upholds or declines a referred change; the ruling is final."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    adjustments.rule(
        policy, actor, adjustment_id=adjustment_id, uphold=body.uphold, text=body.comment
    )
    return idem.done(200, _adjustments_for(policy, actor, plan_year))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/adjustments/{adjustment_id}/withdraw", operation_id="withdrawRatingAdjustment"
)
def withdraw_adjustment(
    plan_year: Year,
    adjustment_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> AdjustmentList:
    """The CPO takes back a proposed change that waits."""
    if (replay := idem.begin({"id": str(adjustment_id)})) is not None:
        return replay  # type: ignore[return-value]
    adjustments.withdraw(policy, actor, adjustment_id=adjustment_id)
    return idem.done(200, _adjustments_for(policy, actor, plan_year))  # type: ignore[return-value]


@router.put(
    "/{plan_year}/people/{person_ref}/manager-assessment", operation_id="saveManagerAssessment"
)
def save_manager_assessment(
    plan_year: Year,
    person_ref: str,
    body: AssessmentIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The manager's "how", a level and a comment per criterion (A-191)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.save_manager(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        answers=[service.Answer(a.criterion, a.level, a.comment) for a in body.answers],
    )
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(200, out)  # type: ignore[return-value]


@router.put(
    "/{plan_year}/people/{person_ref}/kpi-levels/{kpi_id}", operation_id="setRatingKpiLevel"
)
def set_kpi_level(
    plan_year: Year,
    person_ref: str,
    kpi_id: uuid.UUID,
    body: LevelIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The manager's level for a qualitative KPI, with a reason (A-190)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.set_level(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        kpi_id=kpi_id,
        level=body.level,
        reason=body.reason,
    )
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(200, out)  # type: ignore[return-value]


@router.post("/{plan_year}/people/{person_ref}/exclusion", operation_id="setRatingExclusion")
def set_exclusion(
    plan_year: Year,
    person_ref: str,
    body: ExclusionIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingDetailOut:
    """The HRBP marks a person not rated this year, or undoes it (A-193)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.set_exclusion(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        excluded=body.excluded,
        reason=body.reason,
    )
    out = _detail_after(policy, actor, plan_year, person_ref, request.url.path)
    return idem.done(200, out)  # type: ignore[return-value]


# ---- the cycle: unit and ELT calibration, the lock ------------------------------------------


@router.get("/{plan_year}/cycle", operation_id="getRatingCycle")
def get_cycle(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> RatingCycle:
    """Where each unit stands, the counts by rating (never a name) and the marks."""
    cycle.plan_year_row(policy.session, plan_year)
    return cycle_out(policy, actor, plan_year)


@router.post("/{plan_year}/department/calibrate", operation_id="markDepartmentCalibrated")
def mark_department(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingCycle:
    """The HOD approves their department once everyone in it has a proposal
    and no change waits for its manager's answer (A-313, A-316)."""
    if (replay := idem.begin({"plan_year": plan_year})) is not None:
        return replay  # type: ignore[return-value]
    service.mark_department(policy, actor, year=plan_year)
    return idem.done(200, cycle_out(policy, actor, plan_year))  # type: ignore[return-value]


@router.post("/{plan_year}/units/{unit_ref}/calibrate", operation_id="markUnitCalibrated")
def mark_unit(
    plan_year: Year,
    unit_ref: str,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingCycle:
    """The unit CXO approves the division once nobody in it waits for their
    manager or HOD (A-313)."""
    if (replay := idem.begin({"unit": unit_ref})) is not None:
        return replay  # type: ignore[return-value]
    service.mark_unit(policy, actor, year=plan_year, unit_ref=unit_ref)
    return idem.done(200, cycle_out(policy, actor, plan_year))  # type: ignore[return-value]


@router.post("/{plan_year}/elt-calibrate", operation_id="markEltCalibrated")
def mark_elt(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingCycle:
    """The Group CEO signs off the leadership table once every rating is at
    it and no change the CPO proposed waits (A-314)."""
    if (replay := idem.begin({"plan_year": plan_year})) is not None:
        return replay  # type: ignore[return-value]
    service.mark_elt(policy, actor, year=plan_year)
    return idem.done(200, cycle_out(policy, actor, plan_year))  # type: ignore[return-value]


@router.post("/{plan_year}/lock", operation_id="lockRatings")
def lock_ratings(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingCycle:
    """The CPO locks the year's ratings after the Group CEO's sign-off, once;
    there is no unlock (A-195, A-313)."""
    if (replay := idem.begin({"plan_year": plan_year})) is not None:
        return replay  # type: ignore[return-value]
    service.lock(policy, actor, year=plan_year)
    return idem.done(200, cycle_out(policy, actor, plan_year))  # type: ignore[return-value]


# ---- disputes (A-197, A-321, A-322) ---------------------------------------------------------


@router.get("/{plan_year}/disputes", operation_id="listRatingDisputes")
def list_disputes(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> DisputeList:
    """Disputes the caller may read, newest first (the CPO, the Group CEO for
    a head of department or above, the panel, the head of department and
    unit CXO above the person, the manager's statement-only view), and the
    year's totals for the People Committee, the CPO and the Group CEO."""
    session = policy.session
    cycle.plan_year_row(session, plan_year)
    found = (
        disputes.summary(session, plan_year) if disputes.may_read_summary(policy, actor) else None
    )
    return DisputeList(
        plan_year=plan_year,
        disputes=[
            dispute_out(policy, actor, plan_year, ref, d, rule)
            for ref, d, rule in disputes.visible(policy, actor, plan_year)
        ],
        summary=DisputeSummaryOut(**found.__dict__) if found else None,
    )


def _dispute_of(policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str) -> RatingDispute:
    state = cycle.state_of(policy.session, year, person_ref)
    found = disputes.of_rating(policy.session, state.rating.id) if state.rating else None
    if found is None or disputes.read_rule(policy, actor, person_ref, year) is None:
        raise ProblemError(404, "not_found")
    return found


@router.get(
    "/{plan_year}/people/{person_ref}/dispute/panel-candidates",
    operation_id="listRatingDisputePanelCandidates",
)
def panel_candidates(
    plan_year: Year,
    person_ref: str,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PanelCandidatesOut:
    """Who may sit on the person's panel (A-322), for the CPO."""
    found = _dispute_of(policy, actor, plan_year, person_ref)
    if not disputes.may(
        policy, actor, Action.APPROVE, KIND_RATING_DISPUTE_PANEL, person_ref, plan_year
    ):
        raise ProblemError(403, "forbidden", "The CPO appoints the panel.")
    if found.status not in ("raised", "escalated"):
        raise ProblemError(409, "invalid_transition", "This dispute has a panel already.")
    state = cycle.state_of(policy.session, plan_year, person_ref)
    people = disputes.candidates(policy, state)
    return PanelCandidatesOut(
        hrbps=[person_name(ref) for ref in people.hrbps],
        leaders=[person_name(ref) for ref in people.leaders],
    )


@router.post(
    "/{plan_year}/people/{person_ref}/dispute/panel", operation_id="appointRatingDisputePanel"
)
def appoint_panel(
    plan_year: Year,
    person_ref: str,
    body: PanelIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> DisputeOut:
    """The CPO appoints the panel: an HRBP and a senior leader (A-321, A-322)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = disputes.appoint_panel(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        hrbp_ref=body.hrbp_ref,
        leader_ref=body.leader_ref,
    )
    out = dispute_out(policy, actor, plan_year, person_ref, found)
    return idem.done(200, out)  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/dispute/statement",
    operation_id="giveRatingDisputeStatement",
)
def give_statement(
    plan_year: Year,
    person_ref: str,
    body: StatementIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> DisputeOut:
    """The manager's statement for the panel, given once."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = disputes.give_statement(
        policy, actor, year=plan_year, person_ref=person_ref, statement=body.statement
    )
    out = dispute_out(policy, actor, plan_year, person_ref, found)
    return idem.done(200, out)  # type: ignore[return-value]


@router.post("/{plan_year}/people/{person_ref}/dispute/decide", operation_id="decideRatingDispute")
def decide_dispute(
    plan_year: Year,
    person_ref: str,
    body: DecisionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> DisputeOut:
    """The outcome, final: the panel's HRBP records it, naming the senior
    leader; the Group CEO decides for a head of department or above (A-321)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = disputes.decide(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        outcome=body.outcome,
        code=body.code,
        reason=body.reason,
    )
    out = dispute_out(policy, actor, plan_year, person_ref, found)
    return idem.done(200, out)  # type: ignore[return-value]


# ---- hand-over notes (A-198) and leave (A-199) ---------------------------------------------


@router.put("/handovers/{handover_id}", operation_id="writeRatingHandover")
def write_handover(
    handover_id: uuid.UUID,
    body: HandoverIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> HandoverOut:
    """The old manager writes or edits the note, until the lock."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = handover.write(policy, actor, handover_id, body.note)
    return idem.done(200, handover_out(policy, actor, found))  # type: ignore[return-value]


@router.post("/leave", operation_id="recordRatingLeave", status_code=201)
def record_leave(
    body: LeaveIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingLeaveOut:
    """The HRBP records a period of long leave; no rule acts on it (D-G)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = leave.record(
        policy,
        actor,
        person_ref=body.person_ref,
        kind=body.kind,
        starts_on=body.starts_on,
        ends_on=body.ends_on,
        note=body.note,
    )
    return idem.done(201, leave_out(policy, actor, found))  # type: ignore[return-value]


@router.post("/leave/{leave_id}/withdraw", operation_id="withdrawRatingLeave")
def withdraw_leave(
    leave_id: uuid.UUID,
    body: WithdrawIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RatingLeaveOut:
    """Withdraw a leave record entered in error, with a reason; it is kept."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = leave.withdraw(policy, actor, leave_id, body.reason)
    return idem.done(200, leave_out(policy, actor, found))  # type: ignore[return-value]
