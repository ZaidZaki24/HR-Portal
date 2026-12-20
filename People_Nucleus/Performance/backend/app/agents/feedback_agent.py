"""The Feedback Agent (plain BRD sections 6 and 11; plan R2-2C): it proposes a
slot for a check-in, words the agenda, drafts the summary from a consented
transcript, and checks the tone and specificity of feedback. It drafts and
suggests; it decides nothing. The manager picks the time and sends the
summary; the giver sends the feedback, as rewritten or as written.

- It acts as the person using it. Slots are for someone who may book the
  check-in (R-02); the draft is the organiser's, from a transcript they may
  read, and that read is logged like any other (section 12). It never shows a
  transcript to anyone else and never records anything.
- Every task is answered by the written rules inside the backend (A-65).
- If it is switched off or cannot answer, booking and scheduling carry on by
  rules and feedback is sent unchecked (A-74); only the summary draft says so
  (`409 agent_off`, `502 agent_unavailable`).
- The summary draft needs a consented transcript (A-75): `409 no_transcript`.
- What counts in the acceptance report (A-67): the summary draft, under the
  manager who sends it, and the tone rewrite, under the giver's line manager.
  A draft sent unchanged is "accepted", changed "edited", discarded
  "rejected"; a rewrite sent as suggested is "accepted", changed "edited",
  and feedback sent as written "rejected" (A-66).
- A tone suggestion keeps the findings but never the feedback's words: the
  giver's text and the rewrite are kept as fingerprints (SHA-256), enough to
  tell which of them was sent. Feedback text lives only where feedback does.
"""

import hashlib
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from app.agents import registry, runtime
from app.agents.feedback_task import (
    AGENDA,
    SLOTS,
    SUMMARY,
    TONE,
    AgendaAction,
    AgendaKpi,
    AgendaRequest,
    AgendaWording,
    Block,
    Finding,
    Role,
    Slots,
    SlotsRequest,
    Spoken,
    SummaryDraft,
    SummaryRequest,
    ToneCheck,
    ToneRequest,
)
from app.agents.gateway import Confidence
from app.agents.models import AgentSuggestion
from app.checkins import check_ins, transcripts
from app.checkins.models import CheckIn
from app.platform import runtime_settings
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.m365 import M365Error
from app.platform.m365_source import get_m365
from app.platform.problems import FieldError, ProblemError
from app.platform.runtime_settings import WEEKDAYS
from app.platform.units import person_name
from app.platform.working_days import PAKISTAN, is_working_day

AGENT = "feedback"
TONE_KINDS = ("peer", "manager", "upward")  # A-72: not self-reflection
NO_TRANSCRIPT = "There is no transcript to draft from. Write the summary yourself."


def enabled(policy: AccessMapPolicy, actor: Actor) -> bool:
    return runtime.enabled(policy.session, AGENT, runtime.entity_of(policy, actor))


# ---- a slot (F26; A-73) --------------------------------------------------------------------


@dataclass(frozen=True)
class SlotsFound:
    # False: the agent is off, could not answer, or a calendar could not be
    # read. The manager picks a time by hand either way (A-74).
    available: bool
    message: str | None
    slots: tuple[Block, ...] = ()
    sources: tuple[tuple[str, str], ...] = ()
    confidence: Confidence | None = None
    provider: str | None = None
    suggestion: AgentSuggestion | None = None


def _window(policy: AccessMapPolicy, first: date) -> list[date]:
    session = policy.session
    weekend = runtime_settings.get(session, "working_week_weekend_days")
    holidays = set(runtime_settings.get(session, "holidays"))
    wanted = runtime_settings.get(session, "checkin_slot_window_working_days")
    days: list[date] = []
    day = first
    while len(days) < wanted:
        if is_working_day(day, weekend, holidays):
            days.append(day)
        day += timedelta(days=1)
    return days


def suggest_slots(
    policy: AccessMapPolicy,
    actor: Actor,
    employee_ref: str,
    from_day: date,
    now: datetime | None = None,
) -> SlotsFound:
    """Up to three times when both are free, for whoever may book (R-02)."""
    session = policy.session
    spec = registry.spec(AGENT)
    if not check_ins._may_book(policy, actor, employee_ref):  # noqa: SLF001
        raise ProblemError(404, "not_found")
    now = now or datetime.now(UTC)
    days = _window(policy, max(from_day, now.astimezone(PAKISTAN).date()))
    start = datetime.combine(days[0], time(0), PAKISTAN)
    end = datetime.combine(days[-1] + timedelta(days=1), time(0), PAKISTAN)
    try:
        found = get_m365().free_busy([actor.person_ref, employee_ref], start, end)
    except M365Error:
        found = {}
    calendars = [found.get(ref) for ref in (actor.person_ref, employee_ref)]
    if any(c is None or not c.available or c.working_hours is None for c in calendars):
        return SlotsFound(False, "A calendar could not be read just now. Pick a time yourself.")
    hours = [c.working_hours for c in calendars]
    request = SlotsRequest(
        busy=tuple(Block(b.start, b.end) for c in calendars for b in c.busy),
        days=tuple(d for d in days if all(WEEKDAYS[d.weekday()] in h.days for h in hours)),
        opens=max(h.start for h in hours),
        closes=min(h.end for h in hours),
        utc_offset_minutes=hours[0].utc_offset_minutes,
        minutes=runtime_settings.get(session, "checkin_slot_minutes"),
        count=runtime_settings.get(session, "checkin_slot_suggestions"),
        not_before=now,
    )
    on = enabled(policy, actor)
    called = runtime.try_call(policy, actor, SLOTS, request)
    if called is None:
        return SlotsFound(False, spec.unavailable_message if on else spec.off_message)
    slots: Slots = called.answer.result
    suggestion = runtime.keep(
        session,
        actor,
        called,
        input_ref=("person", employee_ref),
        output={
            "slots": [{"start": s.start.isoformat(), "end": s.end.isoformat()} for s in slots.slots]
        },
        sources=dict(called.answer.sources),
    )
    return SlotsFound(
        True,
        None if slots.slots else "No time when you are both free in the next few working days.",
        slots.slots,
        tuple(("Suggested times", s) for s in called.answer.sources.values()),
        called.answer.confidence,
        called.answer.provider,
        suggestion,
    )


# ---- the agenda's wording (F26; A-61, A-74) ------------------------------------------------


def _role(check_in: CheckIn, person_ref: str) -> Role:
    return "employee" if person_ref == check_in.employee_person_ref else "manager"


def _ref(check_in: CheckIn, role: str) -> str:
    return check_in.employee_person_ref if role == "employee" else check_in.manager_person_ref


def agenda_text(
    policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, agenda: check_ins.Agenda
) -> str | None:
    """The agenda in the agent's words, or None: the rules' own text is then
    used (A-74). Its facts are the rules' either way; an answer that leaves
    any of them out is not used."""
    request = AgendaRequest(
        kpis_at_risk=tuple(
            AgendaKpi(name, confidence.replace("_", " "))
            for _, name, confidence in agenda.kpis_at_risk
        ),
        feedback_since_last=agenda.feedback_since_last,
        open_actions=tuple(
            AgendaAction(a["text"], _role(check_in, a["owner_person_ref"]), a.get("due_date"))
            for a in agenda.open_actions
        ),
    )
    called = runtime.try_call(policy, actor, AGENDA, request)
    if called is None or called.answer.dropped:
        return None
    wording: AgendaWording = called.answer.result
    lines = ["KPIs at risk:"]
    lines += [f"- {line}" for _, line in wording.kpis] or ["- None"]
    lines.append(f"Feedback: {wording.feedback_line}")
    lines.append("Open actions:")
    for index, line in wording.actions:
        action = agenda.open_actions[index]
        owner = person_name(action["owner_person_ref"]).display_name
        due = f", by {action['due_date']}" if action.get("due_date") else ""
        lines.append(f"- {line} ({owner}{due})")
    if not wording.actions:
        lines.append("- None")
    text = "\n".join(lines)
    runtime.keep(
        policy.session,
        actor,
        called,
        input_ref=("check_in", str(check_in.id)),
        output={"text": text},
        sources=dict(called.answer.sources),
    )
    return text


# ---- the summary draft (F28; A-68, A-75) ---------------------------------------------------


@dataclass(frozen=True)
class Drafted:
    suggestion: AgentSuggestion
    content: dict[str, Any]  # as kept: went_well, to_improve, actions, disagreements
    sources: list[tuple[str, str]]
    left_out: list[str]
    confidence: Confidence
    provider: str


PART_LABELS = {
    "went_well": "What went well",
    "to_improve": "What to improve",
    "actions": "Actions",
    "disagreements": "Where you disagreed",
}


def spoken_lines(check_in: CheckIn, text: str) -> tuple[Spoken, ...]:
    """The stored transcript ("Name: what they said", a line each) as who
    said what, by role. A line that is neither person's is left out."""
    names = {
        person_name(ref).display_name: _role(check_in, ref)
        for ref in (check_in.employee_person_ref, check_in.manager_person_ref)
    }
    lines = []
    for line in text.splitlines():
        name, found, said = line.partition(": ")
        if found and name in names and said.strip():
            lines.append(Spoken(names[name], said.strip()))
    return tuple(lines)


def draft_summary(policy: AccessMapPolicy, actor: Actor, check_in: CheckIn) -> Drafted:
    session = policy.session
    check_ins._organiser(policy, actor, check_in)  # noqa: SLF001
    if "send_summary" not in check_ins.allowed_actions(policy, actor, check_in):
        raise ProblemError(409, "invalid_transition", "A summary cannot be sent just now.")
    if not check_ins.has_transcript(session, check_in):
        raise ProblemError(409, "no_transcript", NO_TRANSCRIPT)
    runtime.require_on(policy, actor, SUMMARY)
    request = SummaryRequest(
        lines=spoken_lines(check_in, transcripts.read(session, policy, actor, check_in)),
        held_on=(check_in.held_at or check_in.starts_at).astimezone(PAKISTAN).date(),
    )
    called = runtime.call(policy, actor, SUMMARY, request)
    draft: SummaryDraft = called.answer.result
    content = {
        "went_well": draft.went_well or "",
        "to_improve": draft.to_improve or "",
        "actions": [
            {
                "text": a.text,
                "owner_person_ref": _ref(check_in, a.owner),
                "due_date": a.due_date.isoformat() if a.due_date else None,
            }
            for a in draft.actions
        ],
        "disagreements": [
            {"person_ref": _ref(check_in, d.speaker), "words": d.words} for d in draft.disagreements
        ],
    }
    suggestion = runtime.keep(
        session,
        actor,
        called,
        # The transcript is never copied here: it is deleted within 30 days (P-05).
        input_ref=("check_in", str(check_in.id)),
        output={"draft": content},
        sources=dict(called.answer.sources),
        detail={"check_in": str(check_in.id)},
    )
    return Drafted(
        suggestion=suggestion,
        content=content,
        sources=[(PART_LABELS[part], source) for part, source in called.answer.sources.items()],
        left_out=sorted(set(called.answer.dropped.values())),
        confidence=called.answer.confidence,
        provider=called.answer.provider,
    )


def _own(policy: AccessMapPolicy, actor: Actor, suggestion_id: uuid.UUID, kind: str, field: str):
    try:
        suggestion = runtime.own(policy.session, actor, AGENT, suggestion_id)
    except ProblemError:
        suggestion = None
    if suggestion is None or suggestion.output_kind != kind:
        raise ProblemError(
            422,
            "not_your_suggestion",
            "Some answers need changing.",
            [
                FieldError(
                    field=field,
                    code="not_your_suggestion",
                    message="This is not a suggestion the Feedback Agent made for you.",
                )
            ],
        )
    return suggestion


def _draft_for(
    policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, suggestion_id: uuid.UUID
) -> AgentSuggestion:
    suggestion = _own(policy, actor, suggestion_id, "summary_draft", "agent_suggestion_id")
    if suggestion.input_ref_id != str(check_in.id):
        raise ProblemError(
            422,
            "not_your_suggestion",
            "Some answers need changing.",
            [
                FieldError(
                    field="agent_suggestion_id",
                    code="not_your_suggestion",
                    message="This draft was made for another check-in.",
                )
            ],
        )
    return suggestion


def _sent_parts(body: Any) -> dict[str, Any]:
    return {
        "went_well": " ".join(body.went_well.split()),
        "to_improve": " ".join(body.to_improve.split()),
        "actions": [
            (" ".join(a["text"].split()), a["owner_person_ref"], a.get("due_date") or None)
            for a in body.actions
        ],
        "disagreements": [
            (d["person_ref"], " ".join(d["words"].split())) for d in body.disagreements
        ],
    }


def _drafted_parts(draft: dict[str, Any]) -> dict[str, Any]:
    return {
        "went_well": draft["went_well"],
        "to_improve": draft["to_improve"],
        "actions": [(a["text"], a["owner_person_ref"], a["due_date"]) for a in draft["actions"]],
        "disagreements": [(d["person_ref"], d["words"]) for d in draft["disagreements"]],
    }


def summary_used(
    policy: AccessMapPolicy,
    actor: Actor,
    check_in: CheckIn,
    suggestion_id: uuid.UUID,
    body: "check_ins.SummaryInput",
) -> AgentSuggestion:
    """The manager sent a summary that started from the draft: "accepted" if
    what went well, what to improve, the actions and the disagreements are as
    drafted, "edited" otherwise. The linked KPIs are the manager's own choice."""
    suggestion = _draft_for(policy, actor, check_in, suggestion_id)
    if suggestion.outcome is not None:
        raise ProblemError(
            422,
            "outcome_recorded",
            "This draft was already used or discarded. Draft again, or write the summary yourself.",
        )
    same = _sent_parts(body) == _drafted_parts(suggestion.output["draft"])
    runtime.record_outcome(policy.session, actor, suggestion, "accepted" if same else "edited")
    return suggestion


def reject_summary(
    policy: AccessMapPolicy, actor: Actor, check_in: CheckIn, suggestion_id: uuid.UUID
) -> AgentSuggestion:
    suggestion = _draft_for(policy, actor, check_in, suggestion_id)
    if suggestion.outcome == "rejected":
        return suggestion
    if suggestion.outcome is not None:
        raise ProblemError(409, "outcome_recorded", "This draft was already used for a summary.")
    runtime.record_outcome(policy.session, actor, suggestion, "rejected")
    return suggestion


# ---- the tone and specificity check (F32; A-66, A-72) --------------------------------------


@dataclass(frozen=True)
class ToneReview:
    suggestion: AgentSuggestion
    findings: tuple[Finding, ...]
    rewrite: str | None
    confidence: Confidence
    provider: str


def fingerprint(text: str) -> str:
    """The same for the same words, whatever the spacing at line ends."""
    plain = "\n".join(" ".join(line.split()) for line in text.strip().splitlines())
    return hashlib.sha256(plain.encode()).hexdigest()


def check_tone(policy: AccessMapPolicy, actor: Actor, kind: str, text: str) -> ToneReview | None:
    """Something to show the giver before their feedback is sent, or None:
    the kind is not checked (A-72), the agent is off or could not answer
    (A-74), or it has nothing to suggest. The feedback is then sent at once."""
    if kind not in TONE_KINDS:
        return None
    called = runtime.try_call(policy, actor, TONE, ToneRequest(text=text, kind=kind))
    if called is None:
        return None
    check: ToneCheck = called.answer.result
    if not check.findings:
        return None
    suggestion = runtime.keep(
        policy.session,
        actor,
        called,
        input_ref=("feedback_text_sha256", fingerprint(text)),
        output={
            "findings": [{"about": f.about, "detail": f.detail} for f in check.findings],
            "rewrite_sha256": fingerprint(check.rewrite) if check.rewrite else None,
        },
        sources=dict(called.answer.sources),
        detail={"kind": kind},
    )
    return ToneReview(
        suggestion, check.findings, check.rewrite, called.answer.confidence, called.answer.provider
    )


def tone_used(
    policy: AccessMapPolicy, actor: Actor, suggestion_id: uuid.UUID, sent_text: str
) -> AgentSuggestion:
    """The giver sent their feedback after seeing the check (A-66)."""
    suggestion = _own(policy, actor, suggestion_id, "tone_rewrite", "tone_suggestion_id")
    if suggestion.outcome is not None:
        raise ProblemError(
            422, "outcome_recorded", "This suggestion was already used. Send your feedback again."
        )
    sent = fingerprint(sent_text)
    if sent == suggestion.output.get("rewrite_sha256"):
        outcome = "accepted"
    elif sent == suggestion.input_ref_id:
        outcome = "rejected"
    else:
        outcome = "edited"
    runtime.record_outcome(policy.session, actor, suggestion, outcome)
    return suggestion
