"""Who is in the salary review, and where each person sits in the merit
matrix (plan R3-4A; plain BRD sections 10 and 14; Developer BRD 6.7, ASR-01
and ASR-02 *; owner's answers A-242, A-243 and A-245).

Pure: everything comes in. A person is in a matrix when none of these holds,
and every one that holds is listed as a reason:

- `entity_not_in_review`: their entity is one the year's rule leaves out
  (MMBL runs its own review, section 10).
- `not_active_on_effective_date`: they leave before the increases start.
- `joined_after_cutoff`: they joined after the cut-off (D-E: the end of the
  third quarter of the plan year). Joined is the first day of the first pay
  segment, as the bonus (A-205).
- `no_rating` or `rating_not_in_review`: no rating of the year, or one the
  rating scale keeps out of the review (U, section 8).
- `no_grade_band`: a grade no band of the matrix design lists (ELT, M8,
  contract staff): listed, but outside the matrix (A-243).
- `no_job_code` or `no_reference`: the pay record names no job, or the
  benchmark in force has no row for the job and grade in the person's
  currency, or that row lacks the reference the year uses (A-245). Never
  guessed.
- `no_budget` (added by the build): no salary-review budget covers their
  entity and currency (A-242).

The compa-ratio is the full-time annual base (monthly base x 12) over the
reference, x 100, at full precision (Developer BRD 6.1, 6.7 *). Cost is the
annual base x FTE: what an increase of 1% costs, x 100. A minimum applies
below its line unless the person joined in the rule's exempt window (C-06).

A promotion Rewards recorded (plan R3-4B, A-257) comes first: the person is
placed at the new grade, the reference is their job's at that grade, and the
compa-ratio and cost use the base after the promotion increase, since merit
applies after it.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from app.platform.people import PayRecord, Person
from app.reward import asr, rules

# A-242: the group's budget covers every entity without one of its own.
GROUP_ENTITY = "JAZZWORLD"
REASONS = (
    "entity_not_in_review",
    "not_active_on_effective_date",
    "joined_after_cutoff",
    "no_rating",
    "rating_not_in_review",
    "no_grade_band",
    "no_job_code",
    "no_reference",
    "no_budget",
)


@dataclass(frozen=True)
class Reference:
    """A benchmark row's reference pay: annual base, minor units."""

    currency: str
    market_median: int
    range_midpoint: int | None


@dataclass
class Placed:
    person_ref: str
    entity_ref: str
    currency: str
    grade: str
    rating: str | None
    reasons: list[str] = field(default_factory=list)
    grade_band: str | None = None
    cr: Decimal | None = None
    cr_band: str | None = None
    cost_minor: Decimal | None = None
    floor_percent: Decimal | None = None  # the minimum, where it applies to them
    floor_exempt: bool = False
    promotion_percent: Decimal | None = None  # A-257
    reference_minor: int | None = None

    @property
    def in_matrix(self) -> bool:
        return not self.reasons


def joined_on(person: Person, record: PayRecord) -> date | None:
    starts = [s.starts_on for s in record.segments]
    return min(starts) if starts else person.active_from


def left_on(person: Person, record: PayRecord) -> date | None:
    ordered = sorted(record.segments, key=lambda s: s.starts_on)
    last = ordered[-1].ends_on if ordered else None
    return last if last is not None else person.active_to


def where_now(person: Person, record: PayRecord) -> tuple[str, str]:
    """(entity, grade) of the newest pay segment, else of the person."""
    ordered = sorted(record.segments, key=lambda s: s.starts_on)
    if ordered:
        return ordered[-1].entity_ref, ordered[-1].grade
    return person.entity_ref, person.grade


def assess(
    year: int,
    person: Person,
    record: PayRecord,
    rating: str | None,
    *,
    rule: rules.AsrEligibility,
    design: rules.MatrixDesign,
    scale: rules.RatingScale,
    references: Mapping[tuple[str, str], Reference],
    promotion: tuple[str, Decimal] | None = None,
) -> Placed:
    entity, grade = where_now(person, record)
    if promotion is not None:
        grade = promotion[0]
    placed = Placed(person.ref, entity, record.currency, grade, rating)
    placed.promotion_percent = None if promotion is None else promotion[1]
    reasons = placed.reasons
    if entity in rule.excluded_entities:
        reasons.append("entity_not_in_review")
    effective = rule.effective_on(year)
    left = left_on(person, record)
    if effective is not None and left is not None and left < effective:
        reasons.append("not_active_on_effective_date")
    joined = joined_on(person, record)
    if joined is not None and joined > rule.cutoff(year):
        reasons.append("joined_after_cutoff")
    if rating is None:
        reasons.append("no_rating")
    elif not asr.rating_gets_a_review(scale, rating):
        reasons.append("rating_not_in_review")
    placed.grade_band = asr.grade_band_of(grade, design)
    if placed.grade_band is None:
        reasons.append("no_grade_band")
    reference = None
    if record.job_code is None:
        reasons.append("no_job_code")
    else:
        found = references.get((record.job_code, grade))
        if found is not None and found.currency == record.currency:
            reference = (
                found.market_median
                if design.cr_reference == "market_median"
                else found.range_midpoint
            )
        if reference is None:
            reasons.append("no_reference")
    annual = Decimal(record.monthly_base * 12)
    if placed.promotion_percent is not None:
        annual = annual * (1 + placed.promotion_percent / 100)
    placed.reference_minor = reference
    if reference is not None:
        placed.cr = asr.compa_ratio(annual, reference)
        placed.cr_band = asr.cr_band_of(placed.cr, design)
    placed.cost_minor = annual * record.fte
    placed.floor_exempt = rule.floor_exempt(year, joined)
    if rating is not None and placed.cr is not None:
        floor = asr.floor_for(grade, rating, design)
        if floor is not None and placed.cr < floor.applies_below_cr and not placed.floor_exempt:
            placed.floor_percent = floor.min_increase_percent
    return placed


def budget_key(placed: Placed, budgets: Mapping[tuple[str, str], int]) -> tuple[str, str] | None:
    """The salary-review budget a person's increase comes from (A-242): their
    entity's in their currency, else the group's, else none."""
    for key in ((placed.entity_ref, placed.currency), (GROUP_ENTITY, placed.currency)):
        if key in budgets:
            return key
    return None
