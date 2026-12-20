"""Who makes and reads committee packs, and what keeps one from being made
(plan R3-5C; owner's answers A-300 and A-302).

- Rewards and the CPO make packs; Rewards, the CPO and the Group CEO read and
  download every pack; the People Committee reads and downloads its own. The
  rules are `AccessMapPolicy`'s (`committee_pack`, `people_committee_pack`).
- A pack is made once the CPO has locked the year's ratings and every
  published scorecard of the year is locked: the pay gate's own two checks
  (A-300). The plan year's approval is not asked: a closed year still has
  packs to make.

Nothing here reads a pack's figures, so Alex's status reader can use it
without reaching the fairness test (tests/test_data_boundaries.py).
"""

from sqlalchemy.orm import Session

from app.packs.models import COMMITTEES
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import (
    KIND_COMMITTEE_PACK,
    KIND_PEOPLE_COMMITTEE_PACK,
    AccessMapPolicy,
)
from app.reward import gate

READY_CHECKS = ("scorecards", "ratings")  # A-300


def resource(committee: str | None = None) -> Resource:
    kind = KIND_PEOPLE_COMMITTEE_PACK if committee == "people_committee" else KIND_COMMITTEE_PACK
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=kind)


def may_make(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, resource()).allowed


def may_read(policy: AccessMapPolicy, actor: Actor, committee: str) -> bool:
    return policy.check(actor, Action.READ, resource(committee)).allowed


def readable(policy: AccessMapPolicy, actor: Actor) -> list[str]:
    """The committees whose packs this person reads, in the BRD's order."""
    return [c for c in COMMITTEES if may_read(policy, actor, c)]


def sees_packs(policy: AccessMapPolicy, actor: Actor) -> bool:
    return bool(readable(policy, actor))


def blockers(session: Session, year: int) -> list[gate.Check]:
    """What keeps a pack from being made: the ratings' lock and the
    scorecards' (A-300); empty when one may be made."""
    return [c for c in gate.check(session, year).checks if c.name in READY_CHECKS and not c.passed]
