"""Alex and the Increment Agent (plan R3-4C, slice 1; owner's answers A-264
and A-265): it reads the agent's comparison of the newest build's options
and its pay-equity flags as counts, through the screen's own function, to the
matrix's readers only; never a name; the agent changes nothing, so neither
does it, and approving an option stays on screen."""

from typing import Any

import pytest
import test_increment_agent as tia
import test_salary_review as tsr
import test_voice

from app.agents import stand_in_voice
from app.platform import runtime_settings
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = tsr.YEAR
REWARDS, CPO, CEO, PC, FINANCE, HRBP_JC, ALI = (
    "P032",
    "P002",
    "P001",
    "P060",
    "P040",
    "P030",
    "P012",
)


def run(policy, actor_for, speaker: str, name: str, **args: Any):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def built(api, session, voice_settings) -> dict:
    """2026's final build, as Rewards makes it on screen."""
    tsr.year_set_up(session)
    return tsr.built(api)


def test_she_reads_the_agents_comparison_as_the_screen_has_it(api, policy, actor_for, built):
    screen = tia.explained(api, built["id"], by=CPO)
    found = run(policy, actor_for, CPO, "increment_options", plan_year=YEAR)
    assert found.data["build"] == built["build_no"] and found.data["kind"] == "final"
    [budget] = found.data["budgets"]
    assert budget["budget"] == "JazzWorld, PKR"
    assert budget["comparison"] == [s["text"] for s in screen["budgets"][0]["sentences"]]
    assert [f["grade_band"] for f in budget["pay_equity_flags"]] == ["L1_L2", "L3_L4", "L5"]
    assert found.data["flags_final"] is True
    assert "compa-ratio under 80" in found.data["flag_rules"]["under_the_line"]
    assert found.ui == actions.Ui("open", f"/pay?tab=salary-review&year={YEAR}")


@pytest.mark.parametrize("speaker", [REWARDS, CEO, PC])
def test_the_other_matrix_readers_hear_it_and_never_a_name(policy, actor_for, built, speaker):
    found = run(policy, actor_for, speaker, "increment_options", plan_year=YEAR)
    assert found.data["budgets"]
    assert not any(ref in str(found.data) for ref in tsr.IN_MATRIX)


@pytest.mark.parametrize("speaker", [FINANCE, HRBP_JC, ALI])
def test_everyone_else_is_told_it_is_not_theirs(policy, actor_for, built, speaker):
    found = run(policy, actor_for, speaker, "increment_options", plan_year=YEAR)
    assert found.data["result"] == "not_allowed" and "budgets" not in found.data


def test_with_no_build_she_says_so(policy, actor_for, session, voice_settings):
    tsr.year_set_up(session)
    found = run(policy, actor_for, CPO, "increment_options", plan_year=YEAR)
    assert found.data["result"] == "no_build"


def test_switched_off_she_says_the_agent_is_off(policy, actor_for, session, built):
    runtime_settings.change(
        session,
        key="agent_enabled.increment",
        value=False,
        scope_ref="JAZZWORLD",
        reason="Paused for review",
        changed_by=CPO,
    )
    session.commit()
    found = run(policy, actor_for, REWARDS, "increment_options", plan_year=YEAR)
    assert found.data["result"] == "switched_off"


def test_she_explains_what_the_agent_does(policy, actor_for, built):
    found = run(policy, actor_for, ALI, "explain_rule", topic="increment_agent")
    assert "never chooses an option" in found.data["rule"]


def test_the_written_rules_route_the_words_people_use():
    assert stand_in_voice.choose("Compare the merit matrix options") == ("increment_options", {})
    assert stand_in_voice.choose("Any pay equity flags?") == ("increment_options", {})
    assert stand_in_voice.choose("What does the Increment Agent do?") == (
        "explain_rule",
        {"topic": "increment_agent"},
    )
    # Still R3-4A's: the options themselves, and approving one on screen.
    assert stand_in_voice.choose("What are the merit matrix options?") == ("salary_review", {})
    assert stand_in_voice.choose("Approve merit matrix option B") == (
        "not_by_voice",
        {"topic": "salary_review"},
    )


def test_asked_aloud_the_answer_passes_the_grounding_check(api, built):
    answer = turn(api, CPO, "Compare the merit matrix options")
    assert answer["actions"] == ["increment_options"]
    assert "Option A spends PKR" in answer["reply"]
    assert "groups are flagged as far apart" in answer["reply"]


def test_asked_aloud_by_finance_she_says_no_figure(api, built):
    answer = turn(api, FINANCE, "Compare the merit matrix options")
    assert answer["actions"] == ["increment_options"]
    assert "PKR" not in answer["reply"]
