"""Ratings (plan R3-2A; plain BRD sections 4, 8 and 12; owner's answers A-189
to A-200 of 29 Oct 2026).

- rating: one person's rating of a plan year and its stage (RATING_MACHINE).
- rating_version: every rating given, with its reason, step and the "what"
  score's calculation (A-190); never updated.
- rating_kpi_level, rating_assessment, rating_exclusion: a qualitative KPI's
  level, the "how" (A-191) and "not rated this year" (A-193); never updated,
  each change a new row.
- rating_unit_calibration, rating_year_step: the unit marks, the ELT mark and
  the one lock a year (A-195; a unique index allows one lock); never updated.
- rating_acknowledgement (A-196): never updated.
- rating_dispute (A-197), rating_handover (A-198): updated as they move.
- rating_leave (A-199): withdrawn, never deleted (a trigger refuses DELETE).
- plan_rule_version kind manifesto_criteria (A-191).
- notification kinds for the steps (A-195 to A-198).

Every table but rating_leave belongs to a plan year: DELETE stays for removing
a test plan year, which cascades (as migration 0023). TRUNCATE is refused on
every table.

Revision ID: 0024
Revises: 0023
Create Date: 2026-10-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0024"
down_revision: str | Sequence[str] | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_RULE_KINDS = (
    "kind IN ('rating_scale', 'sti_tiers', 'sti_mix', 'payout_curve', 'matrix_design', "
    "'budgets', 'rounding')"
)
NEW_RULE_KINDS = (
    "kind IN ('rating_scale', 'sti_tiers', 'sti_mix', 'payout_curve', 'matrix_design', "
    "'budgets', 'rounding', 'manifesto_criteria')"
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
    "'pay_data_rejected', 'pay_hold_raised', 'pay_hold_lifted', 'dev_sample')"
)
RATING_KINDS = (
    "'rating_unit_calibrated', 'ratings_locked', 'rating_released', "
    "'rating_dispute_raised', 'rating_dispute_decided', 'rating_dispute_escalated', "
    "'rating_dispute_closed', 'rating_handover_asked'"
)
NEW_KINDS = OLD_KINDS.replace("'dev_sample')", f"{RATING_KINDS}, 'dev_sample')")

NEVER_UPDATED = (
    "rating_version",
    "rating_kpi_level",
    "rating_assessment",
    "rating_exclusion",
    "rating_unit_calibration",
    "rating_year_step",
    "rating_acknowledgement",
)
UPDATED = ("rating", "rating_dispute", "rating_handover")


def _refuse(table: str, events: str | None, name: str | None) -> None:
    """Refuse the row events, if any, and TRUNCATE (migration 0002's function)."""
    if events:
        op.execute(
            f"CREATE TRIGGER {table}_{name} BEFORE {events} ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
        )
    op.execute(
        f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )


def _plan_year(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["plan_year"],
        ["plan_year.year"],
        name=op.f(f"fk_{table}_plan_year_plan_year"),
        ondelete="CASCADE",
    )


def _rating(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["rating_id"], ["rating.id"], name=op.f(f"fk_{table}_rating_id_rating"), ondelete="CASCADE"
    )


def _id() -> sa.Column:
    return sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False)


def _at(name: str, clock: bool = False) -> sa.Column:
    default = "clock_timestamp()" if clock else "now()"
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.text(default), nullable=False
    )


def _ref(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.String(length=64), nullable=nullable)


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "rating",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("person_ref"),
        sa.Column("status", sa.String(length=16), server_default="proposed", nullable=False),
        sa.Column("locked_what_calculation_id", sa.UUID(), nullable=True),
        _at("created_at"),
        sa.CheckConstraint(
            "status IN ('proposed', 'unit_calibrated', 'elt_calibrated', 'locked', 'acknowledged')",
            name=op.f("ck_rating_status"),
        ),
        sa.ForeignKeyConstraint(
            ["locked_what_calculation_id"],
            ["calculation.id"],
            name=op.f("fk_rating_locked_what_calculation_id_calculation"),
        ),
        _plan_year("rating"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating")),
        sa.UniqueConstraint("plan_year", "person_ref", name=op.f("uq_rating_plan_year_person_ref")),
    )

    op.create_table(
        "rating_version",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=2), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("step", sa.String(length=16), nullable=False),
        sa.Column("what_calculation_id", sa.UUID(), nullable=True),
        _ref("changed_by"),
        _at("changed_at", clock=True),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_rating_version_reason")),
        sa.CheckConstraint("code IN ('EE', 'ME', 'NI', 'U')", name=op.f("ck_rating_version_code")),
        sa.CheckConstraint(
            "step IN ('proposal', 'skip_level', 'unit', 'elt', 'dispute', 'escalation')",
            name=op.f("ck_rating_version_step"),
        ),
        _rating("rating_version"),
        sa.ForeignKeyConstraint(
            ["what_calculation_id"],
            ["calculation.id"],
            name=op.f("fk_rating_version_what_calculation_id_calculation"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_version")),
        sa.UniqueConstraint(
            "rating_id", "version_no", name=op.f("uq_rating_version_rating_id_version_no")
        ),
    )

    op.create_table(
        "rating_kpi_level",
        _id(),
        sa.Column("kpi_id", sa.UUID(), nullable=False),
        sa.Column("level", sa.String(length=16), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("set_by"),
        _at("set_at", clock=True),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_rating_kpi_level_reason")),
        sa.CheckConstraint(
            "level IN ('below_threshold', 'threshold', 'target', 'stretch')",
            name=op.f("ck_rating_kpi_level_level"),
        ),
        sa.ForeignKeyConstraint(
            ["kpi_id"], ["kpi.id"], name=op.f("fk_rating_kpi_level_kpi_id_kpi"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_kpi_level")),
    )
    op.create_index(
        op.f("ix_rating_kpi_level_kpi_id"), "rating_kpi_level", ["kpi_id", "set_at"], unique=False
    )

    op.create_table(
        "rating_assessment",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("person_ref"),
        sa.Column("kind", sa.String(length=8), nullable=False),
        _ref("author_person_ref"),
        sa.Column("criteria_version", sa.Integer(), nullable=False),
        sa.Column("answers", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        _at("saved_at", clock=True),
        sa.CheckConstraint("kind IN ('self', 'manager')", name=op.f("ck_rating_assessment_kind")),
        _plan_year("rating_assessment"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_assessment")),
    )
    op.create_index(
        op.f("ix_rating_assessment_plan_year"),
        "rating_assessment",
        ["plan_year", "person_ref", "kind", "saved_at"],
        unique=False,
    )

    op.create_table(
        "rating_exclusion",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("person_ref"),
        sa.Column("excluded", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("set_by"),
        _at("set_at", clock=True),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_rating_exclusion_reason")),
        _plan_year("rating_exclusion"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_exclusion")),
    )
    op.create_index(
        op.f("ix_rating_exclusion_plan_year"),
        "rating_exclusion",
        ["plan_year", "person_ref", "set_at"],
        unique=False,
    )

    op.create_table(
        "rating_unit_calibration",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("unit_ref", sa.String(length=64), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        _ref("marked_by"),
        _at("marked_at", clock=True),
        _plan_year("rating_unit_calibration"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_unit_calibration")),
    )
    op.create_index(
        op.f("ix_rating_unit_calibration_plan_year"),
        "rating_unit_calibration",
        ["plan_year", "unit_ref"],
        unique=False,
    )

    op.create_table(
        "rating_year_step",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("step", sa.String(length=16), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        _ref("marked_by"),
        _at("marked_at", clock=True),
        sa.CheckConstraint(
            "step IN ('elt_calibrated', 'locked')", name=op.f("ck_rating_year_step_step")
        ),
        _plan_year("rating_year_step"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_year_step")),
    )
    op.create_index(
        "uq_rating_year_step_one_lock",
        "rating_year_step",
        ["plan_year"],
        unique=True,
        postgresql_where="step = 'locked'",
    )

    op.create_table(
        "rating_acknowledgement",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        sa.Column("response", sa.Text(), nullable=True),
        _at("acknowledged_at"),
        sa.CheckConstraint(
            "response IS NULL OR (btrim(response) <> '' AND length(response) <= 2000)",
            name=op.f("ck_rating_acknowledgement_response"),
        ),
        _rating("rating_acknowledgement"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_acknowledgement")),
        sa.UniqueConstraint("rating_id", name=op.f("uq_rating_acknowledgement_rating_id")),
    )

    op.create_table(
        "rating_dispute",
        _id(),
        sa.Column("rating_id", sa.UUID(), nullable=False),
        sa.Column("status", sa.String(length=16), server_default="raised", nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        _at("raised_at"),
        _ref("decided_by", nullable=True),
        _ref("skip_level_person_ref", nullable=True),
        sa.Column("outcome", sa.String(length=16), nullable=True),
        sa.Column("decision_reason", sa.Text(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("escalation_reason", sa.Text(), nullable=True),
        sa.Column("escalated_at", sa.DateTime(timezone=True), nullable=True),
        _ref("final_by", nullable=True),
        sa.Column("final_outcome", sa.String(length=16), nullable=True),
        sa.Column("final_reason", sa.Text(), nullable=True),
        sa.Column("final_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "(escalated_at IS NOT NULL) = (btrim(coalesce(escalation_reason, '')) <> '')",
            name=op.f("ck_rating_dispute_escalated"),
        ),
        sa.CheckConstraint(
            "(status IN ('decided', 'escalated', 'closed')) = (decided_by IS NOT NULL "
            "AND decided_at IS NOT NULL AND outcome IS NOT NULL "
            "AND btrim(coalesce(decision_reason, '')) <> '')",
            name=op.f("ck_rating_dispute_decided"),
        ),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_rating_dispute_reason")),
        sa.CheckConstraint(
            "final_outcome IN ('stands', 'changed') OR final_outcome IS NULL",
            name=op.f("ck_rating_dispute_final_outcome"),
        ),
        sa.CheckConstraint(
            "outcome IN ('stands', 'changed') OR outcome IS NULL",
            name=op.f("ck_rating_dispute_outcome"),
        ),
        sa.CheckConstraint(
            "status IN ('raised', 'decided', 'escalated', 'closed')",
            name=op.f("ck_rating_dispute_status"),
        ),
        sa.CheckConstraint(
            "(final_by IS NULL) = (final_at IS NULL) AND (final_by IS NULL) = "
            "(final_outcome IS NULL) AND (final_by IS NULL) = (final_reason IS NULL)",
            name=op.f("ck_rating_dispute_final"),
        ),
        _rating("rating_dispute"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_dispute")),
        sa.UniqueConstraint("rating_id", name=op.f("uq_rating_dispute_rating_id")),
    )

    op.create_table(
        "rating_handover",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("person_ref"),
        _ref("writer_person_ref"),
        _ref("new_manager_person_ref", nullable=True),
        _at("asked_at"),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("written_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "note IS NULL OR (btrim(note) <> '' AND length(note) <= 4000)",
            name=op.f("ck_rating_handover_note"),
        ),
        sa.CheckConstraint(
            "(note IS NULL) = (written_at IS NULL)", name=op.f("ck_rating_handover_written")
        ),
        _plan_year("rating_handover"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_handover")),
    )
    op.create_index(
        op.f("ix_rating_handover_plan_year"),
        "rating_handover",
        ["plan_year", "person_ref"],
        unique=False,
    )
    op.create_index(
        op.f("ix_rating_handover_writer_person_ref"),
        "rating_handover",
        ["writer_person_ref"],
        unique=False,
    )

    op.create_table(
        "rating_leave",
        _id(),
        _ref("person_ref"),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        _ref("recorded_by"),
        _at("recorded_at"),
        _ref("withdrawn_by", nullable=True),
        sa.Column("withdrawn_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("withdraw_reason", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "(withdrawn_by IS NULL) = (withdrawn_at IS NULL) AND (withdrawn_by IS NULL) = "
            "(btrim(coalesce(withdraw_reason, '')) = '')",
            name=op.f("ck_rating_leave_withdrawn"),
        ),
        sa.CheckConstraint(
            "kind IN ('maternity', 'paternity', 'medical', 'other')",
            name=op.f("ck_rating_leave_kind"),
        ),
        sa.CheckConstraint("ends_on >= starts_on", name=op.f("ck_rating_leave_dates")),
        sa.CheckConstraint("recorded_by <> person_ref", name=op.f("ck_rating_leave_not_self")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rating_leave")),
    )
    op.create_index(
        op.f("ix_rating_leave_person_ref"), "rating_leave", ["person_ref"], unique=False
    )

    for table in NEVER_UPDATED:
        _refuse(table, "UPDATE", "no_update")
    for table in UPDATED:
        _refuse(table, None, None)
    _refuse("rating_leave", "DELETE", "no_delete")

    op.drop_constraint(op.f("ck_plan_rule_version_kind"), "plan_rule_version", type_="check")
    op.create_check_constraint(
        op.f("ck_plan_rule_version_kind"), "plan_rule_version", NEW_RULE_KINDS
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute(
        "DELETE FROM notification WHERE kind IN ('rating_unit_calibrated', 'ratings_locked', "
        "'rating_released', 'rating_dispute_raised', 'rating_dispute_decided', "
        "'rating_dispute_escalated', 'rating_dispute_closed', 'rating_handover_asked')"
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)
    op.execute("DELETE FROM plan_rule_version WHERE kind = 'manifesto_criteria'")
    op.drop_constraint(op.f("ck_plan_rule_version_kind"), "plan_rule_version", type_="check")
    op.create_check_constraint(
        op.f("ck_plan_rule_version_kind"), "plan_rule_version", OLD_RULE_KINDS
    )

    # Their triggers go with them; children first.
    op.drop_index(op.f("ix_rating_leave_person_ref"), table_name="rating_leave")
    op.drop_table("rating_leave")
    op.drop_index(op.f("ix_rating_handover_writer_person_ref"), table_name="rating_handover")
    op.drop_index(op.f("ix_rating_handover_plan_year"), table_name="rating_handover")
    op.drop_table("rating_handover")
    op.drop_table("rating_dispute")
    op.drop_table("rating_acknowledgement")
    op.drop_index("uq_rating_year_step_one_lock", table_name="rating_year_step")
    op.drop_table("rating_year_step")
    op.drop_index(
        op.f("ix_rating_unit_calibration_plan_year"), table_name="rating_unit_calibration"
    )
    op.drop_table("rating_unit_calibration")
    op.drop_index(op.f("ix_rating_exclusion_plan_year"), table_name="rating_exclusion")
    op.drop_table("rating_exclusion")
    op.drop_index(op.f("ix_rating_assessment_plan_year"), table_name="rating_assessment")
    op.drop_table("rating_assessment")
    op.drop_index(op.f("ix_rating_kpi_level_kpi_id"), table_name="rating_kpi_level")
    op.drop_table("rating_kpi_level")
    op.drop_table("rating_version")
    op.drop_table("rating")
