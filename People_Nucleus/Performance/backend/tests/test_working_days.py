"""Working days (U-06): weekend days and holidays from run-time settings,
counted in Pakistan time (UTC+05:00)."""

from datetime import UTC, date, datetime

import pytest

from app.platform import runtime_settings
from app.platform.working_days import (
    PAKISTAN,
    add_working_days,
    add_working_days_now,
    is_working_day,
)

WEEKEND = ("sat", "sun")
NONE: frozenset[date] = frozenset()


def pk(y, m, d, h=10, mi=0) -> datetime:
    return datetime(y, m, d, h, mi, tzinfo=PAKISTAN)


def test_monday_plus_five_is_the_next_monday():
    # 5 Oct 2026 is a Monday.
    assert add_working_days(pk(2026, 10, 5), 5, WEEKEND, NONE) == pk(2026, 10, 12)


def test_friday_plus_one_is_monday():
    assert add_working_days(pk(2026, 10, 9), 1, WEEKEND, NONE) == pk(2026, 10, 12)


@pytest.mark.parametrize("start_day", [9, 10, 11])  # Friday, Saturday, Sunday
def test_friday_and_the_weekend_all_land_on_the_next_friday(start_day):
    assert add_working_days(pk(2026, 10, start_day), 5, WEEKEND, NONE).date() == date(2026, 10, 16)


def test_holidays_are_skipped():
    # A three-day run of holidays mid-week (as for Eid).
    eid = frozenset({date(2027, 3, 9), date(2027, 3, 10), date(2027, 3, 11)})
    # Monday 8 March 2027 + 5 working days: 12, 15, 16, 17, 18 -> Thursday 18th.
    assert add_working_days(pk(2027, 3, 8), 5, WEEKEND, eid) == pk(2027, 3, 18)
    # And 10 (the escalation): 12, 15-19, 22-25 -> Thursday 25th.
    assert add_working_days(pk(2027, 3, 8), 10, WEEKEND, eid) == pk(2027, 3, 25)


def test_another_weekend_can_be_set():
    # Friday and Saturday off: Thursday + 1 is Sunday.
    assert add_working_days(pk(2026, 10, 8), 1, ("fri", "sat"), NONE) == pk(2026, 10, 11)


def test_days_are_pakistan_days_not_utc_days():
    # 20:00 UTC Friday is 01:00 Saturday in Pakistan: counted from Saturday.
    start = datetime(2026, 10, 9, 20, 0, tzinfo=UTC)
    due = add_working_days(start, 1, WEEKEND, NONE)
    assert due.tzinfo == UTC  # answered in the caller's zone
    assert due.astimezone(PAKISTAN) == pk(2026, 10, 12, 1, 0)


def test_zero_days_is_now_and_bad_input_is_refused():
    assert add_working_days(pk(2026, 10, 5), 0, WEEKEND, NONE) == pk(2026, 10, 5)
    with pytest.raises(ValueError):
        add_working_days(pk(2026, 10, 5), -1, WEEKEND, NONE)
    with pytest.raises(ValueError):
        add_working_days(
            pk(2026, 10, 5), 1, ("mon", "tue", "wed", "thu", "fri", "sat", "sun"), NONE
        )


def test_is_working_day():
    assert is_working_day(date(2026, 10, 5), WEEKEND, NONE)
    assert not is_working_day(date(2026, 10, 10), WEEKEND, NONE)
    assert not is_working_day(date(2026, 10, 5), WEEKEND, {date(2026, 10, 5)})


def test_the_settings_in_force_are_used(session):
    start = pk(2026, 10, 5)
    assert add_working_days_now(session, start, 5) == pk(2026, 10, 12)
    runtime_settings.change(
        session,
        key="holidays",
        value=["2026-10-07"],
        scope_ref=None,
        reason="Public holiday",
        changed_by="P002",
    )
    assert add_working_days_now(session, start, 5) == pk(2026, 10, 13)
