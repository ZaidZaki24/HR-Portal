"""Reading the bonus, as section 12 lets each person see it (plan R3-3A;
owner's answers A-201, A-211, A-212).

- Rewards, the CPO and the Group CEO see every run, final and what-if, and
  the snapshot; any run may be opened by its number.
- Everyone else sees the newest final run, or the newest snapshot until
  there is one, and only the people whose pay record they may read (the HRBP
  their unit, the unit CXO their unit, the line manager during the
  salary-review window, the People Committee the ELT by name, the person
  their own after the CPO's pay release date; A-178 to A-186). What-if
  results are for Rewards, the CPO and the Group CEO only.
- Every look at someone else's bonus is logged as a look at their pay
  record, with the rule that allowed it (A-180).
- What keeps a result from release (a pay hold, an open dispute) is shown
  only to Rewards, the CPO and the Group CEO: the person is not told of a
  hold (A-184).
- Plan R3-3C (A-247, A-248): once the People Committee approves a run, the
  run in force (the approved final run or a restatement of it) is what
  everyone else sees. One's own result shows only from an approved run and
  only while nothing keeps it from release, as the letter.

Screens and the voice assistant read through here (A-212).
"""

from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bonus import approval, changes, eligibility, payout
from app.bonus.models import StiResult, StiRun, StiSnapshot, StiSnapshotPerson
from app.pay import records
from app.platform.access import Actor, DataClass
from app.platform.access_policy import (
    KIND_BONUS_EXCEPTION,
    KIND_BONUS_LEAVER,
    KIND_BONUS_TARGET,
    AccessMapPolicy,
)
from app.platform.problems import ProblemError
from app.reward.models import Calculation

# The words for each reason code, as screens and Alex say them.
REASON_WORDS = {
    "no_tier_group_ceo": "No bonus tier for the Group CEO (A-204)",
    "no_tier": "Their grade is in no bonus tier",
    "no_days": "No days in the year count",
    "on_commission": "On the sales-commission list for every quarter they worked",
    "joined_after_cutoff": "Joined after the cut-off",
    "leaver_not_paid": "Left; leavers get no bonus this year",
    "resigned": "Resigned",
    "leaver_unmarked": "Left; waiting for the HRBP to mark good leaver or resigned",
    "excluded_by_hrbp": "Left out by the HRBP",
    "included_by_hrbp": "Brought in by the HRBP",
    "no_pay_record": "No pay record",
    "no_rating": "No rating yet",
    "no_target": "No bonus target for their tier",
    "no_mix": "No bonus mix for their tier and unit",
    "ni_amount_missing": "No NI amount for their tier",
    "score_missing:JW": "The JazzWorld scorecard has no score yet",
    "score_missing:SBU": "Their unit's scorecard has no score yet",
    "score_missing:FUNCTION": "Their function's scorecard has no score yet",
    "score_missing:VEON_HQ": "The VEON Group scorecard has no score yet",
    "pay_hold": "A pay hold stops its release",
    "rating_dispute": "An open rating dispute stops its release",
}

# What a run is, in the People Committee's terms (A-247).
RUN_STATE_WORDS = {
    "approved": "Approved by the People Committee",
    "rejected": "Rejected by the People Committee",
    "awaiting": "Waiting for the People Committee",
    "replaced": "Replaced by a newer run",
}


def words(code: str) -> str:
    return REASON_WORDS.get(code, code)


def runs(session: Session, year: int) -> list[StiRun]:
    """The year's runs, newest first."""
    return list(
        session.scalars(
            select(StiRun).where(StiRun.plan_year == year).order_by(StiRun.run_no.desc())
        )
    )


def run_by_number(session: Session, year: int, number: int) -> StiRun | None:
    return session.scalar(select(StiRun).where(StiRun.plan_year == year, StiRun.run_no == number))


def _results(session: Session, run: StiRun) -> dict[str, StiResult]:
    return {
        r.person_ref: r
        for r in session.scalars(select(StiResult).where(StiResult.run_id == run.id))
    }


@dataclass
class Row:
    person_ref: str
    seen_as: str
    eligibility: StiSnapshotPerson | None
    result: StiResult | None
    blocks: list[str] = field(default_factory=list)


@dataclass
class View:
    year: int
    sees_runs: bool
    snapshot: StiSnapshot | None
    shown: StiRun | None
    rows: list[Row]


def shown_run(
    policy: AccessMapPolicy, actor: Actor, year: int, number: int | None
) -> StiRun | None:
    session = policy.session
    if eligibility.may_read_runs(policy, actor):
        if number is not None:
            found = run_by_number(session, year, number)
            if found is None:
                raise ProblemError(404, "not_found")
            return found
        found_runs = runs(session, year)
        return found_runs[0] if found_runs else None
    if number is not None:
        found = run_by_number(session, year, number)
        if found is None or found.mode == "what_if":
            raise ProblemError(404, "not_found")
        return found
    # The run in force once approved (A-247); until then the newest final run.
    return approval.in_force(session, year) or next(
        (r for r in runs(session, year) if r.mode == "final"), None
    )


def view(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    *,
    page: str,
    number: int | None = None,
    only: set[str] | None = None,
) -> View:
    """The rows this person may see, each look logged once per page."""
    session = policy.session
    sees_runs = eligibility.may_read_runs(policy, actor)
    run = shown_run(policy, actor, year, number)
    snapshot = (
        session.get(StiSnapshot, run.snapshot_id) if run else eligibility.newest(session, year)
    )
    people = eligibility.people_of(session, snapshot) if snapshot else {}
    results = _results(session, run) if run else {}
    # One's own result: only from an approved run, and not while it is kept back.
    own_approved = run is not None and approval.state_of(session, run) == "approved"
    rows: list[Row] = []
    for ref in sorted(set(people) | set(results)):
        if only is not None and ref not in only:
            continue
        allowed = records.decision(policy, actor, ref, year)  # that year's release (A-179)
        if not allowed.allowed:
            continue
        records.log_read(policy, actor, ref, allowed, page)
        result = results.get(ref)
        if (
            ref == actor.person_ref
            and not sees_runs
            and result is not None
            and (not own_approved or payout.release_blocks(session, year, ref))
        ):
            result = None
        row = Row(
            ref,
            records.RULE_WORDS.get(allowed.reason, allowed.reason),
            people.get(ref),
            result,
        )
        if sees_runs and row.result is not None and row.result.status == "calculated":
            row.blocks = payout.release_blocks(session, year, ref)
        rows.append(row)
    return View(year, sees_runs, snapshot if (sees_runs or rows) else None, run, rows)


def calculation_of(session: Session, result: StiResult | None) -> Calculation | None:
    if result is None or result.calculation_id is None:
        return None
    return session.get(Calculation, result.calculation_id)


@dataclass(frozen=True)
class Abilities:
    set_exception: bool
    mark_leaver: bool
    set_target: bool


def abilities(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> Abilities:
    return Abilities(
        set_exception=changes.may(policy, actor, KIND_BONUS_EXCEPTION, person_ref),
        mark_leaver=changes.may(policy, actor, KIND_BONUS_LEAVER, person_ref)
        and changes.is_leaver(person_ref),
        set_target=changes.may(policy, actor, KIND_BONUS_TARGET, person_ref),
    )


def tab_shown(policy: AccessMapPolicy, actor: Actor) -> bool:
    """Whether the Bonus tab has anything for this person: the runs, or
    anyone's pay record (their own included)."""
    if eligibility.may_read_runs(policy, actor):
        return True
    visible = policy.visible(actor, DataClass.PAY)
    return visible.everyone or bool(visible.person_refs) or bool(visible.unit_refs)
