"""What a KPI says: its type and measure (plain BRD section 5; docs/api_contract.md,
`KpiContent`). Shared by team KPIs (plan 2A) and individual KPIs (plan 2B),
so both follow the same rules.

Rules beyond each field's own shape (proposed, plan 2A):
- Higher-is-better and lower-is-better KPIs need a target.
- Higher is better: threshold <= target <= stretch. Lower is better: the
  other way round (threshold >= target >= stretch).
- A milestone needs a due date.
"""

from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.platform.problems import FieldError, ProblemError

KpiType = Literal["quant_up", "quant_down", "milestone", "qualitative"]
Measure = Annotated[Decimal, Field(max_digits=20, decimal_places=6)]

CONTENT_FIELDS = (
    "kpi_type",
    "name",
    "unit",
    "baseline",
    "threshold",
    "target",
    "stretch",
    "due_date",
    "evidence_source",
)


class KpiContent(BaseModel):
    kpi_type: KpiType
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    unit: Annotated[str, StringConstraints(strip_whitespace=True, max_length=50)] | None = None
    baseline: Measure | None = None
    threshold: Measure | None = None
    target: Measure | None = None
    stretch: Measure | None = None
    due_date: date | None = None
    evidence_source: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None
    ) = None


def content_errors(content: KpiContent, prefix: str = "content.") -> list[FieldError]:
    errors: list[FieldError] = []

    def add(field: str, code: str, message: str) -> None:
        errors.append(FieldError(field=prefix + field, code=code, message=message))

    if content.kpi_type in ("quant_up", "quant_down"):
        if content.target is None:
            add("target", "target_required", "A target is required for a measured KPI.")
        else:
            up = content.kpi_type == "quant_up"
            if content.threshold is not None and (
                content.threshold > content.target if up else content.threshold < content.target
            ):
                add(
                    "threshold",
                    "threshold_beyond_target",
                    "Threshold must be below the target."
                    if up
                    else "Threshold must be above the target (lower is better).",
                )
            if content.stretch is not None and (
                content.stretch < content.target if up else content.stretch > content.target
            ):
                add(
                    "stretch",
                    "stretch_short_of_target",
                    "Stretch must be above the target."
                    if up
                    else "Stretch must be below the target (lower is better).",
                )
    if content.kpi_type == "milestone" and content.due_date is None:
        add("due_date", "due_date_required", "A milestone needs a due date.")
    return errors


def check_content(content: KpiContent, prefix: str = "content.") -> None:
    errors = content_errors(content, prefix)
    if errors:
        code = errors[0].code if len({e.code for e in errors}) == 1 else "validation_failed"
        raise ProblemError(422, code, "Some answers need changing.", errors)


def as_columns(content: KpiContent) -> dict[str, object]:
    """Blank text becomes empty (None), as stored."""
    values = content.model_dump()
    return {k: (None if values[k] == "" else values[k]) for k in CONTENT_FIELDS}
