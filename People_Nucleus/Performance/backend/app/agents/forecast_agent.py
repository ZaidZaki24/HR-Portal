"""The Scorecard Forecast Agent (plain BRD sections 7 and 11; plan R2-3C;
owner's answers A-138 to A-149 of 26 Oct 2026). It projects where each
scorecard will land at year-end, flags the measures at risk, keeps its own
track record and drafts the ELT note; it decides nothing, and nothing it
works out reaches a pay calculation (section 7; `tests/test_data_boundaries.py`).
Finance's official forecast remains the reference number.

- What it reads (A-138): each line's approved closed numbers for one
  calendar month alone, read through `results.counting_by_line`. The
  scorecard's month is the last month every line has closed, January
  onwards; the forecast starts at `forecast_first_month` (March to start).
- Last year's pattern (A-140): the line with the same measure name and unit
  on last year's published scorecard of the same kind for the same unit,
  with all twelve months closed; otherwise even months.
- The method is `forecast_method.py`: worked out in code, never by a model.
- It acts as the person using it: the forecast is read as its scorecard is
  (section 12). Off for the viewer's entity (A-146), it shows nothing but its
  track record; the daily snapshots go on, so the record has no gaps.
- The track record (A-145): the daily job keeps each scorecard's forecast
  once per newly closed month (`scorecard_forecast`, never changed); once the
  scorecard is locked, each is set beside the locked score.
- The ELT note (A-143, A-144): a Finance person drafts it for the JazzWorld
  scorecard (the stand-in's rules only, for now), edits it and sends it to
  the ELT, the Group CEO and the CPO. A note may also be written by hand.
  The draft counts in the acceptance report under its sender (A-43, A-42).
"""

import calendar
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.agents import forecast_method, registry, runtime
from app.agents.forecast_method import LineForecast, ProjectedScore
from app.agents.forecast_task import NOTE, NoteLine, NoteRequest
from app.agents.gateway import Confidence
from app.agents.models import AgentSuggestion, ForecastNote, ScorecardForecast
from app.platform import audit, notifications, runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import KIND_FORECAST_NOTE, AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.platform.units import plain
from app.scorecards import locks, results
from app.scorecards.models import Scorecard, ScorecardActual, ScorecardLine

AGENT = "forecast"
PLACES = Decimal("0.01")
BAND_WORDS = {"on_track": "on track", "at_risk": "at risk", "off_track": "off track"}
NOTE_RECIPIENTS = (Role.UNIT_CXO, Role.GROUP_CEO, Role.CPO)  # A-143: the ELT, CEO, CPO


def enabled(policy: AccessMapPolicy, actor: Actor) -> bool:
    return runtime.enabled(policy.session, AGENT, runtime.entity_of(policy, actor))


def first_month(session: Session) -> int:
    return runtime_settings.get(session, "forecast_first_month")


def month_label(month: int, plan_year: int) -> str:
    return f"{calendar.month_name[month]} {plan_year}"


def shown(value: Decimal | None) -> Decimal | None:
    """Rounded to two places for showing; worked out at full precision."""
    return None if value is None else plain(value.quantize(PLACES))


# ---- the closed months (A-138) -----------------------------------------------------------


def month_of(result: ScorecardActual, plan_year: int) -> int | None:
    """The month a closed number covers, if it covers exactly one calendar
    month of the plan year by itself."""
    start, end = result.period_start, result.period_end
    if result.basis != "period" or result.tier != "closed" or start.year != plan_year:
        return None
    if start.day != 1 or end.year != plan_year or end.month != start.month:
        return None
    if end.day != calendar.monthrange(plan_year, start.month)[1]:
        return None
    return start.month


def month_figures(rows: Sequence[ScorecardActual], plan_year: int) -> dict[int, Decimal]:
    """Each closed month's figure: the counting closed number for that month
    alone; between two, the latest to arrive (A-118's rule)."""
    best: dict[int, ScorecardActual] = {}
    for row in rows:
        month = month_of(row, plan_year)
        if month is None:
            continue
        held = best.get(month)
        if held is None or (row.arrived_at, str(row.id)) > (held.arrived_at, str(held.id)):
            best[month] = row
    return {month: row.value for month, row in best.items()}


def closed_through(figures: dict[int, Decimal]) -> int:
    """The last month M such that every month from January to M is closed."""
    month = 0
    while month + 1 in figures:
        month += 1
    return month


# ---- last year's pattern (A-140) ---------------------------------------------------------


def _same(text: str | None) -> str:
    return " ".join((text or "").split()).casefold()


def last_year(session: Session, card: Scorecard, line: ScorecardLine):
    """Last year's twelve closed months for the same measure, and the
    scorecard they come from; None without a match."""
    previous = session.scalar(
        select(Scorecard).where(
            Scorecard.plan_year == card.plan_year - 1,
            Scorecard.type == card.type,
            Scorecard.owner_unit_ref.is_not_distinct_from(card.owner_unit_ref),
            Scorecard.status == "published",
        )
    )
    if previous is None:
        return None
    match = next(
        (
            other
            for other in previous.lines
            if _same(other.kpi_name) == _same(line.kpi_name)
            and _same(other.unit) == _same(line.unit)
        ),
        None,
    )
    if match is None:
        return None
    rows = results.counting_by_line(session, [match.id]).get(match.id, [])
    figures = month_figures(rows, previous.plan_year)
    if closed_through(figures) < forecast_method.MONTHS:
        return None
    return [figures[m] for m in range(1, forecast_method.MONTHS + 1)], previous


# ---- the forecast ------------------------------------------------------------------------


@dataclass(frozen=True)
class LineView:
    line: ScorecardLine
    forecast: LineForecast
    pattern_from: Scorecard | None  # last year's scorecard, when its pattern was used


@dataclass(frozen=True)
class CardForecast:
    card: Scorecard
    as_of_month: int  # the last month every line has closed; 0 for none
    first_month: int
    curve_version: int
    lines: list[LineView]  # empty until the forecast starts
    score: ProjectedScore | None

    @property
    def ready(self) -> bool:
        return bool(self.card.lines) and self.as_of_month >= self.first_month


def compute(session: Session, card: Scorecard) -> CardForecast:
    """The forecast for a published scorecard as its closed months stand now.
    The same for whoever asks: it reads only numbers that count."""
    curve = results.curve_for(session, card)
    first = first_month(session)
    rows = results.counting_by_line(session, [line.id for line in card.lines])
    figures = {line.id: month_figures(rows.get(line.id, []), card.plan_year) for line in card.lines}
    month = min((closed_through(f) for f in figures.values()), default=0)
    if not card.lines or month < first:
        return CardForecast(card, month, first, curve.version, [], None)
    views: list[LineView] = []
    for line in card.lines:
        found = last_year(session, card, line)
        forecast = forecast_method.forecast_line(
            [figures[line.id][m] for m in range(1, month + 1)],
            line.year_counted,  # type: ignore[arg-type]
            found[0] if found else None,
            results.line_levels(line),
            curve,
        )
        views.append(LineView(line, forecast, found[1] if found else None))
    score = forecast_method.projected_score([(v.line.weight, v.forecast) for v in views])
    return CardForecast(card, month, first, curve.version, views, score)


def line_sources(view: LineView, forecast: CardForecast) -> list[tuple[str, str]]:
    """What a line's forecast was drawn from, in words (section 11: in one tap)."""
    months = view.forecast.months_used
    sources = [
        (
            "Months",
            f"Finance's approved closed numbers for January to "
            f"{calendar.month_name[months]} {forecast.card.plan_year}.",
        )
    ]
    if view.pattern_from is not None:
        sources.append(
            ("Pattern", f"Last year's months for the same measure on {view.pattern_from.name}.")
        )
    else:
        sources.append(("Pattern", f"Even months. {view.forecast.why_even}"))
    if view.forecast.band is not None:
        sources.append(
            (
                "Levels",
                f"The line's threshold, target and stretch, on payout curve version "
                f"{forecast.curve_version}.",
            )
        )
    return sources


def line_snapshot(view: LineView) -> dict[str, object]:
    """One line as a snapshot keeps it: full precision, as strings."""
    f = view.forecast

    def text(value: Decimal | None) -> str | None:
        return None if value is None else str(value)

    return {
        "line_id": str(view.line.id),
        "kpi_name": view.line.kpi_name,
        "year_counted": view.line.year_counted,
        "months_used": f.months_used,
        "pattern": f.pattern,
        "pattern_from_id": str(view.pattern_from.id) if view.pattern_from else None,
        "likely": text(f.likely),
        "low": text(f.low),
        "high": text(f.high),
        "likely_achievement": text(f.likely_achievement),
        "credit_likely": text(f.credit_likely),
        "credit_worst": text(f.credit_worst),
        "credit_best": text(f.credit_best),
        "band": f.band,
        "needed": None
        if f.needed is None
        else {
            "threshold": text(f.needed.threshold),
            "target": text(f.needed.target),
            "stretch": text(f.needed.stretch),
        },
        "confidence": {"level": f.confidence.level, "reason": f.confidence.reason},
    }


# ---- the track record (A-145) ------------------------------------------------------------


@dataclass(frozen=True)
class TrackRow:
    snapshot: ScorecardForecast
    final: Decimal | None  # the locked score, before any underpin
    error: Decimal | None  # projected minus final, in points
    in_range: bool | None


def track_record(session: Session, card: Scorecard) -> list[TrackRow]:
    """Every forecast kept for the scorecard, January first, each beside the
    locked score once there is one (AGT-05 `*`: error in points)."""
    snapshots = session.scalars(
        select(ScorecardForecast)
        .where(ScorecardForecast.scorecard_id == card.id)
        .order_by(ScorecardForecast.as_of_month)
    )
    versions = locks.versions(session, card) if card.locked_at else []
    final = versions[0].score if versions else None
    rows = []
    for snapshot in snapshots:
        likely, low, high = snapshot.score_likely, snapshot.score_low, snapshot.score_high
        known = final is not None and likely is not None
        rows.append(
            TrackRow(
                snapshot,
                final,
                likely - final if known else None,  # type: ignore[operator]
                low <= final <= high if known else None,  # type: ignore[operator]
            )
        )
    return rows


def record_forecasts(policy: AccessMapPolicy) -> int:
    """The daily job (A-145): keep each published scorecard's forecast once
    for each newly closed month, from `forecast_first_month` to November (a
    closed December is the year itself). For a new JazzWorld month, every
    Finance person is told the ELT note can be drafted (A-149). Runs whatever
    the off switches say (A-146). Returns how many were kept."""
    session = policy.session
    cards = session.scalars(
        select(Scorecard)
        .where(Scorecard.status == "published", Scorecard.locked_at.is_(None))
        .order_by(Scorecard.plan_year, Scorecard.id)
    )
    kept = 0
    for card in cards:
        forecast = compute(session, card)
        if not forecast.ready or forecast.as_of_month >= forecast_method.MONTHS:
            continue
        already = session.scalar(
            select(
                exists().where(
                    ScorecardForecast.scorecard_id == card.id,
                    ScorecardForecast.as_of_month == forecast.as_of_month,
                )
            )
        )
        if already:
            continue
        score = forecast.score
        snapshot = ScorecardForecast(
            scorecard_id=card.id,
            plan_year=card.plan_year,
            as_of_month=forecast.as_of_month,
            method_version=forecast_method.METHOD_VERSION,
            curve_version=forecast.curve_version,
            score_likely=score.likely if score else None,
            score_low=score.low if score else None,
            score_high=score.high if score else None,
            lines=[line_snapshot(view) for view in forecast.lines],
        )
        session.add(snapshot)
        session.flush()
        audit.record(
            session,
            who=audit.SYSTEM,
            action="create",
            subject_type="scorecard_forecast",
            subject_id=str(snapshot.id),
            detail={
                "scorecard": str(card.id),
                "as_of_month": forecast.as_of_month,
                "method_version": forecast_method.METHOD_VERSION,
            },
        )
        if card.type == "JW":
            month = month_label(forecast.as_of_month, card.plan_year)
            for person in policy.people_with_role(Role.FINANCE):
                notifications.notify(
                    session,
                    recipient=person,
                    kind="forecast_note_ready",
                    title=f"The ELT note for {month} can be drafted",
                    body=f"{card.name}: {month} is closed, so the forecast has moved.",
                    link_path=f"/scorecards/{card.id}#forecast",
                    subject_type="scorecard_forecast",
                    subject_id=str(snapshot.id),
                )
        kept += 1
    return kept


# ---- what the person sees ----------------------------------------------------------------


def _note_resource() -> Resource:
    return Resource(
        DataClass.SCORECARDS, subject_person_ref=None, unit_ref=None, kind=KIND_FORECAST_NOTE
    )


def may_send_notes(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, _note_resource()).allowed


def may_read_notes(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _note_resource()).allowed


def note_for(session: Session, card: Scorecard, month: int) -> ForecastNote | None:
    return session.scalar(
        select(ForecastNote).where(
            ForecastNote.scorecard_id == card.id, ForecastNote.as_of_month == month
        )
    )


@dataclass(frozen=True)
class ForecastView:
    available: bool
    message: str | None
    forecast: CardForecast
    track: list[TrackRow]
    allowed_actions: list[str]  # draft_note, send_note


def view(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> ForecastView:
    """The forecast of a scorecard the actor may see, as they may see it."""
    session = policy.session
    forecast = compute(session, card)
    track = track_record(session, card)
    on = enabled(policy, actor)
    message = None
    if not on:
        message = registry.spec(AGENT).off_message
    elif not forecast.ready:
        message = (
            f"The forecast starts once {month_label(forecast.first_month, card.plan_year)} "
            "is closed for every line."
        )
    actions: list[str] = []
    if (
        forecast.ready
        and card.type == "JW"
        and may_send_notes(policy, actor)
        and note_for(session, card, forecast.as_of_month) is None
    ):
        actions = (["draft_note"] if on else []) + ["send_note"]
    if not on:
        # A-146: nothing of the projections shows; the track record stays.
        forecast = CardForecast(
            card, forecast.as_of_month, forecast.first_month, forecast.curve_version, [], None
        )
    return ForecastView(on and forecast.ready, message, forecast, track, actions)


# ---- the ELT note (A-143, A-144) ---------------------------------------------------------


def _for_note(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> CardForecast:
    if not may_send_notes(policy, actor):
        raise ProblemError(403, "forbidden", "Only Finance sends the ELT note.")
    if card.type != "JW":
        raise ProblemError(
            422, "forecast_note_jazzworld_only", "The ELT note is about the JazzWorld scorecard."
        )
    forecast = compute(policy.session, card)
    if not forecast.ready:
        raise ProblemError(
            409,
            "forecast_not_ready",
            f"The forecast starts once {month_label(forecast.first_month, card.plan_year)} "
            "is closed for every line.",
        )
    return forecast


def _already_sent(card: Scorecard, month: int) -> ProblemError:
    return ProblemError(
        409,
        "note_already_sent",
        f"The ELT note for {month_label(month, card.plan_year)} has been sent.",
    )


def note_request(forecast: CardForecast) -> NoteRequest:
    """The forecast's figures as the note may use them, rounded for showing."""

    def text(value: Decimal | None) -> str | None:
        return None if value is None else f"{shown(value):f}"

    lines = []
    for v in forecast.lines:
        f = v.forecast
        lines.append(
            NoteLine(
                name=v.line.kpi_name,
                unit=v.line.unit or "",
                likely=text(f.likely),  # type: ignore[arg-type]
                low=text(f.low),  # type: ignore[arg-type]
                high=text(f.high),  # type: ignore[arg-type]
                band=BAND_WORDS.get(f.band, "no levels") if f.band else "no levels",
                needed_target=text(f.needed.target) if f.needed else None,
                lower_is_better=v.line.better == "lower",
            )
        )
    bands = [v.forecast.band for v in forecast.lines]
    score = forecast.score
    return NoteRequest(
        scorecard=forecast.card.name,
        plan_year=forecast.card.plan_year,
        month=calendar.month_name[forecast.as_of_month],
        score_likely=text(score.likely) if score else None,
        score_low=text(score.low) if score else None,
        score_high=text(score.high) if score else None,
        line_count=len(forecast.lines),
        on_track=bands.count("on_track"),
        at_risk=bands.count("at_risk"),
        off_track=bands.count("off_track"),
        lines=tuple(lines),
    )


@dataclass(frozen=True)
class Drafted:
    suggestion: AgentSuggestion
    as_of_month: int
    text: str
    sources: list[tuple[str, str]]
    confidence: Confidence
    provider: str


def draft_note(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> Drafted:
    """The agent's draft of this month's note, for a Finance person to edit
    and send. Nothing is sent."""
    forecast = _for_note(policy, actor, card)
    if note_for(policy.session, card, forecast.as_of_month) is not None:
        raise _already_sent(card, forecast.as_of_month)
    called = runtime.call(policy, actor, NOTE, note_request(forecast))
    text: str = called.answer.result
    suggestion = runtime.keep(
        policy.session,
        actor,
        called,
        input_ref=("scorecard", str(card.id)),
        output={"text": text, "as_of_month": forecast.as_of_month},
        sources=dict(called.answer.sources),
        detail={"scorecard": str(card.id), "as_of_month": forecast.as_of_month},
    )
    return Drafted(
        suggestion,
        forecast.as_of_month,
        text,
        [("Note", source) for source in called.answer.sources.values()],
        called.answer.confidence,
        called.answer.provider,
    )


def _not_yours(message: str) -> ProblemError:
    return ProblemError(
        422,
        "not_your_suggestion",
        "Some answers need changing.",
        [FieldError(field="agent_suggestion_id", code="not_your_suggestion", message=message)],
    )


def _draft_for(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, suggestion_id: uuid.UUID
) -> AgentSuggestion:
    try:
        suggestion = runtime.own(policy.session, actor, AGENT, suggestion_id)
    except ProblemError:
        raise _not_yours("This is not a draft the Forecast Agent made for you.") from None
    if suggestion.output_kind != "elt_note" or suggestion.input_ref_id != str(card.id):
        raise _not_yours("This draft was made for another scorecard.")
    return suggestion


def reject_draft(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, suggestion_id: uuid.UUID
) -> AgentSuggestion:
    suggestion = _draft_for(policy, actor, card, suggestion_id)
    if suggestion.outcome == "rejected":
        return suggestion
    if suggestion.outcome is not None:
        raise ProblemError(409, "outcome_recorded", "This draft was already used for a note.")
    runtime.record_outcome(policy.session, actor, suggestion, "rejected")
    return suggestion


def _tidy(text: str) -> str:
    return "\n".join(" ".join(line.split()) for line in text.strip().splitlines())


def send_note(
    policy: AccessMapPolicy,
    actor: Actor,
    card: Scorecard,
    as_of_month: int,
    text: str,
    suggestion_id: uuid.UUID | None,
) -> ForecastNote:
    """A Finance person sends the note for a closed month, from the draft or
    by hand. The draft's outcome: "accepted" if sent as drafted, "edited"
    otherwise. The ELT, the Group CEO and the CPO are told; never the sender."""
    session = policy.session
    forecast = _for_note(policy, actor, card)
    if not forecast.first_month <= as_of_month <= forecast.as_of_month:
        raise ProblemError(
            422,
            "month_not_closed",
            "Some answers need changing.",
            [
                FieldError(
                    field="as_of_month",
                    code="month_not_closed",
                    message="Choose a month the forecast has been made for.",
                )
            ],
        )
    if note_for(session, card, as_of_month) is not None:
        raise _already_sent(card, as_of_month)
    suggestion = None
    if suggestion_id is not None:
        suggestion = _draft_for(policy, actor, card, suggestion_id)
        if suggestion.outcome is not None or suggestion.output.get("as_of_month") != as_of_month:
            raise ProblemError(
                422,
                "outcome_recorded",
                "This draft was already used or discarded, or is for another month. "
                "Draft again, or write the note yourself.",
            )
        same = _tidy(text) == _tidy(suggestion.output["text"])
        runtime.record_outcome(session, actor, suggestion, "accepted" if same else "edited")
    note = ForecastNote(
        scorecard_id=card.id,
        plan_year=card.plan_year,
        as_of_month=as_of_month,
        text=text.strip(),
        agent_suggestion_id=suggestion.id if suggestion else None,
        sent_by=actor.person_ref,
    )
    session.add(note)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="forecast_note",
        subject_id=str(note.id),
        detail={
            "scorecard": str(card.id),
            "as_of_month": as_of_month,
            "from_draft": suggestion is not None,
        },
    )
    month = month_label(as_of_month, card.plan_year)
    people = [p for role in NOTE_RECIPIENTS for p in policy.people_with_role(role)]
    for person in dict.fromkeys(people):
        if person == actor.person_ref:
            continue
        notifications.notify(
            session,
            recipient=person,
            kind="forecast_note_sent",
            title=f"ELT note: {card.name} after the {calendar.month_name[as_of_month]} close",
            body=f"Where {card.name} is forecast to land, as {month} closed.",
            link_path=f"/scorecards/forecast-notes/{note.id}",
            subject_type="forecast_note",
            subject_id=str(note.id),
        )
    return note


def notes(policy: AccessMapPolicy, actor: Actor, plan_year: int) -> list[ForecastNote]:
    """The notes sent for a plan year, newest month first; readers only (404)."""
    if not may_read_notes(policy, actor):
        raise ProblemError(404, "not_found")
    return list(
        policy.session.scalars(
            select(ForecastNote)
            .where(ForecastNote.plan_year == plan_year)
            .order_by(ForecastNote.as_of_month.desc(), ForecastNote.sent_at.desc())
        )
    )


def get_note(policy: AccessMapPolicy, actor: Actor, note_id: uuid.UUID) -> ForecastNote:
    note = policy.session.get(ForecastNote, note_id)
    if note is None or not may_read_notes(policy, actor):
        raise ProblemError(404, "not_found")
    return note
