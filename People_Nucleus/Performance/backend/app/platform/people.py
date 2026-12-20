"""People-data interface (docs/domain_model.md, "People and access").

Every module reads people data only through this interface. Plan 1B provides a
made-up JazzWorld organisation behind it; plan 4A swaps in the read-only
connection to the user records database once X-04 and X-05 are answered.
Fields here are the ones the release 1 design needs; which of them the real
database holds is X-05.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal, Protocol


@dataclass(frozen=True)
class Person:
    ref: str  # the person's id in the user records database
    display_name: str
    position_ref: str
    grade: str
    manager_ref: str | None
    entity_ref: str  # legal entity, e.g. JazzCash
    unit_ref: str  # SBU or corporate function
    active_from: date
    active_to: date | None  # set for leavers
    # The person's head of department (A-105), when the source names one.
    # Only labels the reporting line; access still follows manager_ref.
    hod_ref: str | None = None


@dataclass(frozen=True)
class PaySegment:
    """One stretch of a person's year in one entity, unit and grade (plain BRD
    section 4: a move or promotion "starts a new segment on the effective
    date"; Developer BRD eligibility_snapshot *). `ends_on` None: still running."""

    starts_on: date
    ends_on: date | None
    entity_ref: str
    unit_ref: str
    grade: str


@dataclass(frozen=True)
class UnpaidLeave:
    starts_on: date
    ends_on: date


@dataclass(frozen=True)
class PayRecord:
    """The people data pay needs (plan R3-1B; A-175; INT-01 *): read only,
    never copied into our database. Which fields the real source holds is
    X-05. Money is integer minor units of its currency (paisa, cents)."""

    person_ref: str
    currency: Literal["PKR", "USD"]
    monthly_base: int
    fte: Decimal  # 1.00 = full time
    segments: tuple[PaySegment, ...]
    unpaid_leave: tuple[UnpaidLeave, ...] = ()
    # The job the market benchmark prices (plan R3-4A, A-245): with the grade,
    # it finds the person's reference salary. None: no reference, never guessed.
    job_code: str | None = None


@dataclass(frozen=True)
class Characteristics:
    """Protected characteristics, for the fairness test only (plan R3-2C;
    A-252; plain BRD sections 11 and 13; AGT-13 *): never an input to any
    agent, Alex included. Which of them the real source holds is X-05."""

    gender: str | None
    birth_date: date | None
    location: str | None


class PeopleDirectory(Protocol):
    def all(self) -> list[Person]:
        """Everyone currently in the source; used by the daily access-map refresh."""
        ...

    def get(self, ref: str) -> Person | None: ...

    def direct_reports(self, manager_ref: str) -> list[Person]: ...

    def line(self, manager_ref: str) -> list[Person]:
        """Direct and indirect reports (the BRD's "Line" scope)."""
        ...

    def unit_members(self, unit_ref: str) -> list[Person]: ...

    def search(self, text: str, limit: int = 20) -> list[Person]: ...

    def unit_name(self, unit_ref: str) -> str | None:
        """Display name of an SBU or corporate function, e.g. "JazzCash"."""
        ...

    def entity_name(self, entity_ref: str) -> str | None:
        """Display name of a legal entity, e.g. "Jazz Mobile" (per-entity settings)."""
        ...

    def unit_kind(self, unit_ref: str) -> Literal["sbu", "function"] | None:
        """Whether a unit is an SBU or a corporate function: its scorecard's
        type (section 7; DM-02). None if the source does not say."""
        ...

    def pay_record(self, ref: str) -> PayRecord | None:
        """The person's salary, FTE and segments (plan R3-1B; A-175). Read it
        only through app.pay, which checks access and logs every look."""
        ...

    def hire_date(self, ref: str) -> date | None:
        """The day the person joined, for length of service (plan R3-2C;
        A-252). None when the source does not say (X-05)."""
        ...

    def characteristics(self, ref: str) -> Characteristics | None:
        """Gender, birth date and location (A-252). Read only by app.fairness,
        never by an agent (tests/test_data_boundaries.py checks it)."""
        ...
