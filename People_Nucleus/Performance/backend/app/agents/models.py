"""Agent calls, suggestions and what people did with them
(docs/domain_model.md, "Agents")."""

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Identity,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.agents.registry import AGENT_NAMES, OUTPUT_KINDS
from app.models_base import Base, Measure, PersonRef, created_at, in_list, uuid_pk

AGENTS = AGENT_NAMES
OUTCOMES = ("accepted", "edited", "rejected")
CALL_RESULTS = ("answered", "provider_failed", "citation_failure", "switched_off")


class AgentCall(Base):
    """One time a person's action asked an agent for something (A-44; NFR-08
    `*`): what answered, how long it took, and how it ended. Append-only;
    a failed or switched-off call is kept even though its request fails."""

    __tablename__ = "agent_call"
    __table_args__ = (
        CheckConstraint(in_list("agent", AGENTS), name="agent"),
        CheckConstraint(in_list("result", CALL_RESULTS), name="result"),
        Index("ix_agent_call_called_at_agent", "called_at", "agent"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    agent: Mapped[str] = mapped_column(String(16))
    task: Mapped[str] = mapped_column(String(64))
    acting_person_ref: Mapped[str] = mapped_column(PersonRef)
    entity_ref: Mapped[str | None] = mapped_column(String(64))
    provider: Mapped[str | None] = mapped_column(String(64))  # none when switched off
    model: Mapped[str | None] = mapped_column(String(128))
    called_at: Mapped[datetime] = created_at()
    latency_ms: Mapped[int | None]
    result: Mapped[str] = mapped_column(String(24))
    tokens_in: Mapped[int | None]
    tokens_out: Mapped[int | None]
    # How the turn went, for the voice assistant (VH-7, F-12): time to its
    # first words, model steps, the actions' names, why a sentence was
    # withheld, whether it was interrupted, and an opaque id shared by the
    # turns of one voice session. Never what was said (D-10, as proposed).
    detail: Mapped[dict | None]


class AgentSuggestion(Base):
    """One agent output shown to a person, with its sources, and the person's
    accept / edit / reject. Feeds the monthly acceptance report (R-09)."""

    __tablename__ = "agent_suggestion"
    __table_args__ = (
        CheckConstraint(in_list("agent", AGENTS), name="agent"),
        CheckConstraint(in_list("output_kind", OUTPUT_KINDS), name="output_kind"),
        CheckConstraint(f"outcome IS NULL OR {in_list('outcome', OUTCOMES)}", name="outcome"),
        CheckConstraint("(outcome IS NULL) = (outcome_at IS NULL)", name="outcome_at"),
        # What the agent was given: the person's words, or a reference to a
        # record that is not copied here (a transcript, deleted within 30 days).
        CheckConstraint(
            "input_text IS NOT NULL OR (input_ref_type IS NOT NULL AND input_ref_id IS NOT NULL)",
            name="input",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    agent: Mapped[str] = mapped_column(String(16))
    output_kind: Mapped[str] = mapped_column(String(32))
    acting_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    # Needed for the per-entity off switch and per-manager reporting.
    entity_ref: Mapped[str | None] = mapped_column(String(64))
    input_text: Mapped[str | None] = mapped_column(Text)
    input_ref_type: Mapped[str | None] = mapped_column(String(32))
    input_ref_id: Mapped[str | None] = mapped_column(String(64))
    output: Mapped[dict]  # the draft, suggested parents, checks and confidence
    sources: Mapped[dict]  # what each part of the output was drawn from
    provider: Mapped[str] = mapped_column(String(64))  # "stand-in" until T-04
    model: Mapped[str | None] = mapped_column(String(128))
    latency_ms: Mapped[int | None]
    agent_call_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("agent_call.id"))
    created_at: Mapped[datetime] = created_at()
    outcome: Mapped[str | None] = mapped_column(String(16))
    outcome_at: Mapped[datetime | None]


class ScorecardForecast(Base):
    """The Forecast Agent's forecast for one scorecard as one closed month
    left it (plan R2-3C; section 7: it "publishes its own track record";
    A-145). Kept once per scorecard and month by the daily job, never changed
    (a trigger refuses), so the track record shows what was forecast then,
    not what would be forecast now. Never read by any pay calculation
    (section 7; `tests/test_data_boundaries.py`)."""

    __tablename__ = "scorecard_forecast"
    __table_args__ = (
        UniqueConstraint("scorecard_id", "as_of_month"),
        CheckConstraint("as_of_month BETWEEN 1 AND 12", name="as_of_month"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    scorecard_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecard.id"), index=True)
    plan_year: Mapped[int]
    as_of_month: Mapped[int]  # the last closed month it was made from (A-138)
    method_version: Mapped[int]  # forecast_method.METHOD_VERSION
    curve_version: Mapped[int] = mapped_column(ForeignKey("payout_curve.version"))
    # The projected score, percentages at full precision; none unless every
    # line could be scored (A-147).
    score_likely: Mapped[Decimal | None] = mapped_column(Measure)
    score_low: Mapped[Decimal | None] = mapped_column(Measure)
    score_high: Mapped[Decimal | None] = mapped_column(Measure)
    # Per line: line_id, kpi_name, likely, low, high, band and the rest, as strings.
    lines: Mapped[list] = mapped_column(JSONB)
    made_at: Mapped[datetime] = created_at()


class ForecastNote(Base):
    """The one-page note to the ELT after a month-end close (section 7;
    A-143), as a Finance person sent it: from the agent's draft
    (`agent_suggestion_id`) or written by hand. One per scorecard and month;
    never changed (a trigger refuses)."""

    __tablename__ = "forecast_note"
    __table_args__ = (
        UniqueConstraint("scorecard_id", "as_of_month"),
        CheckConstraint("as_of_month BETWEEN 1 AND 12", name="as_of_month"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    scorecard_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("scorecard.id"), index=True)
    plan_year: Mapped[int]
    as_of_month: Mapped[int]
    text: Mapped[str] = mapped_column(Text)
    agent_suggestion_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("agent_suggestion.id"))
    sent_by: Mapped[str] = mapped_column(PersonRef)
    sent_at: Mapped[datetime] = created_at()
