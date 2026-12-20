"""The stand-in's rules for the Feedback Agent's tasks (plan R2-2C; A-65):
written rules, no AI, the same answer every time for the same input. They are
not clever; they let the screens, the logging and the checks be built and
tested, and they keep transcripts and feedback text inside the system while
U-12 is open.

- A slot: the earliest free time of the asked length on each working day in
  the window, on the half hour, at most one a day.
- The agenda: one plain sentence for each KPI at risk, the feedback count and
  each open action.
- The summary draft: whole sentences as they were said. "Went well" and "to
  improve" are sentences holding a cue phrase ("ahead of plan", "improved";
  "improve", "came in late"). An action is a sentence with "I will" (the
  speaker's) or "you will" / "you send" (the other person's), with a date if
  "by <date>" is in it. A disagreement is what a person said from "I do not
  agree", "I see it differently" and the like to the end of their turn.
- The tone check: flags absolute and harsh words and suggests the same text
  with those words softened; flags feedback too short to act on.
"""

import re
from datetime import datetime, timedelta, timezone
from typing import Any

from app.agents.feedback_task import (
    MAX_ACTIONS,
    AgendaRequest,
    SlotsRequest,
    SummaryRequest,
    ToneRequest,
    slot_is_free,
)
from app.agents.stand_in import _due_date

STEP = timedelta(minutes=30)


# ---- a slot --------------------------------------------------------------------------------


def slots(request: SlotsRequest) -> dict[str, Any]:
    zone = timezone(timedelta(minutes=request.utc_offset_minutes))
    length = timedelta(minutes=request.minutes)
    found = []
    for day in request.days:
        if len(found) >= request.count:
            break
        start = datetime.combine(day, request.opens, zone)
        closes = datetime.combine(day, request.closes, zone)
        while start + length <= closes:
            if slot_is_free(request, start, start + length) is None:
                found.append({"start": start.isoformat(), "end": (start + length).isoformat()})
                break
            start += STEP
    return {"slots": found}


# ---- the agenda ----------------------------------------------------------------------------


def agenda(request: AgendaRequest) -> dict[str, Any]:
    count = request.feedback_since_last
    if count == 0:
        feedback_line = "No feedback has come in since the last check-in."
    elif count == 1:
        feedback_line = "1 piece of feedback has come in since the last check-in. Go through it."
    else:
        feedback_line = (
            f"{count} pieces of feedback have come in since the last check-in. Go through them."
        )
    return {
        "kpis": [
            {
                "name": kpi.name,
                "line": f"{kpi.name}: marked {kpi.status}. Agree what would bring it back.",
            }
            for kpi in request.kpis_at_risk
        ],
        "feedback_line": feedback_line,
        "actions": [
            {"index": i, "line": f"{action.text}: is it done?"}
            for i, action in enumerate(request.open_actions)
        ],
    }


# ---- the summary draft ---------------------------------------------------------------------

_SENTENCE_END = re.compile(r"(?<=[.!?۔])\s+")
WENT_WELL = re.compile(
    r"ahead of plan|\bimproved\b|went well\b|\bon track\b|made the difference|"
    r"good work|well done|how clear",
    re.IGNORECASE,
)
TO_IMPROVE = re.compile(
    r"\bimprove\b|\bwork on\b|came in late|\bat risk\b|\bbacklog\b|went up\b", re.IGNORECASE
)
OPENER = re.compile(r"^(let's|let us|hello|hi|thanks for)\b", re.IGNORECASE)
MINE = re.compile(r"\bI will\b", re.IGNORECASE)
YOURS = re.compile(r"\byou will\b|\byou send\b", re.IGNORECASE)
DISAGREE = re.compile(
    r"I do not agree|I don't agree|I disagree|I see it differently|I still think|"
    r"matters more",
    re.IGNORECASE,
)
LEAD_IN = re.compile(r"^(actions:|yes\.|and|good\.|noted\.)\s+", re.IGNORECASE)
MAX_SENTENCES = 3


def sentences(text: str) -> list[str]:
    return [s for s in (part.strip() for part in _SENTENCE_END.split(text)) if s]


def _other(role: str) -> str:
    return "manager" if role == "employee" else "employee"


def summary(request: SummaryRequest) -> dict[str, Any]:
    went_well: list[str] = []
    to_improve: list[str] = []
    actions: list[dict[str, Any]] = []
    disagreements: dict[str, str] = {}
    for line in request.lines:
        said = sentences(line.text)
        for i, sentence in enumerate(said):
            if DISAGREE.search(sentence) and line.speaker not in disagreements:
                # From the cue to the end of their turn, word for word.
                disagreements[line.speaker] = " ".join(said[i:])
            if sentence.endswith("?") or OPENER.search(sentence):
                continue
            mine, yours = MINE.search(sentence), YOURS.search(sentence)
            if (mine or yours) and len(actions) < MAX_ACTIONS:
                text = sentence
                while (trimmed := LEAD_IN.sub("", text)) != text:
                    text = trimmed
                due = _due_date(sentence, request.held_on.year)[0]
                actions.append(
                    {
                        "text": text[:1].upper() + text[1:],
                        "owner": line.speaker if mine else _other(line.speaker),
                        "due_date": due.isoformat() if due else None,
                    }
                )
            elif WENT_WELL.search(sentence):
                went_well.append(sentence)
            elif TO_IMPROVE.search(sentence):
                to_improve.append(sentence)
    return {
        "went_well": " ".join(went_well[:MAX_SENTENCES]) or None,
        "to_improve": " ".join(to_improve[:MAX_SENTENCES]) or None,
        "actions": actions,
        "disagreements": [
            {"speaker": speaker, "words": words} for speaker, words in disagreements.items()
        ],
    }


# ---- the tone and specificity check --------------------------------------------------------

# The word, what to say about it, and what the rewrite puts in its place.
HARSH: dict[str, tuple[str, str]] = {
    "always": ("“always” is absolute. Say how often, or name the occasion.", "often"),
    "never": ("“never” is absolute. Say how often, or name the occasion.", "rarely"),
    "lazy": ("“lazy” judges the person. Describe what was not done.", "not doing what was agreed"),
    "useless": ("“useless” judges the person. Describe what did not work.", "not useful"),
    "terrible": ("“terrible” is harsh. Describe what fell short.", "below what was needed"),
    "stupid": ("“stupid” is an insult. Describe what went wrong.", "not thought through"),
    "incompetent": (
        "“incompetent” judges the person. Describe what was missing.",
        "not yet at the level needed",
    ),
    "hopeless": ("“hopeless” judges the person. Describe what was missing.", "struggling"),
    "pathetic": ("“pathetic” is an insult. Describe what fell short.", "disappointing"),
    "worst": ("“worst” is absolute. Describe what fell short.", "weakest"),
}
_HARSH = re.compile(rf"\b({'|'.join(HARSH)})\b", re.IGNORECASE)
MIN_WORDS = 4


def tone(request: ToneRequest) -> dict[str, Any]:
    findings: list[dict[str, str]] = []
    seen: set[str] = set()
    for match in _HARSH.finditer(request.text):
        word = match.group().lower()
        if word not in seen:
            seen.add(word)
            findings.append({"about": "tone", "detail": HARSH[word][0]})

    def soften(match: re.Match[str]) -> str:
        softer = HARSH[match.group().lower()][1]
        return softer[:1].upper() + softer[1:] if match.group()[:1].isupper() else softer

    rewrite = _HARSH.sub(soften, request.text) if seen else None
    if len(request.text.split()) < MIN_WORDS:
        findings.append(
            {
                "about": "specificity",
                "detail": "Too short to act on. Say what happened and what you would like to see.",
            }
        )
    return {"findings": findings, "rewrite": rewrite}
