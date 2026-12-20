"""Reading ratings as section 12 lets each person see them (plan R3-2A; plain
BRD section 12: "Every time anyone other than the person themselves looks at
a rating ... it is logged: who, what, when and why").

- Who sees whose: `AccessMapPolicy`'s P3 rules (R3-1B), never filtered
  anywhere else. The person sees their own only after the CPO's ratings
  release date, whatever their role; a proposal never before (A-194, A-317).
- Every look by anyone else is written to the audit log with the rule that
  allowed it in words and the screen or channel it was for, once per
  viewer, person and page per request (as pay, A-180); a look under
  break-glass is logged against the grant instead.

Screens and the voice assistant read through this module.
"""

from dataclasses import dataclass

from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Decision, Resource
from app.platform.access_policy import COMMIT_READS, KIND_RATING, AccessMapPolicy
from app.platform.problems import ProblemError
from app.ratings import cycle

_LOGGED = "rating_reads_logged"

RULE_WORDS = {
    "rating_all": "Section 12: sees everyone's rating",
    "rating_hrbp_unit": "HRBP of the person's unit",
    "rating_unit_cxo_unit": "Unit CXO of the person's unit",
    "rating_hod_department": "Head of the person's department",
    "rating_line": "In their line",
    "rating_people_committee_named_elt": "People Committee: ELT named",
    "rating_own_after_release": "Their own, after release",
}


def resource(person_ref: str, year: int) -> Resource:
    return Resource(
        DataClass.RATINGS,
        subject_person_ref=person_ref,
        unit_ref=None,
        kind=KIND_RATING,
        plan_year=year,
    )


def decision(policy: AccessMapPolicy, actor: Actor, person_ref: str, year: int) -> Decision:
    return policy.check(actor, Action.READ, resource(person_ref, year))


def log_read(
    policy: AccessMapPolicy,
    actor: Actor,
    person_ref: str,
    year: int,
    allowed: Decision,
    page: str,
) -> None:
    if person_ref == actor.person_ref or allowed.via_break_glass:
        return
    session = policy.session
    logged: set[tuple[str, str, int, str]] = session.info.setdefault(_LOGGED, set())
    look = (actor.person_ref, person_ref, year, page)
    if look in logged:
        return
    logged.add(look)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="read",
        subject_type="rating",
        subject_id=person_ref,
        reason=RULE_WORDS.get(allowed.reason, allowed.reason),
        detail={"rule": allowed.reason, "page": page, "plan_year": year},
    )
    session.info[COMMIT_READS] = True


@dataclass(frozen=True)
class Row:
    state: cycle.PersonState
    rule: str


def people(policy: AccessMapPolicy, actor: Actor, year: int, page: str) -> list[Row]:
    """Everyone with a manager whose rating of the year the actor may see,
    other than themselves; break-glass never adds anyone to a list (A-19).
    Each look is logged."""
    seen = policy.visible(actor, DataClass.RATINGS)
    refs = policy.people_in(seen) - {actor.person_ref}
    rows: list[Row] = []
    for ref, state in sorted(cycle.states(policy.session, year, refs).items()):
        if state.entry is None or state.entry.manager_ref is None:
            continue
        allowed = decision(policy, actor, ref, year)
        if not allowed.allowed or allowed.via_break_glass:
            continue
        log_read(policy, actor, ref, year, allowed, page)
        rows.append(Row(state, allowed.reason))
    return rows


def one(
    policy: AccessMapPolicy, actor: Actor, person_ref: str, year: int, page: str
) -> tuple[cycle.PersonState, Decision]:
    """One person's rating of the year; 404 unless the actor may see it."""
    cycle.plan_year_row(policy.session, year)
    allowed = decision(policy, actor, person_ref, year)
    if not allowed.allowed:
        raise ProblemError(404, "not_found")
    state = cycle.state_of(policy.session, year, person_ref)
    if state.entry is None and state.rating is None:
        raise ProblemError(404, "not_found")
    log_read(policy, actor, person_ref, year, allowed, page)
    return state, allowed
