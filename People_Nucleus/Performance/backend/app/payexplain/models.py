"""The Pay Explainer's log (plan R3-5B; plain BRD section 13: "The query and
the answer are logged"; owner's answers A-284, A-285).

- pay_query: one question and the answer the person was shown, with the
  facts it used, the calculations they were read from and how it was
  answered. Never updated (migration 0034's triggers); DELETE stays only for
  removing a test plan year, which cascades.
"""

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, ForeignKey, Index, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, in_list, uuid_pk

# answered: the provider's checked answer; plain: the engine's own steps, as
# the provider could not answer or its answer was withheld; refused: not
# answered (the words are the backend's).
QUERY_KINDS = ("answered", "plain", "refused")
REFUSAL_CODES = ("compare", "someone_else", "future", "opinion", "instructions", "model")


class PayQuery(Base):
    __tablename__ = "pay_query"
    __table_args__ = (
        CheckConstraint(in_list("kind", QUERY_KINDS), name="kind"),
        CheckConstraint(
            f"{in_list('refusal_code', REFUSAL_CODES)} OR refusal_code IS NULL",
            name="refusal_code",
        ),
        CheckConstraint("(kind = 'refused') = (refusal_code IS NOT NULL)", name="refused"),
        Index("ix_pay_query_asker", "asker_ref", "asked_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    asker_ref: Mapped[str] = mapped_column(PersonRef)
    # Whose letters: the asker's own, or (a manager) someone in their line.
    subject_ref: Mapped[str] = mapped_column(PersonRef)
    question: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(8))
    answer: Mapped[str] = mapped_column(Text)  # the words the person was shown
    refusal_code: Mapped[str | None] = mapped_column(String(16))
    # [{key, label, value}]: the facts the answer used, as the person saw them.
    sources: Mapped[list] = mapped_column(JSONB)
    confidence_level: Mapped[str | None] = mapped_column(String(8))
    confidence_reason: Mapped[str | None] = mapped_column(Text)
    provider: Mapped[str | None] = mapped_column(String(32))
    model: Mapped[str | None] = mapped_column(String(64))
    # The calculations the facts were read from (calculation.id, as text).
    calculation_ids: Mapped[list] = mapped_column(JSONB)
    agent_call_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("agent_call.id"))
    asked_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
