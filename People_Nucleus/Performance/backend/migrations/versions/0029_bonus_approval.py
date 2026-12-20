"""The People Committee's approval of the bonus, restatement runs, the bonus
letter's acknowledgement and the CPO's recovery decisions (plan R3-3C; plain
BRD section 9; Developer BRD 6.9, STI-10 and STI-11 *; owner's answers A-247
to A-249).

- sti_run: mode "restatement" and restates_run_id, the run in force it
  recalculates.
- sti_result: previous_minor and difference_minor, a restatement's
  difference per person.
- sti_approval: a People Committee member approves or rejects a final or
  restatement run, with a reason.
- sti_letter_acknowledgement: the person's acknowledgement of their letter.
- sti_recovery: the CPO's decision about an overpaid amount (D-I).
- notification kinds bonus_awaiting_approval, bonus_decided and
  bonus_letter_released.

The new tables refuse UPDATE and TRUNCATE; DELETE stays for removing a test
plan year, which cascades (as migration 0025).

Revision ID: 0029
Revises: 0028
Create Date: 2026-11-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0029"
down_revision: str | Sequence[str] | None = "0028"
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
    "'salary_review_options_ready', 'salary_review_matrix_approved', 'dev_sample')"
)
NEW_KINDS = OLD_KINDS.replace(
    "'dev_sample')",
    "'bonus_awaiting_approval', 'bonus_decided', 'bonus_letter_released', 'dev_sample')",
)

TABLES = ("sti_approval", "sti_letter_acknowledgement", "sti_recovery")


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


def _run(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["run_id"],
        ["sti_run.id"],
        name=op.f(f"fk_{table}_run_id_sti_run"),
        ondelete="CASCADE",
    )


def upgrade() -> None:
    """Upgrade schema."""
    # Adding columns fires no row trigger; existing rows keep NULL.
    op.execute("ALTER TABLE sti_run DISABLE TRIGGER sti_run_no_update")
    op.alter_column("sti_run", "mode", type_=sa.String(length=16), existing_nullable=False)
    op.execute("ALTER TABLE sti_run ENABLE TRIGGER sti_run_no_update")
    op.add_column("sti_run", sa.Column("restates_run_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        op.f("fk_sti_run_restates_run_id_sti_run"),
        "sti_run",
        "sti_run",
        ["restates_run_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.drop_constraint(op.f("ck_sti_run_mode"), "sti_run", type_="check")
    op.create_check_constraint(
        op.f("ck_sti_run_mode"), "sti_run", "mode IN ('final', 'what_if', 'restatement')"
    )
    op.create_check_constraint(
        op.f("ck_sti_run_restates"),
        "sti_run",
        "(mode = 'restatement') = (restates_run_id IS NOT NULL)",
    )
    op.add_column("sti_result", sa.Column("previous_minor", sa.BigInteger(), nullable=True))
    op.add_column("sti_result", sa.Column("difference_minor", sa.BigInteger(), nullable=True))

    op.create_table(
        "sti_approval",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("decision", sa.String(length=8), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("decided_by"),
        _at("decided_at"),
        sa.CheckConstraint(
            "decision IN ('approved', 'rejected')", name=op.f("ck_sti_approval_decision")
        ),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_sti_approval_reason")),
        _plan_year("sti_approval"),
        _run("sti_approval"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_approval")),
        sa.UniqueConstraint("run_id", name=op.f("uq_sti_approval_run_id")),
    )

    op.create_table(
        "sti_letter_acknowledgement",
        _id(),
        sa.Column("run_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        sa.Column("response", sa.Text(), nullable=True),
        _at("acknowledged_at"),
        _run("sti_letter_acknowledgement"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_letter_acknowledgement")),
        sa.UniqueConstraint(
            "run_id", "person_ref", name=op.f("uq_sti_letter_acknowledgement_run_id_person_ref")
        ),
    )

    op.create_table(
        "sti_recovery",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("run_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("overpaid_minor", sa.BigInteger(), nullable=False),
        sa.Column("decision", sa.String(length=8), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("decided_by"),
        _at("decided_at"),
        sa.CheckConstraint(
            "decision IN ('recover', 'waive')", name=op.f("ck_sti_recovery_decision")
        ),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_sti_recovery_reason")),
        sa.CheckConstraint("currency IN ('PKR', 'USD')", name=op.f("ck_sti_recovery_currency")),
        sa.CheckConstraint("overpaid_minor > 0", name=op.f("ck_sti_recovery_overpaid")),
        _plan_year("sti_recovery"),
        _run("sti_recovery"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_recovery")),
    )
    op.create_index(
        "ix_sti_recovery_run",
        "sti_recovery",
        ["run_id", "person_ref", "decided_at"],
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

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "DELETE FROM notification WHERE kind IN "
        "('bonus_awaiting_approval', 'bonus_decided', 'bonus_letter_released')"
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    # Their triggers go with them.
    op.drop_index("ix_sti_recovery_run", table_name="sti_recovery")
    op.drop_table("sti_recovery")
    op.drop_table("sti_letter_acknowledgement")
    op.drop_table("sti_approval")
    op.drop_column("sti_result", "difference_minor")
    op.drop_column("sti_result", "previous_minor")
    # Restatement runs and their results go; final and what-if runs stay.
    op.execute("DELETE FROM sti_run WHERE mode = 'restatement'")
    op.drop_constraint(op.f("ck_sti_run_restates"), "sti_run", type_="check")
    op.drop_constraint(op.f("ck_sti_run_mode"), "sti_run", type_="check")
    op.create_check_constraint(op.f("ck_sti_run_mode"), "sti_run", "mode IN ('final', 'what_if')")
    op.drop_constraint(op.f("fk_sti_run_restates_run_id_sti_run"), "sti_run", type_="foreignkey")
    op.drop_column("sti_run", "restates_run_id")
    op.execute("ALTER TABLE sti_run DISABLE TRIGGER sti_run_no_update")
    op.alter_column("sti_run", "mode", type_=sa.String(length=8), existing_nullable=False)
    op.execute("ALTER TABLE sti_run ENABLE TRIGGER sti_run_no_update")
