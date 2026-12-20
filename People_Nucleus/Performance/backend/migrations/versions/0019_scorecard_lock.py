"""Lock, restatement and underpin (plan R2-3B; plain BRD sections 4 and 7;
owner's answers A-128 to A-136 of 26 Oct 2026).

- role_mapping: the group_cfo role, which locks scorecard results and
  approves restatements (A-128, A-131).
- scorecard.locked_at, locked_by: the Group CFO's year-end lock `*`.
- scorecard_actual.based_on_id, restatement_reason: a locked number points
  at the closed one it locks; a restated one at the number it replaces,
  with its reason.
- scorecard_score_version: the locked score and each later version, never
  updated (a trigger refuses UPDATE and TRUNCATE; DELETE stays for the
  development command that clears the browser tests' years).
- scorecard_underpin: the underpin penalty's history, never updated.
- notification kinds scorecard_locked, restatement_waiting,
  restatement_rejected and scorecard_restated (A-135).

Revision ID: 0019
Revises: 0018
Create Date: 2026-10-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0019"
down_revision: str | Sequence[str] | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_ROLES = (
    "role IN ('hrbp', 'rewards', 'finance', 'unit_cxo', 'group_ceo', 'cpo', "
    "'people_committee', 'compliance')"
)
NEW_ROLES = (
    "role IN ('hrbp', 'rewards', 'finance', 'group_cfo', 'unit_cxo', 'group_ceo', 'cpo', "
    "'people_committee', 'compliance')"
)
OLD_KINDS = (
    "kind IN ('kpi_nudge', 'kpi_escalation', 'progress_reminder', 'kpi_given', "
    "'kpi_submitted', 'kpi_agreed', 'kpi_sent_back', 'break_glass_requested', "
    "'break_glass_decided', 'acceptance_report_ready', 'audit_chain_broken', "
    "'feedback_received', 'feedback_requested', 'feedback_request_reminder', "
    "'self_reflection_prompt', 'upward_round_open', 'upward_round_ready', "
    "'check_in_booked', 'check_in_moved', 'summary_sent', 'summary_reminder', "
    "'summary_overdue', 'summary_commented', 'summary_confirmed', 'check_in_nudge', "
    "'results_waiting', 'result_rejected', 'dev_sample')"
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
    "'restatement_rejected', 'scorecard_restated', 'dev_sample')"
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
    op.drop_constraint(op.f("ck_role_mapping_role"), "role_mapping", type_="check")
    op.create_check_constraint(op.f("ck_role_mapping_role"), "role_mapping", NEW_ROLES)

    op.add_column("scorecard", sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("scorecard", sa.Column("locked_by", sa.String(length=64), nullable=True))
    op.create_check_constraint(
        op.f("ck_scorecard_locked"), "scorecard", "(locked_at IS NULL) = (locked_by IS NULL)"
    )

    op.add_column("scorecard_actual", sa.Column("based_on_id", sa.UUID(), nullable=True))
    op.add_column("scorecard_actual", sa.Column("restatement_reason", sa.Text(), nullable=True))
    op.create_foreign_key(
        op.f("fk_scorecard_actual_based_on_id_scorecard_actual"),
        "scorecard_actual",
        "scorecard_actual",
        ["based_on_id"],
        ["id"],
    )
    op.create_check_constraint(
        op.f("ck_scorecard_actual_locked_based_on"),
        "scorecard_actual",
        "tier <> 'locked' OR based_on_id IS NOT NULL",
    )
    op.create_check_constraint(
        op.f("ck_scorecard_actual_restated_based_on"),
        "scorecard_actual",
        "tier <> 'restated' OR (based_on_id IS NOT NULL AND restatement_reason IS NOT NULL)",
    )

    op.create_table(
        "scorecard_score_version",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("scorecard_id", sa.UUID(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("score", sa.Numeric(precision=20, scale=6), nullable=False),
        sa.Column("curve_version", sa.Integer(), nullable=False),
        sa.Column("underpin_penalty", sa.Numeric(precision=9, scale=6), nullable=True),
        sa.Column("final_score", sa.Numeric(precision=20, scale=6), nullable=False),
        sa.Column("lines", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("cause_id", sa.Uuid(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "kind IN ('lock', 'restatement', 'underpin')",
            name=op.f("ck_scorecard_score_version_kind"),
        ),
        sa.CheckConstraint(
            "underpin_penalty >= 0 AND underpin_penalty <= 1",
            name=op.f("ck_scorecard_score_version_underpin"),
        ),
        sa.ForeignKeyConstraint(
            ["curve_version"],
            ["payout_curve.version"],
            name=op.f("fk_scorecard_score_version_curve_version_payout_curve"),
        ),
        sa.ForeignKeyConstraint(
            ["scorecard_id"],
            ["scorecard.id"],
            name=op.f("fk_scorecard_score_version_scorecard_id_scorecard"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_scorecard_score_version")),
        sa.UniqueConstraint(
            "scorecard_id",
            "version_no",
            name=op.f("uq_scorecard_score_version_scorecard_id_version_no"),
        ),
    )
    op.create_index(
        op.f("ix_scorecard_score_version_scorecard_id"),
        "scorecard_score_version",
        ["scorecard_id"],
        unique=False,
    )
    _no_update("scorecard_score_version")

    op.create_table(
        "scorecard_underpin",
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("scorecard_id", sa.UUID(), nullable=False),
        sa.Column("penalty", sa.Numeric(precision=9, scale=6), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("approved_by", sa.Text(), nullable=False),
        sa.Column("approval_reference", sa.Text(), nullable=False),
        sa.Column("entered_by", sa.String(length=64), nullable=False),
        sa.Column(
            "entered_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "penalty >= 0 AND penalty <= 1", name=op.f("ck_scorecard_underpin_penalty")
        ),
        sa.ForeignKeyConstraint(
            ["scorecard_id"],
            ["scorecard.id"],
            name=op.f("fk_scorecard_underpin_scorecard_id_scorecard"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_scorecard_underpin")),
    )
    op.create_index(
        op.f("ix_scorecard_underpin_scorecard_id"),
        "scorecard_underpin",
        ["scorecard_id"],
        unique=False,
    )
    _no_update("scorecard_underpin")

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "DELETE FROM notification WHERE kind IN ('scorecard_locked', 'restatement_waiting', "
        "'restatement_rejected', 'scorecard_restated')"
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    op.drop_index(op.f("ix_scorecard_underpin_scorecard_id"), table_name="scorecard_underpin")
    op.drop_table("scorecard_underpin")  # its triggers go with it
    op.drop_index(
        op.f("ix_scorecard_score_version_scorecard_id"), table_name="scorecard_score_version"
    )
    op.drop_table("scorecard_score_version")

    # Locked and restated numbers cannot stand without what they are based on.
    op.execute("DELETE FROM scorecard_actual WHERE tier IN ('locked', 'restated')")
    op.drop_constraint(
        op.f("ck_scorecard_actual_restated_based_on"), "scorecard_actual", type_="check"
    )
    op.drop_constraint(
        op.f("ck_scorecard_actual_locked_based_on"), "scorecard_actual", type_="check"
    )
    op.drop_constraint(
        op.f("fk_scorecard_actual_based_on_id_scorecard_actual"),
        "scorecard_actual",
        type_="foreignkey",
    )
    op.drop_column("scorecard_actual", "restatement_reason")
    op.drop_column("scorecard_actual", "based_on_id")

    op.drop_constraint(op.f("ck_scorecard_locked"), "scorecard", type_="check")
    op.drop_column("scorecard", "locked_by")
    op.drop_column("scorecard", "locked_at")

    op.execute("DELETE FROM role_mapping WHERE role = 'group_cfo'")
    op.drop_constraint(op.f("ck_role_mapping_role"), "role_mapping", type_="check")
    op.create_check_constraint(op.f("ck_role_mapping_role"), "role_mapping", OLD_ROLES)
