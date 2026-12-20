"""The Calibration Authority Matrix, slice 2: the guardrails (plan R3-2D;
owner's answer A-312 of 12 Nov 2026; the matrix's P1 and 8b to 8d).

- rating_pack_opened: the proposer opened the person's evidence pack before
  proposing (evidence before opinion, P1).
- rating_scrutiny: a version the HRBP covering the person acknowledges (8c).
- rating_concern: the HRBP's concern, carried to the next stage, whose owner
  closes it with a note (8d).
- rating_flag: the Calibration Agent's flags kept as records, each closed by
  a named person or cleared once its facts no longer hold.
- two notification kinds: rating_scrutiny, rating_concern.

Revision ID: 0041
Revises: 0040
Create Date: 2026-11-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0041"
down_revision: str | Sequence[str] | None = "0040"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCRUTINY_REASONS = "'two_points', 'to_or_from_u', 'dist', 'against_evidence', 'long_leave'"
STAGES = "'proposal', 'department', 'unit', 'leadership'"
CONCERN_STAGES = "'department', 'unit', 'leadership', 'lock'"
FLAG_KINDS = "'above_evidence', 'below_evidence', 'repeat', 'override', 'thin_evidence'"
FLAG_STATES = "'open', 'acted_on', 'dismissed', 'cleared'"
COMMENT_MAX = 2000
FLAG_NOTE_MAX = 300
LAST_KINDS = "'ratings_signed_off', 'dev_sample')"
NEW_NOTICES = ("rating_scrutiny", "rating_concern")
NEW_TABLES = ("rating_flag", "rating_concern", "rating_scrutiny", "rating_pack_opened")


# The notification kinds' check as migration 0040 left it.
KINDS_0039 = (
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
    "'payroll_file_waiting', 'payroll_file_checked', 'plan_year_ready_to_close', "
    "'plan_year_closed', 'pay_dispute_raised', 'pay_dispute_checked', "
    "'pay_dispute_decided', 'pay_dispute_escalated', 'pay_dispute_closed', "
    "'pay_correction_waiting', 'pay_correction_decided', 'committee_pack_made', "
    "'dev_sample')"
)
NOTICES_0040 = (
    "rating_department_calibrated",
    "rating_consultation",
    "rating_consultation_answered",
    "rating_sent_back",
    "rating_adjustment_proposed",
    "rating_adjustment_referred",
    "rating_adjustment_decided",
    "ratings_signed_off",
)
BEFORE_KINDS = KINDS_0039.replace(
    "'dev_sample')", ", ".join(f"'{k}'" for k in NOTICES_0040) + ", 'dev_sample')"
)


def _kinds_now() -> str:
    return BEFORE_KINDS


def _id() -> sa.Column:
    return sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False)


def _at(name: str, clock: bool = False, nullable: bool = False) -> sa.Column:
    if nullable:
        return sa.Column(name, sa.DateTime(timezone=True), nullable=True)
    default = "clock_timestamp()" if clock else "now()"
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.text(default), nullable=False
    )


def _ref(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.String(length=64), nullable=nullable)


def _rating(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["rating_id"], ["rating.id"], name=op.f(f"fk_{table}_rating_id_rating"), ondelete="CASCADE"
    )


def _refuse(table: str, events: str | None) -> None:
    """Refuse the row events, if any, and TRUNCATE (migration 0002's function)."""
    if events:
        op.execute(
            f"CREATE TRIGGER {table}_no_update BEFORE {events} ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
        )
    op.execute(
        f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )


def upgrade() -> None:
    op.create_table(
        "rating_pack_opened",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("person_ref"),
        _ref("opened_by"),
        _at("opened_at"),
        sa.ForeignKeyConstraint(
            ["plan_year"],
            ["plan_year.year"],
            name=op.f("fk_rating_pack_opened_plan_year_plan_year"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_pack_opened")),
        sa.UniqueConstraint(
            "plan_year",
            "person_ref",
            "opened_by",
            name=op.f("uq_rating_pack_opened_plan_year_person_ref_opened_by"),
        ),
    )

    op.create_table(
        "rating_scrutiny",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        sa.Column("version_id", sa.UUID(), nullable=False),
        sa.Column("reasons", postgresql.ARRAY(sa.String(length=32)), nullable=False),
        _at("raised_at"),
        _ref("acknowledged_by", nullable=True),
        _at("acknowledged_at", nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.CheckConstraint(
            f"cardinality(reasons) > 0 AND reasons <@ ARRAY[{SCRUTINY_REASONS}]::varchar[]",
            name=op.f("ck_rating_scrutiny_reasons"),
        ),
        sa.CheckConstraint(
            "(acknowledged_by IS NULL) = (acknowledged_at IS NULL)",
            name=op.f("ck_rating_scrutiny_acknowledged"),
        ),
        sa.CheckConstraint(
            "comment IS NULL OR (acknowledged_at IS NOT NULL AND btrim(comment) <> '' "
            f"AND length(comment) <= {COMMENT_MAX})",
            name=op.f("ck_rating_scrutiny_comment"),
        ),
        _rating("rating_scrutiny"),
        sa.ForeignKeyConstraint(
            ["version_id"],
            ["rating_version.id"],
            name=op.f("fk_rating_scrutiny_version_id_rating_version"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_scrutiny")),
        sa.UniqueConstraint("version_id", name=op.f("uq_rating_scrutiny_version_id")),
    )
    op.create_index(
        op.f("ix_rating_scrutiny_rating_id"), "rating_scrutiny", ["rating_id"], unique=False
    )

    op.create_table(
        "rating_concern",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        _ref("raised_by"),
        _at("raised_at", clock=True),
        sa.Column("raised_at_stage", sa.String(length=16), nullable=False),
        sa.Column("for_stage", sa.String(length=16), nullable=False),
        sa.Column("concern", sa.Text(), nullable=False),
        _ref("closed_by", nullable=True),
        _at("closed_at", nullable=True),
        sa.Column("close_note", sa.Text(), nullable=True),
        sa.CheckConstraint(
            f"raised_at_stage IN ({STAGES})", name=op.f("ck_rating_concern_raised_at_stage")
        ),
        sa.CheckConstraint(
            f"for_stage IN ({CONCERN_STAGES})", name=op.f("ck_rating_concern_for_stage")
        ),
        sa.CheckConstraint(
            f"btrim(concern) <> '' AND length(concern) <= {COMMENT_MAX}",
            name=op.f("ck_rating_concern_concern"),
        ),
        sa.CheckConstraint(
            "(closed_by IS NULL) = (closed_at IS NULL) AND (closed_by IS NULL) = "
            "(close_note IS NULL)",
            name=op.f("ck_rating_concern_closed"),
        ),
        sa.CheckConstraint(
            "close_note IS NULL OR (btrim(close_note) <> '' AND length(close_note) <= "
            f"{COMMENT_MAX})",
            name=op.f("ck_rating_concern_close_note"),
        ),
        _rating("rating_concern"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_concern")),
    )
    op.create_index(
        op.f("ix_rating_concern_rating_id"), "rating_concern", ["rating_id"], unique=False
    )

    op.create_table(
        "rating_flag",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("words", sa.Text(), nullable=False),
        sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("fingerprint", sa.String(length=64), nullable=False),
        sa.Column("stage", sa.String(length=16), nullable=False),
        _at("raised_at", clock=True),
        sa.Column("status", sa.String(length=16), server_default=sa.text("'open'"), nullable=False),
        _ref("closed_by", nullable=True),
        _at("closed_at", nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.CheckConstraint(f"kind IN ({FLAG_KINDS})", name=op.f("ck_rating_flag_kind")),
        sa.CheckConstraint(f"status IN ({FLAG_STATES})", name=op.f("ck_rating_flag_status")),
        sa.CheckConstraint(f"stage IN ({STAGES})", name=op.f("ck_rating_flag_stage")),
        sa.CheckConstraint(
            "(status = 'open') = (closed_at IS NULL) AND "
            "(status IN ('acted_on', 'dismissed')) = (closed_by IS NOT NULL) AND "
            "(closed_by IS NULL) = (note IS NULL)",
            name=op.f("ck_rating_flag_closed"),
        ),
        sa.CheckConstraint(
            f"note IS NULL OR (btrim(note) <> '' AND length(note) <= {FLAG_NOTE_MAX})",
            name=op.f("ck_rating_flag_note"),
        ),
        _rating("rating_flag"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_flag")),
    )
    op.create_index(
        op.f("ix_rating_flag_rating_id"), "rating_flag", ["rating_id", "kind"], unique=False
    )
    op.create_index(
        "uq_rating_flag_open",
        "rating_flag",
        ["rating_id", "kind"],
        unique=True,
        postgresql_where=sa.text("status = 'open'"),
    )

    # Kept as written: an opening is never changed; an acknowledgement, a
    # concern and a flag are each closed once, so those refuse only TRUNCATE.
    _refuse("rating_pack_opened", "UPDATE")
    _refuse("rating_scrutiny", None)
    _refuse("rating_concern", None)
    _refuse("rating_flag", None)

    kinds = _kinds_now()
    new_kinds = kinds.replace(
        LAST_KINDS,
        "'ratings_signed_off', " + ", ".join(f"'{k}'" for k in NEW_NOTICES) + ", 'dev_sample')",
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", new_kinds)


def downgrade() -> None:
    """Downgrade schema. Removes the four tables and the two notices."""
    kinds = ", ".join(f"'{k}'" for k in NEW_NOTICES)
    op.execute(f"DELETE FROM notification WHERE kind IN ({kinds})")  # noqa: S608 (constants)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", _kinds_now())
    for table in NEW_TABLES:
        op.drop_table(table)  # its triggers and indexes go with it
