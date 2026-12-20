"""Made-up ENABLE reports for the made-up organisation, for trying the
ENABLE history locally (`python -m app.platform.stand_in try-enable-history`)
and for the tests. Development only: every row is made up, in the shape of
ENABLE's own exports (the real ones hold real people and stay on the demo
machine, A-103).

Employee numbers 90xx stand for made-up people: 9024 Zain Abbas (P024),
9020 his manager Imran Chaudhry (P020), 9021 his peer Nadia Hussain (P021); 5555 is
someone not in the access map, left out. One year, 2025: Zain's goals (one
with ENABLE's garbled characters and one with an Excel error), a team goal
from Imran, the H1 and H2 reviews with goal levels and competencies, and
the final ratings of 2025 and 2024 (only 2025 is loaded).

Loaded through the importer, as the real reports are; run again, it
replaces the year's earlier load.
"""

import tempfile
from datetime import datetime
from pathlib import Path

from openpyxl import Workbook
from sqlalchemy.orm import Session

from app.history import importer

YEAR = 2025
CPO = "P002"
EMPLOYEES = {"9024": "P024", "9020": "P020", "9021": "P021"}
GONE = "5555"


def ref_for(employee_number: str) -> str | None:
    """The made-up people's refs, in place of the demo's hashed numbers."""
    return EMPLOYEES.get(employee_number)


GARBLED = "Reach 10k merchants<br />Iâ€™ll report monthly"  # as ENABLE exports it


def _book(path: Path, headers: list[str], rows: list[list]) -> None:
    book = Workbook()
    sheet = book.active
    sheet.append(headers)
    for row in rows:
        sheet.append(row)
    book.save(path)


GOAL_HEADERS = [
    "Employee", "Emp. #", "Email", "Region", "City", "Grade", "Division", "Department",
    "Designation", "Year", "Title", "Achievement", "Excellence", "Status", "Date",
    "Submit Date", "Employee Comments", "Manager Comments", "Manager Action Date",
    "Timeline Type", "Quarter", "Month", "Weightage",
]  # fmt: skip


def _goal(emp, title, description, status="Approved", weight=20, name="Zain Abbas") -> list:
    return [
        name, emp, "someone@example.com", "North", "Islamabad", "L3",
        "People & Organization", "People Experience", "Analyst", YEAR, title, description,
        "-", status, "May 21 2025  9:13PM", "May 22 2025 10:05AM", "-", "ok",
        "Jun  1 2025  4:07PM", "Annual", None, None, weight,
    ]  # fmt: skip


def write_reports(folder: Path) -> Path:
    _book(
        folder / f"EmployeeGoals-{YEAR}.xlsx",
        GOAL_HEADERS,
        [
            _goal(9024, "Grow merchant base", GARBLED, weight=40),
            _goal(9024, "Personal Development ", "#NAME?", weight=5),
            _goal(9024, "Draft idea", "-", status="Submitted", weight=15),
            _goal(9020, "Team target", "Close the year strong", name="Imran Chaudhry"),
            _goal(GONE, "Someone else's goal", "Not kept", name="Left Already"),
        ],
    )  # fmt: skip
    _book(
        folder / f"GoalSubmitToManagerReport{YEAR} (2).xlsx",
        [
            "Employee", "Emp. #", "Email", "Region", "City", "Grade", "Division",
            "Department", "Designation", "Year", "Title", "Status", "Date", "Submit Date",
            "Description", "Manager Comments", "Manager Action Date", "Timeline Type",
            "Quarter", "Month", "Weightage", "Due Date", "Milestones",
            "Do You Want To Assign This Goal?",
        ],
        [
            ["Zain Abbas", "9024", "x", "North", "Islamabad", "L3", "P&O", "PX", "Analyst",
             str(YEAR), "Grow merchant base", "Approved", "May 21 2025  9:13PM",
             "May 22 2025 10:05AM", "Reach 10k merchants", "-", None, "Annual", "-", None,
             "40.00", "Dec 31 2025 12:00AM", "1. Plan\n2. Launch", "Yes"],
            ["Zain Abbas", "9024", "x", "North", "Islamabad", "L3", "P&O", "PX", "Analyst",
             str(YEAR), "Only in submit", "Approved", "Apr 15 2025  4:05PM",
             "Apr 16 2025  4:05PM", "Kept from the second report", "-", None, "Annual",
             "-", None, "10.00", None, None, "No"],
            ["Zain Abbas", "9024", "x", "North", "Islamabad", "L3", "P&O", "PX", "Analyst",
             str(YEAR), "-", "Saved", "Mar  3 2026  2:14PM", "Mar  3 2026  2:14PM", "-", "-",
             None, "Annual", "-", None, "0.00", None, None, None],
        ],
    )  # fmt: skip
    _book(
        folder / f"GoalsLinkWithTeam-{YEAR}.xlsx",
        [
            "Employee", "Emp. #", "Email", "Region", "City", "Grade", "Division",
            "Department", "Designation", "Year", "Title", "Achievement", "Excellence",
            "Status", "Date", "Submit Date", "Timeline Type", "Quarter", "Month",
            "Member Name", "Member Emp. #", "Member Email", "Role", "Add in Goal Date",
            "Responsibility", "Member Action Date", "Weightage",
        ],
        [
            ["Imran Chaudhry", 9020, "x", "North", "Islamabad", "L4", "P&O", "PX", "Lead",
             YEAR, "Team target", "Close the year strong", None, "Approved",
             "May 27 2025 10:30AM", "Jun 10 2025  1:10PM", "Annual", None, None,
             "Zain Abbas", 9024, "x", "NULL", "May 27 2025 12:16PM", "NULL", "NULL", 30],
            ["Imran Chaudhry", 9020, "x", "North", "Islamabad", "L4", "P&O", "PX", "Lead",
             YEAR, "Team target", "Close the year strong", None, "Approved",
             "May 27 2025 10:30AM", "Jun 10 2025  1:10PM", "Annual", None, None,
             "Left Already", int(GONE), "x", "NULL", "May 27 2025 12:16PM", "NULL", "NULL", 30],
        ],
    )  # fmt: skip
    _book(
        folder / f"GoalAssignmentReport{YEAR}.xlsx",
        [
            "Employee", "Emp. #", "Email", "Region", "City", "Grade", "Division",
            "Department", "Designation", "Year", "Title", "Goal Detail", "Status", "Date",
            "Submit Date", "Timeline Type", "Member Name", "Member Emp. #", "Member Email",
            "Add in Goal Date", "Member Action Date", "Member Weightage", "KPI",
            "Target Date",
        ],
        [
            ["Imran Chaudhry", "9020", "x", "North", "Islamabad", "L4", "P&O", "PX", "Lead",
             str(YEAR), "Team target", "Close the year strong", "Approved",
             "May 27 2025 10:30AM", "Jun 10 2025  1:10PM", "Annual", "Zain Abbas", "9024",
             "x", "May 27 2025 12:16PM", None, "30.00", "Close 50 deals",
             "Dec 31 2025 12:00AM"],
        ],
    )  # fmt: skip
    review_headers = [
        "Emp #", "Employee", "Email ID", "Designation", "Grade", "Division", "Department",
        "Region", "City", "Grade", "Manager Emp #", "Manager", "Submit Date",
        "Manager Action Date", "Status", "Review Type", "Enployee Overall Feedback on Values",
        "Manager Overall Rating on Values", "Manager Overall Feedback on Values",
    ]  # fmt: skip
    _book(
        folder / f"Self-EvaluationStatusReport-{YEAR}.xlsx",
        review_headers,
        [
            [9024, "Zain Abbas", "x", "Senior Analyst", "L3", "People & Organization",
             "People Experience", "North", "Islamabad", "L3", 9020, "Imran Chaudhry",
             datetime(2025, 8, 15, 9, 51), datetime(2025, 8, 29, 10, 31), "Closed", "H1",
             None, None, None],
            [9024, "Zain Abbas", "x", "Senior Analyst", "L3", "People & Organization",
             "People Experience", "North", "Islamabad", "L3", 9020, "Imran Chaudhry",
             datetime(2025, 12, 19, 11, 31), datetime(2026, 1, 7, 16, 42), "Closed", "H2",
             "Good culture", "Embodies Jazz Values and is a role model for peers",
             "Strong year"],
        ],
    )  # fmt: skip
    _book(
        folder / f"Self-EvaluationGoalDetailReport-{YEAR}.xlsx",
        [
            "Emp #", "Employee", "Email ID", "Designation", "Grade", "Division", "Department",
            "Region", "City", "Manager Emp #", "Manager", "Submit Date", "Manager Action Date",
            "Status", "Review Type", "Employee Overall Feedback on Values",
            "Manager Overall Rating on Values", "Manager Overall Feedback on Values", "Goal",
            "Employee Feedback-Goals", "Manager Feedback-Goals", "Manager Rating-Goals",
            "Goal Description",
        ],
        [
            [9024, "Zain Abbas", "x", "Senior Analyst", "L3", "People & Organization", "PX",
             "North", "Islamabad", 9020, "Imran Chaudhry", datetime(2025, 12, 19, 11, 31),
             datetime(2026, 1, 7, 16, 42), "Closed", "H2", None, None, None,
             "Grow  merchant base", "Reached 11k", "Well done", "Over Performing on this goal",
             "Reach 10k merchants"],
            [9024, "Zain Abbas", "x", "Senior Analyst", "L3", "People & Organization", "PX",
             "North", "Islamabad", 9020, "Imran Chaudhry", datetime(2025, 12, 19, 11, 31),
             datetime(2026, 1, 7, 16, 42), "Closed", "H2", None, None, None,
             "A renamed goal", "Partly", "Needs focus", "Somewhat performing on this goal",
             None],
        ],
    )  # fmt: skip
    _book(
        folder / f"Self-EvaluationCompetencyDetailReport - {YEAR}.xlsx",
        [
            "Emp #", "Employee", "Email ID", "Designation", "Grade", "Division", "Department",
            "Region", "City", "Manager Emp #", "Manager", "Submit Date", "Manager Action Date",
            "Status", "Review Type", "Competency", "Competency Type", "Employee Rating",
            "Manager Rating", "Year",
        ],
        [
            [9024, "Zain Abbas", "x", "Senior Analyst", "L3", "P&O", "PX", "North",
             "Islamabad", 9020, "Imran Chaudhry", None, None, "Closed", "H2", "Earn Trust",
             "Individual contributors (core only)", 7, 6, YEAR],
            [9024, "Zain Abbas", "x", "Senior Analyst", "L3", "P&O", "PX", "North",
             "Islamabad", 9020, "Imran Chaudhry", None, None, "Closed", "H2",
             "Adapt for Impact", "Individual contributors (core only)", 9, None, YEAR],
        ],
    )  # fmt: skip
    _book(
        folder / "FinalPerformanceRating-2024-25.xlsx",
        ["Employee", "Emp. #", "Email", "Performance Rating", "Year"],
        [
            ["Zain Abbas", 9024, "x", "Exceeds Expectation", 2025],
            ["Zain Abbas", 9024, "x", "Meets Expectation", 2024],
            ["Left Already", int(GONE), "x", "Needs Improvement", 2025],
        ],
    )
    return folder


def load(session: Session) -> importer.Loaded:
    """Write the made-up reports to a temporary folder and load 2025 from
    them, as the CPO (P002)."""
    with tempfile.TemporaryDirectory() as folder:
        return importer.load_year(session, write_reports(Path(folder)), YEAR, ref_for, CPO)
