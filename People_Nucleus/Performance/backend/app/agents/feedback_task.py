"""The Feedback Agent's four tasks (plan R2-2C; plain BRD sections 6 and 11):
a slot for a check-in, the agenda's wording, the summary draft from a
consented transcript, and the tone and specificity check on feedback.

- Every task is local-only (A-65): it is answered by the written rules inside
  the backend whatever provider is configured, so no transcript, feedback
  text or calendar leaves the system while U-12 is open.
- What a task is given is its request type and nothing else. The two people
  are "employee" and "manager" there, never a name or a person reference.
- What comes back is read part by part and only what holds up is kept:
  - a slot must be free for both, in working hours, on a day in the window;
  - an agenda line must be about a KPI or an action it was given, and hold
    no number from nowhere;
  - a summary's "went well" and "to improve" are withheld whole if they hold
    a number that was not spoken (A-39); an action's date is kept only if it
    was spoken; a disagreement's words must appear word for word in what
    that person said, or it is dropped ("never invent a quote", A-68);
  - a rewrite holds no number the giver did not write.
- Confidence is by written rules over what held up (A-38).
"""

import calendar
import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Literal

from app.agents import answers
from app.agents.gateway import Confidence, GatewayError, Reading, Task

Role = Literal["employee", "manager"]
ROLES: tuple[Role, ...] = ("employee", "manager")
SUMMARY_TEXT_MAX, ACTION_MAX, WORDS_MAX = 2000, 500, 1000
MAX_ACTIONS, MAX_DISAGREEMENTS = 3, 4
LINE_MAX = 300


def _object(answer: Any) -> dict[str, Any]:
    if not isinstance(answer, dict):
        raise GatewayError("The provider's answer was not an object.")
    return answer


def _list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _moment(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        found = datetime.fromisoformat(value.strip())
    except ValueError:
        return None
    return found if found.tzinfo is not None else None


# ---- a slot for the check-in (F26; A-73) ---------------------------------------------------


@dataclass(frozen=True)
class Block:
    start: datetime
    end: datetime


@dataclass(frozen=True)
class SlotsRequest:
    """Both calendars' busy times, merged, and where a slot may fall."""

    busy: tuple[Block, ...]
    days: tuple[date, ...]  # working days in the window, in Pakistan time
    opens: time
    closes: time
    utc_offset_minutes: int
    minutes: int
    count: int
    not_before: datetime


@dataclass(frozen=True)
class Slots:
    slots: tuple[Block, ...]


def slots_messages(request: SlotsRequest) -> list[dict[str, str]]:
    busy = "; ".join(f"{b.start.isoformat()} to {b.end.isoformat()}" for b in request.busy)
    return [
        {
            "role": "system",
            "content": (
                "Propose times for a meeting of two people. Reply with one JSON object: "
                '{"slots": [{"start": ISO date-time with offset, "end": the same}]}. '
                "Each slot is exactly the length asked for, inside working hours, on one of "
                "the days given, and overlaps no busy time. At most one slot a day."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Length: {request.minutes} minutes. How many: {request.count}. "
                f"Days: {', '.join(d.isoformat() for d in request.days)}. "
                f"Working hours: {request.opens:%H:%M} to {request.closes:%H:%M}, "
                f"UTC offset {request.utc_offset_minutes} minutes. "
                f"Not before {request.not_before.isoformat()}. Busy: {busy or 'nothing'}."
            ),
        },
    ]


def slot_is_free(request: SlotsRequest, start: datetime, end: datetime) -> str | None:
    """Why a slot cannot be offered, or None when it can."""
    zone = timezone(timedelta(minutes=request.utc_offset_minutes))
    local_start, local_end = start.astimezone(zone), end.astimezone(zone)
    if end - start != timedelta(minutes=request.minutes):
        return "Not the length asked for."
    if local_start.date() not in request.days or local_end.date() != local_start.date():
        return "Not on a working day in the window."
    if local_start.time() < request.opens or local_end.time() > request.closes:
        return "Outside working hours."
    if start < request.not_before:
        return "Already past."
    if any(start < b.end and b.start < end for b in request.busy):
        return "One of the two is busy then."
    return None


def read_slots(request: SlotsRequest, answer: Any) -> Reading:
    kept: list[Block] = []
    dropped: dict[str, str] = {}
    for i, item in enumerate(_list(_object(answer).get("slots"))):
        start = _moment(item.get("start")) if isinstance(item, dict) else None
        end = _moment(item.get("end")) if isinstance(item, dict) else None
        if start is None or end is None:
            dropped[f"slots.{i}"] = "Not a time."
            continue
        why = slot_is_free(request, start, end)
        if why is None and any(start < k.end and k.start < end for k in kept):
            why = "Overlaps another slot offered."
        if why is None and len(kept) >= request.count:
            why = "More than were asked for."
        if why is not None:
            dropped[f"slots.{i}"] = why
            continue
        kept.append(Block(start, end))
    kept.sort(key=lambda b: b.start)
    return Reading(
        result=Slots(tuple(kept)),
        sources={"slots": "Both calendars' busy times and working hours."},
        dropped=dropped,
    )


def slots_confidence(reading: Reading) -> Confidence:
    found: Slots = reading.result
    if reading.dropped:
        return Confidence("medium", "Some times were left out because one of you is not free.")
    if not found.slots:
        return Confidence("high", "Neither calendar has a free time in common in the window.")
    return Confidence("high", "Both calendars show these times as free.")


SLOTS = Task(
    name="feedback.slots",
    agent="feedback",
    output_kind="slot_suggestion",
    request_type=SlotsRequest,
    messages=slots_messages,
    read=read_slots,
    confidence=slots_confidence,
    local_only=True,
)


# ---- the agenda's wording (F26; A-61, A-74) ------------------------------------------------


@dataclass(frozen=True)
class AgendaKpi:
    name: str
    status: str  # "at risk" or "off track"


@dataclass(frozen=True)
class AgendaAction:
    text: str
    owner: Role
    due_date: str | None


@dataclass(frozen=True)
class AgendaRequest:
    """The agenda's facts, worked out by rules (`check_ins.agenda`)."""

    kpis_at_risk: tuple[AgendaKpi, ...]
    feedback_since_last: int
    open_actions: tuple[AgendaAction, ...]


@dataclass(frozen=True)
class AgendaWording:
    kpis: tuple[tuple[str, str], ...]  # KPI name, the line about it
    feedback_line: str | None
    actions: tuple[tuple[int, str], ...]  # which open action, the line about it


def agenda_messages(request: AgendaRequest) -> list[dict[str, str]]:
    kpis = "; ".join(f"{k.name} ({k.status})" for k in request.kpis_at_risk) or "none"
    actions = (
        "; ".join(f"{i}: {a.text} ({a.owner})" for i, a in enumerate(request.open_actions))
        or "none"
    )
    return [
        {
            "role": "system",
            "content": (
                "Word the agenda of a check-in between a manager and an employee. Reply with "
                'one JSON object: {"kpis": [{"name": the KPI name exactly as given, "line": '
                'one sentence}], "feedback_line": one sentence, "actions": [{"index": the '
                'action\'s number, "line": one sentence}]}. Use only what you are given. '
                "Never add a number. Do not judge the person."
            ),
        },
        {
            "role": "user",
            "content": (
                f"KPIs at risk: {kpis}. Feedback received since the last check-in: "
                f"{request.feedback_since_last}. Open actions: {actions}."
            ),
        },
    ]


def read_agenda(request: AgendaRequest, answer: Any) -> Reading:
    answer = _object(answer)
    given = " ".join(
        [k.name for k in request.kpis_at_risk]
        + [f"{a.text} {a.due_date or ''}" for a in request.open_actions]
    )
    allowed = answers.numbers_in(given) | answers.numbers_in(str(request.feedback_since_last))
    dropped: dict[str, str] = {}

    def line(value: Any, part: str) -> str | None:
        found = answers.text(value, LINE_MAX)
        if found is None:
            dropped[part] = "No usable line was given."
        elif answers.withhold_unsupported(found, allowed):
            dropped[part] = "The line has a number that is not in the agenda's facts."
            found = None
        return found

    names = {k.name for k in request.kpis_at_risk}
    kpis: dict[str, str] = {}
    for i, item in enumerate(_list(answer.get("kpis"))):
        name = item.get("name") if isinstance(item, dict) else None
        if name not in names:
            dropped[f"kpis.{i}"] = "Not one of the KPIs at risk."
        elif name not in kpis and (found := line(item.get("line"), f"kpis.{i}")):
            kpis[name] = found
    for name in names - set(kpis):
        dropped.setdefault(f"kpi:{name}", "No line was given for this KPI.")

    actions: dict[int, str] = {}
    for i, item in enumerate(_list(answer.get("actions"))):
        index = item.get("index") if isinstance(item, dict) else None
        known = isinstance(index, int) and not isinstance(index, bool)
        if not known or not 0 <= index < len(request.open_actions):
            dropped[f"actions.{i}"] = "Not one of the open actions."
        elif index not in actions and (found := line(item.get("line"), f"actions.{i}")):
            actions[index] = found
    for index in set(range(len(request.open_actions))) - set(actions):
        dropped.setdefault(f"action:{index}", "No line was given for this action.")

    feedback_line = line(answer.get("feedback_line"), "feedback_line")
    sources = {}
    if kpis:
        sources["kpis"] = "The latest progress recorded on their KPIs."
    if feedback_line:
        sources["feedback"] = "Feedback about them recorded since the last check-in."
    if actions:
        sources["actions"] = "The actions in the last check-in summary."
    return Reading(
        result=AgendaWording(
            kpis=tuple((k.name, kpis[k.name]) for k in request.kpis_at_risk if k.name in kpis),
            feedback_line=feedback_line,
            actions=tuple(sorted(actions.items())),
        ),
        sources=sources,
        dropped=dropped,
    )


def agenda_confidence(reading: Reading) -> Confidence:
    if reading.dropped:
        return Confidence("low", "Part of the agenda could not be worded from its facts.")
    return Confidence("high", "Every line comes from the agenda's facts.")


AGENDA = Task(
    name="feedback.agenda",
    agent="feedback",
    output_kind="agenda",
    request_type=AgendaRequest,
    messages=agenda_messages,
    read=read_agenda,
    confidence=agenda_confidence,
    local_only=True,
)


# ---- the summary draft (F28; A-68, A-75) ---------------------------------------------------


@dataclass(frozen=True)
class Spoken:
    speaker: Role
    text: str


@dataclass(frozen=True)
class SummaryRequest:
    """A consented transcript, line by line, and the day it was held."""

    lines: tuple[Spoken, ...]
    held_on: date


@dataclass(frozen=True)
class DraftAction:
    text: str
    owner: Role
    due_date: date | None


@dataclass(frozen=True)
class DraftDisagreement:
    speaker: Role
    words: str


@dataclass(frozen=True)
class SummaryDraft:
    went_well: str | None
    to_improve: str | None
    actions: tuple[DraftAction, ...] = field(default_factory=tuple)
    disagreements: tuple[DraftDisagreement, ...] = field(default_factory=tuple)


def summary_messages(request: SummaryRequest) -> list[dict[str, str]]:
    return [
        {
            "role": "system",
            "content": (
                "Draft the summary of a check-in between a manager and an employee from its "
                'transcript. Reply with one JSON object: {"went_well": text, "to_improve": '
                'text, "actions": [{"text": text, "owner": "employee" or "manager", '
                '"due_date": "YYYY-MM-DD" or null}], "disagreements": [{"speaker": "employee" '
                'or "manager", "words": that person\'s own words, copied exactly}]}. Use only '
                "what was said. Never invent a number, a date or a quote. Where the two "
                "disagreed, give each person's own words. Do not judge the person. "
                f"The check-in was held on {request.held_on.isoformat()}."
            ),
        },
        {
            "role": "user",
            "content": "\n".join(f"{line.speaker}: {line.text}" for line in request.lines),
        },
    ]


def _plain(text: str) -> str:
    return " ".join(text.split())


_MONTH_NAMES = {
    n: (calendar.month_name[n], calendar.month_abbr[n]) for n in range(1, 13)
}  # 1: ("January", "Jan")


def date_was_spoken(day: date, lines: tuple[Spoken, ...]) -> bool:
    """A date is kept only if it was said: "17 February" or 2027-02-17."""
    full, short = _MONTH_NAMES[day.month]
    written = re.compile(
        rf"(?<!\d){day.day}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:{full}|{short})\b"
        rf"|\b(?:{full}|{short})\s+{day.day}(?!\d)|{day.isoformat()}",
        re.IGNORECASE,
    )
    return any(written.search(answers.ascii_digits(line.text)) for line in lines)


def read_summary(request: SummaryRequest, answer: Any) -> Reading:
    answer = _object(answer)
    said = " ".join(line.text for line in request.lines)
    spoken_numbers = answers.numbers_in(said)
    by_speaker = {
        role: [_plain(line.text) for line in request.lines if line.speaker == role]
        for role in ROLES
    }
    dropped: dict[str, str] = {}
    withheld = None

    texts: dict[str, str | None] = {}
    for part in ("went_well", "to_improve"):
        texts[part] = answers.text(answer.get(part), SUMMARY_TEXT_MAX)
        if texts[part] and answers.withhold_unsupported(texts[part], spoken_numbers):
            withheld = "The summary has a number that was not said in the check-in."

    actions: list[DraftAction] = []
    for i, item in enumerate(_list(answer.get("actions"))):
        text = answers.text(item.get("text"), ACTION_MAX) if isinstance(item, dict) else None
        owner = item.get("owner") if isinstance(item, dict) else None
        if text is None or owner not in ROLES:
            dropped[f"actions.{i}"] = "No usable action or owner was given."
            continue
        if len(actions) >= MAX_ACTIONS:
            dropped[f"actions.{i}"] = f"A summary takes {MAX_ACTIONS} actions."
            continue
        due = answers.iso_date(item.get("due_date"))
        if due is not None and not date_was_spoken(due, request.lines):
            dropped[f"actions.{i}.due_date"] = "This date was not said in the check-in."
            due = None
        actions.append(DraftAction(text, owner, due))

    disagreements: list[DraftDisagreement] = []
    for i, item in enumerate(_list(answer.get("disagreements"))):
        speaker = item.get("speaker") if isinstance(item, dict) else None
        words = answers.text(item.get("words"), WORDS_MAX) if isinstance(item, dict) else None
        if speaker not in ROLES or words is None:
            dropped[f"disagreements.{i}"] = "No usable speaker or words were given."
        elif not any(words in line for line in by_speaker[speaker]):
            # A-68: never invent a quote.
            dropped[f"disagreements.{i}"] = "These are not that person's own words."
        elif len(disagreements) >= MAX_DISAGREEMENTS:
            dropped[f"disagreements.{i}"] = f"A draft takes {MAX_DISAGREEMENTS} disagreements."
        else:
            disagreements.append(DraftDisagreement(speaker, words))

    sources = {}
    if texts["went_well"]:
        sources["went_well"] = "What was said in the check-in."
    if texts["to_improve"]:
        sources["to_improve"] = "What was said in the check-in."
    if actions:
        sources["actions"] = "What each person said they or the other would do."
    if disagreements:
        sources["disagreements"] = "Each person's own words, copied from the transcript."
    return Reading(
        result=SummaryDraft(
            texts["went_well"], texts["to_improve"], tuple(actions), tuple(disagreements)
        ),
        sources=sources,
        dropped=dropped,
        withheld=withheld,
    )


def summary_confidence(reading: Reading) -> Confidence:
    draft: SummaryDraft = reading.result
    if not (draft.went_well and draft.to_improve):
        return Confidence(
            "low", "The transcript did not give both what went well and what to improve."
        )
    if reading.dropped:
        return Confidence(
            "medium", "Some parts were left out because they were not said in the check-in."
        )
    return Confidence("medium", "Drafted from the transcript. Check it against what was said.")


SUMMARY = Task(
    name="feedback.summary",
    agent="feedback",
    output_kind="summary_draft",
    request_type=SummaryRequest,
    messages=summary_messages,
    read=read_summary,
    confidence=summary_confidence,
    local_only=True,
)


# ---- the tone and specificity check (F32; A-66, A-72) --------------------------------------

FINDING_KINDS = ("tone", "specificity")
MAX_FINDINGS = 6


@dataclass(frozen=True)
class ToneRequest:
    """The giver's words and the kind of feedback. Nothing about either person."""

    text: str
    kind: str


@dataclass(frozen=True)
class Finding:
    about: str  # "tone" or "specificity"
    detail: str


@dataclass(frozen=True)
class ToneCheck:
    findings: tuple[Finding, ...]
    rewrite: str | None


def tone_messages(request: ToneRequest) -> list[dict[str, str]]:
    return [
        {
            "role": "system",
            "content": (
                f"Check a piece of {request.kind} feedback for tone and for how specific it "
                'is. Reply with one JSON object: {"findings": [{"about": "tone" or '
                '"specificity", "detail": one short sentence}], "rewrite": the feedback '
                "rewritten, or null}. With nothing to suggest, give no findings and a null "
                "rewrite. Keep the giver's meaning. Never add a fact or a number. Do not "
                "judge either person."
            ),
        },
        {"role": "user", "content": request.text},
    ]


def _lines(value: Any, limit: int) -> str | None:
    """As `answers.text`, keeping the line breaks a person typed."""
    if not isinstance(value, str):
        return None
    kept = "\n".join(" ".join(line.split()) for line in value.strip().splitlines())
    return kept[:limit] or None


def read_tone(request: ToneRequest, answer: Any) -> Reading:
    answer = _object(answer)
    dropped: dict[str, str] = {}
    findings: list[Finding] = []
    for i, item in enumerate(_list(answer.get("findings"))[:MAX_FINDINGS]):
        about = item.get("about") if isinstance(item, dict) else None
        detail = answers.text(item.get("detail"), LINE_MAX) if isinstance(item, dict) else None
        if about not in FINDING_KINDS or detail is None:
            dropped[f"findings.{i}"] = "Not a usable finding."
        else:
            findings.append(Finding(about, detail))
    rewrite = _lines(answer.get("rewrite"), len(request.text) + 2000)
    if rewrite is not None and not findings:
        dropped["rewrite"] = "A rewrite with nothing found to change."
        rewrite = None
    if rewrite is not None and answers.withhold_unsupported(
        rewrite, answers.numbers_in(request.text)
    ):
        dropped["rewrite"] = "The rewrite has a number that is not in the giver's words."
        rewrite = None
    if rewrite is not None and _plain(rewrite) == _plain(request.text):
        rewrite = None
    return Reading(
        result=ToneCheck(tuple(findings), rewrite),
        sources={"findings": "Your own words."},
        dropped=dropped,
    )


def tone_confidence(reading: Reading) -> Confidence:
    check: ToneCheck = reading.result
    if not check.findings:
        return Confidence("high", "Nothing to suggest.")
    if check.rewrite is None:
        return Confidence("medium", "No rewrite could be suggested from your words alone.")
    return Confidence("medium", "The rewrite keeps your words and changes only what is marked.")


TONE = Task(
    name="feedback.tone",
    agent="feedback",
    output_kind="tone_rewrite",
    request_type=ToneRequest,
    messages=tone_messages,
    read=read_tone,
    confidence=tone_confidence,
    local_only=True,
)
