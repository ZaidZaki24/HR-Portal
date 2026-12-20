"""The salary review's merit matrix (plan R3-4A; docs/domain_model.md,
"Release 3: the salary review"; plain BRD section 10; Developer BRD
merit_matrix and 6.8 *; owner's answers A-233 and A-241 to A-245).

- asr_build: one build of a plan year's merit matrices by Rewards, final
  (through the pay gate, on locked ratings) or what-if (at any time, on the
  ratings as they stand, never approved): how many people were assessed, how
  many sit in a matrix and why the rest do not, the settings Rewards gave
  (weights, "no increase" cells, a what-if budget or split), and the rule
  versions and market benchmark it read.
- asr_matrix: one option (A, B or C) of the matrix for one salary-review
  budget, an entity and a currency (A-242), pointing at its engine
  calculation (`merit_matrix`), which keeps the cells, the people and cost
  counted in each and every step. No name and no salary is kept here (A-175).
- asr_matrix_approval: the CPO's approval of one option for a budget; the
  newest for a plan year, entity and currency is in force (A-244).

Plan R3-4B, the pay review desk (A-254 to A-259):

- asr_promotion: a promotion Rewards records before the final build, or its
  withdrawal: the new grade, the promotion increase and a reason (A-257).
  The newest row per person is in force; a build keeps the ids it used.
- asr_desk: the approved matrices applied person by person, once every
  budget of the newest final build has its option approved. The newest desk
  of a year is in force; a new one starts every sheet again.
- asr_sheet: one manager's direct reports in the review (A-255), with the
  manager's unit when the desk opened.
- asr_recommendation: one person's recommendation (an `asr_increment`
  calculation): the cell, raised to the minimum where it applies, and the
  range the manager may set (A-254); its cost and spend for the budget bars.
- asr_adjustment: the manager's final increase for a person, with a reason
  and its own calculation; the newest counts.
- asr_sheet_step: a sheet's moves: submitted, approved by the skip-level or
  the unit CXO, checked by Rewards, or sent back with a reason.
- asr_sign_off: the CPO's sign-off of the year, the Group CEO's of the ELT
  members' increases.
- asr_letter_acknowledgement: a person's one acknowledgement of their
  salary letter, with an optional response (A-258).

Rows are never updated (migration 0028's triggers); DELETE stays only for
removing a test plan year, which cascades.
"""

import uuid
from datetime import datetime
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

BUILD_MODES = ("final", "what_if")  # A-241: a what-if build is never approved
PROMOTION_ACTIONS = ("record", "withdraw")
SHEET_STEPS = ("submitted", "skip_level_approved", "unit_approved", "checked", "sent_back")
SIGN_OFF_SCOPES = ("year", "elt")
OPTIONS = ("A", "B", "C")
REASON_MAX = 1000


def _clock() -> Mapped[datetime]:
    # Two rows in one transaction keep their order (as pay_release_date).
    return mapped_column(server_default=func.clock_timestamp())


def _year() -> Mapped[int]:
    return mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))


class SalaryReviewBuild(Base):
    __tablename__ = "asr_build"
    __table_args__ = (
        UniqueConstraint("plan_year", "build_no"),
        CheckConstraint(in_list("mode", BUILD_MODES), name="mode"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    build_no: Mapped[int]
    mode: Mapped[str] = mapped_column(String(8))
    # The weights of each option, the "no increase" cells and, what-if only,
    # the budget as a percentage of pay and the grade-band split.
    settings: Mapped[dict] = mapped_column(JSONB)
    rule_versions: Mapped[dict] = mapped_column(JSONB)
    benchmark_upload_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("pay_data_upload.id"))
    people: Mapped[int]  # everyone with a pay record, assessed
    in_matrix: Mapped[int]  # of them, placed in a matrix
    left_out: Mapped[dict] = mapped_column(JSONB)  # reason code -> people
    built_by: Mapped[str] = mapped_column(PersonRef)
    built_at: Mapped[datetime] = _clock()
    # Plan R3-4B (A-257): the promotions in force when it was built.
    promotion_ids: Mapped[list] = mapped_column(JSONB, server_default="[]")


class SalaryReviewMatrix(Base):
    __tablename__ = "asr_matrix"
    __table_args__ = (
        UniqueConstraint("build_id", "entity_ref", "currency", "option"),
        CheckConstraint("currency IN ('PKR', 'USD')", name="currency"),
        CheckConstraint(in_list("option", OPTIONS), name="option"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    build_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_build.id", ondelete="CASCADE"))
    entity_ref: Mapped[str] = mapped_column(String(64))
    currency: Mapped[str] = mapped_column(String(3))
    option: Mapped[str] = mapped_column(String(1))
    calculation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calculation.id"))
    # The calculation's output, kept beside it for lists and totals.
    budget_minor: Mapped[int] = mapped_column(BigInteger)
    spend_minor: Mapped[int] = mapped_column(BigInteger)
    people: Mapped[int]
    lifted_by_floor: Mapped[int]
    within_tolerance: Mapped[bool]
    problems: Mapped[list] = mapped_column(JSONB)


class SalaryReviewApproval(Base):
    __tablename__ = "asr_matrix_approval"
    __table_args__ = (
        CheckConstraint("currency IN ('PKR', 'USD')", name="currency"),
        CheckConstraint("reason IS NULL OR btrim(reason) <> ''", name="reason"),
        Index(
            "ix_asr_matrix_approval_plan_year", "plan_year", "entity_ref", "currency", "approved_at"
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    entity_ref: Mapped[str] = mapped_column(String(64))
    currency: Mapped[str] = mapped_column(String(3))
    matrix_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_matrix.id", ondelete="CASCADE"))
    reason: Mapped[str | None] = mapped_column(Text)
    approved_by: Mapped[str] = mapped_column(PersonRef)
    approved_at: Mapped[datetime] = _clock()


# ---- plan R3-4B: the pay review desk ---------------------------------------------------


def _pct() -> Mapped[Decimal]:
    return mapped_column(Numeric(9, 4))


class SalaryReviewPromotion(Base):
    __tablename__ = "asr_promotion"
    __table_args__ = (
        CheckConstraint(in_list("action", PROMOTION_ACTIONS), name="action"),
        CheckConstraint(
            "action = 'withdraw' OR (new_grade IS NOT NULL AND increase_percent IS NOT NULL)",
            name="recorded",
        ),
        CheckConstraint("btrim(reason) <> ''", name="reason"),
        Index("ix_asr_promotion_person", "plan_year", "person_ref", "recorded_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    person_ref: Mapped[str] = mapped_column(PersonRef)
    action: Mapped[str] = mapped_column(String(8))
    new_grade: Mapped[str | None] = mapped_column(String(16))
    increase_percent: Mapped[Decimal | None] = mapped_column(Numeric(6, 1))
    reason: Mapped[str] = mapped_column(Text)
    recorded_by: Mapped[str] = mapped_column(PersonRef)
    recorded_at: Mapped[datetime] = _clock()


class SalaryReviewDesk(Base):
    __tablename__ = "asr_desk"
    __table_args__ = (UniqueConstraint("plan_year", "desk_no"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = _year()
    desk_no: Mapped[int]
    build_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_build.id", ondelete="CASCADE"))
    rule_versions: Mapped[dict] = mapped_column(JSONB)
    people: Mapped[int]  # with a recommendation
    sheets: Mapped[int]
    left_out: Mapped[dict] = mapped_column(JSONB)  # reason code -> people
    opened_by: Mapped[str] = mapped_column(PersonRef)
    opened_at: Mapped[datetime] = _clock()


class SalaryReviewSheet(Base):
    __tablename__ = "asr_sheet"
    __table_args__ = (UniqueConstraint("desk_id", "manager_person_ref"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    desk_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_desk.id", ondelete="CASCADE"))
    # Whose sheet it is: their people's manager when the desk opened, a party to
    # the record as a check-in's manager is. Who may act on it is still read
    # from the access map on every call.
    manager_person_ref: Mapped[str] = mapped_column(PersonRef)
    unit_ref: Mapped[str | None] = mapped_column(String(64))


class SalaryReviewRecommendation(Base):
    __tablename__ = "asr_recommendation"
    __table_args__ = (
        UniqueConstraint("desk_id", "person_ref"),
        CheckConstraint("currency IN ('PKR', 'USD')", name="currency"),
        Index("ix_asr_recommendation_sheet", "sheet_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    desk_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_desk.id", ondelete="CASCADE"))
    sheet_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_sheet.id", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    # The salary-review budget it comes from (A-242): an entity and a currency.
    budget_entity_ref: Mapped[str] = mapped_column(String(64))
    currency: Mapped[str] = mapped_column(String(3))
    grade_band: Mapped[str] = mapped_column(String(32))
    rating: Mapped[str] = mapped_column(String(2))
    cr_band: Mapped[str] = mapped_column(String(32))
    elt: Mapped[bool]  # signed off by the Group CEO (A-255)
    promoted: Mapped[bool]
    calculation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calculation.id"))
    recommended_percent: Mapped[Decimal] = _pct()
    low_percent: Mapped[Decimal] = _pct()
    high_percent: Mapped[Decimal] = _pct()
    cost_minor: Mapped[int] = mapped_column(BigInteger)
    recommended_spend_minor: Mapped[int] = mapped_column(BigInteger)


class SalaryReviewAdjustment(Base):
    __tablename__ = "asr_adjustment"
    __table_args__ = (
        CheckConstraint("btrim(reason) <> ''", name="reason"),
        Index("ix_asr_adjustment_recommendation", "recommendation_id", "adjusted_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    recommendation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("asr_recommendation.id", ondelete="CASCADE")
    )
    percent: Mapped[Decimal] = _pct()
    reason: Mapped[str] = mapped_column(Text)
    calculation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calculation.id"))
    spend_minor: Mapped[int] = mapped_column(BigInteger)
    adjusted_by: Mapped[str] = mapped_column(PersonRef)
    adjusted_at: Mapped[datetime] = _clock()


class SalaryReviewSheetStep(Base):
    __tablename__ = "asr_sheet_step"
    __table_args__ = (
        CheckConstraint(in_list("step", SHEET_STEPS), name="step"),
        CheckConstraint(
            "step <> 'sent_back' OR (reason IS NOT NULL AND btrim(reason) <> '')",
            name="sent_back_reason",
        ),
        Index("ix_asr_sheet_step_sheet", "sheet_id", "at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    sheet_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_sheet.id", ondelete="CASCADE"))
    step: Mapped[str] = mapped_column(String(24))
    reason: Mapped[str | None] = mapped_column(Text)
    by_ref: Mapped[str] = mapped_column(PersonRef)
    at: Mapped[datetime] = _clock()


class SalaryReviewSignOff(Base):
    __tablename__ = "asr_sign_off"
    __table_args__ = (
        UniqueConstraint("desk_id", "scope"),
        CheckConstraint(in_list("scope", SIGN_OFF_SCOPES), name="scope"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    desk_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_desk.id", ondelete="CASCADE"))
    scope: Mapped[str] = mapped_column(String(8))
    reason: Mapped[str | None] = mapped_column(Text)
    signed_by: Mapped[str] = mapped_column(PersonRef)
    signed_at: Mapped[datetime] = _clock()


class SalaryReviewLetterAcknowledgement(Base):
    __tablename__ = "asr_letter_acknowledgement"
    __table_args__ = (UniqueConstraint("desk_id", "person_ref"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    desk_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_desk.id", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    response: Mapped[str | None] = mapped_column(Text)
    acknowledged_at: Mapped[datetime] = _clock()
