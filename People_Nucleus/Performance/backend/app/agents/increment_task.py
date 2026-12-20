"""The Increment Agent's two local-only tasks (plan R3-4C; plain BRD section
11; AGT-04 *: "explain only; numbers from engine").

Slice 1, `increment.options`: the merit matrix options of one salary-review
budget, compared in plain words (owner's answers A-264 and A-268). Slice 2,
`increment.briefing`, at the end of this file: a pay review sheet in plain
words (A-307 to A-310).

- The facts are copied in code from each option's `merit_matrix`
  calculation (`increment_agent.py`); this task only puts them into
  sentences. What it is given is its request type and nothing else: the
  budget's entity and currency, and for each option the figures its
  calculation holds, already written as the screen writes them. No name, no
  salary, and never a protected characteristic (the gateway refuses such a
  field).
- Local-only (A-264; the roadmap's "on a stand-in AI"): answered by the
  written rules inside the backend whatever provider is configured.
- Cite or stay silent (A-39): one sentence with a number that is not in its
  request withholds the whole answer; each sentence names the option it is
  about, and its source is that option's calculation.
- It never says which option to choose (A-268; section 11: "never ...
  recommend outside the approved matrix"): a sentence that does is dropped.
"""

import re
from dataclasses import dataclass
from typing import Any

from app.agents import answers
from app.agents.gateway import Confidence, GatewayError, Reading, Task

SENTENCE_MAX = 400
MOST_SENTENCES = 40
KINDS = ("facts", "difference", "approved")
# The matrix's tolerance (Developer BRD 6.8 *; merit_matrix.TOLERANCE_PERCENT).
TOLERANCE = "0.1"
# "Choose B", "we recommend", "the best option", "go with C": a choice made
# for the CPO, who decides (A-244).
_CHOOSES = re.compile(
    r"\b(recommend\w*|suggest\w*|should|best|better|prefer\w*|choose|pick|go with|opt for)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class OptionFacts:
    """One option of the budget, as its calculation holds it."""

    option: str  # A, B or C
    budget: str  # "PKR 12,000,000", the budget's amount
    spend: str  # the same way
    within_tolerance: bool
    off_by: str | None  # the difference, written as money, when outside the tolerance
    people: int
    lowest: str | None  # the lowest increase in percent, to one decimal (None: nobody)
    highest: str | None
    average: str | None
    lifted: int  # people lifted to a minimum increase
    smallest_gap: str | None  # points between neighbouring ratings, to one decimal
    top_rating_weight: str  # the weights Rewards gave, as the calculation keeps them
    bottom_rating_weight: str
    low_cr_weight: str  # the lowest compa-ratio band's weight
    high_cr_weight: str  # the highest compa-ratio band's weight
    problems: tuple[str, ...]  # in the screen's words


@dataclass(frozen=True)
class OptionsRequest:
    plan_year: int
    build_no: int
    final: bool  # False: a what-if build
    budget: str  # the entity's name and the currency: "JazzCash, PKR"
    options: tuple[OptionFacts, ...]
    approved_option: str | None  # the option in force for this budget, if any
    approved_build: int | None  # the build it came from
    tolerance: str = TOLERANCE


def allowed_numbers(request: OptionsRequest) -> set:
    parts = [str(request.plan_year), str(request.build_no), request.tolerance, request.budget]
    if request.approved_build is not None:
        parts.append(str(request.approved_build))
    for o in request.options:
        parts += [
            o.budget,
            o.spend,
            o.off_by or "",
            str(o.people),
            o.lowest or "",
            o.highest or "",
            o.average or "",
            str(o.lifted),
            o.smallest_gap or "",
            o.top_rating_weight,
            o.bottom_rating_weight,
            o.low_cr_weight,
            o.high_cr_weight,
            *o.problems,
        ]
    return answers.numbers_in(" ".join(parts))


def options_messages(request: OptionsRequest) -> list[dict[str, str]]:
    lines = []
    for o in request.options:
        lines.append(
            f"- Option {o.option}: budget {o.budget}; spend {o.spend}; within "
            f"{request.tolerance}%: {'yes' if o.within_tolerance else 'no'}"
            f"{f', off by {o.off_by}' if o.off_by else ''}; people {o.people}; increases "
            f"{o.lowest or 'none'}% to {o.highest or 'none'}%, average {o.average or 'none'}%; "
            f"lifted to a minimum {o.lifted}; smallest gap between neighbouring ratings "
            f"{o.smallest_gap or 'none'} points; rating weights {o.top_rating_weight} to "
            f"{o.bottom_rating_weight}; compa-ratio weights {o.low_cr_weight} to "
            f"{o.high_cr_weight}; problems: {'; '.join(o.problems) or 'none'}"
        )
    approved = (
        f"The CPO approved option {request.approved_option} of build {request.approved_build}."
        if request.approved_option
        else "No option is approved yet."
    )
    return [
        {
            "role": "system",
            "content": (
                "You explain merit matrix options to the people who decide between them. Reply "
                'with one JSON object: {"sentences": [{"option": the option letter, "kind": '
                '"facts" | "difference" | "approved", "text": one short sentence}]}. Give the '
                "facts of each option, then how each other option differs from the first. Never "
                "say which option to choose, never judge one better, and never use a number "
                "that is not given."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Plan year {request.plan_year}, build {request.build_no} "
                f"({'final' if request.final else 'what-if'}), budget {request.budget}.\n"
                + "\n".join(lines)
                + f"\n{approved}"
            ),
        },
    ]


def read_options(request: OptionsRequest, answer: Any) -> Reading:
    if not isinstance(answer, dict) or not isinstance(answer.get("sentences"), list):
        raise GatewayError("The provider's answer was not a list of sentences.")
    letters = {o.option for o in request.options} | (
        {request.approved_option} if request.approved_option else set()
    )
    allowed = allowed_numbers(request)
    found: list[dict[str, str]] = []
    dropped: dict[str, str] = {}
    withheld = None
    for i, item in enumerate(answer["sentences"][:MOST_SENTENCES]):
        if not isinstance(item, dict) or item.get("option") not in letters:
            dropped[str(i)] = "It is about no option of this budget."
            continue
        if item.get("kind") not in KINDS:
            dropped[str(i)] = "It is not a fact, a difference or the approval."
            continue
        text = answers.text(item.get("text"), SENTENCE_MAX)
        if not text:
            continue
        if _CHOOSES.search(text):
            dropped[str(i)] = "It chooses an option; the CPO decides."
            continue
        if answers.withhold_unsupported(text, allowed):
            withheld = "A sentence has a number that is not in the options' calculations."
            continue
        found.append({"option": item["option"], "kind": item["kind"], "text": text})
    sources = {str(i): _source(request, s) for i, s in enumerate(found)}
    return Reading(result=found, sources=sources, dropped=dropped, withheld=withheld)


def _source(request: OptionsRequest, sentence: dict[str, str]) -> str:
    if sentence["kind"] == "approved":
        return (
            f"The CPO's approval of option {request.approved_option}, "
            f"build {request.approved_build}"
        )
    return f"Option {sentence['option']} of build {request.build_no}: its merit matrix calculation"


def options_confidence(reading: Reading) -> Confidence:
    return Confidence(
        "high", "Every figure is copied from the options' calculations. The CPO decides."
    )


OPTIONS = Task(
    name="increment.options",
    agent="increment",
    output_kind="options_comparison",
    request_type=OptionsRequest,
    messages=options_messages,
    read=read_options,
    confidence=options_confidence,
    local_only=True,
)


# ---- slice 2: the briefing of a pay review sheet (A-307 to A-310) ---------------------------

BRIEFING_KINDS = ("facts", "flags")
# What to set, said to a manager: the agent describes and never advises (A-262:
# "recommends nothing outside the approved matrix"). The desk's own word
# "recommendation" is not advice.
_ADVISES = re.compile(
    r"\b(should|must|ought|best|better|prefer\w*|suggest\w*|advis\w*|consider|"
    r"you could|we recommend|i recommend|try to)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class BarFacts:
    """One currency of the sheet: the cost of its recommendations (the sheet's
    budget, A-256) against the finals."""

    currency: str
    people: int
    recommended_cost: str  # "PKR 1,000,000"
    final_cost: str
    used_percent: str | None  # the finals as a percentage of the recommendations, one decimal
    over: bool


@dataclass(frozen=True)
class BriefingRequest:
    """A sheet as its reader may read it. No name, no person reference, no
    compa-ratio or increase of anyone: counts, the sheet's costs and the rules'
    own values (A-310)."""

    plan_year: int
    desk_no: int
    where: str  # where the sheet stands, in the screen's words
    people: int  # on the sheet, whose pay the reader may read
    not_covered: int  # on the sheet, whose pay the reader may not read
    bars: tuple[BarFacts, ...]
    lowest: str | None  # the lowest final increase in percent, one decimal
    highest: str | None
    lifted: int  # lifted to a minimum increase
    changed: int  # recommendations the manager changed
    promoted: int
    far_apart: int  # people flagged: far from their peers' compa-ratios (A-308)
    under_the_line: int
    odd_awards: int  # people in an out-of-order pair (A-309)
    flags_set: bool  # the year's increment_flags exist
    gap_points: str | None  # the rules' values, for the words
    line: str | None
    low_ratings: tuple[str, ...] = ()


def briefing_allowed_numbers(request: BriefingRequest) -> set:
    parts = [
        str(request.plan_year),
        str(request.desk_no),
        str(request.people),
        str(request.not_covered),
        request.lowest or "",
        request.highest or "",
        str(request.lifted),
        str(request.changed),
        str(request.promoted),
        str(request.far_apart),
        str(request.under_the_line),
        str(request.odd_awards),
        request.gap_points or "",
        request.line or "",
        request.where,
    ]
    for b in request.bars:
        parts += [b.recommended_cost, b.final_cost, b.used_percent or "", str(b.people)]
    return answers.numbers_in(" ".join(parts))


def briefing_messages(request: BriefingRequest) -> list[dict[str, str]]:
    bars = "; ".join(
        f"{b.currency}: recommendations {b.recommended_cost}, finals {b.final_cost}"
        f"{f' ({b.used_percent}%)' if b.used_percent else ''}"
        for b in request.bars
    )
    return [
        {
            "role": "system",
            "content": (
                "You brief the people who review a salary-review sheet. Reply with one JSON "
                'object: {"sentences": [{"kind": "facts" | "flags", "text": one short '
                "sentence}]}. Describe the sheet and how many people are flagged. Never say "
                "what to do, never name anyone, and never use a number that is not given."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Plan year {request.plan_year}, desk {request.desk_no}; the sheet stands: "
                f"{request.where}. People {request.people} (not covered {request.not_covered}); "
                f"{bars or 'no costs'}; increases {request.lowest or 'none'}% to "
                f"{request.highest or 'none'}%; lifted to a minimum {request.lifted}; changed "
                f"{request.changed}; promoted {request.promoted}; far apart {request.far_apart}; "
                f"under the line {request.under_the_line}; odd awards {request.odd_awards}."
            ),
        },
    ]


def read_briefing(request: BriefingRequest, answer: Any) -> Reading:
    if not isinstance(answer, dict) or not isinstance(answer.get("sentences"), list):
        raise GatewayError("The provider's answer was not a list of sentences.")
    allowed = briefing_allowed_numbers(request)
    found: list[dict[str, str]] = []
    dropped: dict[str, str] = {}
    withheld = None
    for i, item in enumerate(answer["sentences"][:MOST_SENTENCES]):
        if not isinstance(item, dict) or item.get("kind") not in BRIEFING_KINDS:
            dropped[str(i)] = "It is not a fact or a flag."
            continue
        text = answers.text(item.get("text"), SENTENCE_MAX)
        if not text:
            continue
        if _ADVISES.search(text):
            dropped[str(i)] = "It tells the reader what to do; the briefing only describes."
            continue
        if answers.withhold_unsupported(text, allowed):
            withheld = "A sentence has a number that is not in the sheet's calculations."
            continue
        found.append({"kind": item["kind"], "text": text})
    sources = {str(i): BRIEFING_SOURCES[s["kind"]] for i, s in enumerate(found)}
    return Reading(result=found, sources=sources, dropped=dropped, withheld=withheld)


BRIEFING_SOURCES = {
    "facts": "The sheet's recommendations and changes: each person's asr_increment calculation",
    "flags": "The year's increment flags and the matrix's two orders, on the finals",
}


def briefing_confidence(reading: Reading) -> Confidence:
    return Confidence(
        "high", "Every figure is copied from the sheet's calculations and the desk's checks."
    )


BRIEFING = Task(
    name="increment.briefing",
    agent="increment",
    output_kind="sheet_briefing",
    request_type=BriefingRequest,
    messages=briefing_messages,
    read=read_briefing,
    confidence=briefing_confidence,
    local_only=True,
)
