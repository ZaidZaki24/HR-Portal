"""Made-up reference files for pay (plan R3-1C), for development only: a
benchmark version, a commission list for the current quarter, and the VEON
Group scorecard for a plan year. Each goes through the same checks and
services as an upload, as the organisation's own Rewards and Finance people
(A-167), so it needs two Rewards people and one Finance person."""

from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy.orm import Session

from app.paydata import service, templates
from app.platform import xlsx
from app.platform.access import Actor, Role
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.scorecards import veon

# Made-up job codes and annual base salaries (PKR) for each grade.
RATES = {
    "L1": ("OPS-ASSOCIATE", "Operations associate", 1_200_000),
    "L2": ("OPS-OFFICER", "Operations officer", 1_800_000),
    "L3": ("SPECIALIST", "Specialist", 2_900_000),
    "L4": ("MANAGER", "Manager", 4_800_000),
    "L5": ("SENIOR-MANAGER", "Senior manager", 7_500_000),
    "ELT": ("EXECUTIVE", "Executive", 30_000_000),
}
VEON_LINES = [
    [1, "Financial", "Group revenue growth", "%", 40, "higher", 6, 90, 100, 115, 6.3],
    [2, "Financial", "Group EBITDA margin", "%", 30, "higher", 42, 95, 100, 110, 41],
    [3, "Customer", "Digital monthly active users", "m", 30, "higher", 120, 90, 100, 120, 131],
]


@dataclass(frozen=True)
class Loaded:
    benchmark_version: int
    commission_quarter: str
    commission_people: int
    veon_lines: int
    veon_results_waiting: int


def _actor(policy: AccessMapPolicy, ref: str) -> Actor:
    return Actor(person_ref=ref, roles=policy.roles_of(ref))


def _stamped(book) -> bytes:  # noqa: ANN001 (an openpyxl workbook)
    """The file, with when it was made on a sheet of its own, so a second run
    is a new file rather than the one already loaded."""
    book.create_sheet("Made").append([f"Made up by load-pay-data at {datetime.now(UTC)}"])
    return xlsx.save(book)


def _benchmark_file(grades: set[str]) -> bytes:
    book, sheet = xlsx.new_sheet(templates.BENCHMARK_SHEET, templates.BENCHMARK_COLUMNS, [12] * 10)
    for grade, (code, title, p50) in RATES.items():
        if grade in grades:
            low, high = round(p50 * 0.85), round(p50 * 1.2)
            sheet.append([code, title, grade, "PKR", low, p50, high, low, p50, high])
    return _stamped(book)


def _commission_file(people: list[tuple[str, str]]) -> bytes:
    book, sheet = xlsx.new_sheet(templates.COMMISSION_SHEET, templates.COMMISSION_COLUMNS, [12] * 3)
    for ref, name in people:
        sheet.append([ref, name, "Retail sales commission"])
    return _stamped(book)


def _veon_file() -> bytes:
    book, sheet = xlsx.new_sheet(veon.SHEET, veon.COLUMNS, [12] * len(veon.COLUMNS))
    for row in VEON_LINES:
        sheet.append(row)
    return xlsx.save(book)


def load(session: Session, veon_year: int, today: date) -> Loaded:
    policy = AccessMapPolicy(session)
    rewards = policy.people_with_role(Role.REWARDS)
    finance = policy.people_with_role(Role.FINANCE)
    if len(rewards) < 2 or not finance:
        raise SystemExit("needs two Rewards people and one Finance person in the access map")
    maker, checker = _actor(policy, rewards[0]), _actor(policy, rewards[1])
    directory = get_people_directory()

    grades = {person.grade for person in directory.all()}
    data = _benchmark_file(grades)
    benchmark = service.load_benchmark(
        policy,
        maker,
        file_name="Made-up benchmark.xlsx",
        survey_name="Made-up market survey",
        survey_date=date(today.year, 1, 1),
        checked=templates.read_benchmark(data),
    )
    service.approve(policy, checker, benchmark.id)

    excluded = set(rewards) | set(finance)
    people = [
        (p.ref, p.display_name)
        for p in directory.all()
        if p.ref not in excluded and policy.entry(p.ref) is not None and p.manager_ref
    ][-2:]
    quarter = service.quarter_of(today)
    commission = service.load_commission(
        policy,
        maker,
        file_name="Made-up commission list.xlsx",
        plan_year=today.year,
        quarter=quarter,
        checked=templates.read_commission(policy, _commission_file(people)),
    )
    service.approve(policy, checker, commission.id)

    loaded_veon = None
    if veon.find(policy, veon_year) is None:
        loaded_veon = veon.load(
            policy,
            _actor(policy, finance[0]),
            plan_year=veon_year,
            file_name="Made-up VEON Group scorecard.xlsx",
            checked=veon.read(_veon_file()),
        )
    return Loaded(
        benchmark_version=benchmark.version_no or 0,
        commission_quarter=f"Q{quarter} {today.year}",
        commission_people=commission.row_count,
        veon_lines=len(loaded_veon.card.lines) if loaded_veon else 0,
        veon_results_waiting=len(loaded_veon.results) if loaded_veon else 0,
    )
