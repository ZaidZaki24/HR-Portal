"""Small shared helpers for plan-year screens: percentages, the default plan
year, and people's names for display.

Every weight and percentage is stored as a fraction (numeric(9,6), 1.000000 =
100%) and spoken as a percentage in the API ("25" means 25%), as the settings
API already does.
"""

from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.platform import runtime_settings
from app.platform.people_source import get_people_directory
from app.platform.working_days import PAKISTAN

HUNDRED = Decimal(100)
FRACTION_PLACES = Decimal("0.000001")


def to_fraction(percent: Decimal) -> Decimal:
    return (percent / HUNDRED).quantize(FRACTION_PLACES)


def to_percent(fraction: Decimal | None) -> Decimal | None:
    if fraction is None:
        return None
    # 0.250000 -> 25, 0.333333 -> 33.3333 (never "2.5E+1")
    return Decimal(format((fraction * HUNDRED).quantize(Decimal("0.0001")).normalize(), "f"))


def plain(value: Decimal | None) -> Decimal | None:
    """A stored measure without its storage padding: 412.500000 -> 412.5."""
    if value is None:
        return None
    return Decimal(format(value.normalize(), "f"))


def percent_text(fraction: Decimal) -> str:
    value = to_percent(fraction)
    return f"{value:f}%"


def default_plan_year(session: Session) -> int:
    """The plan year screens open on: the year the goal-setting window closes
    in, once the CPO has set it (I-4); until then, next calendar year in
    Pakistan time, because goals are set in December for the year ahead
    (plain BRD section 15)."""
    window = runtime_settings.get(session, "goal_setting_window")
    if window is not None:
        return window.closes.year
    return datetime.now(PAKISTAN).year + 1


class PersonName(BaseModel):
    person_ref: str
    display_name: str


def person_name(person_ref: str) -> PersonName:
    person = get_people_directory().get(person_ref)
    return PersonName(
        person_ref=person_ref, display_name=person.display_name if person else person_ref
    )


def unit_name(unit_ref: str | None) -> str | None:
    if unit_ref is None:
        return None
    return get_people_directory().unit_name(unit_ref) or unit_ref
