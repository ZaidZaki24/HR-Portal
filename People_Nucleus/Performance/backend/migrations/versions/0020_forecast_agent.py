"""Scorecard Forecast Agent (plan R2-3C; plain BRD sections 7 and 11; owner's
answers A-138 to A-149 of 26 Oct 2026).

- scorecard_line.year_counted: whether a line's year is the sum or the
  average of its months (A-139); existing lines start as "sum".
- scorecard_forecast: each scorecard's forecast as one closed month left
  it, kept once by the daily job for the agent's track record (A-145).
- forecast_note: the ELT note a Finance person sent for a closed month
  (A-143).
- Both tables are never updated (a trigger refuses UPDATE and TRUNCATE;
  DELETE stays for the development command that clears the browser tests'
  years).
- agent_suggestion.output_kind gains the Forecast Agent's elt_note (A-43).
- notification kinds forecast_note_ready and forecast_note_sent (A-143, A-149).

Revision ID: 0020
Revises: 0019
Create Date: 2026-10-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0020"
down_revision: str | Sequence[str] | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_OUTPUT_KINDS = (
    "output_kind IN ('kpi_draft', 'summary_draft', 'tone_rewrite', 'slot_suggestion', 'agenda')"
)
NEW_OUTPUT_KINDS = (
    "output_kind IN ('kpi_draft', 'summary_draft', 'tone_rewrite', 'slot_suggestion', "
    "'agenda', 'elt_note')"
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
    "'restatement_rejected', 'scorecard_restated', 'dev_sample')"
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
    "'forecast_note_sent', 'dev_sample')"
)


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
    op.add_column(
        "scorecard_line",
        sa.Column("year_counted", sa.String(length=8), server_default="sum", nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_scorecard_line_year_counted"),
        "scorecard_line",
        "year_counted IN ('sum', 'average')",
    )

    op.create_table(
        "scorecard_forecast",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("scorecard_id", sa.UUID(), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("as_of_month", sa.Integer(), nullable=False),
        sa.Column("method_version", sa.Integer(), nullable=False),
        sa.Column("curve_version", sa.Integer(), nullable=False),
        sa.Column("score_likely", sa.Numeric(precision=20, scale=6), nullable=True),
        sa.Column("score_low", sa.Numeric(precision=20, scale=6), nullable=True),
        sa.Column("score_high", sa.Numeric(precision=20, scale=6), nullable=True),
        sa.Column("lines", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column(
            "made_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint(
            "as_of_month BETWEEN 1 AND 12", name=op.f("ck_scorecard_forecast_as_of_month")
        ),
        sa.ForeignKeyConstraint(
            ["curve_version"],
            ["payout_curve.version"],
            name=op.f("fk_scorecard_forecast_curve_version_payout_curve"),
        ),
        sa.ForeignKeyConstraint(
            ["scorecard_id"],
            ["scorecard.id"],
            name=op.f("fk_scorecard_forecast_scorecard_id_scorecard"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_scorecard_forecast")),
        sa.UniqueConstraint(
            "scorecard_id",
            "as_of_month",
            name=op.f("uq_scorecard_forecast_scorecard_id_as_of_month"),
        ),
    )
    op.create_index(
        op.f("ix_scorecard_forecast_scorecard_id"),
        "scorecard_forecast",
        ["scorecard_id"],
        unique=False,
    )
    _no_update("scorecard_forecast")

    op.create_table(
        "forecast_note",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("scorecard_id", sa.UUID(), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("as_of_month", sa.Integer(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("agent_suggestion_id", sa.UUID(), nullable=True),
        sa.Column("sent_by", sa.String(length=64), nullable=False),
        sa.Column(
            "sent_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint(
            "as_of_month BETWEEN 1 AND 12", name=op.f("ck_forecast_note_as_of_month")
        ),
        sa.ForeignKeyConstraint(
            ["agent_suggestion_id"],
            ["agent_suggestion.id"],
            name=op.f("fk_forecast_note_agent_suggestion_id_agent_suggestion"),
        ),
        sa.ForeignKeyConstraint(
            ["scorecard_id"],
            ["scorecard.id"],
            name=op.f("fk_forecast_note_scorecard_id_scorecard"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_forecast_note")),
        sa.UniqueConstraint(
            "scorecard_id", "as_of_month", name=op.f("uq_forecast_note_scorecard_id_as_of_month")
        ),
    )
    op.create_index(
        op.f("ix_forecast_note_scorecard_id"), "forecast_note", ["scorecard_id"], unique=False
    )
    _no_update("forecast_note")

    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", NEW_OUTPUT_KINDS
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "DELETE FROM notification WHERE kind IN ('forecast_note_ready', 'forecast_note_sent')"
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    op.drop_index(op.f("ix_forecast_note_scorecard_id"), table_name="forecast_note")
    op.drop_table("forecast_note")  # its triggers go with it
    op.drop_index(op.f("ix_scorecard_forecast_scorecard_id"), table_name="scorecard_forecast")
    op.drop_table("scorecard_forecast")

    # As migration 0013: no agent suggestion is deleted (the acceptance report
    # reads them), so this fails while an ELT note draft exists.
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", OLD_OUTPUT_KINDS
    )

    op.drop_constraint(op.f("ck_scorecard_line_year_counted"), "scorecard_line", type_="check")
    op.drop_column("scorecard_line", "year_counted")
