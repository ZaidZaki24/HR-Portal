"""The Calibration Agent's one model task: discussion prompts for a person's
rating, from the flags the rules found (plan R3-2C; plain BRD section 8: "it
never suggests a rating"; AGT-03 *: "evidence pack per person; flags ...;
discussion prompts", "summarise and cite; flags computed by rules").

- The pack and the flags are worked out in code (`app/ratings/evidence.py`);
  this task only turns each flag into a question for the people calibrating.
  What it is given is its request type and nothing else: the rating as it
  stands, the what score, the counts of confirmed feedback and check-ins, and
  each flag in the rules' words. No name, no feedback words, no salary, and
  never a protected characteristic (the gateway refuses such a field).
- Local-only for now (plan R3-2C: "on the stand-in provider"): answered by
  the written rules inside the backend whatever provider is configured.
- Cite or stay silent (A-39): one prompt with a number that is not in its
  request withholds the whole answer; each prompt names the flag it answers.
  The task is asked only when there is a flag.
- It never names a rating to give: a prompt that does is dropped.
"""

import re
from dataclasses import dataclass
from typing import Any

from app.agents import answers
from app.agents.gateway import Confidence, GatewayError, Reading, Task

PROMPT_MAX = 400
MOST_PROMPTS = 6
# "Rate them EE", "should be ME", "move to NI": a suggested rating.
_SUGGESTS = re.compile(
    r"\b(rate (?:them|him|her|this person)|should be|move (?:it |them )?to|give (?:them )?an?)\s+"
    r"(EE|ME|NI|U)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class PromptFlag:
    kind: str  # above_evidence, below_evidence, repeat, override, thin_evidence
    words: str  # the flag as the rules wrote it


@dataclass(frozen=True)
class PromptRequest:
    plan_year: int
    rating: str | None  # the rating as it stands
    requested: str | None  # the manager's (or the skip-level's) newest
    what_score: str | None
    feedback: int  # confirmed feedback items from others in the year
    check_ins: int  # confirmed check-ins in the year
    years_running: int  # the same rating, this year included
    flags: tuple[PromptFlag, ...]


def _numbers(request: PromptRequest) -> set:
    parts = [
        str(request.plan_year),
        request.what_score or "",
        str(request.feedback),
        str(request.check_ins),
        str(request.years_running),
        *(f.words for f in request.flags),
    ]
    return answers.numbers_in(" ".join(parts))


def prompt_messages(request: PromptRequest) -> list[dict[str, str]]:
    flags = "\n".join(f"- {f.kind}: {f.words}" for f in request.flags) or "- none"
    return [
        {
            "role": "system",
            "content": (
                "You help people calibrate an employee's rating. Reply with one JSON object: "
                '{"prompts": [{"flag": the flag kind it answers, "text": one short question}]}. '
                "Write one question for each flag, for the people in the calibration meeting to "
                "discuss. Never suggest a rating, never say which rating is right, and never use "
                "a number that is not given."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Plan year {request.plan_year}. Rating as it stands: {request.rating or 'none'}; "
                f"proposed: {request.requested or 'none'}. What score: "
                f"{request.what_score or 'none'}. Confirmed feedback items: {request.feedback}; "
                f"confirmed check-ins: {request.check_ins}.\nFlags:\n{flags}"
            ),
        },
    ]


def read_prompts(request: PromptRequest, answer: Any) -> Reading:
    if not isinstance(answer, dict) or not isinstance(answer.get("prompts"), list):
        raise GatewayError("The provider's answer was not a list of prompts.")
    kinds = {f.kind: f.words for f in request.flags}
    allowed = _numbers(request)
    found: list[dict[str, str]] = []
    withheld = None
    for item in answer["prompts"][:MOST_PROMPTS]:
        if not isinstance(item, dict) or item.get("flag") not in kinds:
            continue
        text = answers.text(item.get("text"), PROMPT_MAX)
        if not text or _SUGGESTS.search(text):
            continue
        if answers.withhold_unsupported(text, allowed):
            withheld = "A prompt has a number that is not in the pack."
            continue
        found.append({"flag": item["flag"], "text": text})
    sources = {p["flag"]: f"Flag: {kinds[p['flag']]}" for p in found}
    return Reading(result=found, sources=sources, withheld=withheld)


def prompt_confidence(reading: Reading) -> Confidence:
    return Confidence("medium", "Questions from the flags the rules found. The people decide.")


PROMPTS = Task(
    name="calibration.prompts",
    agent="calibration",
    output_kind="discussion_prompts",
    request_type=PromptRequest,
    messages=prompt_messages,
    read=read_prompts,
    confidence=prompt_confidence,
    local_only=True,
)
