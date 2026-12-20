"""The Scorecard Forecast Agent's one task: the one-page ELT note after a
month-end close (plan R2-3C; plain BRD section 7: "it writes a one-page note
to the ELT after each month-end close"; AGT-05 `*`: "note drafted by model").

- The projections themselves are worked out in code (`forecast_method.py`);
  the note only puts them into words. What the task is given is its request
  type and nothing else: the scorecard's name, the month, the projected
  score and each line's name, unit, likely value, range, band and run-rate
  needed, already rounded for showing. No person is named.
- It is local-only for now (A-144): answered by the written rules inside the
  backend whatever provider is configured, so no unpublished result leaves
  the system until the owner or Finance agree (X-20).
- Cite or stay silent (A-39): a note with one number that is not in its
  request is withheld whole, and the call is logged as a citation failure.
- Confidence by written rules (A-38): never above medium, since it is prose
  a person must read before sending.
"""

from dataclasses import astuple, dataclass, fields
from typing import Any

from app.agents import answers
from app.agents.gateway import Confidence, GatewayError, Reading, Task

NOTE_MAX = 4000


@dataclass(frozen=True)
class NoteLine:
    name: str
    unit: str  # empty when the line has none
    likely: str
    low: str
    high: str
    band: str  # "on track", "at risk", "off track" or "no levels"
    needed_target: str | None  # each month left, on average; "at most" when lower is better
    lower_is_better: bool


@dataclass(frozen=True)
class NoteRequest:
    scorecard: str
    plan_year: int
    month: str  # "March": the last closed month
    score_likely: str | None  # percentages, or None until every line has a credit
    score_low: str | None
    score_high: str | None
    line_count: int
    on_track: int
    at_risk: int
    off_track: int
    lines: tuple[NoteLine, ...]


def _words(request: NoteRequest) -> str:
    """Everything the request says, for the numbers a note may use."""
    parts: list[str] = []
    for f in fields(request):
        value = getattr(request, f.name)
        if f.name == "lines":
            parts += [str(v) for line in value for v in astuple(line) if v is not None]
        elif value is not None:
            parts.append(str(value))
    return " ".join(parts)


def note_messages(request: NoteRequest) -> list[dict[str, str]]:
    lines = "\n".join(
        f"- {line.name}: likely {line.likely} {line.unit} (range {line.low} to {line.high}), "
        f"{line.band}; needed a month for target: {line.needed_target or 'none'}"
        + (" (at most; lower is better)" if line.lower_is_better else "")
        for line in request.lines
    )
    score = (
        f"{request.score_likely}% (range {request.score_low}% to {request.score_high}%)"
        if request.score_likely
        else "not available"
    )
    return [
        {
            "role": "system",
            "content": (
                "Write a one-page note to a company's executive leadership team about where a "
                "scorecard will land at year-end. Reply with one JSON object: "
                '{"text": the note, in plain English, at most 400 words}. Use only the figures '
                "given, written exactly as given; never work out a new number. Say which "
                "measures are off track or at risk first. Say it is a forecast and is never "
                "used for pay, and that Finance's official forecast is the reference number."
            ),
        },
        {
            "role": "user",
            "content": (
                f"{request.scorecard}, forecast after the {request.month} {request.plan_year} "
                f"close. Projected score: {score}. Measures: {request.line_count}; on track "
                f"{request.on_track}, at risk {request.at_risk}, off track "
                f"{request.off_track}.\n{lines}"
            ),
        },
    ]


def read_note(request: NoteRequest, answer: Any) -> Reading:
    if not isinstance(answer, dict):
        raise GatewayError("The provider's answer was not an object.")
    raw = answer.get("text")
    text = None
    if isinstance(raw, str):
        # A page: paragraphs kept, spaces inside each line tidied.
        text = "\n".join(" ".join(line.split()) for line in raw.strip().splitlines())[:NOTE_MAX]
    withheld = None
    if text and answers.withhold_unsupported(text, answers.numbers_in(_words(request))):
        withheld = "The note has a number that is not in the forecast."
    sources = (
        {"text": f"The forecast for {request.scorecard} after the {request.month} close."}
        if text
        else {}
    )
    return Reading(result=text, sources=sources, withheld=withheld)


def note_confidence(reading: Reading) -> Confidence:
    return Confidence("medium", "Drafted from the forecast's figures. Read it before sending.")


NOTE = Task(
    name="forecast.note",
    agent="forecast",
    output_kind="elt_note",
    request_type=NoteRequest,
    messages=note_messages,
    read=read_note,
    confidence=note_confidence,
    local_only=True,
)
