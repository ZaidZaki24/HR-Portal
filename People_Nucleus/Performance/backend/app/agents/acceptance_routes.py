"""The monthly AI acceptance report (docs/api_contract.md, "AI acceptance
report"; plan 3C). Read-only; every figure is worked out here."""

from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from app.agents import acceptance, registry
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name, unit_name

router = APIRouter(prefix="/agents", tags=["agents"])


class AcceptanceCounts(BaseModel):
    month: date  # first day of the month, Pakistan time
    agent: Literal[
        "goal", "feedback", "voice", "forecast", "calibration", "increment", "pay_explainer"
    ]
    agent_label: str
    drafts: int
    accepted: int
    edited: int
    rejected: int
    no_outcome: int
    # Shares of the drafts with an outcome; null when none has one.
    accepted_percent: Decimal | None
    edited_percent: Decimal | None
    rejected_percent: Decimal | None
    acceptance_percent: Decimal | None  # accepted + edited (A-23)
    # Calls whose provider failed or whose answer could not be shown (A-44).
    could_not_answer: int


class EntityAcceptance(AcceptanceCounts):
    entity_ref: str | None
    entity_name: str | None


class ManagerAcceptance(AcceptanceCounts):
    manager: PersonName
    unit_name: str | None


class AcceptanceReport(BaseModel):
    scope: Literal["summary", "all_managers", "unit_managers"]
    months: list[AcceptanceCounts]
    entities: list[EntityAcceptance]
    managers: list[ManagerAcceptance] | None  # null for summary readers (A-26)


def _counts(row: acceptance.Row) -> dict[str, object]:
    c = row.counts
    return {
        "month": row.month,
        "agent": row.agent,
        "agent_label": registry.spec(row.agent).label,
        "drafts": c.drafts,
        "accepted": c.accepted,
        "edited": c.edited,
        "rejected": c.rejected,
        "no_outcome": c.no_outcome,
        "accepted_percent": c.share(c.accepted),
        "edited_percent": c.share(c.edited),
        "rejected_percent": c.share(c.rejected),
        "acceptance_percent": c.share(c.accepted + c.edited),
        "could_not_answer": c.could_not_answer,
    }


def _entity_name(entity_ref: str | None) -> str | None:
    if entity_ref is None:
        return None
    return get_people_directory().entity_name(entity_ref) or entity_ref


@router.get("/acceptance", operation_id="getAcceptanceReport")
def get_acceptance_report(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    months: Annotated[int, Query(ge=1, le=24)] = 6,
) -> AcceptanceReport:
    """How often people accept, edit or reject the agents' drafts, month by
    month, newest first (section 11; R-09). The People Committee, the CPO,
    the Group CEO and HRBPs read the summary; the CPO and the Group CEO every
    manager, an HRBP the managers in their units (A-26). 404 for anyone else."""
    found = acceptance.report(policy, actor, months)
    if found is None:
        raise ProblemError(404, "not_found")
    return AcceptanceReport(
        scope=found.scope,
        months=[AcceptanceCounts(**_counts(r)) for r in found.months],  # type: ignore[arg-type]
        entities=[
            EntityAcceptance(
                **_counts(r),  # type: ignore[arg-type]
                entity_ref=r.entity_ref,
                entity_name=_entity_name(r.entity_ref),
            )
            for r in found.entities
        ],
        managers=None
        if found.managers is None
        else [
            ManagerAcceptance(
                **_counts(r),  # type: ignore[arg-type]
                manager=person_name(r.manager_ref or ""),
                unit_name=unit_name(r.manager_unit_ref),
            )
            for r in found.managers
        ],
    )
