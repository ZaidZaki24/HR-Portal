"""Plan R2-2A: feedback (docs/domain_model.md, "Feedback").

- notification.kind gains the feedback notices: feedback_received (A-50),
  feedback_requested and feedback_request_reminder (A-36, A-50),
  self_reflection_prompt (A-49), upward_round_open and upward_round_ready
  (A-46, A-50).
- feedback_item: one upward answer per giver, per manager, per round.

Revision ID: 0011
Revises: 0010
Create Date: 2026-10-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0011"
down_revision: str | Sequence[str] | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', 'dev_sample')"
)
NEW_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', "
    "'feedback_received', 'feedback_requested', 'feedback_request_reminder', "
    "'self_reflection_prompt', 'upward_round_open', 'upward_round_ready', 'dev_sample')"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)
    op.create_index(
        "uq_feedback_item_upward_once",
        "feedback_item",
        ["giver_person_ref", "receiver_person_ref", "upward_round"],
        unique=True,
        postgresql_where=sa.text("kind = 'upward'"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("uq_feedback_item_upward_once", table_name="feedback_item")
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
