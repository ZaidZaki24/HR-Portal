"""Alex and the bonus (plan R3-3A; owner's answer A-212, 30 Oct 2026): it
reads the bonus as the Bonus tab shows it to the speaker, through the
screen's own functions, and every look at someone else's is logged as on
screen. The snapshot, runs, exceptions, leaver marks and targets stay on
screen."""

import json
from typing import Any

import pytest
import test_bonus
import test_voice
from sqlalchemy import select

from app.bonus.models import StiRun, StiSnapshot
from app.platform.models import AuditEntry
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = test_bonus.YEAR
REWARDS, HRBP_JC, ALI, ZAIN, HAMZA = "P032", "P030", "P012", "P024", "P014"


def run(policy, actor_for, speaker: str, name: str, **args: Any):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def paid(api, session, voice_settings) -> None:
    """2026's final run, as Rewards makes it on screen."""
    test_bonus.year_set_up(session)
    test_bonus.snapshot(api)
    test_bonus.run(api)


def test_the_hrbp_hears_a_bonus_from_their_unit_and_the_look_is_logged(api, session, paid):
    answer = turn(api, HRBP_JC, "What's Ali Raza's bonus?")
    assert answer["actions"] == ["bonus"]
    assert "PKR" in answer["reply"] and "final run 1" in answer["reply"]
    assert answer["ui"]["target"] == f"/pay?tab=bonus&year={YEAR}&person={ALI}"
    look = session.scalar(
        select(AuditEntry)
        .where(
            AuditEntry.subject_type == "pay_record",
            AuditEntry.actor_person_ref == HRBP_JC,
            AuditEntry.subject_id == ALI,
        )
        .order_by(AuditEntry.id.desc())
    )
    assert look.detail["page"] == "voice:bonus" and look.reason == "HRBP of the person's unit"


def test_she_reads_how_it_was_worked_out_from_the_calculation(policy, actor_for, paid):
    found = run(policy, actor_for, REWARDS, "bonus", person="Ali Raza", plan_year=YEAR)
    step = found.data["segments_worked_out"][0]
    assert step["tier"] == "L1_3" and step["days"] == 365
    assert [p["part"] for p in step["parts"]] == ["SBU", "INDIVIDUAL"]
    assert found.data["rating"] == "ME" and found.data["bonus"]["salaries"] == "2.87"


def test_outside_their_scope_she_says_so(api, paid):
    answer = turn(api, HRBP_JC, "What's Zain Abbas's bonus?")
    assert answer["reply"] == "Their bonus is not yours to see."
    mine = turn(api, ALI, "What's my bonus?")
    assert mine["reply"] == "Your own pay shows once the CPO's pay release date has passed."


def test_what_if_runs_are_heard_only_by_those_who_see_them(api, session, policy, actor_for):
    test_bonus.year_set_up(session, lock=False)
    test_bonus.snapshot(api)
    test_bonus.run(api, "what_if")
    rewards = run(policy, actor_for, REWARDS, "bonus", plan_year=YEAR)
    assert rewards.data["run"] == "what-if run 1"
    hrbp = run(policy, actor_for, HRBP_JC, "bonus", plan_year=YEAR)
    assert hrbp.data["run"] == "no run yet: eligibility only"
    assert all(r["bonus"] is None for r in hrbp.data["listed"])
    waiting = run(policy, actor_for, HRBP_JC, "bonus", person="Hamza Iqbal", plan_year=YEAR)
    assert waiting.data["eligibility"]["status"] == "waiting for the HRBP's mark"


def test_every_change_to_the_bonus_stays_on_screen(api, session, voice_settings):
    test_bonus.year_set_up(session)
    for words in ("Run the bonus", "Take the bonus snapshot", "Leave Ali Raza out of the bonus"):
        answer = turn(api, REWARDS, words)
        assert answer["actions"] == ["not_by_voice"], words
        assert "in Pay, Bonus" in answer["reply"]
        assert answer["ui"]["target"] == "/pay?tab=bonus"
    assert session.scalars(select(StiSnapshot)).all() == []
    assert session.scalars(select(StiRun)).all() == []
    assert "bonus" in json.dumps(actions.ACTIONS["not_by_voice"].params)
