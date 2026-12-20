"""The payroll file and its reconciliation (plan R3-5A; docs/domain_model.md,
"Release 3: the payroll file"; plain BRD section 9: "The People Committee
approves it before the payroll file is created"; Developer BRD 6.10, 6.9 and
TST-20 *; owner's answers A-270 to A-281 of 6 Nov 2026).

- payroll_file: one file of one pay element (the bonus, the merit increase or
  the promotion increase) in one currency (A-270), made by Rewards after the
  approval (A-271, A-279): the first of its element and currency, a
  supplementary file for people not yet in one (A-272), or a bonus
  restatement's differences (A-274). It keeps where its amounts come from
  (the bonus run or the pay review desk), the approvals they rest on, the
  headcount, the total and the SHA-256 of its lines (A-275).
- payroll_line: one person's amount in a file: a payment, a top-up after a
  restatement or a recovery (negative, A-274); for the increases also the
  old and new monthly base. No name is kept: it is read from the people
  record when the workbook is built on download.
- payroll_file_check: a second Rewards person's check of the control totals,
  approved or rejected with a reason (A-271, A-278). Only an approved file
  can be downloaded; a rejected one counts for nothing.
- payroll_return: the payroll return uploaded against one file (A-280); the
  newest counts. It keeps what was matched and the breaks it found.
- payroll_break: one break in a return: missing from it, extra in it, or an
  amount that differs, exact in minor units (A-280).
- payroll_break_explanation: Rewards' reason for a break (A-273).

Rows are never updated (this migration's triggers); DELETE stays only for
removing a test plan year, which cascades.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, in_list, uuid_pk

ELEMENTS = ("bonus", "merit", "promotion")  # A-270
FILE_KINDS = ("main", "supplementary", "restatement")
LINE_BASES = ("payment", "top_up", "recovery")
CHECK_DECISIONS = ("approved", "rejected")
BREAK_KINDS = ("missing", "extra", "amount_differs")
REASON_MAX = 1000


def _clock() -> Mapped[datetime]:
    # Two rows in one transaction keep their order (as pay_release_date).
    return mapped_column(server_default=func.clock_timestamp())


class PayrollFile(Base):
    __tablename__ = "payroll_file"
    __table_args__ = (
        UniqueConstraint("plan_year", "element", "currency", "file_no"),
        CheckConstraint(in_list("element", ELEMENTS), name="element"),
        CheckConstraint(in_list("kind", FILE_KINDS), name="kind"),
        CheckConstraint("currency IN ('PKR', 'USD')", name="currency"),
        CheckConstraint("headcount > 0", name="headcount"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    element: Mapped[str] = mapped_column(String(16))
    currency: Mapped[str] = mapped_column(String(3))
    file_no: Mapped[int]  # within the plan year, element and currency
    kind: Mapped[str] = mapped_column(String(16))
    # Where the amounts come from: {"run_no": n} for the bonus, {"desk_no": n}
    # for the increases.
    source: Mapped[dict] = mapped_column(JSONB)
    # The approvals the amounts rest on, as words for the control sheet.
    approvals: Mapped[list] = mapped_column(JSONB)
    headcount: Mapped[int]
    total_minor: Mapped[int] = mapped_column(BigInteger)
    lines_sha256: Mapped[str] = mapped_column(String(64))
    made_by: Mapped[str] = mapped_column(PersonRef)
    made_at: Mapped[datetime] = _clock()


class PayrollLine(Base):
    __tablename__ = "payroll_line"
    __table_args__ = (
        UniqueConstraint("file_id", "person_ref"),
        CheckConstraint(in_list("basis", LINE_BASES), name="basis"),
        CheckConstraint("amount_minor <> 0", name="amount"),
        CheckConstraint("(basis = 'recovery') = (amount_minor < 0)", name="recovery_negative"),
        Index("ix_payroll_line_person", "person_ref"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    file_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("payroll_file.id", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    basis: Mapped[str] = mapped_column(String(16))
    amount_minor: Mapped[int] = mapped_column(BigInteger)
    effective_on: Mapped[date | None]
    old_base_minor: Mapped[int | None] = mapped_column(BigInteger)  # the increases only
    new_base_minor: Mapped[int | None] = mapped_column(BigInteger)
    # The engine calculation the amount was copied from.
    calculation_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("calculation.id"))


class PayrollFileCheck(Base):
    __tablename__ = "payroll_file_check"
    __table_args__ = (
        UniqueConstraint("file_id"),
        CheckConstraint(in_list("decision", CHECK_DECISIONS), name="decision"),
        CheckConstraint(
            "decision <> 'rejected' OR (reason IS NOT NULL AND btrim(reason) <> '')",
            name="rejected_reason",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    file_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("payroll_file.id", ondelete="CASCADE"))
    decision: Mapped[str] = mapped_column(String(8))
    reason: Mapped[str | None] = mapped_column(Text)
    checked_by: Mapped[str] = mapped_column(PersonRef)
    checked_at: Mapped[datetime] = _clock()


class PayrollReturn(Base):
    __tablename__ = "payroll_return"
    __table_args__ = (UniqueConstraint("file_id", "return_no"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    file_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("payroll_file.id", ondelete="CASCADE"))
    return_no: Mapped[int]
    file_name: Mapped[str] = mapped_column(Text)
    file_sha256: Mapped[str] = mapped_column(String(64))
    rows: Mapped[int]
    matched: Mapped[int]
    paid_minor: Mapped[int] = mapped_column(BigInteger)  # the return's total
    uploaded_by: Mapped[str] = mapped_column(PersonRef)
    uploaded_at: Mapped[datetime] = _clock()


class PayrollBreak(Base):
    __tablename__ = "payroll_break"
    __table_args__ = (
        UniqueConstraint("return_id", "person_ref"),
        CheckConstraint(in_list("kind", BREAK_KINDS), name="kind"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    return_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("payroll_return.id", ondelete="CASCADE")
    )
    # As the return gives it: an extra line may name someone not in the file.
    person_ref: Mapped[str] = mapped_column(PersonRef)
    kind: Mapped[str] = mapped_column(String(16))
    expected_minor: Mapped[int | None] = mapped_column(BigInteger)  # in the file
    paid_minor: Mapped[int | None] = mapped_column(BigInteger)  # in the return
    paid_on: Mapped[date | None]


class PayrollBreakExplanation(Base):
    __tablename__ = "payroll_break_explanation"
    __table_args__ = (
        UniqueConstraint("break_id"),
        CheckConstraint("btrim(reason) <> ''", name="reason"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    break_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("payroll_break.id", ondelete="CASCADE"))
    reason: Mapped[str] = mapped_column(Text)
    explained_by: Mapped[str] = mapped_column(PersonRef)
    explained_at: Mapped[datetime] = _clock()
