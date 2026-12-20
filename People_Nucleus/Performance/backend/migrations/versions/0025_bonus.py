"""The bonus: eligibility and payout (plan R3-3A; plain BRD section 9;
Developer BRD eligibility_snapshot and 6.5 *; owner's answers A-201 to A-212
of 30 Oct 2026).

- sti_snapshot, sti_snapshot_person: Rewards' eligibility snapshot of a plan
  year and each person in it, with their segments (no salary, A-175).
- sti_exception (A-208), sti_leaver (A-206), sti_target (A-201): the HRBP's
  and Rewards' changes; the newest row counts.
- sti_run, sti_result: a final or what-if run and each person's outcome,
  pointing at its calculation (A-163, A-211).
- plan_rule_version kind sti_eligibility (A-205).
- notification kind bonus_leaver_waiting (A-206).

Every table refuses UPDATE and TRUNCATE; DELETE stays for removing a test
plan year, which cascades (as migration 0024).

Revision ID: 0025
Revises: 0024
Create Date: 2026-10-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0025"
down_revision: str | Sequence[str] | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_RULE_KINDS = (
    "kind IN ('rating_scale', 'sti_tiers', 'sti_mix', 'payout_curve', 'matrix_design', "
    "'budgets', 'rounding', 'manifesto_criteria')"
)
NEW_RULE_KINDS = OLD_RULE_KINDS.replace(
    "'manifesto_criteria')", "'manifesto_criteria', 'sti_eligibility')"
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
    "'rating_dispute_closed', 'rating_handover_asked', 'dev_sample')"
)
NEW_KINDS = OLD_KINDS.replace("'dev_sample')", "'bonus_leaver_waiting', 'dev_sample')")

TABLES = (
    "sti_snapshot",
    "sti_snapshot_person",
    "sti_exception",
    "sti_leaver",
    "sti_target",
    "sti_run",
    "sti_result",
)


def _plan_year(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["plan_year"],
        ["plan_year.year"],
        name=op.f(f"fk_{table}_plan_year_plan_year"),
        ondelete="CASCADE",
    )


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


def _change_table(table: str, value: sa.Column, value_check: str) -> None:
    """An HRBP's or Rewards' change about one person: the newest row counts."""
    op.create_table(
        table,
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("person_ref"),
        value,
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("set_by"),
        _at("set_at"),
        sa.CheckConstraint(value_check, name=op.f(f"ck_{table}_{value.name}")),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f(f"ck_{table}_reason")),
        sa.CheckConstraint("set_by <> person_ref", name=op.f(f"ck_{table}_not_self")),
        _plan_year(table),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{table}")),
    )
    op.create_index(
        f"ix_{table}_plan_year", table, ["plan_year", "person_ref", "set_at"], unique=False
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "sti_snapshot",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("snapshot_no", sa.Integer(), nullable=False),
        sa.Column("rule_versions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        sa.Column("eligible", sa.Integer(), nullable=False),
        sa.Column("waiting", sa.Integer(), nullable=False),
        sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        _ref("taken_by"),
        _at("taken_at"),
        _plan_year("sti_snapshot"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_snapshot")),
        sa.UniqueConstraint(
            "plan_year", "snapshot_no", name=op.f("uq_sti_snapshot_plan_year_snapshot_no")
        ),
    )

    op.create_table(
        "sti_snapshot_person",
        _id(),
        sa.Column("snapshot_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("reasons", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("fte", sa.Numeric(5, 2), nullable=True),
        sa.Column("joined_on", sa.Date(), nullable=True),
        sa.Column("left_on", sa.Date(), nullable=True),
        sa.Column("leaver_kind", sa.String(length=16), nullable=True),
        sa.Column("exception_effect", sa.String(length=8), nullable=True),
        sa.Column("segments", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.CheckConstraint(
            "status IN ('eligible', 'not_eligible', 'waiting')",
            name=op.f("ck_sti_snapshot_person_status"),
        ),
        sa.CheckConstraint(
            "leaver_kind IS NULL OR leaver_kind IN ('good_leaver', 'resigned')",
            name=op.f("ck_sti_snapshot_person_leaver_kind"),
        ),
        sa.CheckConstraint(
            "exception_effect IS NULL OR exception_effect IN ('include', 'exclude')",
            name=op.f("ck_sti_snapshot_person_exception_effect"),
        ),
        sa.ForeignKeyConstraint(
            ["snapshot_id"],
            ["sti_snapshot.id"],
            name=op.f("fk_sti_snapshot_person_snapshot_id_sti_snapshot"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_snapshot_person")),
        sa.UniqueConstraint(
            "snapshot_id",
            "person_ref",
            name=op.f("uq_sti_snapshot_person_snapshot_id_person_ref"),
        ),
    )

    _change_table(
        "sti_exception",
        sa.Column("effect", sa.String(length=8), nullable=False),
        "effect IN ('include', 'exclude', 'none')",
    )
    _change_table(
        "sti_leaver",
        sa.Column("kind", sa.String(length=16), nullable=False),
        "kind IN ('good_leaver', 'resigned')",
    )
    _change_table(
        "sti_target",
        sa.Column("target_percent", sa.Numeric(12, 6), nullable=True),
        "target_percent IS NULL OR (target_percent > 0 AND target_percent <= 1000)",
    )

    op.create_table(
        "sti_run",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("run_no", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(length=8), nullable=False),
        sa.Column("snapshot_id", sa.UUID(), nullable=False),
        sa.Column("rule_versions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        sa.Column("calculated", sa.Integer(), nullable=False),
        sa.Column("stopped", sa.Integer(), nullable=False),
        _ref("run_by"),
        _at("run_at"),
        sa.CheckConstraint("mode IN ('final', 'what_if')", name=op.f("ck_sti_run_mode")),
        _plan_year("sti_run"),
        sa.ForeignKeyConstraint(
            ["snapshot_id"],
            ["sti_snapshot.id"],
            name=op.f("fk_sti_run_snapshot_id_sti_snapshot"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_run")),
        sa.UniqueConstraint("plan_year", "run_no", name=op.f("uq_sti_run_plan_year_run_no")),
    )

    op.create_table(
        "sti_result",
        _id(),
        sa.Column("run_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("reasons", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("calculation_id", sa.UUID(), nullable=True),
        sa.Column("currency", sa.String(length=3), nullable=True),
        sa.Column("salaries", sa.Numeric(20, 10), nullable=True),
        sa.Column("payout_minor", sa.BigInteger(), nullable=True),
        sa.CheckConstraint(
            "status IN ('calculated', 'stopped', 'not_eligible', 'waiting')",
            name=op.f("ck_sti_result_status"),
        ),
        sa.CheckConstraint(
            "(status = 'calculated') = (calculation_id IS NOT NULL)",
            name=op.f("ck_sti_result_calculated"),
        ),
        sa.CheckConstraint(
            "currency IS NULL OR currency IN ('PKR', 'USD')", name=op.f("ck_sti_result_currency")
        ),
        sa.ForeignKeyConstraint(
            ["run_id"],
            ["sti_run.id"],
            name=op.f("fk_sti_result_run_id_sti_run"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["calculation_id"],
            ["calculation.id"],
            name=op.f("fk_sti_result_calculation_id_calculation"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_result")),
        sa.UniqueConstraint("run_id", "person_ref", name=op.f("uq_sti_result_run_id_person_ref")),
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
    op.execute("DELETE FROM notification WHERE kind = 'bonus_leaver_waiting'")
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    op.execute("DELETE FROM plan_rule_version WHERE kind = 'sti_eligibility'")
    op.drop_constraint(op.f("ck_plan_rule_version_kind"), "plan_rule_version", type_="check")
    op.create_check_constraint(
        op.f("ck_plan_rule_version_kind"), "plan_rule_version", OLD_RULE_KINDS
    )

    # Their triggers go with them; children first.
    op.drop_table("sti_result")
    op.drop_table("sti_run")
    for table in ("sti_target", "sti_leaver", "sti_exception"):
        op.drop_index(f"ix_{table}_plan_year", table_name=table)
        op.drop_table(table)
    op.drop_table("sti_snapshot_person")
    op.drop_table("sti_snapshot")
