"""A made-up year with a final merit matrix build, for trying plans R3-4A and
R3-4C locally (`python -m app.platform.stand_in try-salary-review PLAN_YEAR`).
Development only, on the made-up organisation: the salaries, the benchmark,
the scores and the ratings are made up.

- The year with its pay gate open, as `try-bonus` sets it up (refused for a
  year that already has scorecards or ratings it did not make).
- A market benchmark in force, as `load-pay-data` loads it, if none is or
  the one in force has a rate for nobody's job and grade.
- A final build with A-241's default options, as Rewards' made-up head
  (P032), through the same service as the Salary review tab.

Run again, it adds another final build (the newest is the one the CPO
approves). Then open Pay > Salary review as P032 (Rewards) or Bilal Siddiqui
(P002, CPO) to see the options and the Increment Agent's comparison.
"""

from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.pay import release
from app.paydata import service as paydata
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.stand_in import bonus_try, pay_data
from app.salary_review import builds

REWARDS_HEAD = "P032"


@dataclass(frozen=True)
class Tried:
    gate_set_up: bool  # False: the pay gate was open already
    benchmark_loaded: bool
    build_no: int
    budgets: int
    in_matrix: int


def _covers_someone(session: Session) -> bool:
    upload = paydata.benchmark_in_force(session)
    if upload is None:
        return False
    rates = {(r.job_code, r.job_grade) for r in paydata.rates(session, upload)}
    directory = get_people_directory()
    for person in directory.all():
        record = directory.pay_record(person.ref)
        if record and record.segments:
            grade = sorted(record.segments, key=lambda s: s.starts_on)[-1].grade
            if (record.job_code, grade) in rates:
                return True
    return False


def load(session: Session, year: int) -> Tried:
    gate = bonus_try.load(session, year)
    loaded = False
    if not _covers_someone(session):
        pay_data.load(session, year, release.today())
        loaded = True
    policy = AccessMapPolicy(session)
    actor = Actor(REWARDS_HEAD, policy.roles_of(REWARDS_HEAD))
    found = builds.build(
        policy, actor, year=year, settings=builds.Settings(mode="final", options=[], zero_cells=[])
    )
    budgets = len({(m.entity_ref, m.currency) for m in builds.matrices_of(session, found)})
    return Tried(gate.set_up, loaded, found.build_no, budgets, found.in_matrix)
