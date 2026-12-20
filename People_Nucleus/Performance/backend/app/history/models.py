"""ENABLE history: goals, reviews and final ratings from before this system
(plain BRD section 8, "Migration": "Three years of ratings and goals come
across from ENABLE before the first cycle"; Developer BRD INT-09, RAT-11 *;
I-12; owner's answers A-218 to A-221 of 2 Nov 2026).

- enable_import: one load of one plan year, with its files' names, SHA-256
  and counts. A reload of the year deletes the one before; its rows go with it.
- enable_person_year: grade, division, department, job title and manager in
  that year, as ENABLE recorded them.
- enable_goal: a goal as set in ENABLE, weight and status as they were (never
  checked against today's rules). enable_goal_link: a leader's goal given to
  one team member, with the member's weight.
- enable_review: an H1 or H2 self-evaluation; enable_review_goal: each goal in
  it, with both people's words and the manager's level;
  enable_review_competency: the 2025 competencies, scored 0 to 8.
- enable_rating: the final rating of the year, with ENABLE's own words.

Kept apart from `kpi` and `rating` on purpose, and never read by the reward
engine, the pay gate or the bonus. Written only by `importer.py`; every table
refuses UPDATE and TRUNCATE (migration 0026).
"""

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Index,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, in_list, uuid_pk

GOAL_STATUSES = ("approved", "submitted", "saved", "rejected")
HALVES = ("H1", "H2")  # mid-year and year-end
REVIEW_STATUSES = ("closed", "submitted_by_employee", "saved_by_employee")
VALUES_LEVELS = ("embodies", "demonstrates", "compromises")  # 2024's values
GOAL_LEVELS = ("over", "performing", "somewhat", "under", "not_initiated")
COMPETENCY_SETS = ("individual", "people_manager", "flt")
RATING_CODES = ("EE", "ME", "NI", "U")


def _maybe(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IS NULL OR " + in_list(column, values)


def _import() -> Mapped[uuid.UUID]:
    return mapped_column(ForeignKey("enable_import.id", ondelete="CASCADE"))


def _goal() -> Mapped[uuid.UUID | None]:
    return mapped_column(ForeignKey("enable_goal.id", ondelete="CASCADE"))


class EnableImport(Base):
    __tablename__ = "enable_import"
    __table_args__ = (UniqueConstraint("plan_year"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int]
    # Each file read: name, sha256, rows read and kept for this year.
    files: Mapped[list] = mapped_column(JSONB)
    counts: Mapped[dict] = mapped_column(JSONB)
    loaded_by: Mapped[str] = mapped_column(PersonRef)
    loaded_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class EnablePersonYear(Base):
    __tablename__ = "enable_person_year"
    __table_args__ = (Index("ix_enable_person_year_person", "person_ref", "plan_year"),)

    import_id: Mapped[uuid.UUID] = _import()
    plan_year: Mapped[int] = mapped_column(primary_key=True)
    person_ref: Mapped[str] = mapped_column(PersonRef, primary_key=True)
    grade: Mapped[str | None] = mapped_column(Text)
    division: Mapped[str | None] = mapped_column(Text)
    department: Mapped[str | None] = mapped_column(Text)
    designation: Mapped[str | None] = mapped_column(Text)
    manager_ref: Mapped[str | None] = mapped_column(PersonRef)  # the H2 review's, else H1's


class EnableGoal(Base):
    __tablename__ = "enable_goal"
    __table_args__ = (
        CheckConstraint("btrim(title) <> ''", name="title"),
        CheckConstraint(_maybe("status", GOAL_STATUSES), name="status"),
        Index("ix_enable_goal_person", "person_ref", "plan_year"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    import_id: Mapped[uuid.UUID] = _import()
    plan_year: Mapped[int]
    person_ref: Mapped[str] = mapped_column(PersonRef)
    position: Mapped[int]  # the order ENABLE listed them in
    title: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    excellence: Mapped[str | None] = mapped_column(Text)
    weight: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))  # percent, as ENABLE had it
    status: Mapped[str | None] = mapped_column(String(16))
    created_on: Mapped[datetime | None]
    submitted_on: Mapped[datetime | None]
    manager_action_on: Mapped[datetime | None]
    manager_comment: Mapped[str | None] = mapped_column(Text)
    due_date: Mapped[date | None]
    milestones: Mapped[str | None] = mapped_column(Text)
    cascade: Mapped[bool | None]  # "Do you want to cascade / assign this goal?"
    # Which reports held it: "goals" (EmployeeGoals), "submit" (GoalSubmitToManager).
    sources: Mapped[list] = mapped_column(JSONB)


class EnableGoalLink(Base):
    __tablename__ = "enable_goal_link"
    __table_args__ = (
        CheckConstraint(_maybe("status", GOAL_STATUSES), name="status"),
        Index("ix_enable_goal_link_member", "member_person_ref", "plan_year"),
        Index("ix_enable_goal_link_leader", "leader_person_ref", "plan_year"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    import_id: Mapped[uuid.UUID] = _import()
    plan_year: Mapped[int]
    goal_id: Mapped[uuid.UUID | None] = _goal()  # the leader's goal, when the title matches one
    leader_person_ref: Mapped[str] = mapped_column(PersonRef)
    title: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    member_person_ref: Mapped[str] = mapped_column(PersonRef)
    member_weight: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    member_kpi: Mapped[str | None] = mapped_column(Text)
    target_date: Mapped[date | None]
    added_on: Mapped[datetime | None]
    member_action_on: Mapped[datetime | None]
    status: Mapped[str | None] = mapped_column(String(16))


class EnableReview(Base):
    __tablename__ = "enable_review"
    __table_args__ = (
        UniqueConstraint("plan_year", "half", "person_ref"),
        CheckConstraint(in_list("half", HALVES), name="half"),
        CheckConstraint(_maybe("status", REVIEW_STATUSES), name="status"),
        CheckConstraint(_maybe("manager_values_level", VALUES_LEVELS), name="manager_values_level"),
        Index("ix_enable_review_person", "person_ref", "plan_year"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    import_id: Mapped[uuid.UUID] = _import()
    plan_year: Mapped[int]
    half: Mapped[str] = mapped_column(String(2))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    manager_ref: Mapped[str | None] = mapped_column(PersonRef)  # the manager at the time
    status: Mapped[str | None] = mapped_column(String(24))
    submitted_on: Mapped[datetime | None]
    manager_action_on: Mapped[datetime | None]
    employee_values_feedback: Mapped[str | None] = mapped_column(Text)
    manager_values_level: Mapped[str | None] = mapped_column(String(16))
    manager_values_label: Mapped[str | None] = mapped_column(Text)  # ENABLE's words
    manager_values_feedback: Mapped[str | None] = mapped_column(Text)


class EnableReviewGoal(Base):
    __tablename__ = "enable_review_goal"
    __table_args__ = (
        CheckConstraint(_maybe("manager_level", GOAL_LEVELS), name="manager_level"),
        Index("ix_enable_review_goal_review", "review_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    review_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("enable_review.id", ondelete="CASCADE"))
    goal_id: Mapped[uuid.UUID | None] = _goal()  # one goal of the year with this title
    position: Mapped[int]
    title: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    employee_feedback: Mapped[str | None] = mapped_column(Text)
    manager_feedback: Mapped[str | None] = mapped_column(Text)
    manager_level: Mapped[str | None] = mapped_column(String(16))
    manager_level_label: Mapped[str | None] = mapped_column(Text)  # ENABLE's words


class EnableReviewCompetency(Base):
    __tablename__ = "enable_review_competency"
    __table_args__ = (
        UniqueConstraint("review_id", "competency"),
        CheckConstraint(in_list("competency_set", COMPETENCY_SETS), name="competency_set"),
        CheckConstraint(
            "employee_score IS NULL OR employee_score BETWEEN 0 AND 8", name="employee_score"
        ),
        CheckConstraint(
            "manager_score IS NULL OR manager_score BETWEEN 0 AND 8", name="manager_score"
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    review_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("enable_review.id", ondelete="CASCADE"))
    competency_set: Mapped[str] = mapped_column(String(16))
    competency: Mapped[str] = mapped_column(Text)
    employee_score: Mapped[int | None] = mapped_column(SmallInteger)
    manager_score: Mapped[int | None] = mapped_column(SmallInteger)


class EnableRating(Base):
    __tablename__ = "enable_rating"
    __table_args__ = (
        CheckConstraint(in_list("code", RATING_CODES), name="code"),
        Index("ix_enable_rating_person", "person_ref", "plan_year"),
    )

    import_id: Mapped[uuid.UUID] = _import()
    plan_year: Mapped[int] = mapped_column(primary_key=True)
    person_ref: Mapped[str] = mapped_column(PersonRef, primary_key=True)
    code: Mapped[str] = mapped_column(String(2))
    label: Mapped[str] = mapped_column(Text)  # ENABLE's words, never expanded here
