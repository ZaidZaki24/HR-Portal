"""The Calibration Agent's evidence pack and flags (plan R3-2C; plain BRD
section 8; Developer BRD AGT-03, RAT-03 and RAT-06 *; owner's answers A-250
and A-251).

- The pack: one person's KPI results (the what score), confirmed feedback,
  confirmed check-in summaries and the last three years' ratings, every item
  with its source. It is for whoever has a step in that person's rating (the
  manager, the skip-level, the HRBP, the unit CXO, the Group CEO and the
  CPO), never the person, and each look is logged as a look at the rating.
- What it shows follows the rules each part already has (A-250): feedback
  words and summaries only to whoever may read them today (C-01), counts to
  everyone the pack is for; past years by the ratings rules (A-221).
- The flags are worked out here, by the year's `calibration_flags` rules,
  never by a model (A-251): a rating outside the what score its band expects
  by more than the margin, the same rating for `repeat_years` running, a
  change after the proposal that moves the rating further from the evidence,
  and fewer confirmed feedback items than `min_feedback`. Skew is a group's
  distribution by manager, unit, grade and length of service against the
  agreed curve, with the curve's own tolerance and minimum group size.
- Never an input: salary, gender, age, location (AGT-13 *); none is read here.
- Switched off for the viewer's entity, the agent shows nothing (R-07).
- Kept as records (plan R3-2D slice 2): once a rating is given, its flags
  are `rating_flag` rows the ratings' guardrails keep, each closed by a named
  person; the pack shows them with their status (`calibration_flag_records`).
- The person's own pack (slice 2), from the release date: their KPI results,
  feedback and check-ins as their own rules allow, and their past years; no
  flags and no questions.
- It sits beside the ratings, never inside them: nothing in app/ratings
  imports it, and nothing here changes a rating (tests/test_data_boundaries.py).
"""

import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import func, select

from app.agents import runtime
from app.agents.calibration_task import PROMPTS, PromptFlag, PromptRequest
from app.checkins import check_ins
from app.checkins import feedback as feedback_service
from app.checkins.models import CheckIn, FeedbackItem
from app.history import reading as history_reading
from app.history.models import EnableRating
from app.platform.access import Action, Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.platform.working_days import PAKISTAN
from app.ratings import calibration, cycle, guardrails, reading, what
from app.ratings.models import RatingFlag
from app.reward import plan_years, rules
from app.reward.models import Calculation

AGENT = "calibration"
HISTORY_YEARS = 3  # plain BRD section 8: "the last three years' ratings"
FROM_OTHERS = ("manager", "peer")  # confirmed feedback the flag counts (A-251)
IN_PACK = ("manager", "peer", "self_reflection")
FLAG_KINDS = ("above_evidence", "below_evidence", "repeat", "override", "thin_evidence")
SKEW_BY = ("manager", "unit", "grade", "service")


def enabled(policy: AccessMapPolicy, actor: Actor) -> bool:
    return runtime.enabled(policy.session, AGENT, runtime.entity_of(policy, actor))


def off_message() -> str:
    from app.agents import registry

    return registry.spec(AGENT).off_message


def flag_rules(session, year: int) -> tuple[rules.CalibrationFlags | None, int | None]:  # noqa: ANN001
    row = plan_years.rules_in_force(session, year).get("calibration_flags")
    if row is None:
        return None, None
    return rules.CalibrationFlags.model_validate(row.content), row.version_no


def _plain(value: Decimal) -> str:
    return calibration.rules_plain(value)


# ---- who sees a pack ----------------------------------------------------------------------


def may_see(policy: AccessMapPolicy, actor: Actor, person_ref: str, year: int) -> bool:
    """Whoever has a step in the person's rating and may read it (A-250), the
    HRBP covering them, who challenges at each stage (A-313), and the panel
    on their dispute (A-321)."""
    if person_ref == actor.person_ref:
        return False
    allowed = reading.decision(policy, actor, person_ref, year)
    return (
        allowed.allowed
        and not allowed.via_break_glass
        and (
            cycle.has_any_step(policy, actor, person_ref)
            or allowed.reason in ("rating_hrbp_unit", "rating_dispute_panel")
        )
    )


# ---- the parts ----------------------------------------------------------------------------


@dataclass(frozen=True)
class FeedbackEvidence:
    item: FeedbackItem
    giver_shown: bool
    kpi_name: str | None


@dataclass(frozen=True)
class CheckInEvidence:
    check_in: CheckIn
    went_well: str
    to_improve: str


@dataclass(frozen=True)
class PastRating:
    year: int
    code: str
    label: str | None  # ENABLE's own words, never expanded (A-223)
    source: str  # "system": locked in this system; "enable": ENABLE's final rating


@dataclass(frozen=True)
class Flag:
    kind: str
    words: str
    sources: tuple[str, ...]


@dataclass(frozen=True)
class Prompt:
    flag: str
    text: str
    source: str


@dataclass
class Pack:
    person_ref: str
    plan_year: int
    enabled: bool
    rating: str | None = None
    requested: str | None = None
    what_score: Decimal | None = None
    what_calculation_id: uuid.UUID | None = None
    feedback_count: int = 0
    feedback: list[FeedbackEvidence] = field(default_factory=list)
    check_in_count: int = 0
    check_ins: list[CheckInEvidence] = field(default_factory=list)
    history: list[PastRating] = field(default_factory=list)
    rules_version: int | None = None
    flags: list[Flag] = field(default_factory=list)  # the open ones
    flag_records: list[RatingFlag] = field(default_factory=list)  # every one kept, oldest first
    may_close_flags: bool = False
    prompts: list[Prompt] = field(default_factory=list)
    prompts_note: str | None = None


def _year_bounds(year: int) -> tuple[datetime, datetime]:
    return datetime(year, 1, 1, tzinfo=PAKISTAN), datetime(year + 1, 1, 1, tzinfo=PAKISTAN)


def feedback_counts(session, year: int, people: set[str]) -> Counter:  # noqa: ANN001
    """Confirmed feedback from others in the plan year, per person: given
    feedback is final once given, so every item counts (A-251)."""
    since, until = _year_bounds(year)
    rows = session.execute(
        select(FeedbackItem.receiver_person_ref, func.count())
        .where(
            FeedbackItem.receiver_person_ref.in_(people),
            FeedbackItem.kind.in_(FROM_OTHERS),
            FeedbackItem.created_at >= since,
            FeedbackItem.created_at < until,
        )
        .group_by(FeedbackItem.receiver_person_ref)
    )
    return Counter(dict(rows.all()))


def _confirmed_check_ins(session, year: int, person_ref: str) -> list[CheckIn]:  # noqa: ANN001
    since, until = _year_bounds(year)
    return list(
        session.scalars(
            select(CheckIn)
            .where(
                CheckIn.employee_person_ref == person_ref,
                CheckIn.status == "confirmed",
                CheckIn.confirmed_at >= since,
                CheckIn.confirmed_at < until,
            )
            .order_by(CheckIn.confirmed_at.desc())
        )
    )


def past_codes(session, year: int, people: set[str]) -> dict[str, dict[int, PastRating]]:  # noqa: ANN001
    """Each person's final rating of the years before `year`: the rating
    locked in this system where the year was locked here, else ENABLE's."""
    years = list(range(year - HISTORY_YEARS, year))
    found: dict[str, dict[int, PastRating]] = {ref: {} for ref in people}
    locked_years = [y for y in years if cycle.is_locked(session, y)]
    if locked_years:
        for y in locked_years:
            for ref, state in cycle.states(session, y, people).items():
                if state.current and state.rating and state.rating.status == "locked":
                    found[ref][y] = PastRating(y, state.current.code, None, "system")
    for row in session.scalars(
        select(EnableRating).where(
            EnableRating.person_ref.in_(people), EnableRating.plan_year.in_(years)
        )
    ):
        found[row.person_ref].setdefault(
            row.plan_year, PastRating(row.plan_year, row.code, row.label, "enable")
        )
    return found


def score_now(
    session,  # noqa: ANN001
    year: int,
    state: cycle.PersonState,
) -> tuple[Decimal | None, uuid.UUID | None]:
    """The what score the rating names, or the score as it stands before one."""
    current = state.current
    if current is not None:
        if current.what_calculation_id is None:
            return None, None
        calc = session.get(Calculation, current.what_calculation_id)
        return what.score_of(calc), current.what_calculation_id
    live = what.live(session, year, state.person_ref)
    if live.output is None or live.output.get("score") is None:
        return None, None
    return Decimal(live.output["score"]), None


def proposed_code(state: cycle.PersonState) -> str | None:
    proposals = [v for v in state.versions if v.step == "proposal"]
    return proposals[-1].code if proposals else None


# ---- the flags (A-251) --------------------------------------------------------------------


_outside = guardrails.outside_band


def _band_words(band: rules.FlagBand) -> str:
    if band.what_from is not None and band.what_to is not None:
        return f"from {_plain(band.what_from)} to below {_plain(band.what_to)}"
    if band.what_from is not None:
        return f"from {_plain(band.what_from)}"
    return f"below {_plain(band.what_to)}"  # type: ignore[arg-type]


def person_flags(
    found: rules.CalibrationFlags,
    *,
    year: int,
    code: str | None,
    proposed: str | None,
    score: Decimal | None,
    feedback: int,
    history: dict[int, PastRating],
) -> list[Flag]:
    """A person's flags by the rules; no flag ever names a rating to give."""
    flags: list[Flag] = []
    margin = found.band_margin_points
    shown = None if score is None else calibration.shown(score)
    if code is not None and score is not None and (band := found.band(code)) is not None:
        off = _outside(band, score)
        if off < -margin or off > margin:
            side = "below" if off < 0 else "above"
            flags.append(
                Flag(
                    "above_evidence" if off < 0 else "below_evidence",
                    f"{code} expects a what score {_band_words(band)}; this one is {shown}, "
                    f"more than {_plain(margin)} points {side} it.",
                    (f"What score {shown}", f"Calibration flags: {code}'s band"),
                )
            )
        if proposed is not None and proposed != code:
            before = _outside(found.band(proposed), score)
            if abs(off) > margin and abs(off) > abs(before):
                flags.append(
                    Flag(
                        "override",
                        f"Changed from {proposed} to {code} after the proposal, further from "
                        f"the what score of {shown}.",
                        (f"The proposal: {proposed}", f"What score {shown}"),
                    )
                )
    if code is not None:
        run = [year]
        for y in range(year - 1, year - found.repeat_years, -1):
            past = history.get(y)
            if past is None or past.code != code:
                break
            run.append(y)
        if len(run) >= found.repeat_years:
            years = ", ".join(str(y) for y in run[:-1]) + f" and {run[-1]}"
            sources = tuple(
                f"{'ENABLE' if history[y].source == 'enable' else 'Locked rating'} {y}"
                for y in run[1:]
            )
            flags.append(Flag("repeat", f"{code} in {years}.", sources))
    if feedback < found.min_feedback:
        flags.append(
            Flag(
                "thin_evidence",
                f"{feedback} confirmed feedback items this year, fewer than {found.min_feedback}.",
                (f"Confirmed feedback in {year}",),
            )
        )
    return flags


def years_running(code: str | None, year: int, history: dict[int, PastRating]) -> int:
    if code is None:
        return 0
    count = 1
    for y in range(year - 1, year - HISTORY_YEARS - 1, -1):
        if (past := history.get(y)) is None or past.code != code:
            break
        count += 1
    return count


# ---- the pack -----------------------------------------------------------------------------


def pack(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    person_ref: str,
    page: str,
    *,
    prompts: bool = True,
) -> Pack:
    """One person's evidence pack, for whoever has a step in their rating;
    404 for anyone else. Each look is logged. `prompts`: ask the agent for
    its questions (Alex reads the flags without them)."""
    session = policy.session
    cycle.plan_year_row(session, year)
    if not may_see(policy, actor, person_ref, year):
        raise ProblemError(404, "not_found")
    state = cycle.state_of(session, year, person_ref)
    if state.entry is None and state.rating is None:
        raise ProblemError(404, "not_found")
    reading.log_read(
        policy, actor, person_ref, year, reading.decision(policy, actor, person_ref, year), page
    )
    if not enabled(policy, actor):
        return Pack(person_ref, year, enabled=False)
    found = Pack(person_ref, year, enabled=True)
    found.rating = state.current.code if state.current else None
    found.requested = calibration.requested_code(state)
    found.what_score, found.what_calculation_id = score_now(session, year, state)

    found.feedback_count = feedback_counts(session, year, {person_ref})[person_ref]
    found.feedback = [
        FeedbackEvidence(s.item, s.giver_shown, s.kpi_name)
        for s in feedback_service.list_items(policy, actor, about=person_ref, plan_year=year)
        if s.item.kind in IN_PACK and s.item.receiver_person_ref == person_ref
    ]
    confirmed = _confirmed_check_ins(session, year, person_ref)
    found.check_in_count = len(confirmed)
    for check_in in confirmed:
        if not policy.check(actor, Action.READ, check_ins.resource(check_in)).allowed:
            continue
        summary = check_ins.latest_summary(session, check_in.id)
        if summary is not None:
            found.check_ins.append(CheckInEvidence(check_in, summary.went_well, summary.to_improve))

    # A flag never tells the viewer more than they may read: the years they
    # may not see are left out of the history the flags are worked out on.
    history = _readable_history(
        policy, actor, person_ref, past_codes(session, year, {person_ref})[person_ref], page
    )
    found.history = [history[y] for y in sorted(history, reverse=True)]

    found_rules, found.rules_version = flag_rules(session, year)
    if state.rating is not None and state.current is not None:
        # Kept as records once a rating is given (slice 2): brought up to
        # date, then read with their status.
        guardrails.refresh_flags(policy, year, [state])
        found.flag_records = guardrails.flags_of(session, state.rating.id)
        found.flags = [
            Flag(r.kind, r.words, tuple(r.sources))
            for r in found.flag_records
            if r.status == "open"
        ]
        found.may_close_flags = guardrails.may_close_flag(policy, actor, year, state)
    elif found_rules is not None:
        found.flags = person_flags(
            found_rules,
            year=year,
            code=found.rating,
            proposed=proposed_code(state),
            score=found.what_score,
            feedback=found.feedback_count,
            history=history,
        )
    if found.flags and prompts:
        _ask_for_prompts(policy, actor, found, history)
    return found


def own_pack(policy: AccessMapPolicy, actor: Actor, year: int, page: str) -> Pack:
    """The person's own pack, from the release date of their rating: the
    evidence it rests on as their own rules let them read it; no flags and
    no questions (slice 2). 404 before release."""
    session = policy.session
    me = actor.person_ref
    cycle.plan_year_row(session, year)
    state = cycle.state_of(session, year, me)
    if state.rating is None or not reading.decision(policy, actor, me, year).allowed:
        raise ProblemError(404, "not_found")
    found = Pack(me, year, enabled=True)
    found.rating = state.current.code if state.current else None
    found.what_score, found.what_calculation_id = score_now(session, year, state)
    found.feedback_count = feedback_counts(session, year, {me})[me]
    found.feedback = [
        FeedbackEvidence(s.item, s.giver_shown, s.kpi_name)
        for s in feedback_service.list_items(policy, actor, about=me, plan_year=year)
        if s.item.kind in IN_PACK and s.item.receiver_person_ref == me
    ]
    confirmed = _confirmed_check_ins(session, year, me)
    found.check_in_count = len(confirmed)
    for check_in in confirmed:
        if not policy.check(actor, Action.READ, check_ins.resource(check_in)).allowed:
            continue
        summary = check_ins.latest_summary(session, check_in.id)
        if summary is not None:
            found.check_ins.append(CheckInEvidence(check_in, summary.went_well, summary.to_improve))
    history = _readable_history(policy, actor, me, past_codes(session, year, {me})[me], page)
    found.history = [history[y] for y in sorted(history, reverse=True)]
    return found


def _readable_history(
    policy: AccessMapPolicy,
    actor: Actor,
    person_ref: str,
    history: dict[int, PastRating],
    page: str,
) -> dict[int, PastRating]:
    """The past years the viewer may read: a locked rating by the ratings
    rules of its year, ENABLE's by the history's rules (A-221); each logged."""
    shown: dict[int, PastRating] = {}
    enable_seen = None
    for y, past in history.items():
        if past.source == "system":
            allowed = reading.decision(policy, actor, person_ref, y)
            if allowed.allowed and not allowed.via_break_glass:
                reading.log_read(policy, actor, person_ref, y, allowed, page)
                shown[y] = past
        else:
            if enable_seen is None:
                enable_seen = history_reading.access(policy, actor, person_ref)
                if enable_seen.reviews.allowed:
                    history_reading.log_look(policy, actor, person_ref, enable_seen, page)
            if enable_seen.reviews.allowed and not enable_seen.reviews.via_break_glass:
                shown[y] = past
    return shown


def _ask_for_prompts(
    policy: AccessMapPolicy, actor: Actor, found: Pack, history: dict[int, PastRating]
) -> None:
    request = PromptRequest(
        plan_year=found.plan_year,
        rating=found.rating,
        requested=found.requested,
        what_score=None if found.what_score is None else str(calibration.shown(found.what_score)),
        feedback=found.feedback_count,
        check_ins=found.check_in_count,
        years_running=years_running(found.rating, found.plan_year, history),
        flags=tuple(PromptFlag(f.kind, f.words) for f in found.flags),
    )
    called = runtime.try_call(policy, actor, PROMPTS, request)
    if called is None:
        found.prompts_note = "The Calibration Agent could not write its questions just now."
        return
    sources = called.answer.sources
    found.prompts = [
        Prompt(p["flag"], p["text"], sources.get(p["flag"], "")) for p in called.answer.result
    ]


# ---- skew in a group ----------------------------------------------------------------------


@dataclass(frozen=True)
class Skew:
    by: str  # manager, unit, grade, service
    key: str
    label: str
    people: int  # with a rating
    shares: list[calibration.Share]  # the ones off the curve


def service_band(found: rules.CalibrationFlags, hired: date | None, year: int) -> str | None:
    """The length-of-service band at the end of the plan year; None when the
    people data has no hire date (X-05)."""
    if hired is None:
        return None
    end = date(year, 12, 31)
    years = end.year - hired.year - ((end.month, end.day) < (hired.month, hired.day))
    edges = found.service_bands_years
    if years < edges[0]:
        return f"Under {edges[0]} year{'s' if edges[0] != 1 else ''}"
    for low, high in zip(edges, edges[1:], strict=False):
        if low <= years < high:
            return f"{low} to {high} years"
    return f"{edges[-1]} years or more"


def skew(
    session,  # noqa: ANN001
    year: int,
    states: list[cycle.PersonState],
    curve: calibration.Curve,
    found: rules.CalibrationFlags,
    names,  # noqa: ANN001 (ref -> words: a manager's or a unit's name)
) -> list[Skew]:
    """Each part of the group (by manager, unit, grade and length of service)
    with enough people that sits off the agreed curve (A-251)."""
    if curve.targets is None:
        return []
    directory = get_people_directory()
    groups: dict[tuple[str, str], list[cycle.PersonState]] = {}
    for state in states:
        entry = state.entry
        if entry is None or state.current is None:
            continue
        keys = {
            "manager": entry.manager_ref,
            "unit": entry.unit_ref,
            "grade": entry.grade,
            "service": service_band(found, directory.hire_date(state.person_ref), year),
        }
        for by in SKEW_BY:
            if keys[by] is not None:
                groups.setdefault((by, keys[by]), []).append(state)  # type: ignore[arg-type]
    found_skew: list[Skew] = []
    for (by, key), members in groups.items():
        if by == "unit" and len({s.entry.unit_ref for s in states if s.entry}) < 2:  # type: ignore[union-attr]
            continue  # one unit: its skew is the group's own, shown on the curve
        shape = calibration.distribution(calibration.counts_of(members), curve)
        if not shape.applies:
            continue
        off = [s for s in shape.shares if s.flag in ("above", "below")]
        if off:
            label = names(by, key)
            found_skew.append(Skew(by, key, label, shape.with_rating, off))
    order = {by: i for i, by in enumerate(SKEW_BY)}
    return sorted(found_skew, key=lambda s: (order[s.by], s.label.casefold()))
