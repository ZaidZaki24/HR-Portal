"""The pay review desk (plan R3-4B; plain BRD section 10; Developer BRD 6.8,
increment_recommendation, ASR-05 to ASR-09 *; owner's answers A-254 to A-259
of 6 Nov 2026).

- asr_build.promotion_ids: the promotions in force when it was built.
- asr_promotion, asr_desk, asr_sheet, asr_recommendation, asr_adjustment,
  asr_sheet_step, asr_sign_off, asr_letter_acknowledgement: refuse UPDATE
  and TRUNCATE; DELETE stays for removing a test plan year, which cascades.
- fairness_report: the kind increments (A-259), its basis signed_off and
  trigger sign_off, the median it counted against; top_code is for ratings.
- notification kinds salary_sheet_waiting, salary_sheet_sent_back,
  salary_review_ready, salary_review_signed_off, salary_letter_released.

Revision ID: 0031
Revises: 0030
Create Date: 2026-11-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0031"
down_revision: str | Sequence[str] | None = "0030"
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
    "'fairness_test_failed', 'dev_sample')"
)
NEW_NOTICES = (
    "salary_sheet_waiting",
    "salary_sheet_sent_back",
    "salary_review_ready",
    "salary_review_signed_off",
    "salary_letter_released",
)
NEW_KINDS = OLD_KINDS.replace(
    "'dev_sample')", ", ".join(f"'{k}'" for k in NEW_NOTICES) + ", 'dev_sample')"
)
# In the order they are created; dropped in reverse.
TABLES = (
    "asr_promotion",
    "asr_desk",
    "asr_sheet",
    "asr_recommendation",
    "asr_adjustment",
    "asr_sheet_step",
    "asr_sign_off",
    "asr_letter_acknowledgement",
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


def _pct(name: str) -> sa.Column:
    return sa.Column(name, sa.Numeric(precision=9, scale=4), nullable=False)


def _fk(column: str, table: str, target: str, cascade: bool = True) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        [column],
        [target],
        name=op.f(f"fk_{table}_{column}_{target.split('.')[0]}"),
        ondelete="CASCADE" if cascade else None,
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "asr_build",
        sa.Column(
            "promotion_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )

    op.create_table(
        "asr_promotion",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        _ref("person_ref"),
        sa.Column("action", sa.String(length=8), nullable=False),
        sa.Column("new_grade", sa.String(length=16), nullable=True),
        sa.Column("increase_percent", sa.Numeric(precision=6, scale=1), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("recorded_by"),
        _clock("recorded_at"),
        sa.CheckConstraint(
            "action IN ('record', 'withdraw')", name=op.f("ck_asr_promotion_action")
        ),
        sa.CheckConstraint(
            "action = 'withdraw' OR (new_grade IS NOT NULL AND increase_percent IS NOT NULL)",
            name=op.f("ck_asr_promotion_recorded"),
        ),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_asr_promotion_reason")),
        _fk("plan_year", "asr_promotion", "plan_year.year"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_promotion")),
    )
    op.create_index(
        "ix_asr_promotion_person", "asr_promotion", ["plan_year", "person_ref", "recorded_at"]
    )

    op.create_table(
        "asr_desk",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("desk_no", sa.Integer(), nullable=False),
        sa.Column("build_id", sa.UUID(), nullable=False),
        sa.Column("rule_versions", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        sa.Column("sheets", sa.Integer(), nullable=False),
        sa.Column("left_out", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        _ref("opened_by"),
        _clock("opened_at"),
        _fk("plan_year", "asr_desk", "plan_year.year"),
        _fk("build_id", "asr_desk", "asr_build.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_desk")),
        sa.UniqueConstraint("plan_year", "desk_no", name=op.f("uq_asr_desk_plan_year_desk_no")),
    )

    op.create_table(
        "asr_sheet",
        _id(),
        sa.Column("desk_id", sa.UUID(), nullable=False),
        _ref("manager_person_ref"),
        _ref("unit_ref", nullable=True),
        _fk("desk_id", "asr_sheet", "asr_desk.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_sheet")),
        sa.UniqueConstraint(
            "desk_id", "manager_person_ref", name=op.f("uq_asr_sheet_desk_id_manager_person_ref")
        ),
    )

    op.create_table(
        "asr_recommendation",
        _id(),
        sa.Column("desk_id", sa.UUID(), nullable=False),
        sa.Column("sheet_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        _ref("budget_entity_ref"),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("grade_band", sa.String(length=32), nullable=False),
        sa.Column("rating", sa.String(length=2), nullable=False),
        sa.Column("cr_band", sa.String(length=32), nullable=False),
        sa.Column("elt", sa.Boolean(), nullable=False),
        sa.Column("promoted", sa.Boolean(), nullable=False),
        sa.Column("calculation_id", sa.UUID(), nullable=False),
        _pct("recommended_percent"),
        _pct("low_percent"),
        _pct("high_percent"),
        sa.Column("cost_minor", sa.BigInteger(), nullable=False),
        sa.Column("recommended_spend_minor", sa.BigInteger(), nullable=False),
        sa.CheckConstraint(
            "currency IN ('PKR', 'USD')", name=op.f("ck_asr_recommendation_currency")
        ),
        _fk("desk_id", "asr_recommendation", "asr_desk.id"),
        _fk("sheet_id", "asr_recommendation", "asr_sheet.id"),
        _fk("calculation_id", "asr_recommendation", "calculation.id", cascade=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_recommendation")),
        sa.UniqueConstraint(
            "desk_id", "person_ref", name=op.f("uq_asr_recommendation_desk_id_person_ref")
        ),
    )
    op.create_index("ix_asr_recommendation_sheet", "asr_recommendation", ["sheet_id"])

    op.create_table(
        "asr_adjustment",
        _id(),
        sa.Column("recommendation_id", sa.UUID(), nullable=False),
        _pct("percent"),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("calculation_id", sa.UUID(), nullable=False),
        sa.Column("spend_minor", sa.BigInteger(), nullable=False),
        _ref("adjusted_by"),
        _clock("adjusted_at"),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_asr_adjustment_reason")),
        _fk("recommendation_id", "asr_adjustment", "asr_recommendation.id"),
        _fk("calculation_id", "asr_adjustment", "calculation.id", cascade=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_adjustment")),
    )
    op.create_index(
        "ix_asr_adjustment_recommendation", "asr_adjustment", ["recommendation_id", "adjusted_at"]
    )

    op.create_table(
        "asr_sheet_step",
        _id(),
        sa.Column("sheet_id", sa.UUID(), nullable=False),
        sa.Column("step", sa.String(length=24), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        _ref("by_ref"),
        _clock("at"),
        sa.CheckConstraint(
            "step IN ('submitted', 'skip_level_approved', 'unit_approved', 'checked', 'sent_back')",
            name=op.f("ck_asr_sheet_step_step"),
        ),
        sa.CheckConstraint(
            "step <> 'sent_back' OR (reason IS NOT NULL AND btrim(reason) <> '')",
            name=op.f("ck_asr_sheet_step_sent_back_reason"),
        ),
        _fk("sheet_id", "asr_sheet_step", "asr_sheet.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_sheet_step")),
    )
    op.create_index("ix_asr_sheet_step_sheet", "asr_sheet_step", ["sheet_id", "at"])

    op.create_table(
        "asr_sign_off",
        _id(),
        sa.Column("desk_id", sa.UUID(), nullable=False),
        sa.Column("scope", sa.String(length=8), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        _ref("signed_by"),
        _clock("signed_at"),
        sa.CheckConstraint("scope IN ('year', 'elt')", name=op.f("ck_asr_sign_off_scope")),
        _fk("desk_id", "asr_sign_off", "asr_desk.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_sign_off")),
        sa.UniqueConstraint("desk_id", "scope", name=op.f("uq_asr_sign_off_desk_id_scope")),
    )

    op.create_table(
        "asr_letter_acknowledgement",
        _id(),
        sa.Column("desk_id", sa.UUID(), nullable=False),
        _ref("person_ref"),
        sa.Column("response", sa.Text(), nullable=True),
        _clock("acknowledged_at"),
        _fk("desk_id", "asr_letter_acknowledgement", "asr_desk.id"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_asr_letter_acknowledgement")),
        sa.UniqueConstraint(
            "desk_id", "person_ref", name=op.f("uq_asr_letter_acknowledgement_desk_id_person_ref")
        ),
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

    # The four-fifths test on increments (A-259).
    op.alter_column("fairness_report", "top_code", existing_type=sa.String(length=2), nullable=True)
    op.add_column(
        "fairness_report",
        sa.Column("median_percent", sa.Numeric(precision=9, scale=4), nullable=True),
    )
    for name, _old, new in (
        ("kind", "kind IN ('ratings')", "kind IN ('ratings', 'increments')"),
        (
            "basis",
            "basis IN ('locked', 'as_it_stands')",
            "basis IN ('locked', 'signed_off', 'as_it_stands')",
        ),
        ("trigger", "trigger IN ('lock', 'manual')", "trigger IN ('lock', 'sign_off', 'manual')"),
    ):
        op.drop_constraint(op.f(f"ck_fairness_report_{name}"), "fairness_report", type_="check")
        op.create_check_constraint(op.f(f"ck_fairness_report_{name}"), "fairness_report", new)

    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", NEW_KINDS)


def downgrade() -> None:
    """Downgrade schema. Removes the desk and its sheets, the promotions, the
    letters' acknowledgements and the fairness reports on increments."""
    kinds = ", ".join(f"'{k}'" for k in NEW_NOTICES)
    op.execute(f"DELETE FROM notification WHERE kind IN ({kinds})")  # noqa: S608 (constants)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", OLD_KINDS)

    # The triggers refuse UPDATE and TRUNCATE, not DELETE.
    op.execute("DELETE FROM fairness_report WHERE kind = 'increments'")
    for name, old in (
        ("kind", "kind IN ('ratings')"),
        ("basis", "basis IN ('locked', 'as_it_stands')"),
        ("trigger", "trigger IN ('lock', 'manual')"),
    ):
        op.drop_constraint(op.f(f"ck_fairness_report_{name}"), "fairness_report", type_="check")
        op.create_check_constraint(op.f(f"ck_fairness_report_{name}"), "fairness_report", old)
    op.drop_column("fairness_report", "median_percent")
    op.alter_column(
        "fairness_report", "top_code", existing_type=sa.String(length=2), nullable=False
    )

    # Their triggers go with them.
    op.drop_index("ix_asr_sheet_step_sheet", table_name="asr_sheet_step")
    op.drop_index("ix_asr_adjustment_recommendation", table_name="asr_adjustment")
    op.drop_index("ix_asr_recommendation_sheet", table_name="asr_recommendation")
    op.drop_index("ix_asr_promotion_person", table_name="asr_promotion")
    for table in reversed(TABLES):
        op.drop_table(table)
    op.drop_column("asr_build", "promotion_ids")
