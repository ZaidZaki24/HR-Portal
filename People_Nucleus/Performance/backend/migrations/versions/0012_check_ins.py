"""Plan R2-2B: check-ins (docs/domain_model.md, "Check-ins").

- check_in: the Teams join link and whether recording is on now (R2-1C
  expected the record to keep both).
- notification.kind gains the check-in notices: booked and moved, the
  summary sent, its 5-day reminder and overdue notice (A-62), a comment, a
  confirmation, and the day-80 nudge (A-63).

Revision ID: 0012
Revises: 0011
Create Date: 2026-10-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0012"
down_revision: str | Sequence[str] | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', "
    "'feedback_received', 'feedback_requested', 'feedback_request_reminder', "
    "'self_reflection_prompt', 'upward_round_open', 'upward_round_ready', 'dev_sample')"
)
NEW_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', "
    "'feedback_received', 'feedback_requested', 'feedback_request_reminder', "
    "'self_reflection_prompt', 'upward_round_open', 'upward_round_ready', "
    "'check_in_booked', 'check_in_moved', 'summary_sent', 'summary_reminder', "
    "'summary_overdue', 'summary_commented', 'summary_confirmed', 'check_in_nudge', "
    "'dev_sample')"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("check_in", sa.Column("join_url", sa.Text(), nullable=True))
    op.add_column(
        "check_in",
        sa.Column("recording_on", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    op.drop_column("check_in", "recording_on")
    op.drop_column("check_in", "join_url")
