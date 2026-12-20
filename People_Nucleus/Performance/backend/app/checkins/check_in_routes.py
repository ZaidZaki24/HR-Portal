"""Check-in resources (docs/api_contract.md, "Check-ins"; plan R2-2B).

Who may do what is the access policy's; anything the caller may not see
answers 404. `allowed_actions` says what the caller may do next, so the
browser never decides. Every write needs an Idempotency-Key (T-14). The
Feedback Agent's slots and summary draft are here too (plan R2-2C).
"""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select

from app.agents import feedback_agent
from app.agents.routes import AgentConfidence, OutcomeOut, Source
from app.checkins import check_ins, transcripts
from app.checkins.models import CheckIn, CheckInSummary, CheckInSummaryKpi, Transcript
from app.goals import kpis as kpi_service
from app.goals.models import Kpi
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.units import PersonName, person_name

router = APIRouter(prefix="/perf/check-ins", tags=["check-ins"])

Status = Literal["proposed", "scheduled", "held", "summarised", "confirmed"]
Mode = Literal["notes_only", "record"]
TEXT_MAX = 4000
LongText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TEXT_MAX)
]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
PersonRefText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
]


class KpiRef(BaseModel):
    id: uuid.UUID
    name: str


class ActionOut(BaseModel):
    text: str
    owner: PersonName
    due_date: date | None


class DisagreementOut(BaseModel):
    person: PersonName
    words: str


class ResponseOut(BaseModel):
    kind: Literal["confirm", "comment"]
    comment: str | None
    at: datetime


class SummaryOut(BaseModel):
    version_no: int
    went_well: str
    to_improve: str
    actions: list[ActionOut]
    disagreements: list[DisagreementOut]
    kpis: list[KpiRef]
    from_agent: bool
    sent_by: PersonName
    sent_at: datetime
    responses: list[ResponseOut]


class ConsentOut(BaseModel):
    employee: bool
    manager: bool


class RecordingOut(BaseModel):
    allowed: bool  # the checkin_recording_allowed setting (D-J)
    consent: ConsentOut
    on: bool


class AtRiskKpi(BaseModel):
    id: uuid.UUID
    name: str
    confidence: Literal["at_risk", "off_track"]


class AgendaOut(BaseModel):
    """Built by written rules (A-61)."""

    kpis_at_risk: list[AtRiskKpi]
    feedback_since_last: int
    open_actions: list[ActionOut]


class CheckInOut(BaseModel):
    id: uuid.UUID
    employee: PersonName
    manager: PersonName
    status: Status
    starts_at: datetime
    ends_at: datetime
    mode: Mode | None
    join_url: str | None
    recording: RecordingOut
    agenda: AgendaOut | None
    summary: SummaryOut | None
    earlier_summaries: list[SummaryOut]
    has_transcript: bool
    # The day the employee is asked to confirm or comment by (P-04); null when nothing is waiting.
    confirm_by: date | None
    unconfirmed_at_year_end: bool
    allowed_actions: list[str]


class CheckInList(BaseModel):
    check_ins: list[CheckInOut]


class BookCheckIn(BaseModel):
    employee_ref: PersonRefText
    starts_at: datetime
    ends_at: datetime


class Reschedule(BaseModel):
    starts_at: datetime
    ends_at: datetime


class SetMode(BaseModel):
    mode: Mode


class ConsentTap(BaseModel):
    give: bool


class ActionIn(BaseModel):
    text: ShortText
    owner_person_ref: PersonRefText
    due_date: date | None = None


class DisagreementIn(BaseModel):
    person_ref: PersonRefText
    words: LongText


class SummaryIn(BaseModel):
    went_well: LongText
    to_improve: LongText
    actions: list[ActionIn] = Field(default_factory=list, max_length=20)
    disagreements: list[DisagreementIn] = Field(default_factory=list, max_length=20)
    kpi_ids: list[uuid.UUID] = Field(default_factory=list, max_length=40)
    agent_suggestion_id: uuid.UUID | None = None


class SlotsIn(BaseModel):
    employee_ref: PersonRefText
    # The first day to look at; days already past are skipped.
    from_day: date


class SlotOut(BaseModel):
    starts_at: datetime
    ends_at: datetime


class SlotsOut(BaseModel):
    """The Feedback Agent's suggested times (A-73). `available` false: it is
    off, could not answer, or a calendar could not be read; `message` says
    which, and the manager picks a time by hand (A-74)."""

    available: bool
    message: str | None
    slots: list[SlotOut]
    sources: list[Source]
    confidence: AgentConfidence | None
    provider: str | None
    suggestion_id: uuid.UUID | None


class DraftActionOut(BaseModel):
    text: str
    owner: PersonName
    due_date: date | None


class SummaryDraftOut(BaseModel):
    """The Feedback Agent's draft of a summary, for the organiser to check,
    change and send. Nothing is sent until they send it."""

    suggestion_id: uuid.UUID
    went_well: str
    to_improve: str
    actions: list[DraftActionOut]
    disagreements: list[DisagreementOut]
    sources: list[Source]
    # Why parts of the answer were left out, in words (A-68).
    left_out: list[str]
    confidence: AgentConfidence
    provider: str


class ConfirmIn(BaseModel):
    comment: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=TEXT_MAX)] | None
    ) = None


class CommentIn(BaseModel):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, max_length=TEXT_MAX)] = ""


class BusyBlock(BaseModel):
    start: datetime
    end: datetime


class BusyOut(BaseModel):
    person: PersonName
    available: bool  # false: the calendar could not be read
    blocks: list[BusyBlock]


class TranscriptOut(BaseModel):
    text: str
    language: str | None
    received_at: datetime


# ---- shaping ----------------------------------------------------------------------------------


def _action(action: dict) -> ActionOut:
    return ActionOut(
        text=action["text"],
        owner=person_name(action["owner_person_ref"]),
        due_date=action.get("due_date"),
    )


def _summary(policy: AccessMapPolicy, summary: CheckInSummary, answers) -> SummaryOut:
    session = policy.session
    kpi_ids = list(
        session.scalars(
            select(CheckInSummaryKpi.kpi_id).where(CheckInSummaryKpi.summary_id == summary.id)
        )
    )
    kpis = [session.get(Kpi, k) for k in kpi_ids]
    return SummaryOut(
        version_no=summary.version_no,
        went_well=summary.went_well,
        to_improve=summary.to_improve,
        actions=[_action(a) for a in summary.actions],
        disagreements=[
            DisagreementOut(person=person_name(d["person_ref"]), words=d["words"])
            for d in summary.disagreements
        ],
        kpis=[KpiRef(id=k.id, name=kpi_service.latest(k).name) for k in kpis if k is not None],
        from_agent=summary.agent_suggestion_id is not None,
        sent_by=person_name(summary.sent_by),
        sent_at=summary.sent_at,
        responses=[
            ResponseOut(kind=r.kind, comment=r.comment, at=r.at)  # type: ignore[arg-type]
            for r in answers
            if r.summary_id == summary.id
        ],
    )


def _out(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn) -> CheckInOut:
    session = policy.session
    versions = check_ins.summaries(session, check_in.id)
    answers = check_ins.responses(session, check_in.id)
    shown = [_summary(policy, s, answers) for s in versions]
    agenda = check_ins.agenda(session, check_in)
    waiting = check_in.status == "summarised" and versions and not shown[0].responses
    return CheckInOut(
        id=check_in.id,
        employee=person_name(check_in.employee_person_ref),
        manager=person_name(check_in.manager_person_ref),
        status=check_in.status,  # type: ignore[arg-type]
        starts_at=check_in.starts_at,
        ends_at=check_in.ends_at,
        mode=check_in.mode,  # type: ignore[arg-type]
        join_url=check_in.join_url,
        recording=RecordingOut(
            allowed=check_ins.recording_allowed(session),
            consent=ConsentOut(
                employee=check_ins.my_consent(session, check_in, check_in.employee_person_ref),
                manager=check_ins.my_consent(session, check_in, check_in.manager_person_ref),
            ),
            on=check_in.recording_on,
        ),
        agenda=AgendaOut(
            kpis_at_risk=[
                AtRiskKpi(id=i, name=n, confidence=c)  # type: ignore[arg-type]
                for i, n, c in agenda.kpis_at_risk
            ],
            feedback_since_last=agenda.feedback_since_last,
            open_actions=[_action(a) for a in agenda.open_actions],
        ),
        summary=shown[0] if shown else None,
        earlier_summaries=shown[1:],
        has_transcript=session.get(Transcript, check_in.id) is not None
        and "read_transcript" in check_ins.allowed_actions(policy, actor, check_in),
        confirm_by=check_ins.confirm_by(session, versions[0]) if waiting else None,
        unconfirmed_at_year_end=check_ins.unconfirmed_at_year_end(check_in),
        allowed_actions=check_ins.allowed_actions(policy, actor, check_in),
    )


# ---- reading ------------------------------------------------------------------------------------


@router.get("", operation_id="listCheckIns")
def list_check_ins(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    person: Annotated[str | None, Query(max_length=64)] = None,
    plan_year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> CheckInList:
    """Check-ins the caller may see (C-01, C-08), plus those they took part
    in, newest first. `person`: one employee's; `plan_year`: by start date."""
    found = check_ins.list_for(policy, actor, person=person, plan_year=plan_year)
    return CheckInList(check_ins=[_out(policy, actor, c) for c in found])


@router.get("/busy", operation_id="getCheckInBusyTimes")
def get_busy_times(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    employee: Annotated[str, Query(min_length=1, max_length=64)],
    day: date,
) -> list[BusyOut]:
    """Both people's busy times on a day, for the line manager booking (A-61);
    404 for anyone else."""
    return [
        BusyOut(
            person=person_name(b.person_ref),
            available=b.available,
            blocks=[BusyBlock(start=s, end=e) for s, e in b.blocks],
        )
        for b in check_ins.busy_times(policy, actor, employee, day)
    ]


@router.get("/{check_in_id}", operation_id="getCheckIn")
def get_check_in(
    check_in_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> CheckInOut:
    return _out(policy, actor, check_ins.get_visible(policy, actor, check_in_id))


@router.get("/{check_in_id}/transcript", operation_id="getCheckInTranscript")
def get_transcript(
    check_in_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> TranscriptOut:
    """The two people only, while it exists (section 12). A read by anyone but
    the employee is an audit entry. 404 once deleted."""
    check_in = check_ins.get_visible(policy, actor, check_in_id)
    text = transcripts.read(policy.session, policy, actor, check_in)
    row = policy.session.get(Transcript, check_in.id)
    return TranscriptOut(text=text, language=row.language, received_at=row.received_at)


# ---- writes -------------------------------------------------------------------------------------


@router.post("", operation_id="bookCheckIn", status_code=201)
def book_check_in(
    body: BookCheckIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The employee's line manager books a check-in (R-02); it starts as
    proposed. `422 not_your_report`, `ends_before_starts`."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    made = check_ins.book(
        policy,
        actor,
        employee_ref=body.employee_ref,
        starts_at=body.starts_at,
        ends_at=body.ends_at,
    )
    return idem.done(201, _out(policy, actor, made))  # type: ignore[return-value]


def _step(policy, actor, idem, check_in_id, body, act) -> CheckInOut:
    if (replay := idem.begin(body) if body is not None else idem.begin()) is not None:
        return replay
    check_in = check_ins.get_visible(policy, actor, check_in_id)
    act(check_in)
    return idem.done(200, _out(policy, actor, check_in))


@router.post("/{check_in_id}/schedule", operation_id="scheduleCheckIn")
def schedule_check_in(
    check_in_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The organiser: the Teams invite goes out with the agenda."""
    return _step(
        policy, actor, idem, check_in_id, None, lambda c: check_ins.schedule(policy, actor, c)
    )


@router.post("/{check_in_id}/reschedule", operation_id="rescheduleCheckIn")
def reschedule_check_in(
    check_in_id: uuid.UUID,
    body: Reschedule,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The organiser moves it; the invite moves (FBK-04 *)."""
    return _step(
        policy,
        actor,
        idem,
        check_in_id,
        body,
        lambda c: check_ins.reschedule(policy, actor, c, body.starts_at, body.ends_at),
    )


@router.post("/{check_in_id}/mode", operation_id="setCheckInMode")
def set_check_in_mode(
    check_in_id: uuid.UUID,
    body: SetMode,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The organiser, when the meeting starts: notes only, or record.
    `409 recording_off` when the setting is off (D-J) or Teams does not allow it."""
    return _step(
        policy,
        actor,
        idem,
        check_in_id,
        body,
        lambda c: check_ins.set_mode(policy, actor, c, body.mode),
    )


@router.post("/{check_in_id}/consent", operation_id="consentToRecording")
def consent_to_recording(
    check_in_id: uuid.UUID,
    body: ConsentTap,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """Each of the two, for themselves. Recording runs only while both have
    given it, and stops when either withdraws (section 6)."""
    return _step(
        policy,
        actor,
        idem,
        check_in_id,
        body,
        lambda c: check_ins.consent(policy, actor, c, body.give),
    )


@router.post("/{check_in_id}/held", operation_id="holdCheckIn")
def hold_check_in(
    check_in_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The organiser marks it held; a consented transcript is fetched (A-64)."""
    return _step(policy, actor, idem, check_in_id, None, lambda c: check_ins.hold(policy, actor, c))


@router.post("/slots", operation_id="suggestCheckInSlots")
def suggest_slots(
    body: SlotsIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> SlotsOut:
    """Times when both people are free, suggested by the Feedback Agent to the
    line manager booking (A-73); 404 for anyone else. A write: the suggestion
    and the call are kept."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    found = feedback_agent.suggest_slots(policy, actor, body.employee_ref, body.from_day)
    out = SlotsOut(
        available=found.available,
        message=found.message,
        slots=[SlotOut(starts_at=s.start, ends_at=s.end) for s in found.slots],
        sources=[Source(part=part, source=source) for part, source in found.sources],
        confidence=AgentConfidence(level=found.confidence.level, reason=found.confidence.reason)
        if found.confidence
        else None,
        provider=found.provider,
        suggestion_id=found.suggestion.id if found.suggestion else None,
    )
    return idem.done(200, out)  # type: ignore[return-value]


@router.post("/{check_in_id}/summary-draft", operation_id="draftCheckInSummary", status_code=201)
def draft_summary(
    check_in_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> SummaryDraftOut:
    """The Feedback Agent drafts the summary from the consented transcript,
    for the organiser (A-75). `409 no_transcript`, `agent_off`,
    `invalid_transition`; `502 agent_unavailable`."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    check_in = check_ins.get_visible(policy, actor, check_in_id)
    made = feedback_agent.draft_summary(policy, actor, check_in)
    out = SummaryDraftOut(
        suggestion_id=made.suggestion.id,
        went_well=made.content["went_well"],
        to_improve=made.content["to_improve"],
        actions=[
            DraftActionOut(
                text=a["text"], owner=person_name(a["owner_person_ref"]), due_date=a["due_date"]
            )
            for a in made.content["actions"]
        ],
        disagreements=[
            DisagreementOut(person=person_name(d["person_ref"]), words=d["words"])
            for d in made.content["disagreements"]
        ],
        sources=[Source(part=part, source=source) for part, source in made.sources],
        left_out=made.left_out,
        confidence=AgentConfidence(level=made.confidence.level, reason=made.confidence.reason),
        provider=made.provider,
    )
    return idem.done(201, out)  # type: ignore[return-value]


@router.post(
    "/{check_in_id}/summary-draft/{suggestion_id}/reject", operation_id="rejectCheckInSummaryDraft"
)
def reject_summary_draft(
    check_in_id: uuid.UUID,
    suggestion_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> OutcomeOut:
    """The organiser discards the draft; recorded for the acceptance report (A-67)."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    check_in = check_ins.get_visible(policy, actor, check_in_id)
    suggestion = feedback_agent.reject_summary(policy, actor, check_in, suggestion_id)
    return idem.done(200, OutcomeOut(suggestion_id=suggestion.id, outcome="rejected"))  # type: ignore[return-value]


@router.put("/{check_in_id}/summary", operation_id="sendCheckInSummary")
def send_summary(
    check_in_id: uuid.UUID,
    body: SummaryIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The organiser sends the summary once held, and again after the
    employee's comment (A-32): each time a new version. With
    `agent_suggestion_id`, it started from the Feedback Agent's draft. `422
    owner_not_in_check_in`, `person_not_in_check_in`, `kpi_not_theirs`,
    `not_your_suggestion`, `outcome_recorded`."""
    summary = check_ins.SummaryInput(
        went_well=body.went_well,
        to_improve=body.to_improve,
        actions=[a.model_dump(mode="json") for a in body.actions],
        disagreements=[d.model_dump() for d in body.disagreements],
        kpi_ids=body.kpi_ids,
        agent_suggestion_id=body.agent_suggestion_id,
    )
    return _step(
        policy,
        actor,
        idem,
        check_in_id,
        body,
        lambda c: check_ins.send_summary(policy, actor, c, summary),
    )


@router.post("/{check_in_id}/confirm", operation_id="confirmCheckInSummary")
def confirm_summary(
    check_in_id: uuid.UUID,
    body: ConfirmIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The employee confirms; the transcript is deleted (P-05)."""
    return _step(
        policy,
        actor,
        idem,
        check_in_id,
        body,
        lambda c: check_ins.confirm(policy, actor, c, body.comment or None),
    )


@router.post("/{check_in_id}/comment", operation_id="commentOnCheckInSummary")
def comment_on_summary(
    check_in_id: uuid.UUID,
    body: CommentIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CheckInOut:
    """The employee comments without confirming; the manager is told and may
    send it again (A-32). `422 reason_required`."""
    return _step(
        policy,
        actor,
        idem,
        check_in_id,
        body,
        lambda c: check_ins.comment(policy, actor, c, body.reason),
    )
