"""Reminders and nudges (plan 3B; P-02; A-15 to A-18): the line manager is
nudged and the skip-level told, once each per submission; monthly progress and
weights reminders go once per person; nothing goes on a day that is not a
working day.

People from the made-up organisation. JazzCash: P004 (CXO, reports to the
Group CEO P001), over P010, over P011 (line manager of P012 Ali and P013
Zainab). The job's clock is passed in, so a test can stand on any day."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select, update

from app import jobs
from app.goals import reminders
from app.goals.reminders import Calendar
from app.platform.models import AccessMapEntry, Notification
from app.platform.working_days import add_working_days

CEO, CPO, JC_CXO, JC_HEAD, MANAGER, ALI, ZAINAB = (
    "P001",
    "P002",
    "P004",
    "P010",
    "P011",
    "P012",
    "P013",
)
API = "/api/v1"
WEEKEND = frozenset({"sat", "sun"})


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def line_for(api, year: int) -> str:
    """A published JazzWorld scorecard line for the year: everyone may link to it."""
    card = api.post(
        f"{API}/scorecards",
        json={"plan_year": year, "type": "JW", "name": f"JazzWorld {year}"},
        headers=as_(CEO),
    ).json()
    api.post(
        f"{API}/scorecards/{card['id']}/lines",
        json={"kpi_name": "Service revenue", "weight_percent": "100"},
        headers=as_(CEO),
    )
    published = api.post(f"{API}/scorecards/{card['id']}/publish", headers=as_(CEO)).json()
    return published["lines"][0]["id"]


def content(line: str, name: str, weight: str = "20", **changes) -> dict:
    return {
        "kpi_type": "quant_up",
        "name": name,
        "target": "400",
        "weight_percent": weight,
        "parent": {"type": "scorecard_line", "id": line},
        **changes,
    }


def submit(api, person, line, name="Sign up merchants", year=2027, weight="20") -> str:
    response = api.post(
        f"{API}/perf/kpis",
        json={"plan_year": year, "submit": True, "content": content(line, name, weight)},
        headers=as_(person),
    )
    assert response.status_code == 201, response.json()
    return response.json()["id"]


def act(api, person, kpi_id, action, body=None):
    response = api.post(f"{API}/perf/kpis/{kpi_id}/{action}", json=body, headers=as_(person))
    assert response.status_code == 200, response.json()
    return response.json()


def nudged(sent: reminders.Sent) -> int:
    """KPI nudges and escalations only: the same run also sends feedback's
    monthly self-reflection prompt (plan R2-2A), which these tests ignore."""
    return sent.nudges + sent.escalations


def working_days_from_now(days: int) -> datetime:
    """A moment `days` working days from now, plus an hour, as the job's clock."""
    return add_working_days(datetime.now(UTC), days, WEEKEND, set()) + timedelta(hours=1)


def at(day: date) -> datetime:
    """08:00 Pakistan time on a day: when the job runs."""
    return datetime(day.year, day.month, day.day, 3, 0, tzinfo=UTC)


def told(session, person, kind=None) -> list[tuple[str, str]]:
    stmt = select(Notification).where(Notification.recipient_person_ref == person)
    if kind:
        stmt = stmt.where(Notification.kind == kind)
    rows = session.scalars(stmt.order_by(Notification.created_at)).all()
    return [(n.kind, n.title) for n in rows]


# ---- the calendar (U-06) ----------------------------------------------------------------


def test_the_calendar_counts_working_days():
    cal = Calendar(WEEKEND, frozenset({date(2026, 11, 3)}))
    # November 2026 starts on a Sunday; the 3rd is a holiday.
    assert cal.nth_working_day(2026, 11, 1) == date(2026, 11, 2)
    assert cal.nth_working_day(2026, 11, 2) == date(2026, 11, 4)
    assert cal.nth_working_day(2026, 11, 3) == date(2026, 11, 5)
    assert cal.nth_working_day(2026, 11, 40) is None
    # Five working days before Friday 15 January 2027 is Friday the 8th.
    assert Calendar(WEEKEND, frozenset()).before(date(2027, 1, 15), 5) == date(2027, 1, 8)
    assert not cal.working(date(2026, 11, 3)) and not cal.working(date(2026, 11, 7))


# ---- nudge and escalation (P-02, A-15) --------------------------------------------------


def test_the_manager_is_nudged_once_then_the_skip_level_once(api, session):
    line = line_for(api, 2027)
    kpi_id = submit(api, ALI, line)

    assert nudged(reminders.run(session, working_days_from_now(4))) == 0
    first = reminders.run(session, working_days_from_now(5))
    assert (first.nudges, first.escalations) == (1, 0)
    assert told(session, MANAGER, "kpi_nudge") == [
        ("kpi_nudge", "Waiting for you for 5 working days: Sign up merchants")
    ]
    nudge = session.scalars(select(Notification).where(Notification.kind == "kpi_nudge")).one()
    assert nudge.link_path == f"/kpis/{kpi_id}"
    assert nudge.body.startswith("Ali Raza submitted a KPI on ")
    assert nudge.body.endswith("Agree it, edit it, or ask for a change.")
    # The same day again, and the days after: nothing more to the manager.
    assert nudged(reminders.run(session, working_days_from_now(5))) == 0
    assert nudged(reminders.run(session, working_days_from_now(9))) == 0

    later = reminders.run(session, working_days_from_now(10))
    assert (later.nudges, later.escalations) == (0, 1)
    assert told(session, JC_HEAD, "kpi_escalation") == [
        ("kpi_escalation", "Ali Raza's KPI has waited 10 working days: Sign up merchants")
    ]
    escalation = session.scalars(
        select(Notification).where(Notification.kind == "kpi_escalation")
    ).one()
    assert "It still needs Fatima Zaidi to agree it" in escalation.body
    assert nudged(reminders.run(session, working_days_from_now(30))) == 0


def test_a_late_run_sends_both_at_once(api, session):
    line = line_for(api, 2027)
    submit(api, ALI, line)
    late = reminders.run(session, working_days_from_now(12))
    assert (late.nudges, late.escalations) == (1, 1)


def test_an_answered_kpi_is_not_nudged(api, session):
    line = line_for(api, 2027)
    act(api, MANAGER, submit(api, ALI, line, "Agreed"), "agree", {})
    act(api, MANAGER, submit(api, ALI, line, "Sent back"), "request-change", {"reason": "More"})
    assert nudged(reminders.run(session, working_days_from_now(12))) == 0


def test_resubmitting_restarts_the_clock(api, session):
    line = line_for(api, 2027)
    kpi_id = submit(api, ALI, line)
    assert reminders.run(session, working_days_from_now(5)).nudges == 1
    # A test runs in one transaction, so both submissions carry the same time.
    # Put the first nudge before the second submission, as it is in real use.
    session.execute(update(Notification).values(created_at=func.now() - timedelta(days=1)))
    act(api, MANAGER, kpi_id, "request-change", {"reason": "Say which segment."})
    act(api, ALI, kpi_id, "submit")
    # The earlier nudge was for the earlier submission; this one gets its own.
    again = reminders.run(session, working_days_from_now(5))
    assert (again.nudges, again.escalations) == (1, 0)
    assert len(told(session, MANAGER, "kpi_nudge")) == 2


def test_a_proposed_mid_year_change_is_nudged_too(api, session):
    line = line_for(api, 2027)
    kpi_id = submit(api, ALI, line)
    act(api, MANAGER, kpi_id, "agree", {})
    act(
        api,
        ALI,
        kpi_id,
        "changes",
        {"content": content(line, "Sign up merchants", target="300"), "reason": "Fewer areas"},
    )
    assert reminders.run(session, working_days_from_now(5)).nudges == 1
    nudge = session.scalars(select(Notification).where(Notification.kind == "kpi_nudge")).one()
    assert nudge.body.startswith("Ali Raza submitted a change to a KPI on ")


def test_no_skip_level_means_no_escalation(api, session):
    # The JazzCash CXO reports to the Group CEO, who reports to nobody.
    line = line_for(api, 2027)
    submit(api, JC_CXO, line)
    sent = reminders.run(session, working_days_from_now(12))
    assert (sent.nudges, sent.escalations) == (1, 0)
    assert len(told(session, CEO, "kpi_nudge")) == 1


def test_nothing_is_sent_on_a_day_that_is_not_a_working_day(api, session):
    line = line_for(api, 2027)
    submit(api, ALI, line)
    saturday = at(date(2027, 3, 6))
    assert reminders.run(session, saturday) == reminders.Sent()
    assert reminders.run(session, at(date(2027, 3, 8))).nudges == 1  # Monday catches up


# ---- monthly progress (A-16) ------------------------------------------------------------


def test_progress_not_recorded_is_reminded_once_per_person(api, session):
    # KPIs agreed now are in force for this month of this year.
    today = datetime.now(UTC).date()
    year = today.year
    line = line_for(api, year)
    first = submit(api, ALI, line, "One", year)
    second = submit(api, ALI, line, "Two", year)
    for kpi_id in (first, second):
        act(api, MANAGER, kpi_id, "agree", {})
    recorded = api.put(
        f"{API}/perf/kpis/{first}/progress/{today.replace(day=1).isoformat()}",
        json={"confidence": "on_track", "actual": "10"},
        headers=as_(ALI),
    )
    assert recorded.status_code == 200, recorded.json()
    submit(api, ZAINAB, line, "Not agreed yet", year)  # nothing in force: no reminder

    next_month = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    cal = Calendar(WEEKEND, frozenset())
    third = cal.nth_working_day(next_month.year, next_month.month, 3)
    second_day = cal.nth_working_day(next_month.year, next_month.month, 2)
    month = f"{today:%B %Y}"

    assert reminders.remind_monthly_progress(session, second_day, cal) == 0
    assert reminders.remind_monthly_progress(session, third, cal) == 1
    reminder = session.scalars(
        select(Notification).where(Notification.kind == "progress_reminder")
    ).one()
    assert (reminder.recipient_person_ref, reminder.title) == (ALI, f"Progress for {month} is due")
    assert reminder.body == f"1 of your KPIs has no progress recorded for {month}."
    assert reminder.link_path == f"/?year={year}"
    # Again that day, or later that month: not twice.
    assert reminders.remind_monthly_progress(session, third, cal) == 0
    assert reminders.remind_monthly_progress(session, third + timedelta(days=7), cal) == 0


def test_a_late_progress_run_still_reminds(api, session):
    today = datetime.now(UTC).date()
    line = line_for(api, today.year)
    for name in ("One", "Two"):
        act(api, MANAGER, submit(api, ALI, line, name, today.year), "agree", {})
    next_month = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    cal = Calendar(WEEKEND, frozenset())
    late = cal.nth_working_day(next_month.year, next_month.month, 9)
    assert reminders.remind_monthly_progress(session, late, cal) == 1
    reminder = session.scalars(
        select(Notification).where(Notification.kind == "progress_reminder")
    ).one()
    assert reminder.body.startswith("2 of your KPIs have no progress recorded for ")


def test_a_kpi_of_another_plan_year_is_not_reminded(api, session):
    today = datetime.now(UTC).date()
    line = line_for(api, today.year + 1)
    act(api, MANAGER, submit(api, ALI, line, "Next year", today.year + 1), "agree", {})
    next_month = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    cal = Calendar(WEEKEND, frozenset())
    if next_month.year != today.year:
        pytest.skip("December: next month's reminder is about this year's last month")
    due = cal.nth_working_day(next_month.year, next_month.month, 3)
    assert reminders.remind_monthly_progress(session, due, cal) == 0


# ---- weights before the window closes (A-17, DM-07) -------------------------------------


def set_window(api, opens: str, closes: str):
    row = next(
        r
        for r in api.get(f"{API}/settings", headers=as_(CPO)).json()
        if r["key"] == "goal_setting_window"
    )
    changed = api.put(
        f"{API}/settings/goal_setting_window",
        json={"value": {"opens": opens, "closes": closes}, "reason": "Set for the test"},
        headers={**as_(CPO), "If-Match": row["etag"]},
    )
    assert changed.status_code == 200, changed.json()


def test_weights_short_of_100_are_reminded_before_the_window_closes(api, session):
    line = line_for(api, 2027)
    submit(api, ALI, line, "Only one", weight="20")
    for name, weight in (("One", "40"), ("Two", "40"), ("Three", "20")):
        submit(api, ZAINAB, line, name, weight=weight)  # submitted counts: 100%
    cal = Calendar(WEEKEND, frozenset())

    # No window set: nothing to remind about.
    assert reminders.remind_weights(session, date(2027, 1, 8), cal) == 0
    set_window(api, "2026-12-01", "2027-01-15")

    assert reminders.remind_weights(session, date(2027, 1, 7), cal) == 0  # six days before
    people = len(session.scalars(select(AccessMapEntry.person_ref)).all())
    assert reminders.remind_weights(session, date(2027, 1, 8), cal) == people - 1
    assert told(session, ZAINAB, "kpi_nudge") == []
    mine = session.scalars(
        select(Notification).where(
            Notification.recipient_person_ref == ALI, Notification.subject_type == "weights"
        )
    ).one()
    assert mine.title == "Your KPI weights total 20%, not 100%"
    assert mine.body == (
        "The goal-setting window closes on 15 Jan 2027. "
        "Your submitted and agreed KPIs for 2027 must total 100% by then."
    )
    assert mine.link_path == "/?year=2027"
    # Someone with no KPIs at all is told too.
    assert told(session, JC_HEAD, "kpi_nudge") == [
        ("kpi_nudge", "Your KPI weights total 0%, not 100%")
    ]
    # Once per person, and not after the window has closed.
    assert reminders.remind_weights(session, date(2027, 1, 11), cal) == 0
    assert reminders.remind_weights(session, date(2027, 1, 18), cal) == 0


def test_the_weights_reminder_is_not_sent_after_the_close(api, session):
    line_for(api, 2027)
    set_window(api, "2026-12-01", "2027-01-15")
    cal = Calendar(WEEKEND, frozenset())
    assert reminders.remind_weights(session, date(2027, 1, 18), cal) == 0


# ---- the daily job (A-18) ---------------------------------------------------------------


def test_the_worker_runs_reminders_daily_at_eight_in_pakistan():
    assert "send_reminders" in jobs.app.tasks
    periodic = {p.periodic_id: p.cron for p in jobs.app.periodic_registry.periodic_tasks.values()}
    assert periodic["reminders"] == "0 3 * * *"  # 03:00 UTC is 08:00 Pakistan time
