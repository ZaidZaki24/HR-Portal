"""The audit-chain check's results (docs/api_contract.md, "Audit log";
plan 3C). The CPO only (A-28)."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from app.platform import audit_check
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_AUDIT_CHECKS, AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.models import AuditCheck
from app.platform.problems import ProblemError

router = APIRouter(prefix="/audit", tags=["audit"])

CHECKS = Resource(DataClass.AUDIT, subject_person_ref=None, unit_ref=None, kind=KIND_AUDIT_CHECKS)


class AuditCheckOut(BaseModel):
    id: int
    started_at: datetime
    finished_at: datetime
    entries_checked: int
    ok: bool
    broken_entry_id: int | None
    problem: Literal["prev_hash_mismatch", "entry_hash_mismatch"] | None


class AuditCheckList(BaseModel):
    latest: AuditCheckOut | None
    runs: list[AuditCheckOut]


def out(row: AuditCheck) -> AuditCheckOut:
    return AuditCheckOut.model_validate(row, from_attributes=True)


@router.get("/checks", operation_id="listAuditChecks")
def list_audit_checks(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    limit: Annotated[int, Query(ge=1, le=200)] = 30,
) -> AuditCheckList:
    """The latest runs of the daily audit-chain check, newest first (A-28)."""
    if not policy.check(actor, Action.READ, CHECKS).allowed:
        raise ProblemError(404, "not_found")
    runs = [out(r) for r in audit_check.latest(policy.session, limit)]
    return AuditCheckList(latest=runs[0] if runs else None, runs=runs)
