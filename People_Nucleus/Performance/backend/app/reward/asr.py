"""The salary review's per-person arithmetic: compa-ratio, its band, the
matrix cell and the minimum increase (plan R3-4A; plain BRD section 10;
Developer BRD 6.1, 6.7 and 6.8, ASR-01 to ASR-03, TST-14 to TST-17 *).

Pure: nothing here reads the database or the clock, and nothing rounds until
the caller asks (`rounded`). The Matrix Builder that makes the cells, the
eligibility rule and the engine calculator that runs these for a person come
with the rest of plan R3-4A; this module is the part the BRD fixes exactly.

- Compa-ratio is salary ÷ reference × 100 at full precision (6.1).
- Bands follow the plan year's `matrix_design`. Edges are lower-inclusive by
  default, so a compa-ratio of exactly 90 is in "90 to 110" (U-03, O-11 `*`);
  `upper_inclusive` is the other answer, a setting, not a code change.
- A person's recommended increase is their cell in the approved matrix, raised
  to the minimum for their grade and rating when their compa-ratio is below
  the floor's line (110 in 2026) and they are not exempt from minimums (6.8).
  The reason a person is exempt is Rewards' rule (C-06), decided outside, so
  it comes in as a plain yes or no.
- A cell the matrix does not hold is blank (C-07: not said whether that means
  no increase or nobody in the cell, so nothing is assumed): the result then
  says `cell_blank` and no percentage, never a guess. An explicit 0 is a cell.
- Every factor is returned with the answer, so a screen can show how it was
  reached (ASR-05).
"""

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal

from app.reward import money, rules

HUNDRED = Decimal(100)

# (grade band code, rating code, compa-ratio band code) -> increment percent.
# A key that is missing is a blank cell.
Matrix = Mapping[tuple[str, str, str], Decimal]


def compa_ratio(salary_minor: int, reference_minor: int) -> Decimal:
    """Salary ÷ reference × 100 at full precision (Developer BRD 6.1)."""
    if reference_minor <= 0:
        raise ValueError("The reference salary must be above zero.")
    return Decimal(salary_minor) * HUNDRED / Decimal(reference_minor)


def cr_band_of(cr: Decimal, design: rules.MatrixDesign) -> str:
    """The code of the compa-ratio band the value falls in."""
    lower = design.band_edges == "lower_inclusive"
    for band in design.cr_bands:
        above = band.from_cr is None or (cr >= band.from_cr if lower else cr > band.from_cr)
        below = band.to_cr is None or (cr < band.to_cr if lower else cr <= band.to_cr)
        if above and below:
            return band.code
    raise ValueError("The compa-ratio bands leave a gap.")  # MatrixDesign rules this out


def grade_band_of(grade: str, design: rules.MatrixDesign) -> str | None:
    """The grade band holding a grade, or None for a grade no band lists."""
    for band in design.grade_bands:
        if grade in band.grades:
            return band.code
    return None


def floor_for(grade: str, rating: str, design: rules.MatrixDesign) -> rules.Floor | None:
    """The minimum increase set for a grade and rating, if there is one."""
    for floor in design.floors:
        if floor.grade == grade and floor.rating == rating:
            return floor
    return None


def rating_gets_a_review(scale: rules.RatingScale, rating: str) -> bool:
    """Whether the rating takes part in the salary review (U does not; 6.7)."""
    return any(row.code == rating and row.asr_eligible for row in scale.rows)


@dataclass(frozen=True)
class Recommendation:
    """One person's recommended increase and how it was reached."""

    grade_band: str | None
    cr: Decimal
    cr_band: str | None
    cell_percent: Decimal | None
    floor_percent: Decimal | None  # the floor for their grade and rating, whether or not it applies
    floor_applies: bool  # their compa-ratio is below its line and they are not exempt
    floor_exempt: bool
    percent: Decimal | None  # full precision; None when it cannot be worked out
    problem: str | None  # "no_grade_band" or "cell_blank"

    @property
    def lifted_by_floor(self) -> bool:
        """Whether the minimum, not the cell, set the percentage."""
        return (
            self.floor_applies
            and self.cell_percent is not None
            and self.floor_percent is not None
            and self.floor_percent > self.cell_percent
        )


def recommend(
    *,
    grade: str,
    rating: str,
    cr: Decimal,
    matrix: Matrix,
    design: rules.MatrixDesign,
    floor_exempt: bool = False,
) -> Recommendation:
    """max(cell, floor) where the floor applies, else the cell (Developer BRD 6.8)."""
    grade_band = grade_band_of(grade, design)
    if grade_band is None:
        return Recommendation(
            None, cr, None, None, None, False, floor_exempt, None, "no_grade_band"
        )
    cr_band = cr_band_of(cr, design)
    floor = floor_for(grade, rating, design)
    floor_percent = None if floor is None else floor.min_increase_percent
    applies = floor is not None and cr < floor.applies_below_cr and not floor_exempt
    cell = matrix.get((grade_band, rating, cr_band))
    if cell is None:
        return Recommendation(
            grade_band, cr, cr_band, None, floor_percent, applies, floor_exempt, None, "cell_blank"
        )
    percent = max(cell, floor_percent) if applies and floor_percent is not None else cell
    return Recommendation(
        grade_band, cr, cr_band, cell, floor_percent, applies, floor_exempt, percent, None
    )


def rounded(percent: Decimal, rounding: rules.Rounding) -> Decimal:
    """The increment as shown and paid: to the plan year's places, half up,
    only here at the end (Developer BRD 6.1)."""
    return money.round_to(percent, rounding.increment_percent_places, rounding.mode)
