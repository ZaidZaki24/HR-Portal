"""The fairness test's reports (plan R3-2C; plain BRD sections 8 and 13;
Developer BRD RAT-13 and section 12 *; owner's answers A-252 and A-253).

- fairness_report: one run of the four-fifths test on a plan year's ratings
  or, from plan R3-4B, its increments (A-259), counts by group only: for
  gender, age band, entity and location, each group's people and top count
  (EE; for increments, at or above the median increase), its rate and that
  rate against the highest group's. Run at the CPO's lock (on the locked
  ratings) or the pay review's sign-off (on the final increases), and on
  demand by Rewards or the CPO (as they stand, not final).

Never updated (migration 0030's triggers); DELETE stays only for removing a
test plan year, which cascades.
"""

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, ForeignKey, Index, Numeric, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, in_list, uuid_pk

# Plan R3-4B (A-259): increments join, counted at or above the median increase.
REPORT_KINDS = ("ratings", "increments")
BASES = ("locked", "signed_off", "as_it_stands")
TRIGGERS = ("lock", "sign_off", "manual")


class FairnessReport(Base):
    __tablename__ = "fairness_report"
    __table_args__ = (
        CheckConstraint(in_list("kind", REPORT_KINDS), name="kind"),
        CheckConstraint(in_list("basis", BASES), name="basis"),
        CheckConstraint(in_list("trigger", TRIGGERS), name="trigger"),
        Index("ix_fairness_report_year", "plan_year", "run_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(16))
    basis: Mapped[str] = mapped_column(String(16))
    trigger: Mapped[str] = mapped_column(String(8))
    # Ratings: the rating counted as top (A-253: EE). Increments: none; the
    # median final increase, at or above which a person counts (A-259).
    top_code: Mapped[str | None] = mapped_column(String(2))
    median_percent: Mapped[Decimal | None] = mapped_column(Numeric(9, 4))
    min_group: Mapped[int]  # a smaller group is "too few to test"
    threshold_percent: Mapped[Decimal] = mapped_column(Numeric(5, 2))  # 80: four-fifths
    people: Mapped[int]  # everyone rated with a rating, in the test
    # [{dimension, not_recorded, highest, failed,
    #   groups: [{key, label, people, top, rate, ratio, status}]}]
    results: Mapped[list] = mapped_column(JSONB)
    failed: Mapped[bool]
    run_by: Mapped[str] = mapped_column(PersonRef)
    run_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
