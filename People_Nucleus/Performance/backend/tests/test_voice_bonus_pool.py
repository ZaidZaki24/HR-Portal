"""Alex and the bonus pool (plan R3-3B; owner's answers A-228 to A-231): it
reads the pool as the Pool section shows it to the speaker, through the
screen's own functions, to who reads the pool's totals only. The projection
and the accrual are forecasts, so they stay on screen (R2-3C)."""

from typing import Any

import pytest
import test_bonus
import test_voice

from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = test_bonus.YEAR
REWARDS, CPO, FINANCE, HRBP_JC, ALI = "P032", "P002", "P040", "P030", "P012"


def run(policy, actor_for, speaker: str, name: str, **args: Any):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def paid(api, session, voice_settings) -> None:
    """2026's final run, as Rewards makes it on screen."""
    test_bonus.year_set_up(session)
    test_bonus.snapshot(api)
    test_bonus.run(api)


def test_she_reads_the_pool_in_each_currency_from_the_screens_own_figures(policy, actor_for, paid):
    found = run(policy, actor_for, REWARDS, "bonus_pool", plan_year=YEAR)
    assert found.data["run"] == "final run 1"
    by_currency = {p["currency"]: p for p in found.data["pools"]}
    assert sorted(by_currency) == ["PKR", "USD"]
    pkr = by_currency["PKR"]
    assert pkr["jazzworld_score"] == "103%"
    assert pkr["pool_at_target"].startswith("PKR ") and pkr["funded"].startswith("PKR ")
    assert "remaining" in pkr or "overspent_by" in pkr
    assert by_currency["USD"]["pool_at_target"].startswith("USD ")


def test_she_says_what_the_cpo_decided_about_what_remains(api, policy, actor_for, paid):
    decided = api.post(
        f"{test_bonus.BASE}/{YEAR}/pool/decisions",
        json={"currency": "PKR", "decision": "Hold it for mid-year", "reason": "Committee call"},
        headers=test_bonus.as_(CPO),
    )
    assert decided.status_code == 201, decided.text
    found = run(policy, actor_for, CPO, "bonus_pool", plan_year=YEAR)
    pkr = next(p for p in found.data["pools"] if p["currency"] == "PKR")
    assert pkr["cpo_decision"] == "Hold it for mid-year"


def test_finance_hears_it_and_everyone_else_is_told_it_is_not_theirs(policy, actor_for, paid):
    assert "pools" in run(policy, actor_for, FINANCE, "bonus_pool", plan_year=YEAR).data
    for speaker in (HRBP_JC, ALI):
        found = run(policy, actor_for, speaker, "bonus_pool", plan_year=YEAR)
        assert found.data["result"] == "not_allowed"
        assert "pools" not in found.data


def test_she_never_speaks_the_projection_or_the_accrual(policy, actor_for, paid):
    found = run(policy, actor_for, CPO, "bonus_pool", plan_year=YEAR)
    assert "projection" not in str(found.data).replace("The projection", "")
    assert "on screen" in found.data["on_screen_only"]


def test_a_year_with_no_run_has_no_pool_to_read(policy, actor_for, session, voice_settings):
    test_bonus.year_set_up(session)
    found = run(policy, actor_for, REWARDS, "bonus_pool", plan_year=YEAR)
    assert found.data["result"] == "no_pool_yet"


def test_asked_aloud_the_written_rules_answer_with_the_pool(api, paid):
    answer = turn(api, REWARDS, "What is the bonus pool?")
    assert answer["actions"] == ["bonus_pool"]
    assert "pool is PKR" in answer["reply"] and "final run 1" in answer["reply"]
    assert answer["ui"]["target"] == f"/pay?tab=bonus&year={YEAR}"


def test_a_forecast_of_the_pool_is_still_not_made_by_voice(api, paid):
    answer = turn(api, CPO, "What will the bonus pool be projected at?")
    assert "bonus_pool" not in answer["actions"]
