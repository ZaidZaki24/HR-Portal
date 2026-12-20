"""Where a plan year's ratings stand (plan R3-2A; A-189 to A-196; the
Calibration Authority Matrix, plan R3-2D, A-312 to A-318): the rating window,
who is rated, each person's stage, the marks, and which step a change by
someone would be made in.

- The rating window is the run-time setting `rating_window` (A-192), both
  days included: self-assessment and proposals only while it is open (a
  rating sent back to its manager stays open to them, A-316); calibration
  and the lock any time before the lock.
- Everyone in the access map with a manager is rated, unless the HRBP
  covering them has marked them "not rated this year" (A-193).
- A person's stage: not proposed, proposed, department calibrated, unit
  calibrated, ELT calibrated (signed off), locked, released (the CPO's
  ratings release date has passed), acknowledged; or not rated.
- Where each rating sits (A-313): S1 with its manager until proposed (or
  while sent back to them); S2 with the person's HOD; S3 with the unit CXO
  (straight from S1 for someone with no HOD); S4 at the leadership table
  (an ELT member's straight from S1: the closed session); then signed off,
  waiting for the CPO's lock.
- A stage opens for its scope only when the one before it is done (A-313):
  a department's S2 once everyone in it has a proposal; a unit's S3 once
  nobody in it waits at S1 or S2; the leadership table once nobody waits
  below it. Until the next stage opens the manager may still change their
  proposal while the window is open. Nobody changes their own rating.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.pay import release
from app.platform import runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import (
    ELT_GRADE,
    KIND_RATING,
    KIND_RATING_ADJUSTMENT,
    KIND_RATING_DEPARTMENT_STEP,
    KIND_RATING_ELT_STEP,
    KIND_RATING_PROPOSAL,
    KIND_RATING_UNIT_STEP,
    AccessMapPolicy,
)
from app.platform.models import AccessMapEntry
from app.platform.problems import ProblemError
from app.platform.working_days import PAKISTAN
from app.ratings.models import (
    Rating,
    RatingDepartmentCalibration,
    RatingExclusion,
    RatingSendBack,
    RatingUnitCalibration,
    RatingVersion,
    RatingYearStep,
)
from app.reward import plan_years, rules
from app.reward.models import PlanYear

# The stages, in order; "not_rated" and "not_proposed" come before the first.
STAGES = (
    "not_rated",
    "not_proposed",
    "proposed",
    "dept_calibrated",
    "unit_calibrated",
    "elt_calibrated",
    "locked",
    "released",
    "acknowledged",
)
STAGE_WORDS = {
    "not_rated": "Not rated this year",
    "not_proposed": "Not proposed yet",
    "proposed": "Proposed",
    "dept_calibrated": "Department calibrated",
    "unit_calibrated": "Unit calibrated",
    "elt_calibrated": "Signed off",
    "locked": "Locked",
    "released": "Released",
    "acknowledged": "Acknowledged",
}
# The steps a person may change a rating in (A-313); "adjust" is the CPO's
# proposed change at the leadership table, carried out by others (A-314).
STEP_KINDS = {
    "proposal": KIND_RATING_PROPOSAL,
    "department": KIND_RATING_DEPARTMENT_STEP,
    "unit": KIND_RATING_UNIT_STEP,
    "elt": KIND_RATING_ELT_STEP,
    "adjust": KIND_RATING_ADJUSTMENT,
}
STEP_WORDS = {
    "proposal": "Proposed by the manager",
    "skip_level": "Adjusted by the skip-level",
    "department": "Department calibration",
    "unit": "Unit calibration",
    "elt": "Leadership table",
    "adjust": "The CPO's proposed change",
    "dispute": "Dispute outcome",
    "escalation": "The CPO's decision on an escalation",
}
# Where a rating sits (A-313): the stage that acts on it next.
SITS_PROPOSAL, SITS_DEPARTMENT, SITS_UNIT, SITS_LEADERSHIP = (
    "proposal",
    "department",
    "unit",
    "leadership",
)
SITS_SIGNED_OFF, SITS_LOCKED = "signed_off", "locked"
SITS_WORDS = {
    SITS_PROPOSAL: "With the manager",
    SITS_DEPARTMENT: "Department calibration",
    SITS_UNIT: "Unit calibration",
    SITS_LEADERSHIP: "Leadership table",
    SITS_SIGNED_OFF: "Signed off, waiting for the lock",
    SITS_LOCKED: "Locked",
}
# A-317: what a reader in the line (the manager, above them) sees before the
# lock: the proposal and the HOD's changes they are consulted on, not later steps.
LINE_STEPS_BEFORE_LOCK = ("proposal", "skip_level", "department")


def today() -> date:
    return datetime.now(PAKISTAN).date()


def window_open(session: Session, on: date | None = None) -> bool:
    window = runtime_settings.get(session, "rating_window")
    on = on or today()
    return window is not None and window.opens <= on <= window.closes


def plan_year_row(session: Session, year: int) -> PlanYear:
    found = plan_years.find(session, year)
    if found is None:
        raise ProblemError(404, "not_found", f"Plan year {year} is not set up.")
    return found


def default_year(session: Session) -> int:
    """The plan year the Ratings screen opens on: the newest year set up, up
    to this one, whose ratings are not locked; else the newest up to this
    one; else this calendar year (Pakistan time). A year is rated as it ends."""
    this_year = today().year
    years = [py.year for py in plan_years.all_years(session) if py.year <= this_year]
    for year in years:
        if not is_locked(session, year):
            return year
    return years[0] if years else this_year


# ---- the year's rules -------------------------------------------------------------------


@dataclass(frozen=True)
class Criteria:
    version: int
    rule: rules.ManifestoCriteria


def criteria(session: Session, year: int) -> Criteria | None:
    """The year's Manifesto criteria and levels in force (A-191)."""
    row = plan_years.rules_in_force(session, year).get("manifesto_criteria")
    if row is None:
        return None
    return Criteria(row.version_no, rules.ManifestoCriteria.model_validate(row.content))


# ---- the year's marks -------------------------------------------------------------------


def lock_row(session: Session, year: int) -> RatingYearStep | None:
    return session.scalar(
        select(RatingYearStep).where(
            RatingYearStep.plan_year == year, RatingYearStep.step == "locked"
        )
    )


def is_locked(session: Session, year: int) -> bool:
    return lock_row(session, year) is not None


def elt_marks(session: Session, year: int) -> list[RatingYearStep]:
    return list(
        session.scalars(
            select(RatingYearStep)
            .where(RatingYearStep.plan_year == year, RatingYearStep.step == "elt_calibrated")
            .order_by(RatingYearStep.marked_at.desc())
        )
    )


def department_marks(session: Session, year: int) -> dict[str, list[RatingDepartmentCalibration]]:
    found: dict[str, list[RatingDepartmentCalibration]] = defaultdict(list)
    for row in session.scalars(
        select(RatingDepartmentCalibration)
        .where(RatingDepartmentCalibration.plan_year == year)
        .order_by(RatingDepartmentCalibration.marked_at.desc())
    ):
        found[row.hod_person_ref].append(row)
    return found


def unit_marks(session: Session, year: int) -> dict[str, list[RatingUnitCalibration]]:
    found: dict[str, list[RatingUnitCalibration]] = defaultdict(list)
    for row in session.scalars(
        select(RatingUnitCalibration)
        .where(RatingUnitCalibration.plan_year == year)
        .order_by(RatingUnitCalibration.marked_at.desc())
    ):
        found[row.unit_ref].append(row)
    return found


def released(session: Session, year: int) -> bool:
    """Locked, and the CPO's ratings release date has passed (A-196)."""
    return is_locked(session, year) and release.released(session, "ratings", year)


def require_open_year(session: Session, year: int) -> PlanYear:
    found = plan_year_row(session, year)
    if is_locked(session, year):
        raise ProblemError(409, "ratings_locked", f"The {year} ratings are locked.")
    return found


def require_window(session: Session) -> None:
    if not window_open(session):
        raise ProblemError(
            409,
            "rating_window_closed",
            "The rating window is closed: self-assessments, proposals and skip-level changes "
            "are made while it is open.",
        )


# ---- people and their stage -------------------------------------------------------------


@dataclass
class PersonState:
    entry: AccessMapEntry | None
    person_ref: str
    exclusion: RatingExclusion | None = None  # the newest row, when it excludes
    rating: Rating | None = None
    versions: list[RatingVersion] = field(default_factory=list)  # oldest first
    send_backs: list[RatingSendBack] = field(default_factory=list)  # oldest first

    @property
    def rated(self) -> bool:
        """With a manager and not excluded (A-193)."""
        return self.entry is not None and self.entry.manager_ref is not None and not self.excluded

    @property
    def excluded(self) -> bool:
        return self.exclusion is not None

    @property
    def current(self) -> RatingVersion | None:
        return self.versions[-1] if self.versions else None

    @property
    def open_return(self) -> RatingSendBack | None:
        """A return to the manager they have not answered with a new proposal (A-316)."""
        returns = [b for b in self.send_backs if b.to_stage == "proposal"]
        if not returns:
            return None
        newest = returns[-1]
        answered = any(
            v.step == "proposal" and v.changed_at > newest.sent_at for v in self.versions
        )
        return None if answered else newest

    @property
    def elt(self) -> bool:
        return self.entry is not None and self.entry.grade == ELT_GRADE

    def stage(self, year_released: bool) -> str:
        if self.excluded or (self.entry is not None and self.entry.manager_ref is None):
            return "not_rated"
        if self.rating is None:
            return "not_proposed"
        if self.rating.status == "locked" and year_released:
            return "released"
        return self.rating.status


def _exclusions(session: Session, year: int, people: set[str] | None) -> dict[str, RatingExclusion]:
    """The newest exclusion row per person, kept only where it excludes."""
    stmt = (
        select(RatingExclusion)
        .where(RatingExclusion.plan_year == year)
        .order_by(RatingExclusion.person_ref, RatingExclusion.set_at.desc())
        .ext(distinct_on(RatingExclusion.person_ref))
    )
    if people is not None:
        stmt = stmt.where(RatingExclusion.person_ref.in_(people))
    return {row.person_ref: row for row in session.scalars(stmt) if row.excluded}


def newest_exclusion(session: Session, year: int, person_ref: str) -> RatingExclusion | None:
    """The newest row, excluding or not (for its undoing's history)."""
    return session.scalar(
        select(RatingExclusion)
        .where(RatingExclusion.plan_year == year, RatingExclusion.person_ref == person_ref)
        .order_by(RatingExclusion.set_at.desc())
        .limit(1)
    )


def states(session: Session, year: int, people: set[str] | None = None) -> dict[str, PersonState]:
    """Everyone in the access map (or these people), with their rating of the year."""
    entries_stmt = select(AccessMapEntry)
    if people is not None:
        entries_stmt = entries_stmt.where(AccessMapEntry.person_ref.in_(people))
    found = {e.person_ref: PersonState(e, e.person_ref) for e in session.scalars(entries_stmt)}
    ratings_stmt = select(Rating).where(Rating.plan_year == year)
    if people is not None:
        ratings_stmt = ratings_stmt.where(Rating.person_ref.in_(people))
    ratings = {r.id: r for r in session.scalars(ratings_stmt)}
    for rating in ratings.values():
        state = found.setdefault(rating.person_ref, PersonState(None, rating.person_ref))
        state.rating = rating
    if ratings:
        for version in session.scalars(
            select(RatingVersion)
            .where(RatingVersion.rating_id.in_(ratings))
            .order_by(RatingVersion.rating_id, RatingVersion.version_no)
        ):
            found[ratings[version.rating_id].person_ref].versions.append(version)
        for back in session.scalars(
            select(RatingSendBack)
            .where(RatingSendBack.rating_id.in_(ratings))
            .order_by(RatingSendBack.rating_id, RatingSendBack.sent_at)
        ):
            found[ratings[back.rating_id].person_ref].send_backs.append(back)
    for ref, row in _exclusions(session, year, people).items():
        if ref in found:
            found[ref].exclusion = row
    return found


def state_of(session: Session, year: int, person_ref: str) -> PersonState:
    return states(session, year, {person_ref}).get(person_ref, PersonState(None, person_ref))


# ---- where each rating sits, and which stages are open (A-313) -----------------------------


class Board:
    """The year's ratings and where each sits, for one request: built once
    and asked many times (a list, the room, a mark)."""

    def __init__(
        self,
        policy: AccessMapPolicy,
        year: int,
        states: dict[str, PersonState] | None = None,
    ) -> None:
        self.policy = policy
        self.year = year
        self.states = states if states is not None else _states_cached(policy.session, year)
        self.locked = is_locked(policy.session, year)
        self._rated = [st for st in self.states.values() if st.rated]

    def hod(self, ref: str) -> str | None:
        state = self.states.get(ref)
        if state is not None and state.elt:
            return None  # the closed session: no department step (A-313)
        return self.policy.hod_of(ref)

    def sits(self, state: PersonState) -> str | None:
        """The stage that acts on this rating next; None when not rated."""
        if not state.rated:
            return None
        rating = state.rating
        if rating is None or state.open_return is not None:
            return SITS_PROPOSAL
        status = rating.status
        if status in ("locked", "acknowledged"):
            return SITS_LOCKED
        if status == "elt_calibrated":
            return SITS_SIGNED_OFF
        if status == "unit_calibrated" or state.elt:
            return SITS_LEADERSHIP
        if status == "dept_calibrated":
            return SITS_UNIT
        return SITS_DEPARTMENT if self.hod(state.person_ref) else SITS_UNIT

    def department(self, hod_ref: str) -> list[PersonState]:
        return [st for st in self._rated if self.hod(st.person_ref) == hod_ref]

    def unit(self, unit_ref: str) -> list[PersonState]:
        return [
            st
            for st in self._rated
            if not st.elt and st.entry is not None and st.entry.unit_ref == unit_ref
        ]

    def department_open(self, hod_ref: str) -> bool:
        """S2 opens once everyone in the department has a proposal."""
        people = self.department(hod_ref)
        return bool(people) and all(st.rating is not None for st in people)

    def unit_open(self, unit_ref: str) -> bool:
        """S3 opens once nobody in the unit waits at S1 or S2."""
        people = self.unit(unit_ref)
        return bool(people) and all(
            self.sits(st) not in (SITS_PROPOSAL, SITS_DEPARTMENT) for st in people
        )

    def leadership_open(self) -> bool:
        """The leadership table opens once nobody waits below it."""
        return bool(self._rated) and all(
            self.sits(st) not in (SITS_PROPOSAL, SITS_DEPARTMENT, SITS_UNIT) for st in self._rated
        )

    def next_open(self, state: PersonState) -> bool:
        """Whether the stage after the manager's has opened for this rating."""
        where = self.sits(state)
        if where == SITS_DEPARTMENT:
            return self.department_open(self.hod(state.person_ref))  # type: ignore[arg-type]
        if where == SITS_UNIT:
            return self.unit_open(state.entry.unit_ref)  # type: ignore[union-attr]
        if where == SITS_LEADERSHIP:
            return self.leadership_open()
        return True

    def stage_open(self, state: PersonState) -> bool:
        """Whether the stage this rating sits at is open for it."""
        where = self.sits(state)
        if where == SITS_PROPOSAL:
            return True
        return self.next_open(state)


def _states_cached(session: Session, year: int) -> dict[str, PersonState]:
    return states(session, year)


def board(policy: AccessMapPolicy, year: int) -> Board:
    return Board(policy, year)


# ---- which step a change would be made in -------------------------------------------------


def _may(policy: AccessMapPolicy, actor: Actor, kind: str, person_ref: str) -> bool:
    found = Resource(DataClass.RATINGS, subject_person_ref=person_ref, unit_ref=None, kind=kind)
    action = (
        Action.CREATE if kind in (KIND_RATING_PROPOSAL, KIND_RATING_ADJUSTMENT) else Action.EDIT
    )
    return policy.check(actor, action, found).allowed


def change_step(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    state: PersonState,
    found: Board | None = None,
) -> str | None:
    """The step in which this actor would give or change this person's rating
    now; None when they may not (A-313, A-314). "adjust" is the CPO's
    proposed change at the leadership table, which others carry out."""
    session = policy.session
    if not state.rated or is_locked(session, year):
        return None
    ref = state.person_ref
    if state.rating is None:
        if window_open(session) and _may(policy, actor, KIND_RATING_PROPOSAL, ref):
            return "proposal"
        return None
    if state.open_return is not None:
        # A-316: a rating sent back to its manager is theirs alone until given again.
        return "proposal" if _may(policy, actor, KIND_RATING_PROPOSAL, ref) else None
    found = found or Board(policy, year)
    where = found.sits(state)
    if where in (SITS_SIGNED_OFF, SITS_LOCKED, None):
        return None
    if (
        state.rating.status == "proposed"
        and window_open(session)
        and not found.next_open(state)
        and _may(policy, actor, KIND_RATING_PROPOSAL, ref)
    ):
        return "proposal"
    if not found.stage_open(state):
        return None
    if where == SITS_DEPARTMENT and _may(policy, actor, KIND_RATING_DEPARTMENT_STEP, ref):
        return "department"
    if where == SITS_UNIT and _may(policy, actor, KIND_RATING_UNIT_STEP, ref):
        return "unit"
    if where == SITS_LEADERSHIP:
        if _may(policy, actor, KIND_RATING_ELT_STEP, ref):
            return "elt"
        if _may(policy, actor, KIND_RATING_ADJUSTMENT, ref):
            return "adjust"
    return None


def has_any_step(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> bool:
    """Whether the actor may act on this person's rating in any step at all."""
    return any(_may(policy, actor, kind, person_ref) for kind in STEP_KINDS.values())


def why_no_change(policy: AccessMapPolicy, actor: Actor, year: int, state: PersonState) -> str:
    """Plain words for a refused change, for the 409 or 403 it answers."""
    session = policy.session
    if is_locked(session, year):
        return f"The {year} ratings are locked."
    if not state.rated:
        return "This person is not rated this year."
    if state.rating is None:
        return (
            "The rating window is closed."
            if not window_open(session)
            else ("This rating is not yours to propose.")
        )
    if state.open_return is not None:
        return "This rating is back with the manager."
    found = Board(policy, year)
    where = found.sits(state)
    if where == SITS_SIGNED_OFF:
        return "The leadership table has signed this rating off; it waits for the lock."
    if not found.stage_open(state):
        return f"{SITS_WORDS[where]} has not started for this rating yet."  # type: ignore[index]
    return f"This rating is in {SITS_WORDS[where].lower()}, which is not yours."  # type: ignore[index]


def shown_versions(state: PersonState, rule: str, locked: bool) -> list[RatingVersion]:
    """The versions a reader sees (A-317): before the lock someone who reads
    the rating because it is in their line sees the proposal and the HOD's
    changes only; everyone else, and everyone after the lock, sees all."""
    if locked or rule != "rating_line":
        return state.versions
    return [v for v in state.versions if v.step in LINE_STEPS_BEFORE_LOCK]


def may_read(policy: AccessMapPolicy, actor: Actor, person_ref: str, year: int) -> bool:
    found = Resource(
        DataClass.RATINGS,
        subject_person_ref=person_ref,
        unit_ref=None,
        kind=KIND_RATING,
        plan_year=year,
    )
    return policy.check(actor, Action.READ, found).allowed
