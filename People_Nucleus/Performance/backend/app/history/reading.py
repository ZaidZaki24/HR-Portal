"""Reading the ENABLE history as section 12 lets each person see it (I-12;
owner's answers A-220 and A-221 of 2 Nov 2026).

- Past goals and team links are goals (P1): the person, their line, the
  unit's HRBP and CXO, and those who see everyone's goals.
- Reviews, competencies and final ratings are ratings (P3): the same rules
  as a rating today, the person's own counted as released (A-221).
- Who sees whose: `AccessMapPolicy` (`KIND_ENABLE_GOALS`,
  `KIND_ENABLE_REVIEWS`), never filtered anywhere else.
- Every look at someone else's history is written to the audit log with the
  rules that allowed it, once per viewer, person and page per request; a
  look under break-glass is logged against the grant instead.

Screens, the Goal Agent and the voice assistant read through this module.
"""

from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.history.models import (
    EnableGoal,
    EnableGoalLink,
    EnableImport,
    EnablePersonYear,
    EnableRating,
    EnableReview,
    EnableReviewCompetency,
    EnableReviewGoal,
)
from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Decision, Resource
from app.platform.access_policy import (
    COMMIT_READS,
    KIND_ENABLE_GOALS,
    KIND_ENABLE_REVIEWS,
    AccessMapPolicy,
)
from app.platform.problems import ProblemError

_LOGGED = "enable_history_reads_logged"

RULE_WORDS = {
    "goals_all": "Section 12: sees everyone's goals",
    "goals_line": "In their line",
    "goals_unit": "HRBP or unit CXO of the person's unit",
    "rating_all": "Section 12: sees everyone's rating",
    "rating_hrbp_unit": "HRBP of the person's unit",
    "rating_unit_cxo_unit": "Unit CXO of the person's unit",
    "rating_line": "In their line",
    "rating_people_committee_named_elt": "People Committee: ELT named",
}


@dataclass(frozen=True)
class Access:
    goals: Decision
    reviews: Decision


def access(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> Access:
    goals = policy.check(
        actor,
        Action.READ,
        Resource(
            DataClass.GOALS, subject_person_ref=person_ref, unit_ref=None, kind=KIND_ENABLE_GOALS
        ),
    )
    reviews = policy.check(
        actor,
        Action.READ,
        Resource(
            DataClass.RATINGS,
            subject_person_ref=person_ref,
            unit_ref=None,
            kind=KIND_ENABLE_REVIEWS,
        ),
    )
    return Access(goals, reviews)


def _log(policy: AccessMapPolicy, actor: Actor, person_ref: str, seen: Access, page: str) -> None:
    allowed = [d for d in (seen.goals, seen.reviews) if d.allowed and not d.via_break_glass]
    if person_ref == actor.person_ref or not allowed:
        return
    session = policy.session
    logged: set[tuple[str, str, str]] = session.info.setdefault(_LOGGED, set())
    look = (actor.person_ref, person_ref, page)
    if look in logged:
        return
    logged.add(look)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="read",
        subject_type="enable_history",
        subject_id=person_ref,
        reason="; ".join(dict.fromkeys(RULE_WORDS.get(d.reason, d.reason) for d in allowed)),
        detail={
            "page": page,
            "goals_rule": seen.goals.reason if seen.goals.allowed else None,
            "reviews_rule": seen.reviews.reason if seen.reviews.allowed else None,
        },
    )
    session.info[COMMIT_READS] = True


def log_look(
    policy: AccessMapPolicy, actor: Actor, person_ref: str, seen: Access, page: str
) -> None:
    """Log a look at someone's ENABLE history made from another screen (the
    Calibration Agent's evidence pack, plan R3-2C), as the panel's own is."""
    _log(policy, actor, person_ref, seen, page)


@dataclass
class Review:
    row: EnableReview
    goals: list[EnableReviewGoal] = field(default_factory=list)
    competencies: list[EnableReviewCompetency] = field(default_factory=list)


@dataclass
class Year:
    plan_year: int
    loaded: EnableImport
    context: EnablePersonYear | None = None
    goals: list[EnableGoal] | None = None  # None: not the reader's to see
    links_received: list[EnableGoalLink] | None = None
    links_given: list[EnableGoalLink] | None = None
    reviews: list[Review] | None = None
    rating: EnableRating | None = None


@dataclass(frozen=True)
class History:
    person_ref: str
    sees_goals: bool
    sees_reviews: bool
    years: list[Year]  # newest first; only years with something in them


def _rows(session: Session, model, *where) -> list:  # noqa: ANN001
    return list(session.scalars(select(model).where(*where)))


def history_of(session: Session, person_ref: str, *, goals: bool, reviews: bool) -> list[Year]:
    """Everything loaded about one person, by plan year, holding only the
    sections asked for. No access check: callers check first."""
    imports = {i.plan_year: i for i in _rows(session, EnableImport)}
    years: dict[int, Year] = {}

    def year(plan_year: int) -> Year:
        if plan_year not in years:
            years[plan_year] = Year(plan_year, imports[plan_year])
        return years[plan_year]

    contexts = {
        c.plan_year: c
        for c in _rows(session, EnablePersonYear, EnablePersonYear.person_ref == person_ref)
    }
    if goals:
        found = sorted(
            _rows(session, EnableGoal, EnableGoal.person_ref == person_ref),
            key=lambda g: (g.plan_year, g.position),
        )
        links = sorted(
            _rows(
                session,
                EnableGoalLink,
                or_(
                    EnableGoalLink.member_person_ref == person_ref,
                    EnableGoalLink.leader_person_ref == person_ref,
                ),
            ),
            key=lambda link: (link.plan_year, link.title.casefold(), link.member_person_ref),
        )
        for plan_year in {g.plan_year for g in found} | {link.plan_year for link in links}:
            entry = year(plan_year)
            entry.goals = [g for g in found if g.plan_year == plan_year]
            entry.links_received = [
                link
                for link in links
                if link.plan_year == plan_year and link.member_person_ref == person_ref
            ]
            entry.links_given = [
                link
                for link in links
                if link.plan_year == plan_year and link.leader_person_ref == person_ref
            ]
    if reviews:
        found_reviews = _rows(session, EnableReview, EnableReview.person_ref == person_ref)
        ids = [r.id for r in found_reviews]
        lines: dict = defaultdict(list)
        for line in _rows(session, EnableReviewGoal, EnableReviewGoal.review_id.in_(ids)):
            lines[line.review_id].append(line)
        scores: dict = defaultdict(list)
        for row in _rows(
            session, EnableReviewCompetency, EnableReviewCompetency.review_id.in_(ids)
        ):
            scores[row.review_id].append(row)
        for review in sorted(found_reviews, key=lambda r: (r.plan_year, r.half)):
            entry = year(review.plan_year)
            entry.reviews = (entry.reviews or []) + [
                Review(
                    review,
                    sorted(lines[review.id], key=lambda g: g.position),
                    sorted(scores[review.id], key=lambda c: (c.competency_set, c.competency)),
                )
            ]
        for rating in _rows(session, EnableRating, EnableRating.person_ref == person_ref):
            year(rating.plan_year).rating = rating
    for entry in years.values():
        entry.context = contexts.get(entry.plan_year)
        # A section the reader may see but that is empty for the year is an empty list.
        if goals:
            entry.goals = entry.goals or []
            entry.links_received = entry.links_received or []
            entry.links_given = entry.links_given or []
        if reviews:
            entry.reviews = entry.reviews or []
    return sorted(years.values(), key=lambda y: y.plan_year, reverse=True)


def view(policy: AccessMapPolicy, actor: Actor, person_ref: str, page: str) -> History:
    """One person's ENABLE history as the actor may see it; 404 if none of
    it. The look is logged."""
    seen = access(policy, actor, person_ref)
    if not seen.goals.allowed and not seen.reviews.allowed:
        raise ProblemError(404, "not_found")
    _log(policy, actor, person_ref, seen, page)
    years = history_of(
        policy.session, person_ref, goals=seen.goals.allowed, reviews=seen.reviews.allowed
    )
    return History(person_ref, seen.goals.allowed, seen.reviews.allowed, years)


def own_goals(session: Session, person_ref: str, plan_year: int) -> list[EnableGoal]:
    """The person's own goals of a year that their manager approved in
    ENABLE, in ENABLE's order (the Goal Agent's last year, A-220)."""
    return sorted(
        _rows(
            session,
            EnableGoal,
            EnableGoal.person_ref == person_ref,
            EnableGoal.plan_year == plan_year,
            EnableGoal.status == "approved",
        ),
        key=lambda g: g.position,
    )
