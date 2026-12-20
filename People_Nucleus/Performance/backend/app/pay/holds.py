"""Pay holds (F58; plain BRD sections 4 and 9; Developer BRD 5.4, pay_hold,
STI-09, TST-20 *; owner's answers A-182 to A-184).

- Compliance raises a hold on one person's bonus, increment or both, as a
  case entered in the system (INT-10 *, until X-06 says where holds come
  from): type, case reference and reason. Compliance lifts it, with a
  reason and no second approval, until X-08 is answered.
- A hold blocks release, never calculation: release steps (R3-3, R3-4,
  R3-5) ask `is_held` before releasing anything or writing the payroll file.
- Compliance, Rewards, the CPO and the Group CEO see holds; the person, their
  managers and HRBPs are neither told nor shown, so an investigation is not
  compromised (as A-21). Rewards and the CPO are told when one is raised or
  lifted. Every look at a hold is audited.

State changes go through PAY_HOLD_MACHINE, which records who, when and why.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.pay.models import HOLD_APPLIES_TO, HOLD_TYPES, PayHold
from app.platform import audit, notifications, workflow
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import COMMIT_READS, KIND_PAY_HOLD, AccessMapPolicy
from app.platform.models import AccessMapEntry
from app.platform.people import Person
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.platform.workflow import PAY_HOLD_MACHINE

CANDIDATES_LIMIT = 20
TEXT_MAX = 1000
# Who is told of a raise or lift (A-184).
TOLD = (Role.REWARDS, Role.CPO)
_LOGGED = "pay_hold_reads_logged"

TYPE_WORDS = {"compliance": "compliance", "disciplinary": "disciplinary", "other": "other"}
APPLIES_WORDS = {"bonus": "bonus", "increment": "increment", "both": "bonus and increment"}


def resource(person_ref: str | None) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=person_ref, unit_ref=None, kind=KIND_PAY_HOLD)


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, resource(None)).allowed


def may_raise(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, resource(None)).allowed


def require_read(policy: AccessMapPolicy, actor: Actor) -> None:
    if not may_read(policy, actor):
        raise ProblemError(
            403, "forbidden", "Pay holds are for Compliance, Rewards, the CPO and the Group CEO."
        )


def allowed_actions(policy: AccessMapPolicy, actor: Actor, hold: PayHold) -> list[str]:
    if (
        hold.status == "raised"
        and policy.check(actor, Action.EDIT, resource(hold.person_ref)).allowed
    ):
        return ["lift"]
    return []


def _name(ref: str) -> str:
    person = get_people_directory().get(ref)
    return person.display_name if person else ref


def _log_reads(policy: AccessMapPolicy, actor: Actor, holds: list[PayHold], page: str) -> None:
    """Every look at a hold is audited (A-184), once per hold and page per request."""
    session = policy.session
    logged: set[tuple[str, str, str]] = session.info.setdefault(_LOGGED, set())
    for hold in holds:
        look = (actor.person_ref, str(hold.id), page)
        if look in logged:
            continue
        logged.add(look)
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="read",
            subject_type="pay_hold",
            subject_id=str(hold.id),
            reason="Pay holds: Compliance, Rewards, the CPO and the Group CEO",
            detail={"person": hold.person_ref, "page": page},
        )
    if holds:
        session.info[COMMIT_READS] = True


# ---- reading ----------------------------------------------------------------------------


def list_holds(
    policy: AccessMapPolicy, actor: Actor, page: str, *, status: str | None = None
) -> list[PayHold]:
    """Every hold, open ones first, newest first."""
    require_read(policy, actor)
    stmt = select(PayHold)
    if status is not None:
        stmt = stmt.where(PayHold.status == status)
    found = list(policy.session.scalars(stmt.order_by(PayHold.raised_at.desc())))
    found.sort(key=lambda h: h.status != "raised")
    _log_reads(policy, actor, found, page)
    return found


def get(policy: AccessMapPolicy, actor: Actor, hold_id: uuid.UUID, page: str) -> PayHold:
    require_read(policy, actor)
    hold = policy.session.get(PayHold, hold_id)
    if hold is None:
        raise ProblemError(404, "not_found")
    _log_reads(policy, actor, [hold], page)
    return hold


def is_held(session: Session, person_ref: str, applies_to: str) -> bool:
    """Whether an open hold stops releasing the person's bonus or increment
    (TST-20 *: "calculated, not released, not in payroll file")."""
    if applies_to not in ("bonus", "increment"):
        raise ValueError(f"is_held asks about bonus or increment, not {applies_to!r}")
    return (
        session.scalar(
            select(PayHold.id)
            .where(
                PayHold.person_ref == person_ref,
                PayHold.status == "raised",
                PayHold.applies_to.in_((applies_to, "both")),
            )
            .limit(1)
        )
        is not None
    )


def candidates(policy: AccessMapPolicy, actor: Actor, text: str) -> list[Person]:
    """People Compliance may put a hold on: anyone in the access map but themselves."""
    text = text.strip()
    if not text or not may_raise(policy, actor):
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


# ---- changing ---------------------------------------------------------------------------


def _invalid(errors: list[FieldError]) -> ProblemError:
    return ProblemError(422, errors[0].code, "Some answers need changing.", errors)


def _tell(policy: AccessMapPolicy, actor: Actor, hold: PayHold, lifted: bool) -> None:
    who = _name(hold.person_ref)
    what = APPLIES_WORDS[hold.applies_to]
    for role in TOLD:
        for ref in policy.people_with_role(role):
            if ref in (actor.person_ref, hold.person_ref):
                continue
            notifications.notify(
                policy.session,
                recipient=ref,
                kind="pay_hold_lifted" if lifted else "pay_hold_raised",
                title="Pay hold lifted" if lifted else "Pay hold raised",
                body=(
                    f"Compliance lifted the hold on {who}'s {what}."
                    if lifted
                    else f"Compliance put {who}'s {what} on hold. It is still calculated, "
                    "but not released until the hold is lifted."
                ),
                link_path=f"/pay?tab=holds#hold-{hold.id}",
                subject_type="pay_hold",
                subject_id=str(hold.id),
            )


def raise_hold(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    person_ref: str,
    hold_type: str,
    applies_to: str,
    case_reference: str,
    reason: str,
) -> PayHold:
    if not may_raise(policy, actor):
        raise ProblemError(403, "forbidden", "Only Compliance puts pay on hold.")
    errors: list[FieldError] = []
    if person_ref == actor.person_ref or policy.entry(person_ref) is None:
        errors.append(
            FieldError(
                field="person_ref",
                code="person_not_allowed",
                message="Choose someone else in the organisation.",
            )
        )
    if hold_type not in HOLD_TYPES:
        errors.append(FieldError(field="hold_type", code="choice", message="Choose a type."))
    if applies_to not in HOLD_APPLIES_TO:
        errors.append(
            FieldError(field="applies_to", code="choice", message="Choose what it holds.")
        )
    if not case_reference.strip():
        errors.append(FieldError(field="case_reference", code="required", message="Required."))
    if errors:
        raise _invalid(errors)
    hold = PayHold(
        id=uuid.uuid4(),
        person_ref=person_ref,
        hold_type=hold_type,
        applies_to=applies_to,
        case_reference=case_reference.strip(),
        reason=reason.strip(),
        raised_by=actor.person_ref,
    )
    # The engine checks access and the reason before anything is stored.
    hold.status = workflow.apply(
        policy.session,
        policy,
        PAY_HOLD_MACHINE,
        subject_id=hold.id,
        state=None,
        name="raise",
        actor=actor,
        resource=resource(person_ref),
        reason=reason,
    )
    policy.session.add(hold)
    policy.session.flush()
    _tell(policy, actor, hold, lifted=False)
    return hold


def lift(
    policy: AccessMapPolicy,
    actor: Actor,
    hold_id: uuid.UUID,
    *,
    reason: str,
    now: datetime | None = None,
) -> PayHold:
    require_read(policy, actor)
    hold = policy.session.get(PayHold, hold_id)
    if hold is None:
        raise ProblemError(404, "not_found")
    hold.status = workflow.apply(
        policy.session,
        policy,
        PAY_HOLD_MACHINE,
        subject_id=hold.id,
        state=hold.status,
        name="lift",
        actor=actor,
        resource=resource(hold.person_ref),
        reason=reason,
    )
    hold.lifted_by = actor.person_ref
    hold.lifted_at = now or datetime.now(UTC)
    hold.lift_reason = reason.strip()
    policy.session.flush()
    _tell(policy, actor, hold, lifted=True)
    return hold
