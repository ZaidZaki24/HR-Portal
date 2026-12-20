"""Check-ins' part of the daily jobs (plan R2-2B). Each notice is sent once:
before sending, the job looks for the one it would send (as plan 3B).

In the 08:00 reminders job (working days, A-18):
- A summary not answered within `summary_confirm_working_days` (5, P-04):
  the employee is reminded and the manager told, once per summary version. It
  stays open and can still be confirmed (A-62). Nothing while the employee's
  comment is waiting for the manager.
- From calendar day `checkin_nudge_quarter_day` (80, P-03, A-37) of each
  quarter: a manager with direct reports who have fewer than
  `checkins_min_per_quarter` (1) check-ins held in the quarter gets one nudge
  naming them (A-63).

Every day at 04:30 Pakistan time (`expire_transcripts`): a transcript older
than `transcript_keep_days` (30, P-05) is deleted and the deletion logged as
"expired" (A-64). Confirming the summary deletes it sooner.
"""

from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.checkins import check_ins
from app.checkins.models import CheckIn, Transcript
from app.platform import notifications, runtime_settings
from app.platform.models import AccessMapEntry
from app.platform.units import person_name
from app.platform.working_days import PAKISTAN

SUBJECT_SUMMARY = "check_in_summary"  # subject_id: the summary version's id
SUBJECT_QUARTER = "check_in_quarter"  # subject_id: "2026-Q4"


def remind_unconfirmed(session: Session, now: datetime, cal) -> int:
    """A-62: the employee reminded, the manager told, once per summary version."""
    days = runtime_settings.get(session, "summary_confirm_working_days")
    sent = 0
    for check_in in session.scalars(select(CheckIn).where(CheckIn.status == "summarised")):
        summary = check_ins.latest_summary(session, check_in.id)
        if summary is None or now < cal.after(summary.sent_at, days):
            continue
        if any(r.summary_id == summary.id for r in check_ins.responses(session, check_in.id)):
            continue  # the employee commented: it waits for the manager
        key = str(summary.id)
        employee, manager = check_in.employee_person_ref, check_in.manager_person_ref
        link = f"/check-ins/{check_in.id}"
        if not notifications.already_sent(
            session, employee, "summary_reminder", SUBJECT_SUMMARY, key
        ):
            notifications.notify(
                session,
                recipient=employee,
                kind="summary_reminder",
                title="Your check-in summary is waiting for you",
                body=(
                    f"{person_name(manager).display_name} sent it {days} working days ago. "
                    "Confirm it, or add a comment."
                ),
                link_path=link,
                subject_type=SUBJECT_SUMMARY,
                subject_id=key,
            )
            sent += 1
        if not notifications.already_sent(
            session, manager, "summary_overdue", SUBJECT_SUMMARY, key
        ):
            notifications.notify(
                session,
                recipient=manager,
                kind="summary_overdue",
                title=(
                    f"{person_name(employee).display_name} has not answered the check-in summary"
                ),
                body=f"It was sent {days} working days ago. They have been reminded.",
                link_path=link,
                subject_type=SUBJECT_SUMMARY,
                subject_id=key,
            )
            sent += 1
    return sent


def quarter_of(day: date) -> tuple[int, date, date]:
    """The calendar quarter's number, first day and first day of the next."""
    number = (day.month - 1) // 3 + 1
    start = date(day.year, 3 * number - 2, 1)
    end = date(day.year + 1, 1, 1) if number == 4 else date(day.year, 3 * number + 1, 1)
    return number, start, end


def nudge_quarter(session: Session, today: date) -> int:
    """A-63: one nudge per manager per quarter, naming who has had no check-in."""
    number, start, end = quarter_of(today)
    nudge_day = start + timedelta(
        days=runtime_settings.get(session, "checkin_nudge_quarter_day") - 1
    )
    if today < nudge_day or today >= end:
        return 0
    needed = runtime_settings.get(session, "checkins_min_per_quarter")
    since = datetime.combine(start, time(0), tzinfo=PAKISTAN)
    until = datetime.combine(end, time(0), tzinfo=PAKISTAN)
    held: dict[str, int] = defaultdict(int)
    for employee in session.scalars(
        select(CheckIn.employee_person_ref).where(CheckIn.held_at >= since, CheckIn.held_at < until)
    ):
        held[employee] += 1
    missing: dict[str, list[str]] = defaultdict(list)
    for person, manager in session.execute(
        select(AccessMapEntry.person_ref, AccessMapEntry.manager_ref)
        .where(AccessMapEntry.manager_ref.is_not(None))
        .order_by(AccessMapEntry.person_ref)
    ):
        if held[person] < needed:
            missing[manager].append(person)
    key = f"{today.year}-Q{number}"
    last = end - timedelta(days=1)
    sent = 0
    for manager, people in sorted(missing.items()):
        if notifications.already_sent(session, manager, "check_in_nudge", SUBJECT_QUARTER, key):
            continue
        names = ", ".join(person_name(p).display_name for p in people)
        notifications.notify(
            session,
            recipient=manager,
            kind="check_in_nudge",
            title="Check-ins still to hold this quarter",
            body=(
                f"No check-in held yet this quarter with: {names}. "
                f"The quarter ends on {last.day} {last:%b %Y}."
            ),
            link_path="/team",
            subject_type=SUBJECT_QUARTER,
            subject_id=key,
        )
        sent += 1
    return sent


def expire_transcripts(session: Session, now: datetime | None = None) -> int:
    """A-64: delete transcripts kept longer than the setting allows."""
    now = now or datetime.now(UTC)
    limit = now - timedelta(days=runtime_settings.get(session, "transcript_keep_days"))
    deleted = 0
    for check_in in session.scalars(
        select(CheckIn)
        .join(Transcript, Transcript.check_in_id == CheckIn.id)
        .where(Transcript.received_at <= limit)
    ):
        if check_ins.drop_transcript(session, check_in, "expired"):
            deleted += 1
    return deleted
