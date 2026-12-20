"""Alex and the bonus's approval, restatements and letters (plan R3-3C;
owner's answers A-247 to A-249; the Voice section of the plan, A-151): it
reads where the bonus stands with the People Committee and the speaker's
own letter, as the Bonus tab shows them; approving, rejecting, restating,
deciding about an overpaid amount and acknowledging a letter stay on screen.
"""

from typing import Any

import pytest
import test_bonus
import test_bonus_approval as approval_tests
import test_voice
from sqlalchemy import select

from app.bonus.models import StiApproval, StiLetterAcknowledgement
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = test_bonus.YEAR
PC, ALI, SAAD, KAMRAN = test_bonus.PC, test_bonus.ALI, test_bonus.SAAD, "P006"


def run(policy, actor_for, speaker: str, name: str, **args: Any):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def final(api, session, voice_settings) -> None:
    test_bonus.year_set_up(session)
    test_bonus.snapshot(api)
    test_bonus.run(api)


def test_the_committee_hears_what_waits_for_them_and_never_approves_by_voice(api, session, final):
    answer = turn(api, PC, "Has the People Committee approved the bonus?")
    assert answer["actions"] == ["bonus"]
    assert "Final run 1 waits for the People Committee" in answer["reply"]
    refused = turn(api, PC, "Approve the 2026 bonus")
    assert refused["actions"] == ["not_by_voice"]
    assert session.scalars(select(StiApproval)).all() == []
    assert approval_tests.decide(api, 1).status_code == 201
    answer = turn(api, PC, "Has the People Committee approved the bonus?")
    assert "The People Committee approved final run 1 on" in answer["reply"]


def test_she_reads_ones_own_letter_and_leaves_acknowledging_on_screen(
    api, session, policy, actor_for, final
):
    assert approval_tests.decide(api, 1).status_code == 201
    approval_tests.release_pay(api)
    answer = turn(api, ALI, "What's my bonus?")
    assert answer["actions"] == ["bonus"]
    assert answer["reply"].startswith("Your bonus letter shows: PKR")
    assert "not acknowledged yet" in answer["reply"]
    refused = turn(api, ALI, "Acknowledge my bonus letter")
    assert refused["actions"] == ["not_by_voice"]
    assert session.scalars(select(StiLetterAcknowledgement)).all() == []
    found = run(policy, actor_for, ALI, "bonus", person="me", plan_year=YEAR)
    assert found.data["letter"]["kind"] == "your bonus letter"


def test_a_held_letter_is_not_heard_and_the_hold_not_named(api, session, policy, actor_for):
    test_bonus.year_set_up(session)
    raised = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": SAAD,
            "hold_type": "compliance",
            "applies_to": "bonus",
            "case_reference": "VOICE-LETTER-1",
            "reason": "Open case",
        },
        headers=test_bonus.as_(test_bonus.COMPLIANCE),
    )
    assert raised.status_code == 201, raised.text
    test_bonus.snapshot(api)
    test_bonus.run(api)
    assert approval_tests.decide(api, 1).status_code == 201
    approval_tests.release_pay(api)
    found = run(policy, actor_for, SAAD, "bonus", person="me", plan_year=YEAR)
    assert found.data["letter"] == {"status": "no bonus letter of yours shows yet"}
    assert "hold" not in str(found.data).casefold()


def test_rewards_hears_a_restatements_differences(api, session, policy, actor_for):
    approval_tests.approved_and_restated(api, session)
    found = run(policy, actor_for, test_bonus.REWARDS, "bonus", plan_year=YEAR)
    stands = found.data["approval"]
    assert stands["waiting_for_the_people_committee"] == "restatement run 2"
    assert stands["restatement_differences"][0]["people_down"] >= 1
    one = run(policy, actor_for, test_bonus.REWARDS, "bonus", person="Kamran Akhtar")
    assert one.data["difference_from_the_run_restated"].endswith("less")
    refused = turn(api, test_bonus.REWARDS, "Restate the bonus")
    assert refused["actions"] == ["not_by_voice"]
