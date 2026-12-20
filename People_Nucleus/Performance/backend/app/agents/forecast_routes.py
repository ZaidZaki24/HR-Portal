"""The Scorecard Forecast Agent (docs/api_contract.md, "Scorecard Forecast
Agent"; plan R2-3C; owner's answers A-138 to A-149).

Values travel as decimal strings in the line's unit and percentages as
percentages ("98.5" is 98.5%), worked out at full precision by
`forecast_method.py` and rounded to two places for showing. The forecast is
read as its scorecard is (section 12). Every write needs an Idempotency-Key
(T-14); `allowed_actions` says what the caller may do next.
"""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints

from app.agents import forecast_agent, forecast_method
from app.agents.forecast_agent import shown
from app.agents.models import ForecastNote
from app.agents.routes import AgentConfidence, OutcomeOut, Source
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import ProblemError
from app.platform.units import PersonName, default_plan_year, person_name
from app.scorecards import service
from app.scorecards.models import Scorecard

router = APIRouter(tags=["scorecard forecast"])

PlanYear = Annotated[int, Field(ge=2020, le=2100)]
NoteText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
METHOD = f"forecast method {forecast_method.METHOD_VERSION}"


# ---- shapes ---------------------------------------------------------------------------


class Needed(BaseModel):
    """What each month left must bring, on average, for the year to reach
    each level; at most this much for a lower-is-better line."""

    threshold: Decimal | None
    target: Decimal | None
    stretch: Decimal | None


class LineForecastOut(BaseModel):
    line_id: uuid.UUID
    kpi_name: str
    unit: str | None
    better: Literal["higher", "lower"]
    year_counted: Literal["sum", "average"]  # A-139
    months_used: int
    pattern: Literal["last_year", "even"]  # A-140
    pattern_from: str | None  # last year's scorecard, when its pattern was used
    likely: Decimal  # the year's likely value, in the line's unit
    low: Decimal  # the range (A-141), lowest value first
    high: Decimal
    likely_achievement_percent: Decimal | None
    likely_credit_percent: Decimal | None
    band: Literal["on_track", "at_risk", "off_track"] | None  # A-142; none without levels
    needed: Needed | None
    sources: list[Source]
    confidence: AgentConfidence  # A-148


class ProjectedScoreOut(BaseModel):
    likely_percent: Decimal
    low_percent: Decimal
    high_percent: Decimal


class TrackRowOut(BaseModel):
    as_of_month: int
    made_at: datetime
    method_version: int
    likely_percent: Decimal | None
    low_percent: Decimal | None
    high_percent: Decimal | None
    final_percent: Decimal | None  # the locked score, before any underpin
    error_points: Decimal | None  # projected minus final
    in_range: bool | None


class ForecastOut(BaseModel):
    scorecard_id: uuid.UUID
    plan_year: int
    # False when the agent is off for the caller's entity (A-146) or the
    # forecast has not started (A-138); `message` then says which.
    available: bool
    message: str | None
    as_of_month: int  # the last month every line has closed; 0 for none
    first_month: int  # the forecast_first_month setting
    method_version: int
    rule_version: int  # the payout curve used (A-126)
    projected_score: ProjectedScoreOut | None  # once every line has a credit (A-147)
    lines_forecast: int
    line_count: int
    lines: list[LineForecastOut]
    track_record: list[TrackRowOut]  # January first (A-145); shown even when off
    note_sent_id: uuid.UUID | None  # this month's ELT note, once sent
    allowed_actions: list[str]  # draft_note, send_note: Finance, JazzWorld only


class NoteDraftOut(BaseModel):
    suggestion_id: uuid.UUID
    as_of_month: int
    text: str
    sources: list[Source]
    confidence: AgentConfidence
    provider: str


class NoteIn(BaseModel):
    as_of_month: Annotated[int, Field(ge=1, le=12)]
    text: NoteText
    agent_suggestion_id: uuid.UUID | None = None


class NoteOut(BaseModel):
    id: uuid.UUID
    scorecard_id: uuid.UUID
    scorecard_name: str
    plan_year: int
    as_of_month: int
    text: str
    from_draft: bool
    sent_by: PersonName
    sent_at: datetime


class NoteList(BaseModel):
    plan_year: int
    notes: list[NoteOut]


# ---- building answers -----------------------------------------------------------------


def _source(part: str, text: str, curve: int) -> Source:
    version = f"payout curve {curve}" if part == "Levels" else METHOD
    return Source(part=part, source=text, rule_version=version)


def forecast_out(found: forecast_agent.ForecastView, policy: AccessMapPolicy) -> ForecastOut:
    forecast = found.forecast
    card = forecast.card
    lines = []
    for v in forecast.lines:
        f = v.forecast
        lines.append(
            LineForecastOut(
                line_id=v.line.id,
                kpi_name=v.line.kpi_name,
                unit=v.line.unit,
                better=v.line.better,  # type: ignore[arg-type]
                year_counted=v.line.year_counted,  # type: ignore[arg-type]
                months_used=f.months_used,
                pattern=f.pattern,
                pattern_from=v.pattern_from.name if v.pattern_from else None,
                likely=shown(f.likely),  # type: ignore[arg-type]
                low=shown(f.low),  # type: ignore[arg-type]
                high=shown(f.high),  # type: ignore[arg-type]
                likely_achievement_percent=shown(f.likely_achievement),
                likely_credit_percent=shown(f.credit_likely),
                band=f.band,
                needed=Needed(
                    threshold=shown(f.needed.threshold),
                    target=shown(f.needed.target),
                    stretch=shown(f.needed.stretch),
                )
                if f.needed
                else None,
                sources=[
                    _source(part, text, forecast.curve_version)
                    for part, text in forecast_agent.line_sources(v, forecast)
                ],
                confidence=AgentConfidence(level=f.confidence.level, reason=f.confidence.reason),
            )
        )
    score = forecast.score
    sent = (
        forecast_agent.note_for(policy.session, card, forecast.as_of_month)
        if card.type == "JW" and forecast.ready
        else None
    )
    return ForecastOut(
        scorecard_id=card.id,
        plan_year=card.plan_year,
        available=found.available,
        message=found.message,
        as_of_month=forecast.as_of_month,
        first_month=forecast.first_month,
        method_version=forecast_method.METHOD_VERSION,
        rule_version=forecast.curve_version,
        projected_score=ProjectedScoreOut(
            likely_percent=shown(score.likely),  # type: ignore[arg-type]
            low_percent=shown(score.low),  # type: ignore[arg-type]
            high_percent=shown(score.high),  # type: ignore[arg-type]
        )
        if score
        else None,
        lines_forecast=len(lines),
        line_count=len(card.lines),
        lines=lines,
        track_record=[
            TrackRowOut(
                as_of_month=row.snapshot.as_of_month,
                made_at=row.snapshot.made_at,
                method_version=row.snapshot.method_version,
                likely_percent=shown(row.snapshot.score_likely),
                low_percent=shown(row.snapshot.score_low),
                high_percent=shown(row.snapshot.score_high),
                final_percent=shown(row.final),
                error_points=shown(row.error),
                in_range=row.in_range,
            )
            for row in found.track
        ],
        note_sent_id=sent.id if sent else None,
        allowed_actions=found.allowed_actions,
    )


def note_out(policy: AccessMapPolicy, note: ForecastNote) -> NoteOut:
    card = policy.session.get(Scorecard, note.scorecard_id)
    return NoteOut(
        id=note.id,
        scorecard_id=note.scorecard_id,
        scorecard_name=card.name if card else "",
        plan_year=note.plan_year,
        as_of_month=note.as_of_month,
        text=note.text,
        from_draft=note.agent_suggestion_id is not None,
        sent_by=person_name(note.sent_by),
        sent_at=note.sent_at,
    )


def _published(policy: AccessMapPolicy, actor: Actor, scorecard_id: uuid.UUID) -> Scorecard:
    card = service.get_visible(policy, actor, scorecard_id)
    if card.status != "published":
        raise ProblemError(
            422, "scorecard_not_published", "A scorecard is forecast once it is published."
        )
    return card


# ---- routes ---------------------------------------------------------------------------


@router.get("/scorecards/{scorecard_id}/forecast", operation_id="getScorecardForecast")
def get_forecast(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> ForecastOut:
    """Where the scorecard is forecast to land at year-end (F39), and the
    agent's own track record. Never used for pay (section 7)."""
    card = _published(policy, actor, scorecard_id)
    return forecast_out(forecast_agent.view(policy, actor, card), policy)


@router.post(
    "/scorecards/{scorecard_id}/forecast/note-draft",
    operation_id="draftForecastNote",
    status_code=201,
)
def draft_note(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> NoteDraftOut:
    """The agent drafts this month's ELT note for a Finance person (A-143).
    Nothing is sent."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    card = _published(policy, actor, scorecard_id)
    drafted = forecast_agent.draft_note(policy, actor, card)
    return idem.done(  # type: ignore[return-value]
        201,
        NoteDraftOut(
            suggestion_id=drafted.suggestion.id,
            as_of_month=drafted.as_of_month,
            text=drafted.text,
            sources=[Source(part=p, source=s, rule_version=METHOD) for p, s in drafted.sources],
            confidence=AgentConfidence(
                level=drafted.confidence.level, reason=drafted.confidence.reason
            ),
            provider=drafted.provider,
        ),
    )


@router.post(
    "/scorecards/{scorecard_id}/forecast/note-draft/{suggestion_id}/reject",
    operation_id="rejectForecastNoteDraft",
)
def reject_note_draft(
    scorecard_id: uuid.UUID,
    suggestion_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> OutcomeOut:
    """The Finance person discards their draft; recorded for the acceptance report."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    card = _published(policy, actor, scorecard_id)
    suggestion = forecast_agent.reject_draft(policy, actor, card, suggestion_id)
    return idem.done(200, OutcomeOut(suggestion_id=suggestion.id, outcome="rejected"))  # type: ignore[return-value]


@router.post(
    "/scorecards/{scorecard_id}/forecast/notes",
    operation_id="sendForecastNote",
    status_code=201,
)
def send_note(
    scorecard_id: uuid.UUID,
    body: NoteIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> NoteOut:
    """A Finance person sends the ELT note for a closed month (A-143), from
    the draft or written by hand."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = _published(policy, actor, scorecard_id)
    note = forecast_agent.send_note(
        policy, actor, card, body.as_of_month, body.text, body.agent_suggestion_id
    )
    return idem.done(201, note_out(policy, note))  # type: ignore[return-value]


@router.get("/forecast/notes", operation_id="listForecastNotes")
def list_notes(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> NoteList:
    """The ELT notes sent for a plan year: the ELT, the Group CEO, the CPO
    and Finance (A-143); anyone else 404."""
    year = plan_year or default_plan_year(policy.session)
    return NoteList(
        plan_year=year,
        notes=[note_out(policy, n) for n in forecast_agent.notes(policy, actor, year)],
    )


@router.get("/forecast/notes/{note_id}", operation_id="getForecastNote")
def get_note(
    note_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> NoteOut:
    return note_out(policy, forecast_agent.get_note(policy, actor, note_id))
