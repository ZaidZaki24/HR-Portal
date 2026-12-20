"""Scorecard resources (docs/api_contract.md, "Scorecards", plan 2A).

Weights and the threshold / target / stretch levels are percentages here
("25" is 25%); they are stored as fractions. Every write needs an
Idempotency-Key (T-14). `allowed_actions` says what the caller may do next,
so the browser never decides access.
"""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy.orm import Session

from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.units import (
    PersonName,
    default_plan_year,
    person_name,
    plain,
    to_percent,
    unit_name,
)
from app.scorecards import results, results_routes, service
from app.scorecards.models import Scorecard, ScorecardLine

router = APIRouter(prefix="/scorecards", tags=["scorecards"])

ScorecardType = Literal["JW", "SBU", "FUNCTION", "VEON_HQ"]
Better = Literal["higher", "lower"]  # A-69
# How the line's year is counted from its months, for the forecast (A-139).
YearCounted = Literal["sum", "average"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
Weight = Annotated[Decimal, Field(gt=0, le=100, max_digits=7, decimal_places=4)]
Level = Annotated[Decimal, Field(ge=0, le=1000, max_digits=8, decimal_places=4)]
Value = Annotated[Decimal, Field(max_digits=20, decimal_places=6)]
PlanYear = Annotated[int, Field(ge=2020, le=2100)]


# ---- shapes ---------------------------------------------------------------------------


class LineOut(BaseModel):
    id: uuid.UUID
    position: int
    category: str | None
    category_weight_percent: Decimal | None
    kpi_name: str
    unit: str | None
    weight_percent: Decimal
    target_value: Decimal | None
    threshold_percent: Decimal | None
    target_percent: Decimal | None
    stretch_percent: Decimal | None
    source_system: str | None
    # The JazzWorld line this unit or function line supports (A-105).
    supports_line_id: uuid.UUID | None
    supports: str | None  # that line's name
    better: Better  # whether the measure is better higher or lower (A-69)
    year_counted: YearCounted  # the sum or the average of its months (A-139)
    in_use: bool  # KPIs, team KPIs or unit lines link to it, so it can't be removed (DM-03)
    allowed_actions: list[str]


class ScorecardOut(BaseModel):
    id: uuid.UUID
    plan_year: int
    type: ScorecardType
    owner_unit_ref: str | None
    unit_name: str | None
    name: str
    status: Literal["draft", "published"]
    line_count: int
    weight_total_percent: Decimal
    created_by: PersonName
    published_by: PersonName | None
    published_at: datetime | None
    # Results (plan R2-3A): the score once every line is scored (A-121).
    score_percent: Decimal | None
    scored_lines: int
    waiting_count: int | None  # numbers waiting for a check; Finance only (A-119)
    # The Group CFO's year-end lock of its results (plan R2-3B, A-128).
    locked_at: datetime | None
    locked_by: PersonName | None
    allowed_actions: list[str]


class ScorecardDetail(ScorecardOut):
    lines: list[LineOut]


class CreateOption(BaseModel):
    type: ScorecardType
    owner_unit_ref: str | None
    unit_name: str | None


class ScorecardList(BaseModel):
    plan_year: int
    scorecards: list[ScorecardOut]
    can_create: list[CreateOption]  # scorecards this person may still start


class ScorecardCreate(BaseModel):
    plan_year: PlanYear
    type: ScorecardType
    owner_unit_ref: str | None = None
    name: Name


class ScorecardRename(BaseModel):
    name: Name


class LineIn(BaseModel):
    category: ShortText | None = None
    category_weight_percent: Weight | None = None
    kpi_name: Name
    unit: Annotated[str, StringConstraints(strip_whitespace=True, max_length=50)] | None = None
    weight_percent: Weight
    target_value: Value | None = None
    threshold_percent: Level | None = None
    target_percent: Level | None = None
    stretch_percent: Level | None = None
    source_system: ShortText | None = None
    supports_line_id: uuid.UUID | None = None  # A-105: unit and function lines only
    better: Better = "higher"  # A-69
    year_counted: YearCounted = "sum"  # A-139


class LinePatch(BaseModel):
    """Only the fields sent change; send null to clear an optional one."""

    category: ShortText | None = None
    category_weight_percent: Weight | None = None
    kpi_name: Name | None = None
    unit: Annotated[str, StringConstraints(strip_whitespace=True, max_length=50)] | None = None
    weight_percent: Weight | None = None
    target_value: Value | None = None
    threshold_percent: Level | None = None
    target_percent: Level | None = None
    stretch_percent: Level | None = None
    source_system: ShortText | None = None
    supports_line_id: uuid.UUID | None = None
    better: Better | None = None
    year_counted: YearCounted | None = None


def _blank_to_none(values: dict[str, object]) -> dict[str, object]:
    return {k: (None if v == "" else v) for k, v in values.items()}


def _summary(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> dict[str, object]:
    editable = service.may_edit_card(policy, actor, card)
    actions = []
    if editable:
        actions.append("rename")
        if not service.is_locked(card):  # A-130: lines are frozen by the lock
            actions.append("add_line")
        if card.status == "draft":
            actions.append("publish")
    found = results.card_results(policy, actor, card)
    return {
        "id": card.id,
        "plan_year": card.plan_year,
        "type": card.type,
        "owner_unit_ref": card.owner_unit_ref,
        "unit_name": unit_name(card.owner_unit_ref),
        "name": card.name,
        "status": card.status,
        "line_count": len(card.lines),
        "weight_total_percent": to_percent(service.weight_total(card)),
        "created_by": person_name(card.created_by),
        "published_by": person_name(card.published_by) if card.published_by else None,
        "published_at": card.published_at,
        "score_percent": results_routes.shown(found.score_percent),
        "scored_lines": found.scored_lines,
        "waiting_count": found.waiting if found.unchecked_shown else None,
        "locked_at": card.locked_at,
        "locked_by": person_name(card.locked_by) if card.locked_by else None,
        "allowed_actions": actions,
    }


def _line(line: ScorecardLine, editable: bool, in_use: bool, supports: str | None) -> LineOut:
    actions = []
    if editable:
        actions.append("edit")
        if not in_use:
            actions.append("delete")
    return LineOut(
        id=line.id,
        position=line.position,
        category=line.category,
        category_weight_percent=to_percent(line.category_weight),
        kpi_name=line.kpi_name,
        unit=line.unit,
        weight_percent=to_percent(line.weight),  # type: ignore[arg-type]
        target_value=plain(line.target_value),
        threshold_percent=to_percent(line.threshold_pct),
        target_percent=to_percent(line.target_pct),
        stretch_percent=to_percent(line.stretch_pct),
        source_system=line.source_system,
        supports_line_id=line.supports_line_id,
        supports=supports,
        better=line.better,  # type: ignore[arg-type]
        year_counted=line.year_counted,  # type: ignore[arg-type]
        in_use=in_use,
        allowed_actions=actions,
    )


def _detail(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> ScorecardDetail:
    # A-130: once the results are locked no line is edited or removed.
    editable = service.may_edit_card(policy, actor, card) and not service.is_locked(card)
    in_use = service.lines_in_use(policy.session, card)
    supported = {
        line.supports_line_id: policy.session.get(ScorecardLine, line.supports_line_id)
        for line in card.lines
        if line.supports_line_id is not None
    }
    return ScorecardDetail(
        **_summary(policy, actor, card),  # type: ignore[arg-type]
        lines=[
            _line(
                line,
                editable,
                line.id in in_use,
                supported[line.supports_line_id].kpi_name
                if line.supports_line_id in supported and supported[line.supports_line_id]
                else None,
            )
            for line in card.lines
        ],
    )


# ---- reading -----------------------------------------------------------------------


@router.get("", operation_id="listScorecards")
def list_scorecards(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
    type: Annotated[ScorecardType | None, Query()] = None,  # noqa: A002
) -> ScorecardList:
    """Scorecards the caller may see for a plan year (section 12, scorecards
    row); drafts only for those who enter them. Without plan_year: the year
    goal setting is for."""
    session: Session = policy.session
    year = plan_year or default_plan_year(session)
    cards = service.list_visible(policy, actor, year, type)
    return ScorecardList(
        plan_year=year,
        scorecards=[ScorecardOut(**_summary(policy, actor, c)) for c in cards],  # type: ignore[arg-type]
        can_create=[
            CreateOption(
                type=o.type, owner_unit_ref=o.owner_unit_ref, unit_name=unit_name(o.owner_unit_ref)
            )  # type: ignore[arg-type]
            for o in service.create_options(policy, actor, year)
        ],
    )


@router.get("/{scorecard_id}", operation_id="getScorecard")
def get_scorecard(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> ScorecardDetail:
    return _detail(policy, actor, service.get_visible(policy, actor, scorecard_id))


# ---- changing -----------------------------------------------------------------------


@router.post("", operation_id="createScorecard", status_code=201)
def create_scorecard(
    body: ScorecardCreate,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ScorecardDetail:
    """Start a scorecard as a draft: the Group CEO for JazzWorld, a unit CXO
    for their SBU or function (R-04, DM-02)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = service.create(
        policy,
        actor,
        plan_year=body.plan_year,
        type_=body.type,
        owner_unit_ref=body.owner_unit_ref or None,
        name=body.name,
    )
    return idem.done(201, _detail(policy, actor, card))  # type: ignore[return-value]


@router.patch("/{scorecard_id}", operation_id="renameScorecard")
def rename_scorecard(
    scorecard_id: uuid.UUID,
    body: ScorecardRename,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ScorecardDetail:
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_editable(policy, actor, scorecard_id)
    service.rename(policy, actor, card, body.name)
    return idem.done(200, _detail(policy, actor, card))  # type: ignore[return-value]


@router.post("/{scorecard_id}/lines", operation_id="addScorecardLine", status_code=201)
def add_line(
    scorecard_id: uuid.UUID,
    body: LineIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ScorecardDetail:
    """Add a line at the end. Allowed on a published scorecard too (DM-03)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_editable(policy, actor, scorecard_id)
    service.add_line(policy, actor, card, _blank_to_none(body.model_dump()))
    return idem.done(201, _detail(policy, actor, card))  # type: ignore[return-value]


@router.patch("/{scorecard_id}/lines/{line_id}", operation_id="editScorecardLine")
def edit_line(
    scorecard_id: uuid.UUID,
    line_id: uuid.UUID,
    body: LinePatch,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ScorecardDetail:
    if (replay := idem.begin(body.model_dump(mode="json", exclude_unset=True))) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_editable(policy, actor, scorecard_id)
    line = service.get_line(card, line_id)
    service.edit_line(
        policy, actor, card, line, _blank_to_none(body.model_dump(exclude_unset=True))
    )
    return idem.done(200, _detail(policy, actor, card))  # type: ignore[return-value]


@router.delete("/{scorecard_id}/lines/{line_id}", operation_id="deleteScorecardLine")
def delete_line(
    scorecard_id: uuid.UUID,
    line_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ScorecardDetail:
    """Remove a line; refused with 409 line_in_use while anything links to it (DM-03)."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_editable(policy, actor, scorecard_id)
    service.delete_line(policy, actor, card, service.get_line(card, line_id))
    return idem.done(200, _detail(policy, actor, card))  # type: ignore[return-value]


@router.post("/{scorecard_id}/publish", operation_id="publishScorecard")
def publish_scorecard(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ScorecardDetail:
    """Release a draft: its lines become KPI parents. Needs line weights
    totalling exactly 100% (422 weights_not_100) and at least one line."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_editable(policy, actor, scorecard_id)
    service.publish(policy, actor, card)
    return idem.done(200, _detail(policy, actor, card))  # type: ignore[return-value]
