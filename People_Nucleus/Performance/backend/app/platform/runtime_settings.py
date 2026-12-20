"""Run-time settings: business values changed while the system runs, never in
code (docs/domain_model.md, "setting"). Deployment settings are app/config.py.

Each key is registered here with its type, its starting value and where that
value comes from. Values still "proposed" in the BRD (P-01, P-02, P-06) start
at the BRD's value; the goal-setting window (I-4) starts unset.

- A change is a new row (the old one is kept), needs a reason, takes effect
  immediately (A-6) and writes an audit entry with the old and new values.
- Only the CPO changes settings (DM-09, R-07); everyone signed in reads them.
  Callers check access first with the access policy (DataClass.SETTINGS).
- The settings API speaks in the units people use: the weight limits are
  percentages there ("40"), stored as fractions (0.40) like every weight.
  Code reads typed values with `get` (a Decimal fraction for the weights).
"""

import calendar
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, TypeAdapter, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.agents.registry import AGENT_SPECS
from app.platform import audit
from app.platform.models import AccessMapEntry, Setting
from app.platform.problems import FieldError, ProblemError, field_code, field_message

WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
WEEKDAY_NAMES = dict(
    zip(
        WEEKDAYS,
        ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
        strict=True,
    )
)
Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

HUNDRED = Decimal(100)
FRACTION_PLACES = Decimal("0.000001")  # numeric(9,6), as every weight


class GoalSettingWindow(BaseModel):
    opens: date
    closes: date


Percent = Annotated[Decimal, Field(gt=0, le=100, max_digits=7, decimal_places=4)]


# How the change form asks for a value; the web app picks its control from this.
SettingInput = Literal["date_range", "percent", "number", "weekdays", "dates", "on_off"]


@dataclass(frozen=True)
class SettingSpec:
    key: str
    label: str
    description: str
    basis: str
    scope: Literal["global", "entity"]
    input: SettingInput
    # The value as the API takes it; None allowed only where `optional`.
    api_type: Any
    default: Any  # API form
    display: Callable[[Any], str]
    unit: str | None = None  # shown beside a number field: "%", "working days"
    optional: bool = False
    # API form <-> stored form, where they differ (the weight percentages).
    to_stored: Callable[[Any], Any] = lambda v: v
    to_api: Callable[[Any], Any] = lambda v: v
    # Checks against other settings in force: (session, api value) -> errors.
    cross_check: Callable[[Session, Any], list[FieldError]] | None = None
    # Where the Settings screen lists it, and a note beside it ("Not built yet").
    group: Literal["general", "ai_agents"] = "general"
    note: str | None = None


def _pct_to_fraction(value: Decimal) -> str:
    return str((Decimal(value) / HUNDRED).quantize(FRACTION_PLACES))


def _fraction_to_pct(value: str) -> Decimal:
    pct = Decimal(value) * HUNDRED
    # 40, not 4E+1 or 40.0000000; 12.5, not 12.5000000.
    return pct.quantize(Decimal(1)) if pct == pct.to_integral_value() else pct.normalize()


def _pct_display(value: Decimal) -> str:
    return f"{Decimal(value).normalize():f}%"


def _days(n: int) -> str:
    return f"{n} working day{'s' if n != 1 else ''}"


def _date_display(d: date) -> str:
    return f"{d.day} {d:%b %Y}"


def _window_display(value: GoalSettingWindow | None) -> str:
    if value is None:
        return "Not set"
    return f"{_date_display(value.opens)} to {_date_display(value.closes)}"


def _weekend_display(days: list[str]) -> str:
    return ", ".join(WEEKDAY_NAMES[d] for d in days) if days else "None"


def _holidays_display(days: list[date]) -> str:
    if not days:
        return "None"
    shown = ", ".join(_date_display(d) for d in days[:3])
    more = len(days) - 3
    return shown + (f" and {more} more" if more > 0 else "")


def _window_check(_: Session, value: GoalSettingWindow | None) -> list[FieldError]:
    if value is not None and value.closes <= value.opens:
        return [
            FieldError(
                field="value.closes",
                code="window_closes_before_opens",
                message="Must be after the date it opens.",
            )
        ]
    return []


def _round_check(half: int) -> Callable[[Session, GoalSettingWindow | None], list[FieldError]]:
    """An upward pulse round (A-46): closes after it opens, and opens in its
    own half of the year (H1 January to June, H2 July to December)."""

    def check(session: Session, value: GoalSettingWindow | None) -> list[FieldError]:
        errors = _window_check(session, value)
        if value is not None and (value.opens.month <= 6) != (half == 1):
            months = "January to June" if half == 1 else "July to December"
            errors.append(
                FieldError(
                    field="value.opens",
                    code="round_opens_in_other_half",
                    message=f"Must open between {months}.",
                )
            )
        return errors

    return check


def _round_spec(half: int) -> SettingSpec:
    return SettingSpec(
        key=f"upward_pulse_h{half}",
        label=f"Upward feedback round, H{half}",
        description=(
            "When direct reports can give upward feedback about their manager in the "
            f"{'first' if half == 1 else 'second'} half of the year. Nothing opens until it is set."
        ),
        basis='Plain BRD section 6: "a twice-yearly pulse"; A-46 (owner, 11 Oct 2026)',
        scope="global",
        input="date_range",
        api_type=GoalSettingWindow,
        default=None,
        optional=True,
        display=_window_display,
        to_stored=lambda v: None if v is None else v.model_dump(mode="json"),
        to_api=lambda v: None if v is None else GoalSettingWindow.model_validate(v),
        cross_check=_round_check(half),
    )


def _weight_check(key: str) -> Callable[[Session, Decimal], list[FieldError]]:
    def check(session: Session, value: Decimal) -> list[FieldError]:
        if key == "kpi_weight_min":
            other = api_value(session, "kpi_weight_max")
            if value >= other:
                return [
                    FieldError(
                        field="value",
                        code="weight_min_not_below_max",
                        message=f"Must be below the maximum, {_pct_display(other)}.",
                    )
                ]
        else:
            other = api_value(session, "kpi_weight_min")
            if value <= other:
                return [
                    FieldError(
                        field="value",
                        code="weight_max_not_above_min",
                        message=f"Must be above the minimum, {_pct_display(other)}.",
                    )
                ]
        return []

    return check


def _days_check(key: str) -> Callable[[Session, int], list[FieldError]]:
    def check(session: Session, value: int) -> list[FieldError]:
        if key == "kpi_nudge_after_working_days":
            escalate = api_value(session, "kpi_escalate_after_working_days")
            if value >= escalate:
                return [
                    FieldError(
                        field="value",
                        code="nudge_not_before_escalation",
                        message=f"Must be fewer than the escalation, {_days(escalate)}.",
                    )
                ]
        else:
            nudge = api_value(session, "kpi_nudge_after_working_days")
            if value <= nudge:
                return [
                    FieldError(
                        field="value",
                        code="escalation_not_after_nudge",
                        message=f"Must be more than the nudge, {_days(nudge)}.",
                    )
                ]
        return []

    return check


def _reminder_check(key: str) -> Callable[[Session, int], list[FieldError]]:
    """The second feedback-request reminder comes after the first (A-36)."""

    def check(session: Session, value: int) -> list[FieldError]:
        if key == "feedback_request_reminder_working_days":
            second = api_value(session, "feedback_request_second_reminder_working_days")
            if value >= second:
                return [
                    FieldError(
                        field="value",
                        code="first_reminder_not_before_second",
                        message=f"Must be fewer than the second reminder, {_days(second)}.",
                    )
                ]
        else:
            first = api_value(session, "feedback_request_reminder_working_days")
            if value <= first:
                return [
                    FieldError(
                        field="value",
                        code="second_reminder_not_after_first",
                        message=f"Must be more than the first reminder, {_days(first)}.",
                    )
                ]
        return []

    return check


def _years(n: int) -> str:
    return f"{n} year{'s' if n != 1 else ''}"


def _weekend_order(days: list[str]) -> list[str]:
    return sorted(set(days), key=WEEKDAYS.index)


def _weekend_check(_: Session, days: list[str]) -> list[FieldError]:
    if len(set(days)) == len(WEEKDAYS):
        return [
            FieldError(
                field="value",
                code="no_working_days",
                message="Leave at least one working day.",
            )
        ]
    return []


def _on_off(on: bool) -> str:
    return "On" if on else "Off"


def _agent_switches() -> list[SettingSpec]:
    """Two off switches per registered agent (R-07; A-41, A-45): one that
    pauses it in every entity at once, and one per entity. An agent is on for
    an entity only when both are on. Agents not built yet are listed already,
    so the CPO can set them before they arrive."""
    specs = []
    for agent in AGENT_SPECS.values():
        note = None if agent.live else "Not built yet"
        specs += [
            SettingSpec(
                key=f"agent_enabled_everywhere.{agent.name}",
                label=f"{agent.label}, every entity",
                description=(
                    f"Whether the {agent.label} works at all. Off pauses it in every "
                    "entity at once, whatever each entity's switch says."
                ),
                basis="A-45 (owner, 9 Oct 2026); R-07; plain BRD section 11",
                scope="global",
                input="on_off",
                api_type=bool,
                default=True,
                display=_on_off,
                group="ai_agents",
                note=note,
            ),
            SettingSpec(
                key=f"agent_enabled.{agent.name}",
                label=agent.label,
                description=f"Whether the {agent.label} works for people in this entity.",
                basis="R-07: the CPO switches each agent off per entity (plain BRD section 11)",
                scope="entity",
                input="on_off",
                api_type=bool,
                default=True,
                display=_on_off,
                group="ai_agents",
                note=note,
            ),
        ]
    return specs


SPECS: dict[str, SettingSpec] = {
    spec.key: spec
    for spec in (
        SettingSpec(
            key="goal_setting_window",
            label="Goal-setting window",
            description="When employees can enter and submit their KPIs for the year.",
            basis="I-4: the cycle calendar is still to be supplied; set by the CPO",
            scope="global",
            input="date_range",
            api_type=GoalSettingWindow,
            default=None,
            optional=True,
            display=_window_display,
            to_stored=lambda v: None if v is None else v.model_dump(mode="json"),
            to_api=lambda v: None if v is None else GoalSettingWindow.model_validate(v),
            cross_check=_window_check,
        ),
        SettingSpec(
            key="salary_review_window",
            label="Salary-review window",
            description=(
                "While it is open, line managers and skip-level managers see the pay of the "
                "people in their line. Unset means closed."
            ),
            basis=(
                "A-178: section 12 gives the line manager pay 'during the review window'; "
                "I-4 (the cycle calendar) is still to be supplied; set by the CPO"
            ),
            scope="global",
            input="date_range",
            api_type=GoalSettingWindow,
            default=None,
            optional=True,
            display=_window_display,
            to_stored=lambda v: None if v is None else v.model_dump(mode="json"),
            to_api=lambda v: None if v is None else GoalSettingWindow.model_validate(v),
            cross_check=_window_check,
        ),
        # Release 3: ratings (plan R3-2A).
        SettingSpec(
            key="rating_window",
            label="Rating window",
            description=(
                "While it is open, employees self-assess, and managers and skip-level managers "
                "propose and adjust ratings. Calibration and the lock are not limited by it. "
                "Unset means closed."
            ),
            basis="A-192 (owner, 29 Oct 2026); IN-05, the cycle calendar, is still to be supplied",
            scope="global",
            input="date_range",
            api_type=GoalSettingWindow,
            default=None,
            optional=True,
            display=_window_display,
            to_stored=lambda v: None if v is None else v.model_dump(mode="json"),
            to_api=lambda v: None if v is None else GoalSettingWindow.model_validate(v),
            cross_check=_window_check,
        ),
        SettingSpec(
            key="rating_dispute_working_days",
            label="A released rating may be disputed within",
            description=(
                "Working days after the ratings release date in which a person may dispute their "
                "rating. The panel's outcome is final (no escalation, A-321)."
            ),
            basis="P-07: 10 working days (proposed, plain BRD sections 4 and 8); A-197, A-321",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=10,
            display=_days,
        ),
        SettingSpec(
            key="pay_dispute_working_days",
            label="A released pay letter may be disputed within",
            description=(
                "Working days after the pay release date in which a person may dispute their "
                "bonus, merit or promotion increase, and after the HRBP's decision in which they "
                "may take it to the CPO."
            ),
            basis="A-290 (owner, 11 Nov 2026): 10 working days, apart from the ratings' days",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=10,
            display=_days,
        ),
        SettingSpec(
            key="long_leave_protection",
            label="Rating protection on long leave",
            description=(
                "Whether a rule protects the rating of someone on long leave. Nothing acts on it "
                "until the rule is defined with Legal: leave is recorded and shown only."
            ),
            basis="D-G: to be defined with Legal (plain BRD section 8); A-199",
            scope="global",
            input="on_off",
            api_type=bool,
            default=False,
            display=_on_off,
            note="Nothing behind it until D-G",
        ),
        # Plan R3-2D (A-316): the comment every rating proposal and change carries.
        SettingSpec(
            key="rating_comment_min_chars",
            label="A rating's comment is at least",
            description=(
                "Every proposal, change, send-back and proposed change of a rating needs a reason "
                "code and a comment of at least this many characters; it is not saved otherwise."
            ),
            basis="Calibration Authority Matrix section 8: at least 50 characters; A-316",
            scope="global",
            input="number",
            unit="characters",
            api_type=Annotated[int, Field(ge=1, le=500)],
            default=50,
            display=lambda v: f"{v} characters",
        ),
        # Plan R3-2D slice 3 (A-319): each stage's time-box, in working days.
        SettingSpec(
            key="rating_stage_s1_working_days",
            label="S1, the manager's proposals within",
            description=(
                "Working days from when the rating window opens, or a rating goes back to its "
                "manager. "
                "Past them the owner is told; two working days later the next level and the "
                "CPO. Nothing is blocked."
            ),
            basis="Matrix section 4: 5 working days (a placeholder until O6); A-319",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=5,
            display=_days,
        ),
        SettingSpec(
            key="rating_stage_s2_working_days",
            label="S2, the department's calibration within",
            description=(
                "Working days from when the department's last proposal is in. "
                "Past them the owner is told; two working days later the next level and the "
                "CPO. Nothing is blocked."
            ),
            basis="Matrix section 4: 3 working days (a placeholder until O6); A-319",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=3,
            display=_days,
        ),
        SettingSpec(
            key="rating_stage_s3_working_days",
            label="S3, the division's calibration within",
            description=(
                "Working days from when the division's last department is approved (or its last "
                "proposal, where no head of department). "
                "Past them the owner is told; two working days later the next level and the "
                "CPO. Nothing is blocked."
            ),
            basis="Matrix section 4: 3 working days (a placeholder until O6); A-319",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=3,
            display=_days,
        ),
        SettingSpec(
            key="rating_stage_s4_working_days",
            label="S4, the leadership table within",
            description=(
                "Working days from when the last division is approved. "
                "Past them the owner is told; two working days later the next level and the "
                "CPO. Nothing is blocked."
            ),
            basis="Matrix section 4: 2 working days (a placeholder until O6); A-319",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=2,
            display=_days,
        ),
        SettingSpec(
            key="rating_stage_s5_working_days",
            label="S5, the lock within",
            description=(
                "Working days from when the Group CEO signs the leadership table off. "
                "Past them the owner is told; two working days later the next level and the "
                "CPO. Nothing is blocked."
            ),
            basis="Matrix section 4: 1 working days (a placeholder until O6); A-319",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=1,
            display=_days,
        ),
        SettingSpec(
            key="rating_stage_s8_working_days",
            label="S8, a dispute's outcome within",
            description=(
                "Working days from when the person files the dispute. "
                "Past them the owner is told; two working days later the next level and the "
                "CPO. Nothing is blocked."
            ),
            basis="Matrix section 4: 15 working days (a placeholder until O6); A-319",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=15,
            display=_days,
        ),
        # Plan R3-2D slice 3 (A-320): the smallest group the ratings' fairness test compares.
        SettingSpec(
            key="fairness_min_group",
            label="The ratings' fairness test compares groups of at least",
            description=(
                "A smaller group is shown, marked too small to conclude, and never compared. "
                "The test on increments keeps its own 5."
            ),
            basis="Matrix 10a: 30 people; A-320 (replaces A-253's 5 for ratings)",
            scope="global",
            input="number",
            unit="people",
            api_type=Annotated[int, Field(ge=2, le=500)],
            default=30,
            display=lambda v: f"{v} people",
        ),
        SettingSpec(
            key="kpi_weight_min",
            label="Smallest weight for one KPI",
            description="No single KPI may carry less of a person's weight than this.",
            basis="P-01: 5% (proposed, plain BRD section 5)",
            scope="global",
            input="percent",
            unit="%",
            api_type=Percent,
            default=Decimal(5),
            display=_pct_display,
            to_stored=_pct_to_fraction,
            to_api=_fraction_to_pct,
            cross_check=_weight_check("kpi_weight_min"),
        ),
        SettingSpec(
            key="kpi_weight_max",
            label="Largest weight for one KPI",
            description="No single KPI may carry more of a person's weight than this.",
            basis="P-01: 40% (proposed, plain BRD section 5)",
            scope="global",
            input="percent",
            unit="%",
            api_type=Percent,
            default=Decimal(40),
            display=_pct_display,
            to_stored=_pct_to_fraction,
            to_api=_fraction_to_pct,
            cross_check=_weight_check("kpi_weight_max"),
        ),
        SettingSpec(
            key="kpi_nudge_after_working_days",
            label="Nudge the manager after",
            description="Working days a submitted KPI waits before its manager is nudged.",
            basis="P-02: 5 working days (proposed, Developer BRD 5.1 *)",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=5,
            display=_days,
            cross_check=_days_check("kpi_nudge_after_working_days"),
        ),
        SettingSpec(
            key="kpi_escalate_after_working_days",
            label="Escalate to the skip-level after",
            description="Working days a submitted KPI waits before it goes to the skip-level.",
            basis="P-02: 10 working days (proposed, Developer BRD 5.1 *)",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=2, le=90)],
            default=10,
            display=_days,
            cross_check=_days_check("kpi_escalate_after_working_days"),
        ),
        SettingSpec(
            key="progress_reminder_working_day",
            label="Remind about monthly progress on",
            description=(
                "The working day of each month from which people are reminded "
                "of progress not yet recorded for the month before."
            ),
            basis="A-16 (owner, 9 Oct 2026): the 3rd working day",
            scope="global",
            input="number",
            unit="working day of the month",
            api_type=Annotated[int, Field(ge=1, le=15)],
            default=3,
            display=lambda n: f"Working day {n} of the month",
        ),
        SettingSpec(
            key="weights_reminder_working_days_before_close",
            label="Remind about weights before the window closes",
            description=(
                "Working days before the goal-setting window closes from which people "
                "whose KPI weights do not total 100% are reminded."
            ),
            basis="A-17 (owner, 9 Oct 2026): 5 working days; DM-07",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=30)],
            default=5,
            display=_days,
        ),
        SettingSpec(
            key="working_week_weekend_days",
            label="Weekend days",
            description="Days that do not count as working days for nudges and escalations.",
            basis="U-06 (owner, 7 Oct 2026): Monday to Friday are working days",
            scope="global",
            input="weekdays",
            api_type=list[Weekday],
            default=["sat", "sun"],
            display=_weekend_display,
            to_stored=_weekend_order,
            cross_check=_weekend_check,
        ),
        SettingSpec(
            key="holidays",
            label="Holidays",
            description="Dates that do not count as working days, such as public holidays.",
            basis="U-06 (owner, 7 Oct 2026): a holiday list kept by the CPO",
            scope="global",
            input="dates",
            api_type=Annotated[list[date], Field(max_length=100)],
            default=[],
            display=_holidays_display,
            to_stored=lambda days: [d.isoformat() for d in sorted(set(days))],
            to_api=lambda days: [date.fromisoformat(d) for d in days],
        ),
        SettingSpec(
            key="audit_retention_years",
            label="Keep the audit log for",
            description="How long audit entries are kept. Nothing is removed in release 1 (A-4).",
            basis="P-06: 7 years (proposed, plain BRD section 13; Legal to confirm)",
            scope="global",
            input="number",
            unit="years",
            api_type=Annotated[int, Field(ge=1, le=50)],
            default=7,
            display=lambda n: f"{n} year{'s' if n != 1 else ''}",
        ),
        SettingSpec(
            key="break_glass_max_days",
            label="Break-glass access lasts at most",
            description=(
                "The longest an HRBP or Compliance may be given break-glass access to "
                "someone's goals, counted in calendar days from the day it is approved."
            ),
            basis="A-20 (owner, 9 Oct 2026): 7 days; plain BRD section 12 says only time-limited",
            scope="global",
            input="number",
            unit="days",
            api_type=Annotated[int, Field(ge=1, le=90)],
            default=7,
            display=lambda n: f"{n} day{'s' if n != 1 else ''}",
        ),
        SettingSpec(
            key="acceptance_report_working_day",
            label="Tell readers the AI acceptance report is ready on",
            description=(
                "The working day of each month from which the People Committee, the CPO, "
                "the Group CEO and HRBPs are told last month's acceptance figures are ready."
            ),
            basis="A-29 (owner, 9 Oct 2026): the 3rd working day; R-09",
            scope="global",
            input="number",
            unit="working day of the month",
            api_type=Annotated[int, Field(ge=1, le=15)],
            default=3,
            display=lambda n: f"Working day {n} of the month",
        ),
        # Release 2: feedback and check-ins (plan R2-1A registers them; R2-2A
        # and R2-2B use them). Values the BRD marks proposed start at its value.
        SettingSpec(
            key="checkin_recording_allowed",
            label="Check-ins may be recorded",
            description=(
                "Whether a check-in may be recorded and transcribed when both people "
                "consent. Off means notes only."
            ),
            basis="D-J: opt-in recording, both people consent (plain BRD section 6; Legal to rule)",
            scope="global",
            input="on_off",
            api_type=bool,
            default=True,
            display=lambda on: "On" if on else "Off",
        ),
        SettingSpec(
            key="checkins_min_per_quarter",
            label="Check-ins each quarter, at least",
            description="How many check-ins a manager holds with each direct report every quarter.",
            basis="P-03: one a quarter (proposed, plain BRD section 6)",
            scope="global",
            input="number",
            unit="check-ins",
            api_type=Annotated[int, Field(ge=1, le=6)],
            default=1,
            display=lambda n: f"{n} check-in{'s' if n != 1 else ''}",
        ),
        SettingSpec(
            key="checkin_nudge_quarter_day",
            label="Nudge managers about check-ins on",
            description=(
                "The calendar day of each quarter on which a manager who has not yet held "
                "a check-in with a direct report that quarter is nudged."
            ),
            basis="P-03: day 80 (proposed, plain BRD section 6); A-37 (owner, 9 Oct 2026)",
            scope="global",
            input="number",
            unit="day of the quarter",
            api_type=Annotated[int, Field(ge=1, le=92)],
            default=80,
            display=lambda n: f"Day {n} of the quarter",
        ),
        SettingSpec(
            key="checkin_slot_minutes",
            label="A suggested check-in slot lasts",
            description="How long each time the Feedback Agent suggests for a check-in is.",
            basis="A-73 (owner, 11 Oct 2026): 30 minutes; plain BRD section 6",
            scope="global",
            input="number",
            unit="minutes",
            api_type=Annotated[int, Field(ge=15, le=120, multiple_of=15)],
            default=30,
            display=lambda n: f"{n} minutes",
        ),
        SettingSpec(
            key="checkin_slot_suggestions",
            label="Check-in slots suggested at a time",
            description="How many times the Feedback Agent suggests, at most one a day.",
            basis="A-73 (owner, 11 Oct 2026): 3; plain BRD section 6",
            scope="global",
            input="number",
            unit="slots",
            api_type=Annotated[int, Field(ge=1, le=5)],
            default=3,
            display=lambda n: f"{n} slots",
        ),
        SettingSpec(
            key="checkin_slot_window_working_days",
            label="Suggest check-in slots within",
            description=(
                "How many working days, from the day the manager chooses, the Feedback "
                "Agent looks through for a time when both people are free."
            ),
            basis="A-73 (owner, 11 Oct 2026): 10 working days; plain BRD section 6",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=30)],
            default=10,
            display=_days,
        ),
        SettingSpec(
            key="summary_confirm_working_days",
            label="Employees confirm a check-in summary within",
            description="Working days the employee has to confirm or comment on a summary.",
            basis="P-04: 5 working days (plain BRD section 6; proposed, Developer BRD 5.1 *)",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=30)],
            default=5,
            display=_days,
        ),
        SettingSpec(
            key="transcript_keep_days",
            label="Delete a transcript at the latest after",
            description=(
                "Days a check-in transcript is kept if its summary is not confirmed "
                "first; it is deleted on confirmation."
            ),
            basis="P-05: 30 days at most (proposed, plain BRD sections 6 and 13; Legal to confirm)",
            scope="global",
            input="number",
            unit="days",
            api_type=Annotated[int, Field(ge=1, le=30)],
            default=30,
            display=lambda n: f"{n} day{'s' if n != 1 else ''}",
        ),
        SettingSpec(
            key="summary_keep_years_after_cycle",
            label="Keep check-in summaries and feedback for",
            description="Years after the end of the cycle that summaries and feedback are kept.",
            basis="P-06: the cycle plus 2 years (proposed, plain BRD section 13); A-31",
            scope="global",
            input="number",
            unit="years after the cycle",
            api_type=Annotated[int, Field(ge=1, le=10)],
            default=2,
            display=_years,
        ),
        SettingSpec(
            key="feedback_request_reminder_working_days",
            label="Remind people asked for feedback after",
            description="Working days after a feedback request before the first reminder.",
            basis="Plain BRD section 6: after 5 days; A-36 (owner, 9 Oct 2026): working days",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=1, le=60)],
            default=5,
            display=_days,
            cross_check=_reminder_check("feedback_request_reminder_working_days"),
        ),
        SettingSpec(
            key="feedback_request_second_reminder_working_days",
            label="Remind them again after",
            description="Working days after a feedback request before the second reminder.",
            basis="Plain BRD section 6: after 10 days; A-36 (owner, 9 Oct 2026): working days",
            scope="global",
            input="number",
            unit="working days",
            api_type=Annotated[int, Field(ge=2, le=90)],
            default=10,
            display=_days,
            cross_check=_reminder_check("feedback_request_second_reminder_working_days"),
        ),
        SettingSpec(
            key="self_reflection_prompt_working_day",
            label="Prompt everyone to write a self-reflection on",
            description=(
                "The working day of each month from which everyone who has not yet written a "
                "self-reflection that month is prompted to."
            ),
            basis='Plain BRD section 6: "a monthly prompt"; A-49 (owner, 11 Oct 2026): day 1',
            scope="global",
            input="number",
            unit="working day of the month",
            api_type=Annotated[int, Field(ge=1, le=15)],
            default=1,
            display=lambda n: f"Working day {n} of the month",
        ),
        _round_spec(1),
        _round_spec(2),
        # Release 2: the Scorecard Forecast Agent (plan R2-3C).
        SettingSpec(
            key="forecast_first_month",
            label="The scorecard forecast starts once this month is closed",
            description=(
                "The first month whose close gives a year-end forecast and an ELT note: 3 is March."
            ),
            basis='Plain BRD section 7: "from month three onwards"; A-138 (owner, 26 Oct 2026)',
            scope="global",
            input="number",
            unit="month of the year",
            api_type=Annotated[int, Field(ge=1, le=11)],
            default=3,
            display=lambda n: f"Month {n} ({calendar.month_name[n]})",
        ),
        # Release 3: the engine's nightly check (plan R3-1A).
        SettingSpec(
            key="calc_replay_sample_size",
            label="Calculations replayed each night",
            description=(
                "How many stored calculations the nightly check runs again, to show they "
                "still give the same result."
            ),
            basis=(
                'Developer BRD NFR-09 *: "a nightly job replays a sample"; '
                "50 proposed (A-162, owner, 26 Oct 2026)"
            ),
            scope="global",
            input="number",
            unit="calculations",
            api_type=Annotated[int, Field(ge=1, le=1000)],
            default=50,
            display=lambda n: f"{n} calculation{'s' if n != 1 else ''}",
        ),
        *_agent_switches(),
        SettingSpec(
            key="idempotency_key_hours",
            label="Remember repeated requests for",
            description="How long a write's answer is kept, so a repeat is not done twice.",
            basis="T-14 (owner, 7 Oct 2026)",
            scope="global",
            input="number",
            unit="hours",
            api_type=Annotated[int, Field(ge=1, le=720)],
            default=24,
            display=lambda n: f"{n} hour{'s' if n != 1 else ''}",
        ),
    )
}


def spec_for(key: str) -> SettingSpec:
    spec = SPECS.get(key)
    if spec is None:
        raise ProblemError(404, "not_found")
    return spec


def _adapter(spec: SettingSpec) -> TypeAdapter[Any]:
    return TypeAdapter(spec.api_type)


# ---- reading ------------------------------------------------------------------


def entities(session: Session) -> list[str]:
    """Entities with anyone in the access map: the scopes of per-entity settings."""
    return sorted(session.scalars(select(AccessMapEntry.entity_ref).distinct()))


def row_in_force(session: Session, key: str, scope_ref: str | None = None) -> Setting | None:
    stmt = (
        select(Setting)
        .where(Setting.key == key, Setting.valid_from <= func.clock_timestamp())
        .order_by(Setting.valid_from.desc())
        .limit(1)
    )
    stmt = stmt.where(
        Setting.scope_ref.is_(None) if scope_ref is None else Setting.scope_ref == scope_ref
    )
    return session.scalars(stmt).first()


def api_value(session: Session, key: str, scope_ref: str | None = None) -> Any:
    """The value in force, as the settings API shows it."""
    spec = SPECS[key]
    row = row_in_force(session, key, scope_ref)
    if row is None:
        return spec.default
    return spec.to_api(row.value["value"])


def get(session: Session, key: str, scope_ref: str | None = None) -> Any:
    """The value in force, as code uses it: weights as Decimal fractions,
    dates as dates. Per-entity keys fall back to the default for an entity
    with no row."""
    value = api_value(session, key, scope_ref)
    if key in ("kpi_weight_min", "kpi_weight_max"):
        return Decimal(_pct_to_fraction(value))
    return value


def history(session: Session, key: str, scope_ref: str | None = None) -> list[Setting]:
    """Every change to one setting, newest first."""
    stmt = select(Setting).where(Setting.key == key).order_by(Setting.valid_from.desc())
    stmt = stmt.where(
        Setting.scope_ref.is_(None) if scope_ref is None else Setting.scope_ref == scope_ref
    )
    return list(session.scalars(stmt))


def etag(row: Setting | None) -> str:
    return f'"{row.id}"' if row is not None else '"default"'


# ---- changing -----------------------------------------------------------------


def _parse(spec: SettingSpec, value: Any) -> Any:
    if value is None and spec.optional:
        return None
    try:
        return _adapter(spec).validate_python(value)
    except ValidationError as exc:
        errors = []
        for e in exc.errors():
            names = [str(p) for p in e["loc"] if isinstance(p, str)]
            items = [p for p in e["loc"] if isinstance(p, int)]
            message = field_message(e)
            if items:  # a list entry, such as one holiday: say which line
                message = f"Line {items[0] + 1}: {message}"
            errors.append(
                FieldError(field=".".join(["value", *names]), code=field_code(e), message=message)
            )
        raise ProblemError(422, "validation_failed", "Some answers need changing.", errors) from exc


def change(
    session: Session,
    *,
    key: str,
    value: Any,
    scope_ref: str | None,
    reason: str,
    changed_by: str,
    if_match: str | None = None,
) -> Setting:
    """Record a new value for a setting. The caller has checked access.
    Raises ProblemError for anything wrong with the request."""
    spec = spec_for(key)
    if spec.scope == "entity":
        if scope_ref is None or scope_ref not in entities(session):
            raise ProblemError(
                422,
                "validation_failed",
                "Some answers need changing.",
                [FieldError(field="scope_ref", code="unknown_entity", message="Choose an entity.")],
            )
    elif scope_ref is not None:
        raise ProblemError(
            422,
            "validation_failed",
            "Some answers need changing.",
            [
                FieldError(
                    field="scope_ref",
                    code="not_per_entity",
                    message="This setting is the same for every entity.",
                )
            ],
        )

    current = row_in_force(session, key, scope_ref)
    if if_match is not None and if_match != etag(current):
        raise ProblemError(
            412,
            "stale_version",
            "Someone changed this setting after you opened it. "
            "Reopen it to see the value in force.",
        )

    parsed = _parse(spec, value)
    if spec.cross_check is not None:
        errors = spec.cross_check(session, parsed)
        if errors:
            raise ProblemError(422, errors[0].code, "Some answers need changing.", errors)

    old_api = api_value(session, key, scope_ref)
    row = Setting(
        key=key,
        scope_type=spec.scope,
        scope_ref=scope_ref,
        value={"value": spec.to_stored(parsed)},
        valid_from=func.clock_timestamp(),
        changed_by=changed_by,
        changed_at=func.clock_timestamp(),
        reason=reason,
    )
    session.add(row)
    session.flush()
    session.refresh(row)
    new_api = spec.to_api(row.value["value"])
    audit.record(
        session,
        who=audit.person(changed_by),
        action="change",
        subject_type="setting",
        subject_id=key if scope_ref is None else f"{key}:{scope_ref}",
        reason=reason,
        detail={
            "key": key,
            "scope_ref": scope_ref,
            "old": json_value(key, old_api),
            "new": json_value(key, new_api),
        },
    )
    return row


def display(key: str, api: Any) -> str:
    return SPECS[key].display(api)


def json_value(key: str, api: Any) -> Any:
    """The API form as JSON (decimals and dates as strings)."""
    if api is None:
        return None
    return _adapter(SPECS[key]).dump_python(api, mode="json")


def all_rows(session: Session) -> list[tuple[SettingSpec, str | None, Setting | None]]:
    """Every setting and scope the screen lists, with the row in force (None
    while the starting value applies). Per-entity keys get one row per entity."""
    rows: list[tuple[SettingSpec, str | None, Setting | None]] = []
    known_entities = entities(session)
    for spec in SPECS.values():
        scopes: list[str | None] = list(known_entities) if spec.scope == "entity" else [None]
        for scope_ref in scopes:
            rows.append((spec, scope_ref, row_in_force(session, spec.key, scope_ref)))
    return rows
