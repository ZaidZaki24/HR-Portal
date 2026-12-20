"""Alex: more of the portal by voice (A-115, docs/voice_capability_plan.md).

Tier 1 reads, as each role sees them; tier 2 cards, each confirmed through
the portal's own endpoint as the person (as the browser does); tier 3, one
item at a time and the second model for hard steps. Nothing here is saved
by the assistant itself: every change is the person's tap on a card.
"""

import json
from datetime import UTC, datetime, timedelta
from typing import Any

import test_voice
from test_check_ins import SUMMARY, book, step
from test_voice import (
    ALI,
    HAMZA,
    JC_CXO,
    KPIS,
    MANAGER,
    PERF,
    YEAR,
    ZAINAB,
    Scripted,
    as_,
    open_card,
)

from app.agents.voice_providers import TextDelta, ToolCall
from app.config import get_settings
from app.voice import actions, brain

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
line = test_voice.line

CPO = "P002"
NOW_YEAR = datetime.now(UTC).year  # check-ins are booked around today


def run(policy, actor_for, person: str, name: str, args: dict[str, Any], year: int = YEAR):
    return actions.run(name, actions.Context(policy, actor_for(person), year), args)


def confirm(api, person: str, outcome: actions.Outcome):
    """The person's tap: the card read back, then its endpoint called as them."""
    assert outcome.data["result"] == "card_shown", outcome.data
    assert outcome.ui is not None and outcome.ui.kind == "show_card"
    card = open_card(api, person, outcome.ui.target)
    assert card.status_code == 200, card.json()
    request = card.json()["request"]
    return api.request(
        request["method"],
        f"/api/v1{request['path']}",
        json=request["body"],
        headers={**as_(person), "X-Perf-Channel": "voice"},
    )


def draft(api, person: str = ALI, **content) -> str:
    body = {"kpi_type": "quant_up", "name": "Visit key merchants", "target": "50", **content}
    made = api.post(KPIS, json={"plan_year": YEAR, "content": body}, headers=as_(person))
    assert made.status_code == 201, made.json()
    return made.json()["id"]


def ali_kpi(api) -> str:
    return api.get(f"{KPIS}?plan_year={YEAR}", headers=as_(ALI)).json()["kpis"][0]["id"]


# ---- tier 1: more to read -------------------------------------------------------------------


def test_one_kpi_in_full(api, policy, actor_for, line):
    found = run(policy, actor_for, ALI, "kpi_detail", {"kpi": "Onboard merchants"})
    data = found.data
    assert data["target"] == "400 merchants" and data["state"] == "active"
    assert data["monthly_progress"] == [
        {"month": "January 2027", "actual": "300 merchants", "confidence": "on track"}
    ]
    assert "record a month's progress" in data["you_may"]
    assert found.ui == actions.Ui("open", f"/kpis/{ali_kpi(api)}")


def test_a_cxos_goals_are_their_unit_scorecard(api, policy, actor_for, line):
    """A-116: a unit CXO has no KPIs; "my goals" reads the scorecard they enter."""
    found = run(policy, actor_for, JC_CXO, "my_kpis", {})
    assert found.data["result"] == "your_goals_are_a_scorecard"
    assert found.data["scorecard"] == "JazzCash 2027 (JazzCash)"
    assert [line["kpi"] for line in found.data["lines"]] == ["Merchant growth"]
    assert found.ui is not None and found.ui.target.startswith("/scorecards/")
    # Before it is started, they are told so and sent to start it.
    other_year = run(policy, actor_for, JC_CXO, "my_kpis", {}, year=YEAR + 1)
    assert other_year.data["result"] == "your_goals_scorecard_not_started"
    # The written-rules brain words it too, as the answer and in a brief.
    for said in ("What are my goals?", "Give me my brief"):
        reply = test_voice.turn(api, JC_CXO, said)["reply"]
        assert "JazzCash 2027" in reply, reply


def test_why_a_draft_cannot_be_submitted_yet(api, policy, actor_for, line):
    draft(api)
    data = run(policy, actor_for, ALI, "kpi_detail", {"kpi": "Visit key"}).data
    assert data["state"] == "draft" and data["cannot_submit_because"]
    assert "ready_to_submit" not in data


def test_a_kpi_outside_your_reach_is_not_read(api, policy, actor_for, line):
    data = run(policy, actor_for, HAMZA, "kpi_detail", {"kpi": "Onboard", "person": "Ali Raza"})
    assert data.data["result"] == "not_visible" and "target" not in data.data


def test_who_needs_attention_counts_everyone(api, policy, actor_for, line):
    api.put(
        f"{KPIS}/{ali_kpi(api)}/progress/2027-02-01",
        json={"confidence": "off_track", "actual": "310"},
        headers=as_(ALI),
    )
    data = run(policy, actor_for, MANAGER, "team_attention", {"focus": "off_track"}).data
    assert data["count"] == 1 and data["people"][0]["person"] == "Ali Raza"
    everything = run(policy, actor_for, MANAGER, "team_attention", {}).data
    assert everything["off_track"]["count"] == 1
    assert everything["people_in_view"] >= 2
    assert run(policy, actor_for, ALI, "team_attention", {}).data["result"] == "no_one_in_view"


def test_feedback_facts_and_never_its_words(api, policy, actor_for, line):
    words = "Your merchant visit plan for Lahore was clear and well organised this month."
    given = api.post(
        f"{PERF}/feedback",
        json={"kind": "manager", "about": ALI, "text": words},
        headers=as_(MANAGER),
    )
    assert given.status_code == 201, given.json()
    data = run(policy, actor_for, ALI, "my_feedback", {}, year=NOW_YEAR).data
    assert data["received"] == 1 and data["latest_received"][0]["from"] == "Fatima Zaidi"
    assert words not in json.dumps(data)


def test_a_check_in_in_detail(api, policy, actor_for):
    start = datetime.now(UTC) + timedelta(days=2)
    booked = book(
        api,
        starts_at=start.isoformat(),
        ends_at=(start + timedelta(minutes=30)).isoformat(),
    ).json()
    data = run(policy, actor_for, ALI, "check_in_detail", {}, year=NOW_YEAR)
    assert data.data["with"] == "Fatima Zaidi" and data.data["upcoming"] is True
    assert "agenda" in data.data
    assert data.ui == actions.Ui("open", f"/check-ins/{booked['id']}")


def test_oversight_only_where_the_policy_allows(api, policy, actor_for):
    assert run(policy, actor_for, ALI, "oversight", {}).data["result"] == "nothing_for_you"
    data = run(policy, actor_for, CPO, "oversight", {}).data
    assert "break_glass" in data and "ai_acceptance" in data


# ---- tier 2: cards for what was screen-only ---------------------------------------------------


def test_asking_for_feedback_is_a_card(api, policy, actor_for, line):
    outcome = run(
        policy,
        actor_for,
        ALI,
        "ask_feedback",
        {"kpi": "Onboard merchants", "people": ["Hamza Iqbal"], "message": "Two lines is plenty."},
    )
    assert outcome.data["read_back"]["Ask"] == "Hamza Iqbal"
    assert api.get(f"{PERF}/feedback-requests", headers=as_(ALI)).json()["made"] == []
    assert confirm(api, ALI, outcome).status_code == 201


def test_feedback_in_your_own_words_is_a_card_after_the_tone_check(api, policy, actor_for):
    words = "The merchant list you shared on Monday saved me a day of calls. Thank you."
    outcome = run(policy, actor_for, ALI, "send_feedback", {"person": "Hamza", "words": words})
    assert outcome.data["read_back"]["Kind"] and outcome.data["confirm_button"] == "Send"
    sent = confirm(api, ALI, outcome)
    assert sent.status_code == 201, sent.json()


def test_feedback_you_may_not_give_is_never_a_card(api, policy, actor_for):
    outcome = run(policy, actor_for, ALI, "send_feedback", {"person": "Hamza", "words": ""})
    assert outcome.data["result"] == "need_words" and outcome.ui is None


def test_booking_a_suggested_time_is_a_card(api, policy, actor_for):
    times = run(policy, actor_for, MANAGER, "check_in_times", {"person": "Ali Raza"}).data
    assert times["times"], times
    first = times["times"][0]
    outcome = run(
        policy,
        actor_for,
        MANAGER,
        "book_check_in",
        {"person": "Ali Raza", "starts_at": first["starts_at"], "ends_at": first["ends_at"]},
    )
    assert outcome.data["read_back"]["When"] == first["when"]
    assert confirm(api, MANAGER, outcome).status_code == 201
    # Only the line manager books: Ali can't for his manager.
    refused = run(policy, actor_for, ALI, "check_in_times", {"person": "Fatima Zaidi"}).data
    assert refused["result"] == "not_allowed"


def test_moving_a_check_in_you_organise_is_a_card(api, policy, actor_for):
    start = datetime.now(UTC) + timedelta(days=2)
    booked = book(
        api,
        starts_at=start.isoformat(),
        ends_at=(start + timedelta(minutes=30)).isoformat(),
    ).json()
    assert step(api, MANAGER, booked["id"], "schedule").status_code == 200
    later = (start + timedelta(days=1)).replace(microsecond=0)
    args = {"person": "Ali Raza", "starts_at": later.isoformat()}
    # Ali is in the meeting but does not organise it.
    mine = run(
        policy, actor_for, ALI, "reschedule_check_in", {"starts_at": later.isoformat()}, NOW_YEAR
    )
    assert mine.data["result"] == "none_to_move"
    outcome = run(policy, actor_for, MANAGER, "reschedule_check_in", args, NOW_YEAR)
    assert confirm(api, MANAGER, outcome).status_code == 200


def test_confirming_a_summary_is_the_employees_card(api, policy, actor_for):
    booked = book(api).json()  # ended two hours ago
    assert step(api, MANAGER, booked["id"], "schedule").status_code == 200
    assert step(api, MANAGER, booked["id"], "held").status_code == 200
    sent = api.put(f"{PERF}/check-ins/{booked['id']}/summary", json=SUMMARY, headers=as_(MANAGER))
    assert sent.status_code == 200, sent.json()
    assert (
        run(policy, actor_for, MANAGER, "confirm_check_in_summary", {}, NOW_YEAR).data["result"]
        == "nothing_to_confirm"
    )
    outcome = run(policy, actor_for, ALI, "confirm_check_in_summary", {}, NOW_YEAR)
    assert outcome.data["read_back"]["Agreed actions"] == "1"
    assert confirm(api, ALI, outcome).status_code == 200


def test_changing_a_draft_is_a_card(api, policy, actor_for, line):
    kpi_id = draft(api)
    outcome = run(policy, actor_for, ALI, "change_kpi", {"kpi": "Visit key", "target": "60"})
    assert outcome.data["read_back"]["Target"] == "50 to 60"
    assert confirm(api, ALI, outcome).status_code == 200
    assert api.get(f"{KPIS}/{kpi_id}", headers=as_(ALI)).json()["versions"][-1]["content"][
        "target"
    ] in ("60", "60.0000")


def test_a_mid_year_change_is_a_card_with_a_reason(api, policy, actor_for, line):
    outcome = run(
        policy,
        actor_for,
        ALI,
        "change_kpi",
        {"kpi": "Onboard", "target": "450", "reason": "A new mall opened."},
    )
    assert outcome.data["card"] == "Propose a mid-year change"
    assert confirm(api, ALI, outcome).status_code == 200
    kpi = api.get(f"{KPIS}/{ali_kpi(api)}", headers=as_(ALI)).json()
    assert kpi["status"] == "submitted" and len(kpi["versions"]) == 2


def test_a_change_with_nothing_said_is_refused(api, policy, actor_for, line):
    outcome = run(policy, actor_for, ALI, "change_kpi", {"kpi": "Onboard"})
    assert outcome.data["result"] == "not_possible" and outcome.ui is None


def test_giving_a_team_kpi_to_one_person_is_a_card(api, policy, actor_for, line):
    made = api.post(
        f"{PERF}/team-kpis",
        json={
            "plan_year": YEAR,
            "assign_scope": "unit",
            "parent_line_id": line,
            "content": {"kpi_type": "quant_up", "name": "Active merchants", "target": "1200"},
        },
        headers=as_(JC_CXO),
    )
    assert made.status_code == 201, made.json()
    args = {"team_kpi": "Active merchants", "person": "Ali Raza", "weight": "20"}
    outcome = run(policy, actor_for, JC_CXO, "give_team_kpi", args)
    given = confirm(api, JC_CXO, outcome)
    assert given.status_code == 200 and len(given.json()["created"]) == 1
    # Given once: a second card is refused before it is shown.
    again = run(policy, actor_for, JC_CXO, "give_team_kpi", args)
    assert again.data["result"] == "not_possible"
    assert run(policy, actor_for, ALI, "give_team_kpi", args).data["result"] == (
        "no_team_kpis_you_created"
    )


def test_publishing_a_draft_scorecard_is_a_card(api, policy, actor_for):
    year = YEAR + 1
    card = api.post(
        "/api/v1/scorecards",
        json={"plan_year": year, "type": "SBU", "owner_unit_ref": "SBU-JAZZCASH", "name": "JC"},
        headers=as_(JC_CXO),
    ).json()
    api.post(
        f"/api/v1/scorecards/{card['id']}/lines",
        json={"kpi_name": "Merchant growth", "weight_percent": "60"},
        headers=as_(JC_CXO),
    )
    short = run(policy, actor_for, JC_CXO, "publish_scorecard", {"scorecard": "JC"}, year)
    assert short.data["result"] == "not_possible" and "100%" in short.data["why"]
    api.post(
        f"/api/v1/scorecards/{card['id']}/lines",
        json={"kpi_name": "Active wallets", "weight_percent": "40"},
        headers=as_(JC_CXO),
    )
    outcome = run(policy, actor_for, JC_CXO, "publish_scorecard", {"scorecard": "JC"}, year)
    assert confirm(api, JC_CXO, outcome).status_code == 200
    assert run(policy, actor_for, ALI, "publish_scorecard", {"scorecard": "JC"}, year).data[
        "result"
    ] in ("none_you_enter", "which_scorecard")


def test_marking_a_notification_read_is_a_card(api, policy, actor_for, line):
    outcome = run(policy, actor_for, ALI, "mark_notification_read", {})
    assert confirm(api, ALI, outcome).status_code == 200


# ---- tier 3: one item at a time, and the second model -----------------------------------------


def test_going_through_waiting_kpis_one_at_a_time(api, policy, actor_for, line):
    for name in ("Visit key merchants", "Train new agents"):
        kpi_id = draft(
            api, name=name, weight_percent="10", parent={"type": "scorecard_line", "id": line}
        )
        assert api.post(f"{KPIS}/{kpi_id}/submit", headers=as_(ALI)).status_code == 200
    first = run(policy, actor_for, MANAGER, "review_waiting", {})
    assert (first.data["position"], first.data["of"]) == (1, 2)
    assert first.data["confirm_button"] == "Agree" and first.ui.kind == "show_card"
    second = run(policy, actor_for, MANAGER, "review_waiting", {"position": "2"})
    assert second.data["kpi"] != first.data["kpi"]
    assert (
        run(policy, actor_for, MANAGER, "review_waiting", {"position": "3"}).data["result"]
        == "no_more"
    )
    assert run(policy, actor_for, ALI, "review_waiting", {}).data["result"] == "nothing_waiting"


def test_a_refusal_opens_the_kpi_it_names(api, policy, actor_for, line):
    args = {"topic": "save_submit_or_approve", "kpi": "Onboard"}
    outcome = run(policy, actor_for, ALI, "not_by_voice", args)
    assert outcome.ui == actions.Ui("open", f"/kpis/{ali_kpi(api)}")
    settings = run(policy, actor_for, CPO, "not_by_voice", {"topic": "settings_or_ai_switches"})
    assert settings.ui == actions.Ui("open", "/settings")
    assert run(policy, actor_for, ALI, "not_by_voice", {"topic": "settings_or_ai_switches"}).ui is (
        None
    )


def test_the_second_model_takes_the_steps_after_a_plan(monkeypatch, policy, actor_for):
    base = Scripted([[ToolCall("t1", "plan", {"steps": ["Open the team", "Open scorecards"]})]])
    planner = Scripted(
        [
            [ToolCall("t2", "open_screen", {"screen": "team"})],
            [TextDelta("The team screen is open.")],
        ]
    )
    planner.model = "big"
    monkeypatch.setattr(get_settings(), "voice_plan_model", "big")
    monkeypatch.setattr(
        brain.gateway, "voice_provider", lambda model=None: planner if model else base
    )
    result = brain.converse(
        policy, actor_for(MANAGER), [{"role": "user", "content": "Two things"}], plan_year=YEAR
    )
    assert result.text == "The team screen is open."
    assert len(base.seen) == 1 and len(planner.seen) == 2


def test_without_the_setting_every_step_uses_one_model(monkeypatch, policy, actor_for):
    base = Scripted(
        [
            [ToolCall("t1", "plan", {"steps": ["a", "b"]})],
            [TextDelta("Done planning.")],
        ]
    )
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: base)
    brain.converse(
        policy, actor_for(MANAGER), [{"role": "user", "content": "Two things"}], plan_year=YEAR
    )
    assert len(base.seen) == 2


def test_zainab_cannot_reach_what_is_not_hers(api, policy, actor_for, line):
    # A peer of Ali's: his KPI is not hers to read, change or ask about.
    assert (
        run(
            policy,
            actor_for,
            ZAINAB,
            "change_kpi",
            {"kpi": "Onboard", "person": "Ali Raza", "target": "1"},
        ).data["result"]
        == "not_visible"
    )
    asked = run(
        policy, actor_for, ZAINAB, "ask_feedback", {"kpi": "Onboard", "people": ["Hamza Iqbal"]}
    )
    assert asked.data["result"] == "which_kpi" and asked.ui is None
