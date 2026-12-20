"""Reference files for pay (plan R3-1C; docs/domain_model.md, "Reference
files"): one row per checked file, and the rows it held.

- The market benchmark (section 10; INT-04 *): each file is a new version,
  named by its survey and the survey's date; the newest approved one is in
  force (A-170). Versions belong to no plan year ("on change" *).
- The sales-commission population (section 9; INT-07 *): each file is the
  full list for one plan year and quarter; the newest approved list of a
  quarter is in force, and older ones are kept (A-171).

Rewards loads a file and a second Rewards person approves or rejects it,
never the one who loaded it (A-167). Rows are never changed: a correction is a
new file. Only the check is filled in, once.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, CheckConstraint, ForeignKey, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at, in_list, uuid_pk

PAY_DATA_KINDS = ("benchmark", "commission_population")
PAY_DATA_CHECK_STATES = ("waiting", "approved", "rejected")
# Section 9: "Local (PKR) and expat (USD) pools are tracked separately".
CURRENCIES = ("PKR", "USD")


class PayDataUpload(Base):
    __tablename__ = "pay_data_upload"
    __table_args__ = (
        CheckConstraint(in_list("kind", PAY_DATA_KINDS), name="kind"),
        CheckConstraint(in_list("check_state", PAY_DATA_CHECK_STATES), name="check_state"),
        # A benchmark names its survey and is numbered; a commission list
        # names its plan year and quarter.
        CheckConstraint(
            "kind <> 'benchmark' OR (version_no IS NOT NULL AND survey_name IS NOT NULL "
            "AND survey_date IS NOT NULL AND plan_year IS NULL AND quarter IS NULL)",
            name="benchmark_fields",
        ),
        CheckConstraint(
            "kind <> 'commission_population' OR (plan_year IS NOT NULL AND quarter IS NOT NULL "
            "AND version_no IS NULL AND survey_name IS NULL AND survey_date IS NULL)",
            name="commission_fields",
        ),
        CheckConstraint("quarter BETWEEN 1 AND 4", name="quarter"),
        CheckConstraint(
            "(check_state = 'waiting') = (checker_person_ref IS NULL AND checked_at IS NULL)",
            name="checked",
        ),
        CheckConstraint(
            "check_state <> 'rejected' OR btrim(coalesce(check_reason, '')) <> ''",
            name="reject_reason",
        ),
        CheckConstraint("checker_person_ref <> maker_person_ref", name="not_maker"),
        UniqueConstraint("kind", "sha256"),
        UniqueConstraint("kind", "version_no"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kind: Mapped[str] = mapped_column(String(32))
    file_name: Mapped[str] = mapped_column(Text)
    sha256: Mapped[str] = mapped_column(String(64))
    row_count: Mapped[int]
    plan_year: Mapped[int | None]
    quarter: Mapped[int | None]
    version_no: Mapped[int | None]
    survey_name: Mapped[str | None] = mapped_column(Text)
    survey_date: Mapped[date | None]
    maker_person_ref: Mapped[str] = mapped_column(PersonRef)
    uploaded_at: Mapped[datetime] = created_at()
    check_state: Mapped[str] = mapped_column(String(16), server_default="waiting")
    checker_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    checked_at: Mapped[datetime | None]
    check_reason: Mapped[str | None] = mapped_column(Text)


class BenchmarkRate(Base):
    """One job and grade's market and internal reference pay (A-170), as
    annual base salary in minor units of its currency (paisa, cents)."""

    __tablename__ = "benchmark_rate"
    __table_args__ = (
        UniqueConstraint("upload_id", "job_code", "job_grade"),
        CheckConstraint(in_list("currency", CURRENCIES), name="currency"),
        CheckConstraint("0 < p25 AND p25 <= p50 AND p50 <= p75", name="percentiles"),
        CheckConstraint(
            "(range_min IS NULL AND range_mid IS NULL AND range_max IS NULL) OR "
            "(0 < range_min AND range_min <= range_mid AND range_mid <= range_max)",
            name="range",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    upload_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("pay_data_upload.id", ondelete="CASCADE"), index=True
    )
    job_code: Mapped[str] = mapped_column(String(64))
    job_title: Mapped[str] = mapped_column(Text)
    # The grade the market rate is for: a property of the job, never a copy of
    # anyone's grade (people data stays in the people source).
    job_grade: Mapped[str] = mapped_column(String(32))
    currency: Mapped[str] = mapped_column(String(3))
    p25: Mapped[int] = mapped_column(BigInteger)
    p50: Mapped[int] = mapped_column(BigInteger)
    p75: Mapped[int] = mapped_column(BigInteger)
    range_min: Mapped[int | None] = mapped_column(BigInteger)
    range_mid: Mapped[int | None] = mapped_column(BigInteger)
    range_max: Mapped[int | None] = mapped_column(BigInteger)


class CommissionMember(Base):
    """One person on a monthly sales-commission plan in a quarter (A-171)."""

    __tablename__ = "commission_member"
    __table_args__ = (UniqueConstraint("upload_id", "person_ref"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    upload_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("pay_data_upload.id", ondelete="CASCADE"), index=True
    )
    person_ref: Mapped[str] = mapped_column(PersonRef)
    plan_name: Mapped[str] = mapped_column(Text)
