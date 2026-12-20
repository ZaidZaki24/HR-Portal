"""The workflow engine (the Developer BRD's case engine *): states, the moves
between them, who may make each move, and the record of every move.

"A person decides" (plain BRD sections 3 and 13): each move records the named
person who made it, when and why, as a workflow_transition row (append-only)
and an audit entry, in the caller's transaction. The engine does not know
the subject's table: it checks and records a move and returns the new state;
the caller stores it (plan 2B stores a KPI's status).

Checks, in this order:
1. Access, through the access policy: refused answers 404, or 403 when the
   person may see the subject but not make this move.
2. The move exists from the current state: otherwise 409 invalid_transition.
3. A reason, where the move needs one: otherwise 422 reason_required.
"""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from app.platform import audit
from app.platform.access import Action, Actor, Resource
from app.platform.access_policy import AccessMapPolicy
from app.platform.audit import AuditAction
from app.platform.models import WorkflowTransition
from app.platform.problems import FieldError, ProblemError


@dataclass(frozen=True)
class Transition:
    name: str
    # States the move starts from; None means the subject is new.
    sources: frozenset[str | None]
    # The states it passes through, in order; the last is the new state.
    path: tuple[str, ...]
    # Access actions that allow it (any one); empty means only the system moves it.
    access: frozenset[Action]
    audit_action: AuditAction
    reason_required: bool = False
    # Only when a version is already in force (True), only when none is (False),
    # or either (None). Tells a first agreement from a mid-year change.
    in_force: bool | None = None


@dataclass(frozen=True)
class Machine:
    subject_type: str
    transitions: tuple[Transition, ...]
    _by_name: dict[str, Transition] = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "_by_name", {t.name: t for t in self.transitions})

    def transition(self, name: str) -> Transition:
        try:
            return self._by_name[name]
        except KeyError:
            raise ValueError(f"{self.subject_type} has no move {name!r}") from None

    def states(self) -> set[str]:
        return {s for t in self.transitions for s in t.path}

    def moves_from(self, state: str | None, in_force: bool) -> list[str]:
        """The moves that exist from a state (before access is checked)."""
        return [
            t.name
            for t in self.transitions
            if state in t.sources and t.in_force in (None, in_force)
        ]


def _allowed(
    policy: AccessMapPolicy, actor: Actor, actions: Iterable[Action], resource: Resource
) -> bool:
    return any(policy.check(actor, action, resource).allowed for action in actions)


def apply(
    session: Session,
    policy: AccessMapPolicy,
    machine: Machine,
    *,
    subject_id: uuid.UUID,
    state: str | None,
    name: str,
    actor: Actor | None,
    resource: Resource,
    reason: str | None = None,
    in_force: bool = False,
) -> str:
    """Make one move and record it. `actor` None means the system (a job).
    Returns the new state; raises ProblemError if the move is refused."""
    move = machine.transition(name)

    # 1. Who.
    if actor is None:
        if move.access:
            raise ValueError(f"{name} is made by a person, not the system")
    elif not move.access or not _allowed(policy, actor, move.access, resource):
        if policy.check(actor, Action.READ, resource).allowed:
            raise ProblemError(403, "forbidden", "This is not yours to do.")
        raise ProblemError(404, "not_found")

    # 2. From where.
    if state not in move.sources or move.in_force not in (None, in_force):
        raise ProblemError(
            409,
            "invalid_transition",
            f"This can't be done while it is {state or 'new'}.",
        )

    # 3. Why.
    reason = (reason or "").strip() or None
    if move.reason_required and reason is None:
        raise ProblemError(
            422,
            "reason_required",
            "Some answers need changing.",
            [FieldError(field="reason", code="reason_required", message="Required.")],
        )

    actor_ref = actor.person_ref if actor else None
    previous = state
    for to_state in move.path:
        session.add(
            WorkflowTransition(
                subject_type=machine.subject_type,
                subject_id=subject_id,
                from_state=previous,
                to_state=to_state,
                actor_person_ref=actor_ref,
                reason=reason,
            )
        )
        previous = to_state
    session.flush()
    audit.record(
        session,
        who=audit.person(actor_ref) if actor_ref else audit.SYSTEM,
        action=move.audit_action,
        subject_type=machine.subject_type,
        subject_id=str(subject_id),
        reason=reason,
        detail={"move": name, "from": state, "to": move.path[-1]},
    )
    return move.path[-1]


# ---- the Goal state machine (docs/domain_model.md, "Goal state machine") ------

_EMPLOYEE = frozenset({Action.EDIT})
_MANAGER = frozenset({Action.APPROVE})  # the owner's direct line manager (section 5)

GOAL_MACHINE = Machine(
    subject_type="kpi",
    transitions=(
        # The employee, or a line manager or unit CXO giving a team KPI (R-01):
        # the policy decides by the resource's kind.
        Transition("create", frozenset({None}), ("drafted",), frozenset({Action.CREATE}), "create"),
        # Giving a team KPI (R-01; DM-04, owner, 8 Oct 2026): the person's KPI
        # starts submitted, so they see it and their own line manager agrees it.
        Transition(
            "give",
            frozenset({None}),
            ("drafted", "submitted"),
            frozenset({Action.CREATE}),
            "create",
        ),
        Transition("submit", frozenset({"drafted"}), ("submitted",), _EMPLOYEE, "change"),
        # The owner discards a draft (owner, 8 Oct 2026). Only one never
        # submitted: the goals service checks that; the KPI is kept, closed.
        Transition("discard", frozenset({"drafted"}), ("closed",), _EMPLOYEE, "change"),
        # "Asks for a change with a note" (section 5).
        Transition(
            "request_change",
            frozenset({"submitted"}),
            ("drafted",),
            _MANAGER,
            "change",
            reason_required=True,
            in_force=False,
        ),
        # DM-08 (owner, 7 Oct 2026): agreeing makes the KPI active at once;
        # "agreed" is kept as a recorded step.
        Transition(
            "agree",
            frozenset({"submitted"}),
            ("agreed", "active"),
            _MANAGER,
            "approve",
            in_force=False,
        ),
        # Mid-year change (section 5; Developer BRD 5.1 *): employee or manager
        # proposes; the agreed version stays in force until the manager agrees.
        Transition(
            "propose_change",
            frozenset({"active"}),
            ("submitted",),
            _EMPLOYEE | _MANAGER,
            "change",
            reason_required=True,
        ),
        Transition(
            "agree_change",
            frozenset({"submitted"}),
            ("active",),
            _MANAGER,
            "approve",
            in_force=True,
        ),
        Transition(
            "decline_change",
            frozenset({"submitted"}),
            ("active",),
            _MANAGER,
            "change",
            reason_required=True,
            in_force=True,
        ),
        # The person leaves, or the plan year ends (section 4).
        Transition(
            "close",
            frozenset({"drafted", "submitted", "agreed", "active"}),
            ("closed",),
            frozenset(),
            "change",
            reason_required=True,
        ),
    ),
)


# ---- the Scorecard machine (docs/domain_model.md, "Scorecards") ---------------

# R-04: the Group CEO enters the JazzWorld scorecard; each unit CXO their own
# SBU or function (DM-02, owner, 8 Oct 2026). Lines become KPI parents only
# once the scorecard is published (DM-03, owner, 8 Oct 2026).
SCORECARD_MACHINE = Machine(
    subject_type="scorecard",
    transitions=(
        Transition("create", frozenset({None}), ("draft",), frozenset({Action.CREATE}), "create"),
        Transition(
            "publish", frozenset({"draft"}), ("published",), frozenset({Action.EDIT}), "approve"
        ),
    ),
)

# The year-end lock of a published scorecard's results (plan R2-3B; section 7;
# A-128): the Group CFO, once. Its subject is the scorecard; the scorecard's
# own status stays "published", since its lines remain KPI parents. There is
# no unlock: a change after it is a restatement (A-130).
SCORECARD_LOCK_MACHINE = Machine(
    subject_type="scorecard_lock",
    transitions=(
        Transition("lock", frozenset({None}), ("locked",), frozenset({Action.APPROVE}), "approve"),
    ),
)


# ---- the Check-in machine (docs/domain_model.md, "Check-in state machine") ----

# Section 6; Developer BRD 5.1 *: proposed -> scheduled -> held -> summarised
# -> confirmed. The manager books and organises (R-02) and sends the summary
# (access EDIT on the check-in); the employee confirms or comments (APPROVE).
# A comment keeps it summarised and the manager may send it again (A-32).
# No cancel: a check-in is rescheduled (A-33). Unconfirmed at year-end is
# worked out, not stored.
_ORGANISER = frozenset({Action.EDIT})
_EMPLOYEE_ANSWERS = frozenset({Action.APPROVE})

CHECKIN_MACHINE = Machine(
    subject_type="check_in",
    transitions=(
        # The Feedback Agent proposes a slot from both calendars; the manager books it.
        Transition(
            "propose", frozenset({None}), ("proposed",), frozenset({Action.CREATE}), "create"
        ),
        Transition("schedule", frozenset({"proposed"}), ("scheduled",), _ORGANISER, "change"),
        # One-click reschedule (FBK-04 *).
        Transition("reschedule", frozenset({"scheduled"}), ("scheduled",), _ORGANISER, "change"),
        Transition("hold", frozenset({"scheduled"}), ("held",), _ORGANISER, "change"),
        # The meeting ended, as Microsoft 365 reports it (plan R2-1C).
        Transition("hold_by_system", frozenset({"scheduled"}), ("held",), frozenset(), "change"),
        Transition("send_summary", frozenset({"held"}), ("summarised",), _ORGANISER, "change"),
        Transition(
            "resend_summary", frozenset({"summarised"}), ("summarised",), _ORGANISER, "change"
        ),
        Transition(
            "comment",
            frozenset({"summarised"}),
            ("summarised",),
            _EMPLOYEE_ANSWERS,
            "change",
            reason_required=True,
        ),
        Transition(
            "confirm", frozenset({"summarised"}), ("confirmed",), _EMPLOYEE_ANSWERS, "approve"
        ),
    ),
)


# ---- the Break-glass machine (docs/domain_model.md, "Break-glass") ------------

# Section 12: "approved by the CPO, time-limited and logged". An HRBP or
# Compliance asks (R-08); the CPO approves or declines; the requester or the
# CPO may end it before its end date (A-20). Expiry is not a move: a grant
# whose end has passed simply stops opening anything.
BREAK_GLASS_MACHINE = Machine(
    subject_type="break_glass_grant",
    transitions=(
        Transition(
            "request",
            frozenset({None}),
            ("requested",),
            frozenset({Action.CREATE}),
            "create",
            reason_required=True,
        ),
        Transition(
            "approve",
            frozenset({"requested"}),
            ("approved",),
            frozenset({Action.APPROVE}),
            "approve",
        ),
        Transition(
            "decline",
            frozenset({"requested"}),
            ("declined",),
            frozenset({Action.APPROVE}),
            "change",
            reason_required=True,
        ),
        Transition("end", frozenset({"approved"}), ("ended",), frozenset({Action.EDIT}), "change"),
    ),
)


# ---- the Plan-year machine (plan R3-1A) -----------------------------------------

# Developer BRD 4 *: a plan year is draft, approved or closed. Rewards starts
# a year and records its approvals; the CPO approves it once all three are
# recorded (R-03); Rewards may reopen an approved year with a reason, back to
# draft, which needs the approvals again (A-156). The CPO closes it once
# everyone is paid and every payroll file is reconciled (plan R3-5A, A-281).
PLAN_YEAR_MACHINE = Machine(
    subject_type="plan_year",
    transitions=(
        Transition("create", frozenset({None}), ("draft",), frozenset({Action.CREATE}), "create"),
        Transition(
            "approve", frozenset({"draft"}), ("approved",), frozenset({Action.APPROVE}), "approve"
        ),
        Transition(
            "reopen",
            frozenset({"approved"}),
            ("draft",),
            frozenset({Action.EDIT}),
            "change",
            reason_required=True,
        ),
        # Plan R3-5A (A-273, A-281): the CPO closes the year once everyone is
        # paid and every payroll file is reconciled. No reopening.
        Transition(
            "close", frozenset({"approved"}), ("closed",), frozenset({Action.APPROVE}), "approve"
        ),
    ),
)


# ---- the Pay-hold machine (plan R3-1B) ----------------------------------------

# Plain BRD section 4: "Compliance can put a hold on the person's bonus and
# increment. The system still calculates the numbers but will not release
# them until the hold is lifted." Compliance raises it (X-07; A-182) and
# lifts it with a reason, no second approval (X-08; A-183).
PAY_HOLD_MACHINE = Machine(
    subject_type="pay_hold",
    transitions=(
        Transition(
            "raise",
            frozenset({None}),
            ("raised",),
            frozenset({Action.CREATE}),
            "create",
            reason_required=True,
        ),
        Transition(
            "lift",
            frozenset({"raised"}),
            ("lifted",),
            frozenset({Action.EDIT}),
            "change",
            reason_required=True,
        ),
    ),
)


# ---- the Rating machine (plan R3-2A) ---------------------------------------------

# Plain BRD section 8; Developer BRD 5.1 *; the Calibration Authority Matrix
# (plan R3-2D): proposed (S1) -> department calibrated (S2, the HOD) -> unit
# calibrated (S3, the unit CXO) -> ELT calibrated (S4, the Group CEO's
# sign-off) -> locked (S5, the CPO) -> released -> acknowledged (A-189,
# A-313). Someone with no HOD goes from proposed to unit calibrated, an ELT
# member from proposed to the leadership table. "Released" is the CPO's
# ratings release date, not a move (A-196). A change of the rating within a
# state is a new rating_version, not a move. A stage's owner may send a
# rating back to the stage below with a comment (A-316): to the manager or
# the HOD (status proposed) or to the unit CXO (status department calibrated
# where the person has an HOD, else proposed).
RATING_MACHINE = Machine(
    subject_type="rating",
    transitions=(
        Transition(
            "propose",
            frozenset({None}),
            ("proposed",),
            frozenset({Action.CREATE}),
            "create",
            reason_required=True,
        ),
        Transition(
            "calibrate_dept",
            frozenset({"proposed"}),
            ("dept_calibrated",),
            frozenset({Action.APPROVE}),
            "approve",
        ),
        Transition(
            "calibrate_unit",
            frozenset({"proposed", "dept_calibrated"}),
            ("unit_calibrated",),
            frozenset({Action.APPROVE}),
            "approve",
        ),
        Transition(
            "calibrate_elt",
            frozenset({"proposed", "unit_calibrated"}),
            ("elt_calibrated",),
            frozenset({Action.APPROVE}),
            "approve",
        ),
        Transition(
            "send_back",
            frozenset({"proposed", "dept_calibrated", "unit_calibrated"}),
            ("proposed",),
            frozenset({Action.EDIT}),
            "change",
            reason_required=True,
        ),
        Transition(
            "send_back_to_unit",
            frozenset({"unit_calibrated"}),
            ("dept_calibrated",),
            frozenset({Action.EDIT}),
            "change",
            reason_required=True,
        ),
        Transition(
            "lock",
            frozenset({"elt_calibrated"}),
            ("locked",),
            frozenset({Action.APPROVE}),
            "approve",
        ),
        Transition(
            "acknowledge",
            frozenset({"locked"}),
            ("acknowledged",),
            frozenset({Action.CREATE}),
            "change",
        ),
    ),
)

# A-197, A-321: the person raises a dispute within the working days set; the
# CPO appoints a panel, whose HRBP records the outcome; for a head of
# department or above the Group CEO decides alone. The outcome is final.
RATING_DISPUTE_MACHINE = Machine(
    subject_type="rating_dispute",
    transitions=(
        Transition(
            "raise",
            frozenset({None}),
            ("raised",),
            frozenset({Action.CREATE}),
            "create",
            reason_required=True,
        ),
        # A-321: the CPO appoints the panel (an A-197 escalated case waits like a raised one).
        Transition(
            "appoint_panel",
            frozenset({"raised", "escalated"}),
            ("panel",),
            frozenset({Action.APPROVE}),
            "change",
        ),
        # The panel's HRBP records the outcome, naming the senior leader; final.
        Transition(
            "decide",
            frozenset({"panel"}),
            ("closed",),
            frozenset({Action.APPROVE}),
            "approve",
            reason_required=True,
        ),
        # The Group CEO decides alone for a head of department or above.
        Transition(
            "decide_senior",
            frozenset({"raised", "escalated"}),
            ("closed",),
            frozenset({Action.APPROVE}),
            "approve",
            reason_required=True,
        ),
    ),
)


# Plan R3-5B, second half (A-282, A-291): raised, checked by Rewards, decided by
# the HRBP, escalated by the person, closed by the CPO.
PAY_DISPUTE_MACHINE = Machine(
    subject_type="pay_dispute",
    transitions=(
        Transition(
            "raise",
            frozenset({None}),
            ("raised",),
            frozenset({Action.CREATE}),
            "create",
            reason_required=True,
        ),
        Transition(
            "check",
            frozenset({"raised"}),
            ("checked",),
            frozenset({Action.EDIT}),
            "change",
            reason_required=True,
        ),
        Transition(
            "decide",
            frozenset({"checked"}),
            ("decided",),
            frozenset({Action.APPROVE}),
            "approve",
            reason_required=True,
        ),
        Transition(
            "escalate",
            frozenset({"decided"}),
            ("escalated",),
            frozenset({Action.CREATE}),
            "change",
            reason_required=True,
        ),
        Transition(
            "decide_escalation",
            frozenset({"escalated"}),
            ("closed",),
            frozenset({Action.APPROVE}),
            "approve",
            reason_required=True,
        ),
    ),
)
