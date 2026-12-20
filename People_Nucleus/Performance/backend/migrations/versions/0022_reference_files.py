"""Reference files for pay (plan R3-1C; plain BRD sections 7, 9 and 10;
owner's answers A-165 to A-173 of 26 Oct 2026).

- pay_data_upload: one checked file of the market benchmark (a numbered
  version naming its survey and date, A-170) or the sales-commission
  population (one plan year and quarter, A-171), with the second Rewards
  person's check (A-167). The file itself is not kept (T-10 is open).
- benchmark_rate: one job and grade's P25 / P50 / P75 and internal range,
  annual base salary in minor units. commission_member: one person on a
  commission plan in the quarter. Neither is ever updated: a trigger refuses
  UPDATE and TRUNCATE (DELETE stays for removing a test year's lists).
- scorecard: the VEON Group scorecard has no JazzWorld unit, like the
  JazzWorld scorecard (A-169).
- notification kinds pay_data_waiting and pay_data_rejected (A-167).

Revision ID: 0022
Revises: 0021
Create Date: 2026-10-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0022"
down_revision: str | Sequence[str] | None = "0021"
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
    "'plan_year_reopened', 'calculation_replay_differs', 'dev_sample')"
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
    "'plan_year_reopened', 'calculation_replay_differs', 'pay_data_waiting', "
    "'pay_data_rejected', 'dev_sample')"
)
OLD_OWNER_UNIT = "(type = 'JW') = (owner_unit_ref IS NULL)"
NEW_OWNER_UNIT = "(type IN ('JW', 'VEON_HQ')) = (owner_unit_ref IS NULL)"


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
        "pay_data_upload",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("file_name", sa.Text(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("row_count", sa.Integer(), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=True),
        sa.Column("quarter", sa.Integer(), nullable=True),
        sa.Column("version_no", sa.Integer(), nullable=True),
        sa.Column("survey_name", sa.Text(), nullable=True),
        sa.Column("survey_date", sa.Date(), nullable=True),
        sa.Column("maker_person_ref", sa.String(length=64), nullable=False),
        sa.Column(
            "uploaded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("check_state", sa.String(length=16), server_default="waiting", nullable=False),
        sa.Column("checker_person_ref", sa.String(length=64), nullable=True),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("check_reason", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "(check_state = 'waiting') = (checker_person_ref IS NULL AND checked_at IS NULL)",
            name=op.f("ck_pay_data_upload_checked"),
        ),
        sa.CheckConstraint(
            "check_state <> 'rejected' OR btrim(coalesce(check_reason, '')) <> ''",
            name=op.f("ck_pay_data_upload_reject_reason"),
        ),
        sa.CheckConstraint(
            "check_state IN ('waiting', 'approved', 'rejected')",
            name=op.f("ck_pay_data_upload_check_state"),
        ),
        sa.CheckConstraint(
            "kind <> 'benchmark' OR (version_no IS NOT NULL AND survey_name IS NOT NULL "
            "AND survey_date IS NOT NULL AND plan_year IS NULL AND quarter IS NULL)",
            name=op.f("ck_pay_data_upload_benchmark_fields"),
        ),
        sa.CheckConstraint(
            "kind <> 'commission_population' OR (plan_year IS NOT NULL AND quarter IS NOT NULL "
            "AND version_no IS NULL AND survey_name IS NULL AND survey_date IS NULL)",
            name=op.f("ck_pay_data_upload_commission_fields"),
        ),
        sa.CheckConstraint(
            "kind IN ('benchmark', 'commission_population')",
            name=op.f("ck_pay_data_upload_kind"),
        ),
        sa.CheckConstraint(
            "checker_person_ref <> maker_person_ref", name=op.f("ck_pay_data_upload_not_maker")
        ),
        sa.CheckConstraint("quarter BETWEEN 1 AND 4", name=op.f("ck_pay_data_upload_quarter")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_data_upload")),
        sa.UniqueConstraint("kind", "sha256", name=op.f("uq_pay_data_upload_kind_sha256")),
        sa.UniqueConstraint("kind", "version_no", name=op.f("uq_pay_data_upload_kind_version_no")),
    )
    op.create_table(
        "benchmark_rate",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("upload_id", sa.UUID(), nullable=False),
        sa.Column("job_code", sa.String(length=64), nullable=False),
        sa.Column("job_title", sa.Text(), nullable=False),
        sa.Column("job_grade", sa.String(length=32), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("p25", sa.BigInteger(), nullable=False),
        sa.Column("p50", sa.BigInteger(), nullable=False),
        sa.Column("p75", sa.BigInteger(), nullable=False),
        sa.Column("range_min", sa.BigInteger(), nullable=True),
        sa.Column("range_mid", sa.BigInteger(), nullable=True),
        sa.Column("range_max", sa.BigInteger(), nullable=True),
        sa.CheckConstraint("currency IN ('PKR', 'USD')", name=op.f("ck_benchmark_rate_currency")),
        sa.CheckConstraint(
            "(range_min IS NULL AND range_mid IS NULL AND range_max IS NULL) OR "
            "(0 < range_min AND range_min <= range_mid AND range_mid <= range_max)",
            name=op.f("ck_benchmark_rate_range"),
        ),
        sa.CheckConstraint(
            "0 < p25 AND p25 <= p50 AND p50 <= p75", name=op.f("ck_benchmark_rate_percentiles")
        ),
        sa.ForeignKeyConstraint(
            ["upload_id"],
            ["pay_data_upload.id"],
            name=op.f("fk_benchmark_rate_upload_id_pay_data_upload"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_benchmark_rate")),
        sa.UniqueConstraint(
            "upload_id",
            "job_code",
            "job_grade",
            name=op.f("uq_benchmark_rate_upload_id_job_code_job_grade"),
        ),
    )
    op.create_index(
        op.f("ix_benchmark_rate_upload_id"), "benchmark_rate", ["upload_id"], unique=False
    )
    op.create_table(
        "commission_member",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("upload_id", sa.UUID(), nullable=False),
        sa.Column("person_ref", sa.String(length=64), nullable=False),
        sa.Column("plan_name", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["upload_id"],
            ["pay_data_upload.id"],
            name=op.f("fk_commission_member_upload_id_pay_data_upload"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_commission_member")),
        sa.UniqueConstraint(
            "upload_id", "person_ref", name=op.f("uq_commission_member_upload_id_person_ref")
        ),
    )
    op.create_index(
        op.f("ix_commission_member_upload_id"), "commission_member", ["upload_id"], unique=False
    )
    _no_update("benchmark_rate")
    _no_update("commission_member")

    op.drop_constraint(op.f("ck_scorecard_owner_unit"), "scorecard", type_="check")
    op.create_check_constraint(op.f("ck_scorecard_owner_unit"), "scorecard", NEW_OWNER_UNIT)

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM notification WHERE kind IN ('pay_data_waiting', 'pay_data_rejected')")
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    # A VEON Group scorecard with no unit cannot stand under the old rule: it
    # goes, with everything that hangs on it.
    for statement in (
        "DELETE FROM scorecard_underpin WHERE scorecard_id IN "
        "(SELECT id FROM scorecard WHERE type = 'VEON_HQ')",
        "DELETE FROM scorecard_score_version WHERE scorecard_id IN "
        "(SELECT id FROM scorecard WHERE type = 'VEON_HQ')",
        "DELETE FROM scorecard_actual WHERE line_id IN (SELECT l.id FROM scorecard_line l "
        "JOIN scorecard s ON s.id = l.scorecard_id WHERE s.type = 'VEON_HQ')",
        "DELETE FROM scorecard_result_upload WHERE scorecard_id IN "
        "(SELECT id FROM scorecard WHERE type = 'VEON_HQ')",
        "DELETE FROM scorecard WHERE type = 'VEON_HQ'",  # its lines cascade
    ):
        op.execute(statement)
    op.drop_constraint(op.f("ck_scorecard_owner_unit"), "scorecard", type_="check")
    op.create_check_constraint(op.f("ck_scorecard_owner_unit"), "scorecard", OLD_OWNER_UNIT)

    op.drop_index(op.f("ix_commission_member_upload_id"), table_name="commission_member")
    op.drop_table("commission_member")  # its triggers go with it
    op.drop_index(op.f("ix_benchmark_rate_upload_id"), table_name="benchmark_rate")
    op.drop_table("benchmark_rate")
    op.drop_table("pay_data_upload")
