"""Reading the bonus pool, the CPO's decision on what remains, and the live
cost of ratings (plan R3-3B; plain BRD sections 5, 9 and 12; Developer BRD 6.6
and STI-07 *; owner's answers A-228 to A-231).

- Who reads the pool's totals: Rewards, the Group CEO and the CPO (every run,
  final or what-if), the People Committee and Finance (the newest final run
  only; "pool totals only", section 12). Nobody else: a 404, not a refusal, so
  the pool's existence is not told (as the bonus runs).
- What remains of a final run's pool is the CPO's to decide (Developer BRD
  6.6 *: "the engine never auto-distributes the remainder"). The decision is a
  record of who decided what, when and why, with the amount it was about; it
  moves no money. A newer decision for the same run and currency replaces the
  standing one and the earlier ones stay as history.
- The live cost of ratings (for the calibration room, plan R3-2B): what the
  bonus would cost with some people's ratings changed, against the ratings as
  they stand, worked out by the payout's own pure calculator on what-if
  scores. Nothing is kept: it is an estimate while ratings move, never a pay
  number. A unit's CXO or HRBP sees their unit's cost (section 5, unit
  calibration), the all-seeing roles any unit or everyone's.

The pool itself is written by the run (`pool_run`).
"""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bonus import changes, eligibility, payout, reading
from app.bonus.models import REASON_MAX, StiPool, StiPoolDecision, StiRun
from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import (
    KIND_POOL_DECISION,
    KIND_POOL_PROJECTION,
    KIND_POOL_TOTALS,
    AccessMapPolicy,
)
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.reward import canonical, plan_years
from app.reward.calculators import sti_payout


def totals_resource(unit_ref: str | None = None) -> Resource:
    return Resource(
        DataClass.PAY, subject_person_ref=None, unit_ref=unit_ref, kind=KIND_POOL_TOTALS
    )


def decision_resource() -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=KIND_POOL_DECISION)


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, totals_resource()).allowed


def may_decide(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, decision_resource()).allowed


def has_something_to_see(policy: AccessMapPolicy, actor: Actor) -> bool:
    """Whether the pool's totals, or the projection and accrual that go with
    them, are theirs to read: a reason to show the Bonus tab to Finance, the
    People Committee and the CFO, who see no one's own bonus. Access only: it
    reads no forecast."""
    projection = Resource(
        DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=KIND_POOL_PROJECTION
    )
    return may_read(policy, actor) or policy.check(actor, Action.READ, projection).allowed


def _refuse(policy: AccessMapPolicy, actor: Actor, message: str) -> ProblemError:
    """403 for someone who reads the pool; 404 for anyone else."""
    if may_read(policy, actor):
        return ProblemError(403, "forbidden", message)
    return ProblemError(404, "not_found")


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        "bonus_pool_invalid",
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _text(value: str | None, field: str, what: str) -> str:
    found = (value or "").strip()
    if not found:
        raise _invalid(field, f"{field}_required", f"Give {what}.")
    if len(found) > REASON_MAX:
        raise _invalid(field, "too_long", f"At most {REASON_MAX} characters.")
    return found


# ---- reading ---------------------------------------------------------------------------


@dataclass
class CurrencyPool:
    pool: StiPool
    # The standing decision about what remains of this run's pool, if any.
    decision: StiPoolDecision | None

    @property
    def remaining_minor(self) -> int | None:
        if self.pool.funded_minor is None:
            return None
        return self.pool.funded_minor - self.pool.utilised_minor


@dataclass
class PoolView:
    year: int
    run: StiRun | None
    pools: list[CurrencyPool]
    # Every decision of the year, newest first.
    decisions: list[StiPoolDecision]


def decisions_of(session: Session, year: int) -> list[StiPoolDecision]:
    return list(
        session.scalars(
            select(StiPoolDecision)
            .where(StiPoolDecision.plan_year == year)
            .order_by(StiPoolDecision.decided_at.desc())
        )
    )


def view(policy: AccessMapPolicy, actor: Actor, year: int, number: int | None) -> PoolView:
    """The pool of the run this person may see: the one they ask for (an
    all-seeing reader), else the newest final run for Finance and the People
    Committee."""
    session = policy.session
    if plan_years.find(session, year) is None or not may_read(policy, actor):
        raise ProblemError(404, "not_found")
    run = reading.shown_run(policy, actor, year, number)
    decisions = decisions_of(session, year)
    if run is None:
        return PoolView(year, None, [], decisions)
    rows = session.scalars(
        select(StiPool).where(StiPool.run_id == run.id).order_by(StiPool.currency)
    )
    standing: dict[str, StiPoolDecision] = {}
    for d in decisions:  # newest first
        if d.run_id == run.id and d.currency not in standing:
            standing[d.currency] = d
    pools = [CurrencyPool(p, standing.get(p.currency)) for p in rows]
    return PoolView(year, run, pools, decisions)


# ---- the CPO's decision on what remains ----------------------------------------------


def final_run(session: Session, year: int) -> StiRun | None:
    return next((r for r in reading.runs(session, year) if r.mode == "final"), None)


def decide(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    currency: str,
    decision: str,
    reason: str,
) -> StiPoolDecision:
    """The CPO records what is to be done with what remains of the newest
    final run's pool in a currency (A-231)."""
    session = policy.session
    if plan_years.find(session, year) is None:
        raise ProblemError(404, "not_found")
    if not may_decide(policy, actor):
        raise _refuse(policy, actor, "The CPO decides what remains of the pool.")
    what = _text(decision, "decision", "what is decided")
    why = _text(reason, "reason", "a reason")
    run = final_run(session, year)
    if run is None:
        raise ProblemError(
            409, "no_final_run", "The pool is decided once the bonus has a final run."
        )
    pool = session.scalar(
        select(StiPool).where(StiPool.run_id == run.id, StiPool.currency == currency)
    )
    if pool is None:
        raise _invalid(
            "currency", "currency_unknown", "The final run has no pool in that currency."
        )
    if pool.funded_minor is None:
        raise ProblemError(409, "pool_not_funded", "The pool has no JazzWorld score yet.")
    remaining = pool.funded_minor - pool.utilised_minor
    if remaining == 0:
        raise ProblemError(409, "nothing_remains", "Nothing remains of this pool.")
    row = StiPoolDecision(
        plan_year=year,
        run_id=run.id,
        currency=currency,
        remaining_minor=remaining,
        decision=what,
        reason=why,
        decided_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="sti_pool_decision",
        subject_id=str(row.id),
        reason=why,
        detail={
            "plan_year": year,
            "run_no": run.run_no,
            "currency": currency,
            "remaining_minor": remaining,
        },
    )
    return row


# ---- the live cost of ratings ---------------------------------------------------------


@dataclass
class CostRow:
    currency: str
    as_it_stands_minor: int
    with_changes_minor: int
    people: int  # people counted in the two totals
    changed: int  # of them, those whose rating the changes move
    unavailable: int  # eligible, but no payout can be worked out (no rating, no score)


def _may_cost(
    policy: AccessMapPolicy,
    actor: Actor,
    unit_ref: str | None,
    department: str | None,
    members: set[str] | None,
) -> bool:
    """Whoever reads the pool's totals for the scope asked; an HOD their own
    department's (A-315), and never another's."""
    if department is None:
        return policy.check(actor, Action.READ, totals_resource(unit_ref)).allowed
    if not members:
        return False
    if department == actor.person_ref:
        return True
    units = {e.unit_ref for e in (policy.entry(ref) for ref in members) if e is not None}
    if unit_ref is not None:
        units = {unit_ref}
    return all(policy.check(actor, Action.READ, totals_resource(u)).allowed for u in units)


def cost_of_ratings(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    ratings: dict[str, str],
    unit_ref: str | None = None,
    department: str | None = None,
) -> tuple[list[CostRow], int]:
    """(the cost by currency, how many named people are not in the bonus).

    `ratings` maps a person to the rating they would have. The bonus with the
    ratings as they stand and with those changes, on what-if scores, over the
    newest eligibility snapshot; `unit_ref` limits it to a unit's people,
    `department` (its HOD) to a department's (A-315). An HOD asks for their
    own department's total only (Calibration Authority Matrix section 6)."""
    session = policy.session
    if plan_years.find(session, year) is None:
        raise ProblemError(404, "not_found")
    members = policy.department_of(department) if department is not None else None
    if not _may_cost(policy, actor, unit_ref, department, members):
        raise _refuse(policy, actor, "You do not see this pool's cost.")
    _versions, loaded = eligibility.year_rules(session, year)
    snapshot = eligibility.newest(session, year)
    if snapshot is None:
        raise ProblemError(409, "no_snapshot", "Take the eligibility snapshot first.")
    scale = loaded["rating_scale"]
    for person, code in ratings.items():
        if scale.row(code) is None:
            raise _invalid(f"ratings.{person}", "rating_unknown", "Choose EE, ME, NI or U.")
    scores = payout.scores_by_unit(session, year, "what_if")
    standing = payout.ratings_of(session, year, "what_if")
    directory = get_people_directory()
    eligible = {
        ref: row
        for ref, row in eligibility.people_of(session, snapshot).items()
        if row.status == "eligible"
    }

    def in_unit(ref: str) -> bool:
        entry = policy.entry(ref)
        if members is not None and ref not in members:
            return False
        return unit_ref is None or (entry is not None and entry.unit_ref == unit_ref)

    in_pool = {ref for ref in eligible if in_unit(ref)}
    totals: dict[str, CostRow] = {}
    for ref in sorted(in_pool):
        record = directory.pay_record(ref)
        if record is None:
            continue
        own = changes.own_target(session, year, ref)

        def pay(rating: str | None, ref: str = ref, record=record, own=own) -> int | None:
            given = payout.inputs_for(
                eligible[ref],
                year=year,
                currency=record.currency,
                monthly_base=record.monthly_base,
                rating=rating,
                own_target=own,
                scores=scores,
                mixes=loaded["sti_mix"],
            )
            plain = canonical.plain(given)
            if sti_payout.problems(plain, loaded):
                return None
            return sti_payout.compute(plain, loaded)[1]["payout_minor"]

        now_rating = standing.get(ref)
        new_rating = ratings.get(ref, now_rating)
        now = pay(now_rating)
        then = now if new_rating == now_rating else pay(new_rating)
        row = totals.setdefault(record.currency, CostRow(record.currency, 0, 0, 0, 0, 0))
        if now is None or then is None:
            row.unavailable += 1
            continue
        row.as_it_stands_minor += now
        row.with_changes_minor += then
        row.people += 1
        row.changed += 1 if new_rating != now_rating else 0
    outside = sum(1 for ref in ratings if ref not in in_pool)
    return [totals[c] for c in sorted(totals)], outside
