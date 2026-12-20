"""Pay disputes (plan R3-5B, second half; plain BRD section 13; owner's
answers A-282, A-283, A-288 to A-291).

- pay_dispute: one person's dispute of one element of a plan year's pay
  letters, with Rewards' check, the HRBP's decision, the escalation and the
  CPO's final decision. Never deleted except with a test plan year, which
  cascades.
- Five notices: raised, checked, decided, escalated, closed.

Revision ID: 0036
Revises: 0035
Create Date: 2026-11-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0036"
down_revision: str | Sequence[str] | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', "
    "'feedback_received', 'feedback_requested', 'feedback_request_reminder', "
    "'self_reflection_prompt', 'upward_round_open', 'upward_round_ready', "
    "'check_in_booked', 'check_in_moved', 'summary_sent', 'summary_reminder', "
    "'summary_overdue', 'summary_commented', 'summary_confirmed', 'check_in_nudge', "
    "'results_waiting', 'result_rejected', 'scorecard_locked', 'restatement_waiting', "
    "'restatement_rejected', 'scorecard_restated', 'forecast_note_ready', "
    "'forecast_note_sent', 'plan_year_awaiting_approval', 'plan_year_approved', "
    "'plan_year_reopened', 'calculation_replay_differs', 'pay_data_waiting', "
    "'pay_data_rejected', 'pay_hold_raised', 'pay_hold_lifted', 'rating_unit_calibrated', "
    "'ratings_locked', 'rating_released', 'rating_dispute_raised', "
    "'rating_dispute_decided', 'rating_dispute_escalated', 'rating_dispute_closed', "
    "'rating_handover_asked', 'bonus_leaver_waiting', 'salary_review_options_ready', "
    "'salary_review_matrix_approved', 'bonus_awaiting_approval', 'bonus_decided', "
    "'bonus_letter_released', 'fairness_test_failed', 'salary_sheet_waiting', "
    "'salary_sheet_sent_back', 'salary_review_ready', 'salary_review_signed_off', "
    "'salary_letter_released', 'payroll_file_waiting', 'payroll_file_checked', "
    "'plan_year_ready_to_close', 'plan_year_closed', 'dev_sample')"
)
NEW_NOTICES = (
    "pay_dispute_raised",
    "pay_dispute_checked",
    "pay_dispute_decided",
    "pay_dispute_escalated",
    "pay_dispute_closed",
)
NEW_KINDS = OLD_KINDS.replace(
    "'dev_sample')", ", ".join(f"'{k}'" for k in NEW_NOTICES) + ", 'dev_sample')"
)
TABLE = "pay_dispute"


def _filled(column: str) -> str:
    return f"btrim(coalesce({column}, '')) <> ''"


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)
    op.create_table(
        TABLE,
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("person_ref", sa.String(length=64), nullable=False),
        sa.Column("element", sa.String(length=16), nullable=False),
        sa.Column("status", sa.String(length=16), server_default="raised", nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "raised_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("checked_by", sa.String(length=64), nullable=True),
        sa.Column("check_note", sa.Text(), nullable=True),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decided_by", sa.String(length=64), nullable=True),
        sa.Column("outcome", sa.String(length=16), nullable=True),
        sa.Column("decision_reason", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("escalation_reason", sa.Text(), nullable=True),
        sa.Column("escalated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("final_by", sa.String(length=64), nullable=True),
        sa.Column("final_outcome", sa.String(length=16), nullable=True),
        sa.Column("final_reason", sa.Text(), nullable=True),
        sa.Column("final_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "element IN ('bonus', 'merit', 'promotion')", name=op.f("ck_pay_dispute_element")
        ),
        sa.CheckConstraint(
            "status IN ('raised', 'checked', 'decided', 'escalated', 'closed')",
            name=op.f("ck_pay_dispute_status"),
        ),
        sa.CheckConstraint(_filled("reason"), name=op.f("ck_pay_dispute_reason")),
        sa.CheckConstraint(
            "(status <> 'raised') = (checked_by IS NOT NULL AND checked_at IS NOT NULL "
            f"AND {_filled('check_note')})",
            name=op.f("ck_pay_dispute_checked"),
        ),
        sa.CheckConstraint(
            "(status IN ('decided', 'escalated', 'closed')) = (decided_by IS NOT NULL "
            "AND decided_at IS NOT NULL AND outcome IS NOT NULL "
            f"AND {_filled('decision_reason')})",
            name=op.f("ck_pay_dispute_decided"),
        ),
        sa.CheckConstraint(
            "(status IN ('escalated', 'closed')) = (escalated_at IS NOT NULL "
            f"AND {_filled('escalation_reason')})",
            name=op.f("ck_pay_dispute_escalated"),
        ),
        sa.CheckConstraint(
            "(status = 'closed') = (final_by IS NOT NULL AND final_at IS NOT NULL "
            f"AND final_outcome IS NOT NULL AND {_filled('final_reason')})",
            name=op.f("ck_pay_dispute_final"),
        ),
        sa.CheckConstraint(
            "outcome IN ('stands', 'recalculated') OR outcome IS NULL",
            name=op.f("ck_pay_dispute_outcome"),
        ),
        sa.CheckConstraint(
            "final_outcome IN ('stands', 'recalculated') OR final_outcome IS NULL",
            name=op.f("ck_pay_dispute_final_outcome"),
        ),
        sa.ForeignKeyConstraint(
            ["plan_year"],
            ["plan_year.year"],
            name=op.f("fk_pay_dispute_plan_year_plan_year"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_dispute")),
        sa.UniqueConstraint(
            "plan_year",
            "person_ref",
            "element",
            name=op.f("uq_pay_dispute_plan_year_person_ref_element"),
        ),
    )


def downgrade() -> None:
    """Downgrade schema. Fails while a pay dispute notice is kept: notices are
    not deleted here, as migration 0032."""
    op.drop_table(TABLE)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
