"""The Calibration Agent and the fairness test (plan R3-2C; plain BRD sections
8, 11 and 13; Developer BRD AGT-03, RAT-03, RAT-06, RAT-13 *; owner's answers
A-250 to A-253).

- plan_rule_version kind calibration_flags: the flags' rules (A-251).
- agent_call and agent_suggestion agent 'calibration'; agent_suggestion
  output kind 'discussion_prompts'.
- fairness_report: one run of the four-fifths test on a year's ratings,
  counts by group only (A-253). Refuses UPDATE and TRUNCATE; DELETE stays for
  removing a test plan year, which cascades.
- notification kind fairness_test_failed.

Revision ID: 0030
Revises: 0029
Create Date: 2026-11-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0030"
down_revision: str | Sequence[str] | None = "0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_RULE_KINDS = (
    "kind IN ('rating_scale', 'sti_tiers', 'sti_mix', 'payout_curve', 'matrix_design', "
    "'budgets', 'rounding', 'manifesto_criteria', 'sti_eligibility', 'asr_eligibility')"
)
NEW_RULE_KINDS = OLD_RULE_KINDS.replace(
    "'asr_eligibility')", "'asr_eligibility', 'calibration_flags')"
)
OLD_AGENTS = "agent IN ('goal', 'feedback', 'voice', 'forecast')"
NEW_AGENTS = "agent IN ('goal', 'feedback', 'voice', 'forecast', 'calibration')"
AGENT_TABLES = ("agent_call", "agent_suggestion")
OLD_OUTPUT_KINDS = (
    "output_kind IN ('kpi_draft', 'summary_draft', 'tone_rewrite', 'slot_suggestion', "
    "'agenda', 'elt_note')"
)
NEW_OUTPUT_KINDS = OLD_OUTPUT_KINDS.replace("'elt_note')", "'elt_note', 'discussion_prompts')")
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
    "'bonus_awaiting_approval', 'bonus_decided', 'bonus_letter_released', 'dev_sample')"
)
NEW_KINDS = OLD_KINDS.replace("'dev_sample')", "'fairness_test_failed', 'dev_sample')")
TABLE = "fairness_report"


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_constraint(op.f("ck_plan_rule_version_kind"), "plan_rule_version", type_="check")
    op.create_check_constraint(
        op.f("ck_plan_rule_version_kind"), "plan_rule_version", NEW_RULE_KINDS
    )
    for table in AGENT_TABLES:
        op.drop_constraint(op.f(f"ck_{table}_agent"), table, type_="check")
        op.create_check_constraint(op.f(f"ck_{table}_agent"), table, NEW_AGENTS)
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", NEW_OUTPUT_KINDS
    )

    op.create_table(
        TABLE,
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("basis", sa.String(length=16), nullable=False),
        sa.Column("trigger", sa.String(length=8), nullable=False),
        sa.Column("top_code", sa.String(length=2), nullable=False),
        sa.Column("min_group", sa.Integer(), nullable=False),
        sa.Column("threshold_percent", sa.Numeric(precision=5, scale=2), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        sa.Column("results", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("failed", sa.Boolean(), nullable=False),
        sa.Column("run_by", sa.String(length=64), nullable=False),
        sa.Column(
            "run_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.CheckConstraint("kind IN ('ratings')", name=op.f("ck_fairness_report_kind")),
        sa.CheckConstraint(
            "basis IN ('locked', 'as_it_stands')", name=op.f("ck_fairness_report_basis")
        ),
        sa.CheckConstraint(
            "trigger IN ('lock', 'manual')", name=op.f("ck_fairness_report_trigger")
        ),
        sa.ForeignKeyConstraint(
            ["plan_year"],
            ["plan_year.year"],
            name=op.f("fk_fairness_report_plan_year_plan_year"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_fairness_report")),
    )
    op.create_index("ix_fairness_report_year", TABLE, ["plan_year", "run_at"], unique=False)
    op.execute(
        f"CREATE TRIGGER {TABLE}_no_update BEFORE UPDATE ON {TABLE} "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        f"CREATE TRIGGER {TABLE}_no_truncate BEFORE TRUNCATE ON {TABLE} "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema. Fails while a Calibration Agent call is logged: none
    is deleted here (the call log is append-only), as migration 0014."""
    op.execute("DELETE FROM notification WHERE kind = 'fairness_test_failed'")
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    # Its triggers go with it.
    op.drop_index("ix_fairness_report_year", table_name=TABLE)
    op.drop_table(TABLE)
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", OLD_OUTPUT_KINDS
    )
    for table in AGENT_TABLES:
        op.drop_constraint(op.f(f"ck_{table}_agent"), table, type_="check")
        op.create_check_constraint(op.f(f"ck_{table}_agent"), table, OLD_AGENTS)
    op.execute("DELETE FROM plan_rule_version WHERE kind = 'calibration_flags'")
    op.drop_constraint(op.f("ck_plan_rule_version_kind"), "plan_rule_version", type_="check")
    op.create_check_constraint(
        op.f("ck_plan_rule_version_kind"), "plan_rule_version", OLD_RULE_KINDS
    )
