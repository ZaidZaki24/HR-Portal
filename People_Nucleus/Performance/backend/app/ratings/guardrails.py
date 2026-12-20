"""The guardrails on a rating (the Calibration Authority Matrix, slice 2:
plan R3-2D; P&O's matrix P1 and 8b to 8d; owner's answer A-312).

- Evidence before opinion (P1): a proposal waits until its proposer has
  opened the person's evidence pack that year (`rating_pack_opened`).
- The HRBP's acknowledgement (8c): a version that moves the rating two or
  more points, goes to or from U, uses DIST, sits further from the what score
  than the proposal by more than the flags' margin, or rates someone with
  long leave recorded in the year needs the acknowledgement of the HRBP
  covering the person (the CPO where none does). They cannot refuse it.
- The HRBP's concern (8d): recorded on a rating, it travels to the next
  stage, whose owner closes it with a note.
- The Calibration Agent's flags as records (`rating_flag`): raised by the
  year's `calibration_flags` rules, closed by a named person (acted on or
  dismissed, one line) or cleared by the system once their facts no longer
  hold. The agent writes them through the refresher it registers here:
  nothing in the ratings imports it, so with the agent off there are no
  flags and nothing waits for one (R-07).
- No stage closes (the department, the division, the sign-off, the lock)
  while a flag is open, an acknowledgement is missing or a concern for it or
  an earlier stage is open in its scope.
- The CPO's reports: flags dismissed per person who closed them, and the
  DIST changes per unit once the year is locked.
"""

import hashlib
import uuid
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    COMMIT_READS,
    KIND_RATING_CONCERN,
    KIND_RATING_DEPARTMENT_STEP,
    KIND_RATING_ELT_STEP,
    KIND_RATING_GUARDRAIL_REPORT,
    KIND_RATING_SCRUTINY,
    KIND_RATING_UNIT_STEP,
    KIND_RATING_YEAR,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.ratings import cycle, what
from app.ratings.models import (
    COMMENT_MAX,
    FLAG_NOTE_MAX,
    Rating,
    RatingConcern,
    RatingFlag,
    RatingLeave,
    RatingPackOpened,
    RatingScrutiny,
    RatingVersion,
)
from app.reward import plan_years, rules
from app.reward.models import Calculation

RANK = {"U": 0, "NI": 1, "ME": 2, "EE": 3}
SCRUTINY_WORDS = {
    "two_points": "Moves the rating two or more points",
    "to_or_from_u": "To or from U",
    "dist": "Changed for the distribution (DIST)",
    "against_evidence": "Further from the what score than the proposal",
    "long_leave": "Long leave recorded in the year",
}
FLAG_OUTCOMES = ("acted_on", "dismissed")
FLAG_KIND_WORDS = {
    "above_evidence": "Higher than the evidence",
    "below_evidence": "Lower than the evidence",
    "repeat": "The same rating, years running",
    "override": "A change against the evidence",
    "thin_evidence": "Little confirmed feedback",
}
FLAG_STATUS_WORDS = {
    "open": "Open",
    "acted_on": "Acted on",
    "dismissed": "Dismissed",
    "cleared": "No longer holds",
}
CONCERN_STAGE_WORDS = {
    "department": "Department calibration",
    "unit": "Unit calibration",
    "leadership": "Leadership table",
    "lock": "The lock",
}
# The stages a concern travels to, in order; a stage closes only when the
# concerns for it and every earlier one are closed.
CLOSE_ORDER = ("department", "unit", "leadership", "lock")
# Where the flags are kept up to date: once signed off, nothing changes a rating.
ACTIVE = (cycle.SITS_PROPOSAL, cycle.SITS_DEPARTMENT, cycle.SITS_UNIT, cycle.SITS_LEADERSHIP)
# Whoever holds the rating's stage closes its flags (the CPO proposes at the
# leadership table, the Group CEO holds it).
FLAG_CLOSING_STEPS = ("proposal", "department", "unit", "elt")
NO_REVIEW_STEPS = ("dispute", "escalation")  # after the lock: no stage to guard


def _now(session: Session):  # noqa: ANN202
    # Reading the clock needs nothing saved first. SQLAlchemy 2.1 flushes
    # before this query, which would save a half-changed record (a flag
    # with its status but not yet its close time) and break its checks.
    with session.no_autoflush:
        return session.scalar(select(func.clock_timestamp()))


def _resource(kind: str, person_ref: str | None) -> Resource:
    return Resource(DataClass.RATINGS, subject_person_ref=person_ref, unit_ref=None, kind=kind)


def _invalid(field_name: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field_name, code=code, message=message)],
    )


def _text(value: str | None, field_name: str, most: int, *, required: bool = True) -> str | None:
    found = (value or "").strip()
    if not found:
        if required:
            raise _invalid(field_name, "required", "Required.")
        return None
    if len(found) > most:
        raise _invalid(field_name, "too_long", f"At most {most} characters.")
    return found


def _counted(count: int, one: str, many: str) -> str:
    return f"{count} {one if count == 1 else many}"


def _not_found_or_forbidden(
    policy: AccessMapPolicy, actor: Actor, person_ref: str, year: int, message: str
) -> ProblemError:
    if cycle.may_read(policy, actor, person_ref, year):
        return ProblemError(403, "forbidden", message)
    return ProblemError(404, "not_found")


def _rating_of(session: Session, rating_id: uuid.UUID, year: int) -> Rating:
    rating = session.get(Rating, rating_id)
    if rating is None or rating.plan_year != year:
        raise ProblemError(404, "not_found")
    return rating


def hrbps_for(policy: AccessMapPolicy, unit_ref: str | None) -> list[str]:
    """The HRBPs covering a unit, else the CPO who stands in."""
    found = [
        ref
        for ref in policy.people_with_role(Role.HRBP)
        if unit_ref is not None and unit_ref in policy.units_covered_as(ref, Role.HRBP)
    ]
    return found or policy.people_with_role(Role.CPO)


# ---- evidence before opinion (P1) ---------------------------------------------------------


def pack_opened(session: Session, year: int, person_ref: str, by: str) -> bool:
    return (
        session.scalar(
            select(RatingPackOpened.id).where(
                RatingPackOpened.plan_year == year,
                RatingPackOpened.person_ref == person_ref,
                RatingPackOpened.opened_by == by,
            )
        )
        is not None
    )


def open_pack(
    policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str
) -> RatingPackOpened:
    """Record that the actor opened the person's evidence pack this year;
    for whoever has a step in the rating. Opening it again changes nothing."""
    session = policy.session
    cycle.plan_year_row(session, year)
    state = cycle.state_of(session, year, person_ref)
    if state.entry is None or person_ref == actor.person_ref:
        raise ProblemError(404, "not_found")
    if not cycle.has_any_step(policy, actor, person_ref):
        raise _not_found_or_forbidden(
            policy, actor, person_ref, year, "This rating is not yours to propose."
        )
    found = session.scalar(
        select(RatingPackOpened).where(
            RatingPackOpened.plan_year == year,
            RatingPackOpened.person_ref == person_ref,
            RatingPackOpened.opened_by == actor.person_ref,
        )
    )
    if found is not None:
        return found
    row = RatingPackOpened(plan_year=year, person_ref=person_ref, opened_by=actor.person_ref)
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="rating_pack_opened",
        subject_id=str(row.id),
        detail={"person": person_ref, "plan_year": year},
    )
    return row


def require_pack_opened(session: Session, year: int, person_ref: str, actor: Actor) -> None:
    if not pack_opened(session, year, person_ref, actor.person_ref):
        raise ProblemError(
            409,
            "evidence_not_opened",
            "Open the evidence pack before you propose the rating.",
        )


# ---- the flags rules (the year's calibration_flags) --------------------------------------


def flag_rules(session: Session, year: int) -> rules.CalibrationFlags | None:
    row = plan_years.rules_in_force(session, year).get("calibration_flags")
    return None if row is None else rules.CalibrationFlags.model_validate(row.content)


def outside_band(band: rules.FlagBand | None, score: Decimal) -> Decimal:
    """Points the score sits below (negative) or above (positive) the band; 0 inside."""
    if band is None:
        return Decimal(0)
    if band.what_from is not None and score < band.what_from:
        return score - band.what_from
    if band.what_to is not None and score >= band.what_to:
        return score - band.what_to
    return Decimal(0)


def against_the_evidence(
    found: rules.CalibrationFlags | None,
    *,
    proposed: str | None,
    code: str,
    score: Decimal | None,
) -> bool:
    """A change after the proposal that sits further from the what score than
    the proposal did, by more than the margin (the override flag's rule)."""
    if found is None or score is None or proposed is None or proposed == code:
        return False
    off = outside_band(found.band(code), score)
    before = outside_band(found.band(proposed), score)
    return abs(off) > found.band_margin_points and abs(off) > abs(before)


# ---- the HRBP's acknowledgement (8c) ------------------------------------------------------


def _long_leave(session: Session, person_ref: str, year: int) -> bool:
    return (
        session.scalar(
            select(RatingLeave.id).where(
                RatingLeave.person_ref == person_ref,
                RatingLeave.withdrawn_at.is_(None),
                RatingLeave.starts_on <= date(year, 12, 31),
                RatingLeave.ends_on >= date(year, 1, 1),
            )
        )
        is not None
    )


def scrutiny_reasons(
    session: Session,
    year: int,
    state: cycle.PersonState,
    version: RatingVersion,
    before: RatingVersion | None,
) -> list[str]:
    """Why a version needs the HRBP's acknowledgement; none: it does not."""
    old = before.code if before is not None else None
    new = version.code
    reasons: list[str] = []
    if old is not None and abs(RANK[new] - RANK[old]) >= 2:
        reasons.append("two_points")
    if new != old and "U" in (new, old):
        reasons.append("to_or_from_u")
    if version.reason_code == "DIST":
        reasons.append("dist")
    proposals = [v for v in state.versions if v.step == "proposal" and v.id != version.id]
    score = None
    if version.what_calculation_id is not None:
        score = what.score_of(session.get(Calculation, version.what_calculation_id))
    if version.step != "proposal" and against_the_evidence(
        flag_rules(session, year),
        proposed=proposals[-1].code if proposals else None,
        code=new,
        score=score,
    ):
        reasons.append("against_evidence")
    if _long_leave(session, state.person_ref, year):
        reasons.append("long_leave")
    return reasons


def after_version(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    state: cycle.PersonState,
    version: RatingVersion,
    before: RatingVersion | None,
) -> RatingScrutiny | None:
    """After a version is written: ask for the HRBP's acknowledgement where
    it needs one, and bring the person's flags up to date."""
    if version.step in NO_REVIEW_STEPS:
        return None
    session = policy.session
    row = None
    reasons = scrutiny_reasons(session, year, state, version, before)
    if reasons:
        row = RatingScrutiny(rating_id=version.rating_id, version_id=version.id, reasons=reasons)
        session.add(row)
        session.flush()
        _tell_hrbps(policy, actor, year, state, version, row)
    refresh_flags(policy, year, [state])
    return row


def _tell_hrbps(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    state: cycle.PersonState,
    version: RatingVersion,
    row: RatingScrutiny,
) -> None:
    from app.platform.units import person_name

    unit = state.entry.unit_ref if state.entry else None
    why = "; ".join(SCRUTINY_WORDS[r].lower() for r in row.reasons)
    for ref in hrbps_for(policy, unit):
        if ref in (actor.person_ref, state.person_ref):
            continue
        notifications.notify(
            policy.session,
            recipient=ref,
            kind="rating_scrutiny",
            title=(
                f"{person_name(state.person_ref).display_name}'s {year} rating: "
                "acknowledge a change"
            ),
            body=(
                f"Changed to {version.code} ({why}). The next approval waits for your "
                "acknowledgement."
            ),
            link_path=f"/ratings?tab=people&year={year}&person={state.person_ref}",
            subject_type="rating_scrutiny",
            subject_id=str(row.id),
        )


def scrutiny_of(session: Session, rating_id: uuid.UUID) -> list[RatingScrutiny]:
    return list(
        session.scalars(
            select(RatingScrutiny)
            .where(RatingScrutiny.rating_id == rating_id)
            .order_by(RatingScrutiny.raised_at, RatingScrutiny.id)
        )
    )


def may_acknowledge(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> bool:
    return policy.check(actor, Action.APPROVE, _resource(KIND_RATING_SCRUTINY, person_ref)).allowed


def acknowledge(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    scrutiny_id: uuid.UUID,
    comment: str | None,
) -> RatingScrutiny:
    """The HRBP covering the person acknowledges a change (8c); an optional
    comment. They cannot refuse it."""
    session = policy.session
    row = session.get(RatingScrutiny, scrutiny_id)
    if row is None:
        raise ProblemError(404, "not_found")
    rating = _rating_of(session, row.rating_id, year)
    if not may_acknowledge(policy, actor, rating.person_ref):
        raise _not_found_or_forbidden(
            policy, actor, rating.person_ref, year, "The HRBP covering the person acknowledges."
        )
    if cycle.is_locked(session, year):
        raise ProblemError(409, "ratings_locked", f"The {year} ratings are locked.")
    if row.acknowledged_at is not None:
        raise ProblemError(409, "acknowledged_already", "This change is acknowledged already.")
    note = _text(comment, "comment", COMMENT_MAX, required=False)
    row.acknowledged_by = actor.person_ref
    row.acknowledged_at = _now(session)
    row.comment = note
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve",
        subject_type="rating_scrutiny",
        subject_id=str(row.id),
        reason=note,
        detail={"person": rating.person_ref, "plan_year": year, "reasons": list(row.reasons)},
    )
    return row


# ---- the HRBP's concern (8d) --------------------------------------------------------------


def next_stage(board: cycle.Board, state: cycle.PersonState) -> str:
    """The stage a concern recorded now travels to."""
    where = board.sits(state)
    if where == cycle.SITS_PROPOSAL:
        if state.elt:
            return "leadership"
        return "department" if board.hod(state.person_ref) else "unit"
    if where == cycle.SITS_DEPARTMENT:
        return "unit"
    if where == cycle.SITS_UNIT:
        return "leadership"
    return "lock"


def concerns_of(session: Session, rating_id: uuid.UUID) -> list[RatingConcern]:
    return list(
        session.scalars(
            select(RatingConcern)
            .where(RatingConcern.rating_id == rating_id)
            .order_by(RatingConcern.raised_at, RatingConcern.id)
        )
    )


def may_raise_concern(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> bool:
    return policy.check(actor, Action.CREATE, _resource(KIND_RATING_CONCERN, person_ref)).allowed


def may_close_concern(
    policy: AccessMapPolicy, actor: Actor, person_ref: str, for_stage: str
) -> bool:
    """The owner of the stage the concern travelled to closes it."""
    if person_ref == actor.person_ref:
        return False
    if for_stage == "lock":
        return policy.check(actor, Action.APPROVE, _resource(KIND_RATING_YEAR, None)).allowed
    kind = {
        "department": KIND_RATING_DEPARTMENT_STEP,
        "unit": KIND_RATING_UNIT_STEP,
        "leadership": KIND_RATING_ELT_STEP,
    }[for_stage]
    return policy.check(actor, Action.EDIT, _resource(kind, person_ref)).allowed


def _stage_owners(policy: AccessMapPolicy, state: cycle.PersonState, for_stage: str) -> list[str]:
    from app.ratings import service

    if for_stage == "department":
        hod = policy.hod_of(state.person_ref)
        return [hod] if hod else []
    if for_stage == "unit":
        return service.unit_cxos(policy, state.entry.unit_ref) if state.entry else []
    if for_stage == "leadership":
        return policy.people_with_role(Role.GROUP_CEO)
    return policy.people_with_role(Role.CPO)


def raise_concern(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    concern: str | None,
) -> RatingConcern:
    """The HRBP covering the person records a concern (8d); it travels to
    the next stage, whose owner is told."""
    from app.platform.units import person_name

    session = policy.session
    cycle.plan_year_row(session, year)
    state = cycle.state_of(session, year, person_ref)
    if state.entry is None or not may_raise_concern(policy, actor, person_ref):
        raise _not_found_or_forbidden(
            policy, actor, person_ref, year, "The HRBP covering the person records a concern."
        )
    if cycle.is_locked(session, year):
        raise ProblemError(409, "ratings_locked", f"The {year} ratings are locked.")
    if state.rating is None or not state.rated:
        raise ProblemError(409, "no_rating", "There is no rating to record a concern on yet.")
    text = _text(concern, "concern", COMMENT_MAX)
    board = cycle.Board(policy, year)
    where = board.sits(state)
    for_stage = next_stage(board, state)
    row = RatingConcern(
        rating_id=state.rating.id,
        raised_by=actor.person_ref,
        raised_at_stage=where if where in ACTIVE else cycle.SITS_LEADERSHIP,
        for_stage=for_stage,
        concern=text,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="rating_concern",
        subject_id=str(row.id),
        reason=text,
        detail={"person": person_ref, "plan_year": year, "for_stage": for_stage},
    )
    for ref in _stage_owners(policy, state, for_stage):
        if ref in (actor.person_ref, person_ref):
            continue
        notifications.notify(
            session,
            recipient=ref,
            kind="rating_concern",
            title=f"{person_name(person_ref).display_name}'s {year} rating: the HRBP's concern",
            body=(
                f"Close it with a note before {CONCERN_STAGE_WORDS[for_stage].lower()} "
                "can be approved."
            ),
            link_path=f"/ratings?tab=people&year={year}&person={person_ref}",
            subject_type="rating_concern",
            subject_id=str(row.id),
        )
    return row


def close_concern(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    concern_id: uuid.UUID,
    note: str | None,
) -> RatingConcern:
    session = policy.session
    row = session.get(RatingConcern, concern_id)
    if row is None:
        raise ProblemError(404, "not_found")
    rating = _rating_of(session, row.rating_id, year)
    if not may_close_concern(policy, actor, rating.person_ref, row.for_stage):
        raise _not_found_or_forbidden(
            policy,
            actor,
            rating.person_ref,
            year,
            f"The owner of {CONCERN_STAGE_WORDS[row.for_stage].lower()} closes this concern.",
        )
    if row.closed_at is not None:
        raise ProblemError(409, "concern_closed", "This concern is closed already.")
    text = _text(note, "note", COMMENT_MAX)
    row.closed_by = actor.person_ref
    row.closed_at = _now(session)
    row.close_note = text
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_concern",
        subject_id=str(row.id),
        reason=text,
        detail={"person": rating.person_ref, "plan_year": year, "closed": True},
    )
    return row


# ---- the flags as records -----------------------------------------------------------------

FlagRefresher = Callable[[AccessMapPolicy, int, list[cycle.PersonState]], None]
_REFRESHERS: list[FlagRefresher] = []


def register_flag_refresher(refresher: FlagRefresher) -> None:
    """The Calibration Agent registers how it raises flags (at start-up)."""
    if refresher not in _REFRESHERS:
        _REFRESHERS.append(refresher)


def refresh_flags(policy: AccessMapPolicy, year: int, states: list[cycle.PersonState]) -> None:
    found = [s for s in states if s.rating is not None and s.current is not None]
    if not found:
        return
    for refresher in _REFRESHERS:
        refresher(policy, year, found)


@dataclass(frozen=True)
class RaisedFlag:
    kind: str
    words: str
    sources: tuple[str, ...]


def fingerprint(kind: str, words: str) -> str:
    """The facts a flag rests on: its words carry them (scores, counts, years)."""
    return hashlib.sha256(f"{kind}\n{words}".encode()).hexdigest()


def flags_of(session: Session, rating_id: uuid.UUID) -> list[RatingFlag]:
    return list(
        session.scalars(
            select(RatingFlag)
            .where(RatingFlag.rating_id == rating_id)
            .order_by(RatingFlag.raised_at, RatingFlag.id)
        )
    )


def _clear(session: Session, row: RatingFlag) -> None:
    row.status = "cleared"
    row.closed_at = _now(session)


def sync_flags(session: Session, rating: Rating, stage: str, raised: list[RaisedFlag]) -> None:
    """Keep the rating's flag records in step with the flags the rules raise
    now: a new one opens; an open one whose facts changed is cleared and
    opened again; one a person closed stays closed until its facts change;
    one the rules no longer raise is cleared."""
    newest: dict[str, RatingFlag] = {}
    for row in flags_of(session, rating.id):
        newest[row.kind] = row
    to_add: list[RatingFlag] = []
    for flag in raised:
        print_ = fingerprint(flag.kind, flag.words)
        row = newest.get(flag.kind)
        if row is not None and row.fingerprint == print_ and row.status != "cleared":
            continue
        if row is not None and row.status == "open":
            _clear(session, row)
        to_add.append(
            RatingFlag(
                rating_id=rating.id,
                kind=flag.kind,
                words=flag.words,
                sources=list(flag.sources),
                fingerprint=print_,
                stage=stage if stage in ACTIVE else cycle.SITS_LEADERSHIP,
            )
        )
    kinds = {f.kind for f in raised}
    for kind, row in newest.items():
        if kind not in kinds and row.status == "open":
            _clear(session, row)
    session.flush()  # the cleared rows first: one open flag per kind
    for row in to_add:
        session.add(row)
    if to_add:
        session.flush()


def may_close_flag(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    state: cycle.PersonState,
    board: cycle.Board | None = None,
) -> bool:
    """Whoever holds the rating's stage now closes its flags."""
    return cycle.change_step(policy, actor, year, state, board) in FLAG_CLOSING_STEPS


def close_flag(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    flag_id: uuid.UUID,
    outcome: str,
    note: str | None,
) -> RatingFlag:
    """A named person closes a flag: acted on, or dismissed, with one line."""
    session = policy.session
    row = session.get(RatingFlag, flag_id)
    if row is None:
        raise ProblemError(404, "not_found")
    rating = _rating_of(session, row.rating_id, year)
    state = cycle.state_of(session, year, rating.person_ref)
    if not may_close_flag(policy, actor, year, state):
        raise _not_found_or_forbidden(
            policy,
            actor,
            rating.person_ref,
            year,
            "Whoever holds the rating's stage closes its flags.",
        )
    if row.status != "open":
        raise ProblemError(409, "flag_closed", "This flag is closed already.")
    if outcome not in FLAG_OUTCOMES:
        raise _invalid("outcome", "outcome_unknown", "Choose acted on or dismissed.")
    text = _text(note, "note", FLAG_NOTE_MAX)
    if "\n" in text:  # type: ignore[operator]
        raise _invalid("note", "one_line", "One line.")
    row.status = outcome
    row.closed_by = actor.person_ref
    row.closed_at = _now(session)
    row.note = text
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_flag",
        subject_id=str(row.id),
        reason=text,
        detail={
            "person": rating.person_ref,
            "plan_year": year,
            "kind": row.kind,
            "outcome": outcome,
        },
    )
    return row


def flags_waiting(policy: AccessMapPolicy, actor: Actor, year: int) -> list[tuple[RatingFlag, str]]:
    """The open flags on the ratings whose stage the actor holds, brought up
    to date first, with the person each is on; oldest first."""
    session = policy.session
    if cycle.is_locked(session, year):
        return []
    board = cycle.Board(policy, year)
    held = [
        s
        for s in board.states.values()
        if s.rating is not None and may_close_flag(policy, actor, year, s, board)
    ]
    if not held:
        return []
    refresh_flags(policy, year, held)
    session.info[COMMIT_READS] = True  # the refresh is kept though this is a read
    people = {s.rating.id: s.person_ref for s in held}  # type: ignore[union-attr]
    rows = session.scalars(
        select(RatingFlag)
        .where(RatingFlag.rating_id.in_(list(people)), RatingFlag.status == "open")
        .order_by(RatingFlag.raised_at, RatingFlag.id)
    )
    return [(row, people[row.rating_id]) for row in rows]


# ---- the gates ----------------------------------------------------------------------------


def require_clear(
    policy: AccessMapPolicy, year: int, states: list[cycle.PersonState], stage: str
) -> None:
    """Refuse to close a stage while a flag is open, an acknowledgement is
    missing or a concern for this or an earlier stage is open in its scope."""
    session = policy.session
    rated = [s for s in states if s.rating is not None]
    if not rated:
        return
    if stage != "lock":
        refresh_flags(policy, year, rated)
    ids = [s.rating.id for s in rated]  # type: ignore[union-attr]
    open_flags = session.scalar(
        select(func.count())
        .select_from(RatingFlag)
        .where(RatingFlag.rating_id.in_(ids), RatingFlag.status == "open")
    )
    if open_flags:
        raise ProblemError(
            409,
            "flags_open",
            f"{_counted(open_flags, 'flag waits', 'flags wait')} to be closed: acted on or "
            "dismissed, each with one line.",
        )
    waiting = session.scalar(
        select(func.count())
        .select_from(RatingScrutiny)
        .where(RatingScrutiny.rating_id.in_(ids), RatingScrutiny.acknowledged_at.is_(None))
    )
    if waiting:
        raise ProblemError(
            409,
            "acknowledgements_waiting",
            f"{_counted(waiting, 'change waits', 'changes wait')} for the HRBP's acknowledgement.",
        )
    up_to = CLOSE_ORDER[: CLOSE_ORDER.index(stage) + 1]
    concerns = session.scalar(
        select(func.count())
        .select_from(RatingConcern)
        .where(
            RatingConcern.rating_id.in_(ids),
            RatingConcern.closed_at.is_(None),
            RatingConcern.for_stage.in_(up_to),
        )
    )
    if concerns:
        raise ProblemError(
            409,
            "concerns_open",
            f"{_counted(concerns, 'of the HRBP’s concerns waits', 'of the HRBP’s concerns wait')} "
            "to be closed with a note.",
        )


# ---- what waits for a person --------------------------------------------------------------


@dataclass
class Waiting:
    acknowledgements: int = 0  # changes for the HRBP to acknowledge
    concerns: int = 0  # concerns for their stage to close
    flags: int = 0  # open flags on ratings whose stage they hold


def _year_ratings(session: Session, year: int) -> dict[uuid.UUID, Rating]:
    return {r.id: r for r in session.scalars(select(Rating).where(Rating.plan_year == year))}


def acknowledgements_waiting(
    policy: AccessMapPolicy, actor: Actor, year: int
) -> list[tuple[RatingScrutiny, RatingVersion, str]]:
    """The changes the actor acknowledges as the HRBP covering the person,
    with the version and the person each is on; oldest first."""
    session = policy.session
    if cycle.is_locked(session, year):
        return []
    ratings = _year_ratings(session, year)
    if not ratings:
        return []
    found = []
    for row in session.scalars(
        select(RatingScrutiny)
        .where(
            RatingScrutiny.rating_id.in_(list(ratings)), RatingScrutiny.acknowledged_at.is_(None)
        )
        .order_by(RatingScrutiny.raised_at, RatingScrutiny.id)
    ):
        person_ref = ratings[row.rating_id].person_ref
        if may_acknowledge(policy, actor, person_ref):
            found.append((row, session.get(RatingVersion, row.version_id), person_ref))
    return found  # type: ignore[return-value]


def concerns_waiting(
    policy: AccessMapPolicy, actor: Actor, year: int
) -> list[tuple[RatingConcern, str]]:
    """The HRBP's concerns waiting at a stage the actor owns, with the person
    each is on; oldest first."""
    session = policy.session
    if cycle.is_locked(session, year):
        return []
    ratings = _year_ratings(session, year)
    if not ratings:
        return []
    found = []
    for row in session.scalars(
        select(RatingConcern)
        .where(RatingConcern.rating_id.in_(list(ratings)), RatingConcern.closed_at.is_(None))
        .order_by(RatingConcern.raised_at, RatingConcern.id)
    ):
        person_ref = ratings[row.rating_id].person_ref
        if may_close_concern(policy, actor, person_ref, row.for_stage):
            found.append((row, person_ref))
    return found


def waiting_for(policy: AccessMapPolicy, actor: Actor, year: int) -> Waiting:
    """Counts only. Read as stored: the flags are brought up to date on every
    change, before every stage closes and when a pack is opened."""
    session = policy.session
    found = Waiting()
    if cycle.is_locked(session, year):
        return found
    ratings = _year_ratings(session, year)
    if not ratings:
        return found
    ids = list(ratings)
    found.acknowledgements = len(acknowledgements_waiting(policy, actor, year))
    found.concerns = len(concerns_waiting(policy, actor, year))
    open_flags = list(
        session.scalars(
            select(RatingFlag).where(RatingFlag.rating_id.in_(ids), RatingFlag.status == "open")
        )
    )
    if open_flags:
        board = cycle.Board(policy, year)
        holds: dict[uuid.UUID, bool] = {}
        for row in open_flags:
            if row.rating_id not in holds:
                state = board.states.get(ratings[row.rating_id].person_ref)
                holds[row.rating_id] = state is not None and may_close_flag(
                    policy, actor, year, state, board
                )
            found.flags += holds[row.rating_id]
    return found


# ---- the CPO's reports (the matrix's 7 and 9) ---------------------------------------------


@dataclass(frozen=True)
class Closer:
    person_ref: str
    acted_on: int
    dismissed: int

    @property
    def dismissed_percent(self) -> Decimal:
        total = self.acted_on + self.dismissed
        return (Decimal(self.dismissed) * 100 / total).quantize(Decimal("0.1"))


@dataclass
class Report:
    plan_year: int
    locked: bool
    closers: list[Closer] = field(default_factory=list)
    dist_by_unit: list[tuple[str, int, int]] = field(default_factory=list)  # unit, DIST, changes


def may_read_report(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource(KIND_RATING_GUARDRAIL_REPORT, None)).allowed


def report(policy: AccessMapPolicy, actor: Actor, year: int) -> Report:
    """Flags closed per person (acted on, dismissed, the dismissal rate), and
    once the year is locked the changes coded DIST per unit beside every
    change after the proposal. Counts only."""
    session = policy.session
    if not may_read_report(policy, actor):
        raise ProblemError(404, "not_found")
    cycle.plan_year_row(session, year)
    found = Report(plan_year=year, locked=cycle.is_locked(session, year))
    counts: dict[str, Counter] = defaultdict(Counter)
    rows = session.execute(
        select(RatingFlag.closed_by, RatingFlag.status, func.count())
        .join(Rating, Rating.id == RatingFlag.rating_id)
        .where(Rating.plan_year == year, RatingFlag.status.in_(FLAG_OUTCOMES))
        .group_by(RatingFlag.closed_by, RatingFlag.status)
    )
    for closed_by, status, count in rows:
        counts[closed_by][status] += count
    found.closers = sorted(
        (Closer(ref, c["acted_on"], c["dismissed"]) for ref, c in counts.items()),
        key=lambda c: (-c.dismissed_percent, c.person_ref),
    )
    if found.locked:
        units: dict[str, Counter] = defaultdict(Counter)
        for rating, version in session.execute(
            select(Rating, RatingVersion)
            .join(RatingVersion, RatingVersion.rating_id == Rating.id)
            .where(Rating.plan_year == year, RatingVersion.step != "proposal")
        ):
            entry = policy.entry(rating.person_ref)
            unit = entry.unit_ref if entry else "unknown"
            units[unit]["changes"] += 1
            units[unit]["dist"] += version.reason_code == "DIST"
        found.dist_by_unit = sorted(
            ((u, c["dist"], c["changes"]) for u, c in units.items()), key=lambda r: (-r[1], r[0])
        )
    return found
