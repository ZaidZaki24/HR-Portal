"""The Calibration Authority Matrix, slice 3: time-boxes and the dispute panel
(plan R3-2D; owner's answers A-319 to A-322 of 13 Nov 2026; the matrix's
section 4, 10a and 10c).

- rating_dispute: the panel the CPO appoints (an HRBP and a senior leader),
  the manager's statement, and the status "panel"; the outcome is final
  (final_*), recorded by the panel's HRBP or, for a head of department or
  above, by the Group CEO. Cases from before keep their columns: "decided"
  is over, "escalated" waits for a panel.
- four notification kinds: rating_dispute_panel, rating_dispute_statement,
  rating_stage_overdue, rating_stage_escalated.

The time-boxes and the fairness test's group size are run-time settings
(no table); the fairness report's new figures live in its JSON.

Revision ID: 0042
Revises: 0041
Create Date: 2026-11-13
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0042"
down_revision: str | Sequence[str] | None = "0041"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_NOTICES = (
    "rating_dispute_panel",
    "rating_dispute_statement",
    "rating_stage_overdue",
    "rating_stage_escalated",
)
LAST_KINDS = "'rating_concern', 'dev_sample')"
NEW_COLUMNS = (
    "panel_hrbp_person_ref",
    "panel_leader_person_ref",
    "panel_appointed_by",
    "panel_appointed_at",
    "statement",
    "statement_by",
    "statement_at",
)

# The notification kinds' check as migration 0041 left it.
KINDS_0041 = (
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
    "'rating_department_calibrated', 'rating_consultation', "
    "'rating_consultation_answered', 'rating_sent_back', 'rating_adjustment_proposed', "
    "'rating_adjustment_referred', 'rating_adjustment_decided', 'ratings_signed_off', "
    "'rating_scrutiny', 'rating_concern', 'dev_sample')"
)

# rating_dispute's checks as migration 0024 made them, and as this one makes them.
OLD_STATUS = "status IN ('raised', 'decided', 'escalated', 'closed')"
NEW_STATUS = "status IN ('raised', 'panel', 'decided', 'escalated', 'closed')"
OLD_DECIDED = (
    "(status IN ('decided', 'escalated', 'closed')) = (decided_by IS NOT NULL "
    "AND decided_at IS NOT NULL AND outcome IS NOT NULL "
    "AND btrim(coalesce(decision_reason, '')) <> '')"
)
NEW_DECIDED = (
    "(decided_by IS NULL) = (decided_at IS NULL) AND (decided_by IS NULL) = "
    "(outcome IS NULL) AND (decided_by IS NULL) = "
    "(btrim(coalesce(decision_reason, '')) = '') "
    "AND (status NOT IN ('decided', 'escalated') OR decided_by IS NOT NULL)"
)
CLOSED = "(status = 'closed') = (final_by IS NOT NULL)"
PANEL = (
    "(panel_hrbp_person_ref IS NULL) = (panel_leader_person_ref IS NULL) "
    "AND (panel_hrbp_person_ref IS NULL) = (panel_appointed_by IS NULL) "
    "AND (panel_hrbp_person_ref IS NULL) = (panel_appointed_at IS NULL) "
    "AND (status <> 'panel' OR panel_hrbp_person_ref IS NOT NULL) "
    "AND (panel_hrbp_person_ref IS NULL "
    "OR panel_hrbp_person_ref <> panel_leader_person_ref)"
)
STATEMENT = (
    "(statement_by IS NULL) = (statement_at IS NULL) AND (statement_by IS NULL) = "
    "(btrim(coalesce(statement, '')) = '')"
)


def _ref(name: str) -> sa.Column:
    return sa.Column(name, sa.String(length=64), nullable=True)


def _check(name: str, condition: str | None) -> None:
    op.drop_constraint(op.f(f"ck_rating_dispute_{name}"), "rating_dispute", type_="check")
    if condition is not None:
        op.create_check_constraint(op.f(f"ck_rating_dispute_{name}"), "rating_dispute", condition)


def upgrade() -> None:
    op.add_column("rating_dispute", _ref("panel_hrbp_person_ref"))
    op.add_column("rating_dispute", _ref("panel_leader_person_ref"))
    op.add_column("rating_dispute", _ref("panel_appointed_by"))
    op.add_column(
        "rating_dispute", sa.Column("panel_appointed_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("rating_dispute", sa.Column("statement", sa.Text(), nullable=True))
    op.add_column("rating_dispute", _ref("statement_by"))
    op.add_column(
        "rating_dispute", sa.Column("statement_at", sa.DateTime(timezone=True), nullable=True)
    )
    _check("status", NEW_STATUS)
    _check("decided", NEW_DECIDED)
    op.create_check_constraint(op.f("ck_rating_dispute_closed"), "rating_dispute", CLOSED)
    op.create_check_constraint(op.f("ck_rating_dispute_panel"), "rating_dispute", PANEL)
    op.create_check_constraint(op.f("ck_rating_dispute_statement"), "rating_dispute", STATEMENT)

    new_kinds = KINDS_0041.replace(
        LAST_KINDS,
        "'rating_concern', " + ", ".join(f"'{k}'" for k in NEW_NOTICES) + ", 'dev_sample')",
    )
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", new_kinds)


def downgrade() -> None:
    """Downgrade schema. Removes the notices and the panel's and statement's
    columns. A case with a panel goes back to raised; one closed by a panel
    or the Group CEO becomes an HRBP's decision as A-197 had it, the outcome
    copied into the decision's columns."""
    kinds = ", ".join(f"'{k}'" for k in NEW_NOTICES)
    op.execute(f"DELETE FROM notification WHERE kind IN ({kinds})")  # noqa: S608 (constants)
    op.drop_constraint(op.f("ck_notification_kind"), "notification", type_="check")
    op.create_check_constraint(op.f("ck_notification_kind"), "notification", KINDS_0041)

    _check("closed", None)
    _check("panel", None)
    _check("statement", None)
    _check("decided", None)
    _check("status", None)
    op.execute("UPDATE rating_dispute SET status = 'raised' WHERE status = 'panel'")
    op.execute(
        "UPDATE rating_dispute SET status = 'decided', decided_by = final_by, "
        "outcome = final_outcome, decision_reason = final_reason, decided_at = final_at, "
        "final_by = NULL, final_outcome = NULL, final_reason = NULL, final_at = NULL "
        "WHERE status = 'closed' AND decided_by IS NULL"
    )
    for column in NEW_COLUMNS:
        op.drop_column("rating_dispute", column)
    op.create_check_constraint(op.f("ck_rating_dispute_status"), "rating_dispute", OLD_STATUS)
    op.create_check_constraint(op.f("ck_rating_dispute_decided"), "rating_dispute", OLD_DECIDED)
