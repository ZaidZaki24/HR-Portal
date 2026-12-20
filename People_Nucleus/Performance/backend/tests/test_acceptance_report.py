"""The monthly AI acceptance report (plan 3C; plain BRD section 11; R-09;
owner's answers A-23 to A-26 and A-29).

Drafts are written straight into agent_suggestion with chosen times, so
months and outcomes are exact. People from the made-up organisation: P012
Ali and P013 Zainab report to P011; P014 to P010 (all JazzCash); P022 and
P023 report to P021 (Consumer)."""

import dataclasses
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import delete, select

from app.agents import acceptance, registry
from app.agents.models import AgentCall, AgentSuggestion
from app.goals import reminders
from app.goals.reminders import Calendar
from app.platform.models import Notification

CEO, CPO, HRBP_JC, HRBP_CON, PC, COMPLIANCE = "P001", "P002", "P030", "P031", "P060", "P050"
JC_MANAGER, JC_HEAD, CON_MANAGER = "P011", "P010", "P021"
API = "/api/v1"
NOW = datetime(2026, 10, 9, 6, 0, tzinfo=UTC)
WEEKEND = frozenset({"sat", "sun"})


@pytest.fixture(autouse=True)
def no_other_drafts(session):
    session.execute(delete(AgentSuggestion))


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person}


def draft(session, person, at, outcome=None, entity="JAZZCASH"):
    session.add(
        AgentSuggestion(
            id=uuid.uuid4(),
            agent="goal",
            output_kind="kpi_draft",
            acting_person_ref=person,
            entity_ref=entity,
            input_text="Sign up 400 merchants",
            output={},
            sources={},
            provider="stand-in",
            created_at=at,
            outcome=outcome,
            outcome_at=at if outcome else None,
        )
    )
    session.flush()


def report_for(policy, actor_for, person, months=3, now=NOW):
    return acceptance.report(policy, actor_for(person), months, now)


def goal_months(report):
    """Each month has a row per built agent; these tests follow the Goal Agent's."""
    return [m for m in report.months if m.agent == "goal"]


# ---- the figures (A-23) ----------------------------------------------------------------


def test_counts_and_shares_of_the_drafts_with_an_outcome(session, policy, actor_for):
    october = datetime(2026, 10, 2, 9, 0, tzinfo=UTC)
    for outcome in ("accepted", "accepted", "edited", "rejected", None):
        draft(session, "P012", october, outcome)
    month = report_for(policy, actor_for, CPO).months[0]
    c = month.counts
    assert (month.month, month.agent) == (date(2026, 10, 1), "goal")
    assert (c.drafts, c.accepted, c.edited, c.rejected, c.no_outcome) == (5, 2, 1, 1, 1)
    assert c.share(c.accepted) == Decimal("50.0")
    assert c.share(c.edited) == Decimal("25.0")
    assert c.share(c.rejected) == Decimal("25.0")
    # The headline: accepted with little or no editing (section 11's go-live test).
    assert c.share(c.accepted + c.edited) == Decimal("75.0")


def test_no_share_when_nothing_has_an_outcome():
    counts = acceptance.Counts()
    counts.add(None)
    assert counts.share(counts.accepted) is None


def test_every_month_in_the_window_is_shown_newest_first(session, policy, actor_for):
    draft(session, "P012", datetime(2026, 8, 20, tzinfo=UTC), "accepted")
    months = goal_months(report_for(policy, actor_for, CPO, months=3))
    assert [m.month for m in months] == [date(2026, 10, 1), date(2026, 9, 1), date(2026, 8, 1)]
    assert [m.counts.drafts for m in months] == [0, 0, 1]


def test_a_draft_counts_in_its_month_in_pakistan_time(session, policy, actor_for):
    # 30 Sep 19:30 UTC is 1 Oct 00:30 in Pakistan.
    draft(session, "P012", datetime(2026, 9, 30, 19, 30, tzinfo=UTC), "accepted")
    draft(session, "P012", datetime(2026, 9, 30, 18, 30, tzinfo=UTC), "rejected")
    october, september = goal_months(report_for(policy, actor_for, CPO, months=2))
    assert (october.counts.accepted, september.counts.rejected) == (1, 1)


def test_rows_per_entity(session, policy, actor_for):
    at = datetime(2026, 10, 2, tzinfo=UTC)
    draft(session, "P012", at, "accepted", entity="JAZZCASH")
    draft(session, "P022", at, "rejected", entity="JAZZ-MOBILE")
    rows = {r.entity_ref: r.counts for r in report_for(policy, actor_for, PC).entities}
    assert (rows["JAZZCASH"].accepted, rows["JAZZ-MOBILE"].rejected) == (1, 1)


# ---- per manager (A-24) ----------------------------------------------------------------


def test_a_draft_counts_under_the_drafters_line_manager(session, policy, actor_for):
    at = datetime(2026, 10, 2, tzinfo=UTC)
    draft(session, "P012", at, "accepted")
    draft(session, "P013", at, "edited")
    draft(session, "P014", at, "rejected")
    draft(session, "P022", at, "accepted", entity="JAZZ-MOBILE")
    draft(session, CEO, at, "accepted", entity="JAZZWORLD")  # no manager: totals only
    rows = {r.manager_ref: r for r in report_for(policy, actor_for, CPO).managers}
    assert set(rows) == {JC_MANAGER, JC_HEAD, CON_MANAGER}
    assert (rows[JC_MANAGER].counts.accepted, rows[JC_MANAGER].counts.edited) == (1, 1)
    assert rows[JC_MANAGER].manager_unit_ref == "SBU-JAZZCASH"
    assert report_for(policy, actor_for, CPO).months[0].counts.drafts == 5


# ---- who sees what (A-26) --------------------------------------------------------------


@pytest.fixture
def two_units(session):
    # The API reads the report as of now.
    at = datetime.now(UTC)
    draft(session, "P012", at, "accepted")
    draft(session, "P022", at, "accepted", entity="JAZZ-MOBILE")


def test_the_cpo_and_the_group_ceo_see_every_manager(api, two_units):
    for person in (CPO, CEO):
        body = api.get(f"{API}/agents/acceptance", headers=as_(person)).json()
        assert body["scope"] == "all_managers"
        assert {m["manager"]["person_ref"] for m in body["managers"]} == {JC_MANAGER, CON_MANAGER}


def test_an_hrbp_sees_the_managers_in_their_units(api, two_units):
    body = api.get(f"{API}/agents/acceptance", headers=as_(HRBP_JC)).json()
    assert body["scope"] == "unit_managers"
    assert [m["manager"]["person_ref"] for m in body["managers"]] == [JC_MANAGER]
    assert body["managers"][0]["unit_name"] == "JazzCash"
    # The summary is everyone's.
    assert body["months"][0]["drafts"] == 2


def test_the_people_committee_sees_the_summary_only(api, two_units):
    body = api.get(f"{API}/agents/acceptance", headers=as_(PC)).json()
    assert body["scope"] == "summary"
    assert body["managers"] is None
    assert body["months"][0]["acceptance_percent"] == "100.0"
    assert {e["entity_name"] for e in body["entities"]} == {"JazzCash", "Jazz Mobile"}


@pytest.mark.parametrize("person", [COMPLIANCE, JC_MANAGER, "P012", "P032", "P041", "P004"])
def test_nobody_else_sees_it(api, person):
    response = api.get(f"{API}/agents/acceptance", headers=as_(person))
    assert response.status_code == 404


def test_months_are_limited(api):
    assert api.get(f"{API}/agents/acceptance?months=25", headers=as_(CPO)).status_code == 422
    body = api.get(f"{API}/agents/acceptance?months=2", headers=as_(CPO)).json()
    assert len({m["month"] for m in body["months"]}) == 2  # a row per built agent


# ---- the monthly notice (A-29) ---------------------------------------------------------

CAL = Calendar(weekend=WEEKEND, holidays=frozenset())
# November 2026: Mon 2nd is the 1st working day, Wed 4th the 3rd.


def notices(session) -> list[Notification]:
    return list(
        session.scalars(
            select(Notification)
            .where(Notification.kind == "acceptance_report_ready")
            .order_by(Notification.recipient_person_ref)
        )
    )


def test_readers_are_told_once_from_the_set_working_day(session):
    draft(session, "P012", datetime(2026, 10, 15, tzinfo=UTC), "accepted")
    assert acceptance.notify_report_ready(session, date(2026, 11, 3), CAL.nth_working_day) == 0
    sent = acceptance.notify_report_ready(session, date(2026, 11, 4), CAL.nth_working_day)
    told = notices(session)
    assert sent == len(told) == 5
    assert [n.recipient_person_ref for n in told] == [CEO, CPO, HRBP_JC, HRBP_CON, PC]
    assert told[0].title == "AI acceptance figures for October 2026"
    assert told[0].body == (
        "The AI agents' acceptance figures for October 2026 are ready. Goal Agent: 1 draft."
    )
    assert told[0].link_path == "/oversight/acceptance"
    assert acceptance.notify_report_ready(session, date(2026, 11, 5), CAL.nth_working_day) == 0


def test_no_notice_for_a_month_without_drafts(session):
    assert acceptance.notify_report_ready(session, date(2026, 11, 4), CAL.nth_working_day) == 0


def test_the_notice_day_is_the_cpos_setting(session):
    from app.platform import runtime_settings

    runtime_settings.change(
        session,
        key="acceptance_report_working_day",
        value=1,
        scope_ref=None,
        reason="Earlier",
        changed_by=CPO,
        if_match=runtime_settings.etag(None),
    )
    draft(session, "P012", datetime(2026, 10, 15, tzinfo=UTC), "accepted")
    assert acceptance.notify_report_ready(session, date(2026, 11, 2), CAL.nth_working_day) == 5


def test_the_daily_job_sends_it_on_working_days_only(session):
    draft(session, "P012", datetime(2026, 10, 15, tzinfo=UTC), "accepted")
    saturday = datetime(2026, 11, 7, 3, 0, tzinfo=UTC)
    assert reminders.run(session, saturday).acceptance_notices == 0
    monday = saturday + timedelta(days=2)
    assert reminders.run(session, monday).acceptance_notices == 5


# ---- more than one agent (plan R2-1B; A-42 to A-44) ------------------------------------


def call(session, person, at, result, entity="JAZZCASH", task="goal.draft"):
    session.add(
        AgentCall(
            agent="goal",
            task=task,
            acting_person_ref=person,
            entity_ref=entity,
            provider="stand-in",
            called_at=at,
            result=result,
        )
    )
    session.flush()


def with_goal_output(monkeypatch, **changes):
    """The Goal Agent's KPI draft registered with other rules, for the test."""
    spec = registry.AGENT_SPECS["goal"]
    output = dataclasses.replace(spec.outputs[0], **changes)
    monkeypatch.setitem(registry.AGENT_SPECS, "goal", dataclasses.replace(spec, outputs=(output,)))


def test_only_built_agents_have_month_rows(session, policy, actor_for, monkeypatch):
    months = report_for(policy, actor_for, CPO, months=2).months
    # The Forecast Agent is built in plan R2-3C; the voice assistant counts nothing.
    assert {m.agent for m in months} == {"goal", "feedback", "forecast"}
    assert len(months) == 6
    spec = registry.AGENT_SPECS["forecast"]
    monkeypatch.setitem(registry.AGENT_SPECS, "forecast", dataclasses.replace(spec, live=False))
    months = report_for(policy, actor_for, CPO, months=2).months
    assert {m.agent for m in months} == {"goal", "feedback"}


def test_an_output_nobody_acts_on_is_not_counted(session, policy, actor_for, monkeypatch):
    # A-43: the Forecast Agent's projections, for one, are not counted.
    draft(session, "P012", datetime(2026, 10, 2, tzinfo=UTC), "accepted")
    with_goal_output(monkeypatch, counted=False)
    found = report_for(policy, actor_for, CPO)
    assert found.months[0].counts.drafts == 0
    assert found.entities == [] and found.managers == []


def test_a_draft_may_count_under_the_person_who_decided(session, policy, actor_for, monkeypatch):
    # A-42: a check-in summary counts under the manager who edited and sent it.
    with_goal_output(monkeypatch, counts_under="acting_person")
    draft(session, JC_MANAGER, datetime(2026, 10, 2, tzinfo=UTC), "accepted")
    (row,) = report_for(policy, actor_for, CPO).managers
    assert (row.manager_ref, row.manager_unit_ref) == (JC_MANAGER, "SBU-JAZZCASH")


def test_calls_that_could_not_answer_are_counted_apart(session, policy, actor_for):
    at = datetime(2026, 10, 2, tzinfo=UTC)
    draft(session, "P012", at, "accepted")
    call(session, "P012", at, "provider_failed")
    call(session, "P013", at, "citation_failure")
    call(session, "P012", at, "switched_off")  # the agent was off: not a failure to answer
    call(session, "P012", at, "answered")
    call(session, "P012", at, "provider_failed", task="no.such.task")
    found = report_for(policy, actor_for, CPO)
    month = found.months[0].counts
    assert (month.drafts, month.could_not_answer) == (1, 2)
    assert found.entities[0].counts.could_not_answer == 2
    (manager,) = found.managers
    assert (manager.manager_ref, manager.counts.could_not_answer) == (JC_MANAGER, 2)


def test_the_api_names_each_agent_and_its_failures(api, session):
    call(session, "P012", datetime.now(UTC), "provider_failed")
    body = api.get(f"{API}/agents/acceptance?months=1", headers=as_(CPO)).json()
    month, other, forecast = body["months"]
    assert (other["agent"], other["agent_label"]) == ("feedback", "Feedback Agent")
    assert (forecast["agent"], forecast["agent_label"]) == ("forecast", "Scorecard Forecast Agent")
    assert (month["agent"], month["agent_label"], month["could_not_answer"]) == (
        "goal",
        "Goal Agent",
        1,
    )
