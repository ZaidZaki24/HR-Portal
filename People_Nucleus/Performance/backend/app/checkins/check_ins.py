"""Check-ins (plain BRD section 6; plan R2-2B): booking, the Teams meeting
and its agenda, notes only or a consented recording, the summary, and the
employee's confirmation.

Who may do what is the access policy's (kinds `check_in`, `check_in_consent`,
`transcript`; C-01, C-08); every move goes through `CHECKIN_MACHINE`. Owner's
answers (docs/open_items.md): R-02 (only the line manager books and
organises), A-32 (a comment keeps the summary open; the manager sends it
again), A-33 (no cancel), A-61 (the manager picks a time; the agenda's facts
are built by rules here), A-64 (the transcript is fetched once, when the
check-in is held). The Feedback Agent (plan R2-2C, `agents/feedback_agent.py`)
words the agenda and drafts the summary; when it is off or cannot answer,
the rules' own agenda text goes out (A-74).

- Recording runs only while the mode is "record", Teams' controls allow it,
  the `checkin_recording_allowed` setting is on (D-J) and both people's latest
  tap is "given"; either may withdraw at any point and it stops at once
  (section 6; FBK-06 `*`). The Microsoft 365 interface checks the consent
  again (A-53).
- The transcript is stored encrypted (T-15) and deleted when the summary is
  confirmed, or by the daily job after `transcript_keep_days` (P-05); each
  deletion is logged and Microsoft is asked to delete its copy (A-52).
"""

import contextlib
import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.checkins import transcripts
from app.checkins.models import (
    CheckIn,
    CheckInConsent,
    CheckInResponse,
    CheckInSummary,
    CheckInSummaryKpi,
    FeedbackItem,
    Transcript,
)
from app.goals import kpis as kpi_service
from app.goals.models import Kpi, KpiProgress
from app.platform import audit, notifications, runtime_settings, workflow
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import (
    KIND_CHECK_IN,
    KIND_CHECK_IN_CONSENT,
    AccessMapPolicy,
)
from app.platform.m365 import (
    Consent,
    ConsentTap,
    M365Error,
    Meeting,
    MeetingRequest,
    RecordingNotAllowedError,
)
from app.platform.m365_source import get_m365
from app.platform.problems import FieldError, ProblemError
from app.platform.units import person_name
from app.platform.workflow import CHECKIN_MACHINE
from app.platform.working_days import PAKISTAN, add_working_days

logger = logging.getLogger(__name__)

AT_RISK = ("at_risk", "off_track")


def _invalid(code: str, field: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def resource(check_in: CheckIn, kind: str = KIND_CHECK_IN) -> Resource:
    return Resource(
        DataClass.FEEDBACK,
        subject_person_ref=check_in.employee_person_ref,
        unit_ref=None,
        kind=kind,
        author_person_ref=check_in.manager_person_ref,
    )


def _aware(moment: datetime, field: str) -> datetime:
    if moment.tzinfo is None:
        raise _invalid("validation_failed", field, "Give the time with its time zone.")
    return moment.astimezone(UTC)


def _check_times(starts_at: datetime, ends_at: datetime) -> tuple[datetime, datetime]:
    starts, ends = _aware(starts_at, "starts_at"), _aware(ends_at, "ends_at")
    if ends <= starts:
        raise _invalid("ends_before_starts", "ends_at", "Must be after the start.")
    return starts, ends


def subject(check_in: CheckIn) -> str:
    return (
        f"Check-in: {person_name(check_in.employee_person_ref).display_name} "
        f"and {person_name(check_in.manager_person_ref).display_name}"
    )


def meeting(check_in: CheckIn) -> Meeting:
    """The Teams meeting as the interface wants it back (it keeps nothing)."""
    return Meeting(
        meeting_ref=check_in.meeting_ref or "",
        join_url=check_in.join_url or "",
        organiser_ref=check_in.manager_person_ref,
        attendee_refs=(check_in.employee_person_ref,),
        start=check_in.starts_at,
        end=check_in.ends_at,
        subject=subject(check_in),
    )


def _move(
    policy: AccessMapPolicy,
    actor: Actor | None,
    check_in: CheckIn,
    name: str,
    reason: str | None = None,
) -> None:
    check_in.status = workflow.apply(
        policy.session,
        policy,
        CHECKIN_MACHINE,
        subject_id=check_in.id,
        state=check_in.status,
        name=name,
        actor=actor,
        resource=resource(check_in),
        reason=reason,
    )
    policy.session.flush()


def _tell(session: Session, recipient: str, kind: Any, title: str, body: str, check_in: CheckIn):
    notifications.notify(
        session,
        recipient=recipient,
        kind=kind,
        title=title,
        body=body,
        link_path=f"/check-ins/{check_in.id}",
        subject_type="check_in",
        subject_id=str(check_in.id),
    )


def when_text(moment: datetime) -> str:
    local = moment.astimezone(PAKISTAN)
    return f"{local.day} {local:%b %Y}, {local:%H:%M}"


# ---- booking (R-02) --------------------------------------------------------------------------


def _may_book(policy: AccessMapPolicy, actor: Actor, employee_ref: str) -> bool:
    if policy.entry(employee_ref) is None:
        return False
    return policy.check(
        actor,
        Action.CREATE,
        Resource(DataClass.FEEDBACK, employee_ref, None, KIND_CHECK_IN, actor.person_ref),
    ).allowed


def book(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    employee_ref: str,
    starts_at: datetime,
    ends_at: datetime,
) -> CheckIn:
    if not _may_book(policy, actor, employee_ref):
        raise _invalid(
            "not_your_report", "employee_ref", "Only their line manager books a check-in."
        )
    starts, ends = _check_times(starts_at, ends_at)
    check_in = CheckIn(
        employee_person_ref=employee_ref,
        manager_person_ref=actor.person_ref,
        status="proposed",
        starts_at=starts,
        ends_at=ends,
        created_by=actor.person_ref,
    )
    policy.session.add(check_in)
    policy.session.flush()
    workflow.apply(
        policy.session,
        policy,
        CHECKIN_MACHINE,
        subject_id=check_in.id,
        state=None,
        name="propose",
        actor=actor,
        resource=resource(check_in),
    )
    return check_in


@dataclass(frozen=True)
class Busy:
    person_ref: str
    available: bool  # false: the calendar could not be read
    blocks: list[tuple[datetime, datetime]]


def busy_times(policy: AccessMapPolicy, actor: Actor, employee_ref: str, day: date) -> list[Busy]:
    """Both people's busy times on a day, for the manager booking (A-61)."""
    if not _may_book(policy, actor, employee_ref):
        raise ProblemError(404, "not_found")
    start = datetime.combine(day, time(0), tzinfo=PAKISTAN)
    end = start + timedelta(days=1)
    try:
        found = get_m365().free_busy([actor.person_ref, employee_ref], start, end)
    except M365Error:
        raise ProblemError(
            502, "calendar_unavailable", "Calendars could not be read just now."
        ) from None
    return [
        Busy(
            person_ref=ref,
            available=found[ref].available,
            blocks=[(b.start, b.end) for b in found[ref].busy],
        )
        for ref in (actor.person_ref, employee_ref)
    ]


# ---- the agenda, by rules (A-61) -------------------------------------------------------------


@dataclass(frozen=True)
class Agenda:
    kpis_at_risk: list[tuple[uuid.UUID, str, str]]  # id, name, confidence
    feedback_since_last: int
    open_actions: list[dict[str, Any]]  # from the last summary

    def text(self) -> str:
        lines = ["KPIs at risk:"]
        lines += [
            f"- {name} ({conf.replace('_', ' ')})" for _, name, conf in self.kpis_at_risk
        ] or ["- None"]
        lines.append(f"Feedback received since the last check-in: {self.feedback_since_last}")
        lines.append("Open actions:")
        lines += [
            f"- {a['text']} ({person_name(a['owner_person_ref']).display_name}"
            + (f", by {a['due_date']})" if a.get("due_date") else ")")
            for a in self.open_actions
        ] or ["- None"]
        return "\n".join(lines)


def _earlier(session: Session, check_in: CheckIn) -> list[CheckIn]:
    """This employee's earlier check-ins, newest first."""
    return list(
        session.scalars(
            select(CheckIn)
            .where(
                CheckIn.employee_person_ref == check_in.employee_person_ref,
                CheckIn.id != check_in.id,
                CheckIn.starts_at < check_in.starts_at,
            )
            .order_by(CheckIn.starts_at.desc())
        )
    )


def latest_summary(session: Session, check_in_id: uuid.UUID) -> CheckInSummary | None:
    return session.scalar(
        select(CheckInSummary)
        .where(CheckInSummary.check_in_id == check_in_id)
        .order_by(CheckInSummary.version_no.desc())
        .limit(1)
    )


def agenda(session: Session, check_in: CheckIn) -> Agenda:
    employee = check_in.employee_person_ref
    at_risk = []
    for kpi in session.scalars(
        select(Kpi)
        .where(Kpi.owner_person_ref == employee, Kpi.status.in_(("agreed", "active")))
        .order_by(Kpi.created_at)
    ):
        latest = session.scalar(
            select(KpiProgress)
            .where(KpiProgress.kpi_id == kpi.id)
            .order_by(KpiProgress.period.desc())
            .limit(1)
        )
        if latest is not None and latest.confidence in AT_RISK:
            at_risk.append((kpi.id, kpi_service.latest(kpi).name, latest.confidence))
    earlier = _earlier(session, check_in)
    last_held = next((c.held_at for c in earlier if c.held_at is not None), None)
    count = select(func.count()).where(FeedbackItem.receiver_person_ref == employee)
    if last_held is not None:
        count = count.where(FeedbackItem.created_at > last_held)
    actions: list[dict[str, Any]] = []
    for c in earlier:
        summary = latest_summary(session, c.id)
        if summary is not None:
            actions = list(summary.actions)
            break
    return Agenda(at_risk, session.scalar(count) or 0, actions)


# ---- the meeting -----------------------------------------------------------------------------


def _organiser(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn) -> None:
    if not policy.check(actor, Action.EDIT, resource(check_in)).allowed:
        if policy.check(actor, Action.READ, resource(check_in)).allowed:
            raise ProblemError(403, "forbidden", "Only the organiser does this.")
        raise ProblemError(404, "not_found")


def schedule(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn) -> CheckIn:
    from app.agents import feedback_agent  # noqa: PLC0415 (it reads check-ins)

    _move(policy, actor, check_in, "schedule")
    facts = agenda(policy.session, check_in)
    request = MeetingRequest(
        organiser_ref=check_in.manager_person_ref,
        attendee_refs=(check_in.employee_person_ref,),
        start=check_in.starts_at,
        end=check_in.ends_at,
        subject=subject(check_in),
        agenda=feedback_agent.agenda_text(policy, actor, check_in, facts) or facts.text(),
    )
    try:
        made = get_m365().create_meeting(request)
    except M365Error:
        raise ProblemError(
            502, "teams_unavailable", "The Teams invite could not be sent just now."
        ) from None
    check_in.meeting_ref, check_in.join_url = made.meeting_ref, made.join_url
    policy.session.flush()
    _tell(
        policy.session,
        check_in.employee_person_ref,
        "check_in_booked",
        "A check-in is booked with you",
        f"{person_name(check_in.manager_person_ref).display_name}, "
        f"{when_text(check_in.starts_at)}. The Teams invite has the agenda.",
        check_in,
    )
    return check_in


def reschedule(
    policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, starts_at: datetime, ends_at: datetime
) -> CheckIn:
    starts, ends = _check_times(starts_at, ends_at)
    _move(policy, actor, check_in, "reschedule")
    try:
        get_m365().move_meeting(meeting(check_in), starts, ends)
    except M365Error:
        raise ProblemError(
            502, "teams_unavailable", "The Teams invite could not be moved just now."
        ) from None
    check_in.starts_at, check_in.ends_at = starts, ends
    policy.session.flush()
    _tell(
        policy.session,
        check_in.employee_person_ref,
        "check_in_moved",
        "Your check-in has moved",
        f"Now {when_text(starts)}, with {person_name(check_in.manager_person_ref).display_name}.",
        check_in,
    )
    return check_in


# ---- notes only or record; consent (section 6; D-J) ------------------------------------------


def consent_now(session: Session, check_in: CheckIn) -> Consent:
    """Each person's latest tap, as the interface takes it."""
    taps = {}
    for row in session.scalars(
        select(CheckInConsent)
        .where(CheckInConsent.check_in_id == check_in.id)
        .order_by(CheckInConsent.id)
    ):
        if row.action == "given":
            taps[row.person_ref] = ConsentTap(person_ref=row.person_ref, given_at=row.at)
        elif row.person_ref in taps:
            taps[row.person_ref] = ConsentTap(
                person_ref=row.person_ref,
                given_at=taps[row.person_ref].given_at,
                withdrawn_at=row.at,
            )
    return Consent(taps=tuple(taps.values()))


def both_consent(session: Session, check_in: CheckIn) -> bool:
    people = (check_in.employee_person_ref, check_in.manager_person_ref)
    return not consent_now(session, check_in).missing(people)


def recording_allowed(session: Session) -> bool:
    return bool(runtime_settings.get(session, "checkin_recording_allowed"))


def _sync_recording(session: Session, check_in: CheckIn) -> None:
    should = (
        check_in.status == "scheduled"
        and check_in.mode == "record"
        and recording_allowed(session)
        and both_consent(session, check_in)
    )
    if should == check_in.recording_on:
        return
    try:
        get_m365().set_recording(meeting(check_in), should, consent_now(session, check_in))
    except M365Error:
        if should:
            raise ProblemError(
                409, "recording_off", "Teams could not start the recording."
            ) from None
        raise
    check_in.recording_on = should
    session.flush()
    audit.record(
        session,
        who=audit.SYSTEM,
        action="change",
        subject_type="check_in",
        subject_id=str(check_in.id),
        detail={"recording": "on" if should else "off"},
    )


def set_mode(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, mode: str) -> CheckIn:
    _organiser(policy, actor, check_in)
    if check_in.status != "scheduled":
        raise ProblemError(409, "invalid_transition", "Choose this when the meeting starts.")
    if mode == "record":
        if not recording_allowed(policy.session):
            raise ProblemError(409, "recording_off", "Recording check-ins is switched off.")
        controls = get_m365().meeting_controls(meeting(check_in))
        if not (controls.recording_allowed and controls.transcription_allowed):
            raise ProblemError(
                409,
                "recording_off",
                controls.reason or "Teams does not allow recording this meeting.",
            )
    check_in.mode = mode
    policy.session.flush()
    audit.record(
        policy.session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="check_in",
        subject_id=str(check_in.id),
        detail={"mode": mode},
    )
    try:
        _sync_recording(policy.session, check_in)
    except RecordingNotAllowedError:
        raise ProblemError(
            409, "recording_off", "Teams does not allow recording this meeting."
        ) from None
    return check_in


def consent(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, give: bool) -> CheckIn:
    if not policy.check(
        actor, Action.CREATE, resource(check_in, KIND_CHECK_IN_CONSENT)
    ).allowed or actor.person_ref not in (
        check_in.employee_person_ref,
        check_in.manager_person_ref,
    ):
        if policy.check(actor, Action.READ, resource(check_in)).allowed:
            raise ProblemError(403, "forbidden", "Only the two people in the check-in consent.")
        raise ProblemError(404, "not_found")
    if check_in.status != "scheduled":
        raise ProblemError(409, "invalid_transition", "Consent is given while the meeting runs.")
    policy.session.add(
        CheckInConsent(
            check_in_id=check_in.id,
            person_ref=actor.person_ref,
            action="given" if give else "withdrawn",
        )
    )
    policy.session.flush()
    audit.record(
        policy.session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="check_in",
        subject_id=str(check_in.id),
        detail={"consent": "given" if give else "withdrawn"},
    )
    try:
        _sync_recording(policy.session, check_in)
    except RecordingNotAllowedError:
        raise ProblemError(
            409, "recording_off", "Teams does not allow recording this meeting."
        ) from None
    return check_in


def my_consent(session: Session, check_in: CheckIn, person_ref: str) -> bool:
    return any(
        t.person_ref == person_ref and t.withdrawn_at is None
        for t in consent_now(session, check_in).taps
    )


# ---- held: the transcript (A-64) -------------------------------------------------------------


def hold(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn) -> CheckIn:
    session = policy.session
    consented = check_in.mode == "record" and both_consent(session, check_in)
    was_recording = check_in.recording_on
    _move(policy, actor, check_in, "hold")
    check_in.held_at = datetime.now(UTC)
    m365 = get_m365()
    if was_recording:
        # The meeting is over; if Teams cannot be told, the recording stops with it.
        with contextlib.suppress(M365Error):
            m365.set_recording(meeting(check_in), False, None)
        check_in.recording_on = False
    session.flush()
    if consented and recording_allowed(session):
        try:
            found = m365.get_transcript(meeting(check_in), consent_now(session, check_in))
        except M365Error:
            found = None
        if found is not None and found.lines:
            text = "\n".join(
                f"{person_name(line.speaker_ref).display_name}: {line.text}" for line in found.lines
            )
            try:
                transcripts.store(session, check_in, text, source=m365.name)
            except transcripts.TranscriptKeyError:
                # No master key in this deployment: the check-in is still held,
                # with no transcript; the fault is for operations to fix.
                logger.error(
                    "check-in %s: no transcript kept, the master key is not set", check_in.id
                )
    return check_in


def has_transcript(session: Session, check_in: CheckIn) -> bool:
    return session.get(Transcript, check_in.id) is not None


def drop_transcript(session: Session, check_in: CheckIn, reason: str) -> bool:
    """Delete ours and ask Microsoft to delete its copy (A-52); logged either way."""
    deleted = transcripts.delete(session, check_in, reason=reason)
    if deleted and check_in.meeting_ref:
        try:
            gone = get_m365().delete_transcript(meeting(check_in))
        except M365Error as error:
            gone = None
            detail = str(error)
        else:
            detail = gone.detail
        audit.record(
            session,
            who=audit.SYSTEM,
            action="change",
            subject_type="transcript",
            subject_id=str(check_in.id),
            reason=reason,
            detail={"microsoft_copy_deleted": bool(gone and gone.deleted), "detail": detail},
        )
    return deleted


# ---- the summary and the employee's answer (section 6; A-32) ---------------------------------


@dataclass(frozen=True)
class SummaryInput:
    went_well: str
    to_improve: str
    actions: list[dict[str, Any]]  # {text, owner_person_ref, due_date?}
    disagreements: list[dict[str, Any]]  # {person_ref, words}
    kpi_ids: list[uuid.UUID]
    agent_suggestion_id: uuid.UUID | None = None


def responses(session: Session, check_in_id: uuid.UUID) -> list[CheckInResponse]:
    return list(
        session.scalars(
            select(CheckInResponse)
            .where(CheckInResponse.check_in_id == check_in_id)
            .order_by(CheckInResponse.id)
        )
    )


def summaries(session: Session, check_in_id: uuid.UUID) -> list[CheckInSummary]:
    return list(
        session.scalars(
            select(CheckInSummary)
            .where(CheckInSummary.check_in_id == check_in_id)
            .order_by(CheckInSummary.version_no.desc())
        )
    )


def _commented_since(session: Session, check_in: CheckIn) -> bool:
    summary = latest_summary(session, check_in.id)
    answers = [r for r in responses(session, check_in.id) if summary and r.summary_id == summary.id]
    return bool(answers) and answers[-1].kind == "comment"


def send_summary(
    policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, body: SummaryInput
) -> CheckIn:
    from app.agents import feedback_agent  # noqa: PLC0415 (it reads check-ins)

    session = policy.session
    two = {check_in.employee_person_ref, check_in.manager_person_ref}
    errors = []
    for i, action in enumerate(body.actions):
        if action.get("owner_person_ref") not in two:
            errors.append(
                FieldError(
                    field=f"actions.{i}.owner_person_ref",
                    code="owner_not_in_check_in",
                    message="Choose one of the two people in the check-in.",
                )
            )
    for i, item in enumerate(body.disagreements):
        if item.get("person_ref") not in two:
            errors.append(
                FieldError(
                    field=f"disagreements.{i}.person_ref",
                    code="person_not_in_check_in",
                    message="Choose one of the two people in the check-in.",
                )
            )
    owned = set(
        session.scalars(
            select(Kpi.id).where(
                Kpi.id.in_(body.kpi_ids), Kpi.owner_person_ref == check_in.employee_person_ref
            )
        )
    )
    for i, kpi_id in enumerate(body.kpi_ids):
        if kpi_id not in owned:
            errors.append(
                FieldError(
                    field=f"kpi_ids.{i}", code="kpi_not_theirs", message="Choose one of their KPIs."
                )
            )
    if errors:
        raise ProblemError(422, errors[0].code, "Some answers need changing.", errors)

    if check_in.status == "summarised":
        if not _commented_since(session, check_in):
            raise ProblemError(
                409, "invalid_transition", "It can be sent again only after the employee comments."
            )
        _move(policy, actor, check_in, "resend_summary")
    else:
        _move(policy, actor, check_in, "send_summary")
    if body.agent_suggestion_id is not None:
        # Started from the Feedback Agent's draft: its own, for this check-in,
        # and what the manager did with it is recorded (A-67).
        feedback_agent.summary_used(policy, actor, check_in, body.agent_suggestion_id, body)
    previous = latest_summary(session, check_in.id)
    version = (previous.version_no if previous else 0) + 1
    summary = CheckInSummary(
        check_in_id=check_in.id,
        version_no=version,
        went_well=body.went_well,
        to_improve=body.to_improve,
        actions=[
            {
                "text": a["text"],
                "owner_person_ref": a["owner_person_ref"],
                "due_date": a.get("due_date"),
            }
            for a in body.actions
        ],
        disagreements=[
            {"person_ref": d["person_ref"], "words": d["words"]} for d in body.disagreements
        ],
        agent_suggestion_id=body.agent_suggestion_id,
        sent_by=actor.person_ref,
    )
    session.add(summary)
    session.flush()
    session.add_all(
        CheckInSummaryKpi(summary_id=summary.id, kpi_id=k) for k in dict.fromkeys(body.kpi_ids)
    )
    session.flush()
    due = confirm_by(session, summary)
    _tell(
        session,
        check_in.employee_person_ref,
        "summary_sent",
        "Your check-in summary is ready",
        f"{person_name(actor.person_ref).display_name} sent it. Confirm it or add a comment "
        f"by {due.day} {due:%b %Y}.",
        check_in,
    )
    return check_in


def confirm_by(session: Session, summary: CheckInSummary) -> date:
    days = runtime_settings.get(session, "summary_confirm_working_days")
    weekend = runtime_settings.get(session, "working_week_weekend_days")
    holidays = set(runtime_settings.get(session, "holidays"))
    return add_working_days(summary.sent_at, days, weekend, holidays).astimezone(PAKISTAN).date()


def _answer(
    policy: AccessMapPolicy, check_in: CheckIn, actor: Actor, kind: str, comment: str | None
):
    summary = latest_summary(policy.session, check_in.id)
    policy.session.add(
        CheckInResponse(
            check_in_id=check_in.id,
            summary_id=summary.id,
            person_ref=actor.person_ref,
            kind=kind,
            comment=comment,
        )
    )
    policy.session.flush()


def confirm(
    policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, comment: str | None
) -> CheckIn:
    _move(policy, actor, check_in, "confirm")
    _answer(policy, check_in, actor, "confirm", comment)
    check_in.confirmed_at = datetime.now(UTC)
    policy.session.flush()
    drop_transcript(policy.session, check_in, "confirmed")
    _tell(
        policy.session,
        check_in.manager_person_ref,
        "summary_confirmed",
        f"{person_name(check_in.employee_person_ref).display_name} confirmed the check-in summary",
        "It is now evidence for the KPIs it names."
        + (f" Their comment: {comment}" if comment else ""),
        check_in,
    )
    return check_in


def comment(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, words: str) -> CheckIn:
    _move(policy, actor, check_in, "comment", reason=words)
    _answer(policy, check_in, actor, "comment", words)
    _tell(
        policy.session,
        check_in.manager_person_ref,
        "summary_commented",
        f"{person_name(check_in.employee_person_ref).display_name} "
        "commented on the check-in summary",
        "Read the comment, change the summary if you agree, and send it again.",
        check_in,
    )
    return check_in


# ---- reading ---------------------------------------------------------------------------------


def get_visible(policy: AccessMapPolicy, actor: Actor, check_in_id: uuid.UUID) -> CheckIn:
    check_in = policy.session.get(CheckIn, check_in_id)
    if check_in is None or not policy.check(actor, Action.READ, resource(check_in)).allowed:
        raise ProblemError(404, "not_found")
    return check_in


def list_for(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    person: str | None = None,
    plan_year: int | None = None,
) -> list[CheckIn]:
    candidates = policy.people_in(policy.visible_feedback(actor, KIND_CHECK_IN))
    stmt = select(CheckIn).where(
        CheckIn.employee_person_ref.in_(candidates)
        | (CheckIn.manager_person_ref == actor.person_ref)
    )
    if person is not None:
        stmt = stmt.where(CheckIn.employee_person_ref == person)
    if plan_year is not None:
        stmt = stmt.where(
            CheckIn.starts_at >= datetime(plan_year, 1, 1, tzinfo=PAKISTAN),
            CheckIn.starts_at < datetime(plan_year + 1, 1, 1, tzinfo=PAKISTAN),
        )
    stmt = stmt.order_by(CheckIn.starts_at.desc())
    return [
        c
        for c in policy.session.scalars(stmt)
        if policy.check(actor, Action.READ, resource(c)).allowed
    ]


def unconfirmed_at_year_end(check_in: CheckIn, today: date | None = None) -> bool:
    """Section 6: never confirmed by the end of its plan year (worked out, not stored)."""
    today = today or datetime.now(PAKISTAN).date()
    year = check_in.starts_at.astimezone(PAKISTAN).year
    return check_in.status == "summarised" and today > date(year, 12, 31)


def allowed_actions(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn) -> list[str]:
    from app.agents import feedback_agent  # noqa: PLC0415 (it reads check-ins)

    session = policy.session
    me = actor.person_ref
    organiser = policy.check(actor, Action.EDIT, resource(check_in)).allowed
    employee = me == check_in.employee_person_ref
    two = me in (check_in.employee_person_ref, check_in.manager_person_ref)
    actions = []
    if organiser:
        if check_in.status == "proposed":
            actions.append("schedule")
        if check_in.status == "scheduled":
            actions += ["reschedule", "set_mode", "hold"]
        if check_in.status == "held" or (
            check_in.status == "summarised" and _commented_since(session, check_in)
        ):
            actions.append("send_summary")
            # A-75: a draft only from a consented transcript, and only while
            # the Feedback Agent is on for the organiser's entity.
            if has_transcript(session, check_in) and feedback_agent.enabled(policy, actor):
                actions.append("draft_summary")
    if two and check_in.status == "scheduled" and check_in.mode == "record":
        actions.append("withdraw_consent" if my_consent(session, check_in, me) else "consent")
    if employee and check_in.status == "summarised" and not _commented_since(session, check_in):
        actions += ["confirm", "comment"]
    if two and has_transcript(session, check_in):
        actions.append("read_transcript")
    return actions


# ---- evidence on KPIs (F29) and the team list ------------------------------------------------


@dataclass(frozen=True)
class Evidence:
    check_in: CheckIn
    summary: CheckInSummary


def evidence_for_kpi(policy: AccessMapPolicy, actor: Actor, kpi_id: uuid.UUID) -> list[Evidence]:
    """Confirmed summaries linked to a KPI, that the viewer may read."""
    rows = policy.session.execute(
        select(CheckIn, CheckInSummary)
        .join(CheckInSummary, CheckInSummary.check_in_id == CheckIn.id)
        .join(CheckInSummaryKpi, CheckInSummaryKpi.summary_id == CheckInSummary.id)
        .where(CheckInSummaryKpi.kpi_id == kpi_id, CheckIn.status == "confirmed")
        .order_by(CheckIn.confirmed_at.desc())
    )
    found = []
    for check_in, summary in rows:
        latest = latest_summary(policy.session, check_in.id)
        if (
            latest is not None
            and latest.id == summary.id
            and policy.check(actor, Action.READ, resource(check_in)).allowed
        ):
            found.append(Evidence(check_in, summary))
    return found


def last_held(policy: AccessMapPolicy, actor: Actor, people: set[str]) -> dict[str, datetime]:
    """Each person's latest held check-in the viewer may see."""
    latest: dict[str, datetime] = {}
    for c in policy.session.scalars(
        select(CheckIn)
        .where(CheckIn.employee_person_ref.in_(people), CheckIn.held_at.is_not(None))
        .order_by(CheckIn.held_at.desc())
    ):
        if c.employee_person_ref in latest:
            continue
        if policy.check(actor, Action.READ, resource(c)).allowed:
            latest[c.employee_person_ref] = c.held_at
    return latest
