"""Plan years, their rules and approvals, and the engine's calculation records
(plan R3-1A; docs/domain_model.md, "Release 3: plan years, rules and
calculations"; Developer BRD 4, 5.4, 6 and NFR-09 *).

Rule versions, approvals, calculations and replay runs are never updated (a
trigger refuses): a change is a new row, so any past number replays with the
rule versions it named (plain BRD section 13).
"""

import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at, in_list, uuid_pk

PLAN_YEAR_STATUSES = ("draft", "approved", "closed")
# A-158: the rule kinds of version 1 of the schemas (app/reward/rules.py).
RULE_KINDS = (
    "rating_scale",
    "sti_tiers",
    "sti_mix",
    "payout_curve",
    "matrix_design",
    "budgets",
    "rounding",
    # Plan R3-2A (A-191): the "how" form's criteria and levels.
    "manifesto_criteria",
    # Plan R3-3A (A-203, A-205): the joiner cut-off, leavers and NI's amount.
    "sti_eligibility",
    # Plan R3-4A (A-243): who is in the salary review, its effective date and
    # who the minimum increases do not apply to.
    "asr_eligibility",
    # Plan R3-2C (A-251): the Calibration Agent's flags.
    "calibration_flags",
    # Plan R3-4C (A-263, A-267): the Increment Agent's pay-equity flags.
    "increment_flags",
)
# Kinds a plan year may be approved without (A-263): without one, the feature
# it guides shows nothing; with one, it is checked and frozen like any other.
OPTIONAL_RULE_KINDS = ("increment_flags",)
# Developer BRD 5.4 *: the bonus framework, the scorecards and the salary-review
# budget each need an approval record (R-03).
APPROVAL_ITEMS = ("bonus_framework", "scorecards", "salary_review_budget")
# Developer BRD 5.4 *: "People Committee or CPO/CFO".
APPROVAL_BODIES = ("people_committee", "cpo", "cfo")
# final: counts; what_if: a trial, never released (A-160); check: a golden test.
CALCULATION_MODES = ("final", "what_if", "check")
REPLAY_TRIGGERS = ("nightly", "manual")


class PlanYear(Base):
    """One plan year's configuration (F53). Its status changes only through
    PLAN_YEAR_MACHINE. `approval_round` goes up on every reopen, so the
    approvals recorded before it no longer count (A-156). The CPO closes it
    once everyone is paid and every payroll file is reconciled (A-273,
    A-281); a closed year never opens again."""

    __tablename__ = "plan_year"
    __table_args__ = (CheckConstraint(in_list("status", PLAN_YEAR_STATUSES), name="status"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    year: Mapped[int] = mapped_column(unique=True)
    status: Mapped[str] = mapped_column(String(16), server_default="draft")
    approval_round: Mapped[int] = mapped_column(server_default="1")
    approved_by: Mapped[str | None] = mapped_column(PersonRef)
    approved_at: Mapped[datetime | None]
    closed_by: Mapped[str | None] = mapped_column(PersonRef)
    closed_at: Mapped[datetime | None]
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()


class PlanRuleVersion(Base):
    """One version of one rule kind for a plan year, as Rewards set it with a
    reason (A-155). The newest version of each kind is in force. `content`
    follows the kind's schema of `schema_version` (app/reward/rules.py)."""

    __tablename__ = "plan_rule_version"
    __table_args__ = (
        UniqueConstraint("plan_year", "kind", "version_no"),
        CheckConstraint(in_list("kind", RULE_KINDS), name="kind"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year"), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    version_no: Mapped[int]
    schema_version: Mapped[int]
    content: Mapped[dict] = mapped_column(JSONB)
    reason: Mapped[str] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()


class PlanApproval(Base):
    """One approval of one item for a plan year (R-03): the body that gave it,
    its reference and date as written, recorded by Rewards. `covers` keeps the
    version of each rule kind it approved; a newer version of one of them puts
    the approval out of date. The newest record per item in the year's round
    counts."""

    __tablename__ = "plan_approval"
    __table_args__ = (
        CheckConstraint(in_list("item", APPROVAL_ITEMS), name="item"),
        CheckConstraint(in_list("body", APPROVAL_BODIES), name="body"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year"), index=True)
    round: Mapped[int]
    item: Mapped[str] = mapped_column(String(32))
    body: Mapped[str] = mapped_column(String(32))
    reference: Mapped[str] = mapped_column(Text)
    approved_on: Mapped[date]
    covers: Mapped[dict] = mapped_column(JSONB)  # kind -> version_no
    recorded_by: Mapped[str] = mapped_column(PersonRef)
    recorded_at: Mapped[datetime] = created_at()


class Calculation(Base):
    """One run of one calculator (F72; Developer BRD 6 and NFR-09 *): its
    inputs, the rule versions it used, every intermediate step and its output,
    with SHA-256 hashes of the canonical inputs and output. Replaying it runs
    the same calculator version on the same inputs and rule versions, and must
    give the same output hash."""

    __tablename__ = "calculation"
    __table_args__ = (
        CheckConstraint(in_list("mode", CALCULATION_MODES), name="mode"),
        Index(None, "kind", "created_at"),
        Index(None, "subject_type", "subject_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kind: Mapped[str] = mapped_column(String(32))
    calculator_version: Mapped[int]
    plan_year: Mapped[int | None]
    mode: Mapped[str] = mapped_column(String(16))
    subject_type: Mapped[str | None] = mapped_column(String(64))
    subject_id: Mapped[str | None] = mapped_column(String(64))
    rule_versions: Mapped[dict] = mapped_column(JSONB)  # kind -> version
    inputs: Mapped[dict] = mapped_column(JSONB)
    input_hash: Mapped[str] = mapped_column(String(64))
    steps: Mapped[list] = mapped_column(JSONB)
    output: Mapped[dict] = mapped_column(JSONB)
    output_hash: Mapped[str] = mapped_column(String(64))
    created_by: Mapped[str | None] = mapped_column(PersonRef)  # None: the system
    created_at: Mapped[datetime] = created_at()


class CalculationReplayRun(Base):
    """One replay of a sample of calculations (A-162): how many were checked,
    matched, differed (with the expected and actual output hashes) or could
    not be replayed (skipped, with why)."""

    __tablename__ = "calculation_replay_run"
    __table_args__ = (CheckConstraint(in_list("trigger", REPLAY_TRIGGERS), name="trigger"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    trigger: Mapped[str] = mapped_column(String(16))
    started_at: Mapped[datetime]
    finished_at: Mapped[datetime]
    sampled: Mapped[int]
    matched: Mapped[int]
    differed: Mapped[list] = mapped_column(JSONB)  # [{calculation_id, expected, actual}]
    skipped: Mapped[list] = mapped_column(JSONB)  # [{calculation_id, why}]
    run_by: Mapped[str | None] = mapped_column(PersonRef)  # None: the nightly job
