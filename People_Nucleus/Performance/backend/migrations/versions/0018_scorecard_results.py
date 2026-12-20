"""Scorecard results (plan R2-3A; plain BRD section 7; owner's answers A-69,
A-118 to A-127 of 11 and 23 Oct 2026).

- scorecard_line.better: whether the measure is better higher or lower
  (A-69); existing lines start as "higher".
- payout_curve: the slider as a versioned rule (A-126), with version 1, the
  confirmed curve (IN-01): 0 below threshold, 60 at threshold, 100 at
  target, 150 at stretch and the cap. Versions are never changed, so a past
  score can be replayed: the append-only trigger of migration 0002.
- scorecard_result_upload: one checked Excel template loaded for a
  scorecard, with its file's SHA-256 (T-16, A-120); the file is not kept.
  scorecard_actual.upload_id points each of its numbers at it.
- notification kinds results_waiting and result_rejected (A-123).

Revision ID: 0018
Revises: 0017
Create Date: 2026-10-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0018"
down_revision: str | Sequence[str] | None = "0017"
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
    "'dev_sample')"
)
NEW_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', "
    "'feedback_received', 'feedback_requested', 'feedback_request_reminder', "
    "'self_reflection_prompt', 'upward_round_open', 'upward_round_ready', "
    "'check_in_booked', 'check_in_moved', 'summary_sent', 'summary_reminder', "
    "'summary_overdue', 'summary_commented', 'summary_confirmed', 'check_in_nudge', "
    "'results_waiting', 'result_rejected', 'dev_sample')"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "scorecard_line",
        sa.Column("better", sa.String(length=8), server_default="higher", nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_scorecard_line_better"), "scorecard_line", "better IN ('higher', 'lower')"
    )

    payout_curve = op.create_table(
        "payout_curve",
        sa.Column("version", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("below_threshold", sa.Numeric(precision=20, scale=6), nullable=False),
        sa.Column("at_threshold", sa.Numeric(precision=20, scale=6), nullable=False),
        sa.Column("at_target", sa.Numeric(precision=20, scale=6), nullable=False),
        sa.Column("at_stretch", sa.Numeric(precision=20, scale=6), nullable=False),
        sa.Column("basis", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "below_threshold <= at_threshold AND at_threshold <= at_target "
            "AND at_target <= at_stretch",
            name=op.f("ck_payout_curve_rising"),
        ),
        sa.PrimaryKeyConstraint("version", name=op.f("pk_payout_curve")),
    )
    op.bulk_insert(
        payout_curve,
        [
            {
                "version": 1,
                "below_threshold": 0,
                "at_threshold": 60,
                "at_target": 100,
                "at_stretch": 150,
                "basis": "Plain BRD section 7, the slider (confirmed, IN-01, 28 Sep 2026)",
            }
        ],
    )
    op.execute(
        "CREATE TRIGGER payout_curve_no_update_delete BEFORE UPDATE OR DELETE ON payout_curve "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        "CREATE TRIGGER payout_curve_no_truncate BEFORE TRUNCATE ON payout_curve "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )

    op.create_table(
        "scorecard_result_upload",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("scorecard_id", sa.UUID(), nullable=False),
        sa.Column("file_name", sa.Text(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("row_count", sa.Integer(), nullable=False),
        sa.Column("maker_person_ref", sa.String(length=64), nullable=False),
        sa.Column(
            "uploaded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["scorecard_id"],
            ["scorecard.id"],
            name=op.f("fk_scorecard_result_upload_scorecard_id_scorecard"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_scorecard_result_upload")),
        sa.UniqueConstraint(
            "scorecard_id", "sha256", name=op.f("uq_scorecard_result_upload_scorecard_id_sha256")
        ),
    )
    op.create_index(
        op.f("ix_scorecard_result_upload_scorecard_id"),
        "scorecard_result_upload",
        ["scorecard_id"],
        unique=False,
    )
    op.add_column("scorecard_actual", sa.Column("upload_id", sa.UUID(), nullable=True))
    op.create_index(
        op.f("ix_scorecard_actual_upload_id"), "scorecard_actual", ["upload_id"], unique=False
    )
    op.create_foreign_key(
        op.f("fk_scorecard_actual_upload_id_scorecard_result_upload"),
        "scorecard_actual",
        "scorecard_result_upload",
        ["upload_id"],
        ["id"],
    )

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM notification WHERE kind IN ('results_waiting', 'result_rejected')")
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    op.drop_constraint(
        op.f("fk_scorecard_actual_upload_id_scorecard_result_upload"),
        "scorecard_actual",
        type_="foreignkey",
    )
    op.drop_index(op.f("ix_scorecard_actual_upload_id"), table_name="scorecard_actual")
    op.drop_column("scorecard_actual", "upload_id")
    op.drop_index(
        op.f("ix_scorecard_result_upload_scorecard_id"), table_name="scorecard_result_upload"
    )
    op.drop_table("scorecard_result_upload")
    op.drop_table("payout_curve")  # its triggers go with it

    op.drop_constraint(op.f("ck_scorecard_line_better"), "scorecard_line", type_="check")
    op.drop_column("scorecard_line", "better")
