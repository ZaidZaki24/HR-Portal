"""The one access check every module calls (docs/domain_model.md,
"People and access"): "may this person see or change this?"

Roles and scopes come from position, reporting line and grade (plain BRD
section 12), never granted person by person. Agents call this interface as the
person using them. Plan 1B implements it on the made-up organisation; how real
access data is stored and refreshed is T-01 (Proposal A).
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Protocol


class Role(StrEnum):
    EMPLOYEE = "employee"
    LINE_MANAGER = "line_manager"
    SKIP_LEVEL = "skip_level"
    HRBP = "hrbp"
    REWARDS = "rewards"
    FINANCE = "finance"
    GROUP_CFO = "group_cfo"  # locks scorecard results; approves restatements (A-128, A-131)
    UNIT_CXO = "unit_cxo"  # unit CXO / ELT member
    GROUP_CEO = "group_ceo"
    CPO = "cpo"
    PEOPLE_COMMITTEE = "people_committee"
    COMPLIANCE = "compliance"  # break-glass requests only (R-08)
    # Head of department (plan R3-2D, A-315): every L5, and an L4 whose position
    # is mapped to it; a person's HOD is the nearest one above them.
    HOD = "hod"


class Scope(StrEnum):
    OWN = "own"
    LINE = "line"
    UNIT = "unit"
    ALL = "all"


class DataClass(StrEnum):
    """What kind of data. P1, P2, P5 and S1 are the Developer BRD's classes
    (section 9 *); the rest are this project's, for platform data no BRD
    class covers."""

    GOALS = "P1"  # goals and progress
    FEEDBACK = "P2"  # feedback and check-ins, their summaries (release 2)
    RATINGS = "P3"  # ratings (plan R3-1B: read rules; the ratings come in R3-2)
    PAY = "P4"  # salary, compa-ratio, bonus, increment; pay holds and exports (R3-1B)
    TRANSCRIPTS = "P5"  # check-in transcripts (release 2)
    SCORECARDS = "S1"
    SETTINGS = "settings"  # run-time settings (DM-09, R-07)
    NOTIFICATIONS = "notifications"  # a person's in-app messages
    BREAK_GLASS = "break_glass"  # break-glass requests and grants (R-08, A-19 to A-22)
    AGENT_REPORT = "agent_report"  # the monthly AI acceptance report (R-09, A-26)
    AUDIT = "audit"  # the audit-chain check's results (A-28)
    # Plan R3-1C: the reference files pay is worked out from, the market
    # benchmark and the sales-commission population (A-167, A-168). Not a
    # person's own pay (the Developer BRD's P4 *, plan R3-1B).
    PAY_DATA = "pay_data"
    # Plan-year rules, approvals and the calculation checks (plan R3-1A;
    # A-155, A-164): policy, not anyone's pay, so not P4.
    REWARD_RULES = "reward_rules"


class Action(StrEnum):
    READ = "read"
    CREATE = "create"
    EDIT = "edit"
    APPROVE = "approve"  # agree a KPI, approve a mid-year change, approve break-glass


@dataclass(frozen=True)
class Actor:
    person_ref: str
    roles: frozenset[Role]


@dataclass(frozen=True)
class Resource:
    data_class: DataClass
    # Whose data it is. For a KPI: its owner. For a scorecard: None.
    subject_person_ref: str | None
    # The unit the data belongs to (SBU or function); None for JazzWorld-wide.
    unit_ref: str | None
    kind: str  # e.g. "kpi", "team_kpi", "scorecard"
    # Who wrote or made it, where a rule turns on that: the giver of a piece
    # of feedback, the manager who took part in a check-in, the maker of a
    # scorecard result, the requester of feedback (release 2).
    author_person_ref: str | None = None
    # For a rating or pay: the plan year it belongs to, whose release date
    # counts for the person themselves (A-179). None: the current pay record.
    plan_year: int | None = None


@dataclass(frozen=True)
class Decision:
    allowed: bool
    reason: str  # which rule allowed or refused it; logged for sensitive reads
    via_break_glass: bool = False


@dataclass(frozen=True)
class VisibleSet:
    """The people (or units) whose data of one class an actor may list.
    `everyone` short-circuits the lists."""

    everyone: bool
    person_refs: frozenset[str]
    unit_refs: frozenset[str]
    # Scorecards only: whether the JazzWorld scorecard (no unit) is in the set.
    jazzworld: bool = False


class AccessPolicy(Protocol):
    def roles_of(self, person_ref: str) -> frozenset[Role]: ...

    def check(self, actor: Actor, action: Action, resource: Resource) -> Decision: ...

    def visible(self, actor: Actor, data_class: DataClass) -> VisibleSet:
        """For list queries: filter rows in SQL by this set, never in the browser."""
        ...
