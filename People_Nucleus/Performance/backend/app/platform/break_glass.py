"""Break-glass access for investigations (plain BRD section 12: "approved by
the CPO, time-limited and logged"; R-08; owner's answers A-19 to A-22).

- An HRBP or Compliance asks to read one named person's goals and progress,
  ratings or pay (any of the three they tick; A-19, A-185) until a date,
  with a reason. The date is at most
  `break_glass_max_days` from today (A-20).
- The CPO approves it, as asked or to an earlier date, or declines it with a
  reason. The requester or the CPO may end it early.
- While approved and before its end, the access policy lets the requester
  read what it opens of that person, and logs every look (access_policy.py). Nothing
  else opens: no edits, no lists.
- The CPO is told of each request and the requester of the answer. The person
  being looked at is never told (A-21).
- Only the requester and the CPO see a grant; the CPO also sees the reads made
  under it, from the audit log (A-22).

State changes go through the workflow engine (BREAK_GLASS_MACHINE), which
records who, when and why in workflow_transition and the audit log.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.platform import notifications, runtime_settings, workflow
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import BREAK_GLASS_OPENS, KIND_BREAK_GLASS_GRANT, AccessMapPolicy
from app.platform.models import AccessMapEntry, AuditEntry, BreakGlassGrant
from app.platform.people import Person
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.platform.workflow import BREAK_GLASS_MACHINE
from app.platform.working_days import PAKISTAN

State = Literal["requested", "active", "expired", "declined", "ended"]
CANDIDATES_LIMIT = 20


def resource(requester_ref: str | None) -> Resource:
    """A grant, for the access policy: whose request it is (None: a new one)."""
    return Resource(
        DataClass.BREAK_GLASS,
        subject_person_ref=requester_ref,
        unit_ref=None,
        kind=KIND_BREAK_GLASS_GRANT,
    )


def today(now: datetime) -> date:
    return now.astimezone(PAKISTAN).date()


def end_of(day: date) -> datetime:
    """Access lasts to the end of the last day, in Pakistan time."""
    return datetime.combine(day + timedelta(days=1), time(0), tzinfo=PAKISTAN).astimezone(UTC)


def last_day(grant: BreakGlassGrant) -> date | None:
    """The approved last day (the day before `ends_at`, in Pakistan time)."""
    if grant.ends_at is None:
        return None
    return (grant.ends_at.astimezone(PAKISTAN) - timedelta(microseconds=1)).date()


def state_of(grant: BreakGlassGrant, now: datetime | None = None) -> State:
    now = now or datetime.now(UTC)
    if grant.status == "approved":
        return "active" if grant.ends_at and grant.ends_at > now else "expired"
    return grant.status  # type: ignore[return-value]


def _person(ref: str) -> Person | None:
    return get_people_directory().get(ref)


def _name(ref: str) -> str:
    person = _person(ref)
    return person.display_name if person else ref


def _day_text(day: date) -> str:
    return f"{day.day} {day:%b %Y}"


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _check_last_day(session: Session, day: date, now: datetime) -> None:
    first = today(now)
    if day < first:
        raise _invalid("ends_on", "ends_in_past", "Choose today or a later day.")
    longest = runtime_settings.get(session, "break_glass_max_days")
    if day > first + timedelta(days=longest):
        latest = first + timedelta(days=longest)
        raise _invalid(
            "ends_on",
            "ends_too_late",
            f"Break-glass access lasts at most {longest} days: choose {_day_text(latest)} "
            "or earlier.",
        )


OPENS_WORDS = {"goals": "goals", "ratings": "ratings", "pay": "pay"}


def opens_of(grant: BreakGlassGrant) -> list[str]:
    """What a grant opens, in a fixed order (A-185)."""
    found = set(grant.opens or ["goals"])
    return [kind for kind in BREAK_GLASS_OPENS if kind in found]


def _what(grant: BreakGlassGrant) -> str:
    words = [OPENS_WORDS[k] for k in opens_of(grant)]
    return words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]


def _link(grant: BreakGlassGrant) -> str:
    return f"/oversight/break-glass/{grant.id}"


# ---- reading ----------------------------------------------------------------------------


def get_visible(policy: AccessMapPolicy, actor: Actor, grant_id: uuid.UUID) -> BreakGlassGrant:
    """The grant, or 404 unless the caller asked for it or is the CPO (A-22)."""
    grant = policy.session.get(BreakGlassGrant, grant_id)
    if (
        grant is None
        or not policy.check(actor, Action.READ, resource(grant.requester_person_ref)).allowed
    ):
        raise ProblemError(404, "not_found")
    return grant


def list_for(policy: AccessMapPolicy, actor: Actor) -> list[BreakGlassGrant]:
    """The caller's own requests; every request for the CPO. Requests waiting
    for an answer first, then newest first."""
    stmt = select(BreakGlassGrant)
    if Role.CPO not in actor.roles:
        stmt = stmt.where(BreakGlassGrant.requester_person_ref == actor.person_ref)
    grants = list(policy.session.scalars(stmt.order_by(BreakGlassGrant.created_at.desc())))
    return sorted(grants, key=lambda g: g.status != "requested")


def can_request(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, resource(None)).allowed


def allowed_actions(
    policy: AccessMapPolicy, actor: Actor, grant: BreakGlassGrant, now: datetime | None = None
) -> list[str]:
    state = state_of(grant, now)
    target = resource(grant.requester_person_ref)
    actions: list[str] = []
    if state == "requested" and policy.check(actor, Action.APPROVE, target).allowed:
        actions += ["approve", "decline"]
    if state == "active":
        if grant.requester_person_ref == actor.person_ref:
            opens = opens_of(grant)
            if "goals" in opens:
                actions.append("open_goals")
            if "pay" in opens:
                actions.append("open_pay")
        if policy.check(actor, Action.EDIT, target).allowed:
            actions.append("end")
    return actions


def candidates(policy: AccessMapPolicy, actor: Actor, text: str) -> list[Person]:
    """People a requester may name, by name or reference: anyone in the access
    map but themselves. Empty for anyone who may not ask, or a blank search."""
    text = text.strip()
    if not text or not can_request(policy, actor):
        return []
    found = get_people_directory().search(text, limit=CANDIDATES_LIMIT + 1)
    mapped = set(
        policy.session.scalars(
            select(AccessMapEntry.person_ref).where(
                AccessMapEntry.person_ref.in_([p.ref for p in found])
            )
        )
    )
    return [p for p in found if p.ref in mapped and p.ref != actor.person_ref][:CANDIDATES_LIMIT]


@dataclass(frozen=True)
class Read:
    at: datetime
    by: str
    path: str | None


def reads(session: Session, grant: BreakGlassGrant) -> list[Read]:
    """Every look made under the grant, oldest first, from the audit log."""
    rows = session.scalars(
        select(AuditEntry)
        .where(
            AuditEntry.subject_type == "break_glass_grant",
            AuditEntry.subject_id == str(grant.id),
            AuditEntry.action == "read",
        )
        .order_by(AuditEntry.id)
    )
    return [
        Read(at=row.occurred_at, by=row.actor_person_ref or "", path=(row.detail or {}).get("path"))
        for row in rows
    ]


def page_label(path: str | None) -> str:
    """Which screen's data a logged read was for, in words."""
    if not path:
        return "Their goals"
    parts = [p for p in path.split("/") if p][2:]  # drop "api", "v1"
    if parts[:1] == ["pay"]:
        return "Their pay record"
    if parts[:2] == ["perf", "kpis"]:
        if len(parts) == 2:
            return "KPI list"
        if len(parts) == 3:
            return "A KPI"
        return {"versions": "A KPI's versions", "history": "A KPI's history"}.get(
            parts[3], "A KPI's progress"
        )
    if parts[:2] == ["perf", "weights"]:
        return "Weights"
    if parts[:2] == ["perf", "tree"]:
        return "KPI tree"
    return "Their goals"


# ---- changing ---------------------------------------------------------------------------


def _move(
    policy: AccessMapPolicy,
    actor: Actor,
    grant: BreakGlassGrant,
    name: str,
    reason: str | None,
    state: str | None,
) -> str:
    return workflow.apply(
        policy.session,
        policy,
        BREAK_GLASS_MACHINE,
        subject_id=grant.id,
        state=state,
        name=name,
        actor=actor,
        resource=resource(grant.requester_person_ref),
        reason=reason,
    )


def request(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    subject_ref: str,
    ends_on: date,
    reason: str,
    opens: list[str] | None = None,
    now: datetime | None = None,
) -> BreakGlassGrant:
    """Ask to read one person's goals, ratings or pay until a day (R-08,
    A-19, A-20, A-185)."""
    now = now or datetime.now(UTC)
    session = policy.session
    if not can_request(policy, actor):
        raise ProblemError(403, "forbidden", "Only an HRBP or Compliance asks for break-glass.")
    if subject_ref == actor.person_ref or policy.entry(subject_ref) is None:
        raise _invalid(
            "subject_person_ref", "subject_not_allowed", "Choose someone else in the organisation."
        )
    chosen = [kind for kind in BREAK_GLASS_OPENS if kind in set(opens or ["goals"])]
    if not chosen or set(opens or ["goals"]) - set(BREAK_GLASS_OPENS):
        raise _invalid("opens", "opens_required", "Choose what it opens: goals, ratings or pay.")
    _check_last_day(session, ends_on, now)
    open_one = session.scalar(
        select(BreakGlassGrant.id).where(
            BreakGlassGrant.requester_person_ref == actor.person_ref,
            BreakGlassGrant.subject_person_ref == subject_ref,
            or_(
                BreakGlassGrant.status == "requested",
                (BreakGlassGrant.status == "approved") & (BreakGlassGrant.ends_at > now),
            ),
        )
    )
    if open_one is not None:
        raise ProblemError(
            409,
            "grant_open",
            "You already have a request or access open for this person.",
        )
    grant = BreakGlassGrant(
        id=uuid.uuid4(),
        requester_person_ref=actor.person_ref,
        subject_person_ref=subject_ref,
        reason=reason.strip(),
        opens=chosen,
        requested_until=ends_on,
        status="requested",
    )
    # The engine checks the reason before anything is stored.
    grant.status = _move(policy, actor, grant, "request", reason, None)
    session.add(grant)
    session.flush()
    for cpo in policy.people_with_role(Role.CPO):
        if cpo == actor.person_ref:
            continue
        notifications.notify(
            session,
            recipient=cpo,
            kind="break_glass_requested",
            title="Break-glass access requested",
            body=(
                f"{_name(actor.person_ref)} asks to read {_name(subject_ref)}'s {_what(grant)} "
                f"until {_day_text(ends_on)}. Reason: {grant.reason}"
            ),
            link_path=_link(grant),
            subject_type="break_glass_grant",
            subject_id=str(grant.id),
        )
    return grant


def approve(
    policy: AccessMapPolicy,
    actor: Actor,
    grant_id: uuid.UUID,
    *,
    ends_on: date | None = None,
    reason: str | None = None,
    now: datetime | None = None,
) -> BreakGlassGrant:
    """The CPO approves, as asked or to an earlier day, never a later one."""
    now = now or datetime.now(UTC)
    session = policy.session
    grant = get_visible(policy, actor, grant_id)
    if not policy.check(actor, Action.APPROVE, resource(grant.requester_person_ref)).allowed:
        raise ProblemError(403, "forbidden", "Only the CPO approves break-glass access.")
    day = ends_on or grant.requested_until
    if state_of(grant, now) == "requested":
        if day > grant.requested_until:
            raise _invalid(
                "ends_on",
                "ends_after_requested",
                f"Choose {_day_text(grant.requested_until)} or earlier: the day asked for.",
            )
        _check_last_day(session, day, now)
    grant.status = _move(policy, actor, grant, "approve", reason, grant.status)
    grant.decided_by = actor.person_ref
    grant.decided_at = now
    grant.decision_reason = (reason or "").strip() or None
    grant.ends_at = end_of(day)
    session.flush()
    notifications.notify(
        session,
        recipient=grant.requester_person_ref,
        kind="break_glass_decided",
        title="Break-glass access approved",
        body=(
            f"You can read {_name(grant.subject_person_ref)}'s {_what(grant)} until "
            f"{_day_text(day)}. "
            "Every view is logged."
        ),
        link_path=_link(grant),
        subject_type="break_glass_grant",
        subject_id=str(grant.id),
    )
    return grant


def decline(
    policy: AccessMapPolicy,
    actor: Actor,
    grant_id: uuid.UUID,
    *,
    reason: str,
    now: datetime | None = None,
) -> BreakGlassGrant:
    """The CPO declines, with a reason the requester sees."""
    now = now or datetime.now(UTC)
    grant = get_visible(policy, actor, grant_id)
    grant.status = _move(policy, actor, grant, "decline", reason, grant.status)
    grant.decided_by = actor.person_ref
    grant.decided_at = now
    grant.decision_reason = reason.strip()
    policy.session.flush()
    notifications.notify(
        policy.session,
        recipient=grant.requester_person_ref,
        kind="break_glass_decided",
        title="Break-glass access declined",
        body=f"Your request to read {_name(grant.subject_person_ref)}'s {_what(grant)} was "
        f"declined: {grant.decision_reason}",
        link_path=_link(grant),
        subject_type="break_glass_grant",
        subject_id=str(grant.id),
    )
    return grant


def end(
    policy: AccessMapPolicy,
    actor: Actor,
    grant_id: uuid.UUID,
    *,
    reason: str | None = None,
    now: datetime | None = None,
) -> BreakGlassGrant:
    """The requester or the CPO ends access before its end date (A-20)."""
    now = now or datetime.now(UTC)
    grant = get_visible(policy, actor, grant_id)
    # An expired grant has nothing left to end.
    state = "expired" if state_of(grant, now) == "expired" else grant.status
    grant.status = _move(policy, actor, grant, "end", reason, state)
    grant.ended_by = actor.person_ref
    grant.ended_at = now
    grant.end_reason = (reason or "").strip() or None
    policy.session.flush()
    return grant
