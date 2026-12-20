"""The Calibration Authority Matrix, slice 1: stages and rights (plan R3-2D;
owner's answers A-312 to A-318 of 12 Nov 2026).

- rating.status gains dept_calibrated (S2, the HOD), between proposed and
  unit_calibrated (A-313).
- rating_version.step gains department and adjust; rating_version gains
  reason_code, one of the matrix's fixed codes (A-316). Rows given before
  this migration keep no code.
- rating_department_calibration: the HOD's approval of their department.
- rating_send_back: a rating returned to the stage below, with a comment.
- rating_consultation: the manager's answer on an HOD's change to their team.
- rating_adjustment: the CPO's proposed change at the leadership table, the
  unit CXO's answer and the Group CEO's ruling (A-314).
- role_mapping.role gains hod: an L4 position that heads a department
  (every L5 does by grade, A-315).
- eight notification kinds.

The removed run-time setting rating_curve_hard_rule (A-318) needs nothing
here: stored settings are read by key, and its rows stay as history.

Revision ID: 0040
Revises: 0039
Create Date: 2026-11-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0040"
down_revision: str | Sequence[str] | None = "0039"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_STATUS = "status IN ('proposed', 'unit_calibrated', 'elt_calibrated', 'locked', 'acknowledged')"
NEW_STATUS = (
    "status IN ('proposed', 'dept_calibrated', 'unit_calibrated', 'elt_calibrated', "
    "'locked', 'acknowledged')"
)
OLD_STEPS = "step IN ('proposal', 'skip_level', 'unit', 'elt', 'dispute', 'escalation')"
NEW_STEPS = (
    "step IN ('proposal', 'skip_level', 'department', 'unit', 'elt', 'adjust', 'dispute', "
    "'escalation')"
)
REASON_CODES = (
    "'EVID-KPI', 'EVID-HOW', 'EVID-NEW', 'CONSIST', 'DIST', 'SCOPE', 'PROTECT', 'SENDBACK'"
)
CHANGE_CODES = "'EVID-KPI', 'EVID-HOW', 'EVID-NEW', 'CONSIST', 'DIST', 'SCOPE'"
OLD_ROLES = (
    "role IN ('hrbp', 'rewards', 'finance', 'group_cfo', 'unit_cxo', 'group_ceo', 'cpo', "
    "'people_committee', 'compliance')"
)
NEW_ROLES = (
    "role IN ('hrbp', 'rewards', 'finance', 'group_cfo', 'unit_cxo', 'group_ceo', 'cpo', "
    "'people_committee', 'compliance', 'hod')"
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
NEW_NOTICES = (
    "rating_department_calibrated",
    "rating_consultation",
    "rating_consultation_answered",
    "rating_sent_back",
    "rating_adjustment_proposed",
    "rating_adjustment_referred",
    "rating_adjustment_decided",
    "ratings_signed_off",
)
NEW_KINDS = OLD_KINDS.replace(
    "'dev_sample')", ", ".join(f"'{k}'" for k in NEW_NOTICES) + ", 'dev_sample')"
)
NEW_TABLES = (
    "rating_adjustment",
    "rating_consultation",
    "rating_send_back",
    "rating_department_calibration",
)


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
    """Upgrade schema."""
    op.drop_constraint(op.f("ck_rating_status"), "rating", type_="check")
    op.create_check_constraint(op.f("ck_rating_status"), "rating", NEW_STATUS)
    op.drop_constraint(op.f("ck_rating_version_step"), "rating_version", type_="check")
    op.create_check_constraint(op.f("ck_rating_version_step"), "rating_version", NEW_STEPS)
    op.add_column("rating_version", sa.Column("reason_code", sa.String(length=16), nullable=True))
    op.create_check_constraint(
        op.f("ck_rating_version_reason_code"),
        "rating_version",
        f"reason_code IS NULL OR reason_code IN ({REASON_CODES})",
    )

    op.create_table(
        "rating_department_calibration",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("hod_person_ref"),
        sa.Column("people", sa.Integer(), nullable=False),
        _ref("marked_by"),
        _at("marked_at", clock=True),
        sa.ForeignKeyConstraint(
            ["plan_year"],
            ["plan_year.year"],
            name=op.f("fk_rating_department_calibration_plan_year_plan_year"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_department_calibration")),
    )
    op.create_index(
        op.f("ix_rating_department_calibration_plan_year"),
        "rating_department_calibration",
        ["plan_year", "hod_person_ref"],
        unique=False,
    )

    op.create_table(
        "rating_send_back",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        sa.Column("from_status", sa.String(length=16), nullable=False),
        sa.Column("to_stage", sa.String(length=16), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        _ref("sent_by"),
        _at("sent_at", clock=True),
        sa.CheckConstraint(
            "to_stage IN ('proposal', 'department', 'unit')",
            name=op.f("ck_rating_send_back_to_stage"),
        ),
        sa.CheckConstraint("btrim(comment) <> ''", name=op.f("ck_rating_send_back_comment")),
        _rating("rating_send_back"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_send_back")),
    )
    op.create_index(
        op.f("ix_rating_send_back_rating_id"),
        "rating_send_back",
        ["rating_id", "sent_at"],
        unique=False,
    )

    op.create_table(
        "rating_consultation",
        _id(),
        sa.Column("version_id", sa.UUID(), nullable=False),
        _ref("manager_person_ref"),
        _at("asked_at"),
        sa.Column("answer", sa.String(length=16), nullable=True),
        sa.Column("comment", sa.Text(), nullable=True),
        _at("answered_at", nullable=True),
        sa.CheckConstraint(
            "answer IS NULL OR answer IN ('agree', 'disagree')",
            name=op.f("ck_rating_consultation_answer"),
        ),
        sa.CheckConstraint(
            "(answer IS NULL) = (answered_at IS NULL)", name=op.f("ck_rating_consultation_answered")
        ),
        sa.CheckConstraint(
            "comment IS NULL OR (btrim(comment) <> '' AND length(comment) <= 2000)",
            name=op.f("ck_rating_consultation_comment"),
        ),
        sa.ForeignKeyConstraint(
            ["version_id"],
            ["rating_version.id"],
            name=op.f("fk_rating_consultation_version_id_rating_version"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_consultation")),
        sa.UniqueConstraint("version_id", name=op.f("uq_rating_consultation_version_id")),
    )
    op.create_index(
        op.f("ix_rating_consultation_manager_person_ref"),
        "rating_consultation",
        ["manager_person_ref"],
        unique=False,
    )

    op.create_table(
        "rating_adjustment",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        sa.Column("status", sa.String(length=16), server_default="open", nullable=False),
        sa.Column("against_version_no", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=2), nullable=False),
        sa.Column("reason_code", sa.String(length=16), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        _ref("proposed_by"),
        _at("proposed_at"),
        _ref("cxo_person_ref", nullable=True),
        sa.Column("cxo_comment", sa.Text(), nullable=True),
        _at("cxo_answered_at", nullable=True),
        _ref("ruled_by", nullable=True),
        sa.Column("ruling_comment", sa.Text(), nullable=True),
        _at("ruled_at", nullable=True),
        _at("withdrawn_at", nullable=True),
        sa.Column("version_id", sa.UUID(), nullable=True),
        sa.CheckConstraint(
            "status IN ('open', 'referred', 'agreed', 'upheld', 'declined', 'withdrawn')",
            name=op.f("ck_rating_adjustment_status"),
        ),
        sa.CheckConstraint(
            "code IN ('EE', 'ME', 'NI', 'U')", name=op.f("ck_rating_adjustment_code")
        ),
        sa.CheckConstraint(
            f"reason_code IN ({CHANGE_CODES})", name=op.f("ck_rating_adjustment_reason_code")
        ),
        sa.CheckConstraint("btrim(comment) <> ''", name=op.f("ck_rating_adjustment_comment")),
        sa.CheckConstraint(
            "cxo_comment IS NULL OR cxo_answered_at IS NOT NULL",
            name=op.f("ck_rating_adjustment_cxo_answer"),
        ),
        sa.CheckConstraint(
            "(ruled_by IS NULL) = (ruled_at IS NULL) AND (ruled_by IS NULL) = "
            "(ruling_comment IS NULL)",
            name=op.f("ck_rating_adjustment_ruling"),
        ),
        sa.CheckConstraint(
            "(status IN ('agreed', 'upheld')) = (version_id IS NOT NULL)",
            name=op.f("ck_rating_adjustment_version"),
        ),
        _rating("rating_adjustment"),
        sa.ForeignKeyConstraint(
            ["version_id"],
            ["rating_version.id"],
            name=op.f("fk_rating_adjustment_version_id_rating_version"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_adjustment")),
    )
    op.create_index(
        op.f("ix_rating_adjustment_rating_id"),
        "rating_adjustment",
        ["rating_id", "proposed_at"],
        unique=False,
    )

    # Kept as written: an approval, a return and a version's consultation are
    # never changed; a consultation is answered once and a proposal moves
    # through its states, so those two refuse only TRUNCATE.
    _refuse("rating_department_calibration", "UPDATE")
    _refuse("rating_send_back", "UPDATE")
    _refuse("rating_consultation", None)
    _refuse("rating_adjustment", None)

    op.drop_constraint(op.f("ck_role_mapping_role"), "role_mapping", type_="check")
    op.create_check_constraint(op.f("ck_role_mapping_role"), "role_mapping", NEW_ROLES)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema. Removes the new tables and notices, the HOD role
    mappings, the reason codes, and every rating version and status the old
    steps did not have: ratings at department calibrated go back to proposed,
    versions of the new steps are deleted with their ratings' later moves."""
    kinds = ", ".join(f"'{k}'" for k in NEW_NOTICES)
    op.execute(f"DELETE FROM notification WHERE kind IN ({kinds})")  # noqa: S608 (constants)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    op.execute("DELETE FROM role_mapping WHERE role = 'hod'")
    op.drop_constraint(op.f("ck_role_mapping_role"), "role_mapping", type_="check")
    op.create_check_constraint(op.f("ck_role_mapping_role"), "role_mapping", OLD_ROLES)

    for table in NEW_TABLES:
        op.drop_table(table)  # its triggers and indexes go with it

    # rating_version refuses UPDATE and DELETE row by row: lift that while the
    # rows of the new steps go, then put it back.
    op.execute("ALTER TABLE rating_version DISABLE TRIGGER USER")
    op.execute("DELETE FROM rating_version WHERE step IN ('department', 'adjust')")
    op.execute("ALTER TABLE rating_version ENABLE TRIGGER USER")
    op.execute("UPDATE rating SET status = 'proposed' WHERE status = 'dept_calibrated'")

    op.drop_constraint(op.f("ck_rating_version_reason_code"), "rating_version", type_="check")
    op.drop_column("rating_version", "reason_code")
    op.drop_constraint(op.f("ck_rating_version_step"), "rating_version", type_="check")
    op.create_check_constraint(op.f("ck_rating_version_step"), "rating_version", OLD_STEPS)
    op.drop_constraint(op.f("ck_rating_status"), "rating", type_="check")
    op.create_check_constraint(op.f("ck_rating_status"), "rating", OLD_STATUS)
