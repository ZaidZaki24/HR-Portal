"""A made-up year ready for committee packs, for trying plan R3-5C locally
(`python -m app.platform.stand_in try-packs PLAN_YEAR`). Development only, on
the made-up organisation: the salaries, the benchmark, the scores and the
ratings are made up.

- The year with its pay gate open and a final merit matrix build, as
  `try-salary-review` sets it up (refused for a year that already has
  scorecards or ratings it did not make).
- The CPO (P002) approves, for each budget of that build, the first option
  that spends it within 0.1% and keeps the matrix's order.
- Unless the People Committee has approved a bonus already: Rewards' made-up
  head (P032) takes the eligibility snapshot and runs the final bonus, and
  Shazia Karim (P060, People Committee) approves it.

The pay review desk stays unopened, so the total-compensation section shows
the bonus only and says it is not final. Then open Pay > Committee packs as
Sadia Javed (P032, Rewards) or Bilal Siddiqui (P002, CPO) to make a pack;
the Group CEO (P001) reads every pack, Shazia Karim (P060) the People
Committee's own; Asad Kazmi (P040, Finance) sees none.
"""

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.bonus import approval, eligibility, payout
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.stand_in import salary_review_try
from app.salary_review import builds

REWARDS_HEAD = salary_review_try.REWARDS_HEAD  # P032
CPO = "P002"
PEOPLE_COMMITTEE_MEMBER = "P060"
REASON = "Made-up approval for trying committee packs (try-packs)."


@dataclass(frozen=True)
class Tried:
    build_no: int
    options_approved: int
    budgets: int
    bonus_run_no: int
    bonus_run_made: bool  # False: the People Committee had approved one already


def _actor(policy: AccessMapPolicy, ref: str) -> Actor:
    return Actor(ref, policy.roles_of(ref))


def load(session: Session, year: int) -> Tried:
    tried = salary_review_try.load(session, year)
    policy = AccessMapPolicy(session)
    cpo = _actor(policy, CPO)
    newest = builds.newest_final(session, year)
    if newest is None:  # try-salary-review makes one
        raise RuntimeError(f"plan year {year} has no final merit matrix build")
    budgets: dict[tuple[str, str], list] = {}
    for matrix in builds.matrices_of(session, newest):
        budgets.setdefault((matrix.entity_ref, matrix.currency), []).append(matrix)
    approved = 0
    for options in budgets.values():
        for matrix in options:  # A, B, C
            checks = builds.calculation_of(session, matrix).output["checks"]
            if (
                matrix.within_tolerance
                and not matrix.problems
                and checks["rating_order"]
                and checks["cr_order"]
            ):
                builds.approve(policy, cpo, year=year, matrix_id=matrix.id, reason=REASON)
                approved += 1
                break
    made = False
    run = approval.in_force(session, year)
    if run is None:
        rewards = _actor(policy, REWARDS_HEAD)
        eligibility.take(policy, rewards, year=year)
        run = payout.run(policy, rewards, year=year, mode="final")
        approval.decide(
            policy,
            _actor(policy, PEOPLE_COMMITTEE_MEMBER),
            year=year,
            run_no=run.run_no,
            decision="approved",
            reason=REASON,
        )
        made = True
    return Tried(tried.build_no, approved, len(budgets), run.run_no, made)
