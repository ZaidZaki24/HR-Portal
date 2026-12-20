"""Goals and KPIs (docs/domain_model.md, "Goals and KPIs")."""

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Identity,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models_base import Base, Fraction, Measure, PersonRef, created_at, in_list, uuid_pk

KPI_TYPES = ("quant_up", "quant_down", "milestone", "qualitative")
# Goal state machine: drafted -> submitted -> agreed -> active -> closed.
GOAL_STATES = ("drafted", "submitted", "agreed", "active", "closed")
CONFIDENCE = ("on_track", "at_risk", "off_track")
TEAM_KPI_SCOPES = ("line", "unit")

# Only one of the parent columns may be set. Submission needs exactly one;
# that rule is enforced by the goals service, because a draft may have none.
# parent_kpi_id: a goal of the person's direct manager (A-105).
PARENT_AT_MOST_ONE = "num_nonnulls(parent_line_id, parent_team_kpi_id, parent_kpi_id) <= 1"


class TeamKpi(Base):
    """A KPI given to many people at once (R-01): line manager for their own
    line, unit CXO for the whole unit. Giving it creates one individual KPI per
    person, each with this team KPI as its parent."""

    __tablename__ = "team_kpi"
    __table_args__ = (
        CheckConstraint(in_list("kpi_type", KPI_TYPES), name="kpi_type"),
        CheckConstraint(in_list("assign_scope", TEAM_KPI_SCOPES), name="assign_scope"),
        # A unit-wide team KPI names the unit it is for; a line one does not.
        CheckConstraint("(assign_scope = 'unit') = (unit_ref IS NOT NULL)", name="unit_scope"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int]
    owner_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    assign_scope: Mapped[str] = mapped_column(String(8))
    # For assign_scope "unit": the unit the CXO gives it across (they may cover several).
    unit_ref: Mapped[str | None] = mapped_column(String(64))
    parent_line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecard_line.id"), index=True)
    kpi_type: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)
    baseline: Mapped[Decimal | None] = mapped_column(Measure)
    threshold: Mapped[Decimal | None] = mapped_column(Measure)
    target: Mapped[Decimal | None] = mapped_column(Measure)
    stretch: Mapped[Decimal | None] = mapped_column(Measure)
    due_date: Mapped[date | None]
    evidence_source: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()
    closed_at: Mapped[datetime | None]


class Kpi(Base):
    """An individual KPI: its identity, owner and workflow state.

    Everything the employee or manager can change lives in KpiVersion, so old
    and new values are both kept (section 5, mid-year change).
    """

    __tablename__ = "kpi"
    __table_args__ = (CheckConstraint(in_list("status", GOAL_STATES), name="status"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int]
    owner_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    status: Mapped[str] = mapped_column(String(16), server_default="drafted")
    # Set when the KPI was created by giving a team KPI to many people.
    from_team_kpi_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("team_kpi.id"))
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()
    closed_at: Mapped[datetime | None]
    closed_reason: Mapped[str | None] = mapped_column(Text)

    versions: Mapped[list["KpiVersion"]] = relationship(
        back_populates="kpi", order_by="KpiVersion.version_no", foreign_keys="KpiVersion.kpi_id"
    )


class KpiVersion(Base):
    """One version of a KPI's content. A version is edited in place only while
    the KPI is drafted; after submission every change is a new version."""

    __tablename__ = "kpi_version"
    __table_args__ = (
        UniqueConstraint("kpi_id", "version_no"),
        CheckConstraint(in_list("kpi_type", KPI_TYPES), name="kpi_type"),
        CheckConstraint(PARENT_AT_MOST_ONE, name="one_parent"),
        CheckConstraint("weight IS NULL OR (weight > 0 AND weight <= 1)", name="weight"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kpi_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("kpi.id", ondelete="CASCADE"))
    version_no: Mapped[int]
    parent_line_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("scorecard_line.id"), index=True
    )
    parent_team_kpi_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("team_kpi.id"), index=True
    )
    parent_kpi_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("kpi.id"), index=True)
    kpi_type: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)
    baseline: Mapped[Decimal | None] = mapped_column(Measure)
    threshold: Mapped[Decimal | None] = mapped_column(Measure)
    target: Mapped[Decimal | None] = mapped_column(Measure)
    stretch: Mapped[Decimal | None] = mapped_column(Measure)
    due_date: Mapped[date | None]
    evidence_source: Mapped[str | None] = mapped_column(Text)
    weight: Mapped[Decimal | None] = mapped_column(Fraction)
    # Set when the Goal Agent's draft was the starting point (accept or edit).
    agent_suggestion_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("agent_suggestion.id"))
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()
    agreed_by: Mapped[str | None] = mapped_column(PersonRef)
    agreed_at: Mapped[datetime | None]

    kpi: Mapped[Kpi] = relationship(back_populates="versions", foreign_keys=[kpi_id])


class KpiProgress(Base):
    """The monthly progress row: actual, confidence colour, optional evidence."""

    __tablename__ = "kpi_progress"
    __table_args__ = (
        UniqueConstraint("kpi_id", "period"),
        CheckConstraint(in_list("confidence", CONFIDENCE), name="confidence"),
        CheckConstraint("extract(day from period) = 1", name="period_is_month"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kpi_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("kpi.id", ondelete="CASCADE"))
    period: Mapped[date]  # first day of the month
    actual: Mapped[Decimal | None] = mapped_column(Measure)
    confidence: Mapped[str] = mapped_column(String(16))
    evidence_url: Mapped[str | None] = mapped_column(Text)
    entered_by: Mapped[str] = mapped_column(PersonRef)
    entered_at: Mapped[datetime] = created_at()


TIMING_KINDS = ("enter", "agree")


class KpiTiming(Base):
    """How long one KPI took to enter or to agree, for the 3-minute target
    (plain BRD section 5; Developer BRD: "KPI entered or accepted in under
    three minutes (median), measured in product" *; plan 3A).

    - enter: from opening Add a KPI (or a draft's edit page) to submitting it.
    - agree: from the line manager opening a submitted KPI to agreeing it.

    Timed in the browser, sent with the submit or agree, stored with nobody's
    name: the CPO sees monthly medians only (owner, 9 Oct 2026). Append-only.
    """

    __tablename__ = "kpi_timing"
    __table_args__ = (
        CheckConstraint(in_list("kind", TIMING_KINDS), name="kind"),
        CheckConstraint("seconds > 0", name="seconds"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    kind: Mapped[str] = mapped_column(String(8))
    kpi_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("kpi.id", ondelete="CASCADE"), index=True)
    seconds: Mapped[int]
    recorded_at: Mapped[datetime] = created_at()
