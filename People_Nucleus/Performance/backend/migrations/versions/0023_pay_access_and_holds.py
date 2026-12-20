"""Pay access and holds (plan R3-1B; plain BRD sections 4, 9 and 12; owner's
answers A-174 to A-188 of 28 Oct 2026).

- pay_hold: Compliance's hold on a person's bonus, increment or both
  (A-182, A-183). Lifting fills in who, when and why once; a hold is never
  deleted (a trigger refuses DELETE and TRUNCATE).
- pay_release_date: the CPO's ratings and pay release dates of a plan year
  (A-179); never updated (a trigger refuses UPDATE and TRUNCATE; DELETE
  stays for removing a test plan year, which cascades).
- break_glass_grant.opens: what a grant opens, goals, ratings or pay
  (A-185); grants made before this open goals only.
- notification kinds pay_hold_raised and pay_hold_lifted (A-184).

Salaries stay in the people source (A-175): nothing here holds one.

Revision ID: 0023
Revises: 0022
Create Date: 2026-10-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0023"
down_revision: str | Sequence[str] | None = "0022"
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
    "'pay_data_rejected', 'dev_sample')"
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
    "'pay_data_rejected', 'pay_hold_raised', 'pay_hold_lifted', 'dev_sample')"
)
OPENS = "cardinality(opens) >= 1 AND opens <@ ARRAY['goals', 'ratings', 'pay']::text[]"


def _refuse(table: str, events: str, name: str) -> None:
    """Refuse the row events and TRUNCATE (migration 0002's function)."""
    op.execute(
        f"CREATE TRIGGER {table}_{name} BEFORE {events} ON {table} "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "pay_hold",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("person_ref", sa.String(length=64), nullable=False),
        sa.Column("hold_type", sa.String(length=16), nullable=False),
        sa.Column("applies_to", sa.String(length=16), nullable=False),
        sa.Column("case_reference", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), server_default="raised", nullable=False),
        sa.Column("raised_by", sa.String(length=64), nullable=False),
        sa.Column(
            "raised_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("lifted_by", sa.String(length=64), nullable=True),
        sa.Column("lifted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lift_reason", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "(status = 'lifted') = (lifted_by IS NOT NULL AND lifted_at IS NOT NULL "
            "AND btrim(coalesce(lift_reason, '')) <> '')",
            name=op.f("ck_pay_hold_lifted"),
        ),
        sa.CheckConstraint(
            "applies_to IN ('bonus', 'increment', 'both')", name=op.f("ck_pay_hold_applies_to")
        ),
        sa.CheckConstraint(
            "btrim(case_reference) <> '' AND btrim(reason) <> ''", name=op.f("ck_pay_hold_filled")
        ),
        sa.CheckConstraint(
            "hold_type IN ('compliance', 'disciplinary', 'other')",
            name=op.f("ck_pay_hold_hold_type"),
        ),
        sa.CheckConstraint("status IN ('raised', 'lifted')", name=op.f("ck_pay_hold_status")),
        sa.CheckConstraint("raised_by <> person_ref", name=op.f("ck_pay_hold_not_self")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_hold")),
    )
    op.create_index(
        op.f("ix_pay_hold_person_ref"), "pay_hold", ["person_ref", "status"], unique=False
    )
    _refuse("pay_hold", "DELETE", "no_delete")

    op.create_table(
        "pay_release_date",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("plan_year_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("release_on", sa.Date(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("set_by", sa.String(length=64), nullable=False),
        sa.Column(
            "set_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_pay_release_date_reason")),
        sa.CheckConstraint("kind IN ('ratings', 'pay')", name=op.f("ck_pay_release_date_kind")),
        sa.ForeignKeyConstraint(
            ["plan_year_id"],
            ["plan_year.id"],
            name=op.f("fk_pay_release_date_plan_year_id_plan_year"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_release_date")),
    )
    op.create_index(
        op.f("ix_pay_release_date_plan_year_id"),
        "pay_release_date",
        ["plan_year_id", "kind"],
        unique=False,
    )
    _refuse("pay_release_date", "UPDATE", "no_update")

    op.add_column(
        "break_glass_grant",
        sa.Column(
            "opens",
            postgresql.ARRAY(sa.Text()),
            server_default=sa.text("ARRAY['goals']::text[]"),
            nullable=False,
        ),
    )
    op.create_check_constraint(op.f("ck_break_glass_grant_opens"), "break_glass_grant", OPENS)

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM notification WHERE kind IN ('pay_hold_raised', 'pay_hold_lifted')")
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    op.drop_constraint(op.f("ck_break_glass_grant_opens"), "break_glass_grant", type_="check")
    op.drop_column("break_glass_grant", "opens")

    op.drop_index(op.f("ix_pay_release_date_plan_year_id"), table_name="pay_release_date")
    op.drop_table("pay_release_date")  # its triggers go with it
    op.drop_index(op.f("ix_pay_hold_person_ref"), table_name="pay_hold")
    op.drop_table("pay_hold")
