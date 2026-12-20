"""Alex and the merit matrix (plan R3-4A; owner's answers A-241 to A-245):
it reads the approved options and the newest build's options as the Salary
review tab shows them, through the screen's own functions, to who reads them
only; Finance hears the approved totals. Building and approving stay on
screen, and it never reads a cell or a name."""

from typing import Any

import pytest
import test_salary_review as tsr
import test_voice

from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = tsr.YEAR
REWARDS, CPO, PC, FINANCE, HRBP_JC, ALI = "P032", "P002", "P060", "P040", "P030", "P012"


def run(policy, actor_for, speaker: str, name: str, **args: Any):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def built(api, session, voice_settings) -> dict:
    """2026's final build, as Rewards makes it on screen."""
    tsr.year_set_up(session)
    return tsr.built(api)


def test_she_reads_the_newest_builds_options_from_the_screens_own_figures(policy, actor_for, built):
    found = run(policy, actor_for, REWARDS, "salary_review", plan_year=YEAR)
    assert found.data["approved"] == []
    build = found.data["newest_build"]
    assert build["kind"] == "final" and (build["in_the_matrix"], build["people_assessed"]) == (
        17,
        25,
    )
    assert [o["option"] for o in build["options"]] == ["A", "B", "C"]
    first = build["options"][0]
    assert first["budget_amount"] == "PKR 10,000,000" and first["within_budget"] is True
    assert first["average_increase"].endswith("%")
    assert not any(ref in str(found.data) for ref in tsr.IN_MATRIX)
    assert found.ui == actions.Ui("open", f"/pay?tab=salary-review&year={YEAR}")


def test_she_says_which_option_the_cpo_approved(api, policy, actor_for, built):
    answer = tsr.approve(api, tsr.option(built, "B")["id"])
    assert answer.status_code == 201, answer.text
    found = run(policy, actor_for, PC, "salary_review", plan_year=YEAR)
    [approved] = found.data["approved"]
    assert approved["option"] == "B" and approved["budget"].endswith(", PKR")


def test_finance_hears_the_approved_totals_only(api, policy, actor_for, built):
    tsr.approve(api, tsr.option(built, "A")["id"])
    found = run(policy, actor_for, FINANCE, "salary_review", plan_year=YEAR)
    assert [a["option"] for a in found.data["approved"]] == ["A"]
    assert "newest_build" not in found.data


def test_everyone_else_is_told_it_is_not_theirs(policy, actor_for, built):
    for speaker in (HRBP_JC, ALI):
        found = run(policy, actor_for, speaker, "salary_review", plan_year=YEAR)
        assert found.data["result"] == "not_allowed" and "approved" not in found.data


def test_asked_aloud_the_written_rules_answer_with_the_options(api, built):
    answer = turn(api, CPO, "What are the merit matrix options?")
    assert answer["actions"] == ["salary_review"]


def test_approving_an_option_by_voice_stays_on_screen(api, built):
    answer = turn(api, CPO, "Approve merit matrix option B")
    assert answer["actions"] == ["not_by_voice"]
