"""Alex and the scorecard's results, score, lock, versions and forecast
(plans R2-3A to R2-3C). Alex says every figure the speaker may see on the
scorecard's screen (A-152), read through the screen's own functions; what
changes results and the ELT note stays on screen (A-153).

People as in test_forecast_agent: P001 Group CEO; P003 Group CFO (also
Finance); P012 Ali (JazzCash); P024 Zain (Consumer); P040 and P041 Finance."""

import json
from typing import Any

import test_voice
from test_forecast_agent import (
    ALI,
    BASE,
    CEO,
    CFO,
    FIN_A,
    FIN_B,
    YEAR,
    ZAIN,
    as_,
    new_card,
    record,
    send,
    switch,
    through_march,
    year_number,
)

from app.agents import stand_in_voice
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn


def run(policy, actor_for, person: str, name: str, args: dict[str, Any] | None = None):
    return actions.run(name, actions.Context(policy, actor_for(person), YEAR), args or {})


def locked_card(api, session):
    """JazzWorld through March, then the year: Revenue 103 (credit 110),
    Customers 95 (credit 80), a score of 98; locked by the Group CFO."""
    card = new_card(api)
    through_march(session, card)
    record(session)
    year_number(api, card, 0, "103")
    year_number(api, card, 1, "95")
    assert api.post(f"{BASE}/{card['id']}/lock", headers=as_(CFO)).status_code == 200
    return card


# ---- results and the score (R2-3A) -------------------------------------------------------


def test_she_reads_each_lines_results_as_the_screen_shows_them(api, session, policy, actor_for):
    card = new_card(api)
    through_march(session, card)
    found = run(policy, actor_for, ALI, "scorecard_results")  # JazzWorld when none is named
    data = found.data
    assert data["scorecard"] == f"JW {YEAR}" and data["score"] is None
    assert (data["scored_lines"], data["line_count"]) == (0, 2)
    assert data["results"] == {"state": "not locked"}
    revenue = data["lines"][0]
    assert revenue["kpi"] == "Revenue" and revenue["target"] == "100"
    assert revenue["status"] == "not scored yet: no full-year number"
    assert revenue["latest_actual"] == "9"
    assert revenue["latest"] == {
        "actual": "9",
        "period": f"March {YEAR}",
        "basis": "period",
        "tier": "closed",
        "check": "approved",
    }
    assert "waiting_for_a_check" not in data  # Finance only
    assert found.ui == actions.Ui("open", f"/scorecards/{card['id']}")


def test_the_score_lock_and_versions(api, session, policy, actor_for):
    card = locked_card(api, session)
    data = run(policy, actor_for, ZAIN, "scorecard_results", {"scorecard": "JazzWorld"}).data
    assert (data["score"], data["final_score"]) == ("98%", "98%")
    assert data["results"]["state"] == "locked" and data["results"]["score_version"] == 1
    assert data["lines"][0]["year_result"]["actual"] == "103"
    assert data["lines"][0]["credit"] == "110%"
    versions = run(policy, actor_for, ZAIN, "score_versions").data["versions"]
    assert [(v["version"], v["kind"], v["final_score"]) for v in versions] == [(1, "lock", "98%")]
    # A restatement the Group CFO approves is a new version, beside the one before.
    line = card["lines"][0]["id"]
    restated = api.post(
        f"{BASE}/{card['id']}/lines/{line}/restatements",
        json={"value": "101", "reason": "Audit adjustment"},
        headers=as_(FIN_A),
    ).json()
    waiting = run(policy, actor_for, CFO, "whats_waiting").data
    assert waiting["restatements_waiting_for_your_approval"] == [
        {"scorecard": f"JW {YEAR}", "kpi": "Revenue", "actual": "101"}
    ]
    api.post(f"{BASE}/results/{restated['id']}/approve", headers=as_(CFO))
    latest = run(policy, actor_for, ZAIN, "score_versions").data["versions"][0]
    assert (latest["version"], latest["kind"], latest["reason"]) == (
        2,
        "restatement",
        "Audit adjustment",
    )
    assert latest["previous_final_score"] == "98%"
    assert [(c["kpi"], c["actual"], c["previous_actual"]) for c in latest["lines_changed"]] == [
        ("Revenue", "101", "103")
    ]


def test_an_unlocked_scorecard_has_no_versions(api, policy, actor_for):
    new_card(api)
    assert run(policy, actor_for, ALI, "score_versions").data["result"] == "not_locked"


def test_finance_hears_what_waits_for_their_check(api, session, policy, actor_for):
    card = new_card(api)
    line = card["lines"][0]["id"]
    body = {
        "period_start": f"{YEAR}-01-01",
        "period_end": f"{YEAR}-01-31",
        "basis": "period",
        "value": "9",
        "tier": "closed",
    }
    entered = api.post(f"{BASE}/{card['id']}/lines/{line}/results", json=body, headers=as_(FIN_A))
    assert entered.status_code == 201, entered.json()
    checker = run(policy, actor_for, FIN_B, "whats_waiting")
    assert checker.data["scorecard_results_waiting_for_your_check"] == [
        {"scorecard": f"JW {YEAR}", "results": 1}
    ]
    assert checker.ui == actions.Ui("open", f"/scorecards?year={YEAR}")
    # Not the person who entered it (maker-checker), and nobody outside Finance.
    assert (
        "scorecard_results_waiting_for_your_check"
        not in run(policy, actor_for, FIN_A, "whats_waiting").data
    )
    assert (
        "scorecard_results_waiting_for_your_check"
        not in run(policy, actor_for, ALI, "whats_waiting").data
    )
    results = run(policy, actor_for, FIN_B, "scorecard_results").data
    assert results["waiting_for_a_check"] == 1
    assert results["lines"][0]["waiting_for_a_check"][0]["actual"] == "9"
    assert "waiting_for_a_check" not in run(policy, actor_for, ALI, "scorecard_results").data


def test_a_draft_scorecard_has_no_results_or_forecast(api, policy, actor_for):
    api.post(BASE, json={"plan_year": YEAR, "type": "JW", "name": f"JW {YEAR}"}, headers=as_(CEO))
    for name in ("scorecard_results", "score_versions", "scorecard_forecast"):
        found = run(policy, actor_for, CEO, name)
        assert found.data == {"scorecard": f"JW {YEAR}", "result": "not_published"}, name


# ---- the forecast (R2-3C) ----------------------------------------------------------------


def test_before_march_closes_she_says_when_the_forecast_starts(api, policy, actor_for):
    card = new_card(api)
    found = run(policy, actor_for, ALI, "scorecard_forecast")
    assert found.data == {
        "scorecard": f"JW {YEAR}",
        "results": "not locked",
        "track_record": [],
        "result": "forecast_not_started",
        "starts_after": f"March {YEAR}",
    }
    assert found.ui == actions.Ui("open", f"/scorecards/{card['id']}#forecast")


def test_she_reads_the_forecasts_figures(api, session, policy, actor_for):
    card = new_card(api)
    through_march(session, card)
    record(session)
    data = run(policy, actor_for, ALI, "scorecard_forecast", {"scorecard": "JazzWorld"}).data
    assert data["result"] == "forecast" and data["after_close_of"] == f"March {YEAR}"
    assert data["projected_score"] == "109.6%"
    assert data["projected_range"] == ["109.6%", "109.6%"]
    revenue, customers = data["lines"]
    assert (revenue["likely"], revenue["likely_credit"], revenue["band"]) == (
        "108",
        "126.67%",
        "on track",
    )
    assert customers["band"] == "at risk"
    assert customers["needed_each_month_left"]["target"] == "8.44"  # (100 - 24) / 9
    assert revenue["pattern"] == "even months" and revenue["confidence"] == "low"
    assert data["track_record"][0]["projected_score"] == "109.6%"
    assert "Never used for pay" in data["reference"]
    assert "elt_note" not in data  # Ali does not read the note
    assert card["id"] in str(run(policy, actor_for, ALI, "scorecard_forecast").ui)


def test_the_track_record_beside_the_locked_score(api, session, policy, actor_for):
    locked_card(api, session)
    row = run(policy, actor_for, ALI, "scorecard_forecast").data["track_record"][0]
    assert row == {
        "after_close_of": f"March {YEAR}",
        "projected_score": "109.6%",
        "range": ["109.6%", "109.6%"],
        "final_score": "98%",
        "error_points": "11.6",
        "final_in_range": False,
    }


def test_switched_off_she_gives_only_the_track_record(api, session, policy, actor_for):
    card = new_card(api)
    through_march(session, card)
    record(session)
    switch(session, "agent_enabled.forecast", False, "JAZZCASH")
    off = run(policy, actor_for, ALI, "scorecard_forecast").data
    assert off["result"] == "forecast_off" and "lines" not in off
    assert off["why"] == "The Scorecard Forecast Agent is switched off for your entity."
    assert [r["after_close_of"] for r in off["track_record"]] == [f"March {YEAR}"]
    assert run(policy, actor_for, ZAIN, "scorecard_forecast").data["result"] == "forecast"


def test_the_elt_note_sent_and_its_text(api, session, policy, actor_for):
    card = new_card(api)
    through_march(session, card)
    before = run(policy, actor_for, FIN_A, "scorecard_forecast").data["elt_note"]
    assert before == {"for": f"March {YEAR}", "sent_on": None, "who_sends": "Finance, on screen"}
    assert send(api, card, "Revenue lands at 108.").status_code == 201
    assert run(policy, actor_for, CEO, "scorecard_forecast").data["elt_note"]["sent_on"]
    listed = run(policy, actor_for, CEO, "forecast_notes")
    (note,) = listed.data["notes"]
    assert note["after_close_of"] == f"March {YEAR}" and note["scorecard"] == f"JW {YEAR}"
    assert note["text"] == "Revenue lands at 108."
    assert listed.ui == actions.Ui("open", f"/scorecards/forecast-notes?year={YEAR}")
    asked = run(policy, actor_for, CEO, "forecast_notes", {"month": "April"}).data
    assert asked["result"] == "no_note_for_that_month" and "text" not in asked["notes"][0]
    refused = run(policy, actor_for, ALI, "forecast_notes")
    assert refused.data["result"] == "not_a_reader" and refused.ui is None


# ---- what stays on screen (A-153) --------------------------------------------------------


def test_changing_results_and_the_note_stay_on_screen(api, policy, actor_for):
    card = new_card(api)
    note = run(policy, actor_for, FIN_A, "not_by_voice", {"topic": "elt_note"})
    assert "on screen" in note.data["why"]
    assert note.ui == actions.Ui("open", f"/scorecards/{card['id']}#forecast")
    results = run(policy, actor_for, CFO, "not_by_voice", {"topic": "scorecard_results"})
    assert "on screen" in results.data["why"]
    assert results.ui == actions.Ui("open", f"/scorecards?year={YEAR}")
    # No card is ever made for them (proposals.LEVEL lists every card kind).
    assert not {"lock", "restate", "approve_result", "record_underpin", "send_note"} & set(
        actions.ACTIONS
    )


def test_the_stand_ins_words(api):
    choose = stand_in_voice.choose
    assert choose("Draft the ELT note") == ("not_by_voice", {"topic": "elt_note"})
    assert choose("Send the ELT note to the CEO")[0] == "not_by_voice"
    assert choose("Any ELT notes this year?") == ("forecast_notes", {})
    assert choose("What's the forecast for JazzWorld?") == (
        "scorecard_forecast",
        {"scorecard": "JazzWorld"},
    )
    assert choose("Forecast my bonus")[0] == "not_by_voice"
    assert choose("Explain the forecast rule") == ("explain_rule", {"topic": "forecast"})
    assert choose("What's our score?") == ("scorecard_results", {"scorecard": ""})
    assert choose("Is the JazzWorld scorecard locked?") == (
        "scorecard_results",
        {"scorecard": "JazzWorld"},
    )
    assert choose("Show me the score versions") == ("score_versions", {"scorecard": ""})
    for change in ("Lock the scorecard", "Restate revenue", "Approve the results"):
        assert choose(change) == ("not_by_voice", {"topic": "scorecard_results"}), change


def test_spoken_answers_pass_the_grounding_check(api, session):
    card = locked_card(api, session)
    send(api, card, "JazzWorld is projected at 109.6%.")
    results = turn(api, ZAIN, "What's our score?")
    assert results["reply"] == (
        f"JW {YEAR} has a score of 98%. Its results were locked on "
        f"{results['reply'].split('locked on ')[1]}"
    )
    assert results["ui"]["target"] == f"/scorecards/{card['id']}"
    versions = turn(api, ZAIN, "Show me the score versions")
    assert versions["reply"].endswith("version 1 (lock), has a final score of 98%.")
    note = turn(api, CEO, "Read me the ELT note")
    assert note["reply"].endswith("JazzWorld is projected at 109.6%.")
    rule = turn(api, ALI, "Explain the forecast rule")
    assert rule["reply"].startswith("From March, the Scorecard Forecast Agent")


def test_a_forecast_spoken_with_its_figures(api, session):
    card = new_card(api)
    through_march(session, card)
    answer = turn(api, ALI, "What's the forecast?")
    assert answer["reply"] == (
        f"After the March {YEAR} close, JW {YEAR} is projected to score 109.6%, between "
        "109.6% and 109.6%. Not on track: Customers."
    )
    assert answer["ui"]["target"] == f"/scorecards/{card['id']}#forecast"
    assert json.dumps(answer).count("109.6") >= 3
