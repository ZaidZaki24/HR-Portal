"""Every AI agent, registered once (plan R2-1B; plain BRD section 11; the
Developer BRD's "registered manifest" `*`).

An agent's entry says what the shared pieces need to know about it:
- its name and label, and whether it is built yet (`live`; A-41): the off
  switches of an agent that is not live are in Settings already, marked
  "Not built yet", so the CPO can set them before it arrives;
- the messages a person sees when it is switched off or cannot answer;
- the kinds of output it shows people, and for each, whether it counts in the
  monthly acceptance report (A-43: only outputs a person acts on) and whom a
  draft counts under there (A-42).

The agent's tasks (what it asks the model gateway) are registered with the
gateway (`gateway.Task`). Release 2's agents add their outputs here when their
plans build them: the Feedback Agent in R2-2C (summary, tone rewrite, slot,
agenda; built), the Forecast Agent in R2-3C (ELT note counted, projections
not; built).
"""

from dataclasses import dataclass, field
from typing import Literal

# Whom a draft counts under in the acceptance report (A-42):
# - "acting_person_manager": the line manager of the person who decided on it
#   (A-24; the Goal Agent: the employee decides, their manager is reported);
# - "acting_person": the person who decided, themselves (a manager editing a
#   check-in summary, so rubber-stamping shows against them).
CountsUnder = Literal["acting_person_manager", "acting_person"]


@dataclass(frozen=True)
class Output:
    kind: str
    counted: bool
    counts_under: CountsUnder = "acting_person_manager"


@dataclass(frozen=True)
class AgentSpec:
    name: str
    label: str
    live: bool
    off_message: str
    unavailable_message: str
    outputs: tuple[Output, ...] = field(default_factory=tuple)

    def output(self, kind: str) -> Output:
        for output in self.outputs:
            if output.kind == kind:
                return output
        raise KeyError(f"{self.name} has no output {kind!r}")


AGENT_SPECS: dict[str, AgentSpec] = {
    spec.name: spec
    for spec in (
        AgentSpec(
            name="goal",
            label="Goal Agent",
            live=True,
            off_message="The Goal Agent is switched off for your entity. Enter the KPI yourself.",
            unavailable_message=(
                "The Goal Agent could not draft this just now. Enter the KPI yourself."
            ),
            outputs=(Output("kpi_draft", counted=True, counts_under="acting_person_manager"),),
        ),
        AgentSpec(
            name="feedback",
            label="Feedback Agent",
            live=True,  # plan R2-2C
            off_message="The Feedback Agent is switched off for your entity.",
            unavailable_message="The Feedback Agent could not answer just now.",
            # A-67: the draft counts under the manager who sends it, the tone
            # rewrite under the giver's line manager; a slot and the agenda's
            # wording are logged as calls but nobody accepts or rejects them.
            outputs=(
                Output("summary_draft", counted=True, counts_under="acting_person"),
                Output("tone_rewrite", counted=True, counts_under="acting_person_manager"),
                Output("slot_suggestion", counted=False),
                Output("agenda", counted=False),
            ),
        ),
        AgentSpec(
            name="voice",
            label="Voice assistant",
            live=True,  # A-86, A-87 (16 Oct 2026)
            off_message=(
                "The voice assistant is switched off for your entity. Use the screens instead."
            ),
            unavailable_message="The voice assistant could not answer just now.",
            # It reads, navigates and hands drafts to the Goal and Feedback
            # Agents, whose outputs are counted there; its own turns are
            # logged as calls only.
        ),
        AgentSpec(
            name="forecast",
            label="Scorecard Forecast Agent",
            live=True,  # plan R2-3C
            off_message="The Scorecard Forecast Agent is switched off for your entity.",
            unavailable_message="The Scorecard Forecast Agent could not answer just now.",
            # A-43: the ELT note counts, under the Finance person who sends it
            # (A-42, as a check-in summary); the projections are worked out in
            # code and are checked by the agent's own track record instead.
            outputs=(Output("elt_note", counted=True, counts_under="acting_person"),),
        ),
        AgentSpec(
            name="calibration",
            label="Calibration Agent",
            live=True,  # plan R3-2C
            off_message=(
                "The Calibration Agent is switched off for your entity: no evidence pack or "
                "flags. The rating and its history are still on screen."
            ),
            unavailable_message="The Calibration Agent could not answer just now.",
            # The pack and the flags are worked out by rules; the prompts are
            # questions for a meeting, never accepted or rejected, so only the
            # calls are logged (their precision is tested on past cycles, R3-6C).
            outputs=(Output("discussion_prompts", counted=False),),
        ),
        AgentSpec(
            name="increment",
            label="Increment Agent",
            live=True,  # plan R3-4C, slice 1 (A-262)
            off_message=(
                "The Increment Agent is switched off for your entity: no comparison of the "
                "options, no pay-equity flags and no briefing of a sheet. The merit matrix and "
                "the sheet are still on screen."
            ),
            unavailable_message="The Increment Agent could not answer just now.",
            # A-264: the comparison explains options the CPO decides on; nobody
            # accepts or rejects it, so only the calls are logged (its numbers
            # are checked against the engine's, R3-6C). Slice 2's briefing of a
            # pay review sheet (A-307) is the same: described, never accepted.
            outputs=(
                Output("options_comparison", counted=False),
                Output("sheet_briefing", counted=False),
            ),
        ),
        AgentSpec(
            name="pay_explainer",
            label="Pay Explainer",
            live=True,  # plan R3-5B
            off_message=(
                "The Pay Explainer is switched off for your entity. Your letter's \"how this "
                'was calculated" panel still shows every step; Rewards can answer the rest.'
            ),
            unavailable_message="The Pay Explainer could not answer just now.",
            # An answer is not a draft anyone accepts or rejects, so the
            # acceptance report has nothing to count; every question and answer
            # is kept in `pay_query` (plain BRD section 13: "The query and the
            # answer are logged") and its numbers are checked on the way out
            # (AGT-06 *: numeric fidelity 100%).
            outputs=(Output("pay_answer", counted=False),),
        ),
    )
}

AGENT_NAMES = tuple(AGENT_SPECS)
OUTPUT_KINDS = tuple(o.kind for spec in AGENT_SPECS.values() for o in spec.outputs)


def spec(name: str) -> AgentSpec:
    return AGENT_SPECS[name]


def live() -> list[AgentSpec]:
    return [s for s in AGENT_SPECS.values() if s.live]


def reported() -> list[AgentSpec]:
    """Built agents with an output the acceptance report counts (A-43). The
    voice assistant has none: the drafts it leads to are the Goal and
    Feedback Agents', counted under them."""
    return [s for s in live() if any(o.counted for o in s.outputs)]
