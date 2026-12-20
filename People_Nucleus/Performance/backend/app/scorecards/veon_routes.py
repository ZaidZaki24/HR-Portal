"""The VEON Group scorecard's file (docs/api_contract.md, "VEON Group
scorecard", plan R3-1C; A-168, A-169). Finance loads it; once loaded it is
read, checked, locked and restated through the scorecard and results routes
like any other scorecard."""

import uuid
from typing import Annotated
from urllib.parse import quote, unquote

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.platform import xlsx
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import ProblemError
from app.platform.units import default_plan_year
from app.scorecards import service, veon

router = APIRouter(prefix="/scorecards/veon", tags=["scorecards"])

PlanYear = Annotated[int, Field(ge=2020, le=2100)]


class VeonState(BaseModel):
    plan_year: int
    scorecard_id: uuid.UUID | None  # None until a file is loaded, or if the caller may not see it
    loads_it: bool  # the caller is Finance, who loads it (A-169)
    can_load: bool  # Finance, while it has no results and is not locked
    has_results: bool | None


class VeonLoaded(BaseModel):
    scorecard_id: uuid.UUID
    name: str
    line_count: int
    results_waiting: int  # year results from the file, waiting for a second Finance person
    replaced: bool  # an earlier file's lines were replaced


def _refuse_non_finance(policy: AccessMapPolicy, actor: Actor) -> None:
    if not veon.may_load(policy, actor):
        raise ProblemError(403, "forbidden", "Only Finance loads the VEON Group scorecard.")


@router.get("", operation_id="getVeonScorecardState")
def get_state(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> VeonState:
    """Whether the year's VEON Group scorecard is loaded, and whether the
    caller may load (or reload) it."""
    year = plan_year or default_plan_year(policy.session)
    card = veon.find(policy, year)
    visible = card is not None and service.may_read(policy, actor, card)
    has_results = veon.has_results(policy, card) if card is not None else False
    loads_it = veon.may_load(policy, actor)
    may = loads_it and not (card is not None and (service.is_locked(card) or has_results))
    return VeonState(
        plan_year=year,
        loads_it=loads_it,
        scorecard_id=card.id if visible else None,  # type: ignore[union-attr]
        can_load=may,
        has_results=has_results if visible else None,
    )


@router.get(
    "/template",
    operation_id="getVeonTemplate",
    response_class=Response,
    responses={200: {"content": {xlsx.MEDIA_TYPE: {}}, "description": "The template"}},
)
def get_template(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear, Query()],
) -> Response:
    """The blank VEON Group scorecard file for a plan year (A-169)."""
    _refuse_non_finance(policy, actor)
    name = f"VEON Group scorecard {plan_year}.xlsx"
    return Response(
        content=veon.template(plan_year),
        media_type=xlsx.MEDIA_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )


@router.post(
    "/upload",
    operation_id="uploadVeonScorecard",
    status_code=201,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {xlsx.MEDIA_TYPE: {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
def upload(
    data: Annotated[bytes, Depends(xlsx.body)],
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    plan_year: Annotated[PlanYear, Query()],
    x_file_name: Annotated[str | None, Header()] = None,
) -> VeonLoaded:
    """Make, or remake while it has no results, the year's VEON Group
    scorecard from VEON's file. Year results in the file wait for a second
    Finance person; one wrong row refuses the file."""
    file_name = unquote(x_file_name or "").strip()
    request = {"file_name": file_name, "sha256": xlsx.sha256(data), "plan_year": plan_year}
    if (replay := idem.begin(request)) is not None:
        return replay  # type: ignore[return-value]
    _refuse_non_finance(policy, actor)
    if (error := xlsx.invalid_file_name(file_name, ".xlsx file")) is not None:
        raise service.invalid([error])
    checked = veon.read(data)
    loaded = veon.load(policy, actor, plan_year=plan_year, file_name=file_name, checked=checked)
    answer = VeonLoaded(
        scorecard_id=loaded.card.id,
        name=loaded.card.name,
        line_count=len(loaded.card.lines),
        results_waiting=len(loaded.results),
        replaced=loaded.replaced,
    )
    return idem.done(201, answer)  # type: ignore[return-value]
