"""Alex and the pay review desk (plan R3-4B; owner's answers A-254 to
A-258): it reads the speaker's own sheet, the sheets waiting for them,
where each unit stands for Rewards, the CPO and the Group CEO, and the
speaker's own salary letter once it shows, through the screen's own
functions; each look at someone's pay is logged as on screen. Every move on
the desk stays on screen."""

from typing import Any

import pytest
import test_pay_review as tpr
import test_voice
from sqlalchemy import select

from app.platform.models import AuditEntry
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = tpr.YEAR
FATIMA, USMAN, ALI, REWARDS, CPO = tpr.FATIMA, tpr.USMAN, tpr.ALI, tpr.REWARDS, tpr.CPO


def run(policy, actor_for, speaker: str, **args: Any):
    return actions.run("pay_review", actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def desk(api, session, voice_settings) -> None:
    """2026's desk, opened by Rewards on screen with the window open."""
    tpr.ready(api, session)
    tpr.opened(api)


def test_a_manager_hears_their_own_sheet_from_the_screens_figures(api, policy, actor_for, desk):
    shown = tpr.sheet(api, FATIMA)
    found = run(policy, actor_for, FATIMA, plan_year=YEAR)
    [sheet] = found.data["my_sheets"]
    assert sheet["where"] == "With the manager" and sheet["people_not_shown_now"] == 0
    assert [p["name"] for p in sheet["people"]] == [
        r["person"]["display_name"] for r in shown["rows"]
    ]
    first, row = sheet["people"][0], shown["rows"][0]
    assert first["final"] == f"{row['final_percent']}%"
    assert first["may_set"] == f"{row['low_percent']}% to {row['high_percent']}%"
    assert found.ui == actions.Ui("open", f"/pay?tab=pay-review&year={YEAR}")
    # Each look at someone's pay is logged, as on screen.
    assert policy.session.scalar(
        select(AuditEntry).where(
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == FATIMA,
            AuditEntry.subject_id == ALI,
            AuditEntry.detail["page"].astext == "voice:pay_review",
        )
    )


def test_the_skip_level_hears_the_sheet_waiting_for_them(api, policy, actor_for, desk):
    assert tpr.move(api, FATIMA, "submit", FATIMA).status_code == 200
    found = run(policy, actor_for, USMAN, plan_year=YEAR)
    assert [w["manager"] for w in found.data["waiting_for_me"]] == ["Fatima Zaidi"]


def test_rewards_hears_where_each_unit_stands_never_a_name(policy, actor_for, desk):
    found = run(policy, actor_for, REWARDS, plan_year=YEAR)
    units = found.data["units"]
    assert units and all(u["checked"] is False for u in units)
    assert found.data["sign_offs"] == [] and found.data["signed_off"] is False
    assert "Ali Raza" not in str(units)


def test_someone_with_nothing_on_the_desk_is_told_so(policy, actor_for, desk):
    found = run(policy, actor_for, ALI, plan_year=YEAR)
    assert found.data["result"] == "not_allowed" and "my_sheets" not in found.data


def test_the_person_hears_their_letter_once_it_shows(
    api, session, policy, actor_for, voice_settings
):
    tpr.signed_off(api, session)
    assert run(policy, actor_for, ALI, plan_year=YEAR).data["result"] == "not_allowed"
    tpr.release_pay(api)
    letter = run(policy, actor_for, ALI, plan_year=YEAR).data["my_letter"]
    shown = tpr.overview(api, ALI)["my_letter"]
    assert letter["increase"] == f"{shown['merit_percent']}%"
    assert letter["how"]["final"] == f"{shown['panel']['final_percent']}%"
    assert letter["starts_on"] == f"1 January {YEAR + 1}"


def test_asked_aloud_the_written_rules_read_the_sheet(api, desk):
    answer = turn(api, FATIMA, "Where is my pay review sheet?")
    assert answer["actions"] == ["pay_review"]
    assert "Ali Raza" in answer["reply"]


def test_moves_on_the_desk_stay_on_screen(api, desk):
    for words in ("Submit my pay review sheet", "Approve Fatima's pay review sheet"):
        assert turn(api, FATIMA, words)["actions"] == ["not_by_voice"], words


# ---- the Increment Agent's briefing of a sheet (plan R3-4C, slice 2; A-310) ------------------


def briefed(policy, actor_for, speaker: str, **args: Any):
    return actions.run(
        "pay_review_briefing", actions.Context(policy, actor_for(speaker), YEAR), args
    )


def test_a_manager_hears_their_sheets_briefing_and_flag_counts_never_a_name(
    api, policy, actor_for, desk
):
    from test_increment_briefing import odd_pair

    odd_pair(api)
    found = briefed(policy, actor_for, USMAN, plan_year=YEAR)
    [sheet] = found.data["sheets"]
    screen = api.get(
        f"{tpr.DESK}/sheets/{tpr.sheet_id(api, USMAN)}/briefing", headers=tpr.as_(USMAN)
    ).json()
    assert sheet["sheet"] == "yours"
    assert sheet["briefing"] == [s["text"] for s in screen["sentences"]]
    assert sheet["people_flagged"] == {
        "far_from_their_peers": 0,
        "under_the_compa_ratio_line": 0,
        "in_an_odd_award": 1,
    }
    spoken = str(found.data)
    # No name, no reference, no compa-ratio, no one's increase (A-310).
    assert "Fatima" not in spoken and "P011" not in spoken and "P021" not in spoken
    assert "8.7" not in str(sheet["people_flagged"])
    assert found.ui == actions.Ui("open", f"/pay?tab=pay-review&year={YEAR}")


def test_the_look_at_pay_is_logged_as_a_voice_look(api, policy, actor_for, desk):
    briefed(policy, actor_for, FATIMA, plan_year=YEAR)
    assert policy.session.scalar(
        select(AuditEntry).where(
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == FATIMA,
            AuditEntry.subject_id == ALI,
            AuditEntry.detail["page"].astext == "voice:pay_review_briefing",
        )
    )


def test_an_approver_hears_the_sheet_waiting_for_them_by_its_unit(api, policy, actor_for, desk):
    assert tpr.move(api, FATIMA, "submit", FATIMA).status_code == 200
    found = briefed(policy, actor_for, USMAN, plan_year=YEAR)
    first, waiting = found.data["sheets"]
    assert (
        first["sheet"] == "yours" and waiting["sheet"] != "yours"
    )  # a unit's name, not a person's
    assert "Fatima" not in str(found.data)


def test_someone_with_no_sheet_is_told_it_is_not_theirs(api, policy, actor_for, desk):
    found = briefed(policy, actor_for, ALI, plan_year=YEAR)
    assert found.data["result"] == "not_allowed" and "sheets" not in found.data


def test_before_the_desk_opens_she_says_so(api, session, policy, actor_for, voice_settings):
    tpr.ready(api, session)
    found = briefed(policy, actor_for, FATIMA, plan_year=YEAR)
    assert found.data["result"] == "no_pay_review_yet"


def test_the_written_rules_route_the_words_people_use():
    from app.agents import stand_in_voice

    assert stand_in_voice.choose("Brief me on my pay review sheet") == ("pay_review_briefing", {})
    assert stand_in_voice.choose("Are there any odd awards on my sheet?") == (
        "pay_review_briefing",
        {},
    )
    # Still the desk's own: the sheet's rows, and every move on screen.
    assert stand_in_voice.choose("What is on my pay review sheet?") == ("pay_review", {})
    assert stand_in_voice.choose("Submit my pay review sheet") == (
        "not_by_voice",
        {"topic": "pay_review"},
    )


def test_asked_aloud_the_answer_passes_the_grounding_check(api, desk):
    answer = turn(api, FATIMA, "Brief me on my pay review sheet")
    assert answer["actions"] == ["pay_review_briefing"]
    assert "Your sheet:" in answer["reply"] and "This sheet has 2 people." in answer["reply"]
