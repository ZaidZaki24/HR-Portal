"""Committee packs (plan R3-5C; plain BRD section 14, item 18; Developer BRD
UX-08 and ASR-11 *; owner's answers A-298 to A-306 of 11 Nov 2026).

- committee_pack: a pack made for the Board, the People Committee or VEON
  RemCo for a plan year, with what it is for, its figures as they stood, the
  records they came from and their SHA-256 (A-299, A-301, A-306). Refuses
  UPDATE and TRUNCATE; DELETE stays for removing a test plan year, which
  cascades.
- notification kind committee_pack_made (A-306).

Revision ID: 0038
Revises: 0037
Create Date: 2026-11-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0038"
down_revision: str | Sequence[str] | None = "0037"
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
    "'pay_data_rejected', 'pay_hold_raised', 'pay_hold_lifted', "
    "'rating_unit_calibrated', 'ratings_locked', 'rating_released', "
    "'rating_dispute_raised', 'rating_dispute_decided', 'rating_dispute_escalated', "
    "'rating_dispute_closed', 'rating_handover_asked', 'bonus_leaver_waiting', "
    "'salary_review_options_ready', 'salary_review_matrix_approved', "
    "'bonus_awaiting_approval', 'bonus_decided', 'bonus_letter_released', "
    "'fairness_test_failed', 'salary_sheet_waiting', 'salary_sheet_sent_back', "
    "'salary_review_ready', 'salary_review_signed_off', 'salary_letter_released', "
    "'payroll_file_waiting', 'payroll_file_checked', 'plan_year_ready_to_close', "
    "'plan_year_closed', 'pay_dispute_raised', 'pay_dispute_checked', "
    "'pay_dispute_decided', 'pay_dispute_escalated', 'pay_dispute_closed', "
    "'pay_correction_waiting', 'pay_correction_decided', 'dev_sample')"
)
NEW_NOTICES = ("committee_pack_made",)
NEW_KINDS = OLD_KINDS.replace(
    "'dev_sample')", ", ".join(f"'{k}'" for k in NEW_NOTICES) + ", 'dev_sample')"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "committee_pack",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("committee", sa.String(length=16), nullable=False),
        sa.Column("pack_no", sa.Integer(), nullable=False),
        sa.Column("purpose", sa.Text(), nullable=False),
        sa.Column("named", sa.Boolean(), nullable=False),
        sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("figures", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("figures_sha256", sa.String(length=64), nullable=False),
        sa.Column("made_by", sa.String(length=64), nullable=False),
        sa.Column(
            "made_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "committee IN ('board', 'people_committee', 'veon_remco')",
            name=op.f("ck_committee_pack_committee"),
        ),
        sa.CheckConstraint(
            "btrim(purpose) <> '' AND length(purpose) <= 200",
            name=op.f("ck_committee_pack_purpose"),
        ),
        sa.CheckConstraint(
            "named = (committee IN ('people_committee', 'veon_remco'))",
            name=op.f("ck_committee_pack_named"),
        ),
        sa.ForeignKeyConstraint(
            ["plan_year"],
            ["plan_year.year"],
            name=op.f("fk_committee_pack_plan_year_plan_year"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_committee_pack")),
        sa.UniqueConstraint(
            "plan_year",
            "committee",
            "pack_no",
            name=op.f("uq_committee_pack_plan_year_committee_pack_no"),
        ),
    )
    op.execute(
        "CREATE TRIGGER committee_pack_no_update BEFORE UPDATE ON committee_pack "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        "CREATE TRIGGER committee_pack_no_truncate BEFORE TRUNCATE ON committee_pack "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema. Removes every committee pack and its notices."""
    kinds = ", ".join(f"'{k}'" for k in NEW_NOTICES)
    op.execute(f"DELETE FROM notification WHERE kind IN ({kinds})")  # noqa: S608 (constants)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    # Its triggers go with it.
    op.drop_table("committee_pack")
