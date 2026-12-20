"""Feedback's part of the daily reminders job (plan R2-2A; `goals/reminders.py`
runs it at 08:00 Pakistan time on working days, A-18). Each message is sent
once: before sending, it looks for the one it would send, so a late or
repeated run is safe (as plan 3B).

- Asked for feedback and not answered: reminded after
  `feedback_request_reminder_working_days` and again after
  `feedback_request_second_reminder_working_days` (5 and 10, A-36), counted
  from the request. If both are due (a missed run), only the second is sent.
- Self-reflection (A-49): from working day `self_reflection_prompt_working_day`
  of each month, everyone in the organisation who has not written one that
  month is prompted once.
- Upward (A-46): while a round is open, each direct report is invited once to
  answer about their manager, unless they already have.
"""

from datetime import date, datetime, time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.checkins import feedback
from app.checkins.models import FeedbackItem, FeedbackRequest, FeedbackRequestRecipient
from app.goals.models import Kpi
from app.platform import notifications, runtime_settings
from app.platform.models import AccessMapEntry, Notification
from app.platform.units import person_name
from app.platform.working_days import PAKISTAN

SUBJECT_ASK = "feedback_ask"  # subject_id: "<recipient id>:<1 or 2>"
SUBJECT_SELF_MONTH = "self_reflection_month"  # subject_id: "YYYY-MM"
SUBJECT_ROUND = "upward_round"  # subject_id: the round, e.g. "2027-H1"


def remind_requests(session: Session, now: datetime, cal) -> int:
    first = runtime_settings.get(session, "feedback_request_reminder_working_days")
    second = runtime_settings.get(session, "feedback_request_second_reminder_working_days")
    waiting = session.execute(
        select(FeedbackRequest, FeedbackRequestRecipient)
        .join(FeedbackRequestRecipient, FeedbackRequestRecipient.request_id == FeedbackRequest.id)
        .where(FeedbackRequestRecipient.answered_item_id.is_(None))
    )
    sent = 0
    for request, recipient in waiting:
        if now >= cal.after(request.created_at, second):
            stage = 2
        elif now >= cal.after(request.created_at, first):
            stage = 1
        else:
            continue
        key = f"{recipient.id}:{stage}"
        if notifications.already_sent(
            session, recipient.person_ref, "feedback_request_reminder", SUBJECT_ASK, key
        ):
            continue
        kpi = session.get(Kpi, request.kpi_id)
        notifications.notify(
            session,
            recipient=recipient.person_ref,
            kind="feedback_request_reminder",
            title=(
                f"{person_name(request.requester_person_ref).display_name} "
                "is still waiting for your feedback"
            ),
            body=(
                f"On {person_name(request.subject_person_ref).display_name}'s KPI "
                f"“{feedback.kpi_name(kpi) if kpi else ''}”."
            ),
            link_path=f"/feedback/new?about={request.subject_person_ref}&request={request.id}",
            subject_type=SUBJECT_ASK,
            subject_id=key,
        )
        sent += 1
    return sent


def prompt_self_reflection(session: Session, today: date, cal) -> int:
    n = runtime_settings.get(session, "self_reflection_prompt_working_day")
    day = cal.nth_working_day(today.year, today.month, n)
    if day is None or today < day:
        return 0
    month = today.replace(day=1)
    since = datetime.combine(month, time(0), tzinfo=PAKISTAN)
    key = f"{month:%Y-%m}"
    wrote = set(
        session.scalars(
            select(FeedbackItem.giver_person_ref).where(
                FeedbackItem.kind == "self_reflection", FeedbackItem.created_at >= since
            )
        )
    )
    told = set(
        session.scalars(
            select(Notification.recipient_person_ref).where(
                Notification.kind == "self_reflection_prompt",
                Notification.subject_type == SUBJECT_SELF_MONTH,
                Notification.subject_id == key,
            )
        )
    )
    sent = 0
    for person in session.scalars(
        select(AccessMapEntry.person_ref).order_by(AccessMapEntry.person_ref)
    ):
        if person in wrote or person in told:
            continue
        notifications.notify(
            session,
            recipient=person,
            kind="self_reflection_prompt",
            title=f"Your self-reflection for {month:%B %Y}",
            body="A few lines on how the month went. Your manager sees it too.",
            link_path=f"/feedback/new?about={person}&kind=self_reflection",
            subject_type=SUBJECT_SELF_MONTH,
            subject_id=key,
        )
        sent += 1
    return sent


def invite_upward(session: Session, today: date) -> int:
    current = feedback.open_round(session, today)
    if current is None:
        return 0
    sent = 0
    reports = session.execute(
        select(AccessMapEntry.person_ref, AccessMapEntry.manager_ref)
        .where(AccessMapEntry.manager_ref.is_not(None))
        .order_by(AccessMapEntry.person_ref)
    )
    for person, manager in reports:
        if notifications.already_sent(
            session, person, "upward_round_open", SUBJECT_ROUND, current.id
        ):
            continue
        if feedback.answered_upward(session, person, manager, current.id):
            continue
        notifications.notify(
            session,
            recipient=person,
            kind="upward_round_open",
            title="Upward feedback is open",
            body=(
                f"Tell {person_name(manager).display_name} how they are doing as your manager, "
                f"by {current.closes.day} {current.closes:%b %Y}. They see answers only together, "
                f"without names, once {feedback.UPWARD_MIN_ANSWERS} or more people have answered."
            ),
            link_path="/feedback?tab=upward",
            subject_type=SUBJECT_ROUND,
            subject_id=current.id,
        )
        sent += 1
    return sent
