"""Run-time settings (docs/domain_model.md, "setting"): starting values from
the BRD, changes kept as history with a reason, only the CPO changes them
(DM-09, R-07), changes take effect at once (A-6)."""

import uuid
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.platform import runtime_settings as rs
from app.platform.models import AuditEntry, Setting
from app.platform.problems import ProblemError

CPO, CEO, EMPLOYEE = "P002", "P001", "P012"


def change(session, key, value, *, scope_ref=None, reason="Agreed with the ELT", if_match=None):
    return rs.change(
        session,
        key=key,
        value=value,
        scope_ref=scope_ref,
        reason=reason,
        changed_by=CPO,
        if_match=if_match,
    )


def refused(call) -> ProblemError:
    with pytest.raises(ProblemError) as caught:
        call()
    return caught.value


# ---- starting values ---------------------------------------------------------------


def test_starting_values_are_the_brds(session):
    assert rs.get(session, "goal_setting_window") is None  # I-4: set later
    assert rs.get(session, "kpi_weight_min") == Decimal("0.05")  # P-01, as a fraction
    assert rs.get(session, "kpi_weight_max") == Decimal("0.40")
    assert rs.get(session, "kpi_nudge_after_working_days") == 5  # P-02
    assert rs.get(session, "kpi_escalate_after_working_days") == 10
    assert rs.get(session, "audit_retention_years") == 7  # P-06
    assert rs.get(session, "working_week_weekend_days") == ["sat", "sun"]  # U-06
    assert rs.get(session, "holidays") == []
    assert rs.get(session, "agent_enabled.goal", "JAZZCASH") is True  # R-07
    for agent in ("goal", "feedback", "forecast"):  # A-41, A-45
        assert rs.get(session, f"agent_enabled_everywhere.{agent}") is True
        assert rs.get(session, f"agent_enabled.{agent}", "JAZZCASH") is True
    assert rs.get(session, "idempotency_key_hours") == 24  # T-14
    assert rs.get(session, "break_glass_max_days") == 7  # A-20
    assert rs.get(session, "acceptance_report_working_day") == 3  # A-29
    assert rs.get(session, "self_reflection_prompt_working_day") == 1  # A-49
    assert rs.get(session, "upward_pulse_h1") is None  # A-46: set by the CPO
    assert rs.get(session, "upward_pulse_h2") is None
    # Release 2 (plan R2-1A).
    assert rs.get(session, "checkin_recording_allowed") is True  # D-J: opt-in
    assert rs.get(session, "checkins_min_per_quarter") == 1  # P-03
    assert rs.get(session, "checkin_nudge_quarter_day") == 80  # P-03, A-37
    assert rs.get(session, "summary_confirm_working_days") == 5  # P-04
    assert rs.get(session, "transcript_keep_days") == 30  # P-05
    assert rs.get(session, "summary_keep_years_after_cycle") == 2  # P-06
    assert rs.get(session, "feedback_request_reminder_working_days") == 5  # A-36
    assert rs.get(session, "feedback_request_second_reminder_working_days") == 10


def test_the_screen_lists_every_setting_and_one_agent_row_per_entity(session):
    rows = rs.all_rows(session)
    agent_scopes = [scope for spec, scope, _ in rows if spec.key == "agent_enabled.goal"]
    assert sorted(agent_scopes) == ["JAZZ-MOBILE", "JAZZCASH", "JAZZWORLD"]
    assert {spec.key for spec, _, _ in rows} == set(rs.SPECS)


# ---- changing ----------------------------------------------------------------------


def test_a_change_takes_effect_at_once_and_keeps_the_old_value(session):
    change(session, "kpi_weight_max", "35")
    assert rs.get(session, "kpi_weight_max") == Decimal("0.35")
    assert rs.api_value(session, "kpi_weight_max") == Decimal(35)
    change(session, "kpi_weight_max", "37.5", reason="Second thoughts")
    assert rs.api_value(session, "kpi_weight_max") == Decimal("37.5")
    history = rs.history(session, "kpi_weight_max")
    assert [(h.value["value"], h.reason) for h in history] == [
        ("0.375000", "Second thoughts"),
        ("0.350000", "Agreed with the ELT"),
    ]


def test_a_change_is_audited_with_old_and_new(session):
    change(session, "kpi_nudge_after_working_days", 4, reason="Faster agreement")
    entry = session.scalars(
        select(AuditEntry)
        .where(AuditEntry.subject_type == "setting")
        .order_by(AuditEntry.id.desc())
    ).first()
    assert (entry.action, entry.actor_person_ref, entry.reason) == (
        "change",
        CPO,
        "Faster agreement",
    )
    assert entry.detail == {
        "key": "kpi_nudge_after_working_days",
        "scope_ref": None,
        "old": 5,
        "new": 4,
    }


def test_the_agent_switch_is_per_entity(session):
    change(session, "agent_enabled.goal", False, scope_ref="JAZZCASH")
    assert rs.get(session, "agent_enabled.goal", "JAZZCASH") is False
    assert rs.get(session, "agent_enabled.goal", "JAZZ-MOBILE") is True


def test_window_holidays_and_weekend_are_stored_tidily(session):
    change(session, "goal_setting_window", {"opens": "2026-12-01", "closes": "2027-01-15"})
    window = rs.get(session, "goal_setting_window")
    assert (window.opens, window.closes) == (date(2026, 12, 1), date(2027, 1, 15))
    change(session, "holidays", ["2027-03-23", "2027-02-05", "2027-03-23"])
    assert rs.get(session, "holidays") == [date(2027, 2, 5), date(2027, 3, 23)]
    change(session, "working_week_weekend_days", ["sun", "fri", "sun"])
    assert rs.get(session, "working_week_weekend_days") == ["fri", "sun"]
    change(session, "goal_setting_window", None, reason="Not yet decided")
    assert rs.get(session, "goal_setting_window") is None


@pytest.mark.parametrize(
    ("key", "value", "field", "code"),
    [
        ("kpi_weight_max", "lots", "value", "decimal_parsing"),
        ("kpi_weight_max", "0", "value", "greater_than"),
        ("kpi_weight_max", "101", "value", "less_than_equal"),
        ("kpi_weight_min", "40", "value", "weight_min_not_below_max"),
        ("kpi_weight_max", "5", "value", "weight_max_not_above_min"),
        ("kpi_nudge_after_working_days", 10, "value", "nudge_not_before_escalation"),
        ("kpi_escalate_after_working_days", 5, "value", "escalation_not_after_nudge"),
        (
            "goal_setting_window",
            {"opens": "2027-01-15", "closes": "2026-12-01"},
            "value.closes",
            "window_closes_before_opens",
        ),
        ("goal_setting_window", {"opens": "2027-01-15"}, "value.closes", "missing"),
        ("holidays", ["2027-02-05", "5 Feb"], "value", "date_from_datetime_parsing"),
        (
            "working_week_weekend_days",
            ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
            "value",
            "no_working_days",
        ),
        ("working_week_weekend_days", ["someday"], "value", "literal_error"),
        ("audit_retention_years", 0, "value", "greater_than_equal"),
        ("break_glass_max_days", 91, "value", "less_than_equal"),
        ("acceptance_report_working_day", 0, "value", "greater_than_equal"),
        # P-05: "30 days at most", so never longer.
        ("transcript_keep_days", 31, "value", "less_than_equal"),
        ("checkin_nudge_quarter_day", 93, "value", "less_than_equal"),
        (
            "feedback_request_reminder_working_days",
            10,
            "value",
            "first_reminder_not_before_second",
        ),
        (
            "feedback_request_second_reminder_working_days",
            5,
            "value",
            "second_reminder_not_after_first",
        ),
    ],
)
def test_bad_values_are_refused_beside_their_field(session, key, value, field, code):
    problem = refused(lambda: change(session, key, value))
    assert problem.status == 422
    assert [(e.field, e.code) for e in problem.errors] == [(field, code)]


def test_a_list_error_names_the_line(session):
    problem = refused(lambda: change(session, "holidays", ["2027-02-05", "5 Feb"]))
    assert problem.errors[0].message == "Line 2: Enter a date."


def test_the_cross_check_message_names_the_other_limit(session):
    problem = refused(lambda: change(session, "kpi_weight_min", "45"))
    assert problem.errors[0].message == "Must be below the maximum, 40%."


@pytest.mark.parametrize(
    ("key", "scope_ref", "code"),
    [
        ("agent_enabled.goal", None, "unknown_entity"),
        ("agent_enabled.goal", "NOWHERE", "unknown_entity"),
        ("kpi_weight_max", "JAZZCASH", "not_per_entity"),
    ],
)
def test_scope_must_fit_the_setting(session, key, scope_ref, code):
    value = False if key.startswith("agent") else "30"
    problem = refused(lambda: change(session, key, value, scope_ref=scope_ref))
    assert [(e.field, e.code) for e in problem.errors] == [("scope_ref", code)]


def test_a_stale_etag_is_refused(session):
    assert rs.etag(rs.row_in_force(session, "holidays")) == '"default"'
    first = change(session, "holidays", ["2027-02-05"], if_match='"default"')
    problem = refused(lambda: change(session, "holidays", [], if_match='"default"'))
    assert (problem.status, problem.code) == (412, "stale_version")
    change(session, "holidays", [], if_match=rs.etag(first))


def test_unknown_keys_are_not_found(session):
    assert refused(lambda: change(session, "bell_curve", "on")).status == 404


def test_changes_are_new_rows_never_updates(session):
    change(session, "audit_retention_years", 8)
    change(session, "audit_retention_years", 9)
    rows = session.scalars(select(Setting).where(Setting.key == "audit_retention_years")).all()
    assert sorted(r.value["value"] for r in rows) == [8, 9]
    assert len({r.id for r in rows}) == 2 and all(isinstance(r.id, uuid.UUID) for r in rows)


# ---- the API -----------------------------------------------------------------------


def headers(person: str, **extra: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4()), **extra}


def put(client, key, body, person=CPO, **extra):
    return client.put(f"/api/v1/settings/{key}", json=body, headers=headers(person, **extra))


@pytest.fixture
def api(client, dev_sign_in):
    return client


def test_everyone_signed_in_reads_the_settings(api):
    response = api.get("/api/v1/settings", headers={"X-Dev-Person": EMPLOYEE})
    assert response.status_code == 200
    rows = {(r["key"], r["scope_ref"]): r for r in response.json()}
    weight = rows[("kpi_weight_max", None)]
    assert weight["value"] == "40"
    assert weight["display"] == "40%"
    assert weight["is_default"] is True
    assert weight["basis"].startswith("P-01")
    assert weight["allowed_actions"] == []  # not the CPO
    agent = rows[("agent_enabled.goal", "JAZZ-MOBILE")]
    assert (agent["scope_name"], agent["display"]) == ("Jazz Mobile", "On")
    names = [r["scope_name"] for r in response.json() if r["key"] == "agent_enabled.goal"]
    assert names == ["Jazz Mobile", "JazzCash", "JazzWorld"]


def test_the_agents_switches_are_grouped(api):
    rows = api.get("/api/v1/settings", headers={"X-Dev-Person": EMPLOYEE}).json()
    agents = [r for r in rows if r["group"] == "ai_agents"]
    assert {r["key"] for r in agents} == {
        f"{switch}.{agent}"
        for switch in ("agent_enabled", "agent_enabled_everywhere")
        for agent in (
            "goal",
            "feedback",
            "voice",
            "forecast",
            "calibration",
            "increment",
            "pay_explainer",
        )
    }
    assert all(r["group"] == "general" for r in rows if r not in agents)
    everywhere = next(r for r in agents if r["key"] == "agent_enabled_everywhere.goal")
    assert (everywhere["scope_ref"], everywhere["label"], everywhere["note"]) == (
        None,
        "Goal Agent, every entity",
        None,
    )
    # Every agent is built since plan R2-3C, so none is marked "Not built yet".
    assert {r["note"] for r in agents} == {None}


def test_the_cpo_may_change_them(api):
    rows = api.get("/api/v1/settings", headers={"X-Dev-Person": CPO}).json()
    assert all(r["allowed_actions"] == ["change"] for r in rows)
    response = put(
        api,
        "kpi_weight_max",
        {"value": "35", "reason": "ELT decision"},
        **{"If-Match": '"default"'},
    )
    assert response.status_code == 200, response.json()
    body = response.json()
    assert (body["value"], body["display"], body["is_default"]) == ("35", "35%", False)
    assert body["changed_by"] == {"person_ref": CPO, "display_name": "Bilal Siddiqui"}
    assert response.headers["ETag"] == body["etag"] != '"default"'
    history = api.get(
        "/api/v1/settings/kpi_weight_max/history", headers={"X-Dev-Person": EMPLOYEE}
    ).json()
    assert [(h["display"], h["reason"]) for h in history] == [("35%", "ELT decision")]


@pytest.mark.parametrize("person", [CEO, EMPLOYEE, "P030", "P032"])
def test_nobody_else_may_change_them(api, person):
    # DM-09: not even the Group CEO.
    response = put(
        api, "kpi_weight_max", {"value": "35", "reason": "x"}, person, **{"If-Match": '"default"'}
    )
    assert (response.status_code, response.json()["code"]) == (403, "forbidden")


def test_a_change_needs_a_reason(api):
    response = put(
        api, "kpi_weight_max", {"value": "35", "reason": "  "}, **{"If-Match": '"default"'}
    )
    assert response.status_code == 422
    assert [(e["field"], e["code"]) for e in response.json()["errors"]] == [("reason", "missing")]


def test_a_change_needs_if_match(api):
    response = put(api, "kpi_weight_max", {"value": "35", "reason": "x"})
    assert (response.status_code, response.json()["code"]) == (428, "if_match_required")


def test_a_stale_if_match_gets_412(api):
    ok = put(api, "holidays", {"value": ["2027-02-05"], "reason": "x"}, **{"If-Match": '"default"'})
    assert ok.status_code == 200
    stale = put(api, "holidays", {"value": [], "reason": "y"}, **{"If-Match": '"default"'})
    assert (stale.status_code, stale.json()["code"]) == (412, "stale_version")


def test_a_bad_value_comes_back_as_a_problem_on_its_field(api):
    response = put(
        api,
        "goal_setting_window",
        {"value": {"opens": "2027-01-15", "closes": "2026-12-01"}, "reason": "x"},
        **{"If-Match": '"default"'},
    )
    assert response.status_code == 422
    assert response.json()["errors"] == [
        {
            "field": "value.closes",
            "code": "window_closes_before_opens",
            "message": "Must be after the date it opens.",
        }
    ]


def test_unknown_setting_is_not_found(api):
    response = put(api, "bell_curve", {"value": "on", "reason": "x"}, **{"If-Match": '"default"'})
    assert response.status_code == 404
