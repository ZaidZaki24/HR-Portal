"""The pool a run writes with itself (plan R3-3B; plain BRD section 9; Developer
BRD 6.6 *; owner's answers A-228, A-229).

Every run of the bonus, final or what-if, works out the pool it draws from,
one engine calculation (`sti_pool`) for each currency present among the
eligible people (PKR and USD stay apart), and keeps the figures beside the
run (`sti_pool`). The calculation holds every person's target inputs, the
rule versions and the steps, so the pool replays like a payout does (A-163).

Everyone eligible with a pay record is in the pool, whether or not their own
payout could be calculated and whatever their rating: the pool is "everyone's
target × the JazzWorld score". Utilised is the sum of the run's calculated
payouts in that currency.

Kept apart from `payout` so the run can call it and the pool's reading and
decisions (`pool`) can read the run, without either importing the other.
"""

from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from app.bonus import changes, eligibility
from app.bonus.models import StiPool, StiResult, StiRun, StiSnapshot, StiSnapshotPerson
from app.platform.people_source import get_people_directory
from app.reward import engine
from app.reward.calculators import sti_pool

# The rule kinds the pool reads, of the versions the run read (A-163).
RULE_KINDS = ("sti_tiers", "rounding")


def population(
    session: Session, year: int, snapshot: StiSnapshot
) -> dict[str, list[dict[str, Any]]]:
    """The eligible people of a snapshot with a pay record, as the pool's
    inputs, by currency: what the projection and the accrual start from."""
    directory = get_people_directory()
    found: dict[str, list[dict[str, Any]]] = {}
    for ref, row in sorted(eligibility.people_of(session, snapshot).items()):
        if row.status != "eligible":
            continue
        record = directory.pay_record(ref)
        if record is None:
            continue
        found.setdefault(record.currency, []).append(
            person_input(
                row,
                monthly_base=record.monthly_base,
                own_target=changes.own_target(session, year, ref),
            )
        )
    return found


def person_input(
    row: StiSnapshotPerson, *, monthly_base: int, own_target: Decimal | None
) -> dict[str, Any]:
    """One eligible person's part of the pool calculation's inputs: the days,
    tier and target of each segment, as the payout reads them (no scores)."""
    return {
        "fte": row.fte,
        "monthly_base_minor": monthly_base,
        "target_override_percent": own_target,
        "segments": [
            {
                "starts_on": seg["starts_on"],
                "ends_on": seg["ends_on"],
                "days": seg["days"],
                "tier_code": seg["tier_code"],
                "target_tier_code": seg["target_tier_code"],
                "entity_ref": seg["entity_ref"],
            }
            for seg in row.segments
            if seg["tier_code"] and seg["days"] > 0
        ],
    }


def write(
    session: Session,
    *,
    the_run: StiRun,
    year: int,
    days_in_year: int,
    versions: dict[str, int],
    people: dict[str, list[dict[str, Any]]],
    results: list[StiResult],
    jw_score: Decimal | None,
    by: str,
) -> list[StiPool]:
    """Work out and keep the run's pool for each currency. The run must have
    been flushed (its id is the calculations' subject)."""
    pools: list[StiPool] = []
    for currency in sorted(people):
        paid = [r for r in results if r.status == "calculated" and r.currency == currency]
        utilised = sum(r.payout_minor or 0 for r in paid)
        given = {
            "days_in_year": days_in_year,
            "currency": currency,
            "jw_score_percent": jw_score,
            "utilised_minor": utilised,
            "calculated": len(paid),
            "people": people[currency],
        }
        calculation = engine.run(
            session,
            sti_pool.KIND,
            given,
            rule_versions={k: versions[k] for k in RULE_KINDS},
            plan_year=year,
            # A restatement is a final calculation (A-249).
            mode="what_if" if the_run.mode == "what_if" else "final",
            subject_type="sti_pool",
            subject_id=f"{the_run.id}:{currency}",
            by=by,
        )
        out = calculation.output
        pool = StiPool(
            run_id=the_run.id,
            currency=currency,
            calculation_id=calculation.id,
            people=out["people"],
            without_target=out["without_target"],
            calculated=len(paid),
            pool_at_target_minor=out["pool_at_target_minor"],
            jw_score_percent=None
            if out["jw_score_percent"] is None
            else Decimal(out["jw_score_percent"]),
            funded_minor=out["funded_minor"],
            utilised_minor=utilised,
        )
        session.add(pool)
        pools.append(pool)
    session.flush()
    return pools
