"""The plan-year rules (F53): one strict schema per kind, version 1 (A-158;
Developer BRD 4 and 15 *).

Percentages are as people write them ("80" is 80%), at up to six decimal
places, like the payout curve; money is integer minor units. The schemas
check shape, ranges and sums; `missing` lists what must still be filled in
before the year can be approved: where the BRD gives no default nothing is
guessed, so the value stays empty and blocks approval (release 3 roadmap,
rule 3), for example the compa-ratio reference (X-18).

The BRD's terms are used as they stand: EE, ME, NI and U are not expanded (I-9).
"""

from collections.abc import Callable
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from app.platform.problems import FieldError, ProblemError, field_code, field_message, field_path

SCHEMA_VERSION = 1
HUNDRED = Decimal(100)

Percent = Annotated[Decimal, Field(ge=0, le=1000, max_digits=12, decimal_places=6)]
Share = Annotated[Decimal, Field(gt=0, le=100, max_digits=9, decimal_places=6)]
Salaries = Annotated[Decimal, Field(ge=0, le=100, max_digits=9, decimal_places=6)]
Code = Annotated[str, Field(min_length=1, max_length=32, pattern=r"^[A-Za-z0-9_\-]+$")]
Ref = Annotated[str, Field(min_length=1, max_length=64)]
Text = Annotated[str, Field(min_length=1, max_length=2000)]
Rating = Literal["EE", "ME", "NI", "U"]
# Developer BRD 4 * (sti_tier.tier_code); the plain BRD's section 9 table.
TierCode = Literal["PRES", "CFO", "ELT", "ENTITY_ELT", "L5", "L4", "L1_3"]
# Developer BRD 4 * (sti_mix.component).
Component = Literal["JW", "SBU", "FUNCTION", "VEON_HQ", "INDIVIDUAL"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


def _duplicates(keys: list[Any]) -> list[int]:
    seen: set[Any] = set()
    found = []
    for i, key in enumerate(keys):
        if key in seen:
            found.append(i)
        seen.add(key)
    return found


# ---- rating_scale ---------------------------------------------------------------------


class RatingRow(_Strict):
    code: Rating
    order: int = Field(ge=1, le=4)  # 1 is the highest
    # The individual part of the bonus (section 9): EE 150, ME 100, U 0.
    sti_multiplier_percent: Percent | None = None
    # NI: "a flat 0.75–1.2 salaries instead" (section 9).
    sti_flat_min_salaries: Salaries | None = None
    sti_flat_max_salaries: Salaries | None = None
    asr_eligible: bool
    # The agreed bell curve (plan R3-2B; plain BRD section 8, D-A): the share
    # of the people calibrated together this rating is expected to hold.
    curve_percent: (
        Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)] | None
    ) = None

    @model_validator(mode="after")
    def _one_kind_of_payout(self) -> "RatingRow":
        flat = (self.sti_flat_min_salaries, self.sti_flat_max_salaries)
        if (flat[0] is None) != (flat[1] is None):
            raise ValueError("Give both ends of the flat amount, or neither.")
        if flat[0] is not None:
            if self.sti_multiplier_percent is not None:
                raise ValueError("A rating has a multiplier or a flat amount, not both.")
            if flat[0] > flat[1]:  # type: ignore[operator]
                raise ValueError("The flat amount's lower end is above its upper end.")
        return self


class RatingScale(_Strict):
    """The ratings, their part in the bonus and the salary review, and the
    agreed bell curve (plan R3-2B): each rating's expected share, how far a
    group may sit from it, and the smallest group it is measured on. The
    curve only advises: a group off it is flagged (the Calibration Authority
    Matrix's D2, A-318, answering D-A)."""

    rows: list[RatingRow]
    curve_tolerance_points: Annotated[
        Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)
    ] = Decimal(5)
    curve_min_people: Annotated[int, Field(ge=1, le=100000)] = 10

    @model_validator(mode="after")
    def _every_code_once(self) -> "RatingScale":
        codes = [r.code for r in self.rows]
        if sorted(codes) != sorted(("EE", "ME", "NI", "U")):
            raise ValueError("List EE, ME, NI and U once each.")
        if sorted(r.order for r in self.rows) != [1, 2, 3, 4]:
            raise ValueError("Give each rating a different order, 1 to 4.")
        shares = [r.curve_percent for r in self.rows]
        if any(v is not None for v in shares):
            if any(v is None for v in shares):
                raise ValueError("Give every rating its share of the curve, or none.")
            if sum(shares) != 100:  # type: ignore[arg-type]
                raise ValueError("The curve's shares add up to 100%.")
        return self

    @property
    def has_curve(self) -> bool:
        return all(r.curve_percent is not None for r in self.rows)

    def row(self, code: str) -> RatingRow:
        return next(r for r in self.rows if r.code == code)


def _rating_missing(rule: RatingScale) -> list[FieldError]:
    return [
        FieldError(
            field=f"content.rows.{i}",
            code="payout_missing",
            message=f"{row.code}: give a multiplier or a flat amount.",
        )
        for i, row in enumerate(rule.rows)
        if row.sti_multiplier_percent is None and row.sti_flat_min_salaries is None
    ]


# ---- sti_tiers ------------------------------------------------------------------------


class TierRow(_Strict):
    entity_ref: Ref | None = None  # None: every entity
    tier_code: TierCode
    # "A percentage of annual base salary, which is the same as a number of
    # monthly salaries" (section 9): target salaries are this × 12 ÷ 100.
    target_percent: Annotated[Decimal, Field(gt=0, le=1000, max_digits=12, decimal_places=6)]
    # Which grades are in the tier: I-2, so empty until Rewards gives them.
    grades: list[Code] = []


class StiTiers(_Strict):
    rows: list[TierRow]

    @model_validator(mode="after")
    def _one_per_entity_and_tier(self) -> "StiTiers":
        if _duplicates([(r.entity_ref, r.tier_code) for r in self.rows]):
            raise ValueError("Each tier appears once per entity.")
        return self

    def row(self, tier_code: str, entity_ref: str) -> TierRow | None:
        """The entity's own row for a tier, else the row for every entity."""
        rows = [r for r in self.rows if r.tier_code == tier_code]
        return next((r for r in rows if r.entity_ref == entity_ref), None) or next(
            (r for r in rows if r.entity_ref is None), None
        )

    def tier_of_grade(self, grade: str, entity_ref: str) -> str | None:
        """The tier whose grades list the grade (A-202), the entity's first."""
        listing = [r for r in self.rows if grade in r.grades]
        found = next((r for r in listing if r.entity_ref == entity_ref), None) or next(
            (r for r in listing if r.entity_ref is None), None
        )
        return found.tier_code if found else None


def target_salaries(row: TierRow) -> Decimal:
    """Monthly salaries at target: 80% of annual base is 9.6 salaries."""
    return row.target_percent * 12 / HUNDRED


def _tiers_missing(rule: StiTiers) -> list[FieldError]:
    if not rule.rows:
        return [FieldError(field="content.rows", code="rows_missing", message="Add the tiers.")]
    return []


# ---- sti_mix --------------------------------------------------------------------------


class MixPart(_Strict):
    component: Component
    weight_percent: Share


class MixRow(_Strict):
    tier_code: TierCode
    # Section 9's two columns: in a business unit, or in a corporate function.
    unit_kind: Literal["business_unit", "corporate_function", "any"]
    components: list[MixPart] = Field(min_length=1)

    @model_validator(mode="after")
    def _sums_to_100(self) -> "MixRow":
        if _duplicates([c.component for c in self.components]):
            raise ValueError("Each part appears once in a mix.")
        if sum((c.weight_percent for c in self.components), Decimal(0)) != HUNDRED:
            raise ValueError("The parts of a mix add up to exactly 100%.")
        return self


class StiMix(_Strict):
    rows: list[MixRow]

    @model_validator(mode="after")
    def _one_per_tier_and_kind(self) -> "StiMix":
        if _duplicates([(r.tier_code, r.unit_kind) for r in self.rows]):
            raise ValueError("Each tier has one mix per kind of unit.")
        return self

    def row(self, tier_code: str, unit_kind: str) -> MixRow | None:
        """The tier's mix for the kind of unit, else its mix for any unit."""
        rows = [r for r in self.rows if r.tier_code == tier_code]
        return next((r for r in rows if r.unit_kind == unit_kind), None) or next(
            (r for r in rows if r.unit_kind == "any"), None
        )


def _mix_missing(rule: StiMix) -> list[FieldError]:
    if not rule.rows:
        return [FieldError(field="content.rows", code="rows_missing", message="Add the mixes.")]
    return []


# ---- sti_eligibility ------------------------------------------------------------------

# D-F's default and the two plain alternatives (plan R3-3A; A-205, A-206).
LeaverTreatment = Literal["good_leavers_pro_rata", "all_pro_rata", "none"]


class NiAmount(_Strict):
    tier_code: TierCode
    salaries: Salaries


class StiEligibility(_Strict):
    """Who is in the bonus and NI's amount (plan R3-3A; section 9 and 14;
    A-203, A-205): the joiner cut-off (D-E: joined by the end of the third
    quarter), the leaver treatment (D-F) and the flat number of salaries NI
    pays in each tier (I-5; Developer BRD O-01 *)."""

    joiner_cutoff_month: int = Field(default=9, ge=1, le=12)
    joiner_cutoff_day: int = Field(default=30, ge=1, le=31)
    leaver_treatment: LeaverTreatment = "good_leavers_pro_rata"
    ni_amounts: list[NiAmount] = []

    @model_validator(mode="after")
    def _a_real_day(self) -> "StiEligibility":
        try:
            # A year that is not a leap year: 29 February is never a cut-off.
            date(2001, self.joiner_cutoff_month, self.joiner_cutoff_day)
        except ValueError:
            raise ValueError("The joiner cut-off is not a day of the year.") from None
        if _duplicates([a.tier_code for a in self.ni_amounts]):
            raise ValueError("One NI amount per tier.")
        return self

    def cutoff(self, plan_year: int) -> date:
        return date(plan_year, self.joiner_cutoff_month, self.joiner_cutoff_day)

    def ni_salaries(self, tier_code: str) -> Decimal | None:
        return next((a.salaries for a in self.ni_amounts if a.tier_code == tier_code), None)


def _eligibility_missing(rule: StiEligibility) -> list[FieldError]:
    if not rule.ni_amounts:
        return [
            FieldError(
                field="content.ni_amounts",
                code="ni_amounts_missing",
                message="Add the NI amount for each tier (I-5).",
            )
        ]
    return []


# ---- asr_eligibility ------------------------------------------------------------------

# Which year a minimum's exemption counts joiners in (C-06): the plain BRD's
# "the last quarter of the previous year" (A-243), or the plan year itself
# (the Developer BRD's "Q3 2025 joiners" *).
ExemptYear = Literal["year_before", "plan_year"]


def _a_day(month: int, day: int, what: str) -> None:
    try:
        # A year that is not a leap year: 29 February is never a rule's day.
        date(2001, month, day)
    except ValueError:
        raise ValueError(f"The {what} is not a day of the year.") from None


class AsrEligibility(_Strict):
    """Who is in the salary review (plan R3-4A; plain BRD sections 10 and 14;
    Developer BRD 6.7, ASR-01 *; A-243). In: active on the effective date and
    joined by the cut-off (D-E: the end of the third quarter of the plan year,
    as the bonus). Out: the entities listed (MMBL runs its own review, section
    10), a rating the scale keeps out (U) and no rating. The effective date
    falls in the year after the plan year, whose ratings it uses; it has no
    default (IN-05, the cycle calendar), so it blocks approval until set. The
    minimums do not apply to people who joined in the window given (C-06)."""

    effective_month: int | None = Field(default=None, ge=1, le=12)
    effective_day: int | None = Field(default=None, ge=1, le=31)
    joiner_cutoff_month: int = Field(default=9, ge=1, le=12)
    joiner_cutoff_day: int = Field(default=30, ge=1, le=31)
    excluded_entities: list[Ref] = ["MMBL"]
    floor_exempt_year: ExemptYear = "year_before"
    floor_exempt_from_month: int = Field(default=10, ge=1, le=12)
    floor_exempt_from_day: int = Field(default=1, ge=1, le=31)
    floor_exempt_to_month: int = Field(default=12, ge=1, le=12)
    floor_exempt_to_day: int = Field(default=31, ge=1, le=31)

    @model_validator(mode="after")
    def _real_days(self) -> "AsrEligibility":
        if (self.effective_month is None) != (self.effective_day is None):
            raise ValueError("Give both the month and the day of the effective date, or neither.")
        if self.effective_month is not None:
            _a_day(self.effective_month, self.effective_day, "effective date")  # type: ignore[arg-type]
        _a_day(self.joiner_cutoff_month, self.joiner_cutoff_day, "joiner cut-off")
        start = (self.floor_exempt_from_month, self.floor_exempt_from_day)
        end = (self.floor_exempt_to_month, self.floor_exempt_to_day)
        _a_day(*start, "first day of the minimums' exemption")
        _a_day(*end, "last day of the minimums' exemption")
        if start > end:
            raise ValueError("The minimums' exemption ends before it starts.")
        if _duplicates(self.excluded_entities):
            raise ValueError("Each entity is listed once.")
        return self

    def effective_on(self, plan_year: int) -> date | None:
        """The day the increases start: in the year after the plan year."""
        if self.effective_month is None or self.effective_day is None:
            return None
        return date(plan_year + 1, self.effective_month, self.effective_day)

    def cutoff(self, plan_year: int) -> date:
        return date(plan_year, self.joiner_cutoff_month, self.joiner_cutoff_day)

    def floor_exempt(self, plan_year: int, joined_on: date | None) -> bool:
        """Whether someone who joined that day is exempt from the minimums."""
        if joined_on is None:
            return False
        year = plan_year - 1 if self.floor_exempt_year == "year_before" else plan_year
        first = date(year, self.floor_exempt_from_month, self.floor_exempt_from_day)
        last = date(year, self.floor_exempt_to_month, self.floor_exempt_to_day)
        return first <= joined_on <= last


def _asr_eligibility_missing(rule: AsrEligibility) -> list[FieldError]:
    if rule.effective_month is None:
        return [
            FieldError(
                field="content.effective_month",
                code="effective_date_missing",
                message="Set the day the increases start (IN-05).",
            )
        ]
    return []


# ---- payout_curve ---------------------------------------------------------------------


class PayoutCurveRule(_Strict):
    """The slider's credits (section 7; A-126). The server fills
    `curve_version` with the `payout_curve` row these credits are."""

    below_threshold: Percent
    at_threshold: Percent
    at_target: Percent
    at_stretch: Percent  # also the cap
    curve_version: int | None = None

    @model_validator(mode="after")
    def _rising(self) -> "PayoutCurveRule":
        if not (self.below_threshold <= self.at_threshold <= self.at_target <= self.at_stretch):
            raise ValueError("The credits rise from below threshold to stretch.")
        return self


# ---- matrix_design --------------------------------------------------------------------


class GradeBand(_Strict):
    code: Code
    grades: list[Code] = Field(min_length=1)


class CrBand(_Strict):
    code: Code
    from_cr: Percent | None = None  # None: no lower end
    to_cr: Percent | None = None  # None: no upper end


class Floor(_Strict):
    """A minimum increase (section 10): below a compa-ratio, a grade and rating."""

    grade: Code
    rating: Rating
    min_increase_percent: Annotated[Decimal, Field(gt=0, le=100, max_digits=9, decimal_places=6)]
    applies_below_cr: Percent


class BandShare(_Strict):
    grade_band: Code
    share_percent: Share


class MatrixDesign(_Strict):
    grade_bands: list[GradeBand] = Field(min_length=1)
    cr_bands: list[CrBand] = Field(min_length=1)
    # Developer BRD 6.1 *: band edges are lower-inclusive; U-03 is open.
    band_edges: Literal["lower_inclusive", "upper_inclusive"] = "lower_inclusive"
    floors: list[Floor] = []
    # Who the minimums do not apply to (section 10; C-06), as Rewards words it.
    floor_exceptions: Text | None = None
    band_budget_split: list[BandShare] = Field(min_length=1)
    # X-18: the market median or the internal range midpoint. No default.
    cr_reference: Literal["market_median", "range_midpoint"] | None = None
    # Section 15: recommendations are blocked if the benchmark is older than this.
    benchmark_max_age_months: int = Field(default=18, ge=1, le=120)
    # A-254 (Developer BRD 6.8 *: "within ± N points of the recommended %, N
    # set by Rewards"): proposed 2 points until Rewards sets it.
    adjustment_points: Decimal = Field(
        default=Decimal(2), ge=0, le=100, max_digits=5, decimal_places=1
    )

    @model_validator(mode="after")
    def _bands_fit(self) -> "MatrixDesign":
        codes = [b.code for b in self.grade_bands]
        if _duplicates(codes) or _duplicates([b.code for b in self.cr_bands]):
            raise ValueError("Band codes are each used once.")
        if _duplicates([g for b in self.grade_bands for g in b.grades]):
            raise ValueError("A grade belongs to one grade band only.")
        bands = self.cr_bands
        if bands[0].from_cr is not None or bands[-1].to_cr is not None:
            raise ValueError("The compa-ratio bands start with no lower end and end with no upper.")
        for before, after in zip(bands, bands[1:], strict=False):
            if before.to_cr is None or after.from_cr != before.to_cr:
                raise ValueError("Each compa-ratio band starts where the one before it ends.")
            if after.to_cr is not None and after.to_cr <= after.from_cr:  # type: ignore[operator]
                raise ValueError("Each compa-ratio band ends above where it starts.")
        split = [s.grade_band for s in self.band_budget_split]
        if sorted(split) != sorted(codes):
            raise ValueError("The budget split names every grade band once.")
        if sum((s.share_percent for s in self.band_budget_split), Decimal(0)) != HUNDRED:
            raise ValueError("The budget split adds up to exactly 100%.")
        if _duplicates([(f.grade, f.rating) for f in self.floors]):
            raise ValueError("One minimum per grade and rating.")
        return self


def _matrix_missing(rule: MatrixDesign) -> list[FieldError]:
    if rule.cr_reference is None:
        return [
            FieldError(
                field="content.cr_reference",
                code="cr_reference_missing",
                message="Choose what the compa-ratio is measured against (X-18).",
            )
        ]
    return []


# ---- budgets --------------------------------------------------------------------------


class BudgetRow(_Strict):
    entity_ref: Ref
    # ASR: the salary-review budget; STI: the bonus pool at target (Developer BRD 4 *).
    type: Literal["ASR", "STI"]
    currency: Literal["PKR", "USD"]
    amount_minor: int = Field(ge=0, le=10**17)


class Budgets(_Strict):
    rows: list[BudgetRow]

    @model_validator(mode="after")
    def _one_per_entity_type_currency(self) -> "Budgets":
        if _duplicates([(r.entity_ref, r.type, r.currency) for r in self.rows]):
            raise ValueError("One budget per entity, type and currency.")
        return self


def _budgets_missing(rule: Budgets) -> list[FieldError]:
    found = {r.type for r in rule.rows}
    return [
        FieldError(
            field="content.rows",
            code=f"{kind.lower()}_budget_missing",
            message=f"Add the {label}.",
        )
        for kind, label in (("ASR", "salary-review budget"), ("STI", "bonus pool at target"))
        if kind not in found
    ]


# ---- rounding -------------------------------------------------------------------------


class Rounding(_Strict):
    """A-157: half up, only at the end; payouts to whole PKR or USD cents and
    increments to one decimal place (Developer BRD 6.1 *)."""

    mode: Literal["half_up"] = "half_up"
    pkr_places: int = Field(default=0, ge=0, le=2)
    usd_places: int = Field(default=2, ge=0, le=2)
    increment_percent_places: int = Field(default=1, ge=0, le=4)


# ---- manifesto_criteria ---------------------------------------------------------------


class Criterion(_Strict):
    code: Code
    name: Annotated[str, Field(min_length=1, max_length=200)]
    description: Text | None = None


class CriterionLevel(_Strict):
    code: Code
    name: Annotated[str, Field(min_length=1, max_length=60)]


class ManifestoCriteria(_Strict):
    """The "how" (plan R3-2A; A-191): the JazzWorld Manifesto criteria and a
    3-point level scale, lowest first, both worded as Rewards sets them. Until
    I-9 gives the real ones, development uses made-up placeholders."""

    criteria: list[Criterion] = Field(min_length=1, max_length=20)
    levels: list[CriterionLevel] = Field(min_length=3, max_length=3)

    @model_validator(mode="after")
    def _codes_once(self) -> "ManifestoCriteria":
        if _duplicates([c.code for c in self.criteria]):
            raise ValueError("Each criterion's code is used once.")
        if _duplicates([level.code for level in self.levels]):
            raise ValueError("Each level's code is used once.")
        return self


# ---- calibration_flags ----------------------------------------------------------------

Points = Annotated[Decimal, Field(ge=0, le=1000, max_digits=8, decimal_places=2)]


class FlagBand(_Strict):
    """The "what" score a rating expects: from (inclusive) and below `what_to`;
    either end may be open."""

    code: Rating
    what_from: Points | None = None
    what_to: Points | None = None

    @model_validator(mode="after")
    def _ordered(self) -> "FlagBand":
        ends = (self.what_from, self.what_to)
        if None not in ends and ends[0] >= ends[1]:  # type: ignore[operator]
            raise ValueError("A band's 'from' is below its 'to'.")
        return self


class CalibrationFlags(_Strict):
    """The Calibration Agent's flags, worked out by these rules and never by
    a model (plan R3-2C; A-251; plain BRD section 8; AGT-03 *). Proposed
    values for development until Rewards sets real ones: the "what" score
    each rating expects, how far outside its band a rating may sit before it
    is flagged, the confirmed feedback a pack should hold, the years of the
    same rating that are flagged, and the length-of-service bands skew is
    measured in. Skew uses the rating scale's curve tolerance and minimum."""

    bands: list[FlagBand] = Field(min_length=1, max_length=4)
    band_margin_points: Points = Decimal(10)
    min_feedback: Annotated[int, Field(ge=0, le=50)] = 3
    repeat_years: Annotated[int, Field(ge=2, le=5)] = 3
    service_bands_years: list[Annotated[int, Field(ge=1, le=60)]] = Field(
        default_factory=lambda: [1, 3, 5, 10], max_length=10
    )

    @model_validator(mode="after")
    def _once_and_ascending(self) -> "CalibrationFlags":
        if _duplicates([b.code for b in self.bands]):
            raise ValueError("Give each rating one band.")
        years = self.service_bands_years
        if any(b <= a for a, b in zip(years, years[1:], strict=False)):
            raise ValueError("List the length-of-service bands in years, lowest first, once each.")
        return self

    def band(self, code: str) -> FlagBand | None:
        return next((b for b in self.bands if b.code == code), None)


# ---- increment_flags ------------------------------------------------------------------

CrPoints = Annotated[Decimal, Field(gt=0, le=1000, max_digits=8, decimal_places=2)]


class IncrementFlags(_Strict):
    """The Increment Agent's pay-equity flags, worked out by these rules and
    never by a model (plan R3-4C; A-263, A-267; plain BRD section 11; AGT-04
    *). Never a protected characteristic: the four-fifths test is the
    fairness test's (A-253). Proposed values for development until Rewards
    sets real ones: people in the same job, grade, currency and rating whose
    compa-ratios sit more than `cr_gap_points` apart (a group of at least
    `min_group`), and people rated one of `low_cr_ratings` with a compa-ratio
    under `low_cr_line` (the bottom of the plain BRD's "normal range of 80 to
    120", section 10). Not needed for the year's approval (A-263)."""

    cr_gap_points: CrPoints = Decimal(20)
    min_group: Annotated[int, Field(ge=2, le=50)] = 2
    low_cr_line: CrPoints = Decimal(80)
    low_cr_ratings: list[Rating] = Field(
        default_factory=lambda: ["EE", "ME"], min_length=1, max_length=4
    )

    @model_validator(mode="after")
    def _ratings_once(self) -> "IncrementFlags":
        if _duplicates(list(self.low_cr_ratings)):
            raise ValueError("Name each rating once.")
        return self


# ---- the registry ---------------------------------------------------------------------

SCHEMAS: dict[str, type[_Strict]] = {
    "rating_scale": RatingScale,
    "sti_tiers": StiTiers,
    "sti_mix": StiMix,
    "payout_curve": PayoutCurveRule,
    "matrix_design": MatrixDesign,
    "budgets": Budgets,
    "rounding": Rounding,
    "manifesto_criteria": ManifestoCriteria,
    "sti_eligibility": StiEligibility,
    "asr_eligibility": AsrEligibility,
    "calibration_flags": CalibrationFlags,
    "increment_flags": IncrementFlags,
}
_MISSING: dict[str, Callable[[Any], list[FieldError]]] = {
    "rating_scale": _rating_missing,
    "sti_tiers": _tiers_missing,
    "sti_mix": _mix_missing,
    "matrix_design": _matrix_missing,
    "budgets": _budgets_missing,
    "sti_eligibility": _eligibility_missing,
    "asr_eligibility": _asr_eligibility_missing,
}
# The kinds each approval covers (built as proposed): a newer version of one
# of them puts the approval out of date. The scorecards are in their own module.
# The Manifesto criteria (plan R3-2A) are no approval's: they shape the "how",
# not pay, and freeze with the year like every kind. Who is in the bonus
# (plan R3-3A, A-205) is the bonus framework's; who is in the salary review
# (plan R3-4A, A-243) the salary-review budget's. The calibration flags
# (plan R3-2C, A-251) are no approval's either: they guide calibration, not pay;
# nor the increment flags (plan R3-4C, A-263), which guide the review, not pay.
COVERS: dict[str, tuple[str, ...]] = {
    "bonus_framework": (
        "rating_scale",
        "sti_tiers",
        "sti_mix",
        "sti_eligibility",
        "payout_curve",
        "rounding",
        "budgets",
    ),
    "scorecards": (),
    "salary_review_budget": ("matrix_design", "budgets", "asr_eligibility"),
}


def parse(kind: str, content: Any) -> _Strict:
    """The content as its kind's schema reads it; 422 rule_invalid with each
    problem at its path ("content.rows.2.weight_percent")."""
    schema = SCHEMAS.get(kind)
    if schema is None:
        raise ProblemError(404, "not_found")
    try:
        return schema.model_validate(content)
    except ValidationError as exc:
        errors = [
            FieldError(
                field=field_path(("body", "content", *e["loc"])),
                code=field_code(e) if e["type"] != "value_error" else "rule_invalid",
                message=field_message(e).removeprefix("Value error, "),
            )
            for e in exc.errors()
        ]
        raise ProblemError(422, "rule_invalid", "Some answers need changing.", errors) from exc


def stored(rule: _Strict) -> dict[str, Any]:
    """The JSON kept in plan_rule_version.content (decimals as strings)."""
    return rule.model_dump(mode="json")


def missing(kind: str, content: dict[str, Any]) -> list[FieldError]:
    """What must still be filled in before the year is approved."""
    check = _MISSING.get(kind)
    return check(SCHEMAS[kind].model_validate(content)) if check else []


def cross_missing(rules: dict[str, dict[str, Any]]) -> list[FieldError]:
    """Checks across kinds: every tier with a target has a mix, and every
    minimum increase names a grade in a grade band. A mix may stand without a
    target of its own: a unit leadership team member's target follows their
    grade (section 9: "JazzCash ELT member at L5" uses the L5 target)."""
    errors: list[FieldError] = []
    if "sti_tiers" in rules and "sti_mix" in rules:
        tiers = {r.tier_code for r in StiTiers.model_validate(rules["sti_tiers"]).rows}
        mixed = {r.tier_code for r in StiMix.model_validate(rules["sti_mix"]).rows}
        errors += [
            FieldError(field="sti_mix", code="mix_missing", message=f"{t}: has a target, no mix.")
            for t in sorted(tiers - mixed)
        ]
    if "sti_tiers" in rules and "sti_eligibility" in rules:
        # A-203: NI pays one amount per tier, so every tier with a target has one.
        tiers = {r.tier_code for r in StiTiers.model_validate(rules["sti_tiers"]).rows}
        amounts = StiEligibility.model_validate(rules["sti_eligibility"]).ni_amounts
        given = {a.tier_code for a in amounts}
        errors += [
            FieldError(
                field="sti_eligibility",
                code="ni_amount_missing",
                message=f"{t}: has a target, no NI amount.",
            )
            for t in sorted(tiers - given)
        ]
        if "rating_scale" in rules:
            ni = next(
                (
                    r
                    for r in RatingScale.model_validate(rules["rating_scale"]).rows
                    if r.code == "NI"
                ),
                None,
            )
            low = ni.sti_flat_min_salaries if ni else None
            high = ni.sti_flat_max_salaries if ni else None
            if low is not None and high is not None:
                errors += [
                    FieldError(
                        field="sti_eligibility",
                        code="ni_amount_outside_range",
                        message=(
                            f"{a.tier_code}: NI's {a.salaries} salaries is outside the rating "
                            f"scale's {low} to {high}."
                        ),
                    )
                    for a in amounts
                    if not low <= a.salaries <= high
                ]
    if "matrix_design" in rules:
        design = MatrixDesign.model_validate(rules["matrix_design"])
        graded = {g for band in design.grade_bands for g in band.grades}
        errors += [
            FieldError(
                field="matrix_design",
                code="floor_grade_unknown",
                message=f"The minimum for {f.grade} {f.rating}: {f.grade} is in no grade band.",
            )
            for f in design.floors
            if f.grade not in graded
        ]
    return errors
