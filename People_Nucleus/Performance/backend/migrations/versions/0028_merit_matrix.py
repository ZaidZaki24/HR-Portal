"""The merit matrix (plan R3-4A; plain BRD section 10; Developer BRD
merit_matrix and 6.8 *; owner's answers A-241 to A-245 of 5 Nov 2026).

- asr_build: Rewards' build of a plan year's merit matrices, final or
  what-if, with the counts of who was assessed and why the rest are out.
- asr_matrix: one option (A, B or C) of one budget's matrix, pointing at its
  engine calculation.
- asr_matrix_approval: the CPO's approval of one option for a budget.
- plan_rule_version kind asr_eligibility (A-243).
- notification kinds salary_review_options_ready and
  salary_review_matrix_approved.

Every table refuses UPDATE and TRUNCATE; DELETE stays for removing a test
plan year, which cascades (as migration 0025).

Revision ID: 0028
Revises: 0027
Create Date: 2026-11-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0028"
down_revision: str | Sequence[str] | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_RULE_KINDS = (
    "kind IN ('rating_scale', 'sti_tiers', 'sti_mix', 'payout_curve', 'matrix_design', "
    "'budgets', 'rounding', 'manifesto_criteria', 'sti_eligibility')"
)
NEW_RULE_KINDS = OLD_RULE_KINDS.replace(
    "'sti_eligibility')", "'sti_eligibility', 'asr_eligibility')"
)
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
    "'rating_dispute_closed', 'rating_handover_asked', 'bonus_leaver_waiting', 'dev_sample')"
)
NEW_KINDS = OLD_KINDS.replace(
    "'dev_sample')",
    "'salary_review_options_ready', 'salary_review_matrix_approved', 'dev_sample')",
)

TABLES = ("asr_build", "asr_matrix", "asr_matrix_approval")


def _id() -> sa.Column:
    return sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False)


def _at(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=sa.text("clock_timestamp()"),
        nullable=False,
    )


def _ref(name: str) -> sa.Column:
    return sa.Column(name, sa.String(length=64), nullable=False)


def _plan_year(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["plan_year"],
        ["plan_year.year"],
        name=op.f(f"fk_{table}_plan_year_plan_year"),
        ondelete="CASCADE",
    )


def _currency(table: str) -> sa.CheckConstraint:
    return sa.CheckConstraint("currency IN ('PKR', 'USD')", name=op.f(f"ck_{table}_currency"))


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "asr_build",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("build_no", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=8), nullable=False),
        sa.Column("settings", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("rule_versions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("benchmark_upload_id", sa.UUID(), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        sa.Column("in_matrix", sa.Integer(), nullable=False),
        sa.Column("left_out", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        _ref("built_by"),
        _at("built_at"),
        sa.CheckConstraint("mode IN ('final', 'what_if')", name=op.f("ck_asr_build_mode")),
        _plan_year("asr_build"),
        sa.ForeignKeyConstraint(
            ["benchmark_upload_id"],
            ["pay_data_upload.id"],
            name=op.f("fk_asr_build_benchmark_upload_id_pay_data_upload"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_build")),
        sa.UniqueConstraint("plan_year", "build_no", name=op.f("uq_asr_build_plan_year_build_no")),
    )

    op.create_table(
        "asr_matrix",
        _id(),
        sa.Column("build_id", sa.UUID(), nullable=False),
        sa.Column("entity_ref", sa.String(length=64), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("option", sa.String(length=1), nullable=False),
        sa.Column("calculation_id", sa.UUID(), nullable=False),
        sa.Column("budget_minor", sa.BigInteger(), nullable=False),
        sa.Column("spend_minor", sa.BigInteger(), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        sa.Column("lifted_by_floor", sa.Integer(), nullable=False),
        sa.Column("within_tolerance", sa.Boolean(), nullable=False),
        sa.Column("problems", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        _currency("asr_matrix"),
        sa.CheckConstraint("option IN ('A', 'B', 'C')", name=op.f("ck_asr_matrix_option")),
        sa.ForeignKeyConstraint(
            ["build_id"],
            ["asr_build.id"],
            name=op.f("fk_asr_matrix_build_id_asr_build"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["calculation_id"],
            ["calculation.id"],
            name=op.f("fk_asr_matrix_calculation_id_calculation"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_matrix")),
        sa.UniqueConstraint(
            "build_id",
            "entity_ref",
            "currency",
            "option",
            name=op.f("uq_asr_matrix_build_id_entity_ref_currency_option"),
        ),
    )

    op.create_table(
        "asr_matrix_approval",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("entity_ref", sa.String(length=64), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("matrix_id", sa.UUID(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        _ref("approved_by"),
        _at("approved_at"),
        _currency("asr_matrix_approval"),
        sa.CheckConstraint(
            "reason IS NULL OR btrim(reason) <> ''", name=op.f("ck_asr_matrix_approval_reason")
        ),
        _plan_year("asr_matrix_approval"),
        sa.ForeignKeyConstraint(
            ["matrix_id"],
            ["asr_matrix.id"],
            name=op.f("fk_asr_matrix_approval_matrix_id_asr_matrix"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_matrix_approval")),
    )
    op.create_index(
        "ix_asr_matrix_approval_plan_year",
        "asr_matrix_approval",
        ["plan_year", "entity_ref", "currency", "approved_at"],
        unique=False,
    )

    for table in TABLES:
        op.execute(
            f"CREATE TRIGGER {table}_no_update BEFORE UPDATE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
        )

    op.drop_constraint(op.f("ck_plan_rule_version_kind"), "plan_rule_version", type_="check")
    op.create_check_constraint(
        op.f("ck_plan_rule_version_kind"), "plan_rule_version", NEW_RULE_KINDS
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "DELETE FROM notification WHERE kind IN "
        "('salary_review_options_ready', 'salary_review_matrix_approved')"
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    op.execute("DELETE FROM plan_rule_version WHERE kind = 'asr_eligibility'")
    op.drop_constraint(op.f("ck_plan_rule_version_kind"), "plan_rule_version", type_="check")
    op.create_check_constraint(
        op.f("ck_plan_rule_version_kind"), "plan_rule_version", OLD_RULE_KINDS
    )
    # Their triggers go with them; children first.
    op.drop_index("ix_asr_matrix_approval_plan_year", table_name="asr_matrix_approval")
    op.drop_table("asr_matrix_approval")
    op.drop_table("asr_matrix")
    op.drop_table("asr_build")
