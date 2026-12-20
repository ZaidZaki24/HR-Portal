"""The fairness test through the API (docs/api_contract.md, "Ratings: the
Calibration Agent and the fairness test"; plan R3-2C; A-252, A-253).

Read by the People Committee, the CPO, the Group CEO and Rewards: counts by
group, never a name. Run on demand by Rewards or the CPO (on the ratings as
they stand until the lock); the CPO's lock runs it too. From plan R3-4B the
increments too (A-259): at or above the median final increase, run at the
pay review's sign-off and on demand once the desk is open.

Plan R3-2D slice 3 (A-320): the ratings' reports also test NI + U, cut by
grade, length of service, division and manager too, and groups under
`fairness_min_group` show their size only; the test is shown live, never
kept, to the unit CXO (their division), the HRBP (their units), the CPO and
the Group CEO (everyone).
"""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from app.fairness import service
from app.fairness.models import FairnessReport
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name, unit_name
from app.ratings import cycle
from app.ratings.routes import Year
from app.salary_review import desk

router = APIRouter(prefix="/ratings", tags=["ratings"])

Dimension = Literal[
    "gender", "age_band", "entity", "location", "grade", "service", "division", "manager"
]
GroupStatus = Literal["pass", "fail", "too_few"]
STATUS_WORDS = {"pass": "Passes", "fail": "Below four-fifths", "too_few": "Too small to conclude"}
BOTTOM_WORDS = {
    "pass": "Passes",
    "fail": "Above 125% of the lowest",
    "too_few": "Too small to conclude",
}
BASIS_WORDS = {
    ("ratings", "locked"): "On the locked ratings",
    ("ratings", "as_it_stands"): "On the ratings as they stand: not final",
    ("increments", "signed_off"): "On the signed-off increases",
    ("increments", "as_it_stands"): "On the increases as they stand: not final",
}
Kind = Literal["ratings", "increments"]


class FairnessGroupOut(BaseModel):
    key: str
    label: str
    people: int
    # Rated EE; for increments, at or above the median increase. None for a
    # ratings group too small to conclude (A-320): its counts are not shown.
    top: int | None
    rate: Decimal | None  # percent of the group counted as top, one decimal
    ratio: Decimal | None  # percent of the highest group's rate, one decimal
    status: GroupStatus
    status_words: str
    # A-320, ratings from plan R3-2D slice 3: the NI + U rate against the lowest group's.
    bottom: int | None = None
    bottom_rate: Decimal | None = None
    bottom_ratio: Decimal | None = None  # None: too small, or the lowest group has none
    bottom_status: GroupStatus | None = None
    bottom_status_words: str | None = None


class FairnessDimensionOut(BaseModel):
    dimension: Dimension
    dimension_words: str
    not_recorded: int  # people the people data says nothing about, outside the test
    highest: str | None  # the key of the group with the highest rate
    failed: bool
    lowest_bottom: str | None = None  # the key of the group with the lowest NI + U rate
    bottom_failed: bool | None = None  # None: a report from before A-320, or increments
    groups: list[FairnessGroupOut]  # largest first


class FairnessReportOut(BaseModel):
    id: uuid.UUID
    plan_year: int
    kind: Kind
    basis: Literal["locked", "signed_off", "as_it_stands"]
    basis_words: str
    trigger: Literal["lock", "sign_off", "manual"]
    top_code: str | None  # ratings: EE
    median_percent: Decimal | None  # increments: the median final increase, one decimal
    min_group: int
    threshold_percent: Decimal
    bottom_limit_percent: Decimal | None  # 125 on ratings reports from A-320
    people: int
    failed: bool
    dimensions: list[FairnessDimensionOut]
    run_by: PersonName
    run_at: datetime


class FairnessScopeOut(BaseModel):
    unit_ref: str | None  # None: everyone
    unit_name: str


class FairnessLiveOut(BaseModel):
    """The test on the ratings as they stand, never kept (A-320): a warning
    at S3 and S4, a reason to look closer, never proof."""

    plan_year: int
    scope: FairnessScopeOut
    scopes: list[FairnessScopeOut]  # what the caller may see live
    people: int
    top_code: str  # the rating counted as top (EE)
    min_group: int
    threshold_percent: Decimal
    bottom_limit_percent: Decimal
    failed: bool
    dimensions: list[FairnessDimensionOut]


class FairnessOut(BaseModel):
    plan_year: int
    can_run: bool
    locked: bool
    pay_review_open: bool  # the increments can be tested (plan R3-4B)
    reports: list[FairnessReportOut]  # newest first, both kinds


def _decimal(value: str | None) -> Decimal | None:
    return None if value is None else Decimal(value)


def dimensions_out(results: list[dict]) -> list[FairnessDimensionOut]:
    return [
        FairnessDimensionOut(
            dimension=d["dimension"],
            dimension_words=service.DIMENSION_WORDS[d["dimension"]],
            not_recorded=d["not_recorded"],
            highest=d["highest"],
            failed=d["failed"],
            lowest_bottom=d.get("lowest_bottom"),
            bottom_failed=d.get("bottom_failed"),
            groups=[
                FairnessGroupOut(
                    key=g["key"],
                    label=g["label"],
                    people=g["people"],
                    top=g["top"],
                    rate=_decimal(g["rate"]),
                    ratio=_decimal(g["ratio"]),
                    status=g["status"],
                    status_words=STATUS_WORDS[g["status"]],
                    bottom=g.get("bottom"),
                    bottom_rate=_decimal(g.get("bottom_rate")),
                    bottom_ratio=_decimal(g.get("bottom_ratio")),
                    bottom_status=g.get("bottom_status"),
                    bottom_status_words=BOTTOM_WORDS.get(g.get("bottom_status") or ""),
                )
                for g in d["groups"]
            ],
        )
        for d in results
    ]


def report_out(row: FairnessReport) -> FairnessReportOut:
    tested_bottom = any("bottom_failed" in d for d in row.results)
    return FairnessReportOut(
        id=row.id,
        plan_year=row.plan_year,
        kind=row.kind,  # type: ignore[arg-type]
        basis=row.basis,  # type: ignore[arg-type]
        basis_words=BASIS_WORDS[(row.kind, row.basis)],
        trigger=row.trigger,  # type: ignore[arg-type]
        top_code=row.top_code,
        median_percent=None
        if row.median_percent is None
        else row.median_percent.quantize(Decimal("0.1")),
        min_group=row.min_group,
        threshold_percent=row.threshold_percent.quantize(Decimal("0.01")),
        bottom_limit_percent=service.BOTTOM_LIMIT.quantize(Decimal("0.01"))
        if tested_bottom
        else None,
        people=row.people,
        failed=row.failed,
        dimensions=dimensions_out(row.results),
        run_by=person_name(row.run_by),
        run_at=row.run_at,
    )


@router.get("/{plan_year}/fairness", operation_id="getFairnessReports")
def get_fairness(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> FairnessOut:
    """The year's four-fifths reports, newest first; 404 for anyone who does
    not read them."""
    if not service.may_read(policy, actor):
        raise ProblemError(404, "not_found")
    session = policy.session
    cycle.plan_year_row(session, plan_year)
    return FairnessOut(
        plan_year=plan_year,
        can_run=service.may_run(policy, actor),
        locked=cycle.is_locked(session, plan_year),
        pay_review_open=desk.newest(session, plan_year) is not None,
        reports=[report_out(r) for r in service.reports(session, plan_year)],
    )


@router.post("/{plan_year}/fairness", operation_id="runFairnessTest", status_code=201)
def run_fairness(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    kind: Annotated[Kind, Query()] = "ratings",
) -> FairnessReportOut:
    """Run the four-fifths test now, on the ratings (or, `kind=increments`,
    the pay review's increases) as they stand, or as final. Rewards or the CPO."""
    if (replay := idem.begin({"kind": kind})) is not None:
        return replay  # type: ignore[return-value]
    row = service.run(policy, actor, plan_year, kind)
    return idem.done(201, report_out(row))  # type: ignore[return-value]


def _scope_out(unit_ref: str | None) -> FairnessScopeOut:
    return FairnessScopeOut(
        unit_ref=unit_ref, unit_name=(unit_name(unit_ref) or unit_ref) if unit_ref else "Everyone"
    )


@router.get("/{plan_year}/fairness/live", operation_id="getFairnessLive")
def get_fairness_live(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    unit: Annotated[str | None, Query(max_length=64)] = None,
) -> FairnessLiveOut:
    """The four-fifths test on the ratings as they stand, never kept (A-320):
    everyone for the CPO and the Group CEO, a unit for its unit CXO and HRBP.
    Without `unit`, the first scope the caller may see; 404 when none."""
    scopes = service.live_scopes(policy, actor)
    if not scopes:
        raise ProblemError(404, "not_found")
    chosen = unit if unit is not None else scopes[0]
    found = service.live(policy, actor, plan_year, chosen)
    return FairnessLiveOut(
        plan_year=plan_year,
        scope=_scope_out(found.unit_ref),
        scopes=[_scope_out(s) for s in scopes],
        people=found.people,
        top_code=service.TOP,
        min_group=found.min_group,
        threshold_percent=service.THRESHOLD.quantize(Decimal("0.01")),
        bottom_limit_percent=service.BOTTOM_LIMIT.quantize(Decimal("0.01")),
        failed=found.failed,
        dimensions=dimensions_out(found.results),
    )
