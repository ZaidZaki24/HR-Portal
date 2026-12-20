"""Platform tables: workflow transitions, audit log, run-time settings,
notifications and idempotency keys (docs/domain_model.md, "Platform")."""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    Identity,
    Index,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at, in_list, uuid_pk

ACTOR_KINDS = ("person", "system", "agent")
AUDIT_ACTIONS = ("create", "change", "approve", "override", "export", "read")
SETTING_SCOPES = ("global", "entity")


class WorkflowTransition(Base):
    """Every state change of a workflow subject (a KPI in release 1): who moved
    it, when, from which state to which, and why. Append-only."""

    __tablename__ = "workflow_transition"
    __table_args__ = (Index(None, "subject_type", "subject_id"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    subject_type: Mapped[str] = mapped_column(String(32))
    subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    from_state: Mapped[str | None] = mapped_column(String(32))
    to_state: Mapped[str] = mapped_column(String(32))
    actor_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    acted_at: Mapped[datetime] = created_at()
    reason: Mapped[str | None] = mapped_column(Text)


class AuditEntry(Base):
    """Tamper-evident audit log. Append-only (a trigger rejects UPDATE and
    DELETE) and hash-chained: entry_hash covers this row's content and the
    previous row's entry_hash, computed by app/platform/audit.py."""

    __tablename__ = "audit_entry"
    __table_args__ = (
        CheckConstraint(in_list("actor_kind", ACTOR_KINDS), name="actor_kind"),
        CheckConstraint(in_list("action", AUDIT_ACTIONS), name="action"),
        Index(None, "subject_type", "subject_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    occurred_at: Mapped[datetime] = created_at()
    actor_kind: Mapped[str] = mapped_column(String(8))
    actor_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    # For agent actions: the person the agent acted for.
    on_behalf_of_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    action: Mapped[str] = mapped_column(String(16))
    subject_type: Mapped[str] = mapped_column(String(32))
    subject_id: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str | None] = mapped_column(Text)
    detail: Mapped[dict | None]
    prev_hash: Mapped[bytes | None] = mapped_column(LargeBinary)
    entry_hash: Mapped[bytes] = mapped_column(LargeBinary)


class Setting(Base):
    """A run-time setting value. Never updated: each change is a new row, and
    the value in force is the latest row whose valid_from has passed."""

    __tablename__ = "setting"
    __table_args__ = (
        CheckConstraint(in_list("scope_type", SETTING_SCOPES), name="scope_type"),
        CheckConstraint("(scope_type = 'global') = (scope_ref IS NULL)", name="scope_ref"),
        Index(None, "key", "scope_type", "scope_ref", "valid_from"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    key: Mapped[str] = mapped_column(String(64))
    scope_type: Mapped[str] = mapped_column(String(8), server_default="global")
    scope_ref: Mapped[str | None] = mapped_column(String(64))
    value: Mapped[dict]
    valid_from: Mapped[datetime] = created_at()
    changed_by: Mapped[str] = mapped_column(PersonRef)
    changed_at: Mapped[datetime] = created_at()
    reason: Mapped[str | None] = mapped_column(Text)


# ---- Access map (Proposal A, T-01, accepted 6 Oct 2026) ------------------------

# Roles that come from position through the mapping table (X-21). Employee, line
# manager and skip-level are not mapped: they come from the reporting lines.
MAPPED_ROLES = (
    "hrbp",
    "rewards",
    "finance",
    "group_cfo",
    "unit_cxo",
    "group_ceo",
    "cpo",
    "people_committee",
    "compliance",
    "hod",  # an L4 who heads a department (plan R3-2D); every L5 is one by grade
)


class AccessMapEntry(Base):
    """One person's access data, copied daily from the people source: position,
    reporting line, grade, entity and unit. Every access check reads this table.
    Replaced as a whole by each refresh; nothing else writes to it."""

    __tablename__ = "access_map"

    person_ref: Mapped[str] = mapped_column(PersonRef, primary_key=True)
    position_ref: Mapped[str] = mapped_column(String(64))
    grade: Mapped[str] = mapped_column(String(16))
    manager_ref: Mapped[str | None] = mapped_column(PersonRef, index=True)
    entity_ref: Mapped[str] = mapped_column(String(64))
    unit_ref: Mapped[str] = mapped_column(String(64), index=True)
    # Head of department (A-105): labels the reporting line only.
    hod_ref: Mapped[str | None] = mapped_column(PersonRef)
    refreshed_at: Mapped[datetime]


class RoleMapping(Base):
    """Which positions identify each role, and for HRBPs and unit CXOs which
    unit they cover. Stand-in data until X-21 is answered."""

    __tablename__ = "role_mapping"
    __table_args__ = (
        CheckConstraint(in_list("role", MAPPED_ROLES), name="role"),
        UniqueConstraint(
            "position_ref", "role", "covers_unit_ref", postgresql_nulls_not_distinct=True
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    position_ref: Mapped[str] = mapped_column(String(64), index=True)
    role: Mapped[str] = mapped_column(String(32))
    covers_unit_ref: Mapped[str | None] = mapped_column(String(64))


class AccessMapRefresh(Base):
    """One run of the access-map refresh, for monitoring."""

    __tablename__ = "access_map_refresh"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    source: Mapped[str] = mapped_column(String(32))
    started_at: Mapped[datetime] = created_at()
    finished_at: Mapped[datetime | None]
    people_count: Mapped[int | None]


# ---- Notifications and idempotency keys (plan 1A) --------------------------------

# Release 1 kinds: the reminders of P-02 and roadmap plan 3B; a team KPI given
# to someone (plan 2A, R-01); a KPI submitted to its manager, agreed, or sent
# back (plan 2B); a break-glass request and its answer, the monthly acceptance
# report, and a broken audit chain (plan 3C); and a sample that the dev tools
# send to check the screens.
NOTIFICATION_KINDS = (
    "kpi_nudge",
    "kpi_escalation",
    "progress_reminder",
    "kpi_given",
    "kpi_submitted",
    "kpi_agreed",
    "kpi_sent_back",
    "break_glass_requested",
    "break_glass_decided",
    "acceptance_report_ready",
    "audit_chain_broken",
    # Feedback (plan R2-2A, migration 0011; A-46, A-49, A-50).
    "feedback_received",
    "feedback_requested",
    "feedback_request_reminder",
    "self_reflection_prompt",
    "upward_round_open",
    "upward_round_ready",
    # Check-ins (plan R2-2B, migration 0012; A-62, A-63).
    "check_in_booked",
    "check_in_moved",
    "summary_sent",
    "summary_reminder",
    "summary_overdue",
    "summary_commented",
    "summary_confirmed",
    "check_in_nudge",
    # Scorecard results (plan R2-3A, migration 0018; A-123).
    "results_waiting",
    "result_rejected",
    # Lock, restatement and underpin (plan R2-3B, migration 0019; A-135).
    "scorecard_locked",
    "restatement_waiting",
    "restatement_rejected",
    "scorecard_restated",
    # Forecast Agent (plan R2-3C, migration 0020; A-143, A-149).
    "forecast_note_ready",
    "forecast_note_sent",
    # Plan years and the nightly replay (plan R3-1A, migration 0021; A-156, A-162).
    "plan_year_awaiting_approval",
    "plan_year_approved",
    "plan_year_reopened",
    "calculation_replay_differs",
    # Reference files for pay (plan R3-1C, migration 0022; A-167).
    "pay_data_waiting",
    "pay_data_rejected",
    # Pay holds (plan R3-1B, migration 0023; A-184).
    "pay_hold_raised",
    "pay_hold_lifted",
    # Ratings (plan R3-2A, migration 0024; A-195 to A-198).
    "rating_unit_calibrated",
    "ratings_locked",
    "rating_released",
    "rating_dispute_raised",
    "rating_dispute_decided",
    "rating_dispute_escalated",
    "rating_dispute_closed",
    "rating_handover_asked",
    # Plan R3-3A: a leaver waits for the HRBP's mark (A-206).
    "bonus_leaver_waiting",
    # Plan R3-4A: the merit matrix's options built, one approved (A-244).
    "salary_review_options_ready",
    "salary_review_matrix_approved",
    # Plan R3-3C: a run waits for the People Committee, its decision, a letter (A-247, A-248).
    "bonus_awaiting_approval",
    "bonus_decided",
    "bonus_letter_released",
    # Plan R3-2C: the locked ratings did not pass the four-fifths test (A-253).
    "fairness_test_failed",
    # Plan R3-4B: a pay review sheet waits or comes back, the review is ready to
    # check or sign off, it is signed off, a salary letter shows (A-255, A-258).
    "salary_sheet_waiting",
    "salary_sheet_sent_back",
    "salary_review_ready",
    "salary_review_signed_off",
    "salary_letter_released",
    "payroll_file_waiting",
    "payroll_file_checked",
    "plan_year_ready_to_close",
    "plan_year_closed",
    # Pay disputes (plan R3-5B, second half, migration 0036; A-282, A-291).
    "pay_dispute_raised",
    "pay_dispute_checked",
    "pay_dispute_decided",
    "pay_dispute_escalated",
    "pay_dispute_closed",
    "pay_correction_waiting",
    "pay_correction_decided",
    # Plan R3-5C: a People Committee pack is made (A-306).
    "committee_pack_made",
    # Plan R3-2D (migration 0040; A-313 to A-316): a department approved, the
    # manager consulted and their answer, a rating sent back, the CPO's
    # proposed change and its answer or ruling, the leadership table signed off.
    "rating_department_calibrated",
    "rating_consultation",
    "rating_consultation_answered",
    "rating_sent_back",
    "rating_adjustment_proposed",
    "rating_adjustment_referred",
    "rating_adjustment_decided",
    "ratings_signed_off",
    # Plan R3-2D slice 2 (migration 0041): a change for the HRBP to
    # acknowledge, and an HRBP's concern for the next stage's owner.
    "rating_scrutiny",
    "rating_concern",
    # Plan R3-2D slice 3 (migration 0042): a dispute's panel and the manager's
    # statement asked for; a stage past its time-box, and escalated.
    "rating_dispute_panel",
    "rating_dispute_statement",
    "rating_stage_overdue",
    "rating_stage_escalated",
    "dev_sample",
)


class Notification(Base):
    """An in-app message to one person. Other channels (Teams, plan 4B) are
    delivered from the same call; this row is the in-app one."""

    __tablename__ = "notification"
    __table_args__ = (
        CheckConstraint(in_list("kind", NOTIFICATION_KINDS), name="kind"),
        Index(None, "recipient_person_ref", text("created_at DESC")),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    recipient_person_ref: Mapped[str] = mapped_column(PersonRef)
    kind: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    link_path: Mapped[str | None] = mapped_column(Text)
    subject_type: Mapped[str | None] = mapped_column(String(32))
    subject_id: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = created_at()
    read_at: Mapped[datetime | None]


class IdempotencyKey(Base):
    """The first answer to a write, by the key its caller sent (T-14), so a
    repeat gets the same answer instead of doing the write twice. Written in
    the same transaction as the write; purged after a run-time setting's hours."""

    __tablename__ = "idempotency_key"

    person_ref: Mapped[str] = mapped_column(PersonRef, primary_key=True)
    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    method: Mapped[str] = mapped_column(String(8))
    path: Mapped[str] = mapped_column(Text)
    request_hash: Mapped[bytes] = mapped_column(LargeBinary)
    status_code: Mapped[int | None]
    response_body: Mapped[dict | None]
    created_at: Mapped[datetime] = created_at()


# ---- Oversight (plan 3C) -----------------------------------------------------------

BREAK_GLASS_STATUSES = ("requested", "approved", "declined", "ended")


class BreakGlassGrant(Base):
    """Break-glass access for an investigation (plain BRD section 12; R-08):
    an HRBP or Compliance asks to read one person's goals and progress until a
    date; the CPO approves (possibly to an earlier date) or declines (A-19,
    A-20). Access stops by itself at `ends_at`: "expired" is approved with
    `ends_at` passed, never stored. State changes go through the workflow
    engine (BREAK_GLASS_MACHINE), which keeps their history."""

    __tablename__ = "break_glass_grant"
    __table_args__ = (
        CheckConstraint(in_list("status", BREAK_GLASS_STATUSES), name="status"),
        CheckConstraint("requester_person_ref <> subject_person_ref", name="not_self"),
        CheckConstraint("status <> 'approved' OR ends_at IS NOT NULL", name="approved_ends"),
        # A-185: what the grant opens, at least one class.
        CheckConstraint(
            "cardinality(opens) >= 1 AND opens <@ ARRAY['goals', 'ratings', 'pay']::text[]",
            name="opens",
        ),
        Index(None, "requester_person_ref", "subject_person_ref"),
        Index(None, "status"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    requester_person_ref: Mapped[str] = mapped_column(PersonRef)
    subject_person_ref: Mapped[str] = mapped_column(PersonRef)
    reason: Mapped[str] = mapped_column(Text)
    # The classes it opens (A-185); grants made before plan R3-1B open goals only.
    opens: Mapped[list[str]] = mapped_column(
        ARRAY(Text), server_default=text("ARRAY['goals']::text[]")
    )
    requested_until: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(16))
    decided_by: Mapped[str | None] = mapped_column(PersonRef)
    decided_at: Mapped[datetime | None]
    decision_reason: Mapped[str | None] = mapped_column(Text)
    # The end of the approved last day, in Pakistan time.
    ends_at: Mapped[datetime | None]
    ended_by: Mapped[str | None] = mapped_column(PersonRef)
    ended_at: Mapped[datetime | None]
    end_reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_at()


class AuditCheck(Base):
    """One run of the scheduled audit-chain check (A-27, A-28): how many
    entries it walked, and whether the chain was whole or where it broke."""

    __tablename__ = "audit_check"

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    started_at: Mapped[datetime]
    finished_at: Mapped[datetime]
    entries_checked: Mapped[int] = mapped_column(BigInteger)
    ok: Mapped[bool]
    broken_entry_id: Mapped[int | None] = mapped_column(BigInteger)
    problem: Mapped[str | None] = mapped_column(String(32))
