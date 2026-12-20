"""Scorecards: the top of the cascade (docs/domain_model.md, "Scorecards")."""

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models_base import Base, Fraction, Measure, PersonRef, created_at, in_list, uuid_pk

SCORECARD_TYPES = ("JW", "SBU", "FUNCTION", "VEON_HQ")
SCORECARD_STATUSES = ("draft", "published")
# A-69 (11 Oct 2026): whether a measure is better higher or lower; the slider
# uses target ÷ actual for lower-is-better (Developer BRD 6.2 *).
LINE_DIRECTIONS = ("higher", "lower")
# A-139 (26 Oct 2026): how a line's year is counted from its months, for the
# Forecast Agent: the sum of the months (revenue, volumes) or their average
# (NPS, a percentage), since a measure that does not add up cannot be run-rated.
YEAR_COUNTED = ("sum", "average")


class Scorecard(Base):
    __tablename__ = "scorecard"
    __table_args__ = (
        CheckConstraint(in_list("type", SCORECARD_TYPES), name="type"),
        CheckConstraint(in_list("status", SCORECARD_STATUSES), name="status"),
        # The JazzWorld and VEON Group scorecards have no JazzWorld unit; every
        # other type has one (plan R3-1C).
        CheckConstraint(
            "(type IN ('JW', 'VEON_HQ')) = (owner_unit_ref IS NULL)", name="owner_unit"
        ),
        UniqueConstraint("plan_year", "type", "owner_unit_ref", postgresql_nulls_not_distinct=True),
        CheckConstraint("(locked_at IS NULL) = (locked_by IS NULL)", name="locked"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int]
    type: Mapped[str] = mapped_column(String(16))
    owner_unit_ref: Mapped[str | None] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), server_default="draft")
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()
    published_by: Mapped[str | None] = mapped_column(PersonRef)
    published_at: Mapped[datetime | None]
    # The Group CFO's year-end lock of its results (plan R2-3B; A-128; SCR-05 *).
    # After it, results and lines are frozen; a change is a restatement (A-130).
    locked_at: Mapped[datetime | None]
    locked_by: Mapped[str | None] = mapped_column(PersonRef)

    lines: Mapped[list["ScorecardLine"]] = relationship(
        back_populates="scorecard", order_by="ScorecardLine.position"
    )


class ScorecardLine(Base):
    """One measure on a scorecard. Lines are the parents KPIs link to.

    Results (actuals) are not here: each one is a ScorecardActual row
    pointing at this line (release 2, plan R2-1A).
    """

    __tablename__ = "scorecard_line"
    __table_args__ = (
        UniqueConstraint("scorecard_id", "position"),
        CheckConstraint("weight > 0 AND weight <= 1", name="weight"),
        CheckConstraint(in_list("better", LINE_DIRECTIONS), name="better"),
        CheckConstraint(in_list("year_counted", YEAR_COUNTED), name="year_counted"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    scorecard_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("scorecard.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int]
    category: Mapped[str | None] = mapped_column(Text)
    category_weight: Mapped[Decimal | None] = mapped_column(Fraction)
    kpi_name: Mapped[str] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)
    weight: Mapped[Decimal] = mapped_column(Fraction)
    # Optional (A-3). Percentages are of target: 0.900000 = 90% of target.
    target_value: Mapped[Decimal | None] = mapped_column(Measure)
    threshold_pct: Mapped[Decimal | None] = mapped_column(Fraction)
    target_pct: Mapped[Decimal | None] = mapped_column(Fraction)
    stretch_pct: Mapped[Decimal | None] = mapped_column(Fraction)
    source_system: Mapped[str | None] = mapped_column(Text)
    better: Mapped[str] = mapped_column(String(8), server_default="higher")  # A-69
    year_counted: Mapped[str] = mapped_column(String(8), server_default="sum")  # A-139
    # The JazzWorld line a unit or function line supports (A-105).
    supports_line_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("scorecard_line.id"), index=True
    )
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()

    scorecard: Mapped[Scorecard] = relationship(back_populates="lines")


# Section 7: every number shows its kind, its source and when it arrived.
# "Manual" is a source whose kind is "same as its kind", not a kind of its own.
RESULT_TIERS = ("provisional", "closed", "locked", "restated")  # restated: SCR-03 *
RESULT_SOURCES = ("data_warehouse", "finance", "manual_template")
# A-35 (owner, 9 Oct 2026): the period's own figure, or the year so far.
RESULT_BASES = ("period", "ytd")
# Closed and manual numbers need a second Finance person (maker-checker).
CHECK_STATES = ("not_needed", "waiting", "approved", "rejected")


class ScorecardActual(Base):
    """One result for one scorecard line, as its source sent it (section 7;
    SCR-03, SCR-04 *; U-11, A-35). History is kept: a later number is a new
    row, never a change to an old one. Plan R2-3A loads and approves them;
    R2-3B locks and restates them: the lock adds a `locked` copy of each
    line's closed year result, and a restatement a `restated` number with
    its reason, each pointing at the number it is based on.

    - provisional: the data warehouse, daily; no maker, nothing to check.
    - closed: Finance, after month-end close; maker-checker.
    - manual_template: a checked Excel template where no feed exists; its
      kind is the kind of number it stands in for; maker-checker.
    """

    __tablename__ = "scorecard_actual"
    __table_args__ = (
        CheckConstraint(in_list("tier", RESULT_TIERS), name="tier"),
        CheckConstraint(in_list("source", RESULT_SOURCES), name="source"),
        CheckConstraint(in_list("basis", RESULT_BASES), name="basis"),
        CheckConstraint(in_list("check_state", CHECK_STATES), name="check_state"),
        CheckConstraint("period_end >= period_start", name="period"),
        CheckConstraint(
            "checker_person_ref IS NULL OR checker_person_ref <> maker_person_ref",
            name="checker_not_maker",
        ),
        CheckConstraint(
            "(check_state IN ('approved', 'rejected')) = (checker_person_ref IS NOT NULL)",
            name="checked_by",
        ),
        # Numbers a person enters (the template) always name their maker.
        CheckConstraint(
            "source <> 'manual_template' OR maker_person_ref IS NOT NULL", name="manual_maker"
        ),
        # Plan R2-3B: a locked number copies the closed one it locks; a
        # restated number replaces a locked or restated one, with its reason.
        CheckConstraint("tier <> 'locked' OR based_on_id IS NOT NULL", name="locked_based_on"),
        CheckConstraint(
            "tier <> 'restated' OR (based_on_id IS NOT NULL AND restatement_reason IS NOT NULL)",
            name="restated_based_on",
        ),
        Index(None, "line_id", "period_end"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecard_line.id"))
    period_start: Mapped[date]
    period_end: Mapped[date]
    basis: Mapped[str] = mapped_column(String(8))
    value: Mapped[Decimal] = mapped_column(Measure)
    tier: Mapped[str] = mapped_column(String(16))
    source: Mapped[str] = mapped_column(String(32))
    # The batch, file or message it came in, for tracing.
    source_ref: Mapped[str | None] = mapped_column(Text)
    arrived_at: Mapped[datetime] = created_at()
    maker_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    check_state: Mapped[str] = mapped_column(String(16))
    checker_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    checked_at: Mapped[datetime | None]
    check_reason: Mapped[str | None] = mapped_column(Text)
    # The template upload it came in, if any (plan R2-3A).
    upload_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("scorecard_result_upload.id"), index=True
    )
    # The number this one locks or restates (plan R2-3B).
    based_on_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("scorecard_actual.id"))
    restatement_reason: Mapped[str | None] = mapped_column(Text)


class ScorecardResultUpload(Base):
    """One checked Excel template loaded for a scorecard (T-16, A-120). The
    file itself is not kept (T-10 is open): only its name, its SHA-256 and
    the numbers, which are ScorecardActual rows pointing here. The same file
    is never loaded twice for a scorecard."""

    __tablename__ = "scorecard_result_upload"
    __table_args__ = (UniqueConstraint("scorecard_id", "sha256"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    scorecard_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecard.id"), index=True)
    file_name: Mapped[str] = mapped_column(Text)
    sha256: Mapped[str] = mapped_column(String(64))
    row_count: Mapped[int]
    maker_person_ref: Mapped[str] = mapped_column(PersonRef)
    uploaded_at: Mapped[datetime] = created_at()


class PayoutCurve(Base):
    """The slider as a versioned rule (A-126; Developer BRD 5 and 6.2 *):
    the credit at threshold, target and stretch, 0 below threshold, straight
    lines between, the stretch credit as the cap. Each line keeps its own
    threshold, target and stretch levels; the curve says what they pay.
    Version 1 (60 / 100 / 150) is the confirmed curve (IN-01), added by
    migration 0018. Every score names the version it used, so a later one
    never changes a past score."""

    __tablename__ = "payout_curve"
    __table_args__ = (
        CheckConstraint(
            "below_threshold <= at_threshold AND at_threshold <= at_target "
            "AND at_target <= at_stretch",
            name="rising",
        ),
    )

    version: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    # Credits as percentages of the measure's payout: 60.000000 is 60%.
    below_threshold: Mapped[Decimal] = mapped_column(Measure)
    at_threshold: Mapped[Decimal] = mapped_column(Measure)
    at_target: Mapped[Decimal] = mapped_column(Measure)
    at_stretch: Mapped[Decimal] = mapped_column(Measure)  # also the cap
    basis: Mapped[str] = mapped_column(Text)  # where it comes from
    created_at: Mapped[datetime] = created_at()


SCORE_VERSION_KINDS = ("lock", "restatement", "underpin")


class ScorecardScoreVersion(Base):
    """One version of a locked scorecard's score (plan R2-3B; section 4: a
    restatement makes "a new version" and "keeps the original"). Version 1
    is the lock; each approved restatement, and each underpin recorded after
    the lock, adds the next. Each keeps what release 3 needs to replay it:
    every line's number, achievement and credit, the payout curve version
    and the underpin in force. Rows are never updated (a trigger refuses)."""

    __tablename__ = "scorecard_score_version"
    __table_args__ = (
        UniqueConstraint("scorecard_id", "version_no"),
        CheckConstraint(in_list("kind", SCORE_VERSION_KINDS), name="kind"),
        CheckConstraint("underpin_penalty >= 0 AND underpin_penalty <= 1", name="underpin"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    scorecard_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecard.id"), index=True)
    version_no: Mapped[int]
    kind: Mapped[str] = mapped_column(String(16))
    # Percentages at full precision: the weighted sum of the credits, and the
    # same after the underpin (A-134).
    score: Mapped[Decimal] = mapped_column(Measure)
    curve_version: Mapped[int] = mapped_column(ForeignKey("payout_curve.version"))
    underpin_penalty: Mapped[Decimal | None] = mapped_column(Fraction)
    final_score: Mapped[Decimal] = mapped_column(Measure)
    # Per line: line_id, result_id, value, weight, achievement, credit (strings).
    lines: Mapped[list] = mapped_column(JSONB)
    # The restatement or underpin row that made it; none for the lock.
    cause_id: Mapped[uuid.UUID | None]
    reason: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()


class ScorecardUnderpin(Base):
    """The underpin penalty on a scorecard (F38; section 7: "a penalty of up
    to 100% reduces the final company score"), as recorded with its reason,
    the body or person who approved it and their reference (A-133). The
    newest row is in force; a change is a new row (a trigger refuses
    updates). Nobody records one until I-19 is answered (A-132)."""

    __tablename__ = "scorecard_underpin"
    __table_args__ = (CheckConstraint("penalty >= 0 AND penalty <= 1", name="penalty"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    scorecard_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecard.id"), index=True)
    penalty: Mapped[Decimal] = mapped_column(Fraction)
    reason: Mapped[str] = mapped_column(Text)
    approved_by: Mapped[str] = mapped_column(Text)
    approval_reference: Mapped[str] = mapped_column(Text)
    entered_by: Mapped[str] = mapped_column(PersonRef)
    entered_at: Mapped[datetime] = created_at()
