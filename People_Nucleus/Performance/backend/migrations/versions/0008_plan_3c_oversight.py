"""Plan 3C: oversight (docs/domain_model.md).

- break_glass_grant: break-glass access for investigations (section 12;
  R-08; A-19 to A-22).
- audit_check: one row per run of the scheduled audit-chain check (A-27,
  A-28). Append-only, like the audit log it checks.
- notification.kind gains "break_glass_requested", "break_glass_decided",
  "acceptance_report_ready" (A-29) and "audit_chain_broken" (A-28).

Revision ID: 0008
Revises: 0007
Create Date: 2026-10-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0008"
down_revision: str | Sequence[str] | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'dev_sample')"
)
NEW_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', 'dev_sample')"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "audit_check",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("entries_checked", sa.BigInteger(), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False),
        sa.Column("broken_entry_id", sa.BigInteger(), nullable=True),
        sa.Column("problem", sa.String(length=32), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_audit_check")),
    )
    # The record of checks is append-only too (function from migration 0002).
    op.execute(
        "CREATE TRIGGER audit_check_no_update_delete BEFORE UPDATE OR DELETE ON audit_check "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        "CREATE TRIGGER audit_check_no_truncate BEFORE TRUNCATE ON audit_check "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )
    op.create_table(
        "break_glass_grant",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("requester_person_ref", sa.String(length=64), nullable=False),
        sa.Column("subject_person_ref", sa.String(length=64), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("requested_until", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("decided_by", sa.String(length=64), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_reason", sa.Text(), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ended_by", sa.String(length=64), nullable=True),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("end_reason", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status <> 'approved' OR ends_at IS NOT NULL",
            name=op.f("ck_break_glass_grant_approved_ends"),
        ),
        sa.CheckConstraint(
            "status IN ('requested', 'approved', 'declined', 'ended')",
            name=op.f("ck_break_glass_grant_status"),
        ),
        sa.CheckConstraint(
            "requester_person_ref <> subject_person_ref",
            name=op.f("ck_break_glass_grant_not_self"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_break_glass_grant")),
    )
    op.create_index(
        op.f("ix_break_glass_grant_requester_person_ref"),
        "break_glass_grant",
        ["requester_person_ref", "subject_person_ref"],
        unique=False,
    )
    op.create_index(
        op.f("ix_break_glass_grant_status"), "break_glass_grant", ["status"], unique=False
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "DELETE FROM notification WHERE kind IN ('break_glass_requested', "
        "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken')"
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    op.drop_index(op.f("ix_break_glass_grant_status"), table_name="break_glass_grant")
    op.drop_index(op.f("ix_break_glass_grant_requester_person_ref"), table_name="break_glass_grant")
    op.drop_table("break_glass_grant")
    # Dropping the table drops its triggers.
    op.drop_table("audit_check")
