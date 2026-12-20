"""The bonus: who is in it and what each person is paid (plan R3-3A;
docs/domain_model.md, "Release 3: the bonus"; plain BRD section 9; Developer
BRD eligibility_snapshot and 6.5 *; owner's answers A-201 to A-212 of
30 Oct 2026).

- sti_snapshot, sti_snapshot_person: Rewards' eligibility snapshot of a plan
  year, everyone with a pay record: eligible, not eligible or waiting (a
  leaver the HRBP has not marked, A-206), with the year cut into segments and
  each segment's days, tier and kind of unit. No salary is kept here (A-175).
- sti_exception: the HRBP's "bring in" or "leave out", and its undoing (A-208).
- sti_leaver: the HRBP's good leaver or resigned (A-206).
- sti_target: Rewards' own target for one person, or back to the tier's
  (A-201; Developer BRD STI-02 *).
- sti_run, sti_result: a run of the bonus over a snapshot, final (through the
  pay gate) or what-if, and each person's outcome; a calculated outcome
  points at its engine calculation, which keeps every step (A-163, A-211).

Plan R3-3B (owner's answers A-228 to A-231):
- sti_pool: the pool a run draws from, per currency: pool at target, funded
  pool and what was used, pointing at its engine calculation.
- sti_pool_decision: the CPO's decision about what remains of a pool.
- sti_accrual: Finance's quarterly accrual for FP&A, from the Forecast
  Agent's likely score or Finance's own estimate.

Plan R3-3C (owner's answers A-247 to A-249):
- sti_approval: a People Committee member's approval or rejection of a final
  or restatement run, with a reason (STI-11 *). The newest approved run is
  the one in force.
- sti_run.restates_run_id, sti_result.previous_minor and difference_minor: a
  restatement run recalculates everyone over the snapshot of the run it
  restates and keeps each person's difference; the original is kept (6.9 *).
- sti_letter_acknowledgement: the person's one acknowledgement of their
  bonus letter, with an optional response (STI-10 *).
- sti_recovery: the CPO's decision about one person's overpaid amount after
  an approved restatement, recover or not (D-I); it moves no money.

The newest row of an exception, leaver mark, target, pool decision,
accrual or recovery decision counts. Every table is never updated (migration 0025's and 0027's
triggers); DELETE stays only for removing a test plan year, which cascades
(as the ratings).
"""

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, in_list, uuid_pk

SNAPSHOT_STATUSES = ("eligible", "not_eligible", "waiting")
# "include" brings in someone the rules leave out, "exclude" the reverse,
# "none" undoes the one before (A-208).
EXCEPTION_EFFECTS = ("include", "exclude", "none")
LEAVER_KINDS = ("good_leaver", "resigned")  # A-206
RUN_MODES = ("final", "what_if", "restatement")  # A-211, A-249
APPROVAL_DECISIONS = ("approved", "rejected")  # A-247
RECOVERY_DECISIONS = ("recover", "waive")  # A-249, D-I
RESULT_STATUSES = ("calculated", "stopped", "not_eligible", "waiting")
# Where an accrual's score comes from (A-230): the Forecast Agent's likely
# value, or Finance's own estimate (with a reason).
ACCRUAL_SOURCES = ("forecast", "estimate")

REASON_MAX = 1000


def _filled(column: str) -> str:
    return f"btrim({column}) <> ''"


def _clock() -> Mapped[datetime]:
    # Two changes in one transaction keep their order (as pay_release_date).
    return mapped_column(server_default=func.clock_timestamp())


def _year() -> Mapped[int]:
    return mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))


class StiSnapshot(Base):
    __tablename__ = "sti_snapshot"
    __table_args__ = (UniqueConstraint("plan_year", "snapshot_no"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    snapshot_no: Mapped[int]
    # The versions of sti_eligibility and sti_tiers it read.
    rule_versions: Mapped[dict] = mapped_column(JSONB)
    people: Mapped[int]
    eligible: Mapped[int]
    waiting: Mapped[int]
    # Who changed since the snapshot before (A-208): person_ref, before, after.
    changes: Mapped[list] = mapped_column(JSONB)
    taken_by: Mapped[str] = mapped_column(PersonRef)
    taken_at: Mapped[datetime] = _clock()


class StiSnapshotPerson(Base):
    __tablename__ = "sti_snapshot_person"
    __table_args__ = (
        UniqueConstraint("snapshot_id", "person_ref"),
        CheckConstraint(in_list("status", SNAPSHOT_STATUSES), name="status"),
        CheckConstraint(
            "leaver_kind IS NULL OR " + in_list("leaver_kind", LEAVER_KINDS), name="leaver_kind"
        ),
        CheckConstraint(
            "exception_effect IS NULL OR " + in_list("exception_effect", EXCEPTION_EFFECTS[:2]),
            name="exception_effect",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    snapshot_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sti_snapshot.id", ondelete="CASCADE")
    )
    person_ref: Mapped[str] = mapped_column(PersonRef)
    status: Mapped[str] = mapped_column(String(16))
    # Stable codes: why not eligible or waiting, and what was set aside.
    reasons: Mapped[list] = mapped_column(JSONB)
    fte: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    joined_on: Mapped[date | None]
    left_on: Mapped[date | None]
    leaver_kind: Mapped[str | None] = mapped_column(String(16))
    exception_effect: Mapped[str | None] = mapped_column(String(8))
    # Each segment inside the year: starts_on, ends_on, days, entity_ref,
    # unit_ref, unit_kind, grade, tier_code, target_tier_code, days_out.
    segments: Mapped[list] = mapped_column(JSONB)


class StiException(Base):
    __tablename__ = "sti_exception"
    __table_args__ = (
        CheckConstraint(in_list("effect", EXCEPTION_EFFECTS), name="effect"),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint("set_by <> person_ref", name="not_self"),
        Index("ix_sti_exception_plan_year", "plan_year", "person_ref", "set_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    person_ref: Mapped[str] = mapped_column(PersonRef)
    effect: Mapped[str] = mapped_column(String(8))
    reason: Mapped[str] = mapped_column(Text)
    set_by: Mapped[str] = mapped_column(PersonRef)
    set_at: Mapped[datetime] = _clock()


class StiLeaver(Base):
    __tablename__ = "sti_leaver"
    __table_args__ = (
        CheckConstraint(in_list("kind", LEAVER_KINDS), name="kind"),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint("set_by <> person_ref", name="not_self"),
        Index("ix_sti_leaver_plan_year", "plan_year", "person_ref", "set_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    person_ref: Mapped[str] = mapped_column(PersonRef)
    kind: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str] = mapped_column(Text)
    set_by: Mapped[str] = mapped_column(PersonRef)
    set_at: Mapped[datetime] = _clock()


class StiTarget(Base):
    __tablename__ = "sti_target"
    __table_args__ = (
        CheckConstraint(
            "target_percent IS NULL OR (target_percent > 0 AND target_percent <= 1000)",
            name="target_percent",
        ),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint("set_by <> person_ref", name="not_self"),
        Index("ix_sti_target_plan_year", "plan_year", "person_ref", "set_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    person_ref: Mapped[str] = mapped_column(PersonRef)
    # Percent of annual base, as the tiers' (40 = 4.8 salaries); None: the tier's again.
    target_percent: Mapped[Decimal | None] = mapped_column(Numeric(12, 6))
    reason: Mapped[str] = mapped_column(Text)
    set_by: Mapped[str] = mapped_column(PersonRef)
    set_at: Mapped[datetime] = _clock()


class StiRun(Base):
    __tablename__ = "sti_run"
    __table_args__ = (
        UniqueConstraint("plan_year", "run_no"),
        CheckConstraint(in_list("mode", RUN_MODES), name="mode"),
        CheckConstraint("(mode = 'restatement') = (restates_run_id IS NOT NULL)", name="restates"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    run_no: Mapped[int]
    mode: Mapped[str] = mapped_column(String(16))
    # A restatement: the run in force it recalculates (A-249).
    restates_run_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sti_run.id", ondelete="CASCADE")
    )
    snapshot_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sti_snapshot.id", ondelete="CASCADE")
    )
    rule_versions: Mapped[dict] = mapped_column(JSONB)
    people: Mapped[int]
    calculated: Mapped[int]
    stopped: Mapped[int]
    run_by: Mapped[str] = mapped_column(PersonRef)
    run_at: Mapped[datetime] = _clock()


class StiResult(Base):
    __tablename__ = "sti_result"
    __table_args__ = (
        UniqueConstraint("run_id", "person_ref"),
        CheckConstraint(in_list("status", RESULT_STATUSES), name="status"),
        CheckConstraint(
            "(status = 'calculated') = (calculation_id IS NOT NULL)", name="calculated"
        ),
        CheckConstraint("currency IS NULL OR currency IN ('PKR', 'USD')", name="currency"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sti_run.id", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    status: Mapped[str] = mapped_column(String(16))
    reasons: Mapped[list] = mapped_column(JSONB)
    calculation_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("calculation.id"))
    # The calculation's output, kept beside it for lists and totals.
    currency: Mapped[str | None] = mapped_column(String(3))
    salaries: Mapped[Decimal | None] = mapped_column(Numeric(20, 10))
    payout_minor: Mapped[int | None] = mapped_column(BigInteger)
    # A restatement only (A-249): the payout in the run it restates (None:
    # none then) and the difference, new minus old, none counted as 0.
    previous_minor: Mapped[int | None] = mapped_column(BigInteger)
    difference_minor: Mapped[int | None] = mapped_column(BigInteger)


class StiApproval(Base):
    """A People Committee member's decision on a final or restatement run
    (plan R3-3C; plain BRD section 9: "The calculated result goes to the
    People Committee for approval"; STI-11 *; A-247). One per run; a
    rejected run is never approved later: Rewards runs again."""

    __tablename__ = "sti_approval"
    __table_args__ = (
        UniqueConstraint("run_id"),
        CheckConstraint(in_list("decision", APPROVAL_DECISIONS), name="decision"),
        CheckConstraint(_filled("reason"), name="reason"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sti_run.id", ondelete="CASCADE"))
    decision: Mapped[str] = mapped_column(String(8))
    reason: Mapped[str] = mapped_column(Text)  # or the meeting's minute reference
    decided_by: Mapped[str] = mapped_column(PersonRef)
    decided_at: Mapped[datetime] = _clock()


class StiLetterAcknowledgement(Base):
    """The person's acknowledgement of their bonus letter from one run, with an
    optional response (plan R3-3C; STI-10 *; A-248). Once per letter."""

    __tablename__ = "sti_letter_acknowledgement"
    __table_args__ = (UniqueConstraint("run_id", "person_ref"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sti_run.id", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    response: Mapped[str | None] = mapped_column(Text)
    acknowledged_at: Mapped[datetime] = _clock()


class StiRecovery(Base):
    """The CPO's decision about one person's overpaid amount in an approved
    restatement: recover it or not, with a reason (plan R3-3C; Developer BRD
    6.9 *: "Clawback of an overpaid amount needs a CPO decision and follows
    policy"; D-I; A-249). A record; it moves no money."""

    __tablename__ = "sti_recovery"
    __table_args__ = (
        CheckConstraint(in_list("decision", RECOVERY_DECISIONS), name="decision"),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint("currency IN ('PKR', 'USD')", name="currency"),
        CheckConstraint("overpaid_minor > 0", name="overpaid"),
        Index("ix_sti_recovery_run", "run_id", "person_ref", "decided_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sti_run.id", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    currency: Mapped[str] = mapped_column(String(3))
    overpaid_minor: Mapped[int] = mapped_column(BigInteger)  # what it was about
    decision: Mapped[str] = mapped_column(String(8))
    reason: Mapped[str] = mapped_column(Text)
    decided_by: Mapped[str] = mapped_column(PersonRef)
    decided_at: Mapped[datetime] = _clock()


class StiPool(Base):
    """The pool a run draws from, in one currency (plan R3-3B; Developer BRD
    6.6 *; A-228): pool at target, funded pool and what was used, written with
    the run and pointing at the engine calculation that worked it out. What
    remains is funded minus used, worked out on reading."""

    __tablename__ = "sti_pool"
    __table_args__ = (
        UniqueConstraint("run_id", "currency"),
        CheckConstraint("currency IN ('PKR', 'USD')", name="currency"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sti_run.id", ondelete="CASCADE"))
    currency: Mapped[str] = mapped_column(String(3))
    calculation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calculation.id"))
    # The calculation's output, kept beside it for lists and totals.
    people: Mapped[int]  # eligible people with a target in this currency
    without_target: Mapped[int]  # eligible, but their tier lists no target
    calculated: Mapped[int]  # payouts that make up `utilised_minor`
    pool_at_target_minor: Mapped[int] = mapped_column(BigInteger)
    jw_score_percent: Mapped[Decimal | None] = mapped_column(Numeric(20, 10))
    funded_minor: Mapped[int | None] = mapped_column(BigInteger)  # none without a score
    utilised_minor: Mapped[int] = mapped_column(BigInteger)


class StiPoolDecision(Base):
    """The CPO's decision about what remains of a pool (plan R3-3B; Developer
    BRD 6.6 *: "a Judgment case for the CPO. The engine never auto-distributes
    the remainder"; A-231). A record of who decided what, when and why, with the
    remaining amount it was about; it moves no money. The newest of a plan
    year and currency is the standing decision; the earlier ones are history."""

    __tablename__ = "sti_pool_decision"
    __table_args__ = (
        CheckConstraint("currency IN ('PKR', 'USD')", name="currency"),
        CheckConstraint(_filled("decision"), name="decision"),
        CheckConstraint(_filled("reason"), name="reason"),
        Index("ix_sti_pool_decision_plan_year", "plan_year", "currency", "decided_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sti_run.id", ondelete="CASCADE"))
    currency: Mapped[str] = mapped_column(String(3))
    remaining_minor: Mapped[int] = mapped_column(BigInteger)  # what it was about, then
    decision: Mapped[str] = mapped_column(Text)
    reason: Mapped[str] = mapped_column(Text)
    decided_by: Mapped[str] = mapped_column(PersonRef)
    decided_at: Mapped[datetime] = _clock()


class StiAccrual(Base):
    """One quarterly accrual of the bonus for FP&A (plan R3-3B; Developer BRD
    6.6 *, STI-08 *; A-229, A-230): Finance's choice of score (the Forecast
    Agent's likely value or Finance's own estimate, with a reason), the people
    it covered, and per currency the engine calculation with the pool at
    target, the projected pool, the amount accrued so far, this quarter's
    charge and the movement against the last accrual. Redoing a quarter is a
    new version; the newest of a quarter counts."""

    __tablename__ = "sti_accrual"
    __table_args__ = (
        UniqueConstraint("plan_year", "quarter", "version_no"),
        CheckConstraint("quarter BETWEEN 1 AND 4", name="quarter"),
        CheckConstraint(in_list("source", ACCRUAL_SOURCES), name="source"),
        CheckConstraint(
            "source <> 'estimate' OR (reason IS NOT NULL AND btrim(reason) <> '')",
            name="estimate_reason",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    quarter: Mapped[int]
    version_no: Mapped[int]
    source: Mapped[str] = mapped_column(String(8))
    score_percent: Mapped[Decimal] = mapped_column(Numeric(20, 10))
    # forecast: the scorecard, the month it was made from and its range;
    # estimate: empty.
    score_detail: Mapped[dict] = mapped_column(JSONB)
    reason: Mapped[str | None] = mapped_column(Text)
    snapshot_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sti_snapshot.id", ondelete="CASCADE")
    )
    elapsed_days: Mapped[int]  # days of the year gone at the end of the quarter
    # Per currency: the calculation's id and its output.
    amounts: Mapped[dict] = mapped_column(JSONB)
    made_by: Mapped[str] = mapped_column(PersonRef)
    made_at: Mapped[datetime] = _clock()
