"""The payroll file and its reconciliation (plan R3-5A; plain BRD section 9;
Developer BRD 6.10, 6.9 and TST-20 *; owner's answers A-270 to A-281 of
6 Nov 2026).

- payroll_file, payroll_line, payroll_file_check, payroll_return,
  payroll_break, payroll_break_explanation: refuse UPDATE and TRUNCATE;
  DELETE stays for removing a test plan year, which cascades.
- plan_year.closed_by and closed_at: the CPO closes a year once everyone is
  paid and every file is reconciled (A-273, A-281).
- notification kinds payroll_file_waiting, payroll_file_checked,
  plan_year_ready_to_close, plan_year_closed.

Revision ID: 0032
Revises: 0031
Create Date: 2026-11-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0032"
down_revision: str | Sequence[str] | None = "0031"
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
    "'dev_sample')"
)
NEW_NOTICES = (
    "payroll_file_waiting",
    "payroll_file_checked",
    "plan_year_ready_to_close",
    "plan_year_closed",
)
NEW_KINDS = OLD_KINDS.replace(
    "'dev_sample')", ", ".join(f"'{k}'" for k in NEW_NOTICES) + ", 'dev_sample')"
)
# In the order they are created; dropped in reverse.
TABLES = (
    "payroll_file",
    "payroll_line",
    "payroll_file_check",
    "payroll_return",
    "payroll_break",
    "payroll_break_explanation",
)


def _id() -> sa.Column:
    return sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False)


def _clock(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=sa.text("clock_timestamp()"),
        nullable=False,
    )


def _ref(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.String(length=64), nullable=nullable)


def _money(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.BigInteger(), nullable=nullable)


def _fk(column: str, table: str, target: str, cascade: bool = True) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        [column],
        [target],
        name=op.f(f"fk_{table}_{column}_{target.split('.')[0]}"),
        ondelete="CASCADE" if cascade else None,
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("plan_year", _ref("closed_by", nullable=True))
    op.add_column("plan_year", sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "payroll_file",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("element", sa.String(length=16), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("file_no", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("source", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("approvals", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("headcount", sa.Integer(), nullable=False),
        _money("total_minor"),
        sa.Column("lines_sha256", sa.String(length=64), nullable=False),
        _ref("made_by"),
        _clock("made_at"),
        sa.CheckConstraint(
            "element IN ('bonus', 'merit', 'promotion')", name=op.f("ck_payroll_file_element")
        ),
        sa.CheckConstraint(
            "kind IN ('main', 'supplementary', 'restatement')", name=op.f("ck_payroll_file_kind")
        ),
        sa.CheckConstraint("currency IN ('PKR', 'USD')", name=op.f("ck_payroll_file_currency")),
        sa.CheckConstraint("headcount > 0", name=op.f("ck_payroll_file_headcount")),
        _fk("plan_year", "payroll_file", "plan_year.year"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_payroll_file")),
        sa.UniqueConstraint(
            "plan_year",
            "element",
            "currency",
            "file_no",
            name=op.f("uq_payroll_file_plan_year_element_currency_file_no"),
        ),
    )

    op.create_table(
        "payroll_line",
        _id(),
        sa.Column("file_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        sa.Column("basis", sa.String(length=16), nullable=False),
        _money("amount_minor"),
        sa.Column("effective_on", sa.Date(), nullable=True),
        _money("old_base_minor", nullable=True),
        _money("new_base_minor", nullable=True),
        sa.Column("calculation_id", sa.UUID(), nullable=True),
        sa.CheckConstraint(
            "basis IN ('payment', 'top_up', 'recovery')", name=op.f("ck_payroll_line_basis")
        ),
        sa.CheckConstraint("amount_minor <> 0", name=op.f("ck_payroll_line_amount")),
        sa.CheckConstraint(
            "(basis = 'recovery') = (amount_minor < 0)",
            name=op.f("ck_payroll_line_recovery_negative"),
        ),
        _fk("file_id", "payroll_line", "payroll_file.id"),
        _fk("calculation_id", "payroll_line", "calculation.id", cascade=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_payroll_line")),
        sa.UniqueConstraint(
            "file_id", "person_ref", name=op.f("uq_payroll_line_file_id_person_ref")
        ),
    )
    op.create_index("ix_payroll_line_person", "payroll_line", ["person_ref"])

    op.create_table(
        "payroll_file_check",
        _id(),
        sa.Column("file_id", sa.UUID(), nullable=False),
        sa.Column("decision", sa.String(length=8), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        _ref("checked_by"),
        _clock("checked_at"),
        sa.CheckConstraint(
            "decision IN ('approved', 'rejected')", name=op.f("ck_payroll_file_check_decision")
        ),
        sa.CheckConstraint(
            "decision <> 'rejected' OR (reason IS NOT NULL AND btrim(reason) <> '')",
            name=op.f("ck_payroll_file_check_rejected_reason"),
        ),
        _fk("file_id", "payroll_file_check", "payroll_file.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_payroll_file_check")),
        sa.UniqueConstraint("file_id", name=op.f("uq_payroll_file_check_file_id")),
    )

    op.create_table(
        "payroll_return",
        _id(),
        sa.Column("file_id", sa.UUID(), nullable=False),
        sa.Column("return_no", sa.Integer(), nullable=False),
        sa.Column("file_name", sa.Text(), nullable=False),
        sa.Column("file_sha256", sa.String(length=64), nullable=False),
        sa.Column("rows", sa.Integer(), nullable=False),
        sa.Column("matched", sa.Integer(), nullable=False),
        _money("paid_minor"),
        _ref("uploaded_by"),
        _clock("uploaded_at"),
        _fk("file_id", "payroll_return", "payroll_file.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_payroll_return")),
        sa.UniqueConstraint(
            "file_id", "return_no", name=op.f("uq_payroll_return_file_id_return_no")
        ),
    )

    op.create_table(
        "payroll_break",
        _id(),
        sa.Column("return_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        sa.Column("kind", sa.String(length=16), nullable=False),
        _money("expected_minor", nullable=True),
        _money("paid_minor", nullable=True),
        sa.Column("paid_on", sa.Date(), nullable=True),
        sa.CheckConstraint(
            "kind IN ('missing', 'extra', 'amount_differs')", name=op.f("ck_payroll_break_kind")
        ),
        _fk("return_id", "payroll_break", "payroll_return.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_payroll_break")),
        sa.UniqueConstraint(
            "return_id", "person_ref", name=op.f("uq_payroll_break_return_id_person_ref")
        ),
    )

    op.create_table(
        "payroll_break_explanation",
        _id(),
        sa.Column("break_id", sa.UUID(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("explained_by"),
        _clock("explained_at"),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_payroll_break_explanation_reason")),
        _fk("break_id", "payroll_break_explanation", "payroll_break.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_payroll_break_explanation")),
        sa.UniqueConstraint("break_id", name=op.f("uq_payroll_break_explanation_break_id")),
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

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema. Removes every payroll file, return and explanation;
    a closed plan year goes back to approved."""
    kinds = ", ".join(f"'{k}'" for k in NEW_NOTICES)
    op.execute(f"DELETE FROM notification WHERE kind IN ({kinds})")  # noqa: S608 (constants)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    # Their triggers go with them.
    op.drop_index("ix_payroll_line_person", table_name="payroll_line")
    for table in reversed(TABLES):
        op.drop_table(table)

    op.execute("UPDATE plan_year SET status = 'approved' WHERE status = 'closed'")
    op.drop_column("plan_year", "closed_at")
    op.drop_column("plan_year", "closed_by")
