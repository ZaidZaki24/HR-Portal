"""Alex and pay disputes (plan R3-5B, second half; owner's answers A-282,
A-283, A-288 to A-291): it reads the speaker's own disputes and what they
may still dispute, and, for Rewards, the HRBP covering the person and the
CPO, the disputes they handle, by name. Never a figure; raising, checking,
deciding and escalating stay on screen."""

from typing import Any

import pytest
import test_pay_disputes as tpd
import test_pay_explainer as tpe
import test_voice

from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = tpd.YEAR
ALI, REWARDS, HRBP_JC, FATIMA = tpd.ALI, tpd.REWARDS, tpd.HRBP_JC, tpd.FATIMA


def run(policy, actor_for, speaker: str, **args: Any):
    return actions.run("pay_disputes", actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def disputed(api, session, voice_settings) -> None:
    """2026's pay released and Ali's bonus disputed on screen."""
    tpe.released(api, session)
    assert tpd.raise_(api).status_code == 201


def test_the_person_hears_where_their_dispute_stands(policy, actor_for, disputed):
    found = run(policy, actor_for, ALI, plan_year=YEAR)
    [mine] = found.data["my_disputes"]
    assert (mine["element"], mine["state"]) == ("bonus", "waiting for Rewards' check")
    assert mine["keeps_the_line_out_of_payroll"] is True and "name" not in mine
    assert found.data["i_may_still_dispute"] == ["merit increase"]
    assert found.data["last_day_to_dispute"]
    assert "disputes_i_handle" not in found.data
    assert found.ui == actions.Ui("open", f"/pay?tab=disputes&year={YEAR}")
    assert "PKR" not in str(found.data)  # never a figure


@pytest.mark.parametrize("speaker", [REWARDS, HRBP_JC])
def test_those_who_handle_it_hear_it_by_name(policy, actor_for, disputed, speaker):
    found = run(policy, actor_for, speaker, plan_year=YEAR)
    [handled] = found.data["disputes_i_handle"]
    assert handled["name"] == "Ali Raza" and handled["element"] == "bonus"


def test_a_manager_hears_nothing_of_their_persons_dispute(policy, actor_for, disputed):
    found = run(policy, actor_for, FATIMA, plan_year=YEAR)
    assert "disputes_i_handle" not in found.data and found.data["my_disputes"] == []


def test_asked_aloud_the_written_rules_read_the_dispute(api, disputed):
    answer = turn(api, ALI, "Where does my pay dispute stand?")
    assert answer["actions"] == ["pay_disputes"]
    assert "waiting for Rewards' check" in answer["reply"]


def test_moves_on_a_pay_dispute_stay_on_screen(api, disputed):
    for words in ("Dispute my merit increase", "Escalate my pay dispute"):
        assert turn(api, ALI, words)["actions"] == ["not_by_voice"], words
    assert turn(api, REWARDS, "Check Ali's pay dispute")["actions"] == ["not_by_voice"]
