"""Pay disputes (plan R3-5B, second half; plain BRD section 13: "Any employee
can query a rating or a pay outcome through the Pay Explainer or a formal
dispute. The query and the answer are logged"; owner's answers A-282, A-283,
A-288 to A-291).

- pay_dispute: one person's dispute of one element (bonus, merit or
  promotion) of one plan year's letters. Each step fills its own columns
  once: Rewards' check, the HRBP's decision, the person's escalation, the
  CPO's final decision (A-291), and, for a recalculated figure, what settled
  it (A-288): a bonus restatement, or an approved correction. The moves are
  recorded by PAY_DISPUTE_MACHINE (workflow_transition and the audit log);
  the row keeps where it stands.
- pay_correction: Rewards' correction of one person's merit or promotion
  increase after a recalculated dispute (A-288, A-293): the engine's new
  `asr_increment` calculation, re-read from the records against the
  signed-off desk's approved matrix, beside the one it replaces; the CPO
  approves or rejects it, and on a lower figure says recover or waive
  (A-294). The signed-off desk never changes (A-255).
"""

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at, in_list, uuid_pk

PAY_DISPUTE_ELEMENTS = ("bonus", "merit", "promotion")  # as the payroll file's (A-270)
PAY_DISPUTE_STATES = ("raised", "checked", "decided", "escalated", "closed")
# stands: the figure stands; recalculated: it is corrected through the
# element's own path (A-288).
PAY_DISPUTE_OUTCOMES = ("stands", "recalculated")
REASON_MAX = 2000
CORRECTION_ELEMENTS = ("merit", "promotion")
CORRECTION_STATES = ("waiting", "approved", "rejected")
OVERPAID_DECISIONS = ("recover", "waive")  # A-294


def _filled(column: str) -> str:
    return f"btrim(coalesce({column}, '')) <> ''"


class PayDispute(Base):
    __tablename__ = "pay_dispute"
    __table_args__ = (
        UniqueConstraint("plan_year", "person_ref", "element"),
        CheckConstraint(in_list("element", PAY_DISPUTE_ELEMENTS), name="element"),
        CheckConstraint(in_list("status", PAY_DISPUTE_STATES), name="status"),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint(
            "(status <> 'raised') = (checked_by IS NOT NULL AND checked_at IS NOT NULL "
            f"AND {_filled('check_note')})",
            name="checked",
        ),
        CheckConstraint(
            "(status IN ('decided', 'escalated', 'closed')) = (decided_by IS NOT NULL "
            f"AND decided_at IS NOT NULL AND outcome IS NOT NULL AND {_filled('decision_reason')})",
            name="decided",
        ),
        CheckConstraint(
            f"(status IN ('escalated', 'closed')) = (escalated_at IS NOT NULL "
            f"AND {_filled('escalation_reason')})",
            name="escalated",
        ),
        CheckConstraint(
            "(status = 'closed') = (final_by IS NOT NULL AND final_at IS NOT NULL "
            f"AND final_outcome IS NOT NULL AND {_filled('final_reason')})",
            name="final",
        ),
        CheckConstraint(
            f"{in_list('outcome', PAY_DISPUTE_OUTCOMES)} OR outcome IS NULL", name="outcome"
        ),
        CheckConstraint(
            f"{in_list('final_outcome', PAY_DISPUTE_OUTCOMES)} OR final_outcome IS NULL",
            name="final_outcome",
        ),
        CheckConstraint("(settled_at IS NULL) = (settled_by IS NULL)", name="settled"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    element: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), server_default="raised")
    reason: Mapped[str] = mapped_column(Text)
    raised_at: Mapped[datetime] = created_at()
    # Rewards' check of the calculation's inputs against the record (A-282).
    checked_by: Mapped[str | None] = mapped_column(PersonRef)
    check_note: Mapped[str | None] = mapped_column(Text)
    checked_at: Mapped[datetime | None]
    # The decision of the HRBP covering the person (the CPO where none does).
    decided_by: Mapped[str | None] = mapped_column(PersonRef)
    outcome: Mapped[str | None] = mapped_column(String(16))
    decision_reason: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None]
    escalation_reason: Mapped[str | None] = mapped_column(Text)
    escalated_at: Mapped[datetime | None]
    # The CPO's final decision on an escalation.
    final_by: Mapped[str | None] = mapped_column(PersonRef)
    final_outcome: Mapped[str | None] = mapped_column(String(16))
    final_reason: Mapped[str | None] = mapped_column(Text)
    final_at: Mapped[datetime | None]
    # What settled a recalculated figure (A-288): Rewards names the bonus
    # restatement, or the CPO approves a correction.
    settled_by: Mapped[str | None] = mapped_column(PersonRef)
    settled_at: Mapped[datetime | None]
    settled_run_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sti_run.id", ondelete="SET NULL")
    )
    settled_correction_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("pay_correction.id", ondelete="SET NULL", use_alter=True)
    )
    settlement_note: Mapped[str | None] = mapped_column(Text)


class PayCorrection(Base):
    __tablename__ = "pay_correction"
    __table_args__ = (
        CheckConstraint(in_list("element", CORRECTION_ELEMENTS), name="element"),
        CheckConstraint(in_list("status", CORRECTION_STATES), name="status"),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint(
            "(status = 'waiting') = (decided_by IS NULL AND decided_at IS NULL)", name="decided"
        ),
        CheckConstraint(
            f"status <> 'rejected' OR {_filled('decision_reason')}", name="rejected_reason"
        ),
        CheckConstraint(
            f"{in_list('overpaid', OVERPAID_DECISIONS)} OR overpaid IS NULL", name="overpaid"
        ),
        CheckConstraint(
            "(promotion_grade IS NULL) = (promotion_percent IS NULL)", name="promotion"
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    dispute_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("pay_dispute.id", ondelete="CASCADE"))
    element: Mapped[str] = mapped_column(String(16))
    desk_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("asr_desk.id", ondelete="CASCADE"))
    # The calculation in force before, and the corrected one.
    was_calculation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calculation.id"))
    calculation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calculation.id"))
    # A corrected promotion line (A-293); none for a merit correction.
    promotion_grade: Mapped[str | None] = mapped_column(String(32))
    promotion_percent: Mapped[Decimal | None] = mapped_column(Numeric(9, 4))
    merit_was_minor: Mapped[int] = mapped_column(BigInteger)
    merit_minor: Mapped[int] = mapped_column(BigInteger)
    promotion_was_minor: Mapped[int] = mapped_column(BigInteger)
    promotion_minor: Mapped[int] = mapped_column(BigInteger)
    reason: Mapped[str] = mapped_column(Text)
    made_by: Mapped[str] = mapped_column(PersonRef)
    made_at: Mapped[datetime] = created_at()
    status: Mapped[str] = mapped_column(String(16), server_default="waiting")
    decided_by: Mapped[str | None] = mapped_column(PersonRef)
    decision_reason: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None]
    overpaid: Mapped[str | None] = mapped_column(String(8))

    @property
    def lowered(self) -> bool:
        return self.merit_minor < self.merit_was_minor or (
            self.promotion_minor < self.promotion_was_minor
        )
