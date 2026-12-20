"""Working days, for nudges and escalations (P-02 *, plan 3B) and anything
else that counts them.

U-06 (owner, 7 Oct 2026): working days are the days that are not weekend days
and not on the holiday list; both are run-time settings (Monday to Friday and
an empty list to start). Days are counted in Pakistan time, which is a fixed
UTC+05:00 (no daylight saving since 2009), so no time-zone database is needed.

Every count of working days goes through this module, so a change to the
rule changes everything at once.
"""

from collections.abc import Collection
from datetime import date, datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.platform import runtime_settings
from app.platform.runtime_settings import WEEKDAYS

PAKISTAN = timezone(timedelta(hours=5), "PKT")


def is_working_day(day: date, weekend: Collection[str], holidays: Collection[date]) -> bool:
    return WEEKDAYS[day.weekday()] not in weekend and day not in holidays


def add_working_days(
    start: datetime,
    days: int,
    weekend: Collection[str],
    holidays: Collection[date],
) -> datetime:
    """The moment `days` working days after `start`, at the same time of day in
    Pakistan. Submitted on Monday 10:00 with 5 working days: the next Monday
    10:00. Counting starts from the day after `start`, whatever day `start`
    is: with a Saturday and Sunday weekend, 5 working days from a Friday or
    from a Saturday both land on the next Friday."""
    if days < 0:
        raise ValueError("days must not be negative")
    if len(set(weekend)) >= len(WEEKDAYS):
        raise ValueError("at least one day of the week must be a working day")
    local = start.astimezone(PAKISTAN)
    day = local.date()
    counted = 0
    while counted < days:
        day += timedelta(days=1)
        if is_working_day(day, weekend, holidays):
            counted += 1
    return datetime.combine(day, local.timetz()).astimezone(start.tzinfo or PAKISTAN)


def add_working_days_now(session: Session, start: datetime, days: int) -> datetime:
    """add_working_days with the weekend and holidays in force."""
    return add_working_days(
        start,
        days,
        weekend=runtime_settings.get(session, "working_week_weekend_days"),
        holidays=set(runtime_settings.get(session, "holidays")),
    )
