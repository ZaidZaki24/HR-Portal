"""Break-glass resources (docs/api_contract.md, "Break-glass"; plan 3C)."""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints

from app.platform import break_glass
from app.platform.access import Actor, Role
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.models import BreakGlassGrant
from app.platform.people_source import get_people_directory
from app.platform.units import PersonName, person_name, unit_name

router = APIRouter(prefix="/break-glass", tags=["break-glass"])

Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
PersonRef = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class GrantOut(BaseModel):
    id: uuid.UUID
    requester: PersonName
    subject: PersonName
    subject_unit_name: str | None
    reason: str
    # What it opens (A-185): the person's goals, ratings, pay.
    opens: list[Literal["goals", "ratings", "pay"]]
    requested_until: date
    state: Literal["requested", "active", "expired", "declined", "ended"]
    decided_by: PersonName | None
    decided_at: datetime | None
    decision_reason: str | None
    ends_on: date | None  # the approved last day, in Pakistan time
    ended_by: PersonName | None
    ended_at: datetime | None
    end_reason: str | None
    created_at: datetime
    allowed_actions: list[str]


class ReadOut(BaseModel):
    at: datetime
    by: PersonName
    page: str  # which screen's data, in words


class GrantDetail(GrantOut):
    reads: list[ReadOut] | None  # the CPO only (A-22)


class GrantList(BaseModel):
    grants: list[GrantOut]
    can_request: bool


class BreakGlassCandidate(BaseModel):
    person_ref: str
    display_name: str
    unit_name: str | None


class GrantRequest(BaseModel):
    subject_person_ref: PersonRef
    ends_on: date
    reason: Reason
    # A-185: at least one; grants asked for before plan R3-1B opened goals only.
    opens: Annotated[
        list[Literal["goals", "ratings", "pay"]], Field(min_length=1, max_length=3)
    ] = ["goals"]


class GrantApproval(BaseModel):
    ends_on: date | None = None
    reason: Note | None = None


class GrantDecline(BaseModel):
    reason: Reason


class GrantEnd(BaseModel):
    reason: Note | None = None


def _summary(policy: AccessMapPolicy, actor: Actor, grant: BreakGlassGrant) -> dict[str, object]:
    subject = get_people_directory().get(grant.subject_person_ref)
    return {
        "id": grant.id,
        "requester": person_name(grant.requester_person_ref),
        "subject": person_name(grant.subject_person_ref),
        "subject_unit_name": unit_name(subject.unit_ref) if subject else None,
        "reason": grant.reason,
        "opens": break_glass.opens_of(grant),
        "requested_until": grant.requested_until,
        "state": break_glass.state_of(grant),
        "decided_by": person_name(grant.decided_by) if grant.decided_by else None,
        "decided_at": grant.decided_at,
        "decision_reason": grant.decision_reason,
        "ends_on": break_glass.last_day(grant),
        "ended_by": person_name(grant.ended_by) if grant.ended_by else None,
        "ended_at": grant.ended_at,
        "end_reason": grant.end_reason,
        "created_at": grant.created_at,
        "allowed_actions": break_glass.allowed_actions(policy, actor, grant),
    }


def _detail(policy: AccessMapPolicy, actor: Actor, grant: BreakGlassGrant) -> GrantDetail:
    policy.session.refresh(grant)
    reads = None
    if Role.CPO in actor.roles:
        reads = [
            ReadOut(at=r.at, by=person_name(r.by), page=break_glass.page_label(r.path))
            for r in break_glass.reads(policy.session, grant)
        ]
    return GrantDetail(**_summary(policy, actor, grant), reads=reads)  # type: ignore[arg-type]


@router.get("", operation_id="listBreakGlass")
def list_grants(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> GrantList:
    """The caller's own requests, or every request for the CPO (A-22);
    requests waiting for an answer first."""
    return GrantList(
        grants=[
            GrantOut(**_summary(policy, actor, g))  # type: ignore[arg-type]
            for g in break_glass.list_for(policy, actor)
        ],
        can_request=break_glass.can_request(policy, actor),
    )


@router.get("/candidates", operation_id="listBreakGlassCandidates")
def list_candidates(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    q: Annotated[str, Query(max_length=100)] = "",
) -> list[BreakGlassCandidate]:
    """People an HRBP or Compliance may name in a request, by name or
    reference, at most 20; empty for anyone else or a blank search."""
    return [
        BreakGlassCandidate(
            person_ref=p.ref, display_name=p.display_name, unit_name=unit_name(p.unit_ref)
        )
        for p in break_glass.candidates(policy, actor, q)
    ]


@router.get("/{grant_id}", operation_id="getBreakGlass")
def get_grant(
    grant_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> GrantDetail:
    """One request; for the CPO, with every read made under it."""
    return _detail(policy, actor, break_glass.get_visible(policy, actor, grant_id))


@router.post("", operation_id="requestBreakGlass", status_code=201)
def request_grant(
    body: GrantRequest,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> GrantDetail:
    """Ask to read one person's goals and progress until a day, with a reason
    (HRBP or Compliance, R-08). The CPO is told; the person is not (A-21)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    grant = break_glass.request(
        policy,
        actor,
        subject_ref=body.subject_person_ref,
        ends_on=body.ends_on,
        reason=body.reason,
        opens=body.opens,
    )
    return idem.done(201, _detail(policy, actor, grant))  # type: ignore[return-value]


@router.post("/{grant_id}/approve", operation_id="approveBreakGlass")
def approve_grant(
    grant_id: uuid.UUID,
    body: GrantApproval,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> GrantDetail:
    """The CPO approves, as asked or to an earlier day (A-20)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    grant = break_glass.approve(policy, actor, grant_id, ends_on=body.ends_on, reason=body.reason)
    return idem.done(200, _detail(policy, actor, grant))  # type: ignore[return-value]


@router.post("/{grant_id}/decline", operation_id="declineBreakGlass")
def decline_grant(
    grant_id: uuid.UUID,
    body: GrantDecline,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> GrantDetail:
    """The CPO declines, with a reason."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    grant = break_glass.decline(policy, actor, grant_id, reason=body.reason)
    return idem.done(200, _detail(policy, actor, grant))  # type: ignore[return-value]


@router.post("/{grant_id}/end", operation_id="endBreakGlass")
def end_grant(
    grant_id: uuid.UUID,
    body: GrantEnd,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> GrantDetail:
    """The requester or the CPO ends access now (A-20)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    grant = break_glass.end(policy, actor, grant_id, reason=body.reason)
    return idem.done(200, _detail(policy, actor, grant))  # type: ignore[return-value]
