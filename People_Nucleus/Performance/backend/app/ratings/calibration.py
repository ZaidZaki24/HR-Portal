"""The calibration room (plan R3-2B; plain BRD section 8; Developer BRD UX-05 *;
the Calibration Authority Matrix, plan R3-2D, A-313 to A-315, A-318): the
department step (the HOD), the unit step (the unit CXO; the HRBP challenges)
and the leadership table (the Group CEO changes, the CPO proposes) move
ratings with the year's distribution in front of them.

- The agreed bell curve is data: each rating's share in the year's rating
  scale (`curve_percent`), how far a group may sit from it
  (`curve_tolerance_points`) and the smallest group it is measured on
  (`curve_min_people`). It only advises: a group off the curve is flagged,
  and nothing waits for it (the matrix's D2, A-318).
- A department is everyone whose HOD is the same person (A-315); an HOD sees
  their own department only. An ELT member is counted only at the leadership
  table, never in a unit or a department (the closed session, A-317).
- The distribution counts the current rating of everyone rated in the group
  who has one; people still waiting for a proposal are counted apart.
- A preview applies changes not yet made and keeps nothing; saving makes
  every change at once, each with its reason, through the ratings' own moves
  (`service.give`), or none of them.
- Who is in a group is read without naming anyone; the people of one rating
  are listed only when asked for, and each look is logged (A-180).
"""

from collections import Counter
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, localcontext

from sqlalchemy.orm import Session

from app.platform.access import Actor, Role
from app.platform.access_policy import RATING_ELT_STEP_ALL, AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.ratings import cycle, reading
from app.reward import plan_years, rules

HUNDRED = Decimal(100)
SHOWN = Decimal("0.1")
NOT_PROPOSED = "none"
MOST_CHANGES = 500
REQUESTED = ("proposal", "skip_level")  # the manager's and the skip-level's steps


@dataclass(frozen=True)
class Curve:
    """The year's ratings, highest first, and the agreed curve if it has one."""

    version: int  # of the rating scale
    order: list[str]
    targets: dict[str, Decimal] | None
    tolerance: Decimal
    min_people: int


def curve(session: Session, year: int) -> Curve | None:
    """None when the year has no rating scale yet."""
    row = plan_years.rules_in_force(session, year).get("rating_scale")
    if row is None:
        return None
    scale = rules.RatingScale.model_validate(row.content)
    ranked = sorted(scale.rows, key=lambda r: r.order)
    return Curve(
        version=row.version_no,
        order=[r.code for r in ranked],
        targets={r.code: r.curve_percent for r in ranked} if scale.has_curve else None,  # type: ignore[misc]
        tolerance=scale.curve_tolerance_points,
        min_people=scale.curve_min_people,
    )


def shown(value: Decimal) -> Decimal:
    """To one decimal, half up, for showing."""
    return value.quantize(SHOWN, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Share:
    code: str
    count: int
    percent: Decimal | None  # of the people with a rating; None when nobody has one
    target: Decimal | None
    difference: Decimal | None  # percent less target, in points
    flag: str | None  # "on", "above", "below"; None when not measured


@dataclass(frozen=True)
class Distribution:
    rated: int  # everyone rated in the group, with a rating or not
    with_rating: int
    shares: list[Share]  # highest rating first
    targets_set: bool
    applies: bool  # enough people with a rating to measure against the curve
    tolerance: Decimal
    min_people: int

    @property
    def not_proposed(self) -> int:
        return self.rated - self.with_rating

    @property
    def within(self) -> bool:
        return all(s.flag in (None, "on") for s in self.shares)


def distribution(counts: Counter, found: Curve) -> Distribution:
    """Each rating's share of the people with a rating, against the curve.
    `counts` holds a count per rating code and NOT_PROPOSED for the rest."""
    with_rating = sum(counts[code] for code in found.order)
    applies = found.targets is not None and with_rating >= found.min_people
    shares = []
    with localcontext() as context:
        context.prec = 28
        for code in found.order:
            count = counts[code]
            percent = Decimal(count) * HUNDRED / with_rating if with_rating else None
            target = found.targets[code] if found.targets else None
            difference = percent - target if percent is not None and target is not None else None
            flag = None
            if applies and difference is not None:
                if difference > found.tolerance:
                    flag = "above"
                elif difference < -found.tolerance:
                    flag = "below"
                else:
                    flag = "on"
            shares.append(Share(code, count, percent, target, difference, flag))
    return Distribution(
        rated=with_rating + counts[NOT_PROPOSED],
        with_rating=with_rating,
        shares=shares,
        targets_set=found.targets is not None,
        applies=applies,
        tolerance=found.tolerance,
        min_people=found.min_people,
    )


def _in_group(
    state: cycle.PersonState,
    unit_ref: str | None,
    department: str | None,
    hods: dict[str, str | None],
) -> bool:
    entry = state.entry
    if entry is None or not state.rated:
        return False
    if unit_ref is None and department is None:
        return True  # the leadership table: everyone, the ELT included
    if state.elt:
        return False  # the closed session (A-317)
    if unit_ref is not None and entry.unit_ref != unit_ref:
        return False
    return department is None or hods.get(state.person_ref) == department


def group_states(
    policy: AccessMapPolicy, year: int, unit_ref: str | None, department: str | None = None
) -> list[cycle.PersonState]:
    """Everyone rated in the group (a unit, one department of it, or everyone)."""
    hods = policy.hod_map()
    return [
        s
        for s in cycle.states(policy.session, year).values()
        if _in_group(s, unit_ref, department, hods)
    ]


def counts_of(states: list[cycle.PersonState], changes: dict[str, str] | None = None) -> Counter:
    counts: Counter = Counter()
    for state in states:
        code = (changes or {}).get(state.person_ref) or (
            state.current.code if state.current else NOT_PROPOSED
        )
        counts[code] += 1
    return counts


def rules_plain(value: Decimal) -> str:
    """A rule's figure as people write it: 20 for 20.00, 2.5 for 2.50."""
    return format(value.normalize(), "f")


# ---- the room ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Department:
    hod_ref: str
    people: int


@dataclass(frozen=True)
class Group:
    unit_ref: str | None  # None: everyone (the leadership table)
    people: int
    departments: list[Department]
    # An HOD who calibrates no wider sees their own department only (A-315).
    only_department: str | None = None


def groups(policy: AccessMapPolicy, actor: Actor, year: int) -> list[Group]:
    """The groups the actor calibrates: everyone for the Group CEO and the
    CPO (the leadership table); each unit for its unit CXO and its HRBP, with
    its departments (people who share an HOD, A-315); and an HOD's own
    department within its unit."""
    units = policy.calibration_units(actor)
    if not units:
        return []
    hods = policy.hod_map()
    states = cycle.states(policy.session, year)
    found: list[Group] = []
    if actor.roles & RATING_ELT_STEP_ALL:
        everyone = [s for s in states.values() if _in_group(s, None, None, hods)]
        found.append(Group(None, len(everyone), []))
    wide = (
        set(units)
        if actor.roles & RATING_ELT_STEP_ALL
        else policy.units_led(actor) | policy.hrbp_units(actor)
    )
    by_unit: dict[str, list[cycle.PersonState]] = {}
    for state in states.values():
        if state.entry is not None and _in_group(state, state.entry.unit_ref, None, hods):
            by_unit.setdefault(state.entry.unit_ref, []).append(state)
    me = actor.person_ref
    for unit_ref in sorted(by_unit):
        people = by_unit[unit_ref]
        if unit_ref in wide:
            heads = Counter(hods.get(s.person_ref) for s in people if hods.get(s.person_ref))
            found.append(
                Group(
                    unit_ref,
                    len(people),
                    [Department(ref, n) for ref, n in sorted(heads.items())],  # type: ignore[arg-type]
                )
            )
            continue
        mine = [s for s in people if hods.get(s.person_ref) == me]
        if mine:
            found.append(Group(unit_ref, len(mine), [Department(me, len(mine))], me))
    return found


def chosen_group(
    found: list[Group], unit_ref: str | None, department: str | None
) -> tuple[Group, str | None]:
    """The group asked for ("all" or a unit, and maybe a department), or the
    first; 404 for one the actor does not calibrate."""
    if not found:
        raise ProblemError(404, "not_found")
    if unit_ref is None:
        group = found[0]
    else:
        wanted = None if unit_ref == "all" else unit_ref
        group = next((g for g in found if g.unit_ref == wanted), None)  # type: ignore[assignment]
        if group is None:
            raise ProblemError(404, "not_found")
    if group.only_department is not None:
        if department not in (None, group.only_department):
            raise ProblemError(404, "not_found")
        return group, group.only_department
    if department is not None and department not in {d.hod_ref for d in group.departments}:
        raise ProblemError(404, "not_found")
    return group, department


@dataclass(frozen=True)
class Row:
    state: cycle.PersonState
    requested: str | None  # the newest code the manager or skip-level gave
    step: str | None  # where the actor would change it now; None: they may not


def requested_code(state: cycle.PersonState) -> str | None:
    asked = [v for v in state.versions if v.step in REQUESTED]
    return asked[-1].code if asked else None


def people(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    states: list[cycle.PersonState],
    code: str | None,
    page: str,
) -> list[Row]:
    """The people of the group, or those whose current rating is `code`
    (NOT_PROPOSED for those without one), each look logged; never the actor
    themselves, and never anyone through break-glass (A-19)."""
    rows = []
    board = cycle.Board(policy, year)
    for state in sorted(states, key=lambda s: s.person_ref):
        current = state.current.code if state.current else NOT_PROPOSED
        if (code is not None and current != code) or state.person_ref == actor.person_ref:
            continue
        allowed = reading.decision(policy, actor, state.person_ref, year)
        if not allowed.allowed or allowed.via_break_glass:
            continue
        reading.log_read(policy, actor, state.person_ref, year, allowed, page)
        rows.append(
            Row(state, requested_code(state), cycle.change_step(policy, actor, year, state, board))
        )
    return rows


def changeable(
    policy: AccessMapPolicy, actor: Actor, year: int, states: list[cycle.PersonState]
) -> dict[str, cycle.PersonState]:
    board = cycle.Board(policy, year)
    return {
        s.person_ref: s
        for s in states
        if s.person_ref != actor.person_ref
        and cycle.change_step(policy, actor, year, s, board) is not None
    }


def preview(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    states: list[cycle.PersonState],
    changes: dict[str, str],
    found: Curve,
) -> Distribution:
    """The group's distribution with changes not yet made; nothing is kept."""
    if len(changes) > MOST_CHANGES:
        raise ProblemError(422, "too_many", f"At most {MOST_CHANGES} changes at once.")
    may = changeable(policy, actor, year, states)
    errors = [
        FieldError(
            field=f"changes.{ref}",
            code="not_changeable",
            message="This rating is not in the group, or not yours to change.",
        )
        for ref in changes
        if ref not in may
    ]
    errors += [
        FieldError(field=f"changes.{ref}", code="code_unknown", message="Choose a rating.")
        for ref, code in changes.items()
        if code not in found.order
    ]
    if errors:
        raise ProblemError(422, "calibration_invalid", "Some changes need changing.", errors)
    return distribution(counts_of(states, changes), found)


@dataclass(frozen=True)
class Change:
    person_ref: str
    code: str
    reason: str
    reason_code: str | None = None


def save(policy: AccessMapPolicy, actor: Actor, year: int, changes: list[Change]) -> list:
    """Make every change, each with its reason code and comment, in the step
    the actor acts in, or none: the first refusal names its change and nothing
    is kept. The CPO's changes at the leadership table are proposals (A-314)."""
    from app.ratings import adjustments, service

    if not changes:
        raise ProblemError(422, "calibration_invalid", "There is no change to save.")
    if len(changes) > MOST_CHANGES:
        raise ProblemError(422, "too_many", f"At most {MOST_CHANGES} changes at once.")
    refs = [c.person_ref for c in changes]
    if len(set(refs)) != len(refs):
        raise ProblemError(422, "calibration_invalid", "Each person may be changed once.")
    versions = []
    for i, change in enumerate(changes):
        try:
            if Role.CPO in actor.roles and Role.GROUP_CEO not in actor.roles:
                state = cycle.state_of(policy.session, year, change.person_ref)
                if cycle.change_step(policy, actor, year, state) == "adjust":
                    versions.append(
                        adjustments.propose(
                            policy,
                            actor,
                            year=year,
                            person_ref=change.person_ref,
                            code=change.code,
                            reason_code=change.reason_code,
                            text=change.reason,
                        )
                    )
                    continue
            versions.append(
                service.give(
                    policy,
                    actor,
                    year=year,
                    person_ref=change.person_ref,
                    code=change.code,
                    reason=change.reason,
                    reason_code=change.reason_code,
                )
            )
        except ProblemError as refused:
            errors = [
                FieldError(field=f"changes.{i}.{e.field}", code=e.code, message=e.message)
                for e in refused.errors
            ] or [
                FieldError(
                    field=f"changes.{i}",
                    code=refused.code,
                    message=refused.detail or "This change could not be made.",
                )
            ]
            raise ProblemError(
                refused.status if refused.status != 404 else 422,
                "calibration_refused",
                "Nothing was saved: a change was refused.",
                errors,
            ) from None
    return versions
