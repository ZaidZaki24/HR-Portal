"""Plan years, their rules and approvals, and the engine's calculation
records (plan R3-1A; plain BRD sections 4, 9, 12 and 13; R-03 and the
owner's answers A-155 to A-164 of 26 Oct 2026).

- plan_year: one per plan year, draft / approved / closed, with the round of
  approvals (a reopen starts a new round, A-156).
- plan_rule_version: each version of each rule kind, content checked by the
  kind's schema (A-158).
- plan_approval: the three approvals Rewards records (R-03), each with the
  rule versions it covered.
- calculation and calculation_replay_run: every calculation's inputs, rule
  versions, steps, output and hashes, and the nightly replay of a sample
  (F72; NFR-09 *; A-162).
- Rule versions, approvals, calculations and replay runs are never updated
  (a trigger refuses UPDATE and TRUNCATE; DELETE stays for the development
  command that clears the browser tests' years).
- notification kinds plan_year_awaiting_approval, plan_year_approved,
  plan_year_reopened and calculation_replay_differs.

Revision ID: 0021
Revises: 0020
Create Date: 2026-10-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0021"
down_revision: str | Sequence[str] | None = "0020"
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
    "'forecast_note_sent', 'dev_sample')"
)
NEW_KINDS = (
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
    "'plan_year_reopened', 'calculation_replay_differs', 'dev_sample')"
)
APPEND_ONLY = ("plan_rule_version", "plan_approval", "calculation", "calculation_replay_run")


def _no_update(table: str) -> None:
    """Rows are never changed: refuse UPDATE and TRUNCATE (migration 0002's function)."""
    op.execute(
        f"CREATE TRIGGER {table}_no_update BEFORE UPDATE ON {table} "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "calculation",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("calculator_version", sa.Integer(), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=True),
        sa.Column("mode", sa.String(length=16), nullable=False),
        sa.Column("subject_type", sa.String(length=64), nullable=True),
        sa.Column("subject_id", sa.String(length=64), nullable=True),
        sa.Column("rule_versions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("inputs", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("input_hash", sa.String(length=64), nullable=False),
        sa.Column("steps", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("output", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("output_hash", sa.String(length=64), nullable=False),
        sa.Column("created_by", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "mode IN ('final', 'what_if', 'check')", name=op.f("ck_calculation_mode")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calculation")),
    )
    op.create_index(
        op.f("ix_calculation_kind"), "calculation", ["kind", "created_at"], unique=False
    )
    op.create_index(
        op.f("ix_calculation_subject_type"),
        "calculation",
        ["subject_type", "subject_id"],
        unique=False,
    )
    op.create_table(
        "calculation_replay_run",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("trigger", sa.String(length=16), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sampled", sa.Integer(), nullable=False),
        sa.Column("matched", sa.Integer(), nullable=False),
        sa.Column("differed", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("skipped", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("run_by", sa.String(length=64), nullable=True),
        sa.CheckConstraint(
            "trigger IN ('nightly', 'manual')", name=op.f("ck_calculation_replay_run_trigger")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calculation_replay_run")),
    )
    op.create_table(
        "plan_year",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=16), server_default="draft", nullable=False),
        sa.Column("approval_round", sa.Integer(), server_default="1", nullable=False),
        sa.Column("approved_by", sa.String(length=64), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('draft', 'approved', 'closed')", name=op.f("ck_plan_year_status")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_year")),
        sa.UniqueConstraint("year", name=op.f("uq_plan_year_year")),
    )
    op.create_table(
        "plan_approval",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("round", sa.Integer(), nullable=False),
        sa.Column("item", sa.String(length=32), nullable=False),
        sa.Column("body", sa.String(length=32), nullable=False),
        sa.Column("reference", sa.Text(), nullable=False),
        sa.Column("approved_on", sa.Date(), nullable=False),
        sa.Column("covers", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("recorded_by", sa.String(length=64), nullable=False),
        sa.Column(
            "recorded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "body IN ('people_committee', 'cpo', 'cfo')", name=op.f("ck_plan_approval_body")
        ),
        sa.CheckConstraint(
            "item IN ('bonus_framework', 'scorecards', 'salary_review_budget')",
            name=op.f("ck_plan_approval_item"),
        ),
        sa.ForeignKeyConstraint(
            ["plan_year"], ["plan_year.year"], name=op.f("fk_plan_approval_plan_year_plan_year")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_approval")),
    )
    op.create_index(
        op.f("ix_plan_approval_plan_year"), "plan_approval", ["plan_year"], unique=False
    )
    op.create_table(
        "plan_rule_version",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("schema_version", sa.Integer(), nullable=False),
        sa.Column("content", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("created_by", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "kind IN ('rating_scale', 'sti_tiers', 'sti_mix', 'payout_curve', 'matrix_design', 'budgets', 'rounding')",
            name=op.f("ck_plan_rule_version_kind"),
        ),
        sa.ForeignKeyConstraint(
            ["plan_year"], ["plan_year.year"], name=op.f("fk_plan_rule_version_plan_year_plan_year")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_rule_version")),
        sa.UniqueConstraint(
            "plan_year",
            "kind",
            "version_no",
            name=op.f("uq_plan_rule_version_plan_year_kind_version_no"),
        ),
    )
    op.create_index(
        op.f("ix_plan_rule_version_plan_year"), "plan_rule_version", ["plan_year"], unique=False
    )
    for table in APPEND_ONLY:
        _no_update(table)

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "DELETE FROM notification WHERE kind IN ('plan_year_awaiting_approval', "
        "'plan_year_approved', 'plan_year_reopened', 'calculation_replay_differs')"
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    # The tables' triggers go with them. Curve versions added for a plan year
    # stay (payout_curve is append-only, A-126).
    op.drop_index(op.f("ix_plan_rule_version_plan_year"), table_name="plan_rule_version")
    op.drop_table("plan_rule_version")
    op.drop_index(op.f("ix_plan_approval_plan_year"), table_name="plan_approval")
    op.drop_table("plan_approval")
    op.drop_table("plan_year")
    op.drop_table("calculation_replay_run")
    op.drop_index(op.f("ix_calculation_subject_type"), table_name="calculation")
    op.drop_index(op.f("ix_calculation_kind"), table_name="calculation")
    op.drop_table("calculation")
