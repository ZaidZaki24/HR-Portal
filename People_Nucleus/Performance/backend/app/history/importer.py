"""Loads ENABLE's reports into the history tables (I-12; owner's answers
A-218 to A-221 of 2 Nov 2026; docs/domain_model.md, "ENABLE history").

One plan year at a time, from a folder of ENABLE's Excel reports, found by
name (`REPORTS`); a report that is missing is skipped and counted. Columns
are found by their heading, case and spacing aside.

- People (A-218): a row is kept only when its employee number maps to a
  person in the access map (`ref_for`); everyone else is left out and
  counted. Names, emails, region, city and employee numbers are never kept.
- Goals: each person's goals from EmployeeGoals, joined on the same title
  with GoalSubmitToManager (which adds the cascade flag, due date and
  milestones); a goal only the second report holds is kept too. Its blank
  saved drafts are skipped.
- Team links: GoalsLinkWithTeam, joined with GoalAssignment on leader, title
  and member (the member's KPI text and target date); kept when both people
  are kept.
- Reviews: one per person and half from the status report, the goal-detail
  and competency reports filling in any the status report lacks. A review's
  goal points at the person's goal of that year with the same title, when
  exactly one has it.
- Final ratings: ENABLE's words kept; the code is EE, ME, NI or U.

Text is cleaned: `<br />` becomes a new line; UTF-8 read as Windows-1252
(`â€™`) is repaired; `-`, `NULL` and Excel's `#NAME?` are empty (the last
counted). ENABLE's times are Pakistan time. Weights are kept as ENABLE had
them, never checked against today's rules.

A reload of a year deletes that year's load before it; its rows go with it.
"""

import hashlib
import re
import uuid
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.history.models import (
    EnableGoal,
    EnableGoalLink,
    EnableImport,
    EnablePersonYear,
    EnableRating,
    EnableReview,
    EnableReviewCompetency,
    EnableReviewGoal,
)
from app.platform import audit
from app.platform.models import AccessMapEntry
from app.platform.working_days import PAKISTAN

DEFAULT_YEARS = (2024, 2025, 2026)  # A-219

# Each report, by file name for a plan year (glob patterns).
REPORTS = {
    "goals": "EmployeeGoals-{year}.xlsx",
    "submit": "GoalSubmitToManagerReport{year}*.xlsx",
    "links": "GoalsLinkWithTeam-{year}.xlsx",
    "assignment": "GoalAssignmentReport{year}*.xlsx",
    "review_status": "Self-EvaluationStatusReport-{year}*.xlsx",
    "review_goals": "Self-EvaluationGoalDetailReport-{year}*.xlsx",
    "competencies": "Self-EvaluationCompetencyDetailReport*{year}*.xlsx",
    "ratings": "FinalPerformanceRating*.xlsx",  # several years: rows by their Year
}

GOAL_STATUSES = {"approved", "submitted", "saved", "rejected"}
REVIEW_STATUSES = {
    "closed": "closed",
    "submitted by employee": "submitted_by_employee",
    "saved by employee": "saved_by_employee",
}
VALUES_LEVELS = ("embodies", "demonstrates", "compromises")  # first word of ENABLE's words
GOAL_LEVELS = (
    ("over performing", "over"),
    ("somewhat performing", "somewhat"),
    ("underperforming", "under"),
    ("goal not initiated", "not_initiated"),
    ("performing", "performing"),
)
COMPETENCY_SETS = (
    ("individual", "individual"),
    ("people manager", "people_manager"),
    ("flt", "flt"),
)
RATING_CODES = (("exceed", "EE"), ("meet", "ME"), ("need", "NI"), ("unsatisf", "U"))

_BR = re.compile(r"<br\s*/?>", re.I)
_BLANK = {"", "-", "null"}
_EXCEL_ERROR = "#NAME?"
_TEXT_DATE = re.compile(r"^([A-Z][a-z]{2}) +(\d{1,2}) (\d{4}) +(\d{1,2}):(\d{2})([AP]M)$")


# ---- cleaning ---------------------------------------------------------------------


def _high_characters() -> str:
    """The characters bytes 0x80 to 0xFF become when UTF-8 is read as
    Windows-1252; its five unused byte values come through as themselves."""
    found = []
    for value in range(0x80, 0x100):
        try:
            found.append(bytes([value]).decode("cp1252"))
        except UnicodeDecodeError:
            found.append(chr(value))
    return "".join(found)


_HIGH = re.compile("[" + re.escape(_high_characters()) + "]{2,}")


def _byte(char: str) -> int | None:
    try:
        return char.encode("cp1252")[0]
    except UnicodeEncodeError:
        # The five byte values Windows-1252 leaves undefined come through as themselves.
        return ord(char) if 0x80 <= ord(char) <= 0xFF else None


def _repair_run(match: re.Match[str]) -> str:
    run = match.group(0)
    raw = [_byte(c) for c in run]
    if any(b is None for b in raw):
        return run
    try:
        return bytes(raw).decode("utf-8")  # type: ignore[arg-type]
    except UnicodeDecodeError:
        return run


def repair(text: str) -> str:
    """UTF-8 that was read as Windows-1252 (`â€™` back to `’`); text that
    was right stays as it is."""
    return _HIGH.sub(_repair_run, text)


@dataclass
class Tally:
    """What the load set aside, by reason, for its counts."""

    counts: Counter = field(default_factory=Counter)

    def add(self, what: str, n: int = 1) -> None:
        self.counts[what] += n


def clean(value: Any, tally: Tally) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if text == _EXCEL_ERROR:
        tally.add("excel_errors")
        return None
    text = repair(_BR.sub("\n", text)).replace("\r\n", "\n").strip()
    return None if text.casefold() in _BLANK else text


def norm(value: Any) -> str:
    """A title for matching: no tags, one space, case aside."""
    text = repair(_BR.sub(" ", str(value or "")))
    return re.sub(r"\s+", " ", text).strip().casefold()


def when(value: Any, tally: Tally) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=PAKISTAN) if value.tzinfo is None else value
    text = str(value).strip()
    if text.casefold() in _BLANK:
        return None
    found = _TEXT_DATE.match(text)
    if found is None:
        tally.add("unread_dates")
        return None
    month, day, year, hour, minute, half = found.groups()
    parsed = datetime.strptime(f"{month} {day} {year} {hour}:{minute}{half}", "%b %d %Y %I:%M%p")
    return parsed.replace(tzinfo=PAKISTAN)


def day_of(value: Any, tally: Tally) -> date | None:
    found = when(value, tally)
    return found.date() if found else None


def weight(value: Any, tally: Tally) -> Decimal | None:
    if value is None or str(value).strip().casefold() in _BLANK:
        return None
    try:
        number = Decimal(str(value).strip()).quantize(Decimal("0.01"))
    except InvalidOperation:
        tally.add("unread_weights")
        return None
    if not Decimal(0) <= number < Decimal(1000):
        tally.add("unread_weights")
        return None
    return number


def score(value: Any, tally: Tally) -> int | None:
    if value is None or str(value).strip().casefold() in _BLANK:
        return None
    try:
        number = int(Decimal(str(value).strip()))
    except InvalidOperation:
        number = -1
    if not 0 <= number <= 8:
        tally.add("unread_scores")
        return None
    return number


def by_words(value: str | None, table: tuple[tuple[str, str], ...]) -> str | None:
    words = (value or "").strip().casefold()
    return next((code for start, code in table if words.startswith(start)), None)


def employee(value: Any) -> str | None:
    """An employee number as text ("9024"), whether Excel held it as a number or text."""
    if value is None:
        return None
    text = str(value).strip()
    if text.endswith(".0"):
        text = text[:-2]
    return text if text.isdigit() else None


# ---- reading the reports --------------------------------------------------------------


def _key(header: Any) -> str:
    return re.sub(r"\s+", " ", str(header or "")).strip().casefold()


@dataclass
class Report:
    name: str
    sha256: str
    rows: list[dict[str, Any]]
    kept: int = 0


def read_report(path: Path) -> Report:
    """Every row of the first sheet as {heading: value}; a heading seen twice
    keeps its first column."""
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    book = load_workbook(path, read_only=True, data_only=True)
    try:
        rows_in = book.worksheets[0].iter_rows(values_only=True)
        headers = [_key(h) for h in next(rows_in, ())]
        first = {h: i for i, h in reversed(list(enumerate(headers)))}
        rows = [
            {h: row[i] if i < len(row) else None for h, i in first.items()}
            for row in rows_in
            if row and any(v is not None for v in row)
        ]
    finally:
        book.close()
    return Report(path.name, sha, rows)


def find_reports(folder: Path, year: int) -> dict[str, Report]:
    found: dict[str, Report] = {}
    for kind, pattern in REPORTS.items():
        paths = sorted(folder.glob(pattern.format(year=year)))
        if len(paths) > 1:
            names = ", ".join(p.name for p in paths)
            raise ValueError(f"More than one {kind} report for {year}: {names}")
        if paths:
            found[kind] = read_report(paths[0])
    return found


# ---- building one year -------------------------------------------------------------


@dataclass
class _Goal:
    row: EnableGoal
    key: str
    from_submit: bool = False


def _context_of(row: dict[str, Any], tally: Tally) -> dict[str, str | None]:
    return {
        "grade": clean(row.get("grade"), tally),
        "division": clean(row.get("division"), tally),
        "department": clean(row.get("department"), tally),
        "designation": clean(row.get("designation"), tally),
    }


class _Year:
    def __init__(self, year: int, import_id: uuid.UUID, ref_for: Callable[[str], str | None]):
        self.year = year
        self.import_id = import_id
        self.ref_for = ref_for
        self.tally = Tally()
        self.goals: dict[str, list[_Goal]] = defaultdict(list)  # person_ref -> goals in order
        self.links: list[EnableGoalLink] = []
        self.reviews: dict[tuple[str, str], EnableReview] = {}
        self.review_goals: list[EnableReviewGoal] = []
        self.competencies: dict[tuple[str, str], EnableReviewCompetency] = {}
        self.ratings: dict[str, EnableRating] = {}
        self.context: dict[str, dict[str, str | None]] = {}
        self.context_rank: dict[str, int] = {}
        self.managers: dict[str, dict[str, str]] = defaultdict(dict)  # person -> half -> manager

    # people

    def person(self, value: Any) -> str | None:
        emp = employee(value)
        ref = self.ref_for(emp) if emp else None
        if ref is None:
            self.tally.add("rows_of_people_not_kept")
        return ref

    def other(self, value: Any) -> str | None:
        """A second person on a row (a manager, a team member): their ref, if kept."""
        emp = employee(value)
        return self.ref_for(emp) if emp else None

    def note_context(self, ref: str, row: dict[str, Any], rank: int) -> None:
        """The person's job that year, from the latest report that has it
        (year-end review 3, mid-year 2, goals 1)."""
        if rank >= self.context_rank.get(ref, 0):
            self.context[ref] = _context_of(row, self.tally)
            self.context_rank[ref] = rank

    def mine(self, row: dict[str, Any]) -> bool:
        year = row.get("year")
        return year is None or str(year).strip() in ("", str(self.year))

    # goals

    def add_goals(self, report: Report) -> None:
        for row in report.rows:
            if not self.mine(row):
                continue
            ref = self.person(row.get("emp. #"))
            title = clean(row.get("title"), self.tally)
            if ref is None or title is None:
                if ref is not None:
                    self.tally.add("goals_without_title")
                continue
            report.kept += 1
            self.note_context(ref, row, 1)
            status = (clean(row.get("status"), self.tally) or "").casefold()
            goal = EnableGoal(
                id=uuid.uuid4(),
                import_id=self.import_id,
                plan_year=self.year,
                person_ref=ref,
                position=len(self.goals[ref]),
                title=title,
                description=clean(row.get("achievement"), self.tally),
                excellence=clean(row.get("excellence"), self.tally),
                weight=weight(row.get("weightage"), self.tally),
                status=status if status in GOAL_STATUSES else None,
                created_on=when(row.get("date"), self.tally),
                submitted_on=when(row.get("submit date"), self.tally),
                manager_action_on=when(row.get("manager action date"), self.tally),
                manager_comment=clean(row.get("manager comments"), self.tally),
                sources=["goals"],
            )
            self.goals[ref].append(_Goal(goal, norm(title)))

    def add_submitted(self, report: Report) -> None:
        for row in report.rows:
            if not self.mine(row):
                continue
            ref = self.person(row.get("emp. #"))
            title = clean(row.get("title"), self.tally)
            if ref is None:
                continue
            if title is None:
                self.tally.add("blank_drafts")
                continue
            report.kept += 1
            cascade_words = clean(
                row.get("do you want to cascade this goal?")
                or row.get("do you want to assign this goal?"),
                self.tally,
            )
            cascade = {"yes": True, "no": False}.get((cascade_words or "").casefold())
            key = norm(title)
            match = next((g for g in self.goals[ref] if g.key == key and not g.from_submit), None)
            if match is None:
                status = (clean(row.get("status"), self.tally) or "").casefold()
                goal = EnableGoal(
                    id=uuid.uuid4(),
                    import_id=self.import_id,
                    plan_year=self.year,
                    person_ref=ref,
                    position=len(self.goals[ref]),
                    title=title,
                    description=clean(row.get("description"), self.tally),
                    weight=weight(row.get("weightage"), self.tally),
                    status=status if status in GOAL_STATUSES else None,
                    created_on=when(row.get("date"), self.tally),
                    submitted_on=when(row.get("submit date"), self.tally),
                    manager_action_on=when(row.get("manager action date"), self.tally),
                    manager_comment=clean(row.get("manager comments"), self.tally),
                    sources=[],
                )
                match = _Goal(goal, key)
                self.goals[ref].append(match)
            match.from_submit = True
            goal = match.row
            goal.sources = [*goal.sources, "submit"]
            goal.cascade = cascade
            goal.due_date = day_of(row.get("due date"), self.tally)
            goal.milestones = clean(row.get("milestones"), self.tally)
            if goal.description is None:
                goal.description = clean(row.get("description"), self.tally)

    def goal_named(self, ref: str, title: Any) -> uuid.UUID | None:
        key = norm(title)
        found = [g for g in self.goals.get(ref, []) if g.key == key]
        return found[0].row.id if len(found) == 1 else None

    # team links

    def add_links(self, report: Report, assignment: Report | None) -> None:
        extra: dict[tuple[str, str, str], dict[str, Any]] = {}
        for row in assignment.rows if assignment else []:
            if not self.mine(row):
                continue
            leader, member = employee(row.get("emp. #")), employee(row.get("member emp. #"))
            if leader and member:
                extra[(leader, norm(row.get("title")), member)] = row
        for row in report.rows:
            if not self.mine(row):
                continue
            leader_emp, member_emp = employee(row.get("emp. #")), employee(row.get("member emp. #"))
            leader = self.person(leader_emp)
            member = self.other(member_emp)
            title = clean(row.get("title"), self.tally)
            if leader is None or title is None:
                continue
            if member is None:
                self.tally.add("links_to_people_not_kept")
                continue
            report.kept += 1
            more = extra.pop((leader_emp or "", norm(title), member_emp or ""), None)
            if more is not None and assignment is not None:
                assignment.kept += 1
            status = (clean(row.get("status"), self.tally) or "").casefold()
            self.links.append(
                EnableGoalLink(
                    import_id=self.import_id,
                    plan_year=self.year,
                    goal_id=self.goal_named(leader, title),
                    leader_person_ref=leader,
                    title=title,
                    description=clean(row.get("achievement"), self.tally),
                    member_person_ref=member,
                    member_weight=weight(row.get("weightage"), self.tally),
                    member_kpi=clean(more.get("kpi"), self.tally) if more else None,
                    target_date=day_of(more.get("target date"), self.tally) if more else None,
                    added_on=when(row.get("add in goal date"), self.tally),
                    member_action_on=when(row.get("member action date"), self.tally),
                    status=status if status in GOAL_STATUSES else None,
                )
            )

    # reviews

    def review(self, ref: str, row: dict[str, Any]) -> EnableReview | None:
        half = (clean(row.get("review type"), self.tally) or "").upper()
        if half not in ("H1", "H2"):
            self.tally.add("reviews_without_half")
            return None
        found = self.reviews.get((ref, half))
        if found is None:
            status = REVIEW_STATUSES.get((clean(row.get("status"), self.tally) or "").casefold())
            values_label = clean(row.get("manager overall rating on values"), self.tally)
            found = EnableReview(
                id=uuid.uuid4(),
                import_id=self.import_id,
                plan_year=self.year,
                half=half,
                person_ref=ref,
                manager_ref=self.other(row.get("manager emp #")),
                status=status,
                submitted_on=when(row.get("submit date"), self.tally),
                manager_action_on=when(row.get("manager action date"), self.tally),
                employee_values_feedback=clean(
                    row.get("enployee overall feedback on values")
                    or row.get("employee overall feedback on values"),
                    self.tally,
                ),
                manager_values_level=by_words(values_label, tuple((w, w) for w in VALUES_LEVELS)),
                manager_values_label=values_label,
                manager_values_feedback=clean(
                    row.get("manager overall feedback on values"), self.tally
                ),
            )
            if values_label and found.manager_values_level is None:
                self.tally.add("unknown_labels")
            self.reviews[(ref, half)] = found
            if found.manager_ref:
                self.managers[ref][half] = found.manager_ref
            self.note_context(ref, row, 3 if half == "H2" else 2)
        return found

    def add_review_status(self, report: Report) -> None:
        for row in report.rows:
            ref = self.person(row.get("emp #"))
            if ref is not None and self.review(ref, row) is not None:
                report.kept += 1

    def add_review_goals(self, report: Report) -> None:
        positions: Counter = Counter()
        for row in report.rows:
            ref = self.person(row.get("emp #"))
            title = clean(row.get("goal"), self.tally)
            if ref is None:
                continue
            review = self.review(ref, row)
            if review is None or title is None:
                continue
            report.kept += 1
            label = clean(row.get("manager rating-goals"), self.tally)
            level = by_words(label, GOAL_LEVELS)
            if label and level is None:
                self.tally.add("unknown_labels")
            goal_id = self.goal_named(ref, title)
            if goal_id is None:
                self.tally.add("review_goals_without_goal")
            self.review_goals.append(
                EnableReviewGoal(
                    review_id=review.id,
                    goal_id=goal_id,
                    position=positions[review.id],
                    title=title,
                    description=clean(row.get("goal description"), self.tally),
                    employee_feedback=clean(row.get("employee feedback-goals"), self.tally),
                    manager_feedback=clean(row.get("manager feedback-goals"), self.tally),
                    manager_level=level,
                    manager_level_label=label,
                )
            )
            positions[review.id] += 1

    def add_competencies(self, report: Report) -> None:
        for row in report.rows:
            if not self.mine(row):
                continue
            ref = self.person(row.get("emp #"))
            name = clean(row.get("competency"), self.tally)
            if ref is None:
                continue
            review = self.review(ref, row)
            kind = by_words(clean(row.get("competency type"), self.tally), COMPETENCY_SETS)
            if review is None or name is None or kind is None:
                self.tally.add("competencies_unread")
                continue
            if (review.id, name.casefold()) in self.competencies:
                self.tally.add("competencies_repeated")
                continue
            report.kept += 1
            self.competencies[(review.id, name.casefold())] = EnableReviewCompetency(
                review_id=review.id,
                competency_set=kind,
                competency=name,
                employee_score=score(row.get("employee rating"), self.tally),
                manager_score=score(row.get("manager rating"), self.tally),
            )

    # ratings

    def add_ratings(self, report: Report) -> None:
        for row in report.rows:
            if str(row.get("year") or "").strip() != str(self.year):
                continue
            ref = self.person(row.get("emp. #"))
            label = clean(row.get("performance rating"), self.tally)
            if ref is None:
                continue
            code = by_words(label, RATING_CODES)
            if code is None or label is None:
                self.tally.add("unknown_labels")
                continue
            if ref in self.ratings:
                self.tally.add("ratings_repeated")
                continue
            report.kept += 1
            self.ratings[ref] = EnableRating(
                import_id=self.import_id,
                plan_year=self.year,
                person_ref=ref,
                code=code,
                label=label,
            )

    # the year's people

    def people_years(self) -> list[EnablePersonYear]:
        people = (
            set(self.goals)
            | {r for r, _ in self.reviews}
            | set(self.ratings)
            | {link.member_person_ref for link in self.links}
            | {link.leader_person_ref for link in self.links}
        )
        rows = []
        for ref in sorted(people):
            context = self.context.get(ref, {})
            managers = self.managers.get(ref, {})
            rows.append(
                EnablePersonYear(
                    import_id=self.import_id,
                    plan_year=self.year,
                    person_ref=ref,
                    manager_ref=managers.get("H2") or managers.get("H1"),
                    **context,
                )
            )
        return rows


# ---- the load -------------------------------------------------------------------------


@dataclass(frozen=True)
class Loaded:
    plan_year: int
    counts: dict[str, int]
    replaced: bool


def demo_ref(employee_number: str) -> str:
    """The P&O demo's person ref for an employee number, as
    scripts/org/people_org_from_excel.py makes them (A-103). In 4A the real
    people source gives the ref instead."""
    return "PO-" + hashlib.sha256(employee_number.encode("utf-8")).hexdigest()[:8]


def refs_in_access_map(
    session: Session, rule: Callable[[str], str] = demo_ref
) -> Callable[[str], str | None]:
    """A-218: an employee number's ref when that person is in the access map."""
    kept = set(session.scalars(select(AccessMapEntry.person_ref)))

    def ref_for(employee_number: str) -> str | None:
        ref = rule(employee_number)
        return ref if ref in kept else None

    return ref_for


def load_year(
    session: Session,
    folder: Path,
    year: int,
    ref_for: Callable[[str], str | None],
    loaded_by: str,
) -> Loaded:
    """Reads the year's reports and replaces the year's history with them,
    in the caller's transaction. Returns the counts (never a name)."""
    reports = find_reports(folder, year)
    import_id = uuid.uuid4()
    built = _Year(year, import_id, ref_for)
    if "goals" in reports:
        built.add_goals(reports["goals"])
    if "submit" in reports:
        built.add_submitted(reports["submit"])
    if "links" in reports:
        built.add_links(reports["links"], reports.get("assignment"))
    if "review_status" in reports:
        built.add_review_status(reports["review_status"])
    if "review_goals" in reports:
        built.add_review_goals(reports["review_goals"])
    if "competencies" in reports:
        built.add_competencies(reports["competencies"])
    if "ratings" in reports:
        built.add_ratings(reports["ratings"])

    people = built.people_years()
    goals = [g.row for person in built.goals.values() for g in person]
    counts = {
        "people": len(people),
        "goals": len(goals),
        "links": len(built.links),
        "reviews": len(built.reviews),
        "review_goals": len(built.review_goals),
        "competencies": len(built.competencies),
        "ratings": len(built.ratings),
        "reports_missing": len(REPORTS) - len(reports),
        **dict(sorted(built.tally.counts.items())),
    }
    files = [
        {"report": kind, "name": r.name, "sha256": r.sha256, "rows": len(r.rows), "kept": r.kept}
        for kind, r in sorted(reports.items())
    ]

    replaced = session.scalar(select(EnableImport).where(EnableImport.plan_year == year))
    if replaced is not None:
        session.execute(delete(EnableImport).where(EnableImport.id == replaced.id))
        session.flush()
    session.add(
        EnableImport(id=import_id, plan_year=year, files=files, counts=counts, loaded_by=loaded_by)
    )
    session.flush()
    session.add_all(people)
    session.add_all(goals)
    session.flush()
    session.add_all(built.links)
    session.add_all(built.reviews.values())
    session.flush()
    session.add_all(built.review_goals)
    session.add_all(built.competencies.values())
    session.add_all(built.ratings.values())
    session.flush()
    audit.record(
        session,
        who=audit.person(loaded_by),
        action="create",
        subject_type="enable_history",
        subject_id=str(year),
        reason="ENABLE history loaded (I-12, A-218 to A-221)",
        detail={
            "plan_year": year,
            "files": [{k: f[k] for k in ("name", "sha256", "rows", "kept")} for f in files],
            "counts": counts,
            "replaced": replaced is not None,
        },
    )
    return Loaded(year, counts, replaced is not None)
