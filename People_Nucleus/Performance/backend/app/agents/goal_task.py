"""The Goal Agent's one task: a KPI draft from a person's own words (plan 2C,
moved onto the general gateway in plan R2-1B).

- What goes out is exactly `GoalDraftRequest`: the person's own words, the
  plan year, the text of their own goals from the year before (A-106, owner,
  20 Oct 2026: the start of each person's context pack) and, under the
  manager rule (A-105), the text of their direct manager's goals, so the
  draft supports one of them. Nothing about the person (who they are, their
  grade, unit, their manager's name, or any protected characteristic) is in it.
- A number is kept only if it stands in the person's own words, in one of the
  manager's goals or in their own goals last year, and says which, so the
  agent never shows a figure it made up. Each field is read on its own.
- Under the BRD cascade rule (DM-05) nothing but the words and the year goes
  out: candidate parents are ranked inside the backend (`goal_agent.py`;
  T-12 is open), so scorecard lines never leave.
- Confidence (A-38): high when nothing was dropped and the draft is specific
  and measurable; low when the kind or the name had to be filled in, or both
  checks flagged; medium otherwise.
"""

from dataclasses import dataclass, field
from typing import Any, Literal

from app.agents import answers
from app.agents.gateway import (
    Answer,
    Confidence,
    GatewayError,
    Provider,
    Reading,
    Task,
    ask,
)
from app.goals.content import KpiContent

KPI_TYPES = ("quant_up", "quant_down", "milestone", "qualitative")
NUMBER_FIELDS = ("baseline", "threshold", "target", "stretch")
NAME_MAX, UNIT_MAX, EVIDENCE_MAX, DETAIL_MAX = 300, 50, 500, 300
CheckResult = Literal["pass", "flag"]


@dataclass(frozen=True)
class GoalDraftRequest:
    """Everything a provider is given. Keep it this small."""

    text: str
    plan_year: int
    # The direct manager's goals, as text only (A-105); empty under DM-05.
    above: tuple[str, ...] = ()
    # The person's own goals from the plan year before, as text only (A-106).
    history: tuple[str, ...] = ()


@dataclass(frozen=True)
class Check:
    result: CheckResult
    detail: str


@dataclass(frozen=True)
class GoalReading:
    content: KpiContent
    specific: Check
    measurable: Check
    aligned_with: int | None = None  # index into the request's `above`


@dataclass(frozen=True)
class GoalDraft:
    content: KpiContent
    specific: Check
    measurable: Check
    # Where each drafted field came from, by field name, in plain English.
    sources: dict[str, str]
    provider: str
    model: str | None
    latency_ms: int
    # Fields the provider gave that were left out, and why (kept with the suggestion).
    dropped: dict[str, str] = field(default_factory=dict)
    # Which of the manager's goals the draft supports (index into `above`).
    aligned_with: int | None = None
    confidence: Confidence = Confidence("medium", "")
    tokens_in: int | None = None
    tokens_out: int | None = None


SYSTEM_PROMPT = """You turn an employee's goal, written in plain English or Urdu, into a draft KPI.
Reply with one JSON object and nothing else, with these keys:
- "kpi_type": "quant_up" (a number, higher is better), "quant_down" (a number, lower is better),
  "milestone" (done by a date) or "qualitative" (judged on evidence).
- "name": the KPI in one specific, measurable English sentence, at most 300 characters.
- "unit": what the number counts, at most 50 characters, or null.
- "baseline", "threshold", "target", "stretch": numbers as strings, or null.
  Use only numbers the employee wrote{numbers_too}. Never invent or estimate a number.
- "due_date": "YYYY-MM-DD" or null. The plan year is {plan_year}.
- "evidence_source": where progress can be checked, only if the employee said so, else null.
- "specific": {{"result": "pass" or "flag", "detail": one short sentence}}.
- "measurable": {{"result": "pass" or "flag", "detail": one short sentence}}.{aligned_key}
Do not add any other key. Do not address the employee. Do not judge the person.{context}"""

HISTORY_BLOCK = """

The employee's own goals for {year} were:
{goals}
Use them as context: keep the new KPI consistent with them where the employee's words point
that way, and raise the ambition where last year's goal suggests it."""

ABOVE_BLOCK = """

The employee's manager has set these goals, numbered:
{goals}
Draft the KPI so that it clearly supports one of them, in the employee's own area of work."""
ALIGNED_KEY = """
- "aligned_with": the number of the manager's goal the KPI supports, or null."""


def messages(request: GoalDraftRequest) -> list[dict[str, str]]:
    """Exactly what a real model is sent: the employee's words, the plan year
    and, when given, the text of their manager's goals."""
    goals = "\n".join(f"{i}. {goal}" for i, goal in enumerate(request.above, start=1))
    last_year = "\n".join(f"- {goal}" for goal in request.history)
    where = [
        *(["the manager's goals"] if request.above else []),
        *(["the employee's own goals last year"] if request.history else []),
    ]
    system = SYSTEM_PROMPT.format(
        plan_year=request.plan_year,
        numbers_too=f" or that stand in {' or '.join(where)}" if where else "",
        aligned_key=ALIGNED_KEY if request.above else "",
        context=(
            HISTORY_BLOCK.format(year=request.plan_year - 1, goals=last_year)
            if request.history
            else ""
        )
        + (ABOVE_BLOCK.format(goals=goals) if request.above else ""),
    )
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": request.text},
    ]


def _check(value: Any, fallback: str) -> Check:
    if isinstance(value, dict) and value.get("result") in ("pass", "flag"):
        return Check(value["result"], answers.text(value.get("detail"), DETAIL_MAX) or fallback)
    return Check("flag", fallback)


def read(request: GoalDraftRequest, answer: Any) -> Reading:
    """Turn a provider's answer into a draft, keeping only what holds up."""
    if not isinstance(answer, dict):
        raise GatewayError("The provider's answer was not an object.")
    dropped: dict[str, str] = {}
    stated = answers.numbers_in(request.text)
    from_above = answers.numbers_in(" ".join(request.above)) - stated
    from_history = answers.numbers_in(" ".join(request.history)) - stated - from_above
    given_sources = answer.get("sources") if isinstance(answer.get("sources"), dict) else {}
    values: dict[str, Any] = {
        "kpi_type": answer.get("kpi_type") if answer.get("kpi_type") in KPI_TYPES else None,
        "name": answers.text(answer.get("name"), NAME_MAX),
        "unit": answers.text(answer.get("unit"), UNIT_MAX),
        "evidence_source": answers.text(answer.get("evidence_source"), EVIDENCE_MAX),
        "due_date": answers.iso_date(answer.get("due_date")),
    }
    for name in NUMBER_FIELDS:
        number = answers.number(answer.get(name))
        if number is not None and number not in stated | from_above | from_history:
            where = [
                *(["their manager's goals"] if request.above else []),
                *(["their goals last year"] if request.history else []),
            ]
            dropped[name] = (
                f"This number is not in the person's own words or {' or '.join(where)}."
                if where
                else "This number is not in the person's own words."
            )
            number = None
        values[name] = number
    if values["kpi_type"] is None:
        values["kpi_type"] = "qualitative"
        dropped["kpi_type"] = "No usable kind of KPI was given."
    if values["name"] is None:
        values["name"] = " ".join(request.text.split())[:NAME_MAX]
        dropped["name"] = "No usable name was given; the person's own words are used."

    sources = {}
    for name, value in values.items():
        if value is None:
            continue
        stated_source = answers.text(given_sources.get(name), DETAIL_MAX)
        if name in NUMBER_FIELDS and value in from_above:
            sources[name] = "From your manager's goal."
        elif name in NUMBER_FIELDS and value in from_history:
            sources[name] = f"From your {request.plan_year - 1} goal."
        else:
            sources[name] = stated_source or "Drafted from your words."
    aligned = answer.get("aligned_with")
    aligned_with = (
        aligned - 1
        if isinstance(aligned, int)
        and not isinstance(aligned, bool)
        and 1 <= aligned <= len(request.above)
        else None
    )
    return Reading(
        result=GoalReading(
            content=KpiContent(**values),
            specific=_check(answer.get("specific"), "Could not be checked."),
            measurable=_check(answer.get("measurable"), "Could not be checked."),
            aligned_with=aligned_with,
        ),
        sources=sources,
        dropped=dropped,
    )


def confidence(reading: Reading) -> Confidence:
    """By written rules over what held up (A-38), never the model's opinion."""
    result: GoalReading = reading.result
    flagged = [
        name
        for name, check in (("specific", result.specific), ("measurable", result.measurable))
        if check.result == "flag"
    ]
    filled_in = {"kpi_type", "name"} & set(reading.dropped)
    if filled_in or len(flagged) == 2:
        if filled_in:
            reason = "The draft had to be filled in from your own words."
        else:
            reason = "The draft is neither specific nor measurable yet."
        return Confidence("low", reason)
    if reading.dropped or flagged:
        parts = []
        if reading.dropped:
            parts.append("some numbers were left out because they are not in your words")
        if flagged:
            parts.append(f"it is not yet {' or '.join(flagged)}")
        return Confidence("medium", f"Check the draft: {' and '.join(parts)}.")
    return Confidence(
        "high", "Every part comes from your words, and it is specific and measurable."
    )


def _maybe(kind: str) -> dict[str, Any]:
    return {"anyOf": [{"type": kind}, {"type": "null"}]}


def schema(request: GoalDraftRequest) -> dict[str, Any]:
    """The answer's shape, as the prompt describes it, for a provider that
    can hold the model to it (structured outputs). Lengths and numbers are
    still checked by `read`."""
    check = {
        "type": "object",
        "properties": {"result": {"enum": ["pass", "flag"]}, "detail": {"type": "string"}},
        "required": ["result", "detail"],
        "additionalProperties": False,
    }
    properties: dict[str, Any] = {
        "kpi_type": {"enum": list(KPI_TYPES)},
        "name": {"type": "string"},
        "unit": _maybe("string"),
        **{key: _maybe("string") for key in NUMBER_FIELDS},
        "due_date": _maybe("string"),
        "evidence_source": _maybe("string"),
        "specific": check,
        "measurable": check,
    }
    if request.above:
        properties["aligned_with"] = _maybe("integer")
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


GOAL_DRAFT = Task(
    name="goal.draft",
    agent="goal",
    output_kind="kpi_draft",
    request_type=GoalDraftRequest,
    messages=messages,
    read=read,
    confidence=confidence,
    schema=schema,
)


def as_draft(answer: Answer) -> GoalDraft:
    result: GoalReading = answer.result
    return GoalDraft(
        content=result.content,
        specific=result.specific,
        measurable=result.measurable,
        sources=dict(answer.sources),
        provider=answer.provider,
        model=answer.model,
        latency_ms=answer.latency_ms,
        dropped=answer.dropped,
        aligned_with=result.aligned_with,
        confidence=answer.confidence,
        tokens_in=answer.tokens_in,
        tokens_out=answer.tokens_out,
    )


def goal_draft(request: GoalDraftRequest, provider: Provider | None = None) -> GoalDraft:
    """Ask the provider in force for a KPI draft. Raises GatewayError if it
    cannot answer; the caller tells the person to enter the KPI themselves."""
    return as_draft(ask(GOAL_DRAFT, request, provider))
