"""Scorecard results: entering, checking and reading them (plan R2-3A; plain
BRD sections 7 and 12; docs/domain_model.md, "Scorecard results").

- Results come from the data warehouse (provisional, daily), Finance
  (closed, after month-end close), and, where no feed exists, the checked
  Excel template (`template.py`) or one number typed by Finance (A-127).
  Each is stored as sent, with its period and basis (A-35); a later number
  is a new row, never a change to an old one.
- Maker-checker (section 7): closed and manual numbers wait for a second
  Finance person, never their maker. A closed number from Finance's feed
  has no maker and waits for any one Finance person (A-125); a provisional
  number from the data warehouse needs no check.
- Only numbers that count are used and, outside Finance, shown (A-119):
  approved ones and a feed's provisional ones.
- A line's year result is the counting number covering the whole plan year
  of the highest tier (locked and restated above closed above provisional),
  then the latest to arrive (A-118). "Reached so far" comes from the newest
  counting year-to-date number (A-70). The slider is `scoring.py`, with the
  newest payout curve version.

Every change is audited in the caller's transaction; Finance is told when
numbers wait for a check, and the maker when one is rejected (A-123).

Plan R2-3B (`locks.py`): once the Group CFO locks a scorecard, no number is
entered, loaded or fed for it (A-130); a restatement waits for the Group
CFO (A-131), and approving one makes the next score version.
"""

import uuid
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_RESTATEMENT,
    KIND_SCORECARD_RESULT,
    KIND_UNCHECKED_RESULT,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.reward import plan_years
from app.scorecards import scoring, service
from app.scorecards.models import (
    PayoutCurve,
    Scorecard,
    ScorecardActual,
    ScorecardLine,
    ScorecardResultUpload,
)

COUNTING = ("approved", "not_needed")
# A-118: which number wins for the year. Locked and restated (plan R2-3B)
# rank level; between them the latest to arrive wins.
TIER_RANK = {"provisional": 0, "closed": 1, "locked": 2, "restated": 2}
# The kinds a person may enter: the template stands in for a feed's number
# and keeps its kind (section 7, "same as its kind"; A-120). Locked and
# restated numbers come only from the lock and restatements (locks.py).
ENTERED_TIERS = ("provisional", "closed")


# ---- access ---------------------------------------------------------------------------


def _resource(card: Scorecard, kind: str, maker: str | None = None) -> Resource:
    return Resource(
        DataClass.SCORECARDS,
        subject_person_ref=None,
        unit_ref=card.owner_unit_ref,
        kind=kind,
        author_person_ref=maker,
    )


def may_enter(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> bool:
    """Finance enters results, and downloads and loads the template (section 7)."""
    return policy.check(actor, Action.CREATE, _resource(card, KIND_SCORECARD_RESULT)).allowed


def may_see_unchecked(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> bool:
    return policy.check(actor, Action.READ, _resource(card, KIND_UNCHECKED_RESULT)).allowed


def may_approve(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, result: ScorecardActual
) -> bool:
    """A second Finance person; for a restatement, the Group CFO (A-131)."""
    kind = KIND_RESTATEMENT if result.tier == "restated" else KIND_SCORECARD_RESULT
    return policy.check(
        actor, Action.APPROVE, _resource(card, kind, result.maker_person_ref)
    ).allowed


def counts(result: ScorecardActual) -> bool:
    return result.check_state in COUNTING


# ---- which number is the line's -------------------------------------------------------


def covers_year(result: ScorecardActual, plan_year: int) -> bool:
    return result.period_start == date(plan_year, 1, 1) and result.period_end == date(
        plan_year, 12, 31
    )


def year_result(results: Iterable[ScorecardActual], plan_year: int) -> ScorecardActual | None:
    """A-118: the counting number for the whole plan year, highest tier first,
    then the latest to arrive."""
    whole = [r for r in results if counts(r) and covers_year(r, plan_year)]
    return max(whole, key=lambda r: (TIER_RANK[r.tier], r.arrived_at, str(r.id)), default=None)


def latest(results: Iterable[ScorecardActual], basis: str | None = None) -> ScorecardActual | None:
    """The newest counting number (by the period it covers, then arrival),
    of one basis if given."""
    found = [r for r in results if counts(r) and (basis is None or r.basis == basis)]
    return max(found, key=lambda r: (r.period_end, r.arrived_at, str(r.id)), default=None)


def get_curve(session: Session, version: int | None = None) -> scoring.Curve:
    """A payout curve version; the newest when none is given (A-126)."""
    stmt = select(PayoutCurve)
    stmt = (
        stmt.where(PayoutCurve.version == version)
        if version is not None
        else stmt.order_by(PayoutCurve.version.desc()).limit(1)
    )
    row = session.scalar(stmt)
    if row is None:
        raise LookupError("No payout curve: run the migrations.")
    return scoring.Curve(
        row.version, row.below_threshold, row.at_threshold, row.at_target, row.at_stretch
    )


def curve_for(session: Session, card: Scorecard) -> scoring.Curve:
    """The curve a scorecard is scored with: the one its plan year's rules
    name once Rewards has set one (plan R3-1A), otherwise the newest."""
    return get_curve(session, plan_years.curve_version_for(session, card.plan_year))


def line_levels(line: ScorecardLine) -> scoring.Levels | None:
    """The line's levels as percentages (they are stored as fractions)."""
    pct = [
        None if v is None else v * scoring.HUNDRED
        for v in (line.threshold_pct, line.target_pct, line.stretch_pct)
    ]
    return scoring.levels_of(line.target_value, *pct, line.better)


# ---- reading --------------------------------------------------------------------------


@dataclass
class LineResults:
    line: ScorecardLine
    shown: list[ScorecardActual]  # newest first; unchecked ones for Finance only
    year: ScorecardActual | None
    latest: ScorecardActual | None
    latest_ytd: ScorecardActual | None
    reached_percent: Decimal | None
    score: scoring.LineScore


@dataclass
class CardResults:
    card: Scorecard
    lines: list[LineResults]
    score_percent: Decimal | None
    scored_lines: int
    curve_version: int
    waiting: int  # numbers waiting for a check (Finance only; 0 for others)
    latest_arrived_at: datetime | None
    may_enter: bool
    unchecked_shown: bool = field(default=False)


def _rows(session: Session, line_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, list]:
    by_line: dict[uuid.UUID, list[ScorecardActual]] = defaultdict(list)
    if line_ids:
        stmt = (
            select(ScorecardActual)
            .where(ScorecardActual.line_id.in_(line_ids))
            .order_by(ScorecardActual.arrived_at.desc(), ScorecardActual.id)
        )
        for row in session.scalars(stmt):
            by_line[row.line_id].append(row)
    return by_line


def counting_by_line(
    session: Session, line_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, list[ScorecardActual]]:
    """Each line's numbers that count (A-119), newest first: what the
    Forecast Agent reads (plan R2-3C), the same for whoever asks."""
    return {
        line_id: [r for r in rows if counts(r)]
        for line_id, rows in _rows(session, line_ids).items()
    }


def card_results(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> CardResults:
    """Every line's results and score, as the actor may see them. Scores use
    counting numbers only, whoever asks."""
    session = policy.session
    curve = curve_for(session, card)
    unchecked = may_see_unchecked(policy, actor, card)
    rows = _rows(session, [line.id for line in card.lines])
    lines: list[LineResults] = []
    for line in card.lines:
        mine = rows.get(line.id, [])
        year = year_result(mine, card.plan_year)
        ytd = latest(mine, "ytd")
        levels = line_levels(line)
        lines.append(
            LineResults(
                line=line,
                shown=mine if unchecked else [r for r in mine if counts(r)],
                year=year,
                latest=latest(mine),
                latest_ytd=ytd,
                reached_percent=scoring.reached(ytd.value, line.target_value) if ytd else None,
                score=scoring.score_line(
                    levels,
                    year.value if year else None,
                    any(counts(r) for r in mine),
                    curve,
                ),
            )
        )
    arrived = [r.arrived_at for rs in rows.values() for r in rs if counts(r)]
    return CardResults(
        card=card,
        lines=lines,
        score_percent=scoring.scorecard_score([(lr.line.weight, lr.score) for lr in lines]),
        scored_lines=sum(lr.score.status == "scored" for lr in lines),
        curve_version=curve.version,
        waiting=sum(r.check_state == "waiting" for rs in rows.values() for r in rs)
        if unchecked
        else 0,
        latest_arrived_at=max(arrived, default=None),
        may_enter=may_enter(policy, actor, card),
        unchecked_shown=unchecked,
    )


def summary(
    policy: AccessMapPolicy, actor: Actor, plan_year: int
) -> tuple[CardResults | None, CardResults | None]:
    """The JazzWorld scorecard and the actor's own unit's, published (A-122;
    SCR-07 *), each only if the actor may open it (A-239). None where there is
    none yet, or it is not theirs to see."""
    session = policy.session
    entry = policy.entry(actor.person_ref)
    if entry is None:
        return None, None
    published = select(Scorecard).where(
        Scorecard.plan_year == plan_year, Scorecard.status == "published"
    )
    jazzworld = session.scalar(published.where(Scorecard.type == "JW"))
    own = session.scalar(published.where(Scorecard.owner_unit_ref == entry.unit_ref))
    if jazzworld is not None and not service.may_read(policy, actor, jazzworld):
        jazzworld = None
    if own is not None and not service.may_read(policy, actor, own):
        own = None
    return (
        card_results(policy, actor, jazzworld) if jazzworld else None,
        card_results(policy, actor, own) if own else None,
    )


@dataclass(frozen=True)
class LineProgress:
    """How a scorecard line is doing right now (section 5: the Goal Agent's
    parents show it): its newest counting number and, from the newest
    year-to-date one, the share of the year's target reached (A-70)."""

    latest: ScorecardActual
    reached_percent: Decimal | None
    reached_as_of: date | None


def line_progress(session: Session, line: ScorecardLine) -> LineProgress | None:
    """None until the line has a number that counts. Counting numbers only,
    so it is the same for everyone who may see the line."""
    rows = _rows(session, [line.id]).get(line.id, [])
    newest = latest(rows)
    if newest is None:
        return None
    ytd = latest(rows, "ytd")
    return LineProgress(
        latest=newest,
        reached_percent=scoring.reached(ytd.value, line.target_value) if ytd else None,
        reached_as_of=ytd.period_end if ytd else None,
    )


def get_result(
    policy: AccessMapPolicy, actor: Actor, result_id: uuid.UUID
) -> tuple[Scorecard, ScorecardLine, ScorecardActual]:
    """A result the actor may see, with its line and scorecard; 404 otherwise."""
    result = policy.session.get(ScorecardActual, result_id)
    if result is None:
        raise ProblemError(404, "not_found")
    line = policy.session.get(ScorecardLine, result.line_id)
    card = service.get_visible(policy, actor, line.scorecard_id)  # type: ignore[union-attr]
    if not counts(result) and not may_see_unchecked(policy, actor, card):
        raise ProblemError(404, "not_found")
    return card, line, result  # type: ignore[return-value]


# ---- changing -------------------------------------------------------------------------


@dataclass(frozen=True)
class NewResult:
    line: ScorecardLine
    period_start: date
    period_end: date
    basis: str
    value: Decimal
    tier: str


def require_enter(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> None:
    if not may_enter(policy, actor, card):
        raise ProblemError(403, "forbidden", "Only Finance enters scorecard results.")
    service.refuse_if_locked(card)
    if card.status != "published":
        raise ProblemError(
            422,
            "scorecard_not_published",
            "Results go on a published scorecard. This one is still a draft.",
        )


def period_errors(
    card: Scorecard, period_start: date, period_end: date, basis: str, prefix: str = ""
) -> list[FieldError]:
    """The period rules: inside the plan year, in order, and a year-to-date
    number starts on 1 January."""
    errors: list[FieldError] = []
    first, last = date(card.plan_year, 1, 1), date(card.plan_year, 12, 31)
    if period_end < period_start:
        errors.append(
            FieldError(
                field=f"{prefix}period_end",
                code="period_reversed",
                message="The period must end on or after its start.",
            )
        )
    for name, day in (("period_start", period_start), ("period_end", period_end)):
        if not first <= day <= last:
            errors.append(
                FieldError(
                    field=f"{prefix}{name}",
                    code="period_outside_year",
                    message=f"Choose a date in {card.plan_year}, the scorecard's plan year.",
                )
            )
    if basis == "ytd" and period_start != first:
        errors.append(
            FieldError(
                field=f"{prefix}period_start",
                code="ytd_starts_jan_1",
                message=f"A year-to-date number starts on 1 January {card.plan_year}.",
            )
        )
    return errors


def _detail(row: ScorecardActual, card: Scorecard) -> dict[str, object]:
    return {
        "scorecard_id": str(card.id),
        "line_id": str(row.line_id),
        "period_start": row.period_start,
        "period_end": row.period_end,
        "basis": row.basis,
        "value": row.value,
        "tier": row.tier,
        "source": row.source,
        "source_ref": row.source_ref,
        "upload_id": str(row.upload_id) if row.upload_id else None,
        "based_on_id": str(row.based_on_id) if row.based_on_id else None,
        "restatement_reason": row.restatement_reason,
    }


def _add(
    session: Session,
    card: Scorecard,
    new: NewResult,
    *,
    source: str,
    maker: str | None,
    check_state: str,
    source_ref: str | None = None,
    upload_id: uuid.UUID | None = None,
    based_on_id: uuid.UUID | None = None,
    restatement_reason: str | None = None,
) -> ScorecardActual:
    row = ScorecardActual(
        line_id=new.line.id,
        period_start=new.period_start,
        period_end=new.period_end,
        basis=new.basis,
        value=new.value,
        tier=new.tier,
        source=source,
        source_ref=source_ref,
        maker_person_ref=maker,
        check_state=check_state,
        upload_id=upload_id,
        based_on_id=based_on_id,
        restatement_reason=restatement_reason,
        # The moment of this insert, so rows added together keep their order.
        arrived_at=datetime.now(UTC),
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(maker) if maker else audit.SYSTEM,
        action="create",
        subject_type="scorecard_actual",
        subject_id=str(row.id),
        detail=_detail(row, card),
    )
    return row


def tell_checkers(policy: AccessMapPolicy, card: Scorecard, count: int, maker: str | None) -> None:
    """One notice to every other Finance person: numbers wait for a check (A-123)."""
    if count == 0:
        return
    noun = "result waits" if count == 1 else "results wait"
    for person in policy.people_with_role(Role.FINANCE):
        if person == maker:
            continue
        notifications.notify(
            policy.session,
            recipient=person,
            kind="results_waiting",
            title=f"{count} {noun} for your check",
            body=f"{card.name}: a second Finance person approves each number before it counts.",
            link_path=f"/scorecards/{card.id}",
            subject_type="scorecard",
            subject_id=str(card.id),
        )


def enter(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, new: NewResult
) -> ScorecardActual:
    """One number typed by Finance (A-127): source `finance`, the person as
    maker, waiting for a second Finance person."""
    require_enter(policy, actor, card)
    errors = period_errors(card, new.period_start, new.period_end, new.basis)
    if errors:
        raise service.invalid(errors)
    row = _add(
        policy.session,
        card,
        new,
        source="finance",
        maker=actor.person_ref,
        check_state="waiting",
    )
    tell_checkers(policy, card, 1, actor.person_ref)
    return row


def add_upload(
    policy: AccessMapPolicy,
    actor: Actor,
    card: Scorecard,
    *,
    file_name: str,
    sha256: str,
    rows: Sequence[NewResult],
) -> tuple[ScorecardResultUpload, list[ScorecardActual]]:
    """A checked template's rows, every one waiting for a second Finance
    person (A-120). The same file twice for a scorecard is refused."""
    session = policy.session
    loaded = session.scalar(
        select(
            exists().where(
                ScorecardResultUpload.scorecard_id == card.id,
                ScorecardResultUpload.sha256 == sha256,
            )
        )
    )
    if loaded:
        raise ProblemError(
            409, "already_loaded", "This file was already loaded for this scorecard."
        )
    upload = ScorecardResultUpload(
        scorecard_id=card.id,
        file_name=file_name,
        sha256=sha256,
        row_count=len(rows),
        maker_person_ref=actor.person_ref,
    )
    session.add(upload)
    session.flush()
    added = [
        _add(
            session,
            card,
            new,
            source="manual_template",
            maker=actor.person_ref,
            check_state="waiting",
            source_ref=file_name,
            upload_id=upload.id,
        )
        for new in rows
    ]
    tell_checkers(policy, card, len(added), actor.person_ref)
    return upload, added


def _check(
    policy: AccessMapPolicy,
    actor: Actor,
    card: Scorecard,
    result: ScorecardActual,
) -> None:
    if not may_approve(policy, actor, card, result):
        if result.maker_person_ref == actor.person_ref:
            raise ProblemError(
                403,
                "own_entry",
                "You entered this number, so a second Finance person checks it.",
            )
        if result.tier == "restated":
            raise ProblemError(403, "forbidden", "Only the Group CFO approves a restatement.")
        raise ProblemError(403, "forbidden", "Only Finance checks scorecard results.")
    if result.check_state != "waiting":
        raise ProblemError(409, "already_checked", "This number has already been checked.")


def approve(
    policy: AccessMapPolicy, actor: Actor, result_ids: Sequence[uuid.UUID]
) -> list[ScorecardActual]:
    """Approve numbers waiting for a check: all of them or none (a refusal for
    one fails the request, which rolls back). An approved restatement makes
    the scorecard's next score version (plan R2-3B)."""
    from app.scorecards import locks

    session = policy.session
    done: list[ScorecardActual] = []
    for result_id in dict.fromkeys(result_ids):
        card, _, result = get_result(policy, actor, result_id)
        _check(policy, actor, card, result)
        result.check_state = "approved"
        result.checker_person_ref = actor.person_ref
        result.checked_at = datetime.now(UTC)
        session.flush()
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="approve",
            subject_type="scorecard_actual",
            subject_id=str(result.id),
            detail={"scorecard_id": str(card.id), "decision": "approved"},
        )
        if result.tier == "restated":
            locks.restatement_approved(policy, actor, card, result)
        done.append(result)
    return done


def reject(
    policy: AccessMapPolicy, actor: Actor, result_id: uuid.UUID, reason: str
) -> ScorecardActual:
    """Reject a number with a reason; it never counts, and its maker is told."""
    session = policy.session
    card, line, result = get_result(policy, actor, result_id)
    _check(policy, actor, card, result)
    result.check_state = "rejected"
    result.checker_person_ref = actor.person_ref
    result.checked_at = datetime.now(UTC)
    result.check_reason = reason
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve",
        subject_type="scorecard_actual",
        subject_id=str(result.id),
        reason=reason,
        detail={"scorecard_id": str(card.id), "decision": "rejected"},
    )
    if result.tier == "restated":
        from app.scorecards import locks

        locks.restatement_rejected(policy, card, result, reason)
    elif result.maker_person_ref:
        notifications.notify(
            session,
            recipient=result.maker_person_ref,
            kind="result_rejected",
            title="A result you entered was rejected",
            body=f"{line.kpi_name} ({card.name}): {reason}",
            link_path=f"/scorecards/{card.id}",
            subject_type="scorecard_actual",
            subject_id=str(result.id),
        )
    return result


def load_feed(policy: AccessMapPolicy, plan_year: int, through: date) -> int:
    """Take what the feeds hold for the plan year's published scorecards, up
    to the month of `through`, as the system: the data warehouse's
    provisional numbers count at once, Finance's closed ones wait for any one
    Finance person (A-125). A number already loaded is not loaded again.
    Development only for now (A-71). A locked scorecard takes nothing more
    (A-130). Returns how many numbers were added."""
    from app.scorecards.result_sources import get_result_feed

    session = policy.session
    feed = get_result_feed()
    cards = session.scalars(
        select(Scorecard).where(
            Scorecard.plan_year == plan_year,
            Scorecard.status == "published",
            Scorecard.locked_at.is_(None),
            # VEON's numbers come in VEON's file, not JazzWorld's feeds (A-169).
            Scorecard.type != "VEON_HQ",
        )
    )
    total = 0
    for card in cards:
        have = {
            (r.line_id, r.period_start, r.period_end, r.basis, r.tier, r.source)
            for rs in _rows(session, [line.id for line in card.lines]).values()
            for r in rs
        }
        added = []
        for row in feed.fetch(card, through):
            key = (row.line.id, row.period_start, row.period_end, row.basis, row.tier, row.source)
            if key in have:
                continue
            have.add(key)
            new = NewResult(
                row.line, row.period_start, row.period_end, row.basis, row.value, row.tier
            )
            added.append(
                _add(
                    session,
                    card,
                    new,
                    source=row.source,
                    maker=None,
                    check_state="not_needed" if row.source == "data_warehouse" else "waiting",
                    source_ref=row.batch,
                )
            )
        tell_checkers(policy, card, sum(r.check_state == "waiting" for r in added), None)
        total += len(added)
    return total
