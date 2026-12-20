"""Alex and the ENABLE history (owner's answers A-220 and A-221, 2 Nov
2026): it reads a person's past years as the Past years panel shows them to
the speaker, through the screen's own functions; what people wrote only when
asked; every look at someone else's logged as on screen; nothing changed."""

from typing import Any

import pytest
import test_enable_history
import test_voice
from sqlalchemy import select

from app.history import importer
from app.platform.models import AuditEntry
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = test_enable_history.YEAR
ZAIN, IMRAN, NADIA = test_enable_history.ZAIN, test_enable_history.IMRAN, test_enable_history.NADIA


@pytest.fixture
def loaded(session, tmp_path):
    folder = test_enable_history.write_reports(tmp_path)
    importer.load_year(session, folder, YEAR, test_enable_history.ref_for, "P002")
    session.commit()


def run(policy, actor_for, speaker: str, **args: Any):
    return actions.run("past_years", actions.Context(policy, actor_for(speaker), YEAR + 1), args)


def test_the_manager_hears_a_persons_past_years_and_the_look_is_logged(
    api, session, voice_settings, loaded
):
    answer = turn(api, IMRAN, "What were Zain Abbas's past years?")
    assert answer["actions"] == ["past_years"]
    assert "Grow merchant base" in answer["reply"]
    assert answer["ui"]["target"] == f"/?owner={ZAIN}#past-years"
    look = session.scalar(
        select(AuditEntry)
        .where(
            AuditEntry.subject_type == "enable_history",
            AuditEntry.actor_person_ref == IMRAN,
            AuditEntry.subject_id == ZAIN,
        )
        .order_by(AuditEntry.id.desc())
    )
    assert look.detail["page"] == "voice:past_years"


def test_what_people_wrote_only_when_asked(policy, actor_for, loaded):
    plain = run(policy, actor_for, ZAIN, person="me")
    review = plain.data["years"][0]["reviews"][1]
    assert review["review"] == "year-end (H2)" and review["values"].startswith("Embodies")
    assert "manager_said" not in review["goals"][0] and "manager_on_values" not in review
    assert plain.data["years"][0]["final_rating"] == {
        "rating": "EE",
        "enable_words": "Exceeds Expectation",
    }
    asked = run(policy, actor_for, ZAIN, person="me", words="yes")
    assert asked.data["years"][0]["reviews"][1]["goals"][0]["manager_said"] == "Well done"


def test_a_peer_hears_nothing(policy, actor_for, loaded):
    found = run(policy, actor_for, NADIA, person="Zain Abbas")
    assert found.data["result"] == "not_allowed"


def test_a_year_with_nothing_loaded(policy, actor_for, loaded):
    found = run(policy, actor_for, ZAIN, person="me", plan_year=2019)
    assert found.data["result"] == "no_history"


def test_she_never_changes_it():
    assert actions.ACTIONS["past_years"].level == 1
