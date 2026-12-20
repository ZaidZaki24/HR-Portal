"""The calibration room through the API (docs/api_contract.md, "Ratings: the
calibration room"; plan R3-2B).

The room is for whoever calibrates (plan R3-2D, A-313): an HOD their
department, the unit CXO and the HRBP their unit, the Group CEO and the CPO
everyone. The CPO's changes at the leadership table are proposals the unit
CXO agrees or the Group CEO rules on (A-314). Percentages are the backend's,
to one decimal for showing. A preview is a read with a body, so it takes no Idempotency-Key:
it keeps nothing. Saving changes needs one (T-14).
"""

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field, StringConstraints

from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name, unit_name
from app.ratings import calibration, cycle
from app.ratings.models import RatingAdjustment
from app.ratings.routes import (
    Code,
    Reason,
    ReasonCode,
    Stage,
    Step,
    Year,
    _name_or_none,
    _pct,
    _score_of,
)

router = APIRouter(prefix="/ratings", tags=["ratings"])

ALL = "all"
ALL_NAME = "All of JazzWorld"
# A rating, "none" for those still waiting for one, or "all".
Segment = Literal["EE", "ME", "NI", "U", "none", "all"]
Flag = Literal["on", "above", "below"]
FLAG_WORDS = {"on": "On the curve", "above": "Above the curve", "below": "Below the curve"}
GroupKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class CalibrationDepartment(BaseModel):
    hod_ref: str
    head: PersonName  # people in a department share this HOD (A-315)
    people: int


class CalibrationGroupOut(BaseModel):
    key: str  # "all" or the unit's ref
    name: str
    people: int  # rated in the group, with a rating or not
    departments: list[CalibrationDepartment]


class CalibrationShare(BaseModel):
    code: Code
    count: int
    percent: Decimal | None  # of the people with a rating, one decimal
    target: Decimal | None  # the curve's share, as the rule holds it
    difference: Decimal | None  # percent less target, in points, one decimal
    flag: Flag | None  # None: no curve, or too few people to measure
    flag_words: str | None


class CalibrationDistribution(BaseModel):
    rated: int
    with_rating: int
    not_proposed: int
    shares: list[CalibrationShare]  # highest rating first
    curve_set: bool
    applies: bool  # at least `min_people` with a rating
    within: bool
    tolerance_points: Decimal
    min_people: int


class CalibrationCurve(BaseModel):
    rating_scale_version: int
    set: bool
    tolerance_points: Decimal
    min_people: int


class CalibrationRow(BaseModel):
    person: PersonName
    grade: str | None
    manager: PersonName | None
    department_head: PersonName | None
    requested: Code | None  # the manager's or the skip-level's newest
    code: Code | None
    stage: Stage
    stage_words: str
    what_score: Decimal | None
    change_step: Step | None  # None: not the caller's to change now
    last_reason: str | None
    last_by: PersonName | None
    last_at: datetime | None


class CalibrationRoom(BaseModel):
    plan_year: int
    groups: list[CalibrationGroupOut]
    group: str
    department: str | None
    rating: Segment | None
    curve: CalibrationCurve | None  # None: the year has no rating scale yet
    distribution: CalibrationDistribution | None
    people: list[CalibrationRow]
    can_change: bool  # some rating in the group is the caller's to change now
    pool_unit_ref: str | None  # what the live pool cost is asked for (None: everyone)
    pool_department: str | None  # an HOD's department: the cost of it alone (A-315)


class CalibrationPreviewIn(BaseModel):
    group: GroupKey
    department: GroupKey | None = None
    changes: dict[str, Code] = Field(default_factory=dict, max_length=calibration.MOST_CHANGES)


class CalibrationChangeIn(BaseModel):
    person_ref: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    code: Code
    reason_code: ReasonCode
    reason: Reason


class CalibrationChangesIn(BaseModel):
    group: GroupKey
    department: GroupKey | None = None
    changes: list[CalibrationChangeIn] = Field(min_length=1, max_length=calibration.MOST_CHANGES)


class CalibrationSaved(BaseModel):
    plan_year: int
    saved: int
    proposed: int  # of them, the CPO's proposals at the leadership table (A-314)
    distribution: CalibrationDistribution | None


# ---- shapes -----------------------------------------------------------------------------


def _key(group: calibration.Group) -> str:
    return ALL if group.unit_ref is None else group.unit_ref


def group_out(group: calibration.Group) -> CalibrationGroupOut:
    return CalibrationGroupOut(
        key=_key(group),
        name=ALL_NAME if group.unit_ref is None else (unit_name(group.unit_ref) or group.unit_ref),
        people=group.people,
        departments=[
            CalibrationDepartment(hod_ref=d.hod_ref, head=person_name(d.hod_ref), people=d.people)
            for d in group.departments
        ],
    )


def _one(value: Decimal | None) -> Decimal | None:
    return None if value is None else calibration.shown(value)


def distribution_out(shape: calibration.Distribution) -> CalibrationDistribution:
    return CalibrationDistribution(
        rated=shape.rated,
        with_rating=shape.with_rating,
        not_proposed=shape.not_proposed,
        shares=[
            CalibrationShare(
                code=s.code,  # type: ignore[arg-type]
                count=s.count,
                percent=_one(s.percent),
                target=s.target,
                difference=_one(s.difference),
                flag=s.flag,  # type: ignore[arg-type]
                flag_words=FLAG_WORDS.get(s.flag) if s.flag else None,
            )
            for s in shape.shares
        ],
        curve_set=shape.targets_set,
        applies=shape.applies,
        within=shape.within,
        tolerance_points=shape.tolerance,
        min_people=shape.min_people,
    )


def curve_out(policy: AccessMapPolicy, found: calibration.Curve) -> CalibrationCurve:
    return CalibrationCurve(
        rating_scale_version=found.version,
        set=found.targets is not None,
        tolerance_points=found.tolerance,
        min_people=found.min_people,
    )


def row_out(policy: AccessMapPolicy, row: calibration.Row, year_released: bool) -> CalibrationRow:
    state = row.state
    entry = state.entry
    current = state.current
    stage = state.stage(year_released)
    return CalibrationRow(
        person=person_name(state.person_ref),
        grade=entry.grade if entry else None,
        manager=_name_or_none(entry.manager_ref) if entry else None,
        department_head=_name_or_none(policy.hod_of(state.person_ref)) if entry else None,
        requested=row.requested,  # type: ignore[arg-type]
        code=current.code if current else None,  # type: ignore[arg-type]
        stage=stage,  # type: ignore[arg-type]
        stage_words=cycle.STAGE_WORDS[stage],
        what_score=_pct(_score_of(policy, current.what_calculation_id)) if current else None,
        change_step=row.step,  # type: ignore[arg-type]
        last_reason=current.reason if current else None,
        last_by=person_name(current.changed_by) if current else None,
        last_at=current.changed_at if current else None,
    )


def _chosen(
    policy: AccessMapPolicy, actor: Actor, year: int, group: str | None, department: str | None
) -> tuple[calibration.Group, str | None, list[calibration.Group]]:
    found = calibration.groups(policy, actor, year)
    chosen, department = calibration.chosen_group(found, group, department)
    return chosen, department, found


# ---- routes -----------------------------------------------------------------------------


@router.get("/{plan_year}/calibration", operation_id="getCalibrationRoom")
def get_room(
    plan_year: Year,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    group: Annotated[GroupKey | None, Query()] = None,
    department: Annotated[GroupKey | None, Query()] = None,
    rating: Annotated[Segment | None, Query()] = None,
) -> CalibrationRoom:
    """The calibration room for one group (a unit, one department of it, or
    everyone): the distribution against the agreed curve, and the people of
    one rating (or "all") when asked for, each look logged. 404 for a group
    the caller does not calibrate."""
    session = policy.session
    cycle.plan_year_row(session, plan_year)
    chosen, department, found = _chosen(policy, actor, plan_year, group, department)
    states = calibration.group_states(policy, plan_year, chosen.unit_ref, department)
    rows = (
        []
        if rating is None
        else calibration.people(
            policy, actor, plan_year, states, None if rating == ALL else rating, request.url.path
        )
    )
    found_curve = calibration.curve(session, plan_year)
    year_released = cycle.released(session, plan_year)
    may = calibration.changeable(policy, actor, plan_year, states)
    return CalibrationRoom(
        plan_year=plan_year,
        groups=[group_out(g) for g in found],
        group=_key(chosen),
        department=department,
        rating=rating,
        curve=curve_out(policy, found_curve) if found_curve else None,
        distribution=distribution_out(
            calibration.distribution(calibration.counts_of(states), found_curve)
        )
        if found_curve
        else None,
        people=sorted(
            (row_out(policy, r, year_released) for r in rows),
            key=lambda r: r.person.display_name.casefold(),
        ),
        can_change=bool(may),
        pool_unit_ref=chosen.unit_ref,
        pool_department=chosen.only_department,
    )


@router.post("/{plan_year}/calibration/preview", operation_id="previewCalibration")
def preview(
    plan_year: Year,
    body: CalibrationPreviewIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> CalibrationDistribution:
    """The group's distribution with changes not yet made. Nothing is kept."""
    session = policy.session
    cycle.plan_year_row(session, plan_year)
    chosen, department, _ = _chosen(policy, actor, plan_year, body.group, body.department)
    found_curve = calibration.curve(session, plan_year)
    if found_curve is None:
        raise ProblemError(409, "no_rating_scale", f"Plan year {plan_year} has no rating scale.")
    states = calibration.group_states(policy, plan_year, chosen.unit_ref, department)
    shape = calibration.preview(policy, actor, plan_year, states, dict(body.changes), found_curve)
    return distribution_out(shape)


@router.post(
    "/{plan_year}/calibration/changes", operation_id="saveCalibrationChanges", status_code=201
)
def save_changes(
    plan_year: Year,
    body: CalibrationChangesIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> CalibrationSaved:
    """Every change at once, each with its reason code and comment, in the
    step the caller acts in; or none of them (A-313, A-316). The CPO's changes
    at the leadership table are saved as proposals (A-314)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    session = policy.session
    cycle.plan_year_row(session, plan_year)
    chosen, department, _ = _chosen(policy, actor, plan_year, body.group, body.department)
    saved = calibration.save(
        policy,
        actor,
        plan_year,
        [calibration.Change(c.person_ref, c.code, c.reason, c.reason_code) for c in body.changes],
    )
    found_curve = calibration.curve(session, plan_year)
    states = calibration.group_states(policy, plan_year, chosen.unit_ref, department)
    out = CalibrationSaved(
        plan_year=plan_year,
        saved=len(saved),
        proposed=sum(isinstance(item, RatingAdjustment) for item in saved),
        distribution=distribution_out(
            calibration.distribution(calibration.counts_of(states), found_curve)
        )
        if found_curve
        else None,
    )
    return idem.done(201, out)  # type: ignore[return-value]
