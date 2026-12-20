"""Notifications: telling a person something needs them (plan 3B's nudges and
reminders are the first senders).

`notify` delivers through every registered channel in the caller's
transaction. Release 1 has the in-app channel only; the Teams channel (plan
4B, T-09) registers itself here and nothing that calls `notify` changes.
"""

import uuid
from datetime import UTC, datetime
from typing import Literal, Protocol

from sqlalchemy import func, select, tuple_, update
from sqlalchemy.orm import Session

from app.platform.models import Notification

NotificationKind = Literal[
    "kpi_nudge",
    "kpi_escalation",
    "progress_reminder",
    "kpi_given",
    "kpi_submitted",
    "kpi_agreed",
    "kpi_sent_back",
    "break_glass_requested",
    "break_glass_decided",
    "acceptance_report_ready",
    "audit_chain_broken",
    "feedback_received",
    "feedback_requested",
    "feedback_request_reminder",
    "self_reflection_prompt",
    "upward_round_open",
    "upward_round_ready",
    "check_in_booked",
    "check_in_moved",
    "summary_sent",
    "summary_reminder",
    "summary_overdue",
    "summary_commented",
    "summary_confirmed",
    "check_in_nudge",
    "results_waiting",
    "result_rejected",
    "scorecard_locked",
    "restatement_waiting",
    "restatement_rejected",
    "scorecard_restated",
    "forecast_note_ready",
    "forecast_note_sent",
    "plan_year_awaiting_approval",
    "plan_year_approved",
    "plan_year_reopened",
    "calculation_replay_differs",
    "pay_data_waiting",
    "pay_data_rejected",
    "pay_hold_raised",
    "pay_hold_lifted",
    "rating_unit_calibrated",
    "ratings_locked",
    "rating_released",
    "rating_dispute_raised",
    "rating_dispute_decided",
    "rating_dispute_escalated",
    "rating_dispute_closed",
    "rating_handover_asked",
    "bonus_leaver_waiting",
    "salary_review_options_ready",
    "salary_review_matrix_approved",
    "bonus_awaiting_approval",
    "bonus_decided",
    "bonus_letter_released",
    "fairness_test_failed",
    "salary_sheet_waiting",
    "salary_sheet_sent_back",
    "salary_review_ready",
    "salary_review_signed_off",
    "salary_letter_released",
    "payroll_file_waiting",
    "payroll_file_checked",
    "plan_year_ready_to_close",
    "plan_year_closed",
    "pay_dispute_raised",
    "pay_dispute_checked",
    "pay_dispute_decided",
    "pay_dispute_escalated",
    "pay_dispute_closed",
    "pay_correction_waiting",
    "pay_correction_decided",
    "committee_pack_made",
    "rating_department_calibrated",
    "rating_consultation",
    "rating_consultation_answered",
    "rating_sent_back",
    "rating_adjustment_proposed",
    "rating_adjustment_referred",
    "rating_adjustment_decided",
    "ratings_signed_off",
    "rating_scrutiny",
    "rating_concern",
    "rating_dispute_panel",
    "rating_dispute_statement",
    "rating_stage_overdue",
    "rating_stage_escalated",
    "dev_sample",
]


class Channel(Protocol):
    name: str

    def deliver(self, session: Session, notification: Notification) -> None: ...


class InAppChannel:
    """The notification row is the in-app message: nothing more to send."""

    name = "in_app"

    def deliver(self, session: Session, notification: Notification) -> None:
        return None


# Plan 4B appends the Teams channel.
CHANNELS: list[Channel] = [InAppChannel()]


def notify(
    session: Session,
    *,
    recipient: str,
    kind: NotificationKind,
    title: str,
    body: str,
    link_path: str | None = None,
    subject_type: str | None = None,
    subject_id: str | None = None,
) -> Notification:
    notification = Notification(
        recipient_person_ref=recipient,
        kind=kind,
        title=title,
        body=body,
        link_path=link_path,
        subject_type=subject_type,
        subject_id=subject_id,
        # The moment of this insert, not the transaction's start, so several
        # sent in one transaction keep their order.
        created_at=func.clock_timestamp(),
    )
    session.add(notification)
    session.flush()
    for channel in CHANNELS:
        channel.deliver(session, notification)
    return notification


def already_sent(
    session: Session,
    recipient: str,
    kind: str,
    subject_type: str,
    subject_id: str,
    *,
    since: datetime | None = None,
) -> bool:
    """Whether this notice about this subject has reached this person (since a
    moment, if given): reminders and nudges are sent once."""
    stmt = select(func.count()).where(
        Notification.recipient_person_ref == recipient,
        Notification.kind == kind,
        Notification.subject_type == subject_type,
        Notification.subject_id == subject_id,
    )
    if since is not None:
        stmt = stmt.where(Notification.created_at >= since)
    return bool(session.scalar(stmt))


def list_for(
    session: Session,
    person_ref: str,
    *,
    unread_only: bool = False,
    limit: int = 50,
    after: tuple[datetime, uuid.UUID] | None = None,
) -> list[Notification]:
    """Newest first. `after` is the last row of the previous page, as
    (created_at, id), so rows created at the same moment are never skipped."""
    stmt = select(Notification).where(Notification.recipient_person_ref == person_ref)
    if unread_only:
        stmt = stmt.where(Notification.read_at.is_(None))
    if after is not None:
        stmt = stmt.where(tuple_(Notification.created_at, Notification.id) < after)
    stmt = stmt.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(limit)
    return list(session.scalars(stmt))


def unread_count(session: Session, person_ref: str) -> int:
    return (
        session.scalar(
            select(func.count())
            .select_from(Notification)
            .where(Notification.recipient_person_ref == person_ref, Notification.read_at.is_(None))
        )
        or 0
    )


def mark_read(session: Session, notification: Notification) -> Notification:
    """Marks it read once; marking it again keeps the first time."""
    if notification.read_at is None:
        session.execute(
            update(Notification)
            .where(Notification.id == notification.id, Notification.read_at.is_(None))
            .values(read_at=datetime.now(UTC))
        )
        session.refresh(notification)
    return notification
