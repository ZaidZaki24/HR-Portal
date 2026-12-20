"""Pay holds and the CPO's release dates (plan R3-1B; docs/domain_model.md,
"Release 3: pay access and holds"; owner's answers A-174 to A-188).

- pay_hold: a compliance or disciplinary case's hold on a person's bonus,
  increment or both (plain BRD section 4; Developer BRD pay_hold *). The
  numbers are still calculated; release waits until the hold is lifted.
  Compliance raises and lifts it (A-182, A-183), through PAY_HOLD_MACHINE.
  Lifting fills in who, when and why once; a hold is never deleted.
- pay_release_date: the CPO's release date of a plan year's ratings or pay
  (A-179). Each change is a new row, never updated; the newest of each
  plan year and kind is the date in force.

Salaries, FTE and segments are not here: they stay in the people source and
are read through `PeopleDirectory.pay_record` (A-175).
"""

import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at, in_list, uuid_pk

HOLD_TYPES = ("compliance", "disciplinary", "other")  # Developer BRD pay_hold *
HOLD_APPLIES_TO = ("bonus", "increment", "both")  # "STI / ASR / both" *
HOLD_STATUSES = ("raised", "lifted")
RELEASE_KINDS = ("ratings", "pay")


class PayHold(Base):
    __tablename__ = "pay_hold"
    __table_args__ = (
        CheckConstraint(in_list("hold_type", HOLD_TYPES), name="hold_type"),
        CheckConstraint(in_list("applies_to", HOLD_APPLIES_TO), name="applies_to"),
        CheckConstraint(in_list("status", HOLD_STATUSES), name="status"),
        CheckConstraint("btrim(case_reference) <> '' AND btrim(reason) <> ''", name="filled"),
        CheckConstraint(
            "(status = 'lifted') = (lifted_by IS NOT NULL AND lifted_at IS NOT NULL "
            "AND btrim(coalesce(lift_reason, '')) <> '')",
            name="lifted",
        ),
        CheckConstraint("raised_by <> person_ref", name="not_self"),
        Index(None, "person_ref", "status"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    person_ref: Mapped[str] = mapped_column(PersonRef)
    hold_type: Mapped[str] = mapped_column(String(16))
    applies_to: Mapped[str] = mapped_column(String(16))
    case_reference: Mapped[str] = mapped_column(Text)
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), server_default="raised")
    raised_by: Mapped[str] = mapped_column(PersonRef)
    raised_at: Mapped[datetime] = created_at()
    lifted_by: Mapped[str | None] = mapped_column(PersonRef)
    lifted_at: Mapped[datetime | None]
    lift_reason: Mapped[str | None] = mapped_column(Text)


class PayReleaseDate(Base):
    __tablename__ = "pay_release_date"
    __table_args__ = (
        CheckConstraint(in_list("kind", RELEASE_KINDS), name="kind"),
        CheckConstraint("btrim(reason) <> ''", name="reason"),
        Index(None, "plan_year_id", "kind"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plan_year.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(16))
    release_on: Mapped[date]
    reason: Mapped[str] = mapped_column(Text)
    set_by: Mapped[str] = mapped_column(PersonRef)
    # The moment of the insert, not the transaction's start, so two changes in
    # one transaction keep their order.
    set_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
