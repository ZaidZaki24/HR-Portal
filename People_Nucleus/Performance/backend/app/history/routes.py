"""ENABLE history (docs/api_contract.md, "ENABLE history"; I-12; owner's
answers A-218 to A-221 of 2 Nov 2026).

Read only: the history is loaded by `load-enable-history` and never changed
here. A section the caller may not see is null (goals P1; reviews and final
ratings P3); every look at someone else's is logged by `reading.py`. Words
are ENABLE's, as written; weights are ENABLE's percentages, never checked.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.history import reading
from app.history.models import EnableGoal, EnableGoalLink
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.units import PersonName, person_name

router = APIRouter(prefix="/history", tags=["history"])

GoalStatus = Literal["approved", "submitted", "saved", "rejected"]
Half = Literal["H1", "H2"]
ReviewStatus = Literal["closed", "submitted_by_employee", "saved_by_employee"]
ValuesLevel = Literal["embodies", "demonstrates", "compromises"]
GoalLevel = Literal["over", "performing", "somewhat", "under", "not_initiated"]
CompetencySet = Literal["individual", "people_manager", "flt"]
Code = Literal["EE", "ME", "NI", "U"]


class HistoryGoalOut(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None
    excellence: str | None
    weight: Decimal | None  # percent, as ENABLE had it
    status: GoalStatus | None
    created_on: datetime | None
    submitted_on: datetime | None
    manager_action_on: datetime | None
    manager_comment: str | None
    due_date: date | None
    milestones: str | None
    cascade: bool | None


class HistoryLinkOut(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None
    leader: PersonName
    member: PersonName
    member_weight: Decimal | None
    member_kpi: str | None
    target_date: date | None
    added_on: datetime | None
    status: GoalStatus | None


class HistoryReviewGoalOut(BaseModel):
    title: str
    description: str | None
    employee_feedback: str | None
    manager_feedback: str | None
    manager_level: GoalLevel | None
    manager_level_label: str | None  # ENABLE's words
    goal_id: uuid.UUID | None


class HistoryCompetencyOut(BaseModel):
    competency_set: CompetencySet
    competency: str
    employee_score: int | None  # 0 to 8
    manager_score: int | None


class HistoryReviewOut(BaseModel):
    id: uuid.UUID
    half: Half
    status: ReviewStatus | None
    manager: PersonName | None  # at the time
    submitted_on: datetime | None
    manager_action_on: datetime | None
    employee_values_feedback: str | None
    manager_values_level: ValuesLevel | None
    manager_values_label: str | None  # ENABLE's words
    manager_values_feedback: str | None
    goals: list[HistoryReviewGoalOut]
    competencies: list[HistoryCompetencyOut]


class HistoryRatingOut(BaseModel):
    code: Code
    label: str  # ENABLE's words


class HistoryYearOut(BaseModel):
    plan_year: int
    loaded_at: datetime
    grade: str | None
    division: str | None
    department: str | None
    designation: str | None
    manager: PersonName | None  # at the time
    # null: not the caller's to see (goals P1; reviews and the rating P3).
    goals: list[HistoryGoalOut] | None
    links_received: list[HistoryLinkOut] | None
    links_given: list[HistoryLinkOut] | None
    reviews: list[HistoryReviewOut] | None
    rating: HistoryRatingOut | None


class HistoryPersonOut(BaseModel):
    person: PersonName
    sees_goals: bool
    sees_reviews: bool
    years: list[HistoryYearOut]  # newest first


def _name(person_ref: str | None) -> PersonName | None:
    return person_name(person_ref) if person_ref else None


def _goal(g: EnableGoal) -> HistoryGoalOut:
    return HistoryGoalOut(
        id=g.id,
        title=g.title,
        description=g.description,
        excellence=g.excellence,
        weight=g.weight,
        status=g.status,  # type: ignore[arg-type]
        created_on=g.created_on,
        submitted_on=g.submitted_on,
        manager_action_on=g.manager_action_on,
        manager_comment=g.manager_comment,
        due_date=g.due_date,
        milestones=g.milestones,
        cascade=g.cascade,
    )


def _link(link: EnableGoalLink) -> HistoryLinkOut:
    return HistoryLinkOut(
        id=link.id,
        title=link.title,
        description=link.description,
        leader=person_name(link.leader_person_ref),
        member=person_name(link.member_person_ref),
        member_weight=link.member_weight,
        member_kpi=link.member_kpi,
        target_date=link.target_date,
        added_on=link.added_on,
        status=link.status,  # type: ignore[arg-type]
    )


def _review(review: reading.Review) -> HistoryReviewOut:
    r = review.row
    return HistoryReviewOut(
        id=r.id,
        half=r.half,  # type: ignore[arg-type]
        status=r.status,  # type: ignore[arg-type]
        manager=_name(r.manager_ref),
        submitted_on=r.submitted_on,
        manager_action_on=r.manager_action_on,
        employee_values_feedback=r.employee_values_feedback,
        manager_values_level=r.manager_values_level,  # type: ignore[arg-type]
        manager_values_label=r.manager_values_label,
        manager_values_feedback=r.manager_values_feedback,
        goals=[
            HistoryReviewGoalOut(
                title=g.title,
                description=g.description,
                employee_feedback=g.employee_feedback,
                manager_feedback=g.manager_feedback,
                manager_level=g.manager_level,  # type: ignore[arg-type]
                manager_level_label=g.manager_level_label,
                goal_id=g.goal_id,
            )
            for g in review.goals
        ],
        competencies=[
            HistoryCompetencyOut(
                competency_set=c.competency_set,  # type: ignore[arg-type]
                competency=c.competency,
                employee_score=c.employee_score,
                manager_score=c.manager_score,
            )
            for c in review.competencies
        ],
    )


def _year(y: reading.Year) -> HistoryYearOut:
    c = y.context
    return HistoryYearOut(
        plan_year=y.plan_year,
        loaded_at=y.loaded.loaded_at,
        grade=c.grade if c else None,
        division=c.division if c else None,
        department=c.department if c else None,
        designation=c.designation if c else None,
        manager=_name(c.manager_ref) if c else None,
        goals=None if y.goals is None else [_goal(g) for g in y.goals],
        links_received=None
        if y.links_received is None
        else [_link(link) for link in y.links_received],
        links_given=None if y.links_given is None else [_link(link) for link in y.links_given],
        reviews=None if y.reviews is None else [_review(r) for r in y.reviews],
        rating=HistoryRatingOut(code=y.rating.code, label=y.rating.label)  # type: ignore[arg-type]
        if y.rating
        else None,
    )


def person_out(found: reading.History) -> HistoryPersonOut:
    return HistoryPersonOut(
        person=person_name(found.person_ref),
        sees_goals=found.sees_goals,
        sees_reviews=found.sees_reviews,
        years=[_year(y) for y in found.years],
    )


@router.get("/me", operation_id="getMyHistory")
def get_my_history(
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> HistoryPersonOut:
    """The caller's own ENABLE history: goals, reviews and final ratings."""
    return person_out(reading.view(policy, actor, actor.person_ref, request.url.path))


@router.get("/people/{person_ref}", operation_id="getPersonHistory")
def get_person_history(
    person_ref: str,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> HistoryPersonOut:
    """One person's ENABLE history, the sections the caller may see; 404 if
    none. The look is logged."""
    return person_out(reading.view(policy, actor, person_ref, request.url.path))
