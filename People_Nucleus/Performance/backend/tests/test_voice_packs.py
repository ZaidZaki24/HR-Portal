"""Alex and the committee packs (plan R3-5C; owner's answers A-302 and
A-305): it reads where the year's packs stand, as the Committee packs tab
lists them, to their readers only: each pack's committee, number, maker and
date and whether each section is final, and for Rewards and the CPO what
keeps a pack from being made. Never a figure, a name a pack holds or what it
is for; making, reading the figures and downloading stay on screen."""

from typing import Any

import pytest
import test_bonus as tb
import test_packs as tpk
import test_voice

from app.agents import stand_in_voice
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = tpk.YEAR
REWARDS, CPO, CEO, PC, FINANCE, ALI = tpk.REWARDS, tpk.CPO, tpk.CEO, tpk.PC, tpk.FINANCE, tpk.ALI
PURPOSE = "Papers for the March meeting"


def run(policy, actor_for, speaker: str, name: str = "committee_packs", **args: Any):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def made(api, session, voice_settings) -> dict[str, dict]:
    """2026's bonus approved, a People Committee pack and a Board pack made on screen."""
    tpk.bonus_only(api, session)
    made = {}
    for committee in ("people_committee", "board"):
        answer = tpk.make(api, committee, purpose=PURPOSE)
        assert answer.status_code == 201, answer.text
        made[committee] = answer.json()
    return made


def test_rewards_hears_where_each_pack_stands(api, policy, actor_for, made):
    found = run(policy, actor_for, REWARDS, plan_year=YEAR)
    packs = found.data["packs"]
    assert [(p["committee"], p["pack"]) for p in packs] == [("Board", 1), ("People Committee", 1)]
    assert packs[0]["made_by"] == "Sadia Javed"
    assert packs[0]["sections"]["Merit matrix"] == "not yet"
    assert packs[0]["sections"]["Bonus pool"] == "final"
    assert found.data["not_ready_because"] == []
    assert found.ui == actions.Ui("open", f"/pay?tab=packs&year={YEAR}")
    # Status only (A-305): no figure, no ELT name, not what it is for.
    said = str(found.data)
    assert PURPOSE not in said and "minor" not in said and "PKR" not in said
    assert not any(name in said for name in ("Bilal Siddiqui", "Sana Qureshi", "Omar Farooq"))


def test_the_people_committee_hears_its_own_packs_only(policy, actor_for, made):
    found = run(policy, actor_for, PC, plan_year=YEAR)
    assert [p["committee"] for p in found.data["packs"]] == ["People Committee"]
    assert "not_ready_because" not in found.data  # not a maker


@pytest.mark.parametrize("speaker", [FINANCE, ALI])
def test_everyone_else_is_told_it_is_not_theirs(policy, actor_for, made, speaker):
    found = run(policy, actor_for, speaker, plan_year=YEAR)
    assert found.data["result"] == "not_allowed" and "packs" not in found.data


def test_before_the_lock_a_maker_hears_what_waits(policy, actor_for, session, voice_settings):
    tb.year_set_up(session, lock=False)
    found = run(policy, actor_for, CPO, plan_year=YEAR)
    assert found.data["packs"] == [] and len(found.data["not_ready_because"]) == 2


def test_she_explains_what_a_pack_is(policy, actor_for, session, voice_settings):
    found = run(policy, actor_for, ALI, "explain_rule", topic="committee_packs")
    assert "never changes" in found.data["rule"] and "Finance none" in found.data["rule"]


def test_the_written_rules_route_the_words_people_use():
    assert stand_in_voice.choose("Which committee packs are ready?") == ("committee_packs", {})
    assert stand_in_voice.choose("Is the People Committee pack for 2026 final?") == (
        "committee_packs",
        {},
    )
    assert stand_in_voice.choose("How are committee packs made?") == (
        "explain_rule",
        {"topic": "committee_packs"},
    )
    for words in ("Make a board pack", "Download the People Committee pack"):
        assert stand_in_voice.choose(words) == ("not_by_voice", {"topic": "committee_packs"})
    # Still R3-3C's: the People Committee's approval of the bonus.
    assert stand_in_voice.choose("Is the bonus approved by the People Committee?") == (
        "bonus",
        {},
    )


def test_asked_aloud_the_answer_passes_the_grounding_check(api, made):
    answer = turn(api, CPO, "Which committee packs are ready?")
    assert answer["actions"] == ["committee_packs"]
    assert "People Committee pack 1, made by Sadia Javed" in answer["reply"]
    assert "not final yet" in answer["reply"]


def test_making_or_downloading_a_pack_stays_on_screen(api, made):
    for words in ("Make a board pack for March", "Download the People Committee pack"):
        assert turn(api, REWARDS, words)["actions"] == ["not_by_voice"], words
