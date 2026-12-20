"""Committee packs (plan R3-5C; plain BRD section 14, item 18; Developer BRD
UX-08 and ASR-11 *; owner's answers A-298 to A-306 of 11 Nov 2026).

- committee_pack: one pack made for the Board, the People Committee or the
  VEON remuneration committee (RemCo) for a plan year (A-299): who made it,
  when and what it is for (A-306), whether it names ELT members (the People
  Committee's and VEON RemCo's, A-299), its figures as they stood when it was
  made, the source records they came from and the SHA-256 of the figures
  (A-301). The workbook is built from the stored figures on each download.

Never updated (migration 0038's triggers); DELETE stays only for removing a
test plan year, which cascades.
"""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, in_list, uuid_pk

COMMITTEES = ("board", "people_committee", "veon_remco")  # A-299
NAMED_COMMITTEES = frozenset({"people_committee", "veon_remco"})  # ELT by name (A-299)
PURPOSE_MAX = 200
COMMITTEE_WORDS = {
    "board": "Board",
    "people_committee": "People Committee",
    "veon_remco": "VEON RemCo",
}
# The sections every pack carries, in order (A-299, UX-08 *).
SECTION_KEYS = (
    "bonus_pool",
    "ratings",
    "merit_matrix",
    "fairness",
    "cycle",
    "total_compensation",
)
SECTION_TITLES = {
    "bonus_pool": "Bonus pool",
    "ratings": "Rating distribution",
    "merit_matrix": "Merit matrix",
    "fairness": "Fairness test",
    "cycle": "Cycle figures",
    "total_compensation": "Total compensation",
}
SECTION_STATUSES = ("final", "not_final", "missing")


class CommitteePack(Base):
    __tablename__ = "committee_pack"
    __table_args__ = (
        UniqueConstraint("plan_year", "committee", "pack_no"),
        CheckConstraint(in_list("committee", COMMITTEES), name="committee"),
        CheckConstraint(
            f"btrim(purpose) <> '' AND length(purpose) <= {PURPOSE_MAX}", name="purpose"
        ),
        CheckConstraint("named = (committee IN ('people_committee', 'veon_remco'))", name="named"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    committee: Mapped[str] = mapped_column(String(16))
    pack_no: Mapped[int]  # within the plan year and committee
    purpose: Mapped[str] = mapped_column(Text)  # what it is for (A-306)
    named: Mapped[bool]  # ELT members by name (A-299)
    # The records the figures came from: runs, pools, approvals, builds,
    # reports, the lock, the desk and its sign-offs, calculations, files.
    sources: Mapped[dict] = mapped_column(JSONB)
    # The figures as they stood when the pack was made (A-301), canonical JSON.
    figures: Mapped[dict] = mapped_column(JSONB)
    figures_sha256: Mapped[str] = mapped_column(String(64))
    made_by: Mapped[str] = mapped_column(PersonRef)
    # Two packs made in one transaction keep their order (as pay_release_date).
    made_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
