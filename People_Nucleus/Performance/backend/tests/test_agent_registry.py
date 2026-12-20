"""The agent registry and the general model gateway (plan R2-1B; plain BRD
sections 11 and 13; AGT-10, AGT-11, AGT-13 `*`; owner's answers A-38 to A-41).

What every agent gets from the shared pieces: protected characteristics can
never be sent (A-40), only a task's registered request type goes out, an
answer that points to nothing or has a number from nowhere in its free text
is not shown (A-39), confidence is the backend's (A-38), and the tokens a
provider reports are kept (A-44)."""

from dataclasses import dataclass
from decimal import Decimal

import pytest

from app.agents import answers, gateway, registry
from app.agents.gateway import (
    CitationError,
    Confidence,
    GatewayError,
    ProtectedInputError,
    Reading,
    Reply,
    Task,
)
from app.agents.goal_task import GOAL_DRAFT, GoalDraftRequest, goal_draft
from app.agents.stand_in import StandInProvider

YEAR = 2027


class FixedProvider:
    name = "fixed"
    model = "test-model"

    def __init__(self, reply):
        self.reply = reply

    def answer(self, task, request):
        return self.reply


# ---- the registry (A-41) -----------------------------------------------------------------


def test_six_agents_are_registered_and_all_are_built():
    assert registry.AGENT_NAMES == (
        "goal",
        "feedback",
        "voice",
        "forecast",
        "calibration",
        "increment",
        "pay_explainer",
    )
    assert [s.name for s in registry.live()] == [
        "goal",
        "feedback",
        "voice",
        "forecast",
        "calibration",
        "increment",
        "pay_explainer",
    ]
    # Plan R3-4C (A-264): the options comparison is never accepted or rejected.
    assert not registry.spec("increment").output("options_comparison").counted
    # The voice assistant counts nothing of its own (A-43): no report rows.
    assert [s.name for s in registry.reported()] == ["goal", "feedback", "forecast"]
    forecast = registry.spec("forecast")
    # A-43: the ELT note counts, under the Finance person who sends it (A-42);
    # the projections are not outputs a person acts on.
    assert [o.kind for o in forecast.outputs] == ["elt_note"]
    assert forecast.output("elt_note").counted
    assert forecast.output("elt_note").counts_under == "acting_person"
    feedback = registry.spec("feedback")
    # A-67: what counts in the acceptance report, and under whom.
    assert {o.kind for o in feedback.outputs if o.counted} == {"summary_draft", "tone_rewrite"}
    assert feedback.output("summary_draft").counts_under == "acting_person"
    assert feedback.output("tone_rewrite").counts_under == "acting_person_manager"
    assert not feedback.output("slot_suggestion").counted
    assert not feedback.output("agenda").counted
    # Plan R3-2C: the Calibration Agent's questions are for a meeting, never
    # accepted or rejected, so nothing of it is counted.
    assert not registry.spec("calibration").output("discussion_prompts").counted
    # Plan R3-5B: the Pay Explainer's answers are not drafts either; every one is
    # logged in pay_query instead.
    assert not registry.spec("pay_explainer").output("pay_answer").counted
    goal = registry.spec("goal")
    assert goal.output("kpi_draft").counted
    assert goal.output("kpi_draft").counts_under == "acting_person_manager"  # A-24, A-42


def test_every_task_belongs_to_a_registered_agent_and_output():
    for task in gateway.registered_tasks().values():
        if task.name.startswith("test."):
            continue
        spec = registry.spec(task.agent)
        assert spec.output(task.output_kind)


# ---- protected characteristics are never inputs (A-40) ------------------------------------


@dataclass(frozen=True)
class WithGender:
    text: str
    gender: str


@dataclass(frozen=True)
class About:
    Date_Of_Birth: str


@dataclass(frozen=True)
class WithNested:
    text: str
    about: About | None


def make_task(name, request_type, read=None):
    return Task(
        name=name,
        agent="goal",
        output_kind="kpi_draft",
        request_type=request_type,
        messages=lambda request: [],
        read=read or (lambda request, body: Reading(body, {"all": "Your words."})),
        confidence=lambda reading: Confidence("high", "Test."),
    )


@pytest.mark.parametrize("request_type", [WithGender, WithNested])
def test_a_request_type_with_a_protected_field_cannot_be_registered(request_type):
    with pytest.raises(ProtectedInputError):
        make_task(f"test.protected.{request_type.__name__}", request_type)
    assert f"test.protected.{request_type.__name__}" not in gateway.TASKS


def test_no_registered_task_can_send_a_protected_characteristic():
    for task in gateway.registered_tasks().values():
        assert gateway.protected_fields(task.request_type) == set(), task.name
    # The Goal Agent sends the person's words, the plan year and the text of
    # their manager's goals (A-105), nothing else.
    assert set(GoalDraftRequest.__dataclass_fields__) == {"text", "plan_year", "above", "history"}


def test_only_the_tasks_own_request_type_goes_out():
    @dataclass(frozen=True)
    class Wider:
        text: str
        plan_year: int
        grade: str

    with pytest.raises(TypeError):
        gateway.ask(GOAL_DRAFT, Wider("Sign up 400 merchants", YEAR, "L3"), StandInProvider())


# ---- cite or stay silent (section 13; A-39) ------------------------------------------------


@dataclass(frozen=True)
class NoteRequest:
    facts: str


def read_note(request: NoteRequest, body):
    note = answers.text(body.get("note"), 500) or ""
    return Reading(
        result=note,
        sources={"note": "The figures given."},
        withheld=answers.withhold_unsupported(note, answers.numbers_in(request.facts)),
    )


NOTE = make_task("test.note", NoteRequest, read_note)


def test_free_text_with_a_number_from_nowhere_is_withheld_whole():
    request = NoteRequest("Revenue 103% of target; churn 2.1%")
    shown = gateway.ask(NOTE, request, FixedProvider({"note": "Revenue reached 103%."}))
    assert shown.result == "Revenue reached 103%."
    with pytest.raises(CitationError) as caught:
        gateway.ask(NOTE, request, FixedProvider({"note": "Revenue 103%, heading for 110%."}))
    # The answer is kept on the failure for the call log, never shown.
    assert caught.value.answer is not None and caught.value.answer.provider == "fixed"


def test_withholding_reads_urdu_digits_and_commas():
    assert (
        answers.withhold_unsupported("۴۰۰ merchants, 1,200 calls", {Decimal(400), Decimal(1200)})
        is None
    )
    assert answers.withhold_unsupported("401 merchants", {Decimal(400)}) is not None


def test_an_answer_that_points_to_nothing_is_not_shown():
    silent = make_task("test.silent", NoteRequest, lambda request, body: Reading(body, sources={}))
    with pytest.raises(CitationError):
        gateway.ask(silent, NoteRequest("x"), FixedProvider({"note": "Trust me."}))


def test_a_citation_failure_is_a_gateway_error():
    # Callers that only know GatewayError still leave the work to the person.
    assert issubclass(CitationError, GatewayError)


def test_the_stand_in_cannot_answer_a_task_it_has_no_rules_for():
    with pytest.raises(GatewayError):
        gateway.ask(NOTE, NoteRequest("x"), StandInProvider())


# ---- confidence is the backend's (A-38) -------------------------------------------------------


def goal(answer):
    return goal_draft(
        GoalDraftRequest("Sign up 400 new merchants in Lahore by end of June", YEAR),
        FixedProvider(answer),
    )


PASS = {"result": "pass", "detail": "Fine."}
FLAG = {"result": "flag", "detail": "Not yet."}


def test_confidence_is_high_when_everything_holds_up():
    drafted = goal(
        {
            "kpi_type": "quant_up",
            "name": "Sign up 400 merchants",
            "target": "400",
            "specific": PASS,
            "measurable": PASS,
        }
    )
    assert drafted.confidence.level == "high"


def test_confidence_is_medium_when_a_number_is_dropped_or_a_check_flags():
    dropped = goal(
        {
            "kpi_type": "quant_up",
            "name": "Sign up merchants",
            "stretch": "999",
            "specific": PASS,
            "measurable": PASS,
        }
    )
    assert dropped.confidence.level == "medium"
    assert "not in your words" in dropped.confidence.reason
    flagged = goal(
        {"kpi_type": "quant_up", "name": "Merchants", "specific": FLAG, "measurable": PASS}
    )
    assert (flagged.confidence.level, flagged.confidence.reason) == (
        "medium",
        "Check the draft: it is not yet specific.",
    )


def test_confidence_is_low_when_the_draft_had_to_be_filled_in():
    assert goal({"specific": PASS, "measurable": PASS}).confidence.level == "low"
    both = goal(
        {"kpi_type": "qualitative", "name": "Do well", "specific": FLAG, "measurable": FLAG}
    )
    assert both.confidence.level == "low"


def test_the_models_own_confidence_is_never_used():
    drafted = goal(
        {
            "kpi_type": "quant_up",
            "name": "Merchants",
            "confidence": "high",
            "specific": FLAG,
            "measurable": FLAG,
        }
    )
    assert drafted.confidence.level == "low"


def test_the_stand_in_gives_a_confidence_with_a_reason():
    drafted = goal_draft(
        GoalDraftRequest("Sign up 400 new merchants in Lahore by end of June", YEAR),
        StandInProvider(),
    )
    assert drafted.confidence.level == "high" and drafted.confidence.reason


# ---- tokens (A-44) ------------------------------------------------------------------------------


def test_the_tokens_a_provider_reports_are_kept():
    answer = gateway.ask(NOTE, NoteRequest("x"), FixedProvider(Reply({"note": "Fine."}, 120, 30)))
    assert (answer.tokens_in, answer.tokens_out) == (120, 30)
    plain = gateway.ask(NOTE, NoteRequest("x"), FixedProvider({"note": "Fine."}))
    assert (plain.tokens_in, plain.tokens_out) == (None, None)
