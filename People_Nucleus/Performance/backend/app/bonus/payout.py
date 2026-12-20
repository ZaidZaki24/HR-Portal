"""Running the bonus over a snapshot (plan R3-3A; plain BRD section 9;
owner's answers A-201, A-209 to A-211).

Rewards runs the newest snapshot of a plan year:

- final: only once the pay gate opens (plan year approved, every published
  scorecard locked, ratings locked; A-160, A-189); each score is the
  scorecard's latest locked score version (JazzWorld after the underpin,
  A-209) and each rating the locked one.
- what-if: at any time, on the scores and ratings as they stand (a scorecard
  not locked yet counts at its standing score, if every line has one),
  marked what-if and never released (A-211).

Each eligible person becomes an engine calculation (`sti_payout`), which
keeps its inputs, rule versions, steps and output (A-163); the monthly
base it read from the pay record is among the inputs (D-H, year-end basic).
Anyone the calculation cannot run for is "stopped" with the reasons (a
missing or open scorecard, no rating, no target), never guessed. Not
eligible and waiting people are carried over from the snapshot. A pay hold
or an open rating dispute does not stop the calculation: it is shown as
not releasable when read (A-211; TST-20 *).

Plan R3-3C (A-247, A-249; Developer BRD 6.9 *): once the People Committee
has approved a final run, a change is a restatement, never another final
run. A restatement recalculates everyone over the snapshot and rule
versions of the run in force, through the pay gate, with the scores and
ratings as they now stand (a restated scorecard's newest score version, a
rating a dispute changed); each person keeps the monthly base, currency and
own target their result in force used. Each result records the payout
before and the difference; the original run is kept. A final or
restatement run waits for the People Committee.
"""

import uuid
from collections.abc import Callable
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.bonus import approval, changes, eligibility, pool_run
from app.bonus.models import RUN_MODES, StiResult, StiRun, StiSnapshot, StiSnapshotPerson
from app.pay import holds
from app.platform import audit
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.ratings import cycle, disputes
from app.reward import canonical, engine, gate, rules
from app.reward.calculators import sti_payout
from app.reward.models import Calculation
from app.scorecards import locks
from app.scorecards.models import Scorecard

SCORECARD_PARTS = sti_payout.SCORECARD_PARTS


def _score(session: Session, card: Scorecard | None, mode: str) -> Decimal | None:
    if card is None:
        return None
    found = locks.versions(session, card)
    if found:
        return found[0].final_score
    if mode == "what_if":
        try:
            return locks.standing(session, card).final
        except LookupError:
            return None
    return None


def scores_by_unit(session: Session, year: int, mode: str) -> Callable[[str], dict[str, Any]]:
    """Each part's score for a person in a unit (A-209): JazzWorld and VEON
    Group for everyone, the unit's own SBU or function scorecard."""
    cards = list(
        session.scalars(
            select(Scorecard).where(Scorecard.plan_year == year, Scorecard.status == "published")
        )
    )
    shared = {
        t: _score(session, next((c for c in cards if c.type == t), None), mode)
        for t in ("JW", "VEON_HQ")
    }
    own = {(c.type, c.owner_unit_ref): c for c in cards if c.owner_unit_ref}
    found: dict[str, dict[str, Any]] = {}

    def for_unit(unit_ref: str) -> dict[str, Any]:
        if unit_ref not in found:
            found[unit_ref] = shared | {
                t: _score(session, own.get((t, unit_ref)), mode) for t in ("SBU", "FUNCTION")
            }
        return found[unit_ref]

    return for_unit


def jw_score(session: Session, year: int, mode: str) -> Decimal | None:
    """The JazzWorld scorecard's score that funds the pool: its latest locked
    version after the underpin, or its standing score in a what-if (A-209)."""
    card = session.scalar(
        select(Scorecard).where(
            Scorecard.plan_year == year, Scorecard.status == "published", Scorecard.type == "JW"
        )
    )
    return _score(session, card, mode)


def ratings_of(session: Session, year: int, mode: str) -> dict[str, str | None]:
    """Each person's rating: the locked one for a final run (A-210)."""
    found: dict[str, str | None] = {}
    for ref, state in cycle.states(session, year).items():
        current = state.current
        locked = state.rating is not None and state.rating.status in ("locked", "acknowledged")
        usable = current is not None and (locked or mode == "what_if")
        found[ref] = current.code if usable else None  # type: ignore[union-attr]
    return found


def inputs_for(
    row: StiSnapshotPerson,
    *,
    year: int,
    currency: str,
    monthly_base: int,
    rating: str | None,
    own_target: Decimal | None,
    scores: Callable[[str], dict[str, Any]],
    mixes: rules.StiMix,
) -> dict[str, Any]:
    """The calculation's inputs; each segment carries only the scores its mix uses."""
    segments = []
    for seg in row.segments:
        if not seg["tier_code"] or seg["days"] <= 0:
            continue
        mix = mixes.row(seg["tier_code"], seg["unit_kind"] or "")
        parts = [p.component for p in mix.components] if mix else []
        unit_scores = scores(seg["unit_ref"])
        segments.append(
            {
                "starts_on": seg["starts_on"],
                "ends_on": seg["ends_on"],
                "days": seg["days"],
                "tier_code": seg["tier_code"],
                "target_tier_code": seg["target_tier_code"],
                "entity_ref": seg["entity_ref"],
                "unit_kind": seg["unit_kind"],
                "scores": {p: unit_scores.get(p) for p in parts if p in SCORECARD_PARTS},
            }
        )
    return {
        "days_in_year": eligibility.days_in_year(year),
        "currency": currency,
        "monthly_base_minor": monthly_base,
        "fte": row.fte,
        "rating": rating,
        "target_override_percent": own_target,
        "segments": segments,
    }


def run(policy: AccessMapPolicy, actor: Actor, *, year: int, mode: str) -> StiRun:
    session = policy.session
    if not eligibility.may_run(policy, actor):
        raise eligibility.refuse(policy, actor, "Rewards runs the bonus.")
    if mode not in RUN_MODES:
        raise ProblemError(
            422,
            "bonus_run_invalid",
            "Some answers need changing.",
            [FieldError(field="mode", code="mode_unknown", message="Choose final or what-if.")],
        )
    versions, loaded = eligibility.year_rules(session, year)
    snapshot = eligibility.newest(session, year)
    restated: StiRun | None = None
    before: dict[str, StiResult] = {}
    if mode == "final" and approval.approved_final(session, year) is not None:
        raise ProblemError(
            409,
            "bonus_approved",
            f"The People Committee has approved the {year} bonus: a change now is a restatement.",
        )
    if mode == "restatement":
        restated = approval.in_force(session, year)
        if restated is None:
            raise ProblemError(
                409,
                "nothing_to_restate",
                "A restatement recalculates the approved bonus, and the People Committee has "
                "approved none yet.",
            )
        # The same people and rules as the run in force; only scores and ratings move.
        snapshot = session.get(StiSnapshot, restated.snapshot_id)
        versions = dict(restated.rule_versions)
        loaded = engine.load_rules(session, year, versions)
        before = {
            r.person_ref: r
            for r in session.scalars(select(StiResult).where(StiResult.run_id == restated.id))
        }
    if snapshot is None:
        raise ProblemError(409, "no_snapshot", "Take the eligibility snapshot first.")
    if mode != "what_if":
        found = gate.check(session, year)
        if not found.ready:
            raise ProblemError(
                409,
                "pay_gate_closed",
                "Nothing about pay is calculated until ratings and scorecard results are locked.",
                [FieldError(field=c.name, code=c.reason, message=c.message) for c in found.closed],
            )
    directory = get_people_directory()
    # A restatement reads as a final run: locked scores, locked ratings.
    reads_as = "what_if" if mode == "what_if" else "final"
    scores = scores_by_unit(session, year, reads_as)
    ratings = ratings_of(session, year, reads_as)
    number = (
        session.scalar(select(func.max(StiRun.run_no)).where(StiRun.plan_year == year)) or 0
    ) + 1
    the_run = StiRun(
        plan_year=year,
        run_no=number,
        mode=mode,
        restates_run_id=restated.id if restated else None,
        snapshot_id=snapshot.id,
        rule_versions=versions,
        people=0,
        calculated=0,
        stopped=0,
        run_by=actor.person_ref,
    )
    results: list[StiResult] = []
    # Everyone eligible with a pay record is in the pool, whether or not their
    # own payout can be calculated (plan R3-3B, A-228).
    pool_people: dict[str, list[dict[str, Any]]] = {}
    for ref, row in sorted(eligibility.people_of(session, snapshot).items()):
        result_id = uuid.uuid4()
        if row.status != "eligible":
            results.append(
                StiResult(id=result_id, person_ref=ref, status=row.status, reasons=row.reasons)
            )
            continue
        kept = _inputs_in_force(session, before.get(ref))
        if kept is not None:
            currency, monthly_base, own_target = kept
        else:
            record = directory.pay_record(ref)
            if record is None:
                results.append(
                    StiResult(
                        id=result_id, person_ref=ref, status="stopped", reasons=["no_pay_record"]
                    )
                )
                continue
            currency, monthly_base = record.currency, record.monthly_base
            own_target = changes.own_target(session, year, ref)
        pool_people.setdefault(currency, []).append(
            pool_run.person_input(row, monthly_base=monthly_base, own_target=own_target)
        )
        given = inputs_for(
            row,
            year=year,
            currency=currency,
            monthly_base=monthly_base,
            rating=ratings.get(ref),
            own_target=own_target,
            scores=scores,
            mixes=loaded["sti_mix"],
        )
        left = sti_payout.problems(canonical.plain(given), loaded)
        if left:
            results.append(StiResult(id=result_id, person_ref=ref, status="stopped", reasons=left))
            continue
        calculation = engine.run(
            session,
            sti_payout.KIND,
            given,
            rule_versions=versions,
            plan_year=year,
            mode=reads_as,
            subject_type="sti_result",
            subject_id=str(result_id),
            by=actor.person_ref,
        )
        output = calculation.output
        results.append(
            StiResult(
                id=result_id,
                person_ref=ref,
                status="calculated",
                reasons=[],
                calculation_id=calculation.id,
                currency=output["currency"],
                salaries=Decimal(output["salaries"]),
                payout_minor=output["payout_minor"],
            )
        )
    if restated is not None:
        for result in results:
            previous = before.get(result.person_ref)
            result.previous_minor = previous.payout_minor if previous else None
            result.difference_minor = (result.payout_minor or 0) - (result.previous_minor or 0)
    # A run's counts are written once, with the run (rows are never updated).
    the_run.people = len(results)
    the_run.calculated = sum(1 for r in results if r.status == "calculated")
    the_run.stopped = sum(1 for r in results if r.status == "stopped")
    session.add(the_run)
    session.flush()
    for result in results:
        result.run_id = the_run.id
        session.add(result)
    session.flush()
    pools = pool_run.write(
        session,
        the_run=the_run,
        year=year,
        days_in_year=eligibility.days_in_year(year),
        versions=versions,
        people=pool_people,
        results=results,
        jw_score=jw_score(session, year, reads_as),
        by=actor.person_ref,
    )
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="sti_run",
        subject_id=str(the_run.id),
        reason=None,
        detail={
            "plan_year": year,
            "run_no": number,
            "mode": mode,
            "restates_run_no": restated.run_no if restated else None,
            "snapshot_no": snapshot.snapshot_no,
            "people": the_run.people,
            "calculated": the_run.calculated,
            "stopped": the_run.stopped,
            "pools": {
                p.currency: {
                    "pool_at_target_minor": p.pool_at_target_minor,
                    "funded_minor": p.funded_minor,
                    "utilised_minor": p.utilised_minor,
                }
                for p in pools
            },
        },
    )
    approval.tell_committee(policy, the_run)
    return the_run


def _inputs_in_force(
    session: Session, result: StiResult | None
) -> tuple[str, int, Decimal | None] | None:
    """A restatement keeps what the person's result in force was worked out
    on: currency, monthly base and own target (A-249)."""
    if result is None or result.calculation_id is None:
        return None
    calculation = session.get(Calculation, result.calculation_id)
    if calculation is None:
        return None
    given = calculation.inputs
    target = given.get("target_override_percent")
    return (
        given["currency"],
        int(given["monthly_base_minor"]),
        None if target is None else Decimal(str(target)),
    )


def release_blocks(session: Session, year: int, person_ref: str) -> list[str]:
    """What keeps a calculated bonus from release (A-211): a pay hold on the
    bonus (TST-20 *), an open rating dispute (A-197)."""
    found = []
    if holds.is_held(session, person_ref, "bonus"):
        found.append("pay_hold")
    if disputes.is_open(session, year, person_ref):
        found.append("rating_dispute")
    return found
