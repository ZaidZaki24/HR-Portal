"""Reminders and nudges (plan 3B; Developer BRD 5.1 *, P-02; plain BRD
section 5): the daily job that tells people something is waiting for them.
Delivered through `notifications.notify`, so in the app now and in Teams
once plan 4B registers its channel.

Owner's answers of 9 Oct 2026 (A-15 to A-18 in docs/open_items.md):

- **Nudge and escalation.** Any KPI waiting for the line manager counts: a
  first submission, a KPI given from a team KPI, and a proposed mid-year
  change. The clock starts at the latest submission, so sending it back and
  resubmitting restarts it. One nudge to the line manager after the nudge
  days, one escalation to the manager's own manager after the escalation
  days; nothing further. No skip-level: no escalation.
- **Monthly progress.** From the chosen working day of each month, anyone
  with a KPI in force for the month just ended and no progress row for it
  gets one message, saying how many.
- **Weights.** A chosen number of working days before the goal-setting window
  closes, anyone whose submitted and agreed KPIs for that plan year do not
  total 100% gets one message with their total (DM-07). Nothing is sent
  until the CPO sets the window.
- **When.** Once a day at 08:00 Pakistan time (`app/jobs.py`). On a day that
  is not a working day it sends nothing; the next working day catches up.

Every count of days goes through `working_days` with the weekend and holidays
in force (U-06). Each message is sent once: before sending, the job looks for
the one it would send. So running it twice, or a day late, is safe.
"""

from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.goals import kpis
from app.goals.models import Kpi, KpiProgress
from app.platform import notifications, runtime_settings
from app.platform.models import AccessMapEntry, WorkflowTransition
from app.platform.units import percent_text, person_name
from app.platform.workflow import GOAL_MACHINE
from app.platform.working_days import PAKISTAN, add_working_days, is_working_day

ONE = Decimal(1)
SUBJECT_PROGRESS = "progress_month"
SUBJECT_WEIGHTS = "weights"


@dataclass(frozen=True)
class Sent:
    nudges: int = 0
    escalations: int = 0
    progress_reminders: int = 0
    weight_reminders: int = 0
    acceptance_notices: int = 0  # the monthly AI acceptance report (plan 3C, A-29)
    # Feedback (plan R2-2A, app/checkins/feedback_reminders.py).
    feedback_reminders: int = 0
    self_reflection_prompts: int = 0
    upward_invites: int = 0
    # Check-ins (plan R2-2B, app/checkins/check_in_reminders.py; A-62, A-63).
    summary_reminders: int = 0
    check_in_nudges: int = 0

    @property
    def total(self) -> int:
        return (
            self.nudges
            + self.escalations
            + self.progress_reminders
            + self.weight_reminders
            + self.acceptance_notices
            + self.feedback_reminders
            + self.self_reflection_prompts
            + self.upward_invites
            + self.summary_reminders
            + self.check_in_nudges
        )


@dataclass(frozen=True)
class Calendar:
    weekend: frozenset[str]
    holidays: frozenset[date]

    def working(self, day: date) -> bool:
        return is_working_day(day, self.weekend, self.holidays)

    def after(self, start: datetime, days: int) -> datetime:
        return add_working_days(start, days, self.weekend, self.holidays)

    def nth_working_day(self, year: int, month: int, n: int) -> date | None:
        """The nth working day of a month; None if the month has fewer."""
        day, counted = date(year, month, 1), 0
        while day.month == month:
            if self.working(day):
                counted += 1
                if counted == n:
                    return day
            day += timedelta(days=1)
        return None

    def before(self, day: date, days: int) -> date:
        """The day `days` working days before `day`."""
        counted = 0
        while counted < days:
            day -= timedelta(days=1)
            if self.working(day):
                counted += 1
        return day


def calendar(session: Session) -> Calendar:
    return Calendar(
        weekend=frozenset(runtime_settings.get(session, "working_week_weekend_days")),
        holidays=frozenset(runtime_settings.get(session, "holidays")),
    )


def _day_text(day: date) -> str:
    return f"{day.day} {day:%b %Y}"


def _days_text(days: int) -> str:
    return f"{days} working day{'' if days == 1 else 's'}"


# ---- KPIs waiting for the line manager (P-02) -------------------------------------------


def _manager(session: Session, person_ref: str | None) -> str | None:
    entry = session.get(AccessMapEntry, person_ref) if person_ref else None
    return entry.manager_ref if entry else None


def _submitted_at(session: Session, kpi: Kpi) -> datetime | None:
    """When the KPI last went to its manager: the clock's start."""
    return session.scalar(
        select(func.max(WorkflowTransition.acted_at)).where(
            WorkflowTransition.subject_type == GOAL_MACHINE.subject_type,
            WorkflowTransition.subject_id == kpi.id,
            WorkflowTransition.to_state == "submitted",
        )
    )


def nudge_waiting_kpis(session: Session, now: datetime, cal: Calendar) -> tuple[int, int]:
    """Nudge the line manager, then escalate to the skip-level, once each per
    submission. Returns (nudges, escalations) sent."""
    nudge_days = runtime_settings.get(session, "kpi_nudge_after_working_days")
    escalate_days = runtime_settings.get(session, "kpi_escalate_after_working_days")
    nudges = escalations = 0
    waiting = session.scalars(
        select(Kpi).where(Kpi.status == "submitted").order_by(Kpi.created_at, Kpi.id)
    )
    for kpi in waiting:
        submitted = _submitted_at(session, kpi)
        manager = _manager(session, kpi.owner_person_ref)
        if submitted is None or manager is None:
            continue
        name = kpis.latest(kpi).name
        owner = person_name(kpi.owner_person_ref).display_name
        what = "a change to a KPI" if kpis.in_force(kpi) is not None else "a KPI"
        since = f"{owner} submitted {what} on {_day_text(submitted.astimezone(PAKISTAN).date())}."
        subject = {"subject_type": "kpi", "subject_id": str(kpi.id)}

        if now >= cal.after(submitted, nudge_days) and not notifications.already_sent(
            session, recipient=manager, kind="kpi_nudge", since=submitted, **subject
        ):
            notifications.notify(
                session,
                recipient=manager,
                kind="kpi_nudge",
                title=f"Waiting for you for {_days_text(nudge_days)}: {name}",
                body=f"{since} Agree it, edit it, or ask for a change.",
                link_path=f"/kpis/{kpi.id}",
                **subject,
            )
            nudges += 1

        skip_level = _manager(session, manager)
        if (
            skip_level is not None
            and now >= cal.after(submitted, escalate_days)
            and not notifications.already_sent(
                session, recipient=skip_level, kind="kpi_escalation", since=submitted, **subject
            )
        ):
            manager_name = person_name(manager).display_name
            notifications.notify(
                session,
                recipient=skip_level,
                kind="kpi_escalation",
                title=f"{owner}'s KPI has waited {_days_text(escalate_days)}: {name}",
                body=f"{since} It still needs {manager_name} to agree it or ask for a change.",
                link_path=f"/kpis/{kpi.id}",
                **subject,
            )
            escalations += 1
    return nudges, escalations


# ---- monthly progress (section 5) -------------------------------------------------------


def remind_monthly_progress(session: Session, today: date, cal: Calendar) -> int:
    """One message per person with KPIs in force for the month just ended and
    no progress row for it, from the chosen working day of the month."""
    nth = runtime_settings.get(session, "progress_reminder_working_day")
    due = cal.nth_working_day(today.year, today.month, nth)
    if due is None or today < due:
        return 0
    month_end = today.replace(day=1) - timedelta(days=1)
    period = month_end.replace(day=1)

    recorded = set(session.scalars(select(KpiProgress.kpi_id).where(KpiProgress.period == period)))
    missing: dict[str, int] = defaultdict(int)
    candidates = session.scalars(
        select(Kpi).where(Kpi.plan_year == period.year, Kpi.status.in_(("active", "submitted")))
    )
    for kpi in candidates:
        agreed = [v.agreed_at for v in kpi.versions if v.agreed_at is not None]
        # In force for that month: first agreed before the month was over.
        if not agreed or min(agreed).astimezone(PAKISTAN).date() > month_end:
            continue
        if kpi.id not in recorded:
            missing[kpi.owner_person_ref] += 1

    month = f"{period:%B %Y}"
    sent = 0
    for person_ref, count in sorted(missing.items()):
        subject = {"subject_type": SUBJECT_PROGRESS, "subject_id": period.isoformat()}
        if notifications.already_sent(
            session, recipient=person_ref, kind="progress_reminder", **subject
        ):
            continue
        notifications.notify(
            session,
            recipient=person_ref,
            kind="progress_reminder",
            title=f"Progress for {month} is due",
            body=(
                f"{count} of your KPIs {'has' if count == 1 else 'have'} "
                f"no progress recorded for {month}."
            ),
            link_path=f"/?year={period.year}",
            **subject,
        )
        sent += 1
    return sent


# ---- weights before the goal-setting window closes (DM-07) -------------------------------


def remind_weights(session: Session, today: date, cal: Calendar) -> int:
    """One message to everyone whose submitted and agreed KPIs do not total
    100%, from the chosen number of working days before the window closes
    until it does."""
    window = runtime_settings.get(session, "goal_setting_window")
    if window is None:
        return 0
    days_before = runtime_settings.get(session, "weights_reminder_working_days_before_close")
    if not cal.before(window.closes, days_before) <= today <= window.closes:
        return 0
    plan_year = window.closes.year

    allocated: dict[str, Decimal] = defaultdict(Decimal)
    counted = session.scalars(select(Kpi).where(Kpi.plan_year == plan_year, Kpi.status != "closed"))
    for kpi in counted:
        allocated[kpi.owner_person_ref] += kpis.counted_weight(kpi)

    sent = 0
    subject = {"subject_type": SUBJECT_WEIGHTS, "subject_id": window.closes.isoformat()}
    people = session.scalars(select(AccessMapEntry.person_ref).order_by(AccessMapEntry.person_ref))
    for person_ref in people:
        total = allocated.get(person_ref, Decimal(0))
        if total == ONE or notifications.already_sent(
            session, recipient=person_ref, kind="kpi_nudge", **subject
        ):
            continue
        notifications.notify(
            session,
            recipient=person_ref,
            kind="kpi_nudge",
            title=f"Your KPI weights total {percent_text(total)}, not 100%",
            body=(
                f"The goal-setting window closes on {_day_text(window.closes)}. "
                f"Your submitted and agreed KPIs for {plan_year} must total 100% by then."
            ),
            link_path=f"/?year={plan_year}",
            **subject,
        )
        sent += 1
    return sent


# ---- the daily run ----------------------------------------------------------------------


def run(session: Session, now: datetime | None = None) -> Sent:
    """Send everything due. `now` is for tests; the job uses the clock."""
    now = now or datetime.now(UTC)
    cal = calendar(session)
    today = now.astimezone(PAKISTAN).date()
    if not cal.working(today):
        return Sent()
    from app.agents import acceptance
    from app.checkins import check_in_reminders, feedback_reminders

    nudges, escalations = nudge_waiting_kpis(session, now, cal)
    return Sent(
        nudges=nudges,
        escalations=escalations,
        progress_reminders=remind_monthly_progress(session, today, cal),
        weight_reminders=remind_weights(session, today, cal),
        acceptance_notices=acceptance.notify_report_ready(session, today, cal.nth_working_day),
        feedback_reminders=feedback_reminders.remind_requests(session, now, cal),
        self_reflection_prompts=feedback_reminders.prompt_self_reflection(session, today, cal),
        upward_invites=feedback_reminders.invite_upward(session, today),
        summary_reminders=check_in_reminders.remind_unconfirmed(session, now, cal),
        check_in_nudges=check_in_reminders.nudge_quarter(session, today),
    )
