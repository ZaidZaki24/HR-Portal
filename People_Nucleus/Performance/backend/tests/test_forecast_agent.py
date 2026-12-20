"""The Scorecard Forecast Agent through the API (plan R2-3C; plain BRD
sections 7 and 11; A-138 to A-149): the forecast from closed months, last
year's pattern, the off switch, the daily snapshots and the track record,
and the ELT note.

People from the made-up organisation: P001 Group CEO (enters JazzWorld);
P002 CPO; P003 Group CFO (also Finance and the Finance unit's CXO); P004
JazzCash CXO; P005 Consumer CXO; P040 and P041 Finance; P012 Ali, a JazzCash
employee; P024 Zain, a Consumer employee."""

import calendar
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.agents import forecast_agent, forecast_task, gateway
from app.agents.models import AgentCall, AgentSuggestion, ScorecardForecast
from app.platform import runtime_settings
from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditEntry, Notification
from app.scorecards.models import ScorecardActual

CEO, CPO, CFO, JC_CXO, CON_CXO, FIN_A, FIN_B = (
    "P001",
    "P002",
    "P003",
    "P004",
    "P005",
    "P040",
    "P041",
)
ALI, ZAIN = "P012", "P024"
YEAR = 2027
BASE = "/api/v1/scorecards"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def switch(session, key, value, scope_ref=None):
    runtime_settings.change(
        session, key=key, value=value, scope_ref=scope_ref, reason="Test", changed_by=CPO
    )
    session.commit()


def new_card(api, year=YEAR, person=CEO, type_="JW", unit=None, average=False):
    """A published scorecard: Revenue 60% and Customers 40%, each with a
    target value of 100 for the year and levels 90 / 100 / 115."""
    card = api.post(
        BASE,
        json={"plan_year": year, "type": type_, "owner_unit_ref": unit, "name": f"{type_} {year}"},
        headers=as_(person),
    ).json()
    for name, weight in (("Revenue", "60"), ("Customers", "40")):
        fields = {
            "kpi_name": name,
            "weight_percent": weight,
            "target_value": "100",
            "threshold_percent": "90",
            "target_percent": "100",
            "stretch_percent": "115",
            "year_counted": "average" if average and name == "Customers" else "sum",
        }
        api.post(f"{BASE}/{card['id']}/lines", json=fields, headers=as_(person))
    return api.post(f"{BASE}/{card['id']}/publish", headers=as_(person)).json()


def closed(session, card, line_index, values, year=YEAR, first=1, state="approved"):
    """Finance's closed numbers for months first, first + 1 …, approved."""
    line = card["lines"][line_index]["id"]
    for offset, value in enumerate(values):
        month = first + offset
        session.add(
            ScorecardActual(
                line_id=line,
                period_start=date(year, month, 1),
                period_end=date(year, month, calendar.monthrange(year, month)[1]),
                basis="period",
                value=Decimal(str(value)),
                tier="closed",
                source="finance",
                source_ref=f"test close {year}-{month:02d}",
                maker_person_ref=FIN_A,
                check_state=state,
                checker_person_ref=FIN_B if state == "approved" else None,
                checked_at=datetime.now(UTC) if state == "approved" else None,
            )
        )
    session.flush()


def through_march(session, card):
    """Revenue 9 a month (108 for the year: credit 126.67); Customers 8 (96: credit 84)."""
    closed(session, card, 0, [9, 9, 9])
    closed(session, card, 1, [8, 8, 8])


def forecast(api, card, person=ALI):
    return api.get(f"{BASE}/{card['id']}/forecast", headers=as_(person))


def by_name(found):
    return {line["kpi_name"]: line for line in found["lines"]}


def record(session):
    kept = forecast_agent.record_forecasts(AccessMapPolicy(session))
    session.flush()
    return kept


def told(session, kind):
    return sorted(
        session.scalars(
            select(Notification.recipient_person_ref).where(Notification.kind == kind)
        ).all()
    )


# ---- the forecast (A-138, A-141, A-142, A-147) --------------------------------------------


def test_there_is_no_forecast_until_march_is_closed(api, session):
    card = new_card(api)
    closed(session, card, 0, [9, 9])
    closed(session, card, 1, [8, 8])
    found = forecast(api, card).json()
    assert found["available"] is False
    assert found["message"] == "The forecast starts once March 2027 is closed for every line."
    assert found["as_of_month"] == 2 and found["lines"] == []


def test_the_forecast_runs_the_closed_months_forward(api, session):
    card = new_card(api)
    through_march(session, card)
    found = forecast(api, card).json()
    assert found["available"] is True and found["message"] is None
    assert found["as_of_month"] == 3 and found["line_count"] == found["lines_forecast"] == 2
    lines = by_name(found)
    revenue, customers = lines["Revenue"], lines["Customers"]
    assert (revenue["likely"], revenue["low"], revenue["high"]) == ("108", "108", "108")
    assert revenue["band"] == "on_track" and revenue["likely_credit_percent"] == "126.67"
    assert customers["likely"] == "96" and customers["band"] == "at_risk"
    # The nine months left must bring (90 - 24) / 9, (100 - 24) / 9, (115 - 24) / 9 each.
    assert customers["needed"] == {"threshold": "7.33", "target": "8.44", "stretch": "10.11"}
    assert customers["pattern"] == "even" and customers["pattern_from"] is None
    assert customers["confidence"]["level"] == "low"
    assert [s["part"] for s in customers["sources"]] == ["Months", "Pattern", "Levels"]
    # 60% × 126.67 + 40% × 84 (section 7's slider on the likely values).
    assert found["projected_score"] == {
        "likely_percent": "109.6",
        "low_percent": "109.6",
        "high_percent": "109.6",
    }
    assert found["rule_version"] == 1 and found["method_version"] == 1


def test_the_range_comes_from_the_weakest_and_strongest_months(api, session):
    card = new_card(api)
    closed(session, card, 0, [8, 9, 10])
    closed(session, card, 1, [8, 8, 8])
    revenue = by_name(forecast(api, card).json())["Revenue"]
    assert (revenue["low"], revenue["likely"], revenue["high"]) == ("99", "108", "117")


def test_numbers_waiting_or_provisional_are_not_read(api, session):
    card = new_card(api)
    through_march(session, card)
    # April: Finance's closed numbers wait for their check, and the data
    # warehouse's provisional figure does not count for the forecast (A-138).
    closed(session, card, 0, [50], first=4, state="waiting")
    closed(session, card, 1, [50], first=4, state="waiting")
    session.add(
        ScorecardActual(
            line_id=card["lines"][0]["id"],
            period_start=date(YEAR, 1, 1),
            period_end=date(YEAR, 4, 30),
            basis="ytd",
            value=Decimal(80),
            tier="provisional",
            source="data_warehouse",
            check_state="not_needed",
        )
    )
    session.flush()
    found = forecast(api, card).json()
    assert found["as_of_month"] == 3
    assert by_name(found)["Revenue"]["likely"] == "108"


def test_the_scorecards_month_is_the_last_one_every_line_has_closed(api, session):
    card = new_card(api)
    closed(session, card, 0, [9, 9, 9, 9, 9])
    closed(session, card, 1, [8, 8, 8])
    found = forecast(api, card).json()
    assert found["as_of_month"] == 3
    assert {line["months_used"] for line in found["lines"]} == {3}


def test_last_years_pattern_is_read_from_the_same_measure(api, session):
    last = new_card(api, year=YEAR - 1)
    # Last year: a quiet first half and a busy second.
    closed(session, last, 0, [5] * 6 + [15] * 6, year=YEAR - 1)
    closed(session, last, 1, [8] * 11, year=YEAR - 1)  # December missing: no pattern
    card = new_card(api)
    closed(session, card, 0, [6, 6, 6])
    closed(session, card, 1, [8, 8, 8])
    lines = by_name(forecast(api, card).json())
    revenue = lines["Revenue"]
    # 18 so far at half pace; the rest of the year holds 10.5 "normal" months of 12.
    assert revenue["likely"] == "144"
    assert revenue["pattern"] == "last_year" and revenue["pattern_from"] == "JW 2026"
    assert lines["Customers"]["pattern"] == "even"
    assert "all 12 months" in lines["Customers"]["sources"][1]["source"]


def test_an_average_line_is_projected_on_its_months_not_their_sum(api, session):
    card = new_card(api, average=True)
    closed(session, card, 0, [9, 9, 9])
    closed(session, card, 1, [96, 98, 100])
    customers = by_name(forecast(api, card).json())["Customers"]
    assert customers["year_counted"] == "average"
    assert customers["likely"] == "98"
    # (294 + 9 × 96) ÷ 12 and (294 + 9 × 100) ÷ 12.
    assert (customers["low"], customers["high"]) == ("96.5", "99.5")


def test_a_line_says_how_its_year_is_counted(api):
    card = new_card(api)
    line = card["lines"][1]
    assert line["year_counted"] == "sum"
    changed = api.patch(
        f"{BASE}/{card['id']}/lines/{line['id']}",
        json={"year_counted": "average"},
        headers=as_(CEO),
    )
    assert changed.status_code == 200
    assert changed.json()["lines"][1]["year_counted"] == "average"
    wrong = api.patch(
        f"{BASE}/{card['id']}/lines/{line['id']}",
        json={"year_counted": "median"},
        headers=as_(CEO),
    )
    assert wrong.status_code == 422


def test_the_first_month_is_a_setting(api, session):
    card = new_card(api)
    through_march(session, card)
    switch(session, "forecast_first_month", 4)
    found = forecast(api, card).json()
    assert found["available"] is False and found["first_month"] == 4
    assert "April 2027" in found["message"]


def test_the_forecast_is_read_as_the_scorecard_is(api, session):
    card = new_card(api, person=CON_CXO, type_="SBU", unit="SBU-CONSUMER")
    through_march(session, card)
    assert forecast(api, card, ZAIN).status_code == 200
    assert forecast(api, card, ALI).status_code == 404  # another unit's (section 12)
    assert forecast(api, card, FIN_A).status_code == 200


def test_a_draft_scorecard_has_no_forecast(api):
    draft = api.post(
        BASE, json={"plan_year": YEAR, "type": "JW", "name": "Draft"}, headers=as_(CEO)
    ).json()
    found = api.get(f"{BASE}/{draft['id']}/forecast", headers=as_(CEO))
    assert found.status_code == 422 and found.json()["code"] == "scorecard_not_published"


def test_switched_off_it_shows_only_its_track_record(api, session):
    card = new_card(api)
    through_march(session, card)
    assert record(session) >= 1
    switch(session, "agent_enabled.forecast", False, "JAZZCASH")
    found = forecast(api, card, ALI).json()
    assert found["available"] is False
    assert found["message"] == "The Scorecard Forecast Agent is switched off for your entity."
    assert found["lines"] == [] and found["projected_score"] is None
    assert [row["as_of_month"] for row in found["track_record"]] == [3]
    # Someone in another entity still sees it.
    assert forecast(api, card, ZAIN).json()["available"] is True


# ---- the snapshots and the track record (A-145, A-149) ------------------------------------


def snapshots(session, card):
    return list(
        session.scalars(
            select(ScorecardForecast)
            .where(ScorecardForecast.scorecard_id == card["id"])
            .order_by(ScorecardForecast.as_of_month)
        )
    )


def test_each_closed_month_is_kept_once(api, session):
    card = new_card(api)
    through_march(session, card)
    record(session)
    record(session)
    kept = snapshots(session, card)
    assert [s.as_of_month for s in kept] == [3]
    assert abs(kept[0].score_likely - Decimal("109.6")) < Decimal("0.0001")
    assert {line["kpi_name"] for line in kept[0].lines} == {"Revenue", "Customers"}
    closed(session, card, 0, [9], first=4)
    closed(session, card, 1, [8], first=4)
    record(session)
    assert [s.as_of_month for s in snapshots(session, card)] == [3, 4]
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "scorecard_forecast",
            AuditEntry.subject_id == str(kept[0].id),
        )
    )
    assert entry is not None and entry.actor_kind == "system"


def test_a_kept_forecast_is_never_changed(api, session):
    card = new_card(api)
    through_march(session, card)
    record(session)
    kept = snapshots(session, card)[0]
    with pytest.raises(DBAPIError), session.begin_nested():
        session.execute(
            text("UPDATE scorecard_forecast SET score_likely = 1 WHERE id = :id"),
            {"id": kept.id},
        )


def test_finance_is_told_when_the_jazzworld_note_can_be_drafted(api, session):
    jazzworld = new_card(api)
    through_march(session, jazzworld)
    unit = new_card(api, person=JC_CXO, type_="SBU", unit="SBU-JAZZCASH")
    through_march(session, unit)
    record(session)
    assert told(session, "forecast_note_ready") == [CFO, FIN_A, FIN_B]  # JazzWorld only
    record(session)
    assert told(session, "forecast_note_ready") == [CFO, FIN_A, FIN_B]  # once


def year_number(api, card, line_index, value):
    line = card["lines"][line_index]["id"]
    body = {
        "period_start": f"{YEAR}-01-01",
        "period_end": f"{YEAR}-12-31",
        "basis": "ytd",
        "value": value,
        "tier": "closed",
    }
    entered = api.post(f"{BASE}/{card['id']}/lines/{line}/results", json=body, headers=as_(FIN_A))
    api.post(f"{BASE}/results/{entered.json()['id']}/approve", headers=as_(FIN_B))


def test_the_track_record_sets_each_forecast_beside_the_locked_score(api, session):
    card = new_card(api)
    through_march(session, card)
    record(session)
    before = forecast(api, card).json()["track_record"]
    assert before[0]["likely_percent"] == "109.6" and before[0]["final_percent"] is None
    # The year: Revenue 103 (credit 110), Customers 95 (credit 80): 98.
    year_number(api, card, 0, "103")
    year_number(api, card, 1, "95")
    assert api.post(f"{BASE}/{card['id']}/lock", headers=as_(CFO)).status_code == 200
    row = forecast(api, card).json()["track_record"][0]
    assert row["final_percent"] == "98"
    assert row["error_points"] == "11.6"  # 109.6 forecast, 98 final
    assert row["in_range"] is False


# ---- the ELT note (A-143, A-144) ----------------------------------------------------------


def draft(api, card, person=FIN_A):
    return api.post(f"{BASE}/{card['id']}/forecast/note-draft", headers=as_(person))


def send(api, card, text, suggestion_id=None, month=3, person=FIN_A):
    body = {"as_of_month": month, "text": text, "agent_suggestion_id": suggestion_id}
    return api.post(f"{BASE}/{card['id']}/forecast/notes", json=body, headers=as_(person))


def test_finance_drafts_the_note_from_the_forecasts_figures(api, session):
    card = new_card(api)
    through_march(session, card)
    assert forecast(api, card, FIN_A).json()["allowed_actions"] == ["draft_note", "send_note"]
    assert forecast(api, card, ALI).json()["allowed_actions"] == []
    drafted = draft(api, card)
    assert drafted.status_code == 201, drafted.json()
    note = drafted.json()
    assert note["as_of_month"] == 3 and note["provider"] == "stand-in"
    assert note["text"].startswith("JW 2027: the forecast after the March close.")
    assert "Projected score: 109.6% (range 109.6% to 109.6%)." in note["text"]
    assert "Customers: likely 96 for the year (range 96 to 96)" in note["text"]
    assert "Finance's official forecast remains the reference number." in note["text"]
    assert note["confidence"]["level"] == "medium"
    call = session.scalar(select(AgentCall).where(AgentCall.task == "forecast.note"))
    assert call.result == "answered" and call.acting_person_ref == FIN_A
    kept = session.get(AgentSuggestion, uuid.UUID(note["suggestion_id"]))
    assert kept.output_kind == "elt_note" and kept.input_ref_id == card["id"]


def test_only_finance_drafts_and_only_for_jazzworld(api, session):
    card = new_card(api)
    through_march(session, card)
    refused = draft(api, card, ALI)
    assert refused.status_code == 403 and refused.json()["code"] == "forbidden"
    assert draft(api, card, JC_CXO).status_code == 403
    unit = new_card(api, person=JC_CXO, type_="SBU", unit="SBU-JAZZCASH")
    through_march(session, unit)
    assert draft(api, unit).json()["code"] == "forecast_note_jazzworld_only"


def test_no_note_before_the_forecast_starts(api, session):
    card = new_card(api)
    closed(session, card, 0, [9, 9])
    closed(session, card, 1, [8, 8])
    refused = draft(api, card)
    assert refused.status_code == 409 and refused.json()["code"] == "forecast_not_ready"


def test_a_note_sent_as_drafted_is_accepted_and_reaches_the_elt(api, session):
    card = new_card(api)
    through_march(session, card)
    note = draft(api, card).json()
    sent = send(api, card, note["text"], note["suggestion_id"])
    assert sent.status_code == 201, sent.json()
    assert sent.json()["from_draft"] is True and sent.json()["sent_by"]["person_ref"] == FIN_A
    kept = session.get(AgentSuggestion, uuid.UUID(note["suggestion_id"]))
    assert kept.outcome == "accepted"
    # The ELT (unit CXOs, the Group CFO among them), the Group CEO and the CPO.
    assert told(session, "forecast_note_sent") == [CEO, CPO, CFO, JC_CXO, CON_CXO]
    again = send(api, card, "Another note")
    assert again.status_code == 409 and again.json()["code"] == "note_already_sent"
    found = forecast(api, card, FIN_A).json()
    assert found["allowed_actions"] == [] and found["note_sent_id"] == sent.json()["id"]


def test_an_edited_note_counts_as_edited(api, session):
    card = new_card(api)
    through_march(session, card)
    note = draft(api, card).json()
    send(api, card, note["text"] + "\n\nWe will review Customers in April.", note["suggestion_id"])
    assert session.get(AgentSuggestion, uuid.UUID(note["suggestion_id"])).outcome == "edited"


def test_a_note_may_be_written_by_hand_and_a_draft_discarded(api, session):
    card = new_card(api)
    through_march(session, card)
    note = draft(api, card).json()
    rejected = api.post(
        f"{BASE}/{card['id']}/forecast/note-draft/{note['suggestion_id']}/reject",
        headers=as_(FIN_A),
    )
    assert rejected.json() == {"suggestion_id": note["suggestion_id"], "outcome": "rejected"}
    used = send(api, card, "Written by hand.", note["suggestion_id"])
    assert used.status_code == 422 and used.json()["code"] == "outcome_recorded"
    other = send(api, card, "Someone else's draft.", note["suggestion_id"], person=FIN_B)
    assert other.json()["code"] == "not_your_suggestion"
    by_hand = send(api, card, "Written by hand.")
    assert by_hand.status_code == 201 and by_hand.json()["from_draft"] is False


def test_a_note_is_for_a_closed_month(api, session):
    card = new_card(api)
    through_march(session, card)
    refused = send(api, card, "April already?", month=4)
    assert refused.status_code == 422
    assert refused.json()["errors"][0]["field"] == "as_of_month"


def test_switched_off_no_draft_but_a_note_by_hand(api, session):
    card = new_card(api)
    through_march(session, card)
    switch(session, "agent_enabled_everywhere.forecast", False)
    assert forecast(api, card, FIN_A).json()["allowed_actions"] == ["send_note"]
    refused = draft(api, card)
    assert refused.status_code == 409 and refused.json()["code"] == "agent_off"
    assert (
        session.scalar(select(AgentCall.result).where(AgentCall.task == "forecast.note"))
        == "switched_off"
    )
    assert send(api, card, "Written by hand.").status_code == 201


def test_who_reads_the_notes(api, session):
    card = new_card(api)
    through_march(session, card)
    sent = send(api, card, "The note.").json()
    for reader in (CEO, CPO, CFO, JC_CXO, CON_CXO, FIN_B):
        listed = api.get("/api/v1/forecast/notes", params={"plan_year": YEAR}, headers=as_(reader))
        assert [n["id"] for n in listed.json()["notes"]] == [sent["id"]], reader
        one = api.get(f"/api/v1/forecast/notes/{sent['id']}", headers=as_(reader))
        assert one.json()["text"] == "The note."
    for other in (ALI, "P030", "P032", "P060"):  # employee, HRBP, Rewards, People Committee
        one = api.get(f"/api/v1/forecast/notes/{sent['id']}", headers=as_(other))
        assert one.status_code == 404, other
        assert api.get("/api/v1/forecast/notes", headers=as_(other)).status_code == 404


def test_a_note_with_a_number_from_nowhere_is_withheld():
    request = forecast_task.NoteRequest(
        scorecard="JW 2027",
        plan_year=2027,
        month="March",
        score_likely="109.6",
        score_low="100",
        score_high="120",
        line_count=1,
        on_track=1,
        at_risk=0,
        off_track=0,
        lines=(forecast_task.NoteLine("Revenue", "", "108", "99", "117", "on track", "10", False),),
    )
    kept = forecast_task.read_note(request, {"text": "Revenue lands at 108, score 109.6%."})
    assert kept.withheld is None and kept.sources
    made_up = forecast_task.read_note(request, {"text": "Revenue lands at 250."})
    assert made_up.withheld == "The note has a number that is not in the forecast."
    with pytest.raises(gateway.CitationError):
        gateway.ask(forecast_task.NOTE, request, provider=_Saying("Revenue lands at 250."))


class _Saying:
    name, model = "test", None

    def __init__(self, text: str) -> None:
        self.text = text

    def answer(self, task, request):
        return {"text": self.text}


def test_the_note_carries_no_person():
    assert not gateway.protected_fields(forecast_task.NoteRequest)
    assert forecast_task.NOTE.local_only  # A-144


# ---- the agent's place in the shared pieces (F40) -----------------------------------------


def test_the_forecast_agent_is_live_and_answered_by_the_stand_in(api):
    agents = {a["agent"]: a for a in api.get("/api/v1/agents", headers=as_(ALI)).json()}
    assert agents["forecast"]["live"] is True and agents["forecast"]["enabled"] is True
    assert agents["forecast"]["provider"] == "stand-in"


def test_the_note_counts_in_the_acceptance_report(api, session):
    card = new_card(api)
    through_march(session, card)
    note = draft(api, card).json()
    send(api, card, note["text"], note["suggestion_id"])
    report = api.get("/api/v1/agents/acceptance", headers=as_(CPO)).json()
    rows = [m for m in report["months"] if m["agent"] == "forecast" and m["drafts"]]
    assert rows and rows[0]["accepted"] == 1
