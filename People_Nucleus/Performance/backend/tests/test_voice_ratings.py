"""Alex and ratings (plan R3-2A; owner's answer A-200, 29 Oct 2026): it
reads ratings as the Ratings screen shows them to the speaker, through the
screen's own functions, and every look at someone else's is logged as on
screen; the person hears only "in progress" before the release. Every change
to a rating stays on screen."""

import json
from typing import Any

import pytest
import test_ratings
import test_voice
from sqlalchemy import select

from app.platform.models import AuditEntry
from app.platform.stand_in import plan_year_rules
from app.platform.units import person_name
from app.ratings import cycle
from app.ratings.models import RatingVersion
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
as_ = test_ratings.as_
CPO, FATIMA, ALI, ZAIN = "P002", "P011", "P012", "P024"
YEAR = test_ratings.YEAR


def run(policy, actor_for, speaker: str, name: str, **args: Any):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


def said(outcome) -> str:
    return json.dumps(outcome.data, default=str)


@pytest.fixture
def proposed(api, session, voice_settings) -> int:
    """This year's ratings (the year Alex opens on): Fatima proposes ME for Ali."""
    year = cycle.today().year
    plan_year_rules.load(session, year)
    session.commit()
    test_ratings.set_window(session)
    api.post(f"{test_ratings.BASE}/{year}/people/{ALI}/evidence/opened", headers=as_(FATIMA))
    given = api.post(
        f"{test_ratings.BASE}/{year}/people/{ALI}/versions",
        json={
            "code": "ME",
            "reason_code": "EVID-KPI",
            "reason": "Met the merchant targets in every quarter, with the KPI results "
            "to show for it.",
        },
        headers=as_(FATIMA),
    )
    assert given.status_code == 201, given.json()
    return year


def test_the_manager_hears_the_rating_they_proposed(api, session, proposed):
    answer = turn(api, FATIMA, "What rating did Ali Raza get?")
    assert answer["actions"] == ["ratings"] and "ME" in answer["reply"]
    assert answer["ui"]["target"] == f"/ratings?tab=people&year={proposed}&person={ALI}"
    look = session.scalar(
        select(AuditEntry)
        .where(
            AuditEntry.subject_type == "rating",
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == FATIMA,
            AuditEntry.subject_id == ALI,
        )
        .order_by(AuditEntry.id.desc())
    )
    assert look.detail["page"] == "voice:ratings" and look.reason == "In their line"


def test_the_person_hears_only_that_it_is_in_progress(api, proposed):
    answer = turn(api, ALI, "What's my rating?")
    assert answer["actions"] == ["my_rating"]
    assert "in progress" in answer["reply"] and "ME" not in answer["reply"]


def test_a_colleague_outside_the_line_hears_nothing(api, proposed):
    answer = turn(api, ZAIN, "What rating did Ali Raza get?")
    assert answer["reply"] == "Their rating is not yours to see."


def test_every_change_to_a_rating_stays_on_screen(api, session, proposed):
    answer = turn(api, FATIMA, "Change Ali Raza's rating to EE")
    assert answer["actions"] == ["not_by_voice"] and "in Ratings" in answer["reply"]
    assert answer["ui"]["target"] == "/ratings"
    assert session.scalars(select(RatingVersion.code)).all() == ["ME"]


def test_after_the_release_the_person_hears_their_rating(api, session, policy, actor_for):
    plan_year_rules.load(session, YEAR)
    session.commit()
    test_ratings.set_window(session)
    test_ratings.released_year(api, session, policy, actor_for)
    found = run(policy, actor_for, ALI, "my_rating", plan_year=YEAR)
    assert found.data["rating"] == "ME" and found.data["stage"] == "Your rating is released."
    assert found.data["changes"][0]["reason"] == test_ratings.REASON
    assert "may_dispute_until" in found.data
    cycle_said = run(policy, actor_for, CPO, "rating_cycle", plan_year=YEAR)
    assert cycle_said.data["locked_on"] is not None
    assert all(u["with_the_manager_or_the_hod"] == 0 for u in cycle_said.data["units"])
    assert "Ali" not in said(cycle_said)  # counts, never a name


def test_before_the_lock_the_manager_hears_their_line_view_and_what_waits(
    api, session, policy, actor_for
):
    """Plan R3-2D (A-316, A-317): the manager hears the proposal and the head
    of department's change, never the division's, and that the change waits
    for their answer; the head of department hears it waits too."""
    plan_year_rules.load(session, YEAR)
    session.commit()
    test_ratings.set_window(session)
    test_ratings.rate_everyone(policy, actor_for)
    usman, omer = test_ratings.USMAN, test_ratings.OMER
    changed = test_ratings.give(api, usman, omer, "EE", reason_code="CONSIST")
    assert changed.status_code == 201, changed.json()
    waits = run(policy, actor_for, FATIMA, "rating_cycle", plan_year=YEAR).data
    assert waits["waiting_for_you"]["consultations_to_answer"] == 1
    department = run(policy, actor_for, usman, "rating_cycle", plan_year=YEAR).data
    assert department["your_department"][0]["consultations_not_answered"] == 1
    answered = api.post(
        f"{test_ratings.BASE}/{YEAR}/people/{omer}/consultation",
        json={"agree": True},
        headers=as_(FATIMA),
    )
    assert answered.status_code == 200, answered.json()
    test_ratings.mark_every_department(api)
    unit = test_ratings.give(
        api,
        test_ratings.JC_CXO,
        omer,
        "NI",
        reason="Below the unit's other officers on the year's KPI results, as the curve shows.",
        reason_code="DIST",
    )
    assert unit.status_code == 201, unit.json()
    name = person_name(omer).display_name
    heard = run(policy, actor_for, FATIMA, "ratings", person=name, plan_year=YEAR)
    assert heard.data["rating"] == "EE" and heard.data["stage"] == "In calibration"
    assert "NI" not in said(heard) and "curve shows" not in said(heard)
    assert len(heard.data["changes"]) == 2  # the proposal and the head of department's change


def test_the_cycle_is_for_those_who_see_it(policy, actor_for, session):
    plan_year_rules.load(session, YEAR)
    found = run(policy, actor_for, ALI, "rating_cycle", plan_year=YEAR)
    assert found.data["result"] == "not_allowed"
    assert run(policy, actor_for, ALI, "my_rating", plan_year=2092).data["result"] == (
        "year_not_set_up"
    )


def test_she_explains_how_ratings_move(policy, actor_for):
    rule = run(policy, actor_for, ALI, "explain_rule", topic="ratings").data["rule"]
    assert "within 10 working days" in rule and "never pay" in rule
    gate = run(policy, actor_for, ALI, "explain_rule", topic="pay_gate").data["rule"]
    assert "not built" not in gate


def test_whoever_calibrates_hears_the_curve_counts_never_names(api, session, policy, actor_for):
    """Plan R3-2B: the agreed curve as the calibration room shows it; the
    changes themselves stay on screen."""
    plan_year_rules.load(session, YEAR)
    session.commit()
    test_ratings.set_window(session)
    test_ratings.rate_everyone(policy, actor_for)
    cpo = run(policy, actor_for, CPO, "rating_cycle", plan_year=YEAR)
    curve = cpo.data["against_the_curve"]
    assert curve["curve_only_advises"] is True and curve["allowed_points_either_side"] == "5"
    everyone = curve["groups"][0]
    assert everyone["group"] == "All of JazzWorld" and everyone["on_the_curve"] is False
    me = next(r for r in everyone["ratings"] if r["rating"] == "ME")
    assert (me["percent"], me["curve_percent"], me["position"]) == (
        "100.0",
        "70",
        "Above the curve",
    )
    assert "calibration room" in cpo.data["on_screen_only"]
    assert cpo.ui.target == f"/ratings?tab=calibration&year={YEAR}"
    assert "Ali" not in said(cpo)
    # The People Committee sees the counts, not the room.
    pc = run(policy, actor_for, test_ratings.PC, "rating_cycle", plan_year=YEAR)
    assert "against_the_curve" not in pc.data


# ---- the Calibration Agent's flags (plan R3-2C; A-250, A-251) ------------------------------


def test_the_manager_hears_the_flags_with_their_sources(api, session, proposed):
    answer = turn(api, FATIMA, "Are there any flags on Ali Raza's rating?")
    assert answer["actions"] == ["rating_flags"]
    assert "Little confirmed feedback" in answer["reply"]
    assert answer["ui"]["target"] == f"/ratings?tab=people&year={proposed}&person={ALI}"
    look = session.scalar(
        select(AuditEntry)
        .where(
            AuditEntry.subject_type == "rating",
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == FATIMA,
            AuditEntry.subject_id == ALI,
        )
        .order_by(AuditEntry.id.desc())
    )
    assert look.detail["page"] == "voice:rating_flags"


def test_the_flags_are_never_the_persons_own_or_an_outsiders(policy, actor_for, proposed):
    def flags(speaker: str, person: str):
        return actions.run(
            "rating_flags",
            actions.Context(policy, actor_for(speaker), proposed),
            {"person": person, "plan_year": proposed},
        ).data

    assert flags(ALI, "me")["result"] == "not_allowed"
    assert flags(ZAIN, "Ali Raza")["result"] == "not_allowed"
    found = flags(CPO, "Ali Raza")
    assert found["rating_as_it_stands"] == "ME" and found["flag_rules_set"] is True
    assert [f["flag"] for f in found["flags"]] == ["Little confirmed feedback"]
    # Counts, never the words: those are feedback_words', asked for by name.
    assert found["confirmed_feedback_this_year"] == 0 and "feedback" not in found


def test_switched_off_she_says_so(session, policy, actor_for, proposed):
    from app.platform import runtime_settings

    runtime_settings.change(
        session,
        key="agent_enabled.calibration",
        value=False,
        scope_ref="JAZZCASH",
        reason="Paused for review",
        changed_by=CPO,
    )
    session.commit()
    found = actions.run(
        "rating_flags",
        actions.Context(policy, actor_for(FATIMA), proposed),
        {"person": "Ali Raza", "plan_year": proposed},
    ).data
    assert found["result"] == "switched_off"
