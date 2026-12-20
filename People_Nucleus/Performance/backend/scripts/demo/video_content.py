"""Made-up words and numbers for the demo video's plan year (A-238): the
scorecards, a bank of KPIs by theme and level, team KPIs, feedback, check-in
notes, rating reasons and the "how". No person is named here; who does what
comes from the git-ignored cast file."""

from typing import Any

COMPANY_NAME = "JazzWorld 2026"
DEPARTMENT_NAME = "People & Organization 2026"

# The CEO's goals (the JazzWorld scorecard). Percentages are of the target.
COMPANY_LINES: list[dict[str, Any]] = [
    {
        "key": "revenue",
        "category": "Financial",
        "kpi_name": "Service revenue",
        "unit": "PKR bn",
        "weight_percent": "30",
        "target_value": "380",
        "year_counted": "sum",
        "monthly": 31.7,
        "pace": 1.03,
    },
    {
        "key": "ebitda",
        "category": "Financial",
        "kpi_name": "EBITDA margin",
        "unit": "%",
        "weight_percent": "20",
        "target_value": "42",
        "year_counted": "average",
        "monthly": 42,
        "pace": 0.99,
    },
    {
        "key": "nps",
        "category": "Customer",
        "kpi_name": "Net Promoter Score",
        "unit": "points",
        "weight_percent": "15",
        "target_value": "45",
        "year_counted": "average",
        "monthly": 45,
        "pace": 1.06,
    },
    {
        "key": "digital",
        "category": "Digital",
        "kpi_name": "JazzCash monthly active users",
        "unit": "million",
        "weight_percent": "15",
        "target_value": "20",
        "year_counted": "average",
        "monthly": 20,
        "pace": 1.04,
    },
    {
        "key": "engagement",
        "category": "People",
        "kpi_name": "Employee engagement score",
        "unit": "%",
        "weight_percent": "10",
        "target_value": "80",
        "year_counted": "average",
        "monthly": 80,
        "pace": 1.01,
    },
    {
        "key": "succession",
        "category": "People",
        "kpi_name": "Critical roles with a ready successor",
        "unit": "%",
        "weight_percent": "10",
        "target_value": "75",
        "year_counted": "average",
        "monthly": 75,
        "pace": 0.97,
    },
]

# The CPO's goals (the People & Organization scorecard); each line supports a
# JazzWorld line. "theme" picks the KPI bank below.
DEPARTMENT_LINES: list[dict[str, Any]] = [
    {
        "theme": "engagement",
        "supports": "engagement",
        "category": "Culture",
        "kpi_name": "Engagement score across Jazz",
        "unit": "%",
        "weight_percent": "25",
        "target_value": "80",
        "year_counted": "average",
        "monthly": 80,
        "pace": 1.02,
    },
    {
        "theme": "succession",
        "supports": "succession",
        "category": "Talent",
        "kpi_name": "Critical roles with a ready-now successor",
        "unit": "%",
        "weight_percent": "20",
        "target_value": "75",
        "year_counted": "average",
        "monthly": 75,
        "pace": 0.98,
    },
    {
        "theme": "hiring",
        "supports": "revenue",
        "category": "Talent",
        "kpi_name": "Hiring plan filled on time",
        "unit": "%",
        "weight_percent": "20",
        "target_value": "90",
        "year_counted": "average",
        "monthly": 90,
        "pace": 1.04,
    },
    {
        "theme": "learning",
        "supports": "nps",
        "category": "Capability",
        "kpi_name": "Learning hours per employee",
        "unit": "hours",
        "weight_percent": "15",
        "target_value": "40",
        "year_counted": "sum",
        "monthly": 3.4,
        "pace": 1.08,
    },
    {
        "theme": "cost",
        "supports": "ebitda",
        "category": "Efficiency",
        "kpi_name": "People cost kept within budget",
        "unit": "%",
        "weight_percent": "20",
        "target_value": "100",
        "year_counted": "average",
        "monthly": 100,
        "pace": 1.0,
    },
]
LEVELS = {"threshold_percent": "90", "target_percent": "100", "stretch_percent": "115"}


def up(
    name: str, unit: str, baseline: float, threshold: float, target: float, stretch: float
) -> dict[str, Any]:
    return {
        "type": "quant_up",
        "name": name,
        "unit": unit,
        "baseline": baseline,
        "threshold": threshold,
        "target": target,
        "stretch": stretch,
    }


def down(
    name: str, unit: str, baseline: float, threshold: float, target: float, stretch: float
) -> dict[str, Any]:
    return {
        "type": "quant_down",
        "name": name,
        "unit": unit,
        "baseline": baseline,
        "threshold": threshold,
        "target": target,
        "stretch": stretch,
    }


def milestone(name: str, due: str) -> dict[str, Any]:
    return {"type": "milestone", "name": name, "due": due}


def qualitative(name: str, evidence: str) -> dict[str, Any]:
    return {"type": "qualitative", "name": name, "evidence": evidence}


KPI_BANK: dict[str, dict[str, list[dict[str, Any]]]] = {
    "engagement": {
        "head": [
            up("Engagement score in my departments", "%", 72, 76, 80, 84),
            up("Action plans closed after the pulse survey", "%", 55, 70, 85, 95),
            milestone("Launch the new recognition programme", "2026-06-30"),
            up("Managers trained on team conversations", "%", 40, 60, 80, 95),
        ],
        "manager": [
            up("Team engagement score", "%", 70, 74, 78, 83),
            up("Pulse survey response rate in my area", "%", 60, 70, 80, 90),
            milestone("Run two listening sessions per quarter", "2026-12-15"),
            qualitative(
                "Act on the team's top three survey themes", "Action plan and progress notes"
            ),
        ],
        "individual": [
            up("Employee queries answered within two days", "%", 70, 80, 90, 97),
            up("Pulse survey response rate for my client groups", "%", 60, 70, 80, 90),
            milestone("Publish the quarterly engagement pack", "2026-10-15"),
            qualitative(
                "Make recognition part of every team meeting", "Meeting notes and shout-outs"
            ),
            down("Days to close an employee grievance", "days", 25, 21, 15, 10),
        ],
    },
    "succession": {
        "head": [
            up("Critical roles with a named successor", "%", 55, 65, 75, 85),
            milestone("Complete the annual talent review", "2026-05-31"),
            up("High-potential staff on a development plan", "%", 50, 70, 85, 95),
        ],
        "manager": [
            up("Successors ready within a year in my area", "%", 40, 50, 60, 70),
            milestone("Hold talent calibration for my teams", "2026-06-30"),
            up("Development plans agreed for my team", "%", 60, 75, 90, 100),
            qualitative("Coach two future team leads", "Coaching log and feedback"),
        ],
        "individual": [
            up("Development plans entered for my client groups", "%", 50, 70, 85, 95),
            milestone("Build the succession dashboard", "2026-08-31"),
            qualitative("Prepare talent review packs on time", "Packs shared with leaders"),
            up("Mentoring pairs started", "pairs", 4, 8, 12, 16),
        ],
    },
    "hiring": {
        "head": [
            up("Hiring plan filled on time", "%", 78, 82, 90, 96),
            down("Average days to fill a role", "days", 62, 55, 45, 38),
            up("Offers accepted", "%", 75, 80, 88, 93),
        ],
        "manager": [
            down("Days to fill a role in my area", "days", 60, 52, 45, 38),
            up("Hiring managers satisfied with recruitment", "%", 70, 75, 85, 92),
            milestone("Launch the graduate programme intake", "2026-08-31"),
            up("Diverse shortlists for senior roles", "%", 40, 50, 65, 75),
        ],
        "individual": [
            down("Days from approved request to offer", "days", 40, 35, 30, 24),
            up("Candidates screened within 48 hours", "%", 60, 75, 85, 95),
            milestone("Refresh the employer brand page", "2026-05-31"),
            up("New joiners onboarded in week one", "%", 70, 80, 90, 98),
            qualitative("Keep candidates informed at every step", "Candidate survey comments"),
        ],
    },
    "learning": {
        "head": [
            up("Learning hours per employee", "hours", 30, 34, 40, 46),
            milestone("Launch the leadership academy", "2026-04-30"),
            up("Mandatory training completed", "%", 85, 90, 95, 99),
        ],
        "manager": [
            up("Learning hours in my teams", "hours", 28, 33, 38, 44),
            up("Digital courses completed", "courses", 150, 220, 300, 380),
            milestone("Roll out the coaching toolkit", "2026-07-31"),
            qualitative("Turn training into on-the-job practice", "Before-and-after examples"),
        ],
        "individual": [
            up("Training sessions delivered", "sessions", 12, 16, 20, 26),
            up("Course feedback score", "points", 3.8, 4.0, 4.3, 4.6),
            milestone("Publish the new learning catalogue", "2026-06-15"),
            up("My own learning hours", "hours", 20, 24, 30, 36),
            qualitative("Share one useful practice with the team each month", "Team channel posts"),
        ],
    },
    "cost": {
        "head": [
            up("People cost kept within budget", "%", 96, 98, 100, 102),
            down("HR cost per employee", "PKR k", 95, 92, 88, 84),
            milestone("Move payroll queries to self-service", "2026-09-30"),
        ],
        "manager": [
            down("Overtime hours in my area", "hours", 900, 820, 700, 600),
            up("HR requests closed on self-service", "%", 40, 50, 65, 75),
            milestone("Retire the old leave forms", "2026-05-31"),
            down("Payroll corrections each month", "corrections", 30, 24, 15, 10),
        ],
        "individual": [
            down("Payroll errors each month", "errors", 12, 9, 6, 3),
            up("Employee records complete and accurate", "%", 88, 92, 96, 99),
            down("Days to answer a policy query", "days", 5, 4, 3, 2),
            milestone("Clean up the job architecture data", "2026-07-31"),
            qualitative(
                "Make every HR letter clear and on time", "Sample letters and turnaround log"
            ),
        ],
    },
}

TEAM_KPIS: dict[str, dict[str, Any]] = {
    "engagement": up("Team pulse score", "%", 70, 74, 78, 83),
    "succession": up("Team development plans agreed", "%", 60, 75, 90, 100),
    "hiring": down("Team average days to fill", "days", 58, 52, 45, 38),
    "learning": up("Team learning hours each", "hours", 28, 32, 38, 44),
    "cost": down("Team overtime hours", "hours", 400, 360, 300, 250),
}

FEEDBACK = {
    "manager": [
        "Your preparation for the leadership review was excellent; the summary pack saved "
        "everyone time.",
        "You handled the hiring surge calmly and kept every manager informed. Next, share your "
        "tracker with the wider team.",
        "Good progress on the engagement actions. Let's agree two quick wins for next month.",
        "Clear, careful work on the payroll clean-up. Please bring the open cases to our check-in.",
        "You ran the training sessions well; the feedback scores show it. Try a shorter format "
        "next time.",
    ],
    "peer": [
        "Thanks for covering the onboarding sessions last week; the new joiners loved them.",
        "Your dashboard made the talent review much easier to run.",
        "Really helpful advice on the policy query; it saved me a day of back and forth.",
        "Great teamwork on the graduate intake, especially the interview scheduling.",
    ],
    "self_reflection": [
        "I met most of my targets this quarter; I want to get faster at closing employee queries.",
        "Good month: the learning catalogue is nearly ready. I need help prioritising the next "
        "release.",
    ],
    "requests": [
        "Could you share feedback on how I ran the quarterly review?",
        "I'd value your view on my first two months in the role.",
    ],
}

CHECK_IN = {
    "went_well": [
        "Strong delivery on the hiring plan and good partnership with the business.",
        "The engagement actions are on track and the team pulse is up.",
        "Training feedback is the best it has been this year.",
        "Payroll errors are down for the third month running.",
    ],
    "to_improve": [
        "Share progress earlier when a deadline is at risk.",
        "Spend more time coaching the newer team members.",
        "Keep the dashboard updated weekly, not monthly.",
        "Agree priorities with the business before taking on new requests.",
    ],
    "actions": [
        "Send the hiring tracker to the leadership team every Monday.",
        "Book a coaching hour with each new joiner this month.",
        "Automate the dashboard refresh with the data team.",
        "Draft a one-page priority list and share it with the manager.",
    ],
}

RATING_REASONS = {
    "EE": [
        "Beat most targets, led the engagement work and coached others; consistently ahead of "
        "plan.",
        "Delivered above target on every measured KPI and raised the bar for the team.",
    ],
    "ME": [
        "Met the agreed targets and worked well with the business; steady, reliable delivery.",
        "On target across the year, with good progress on development actions.",
    ],
    "NI": [
        "Two of three KPIs below threshold despite support; a clear plan is agreed for next year.",
    ],
}

HOW_COMMENTS = {
    "above": "Shows this every week and helps others do the same.",
    "meets": "Shows this consistently in day-to-day work.",
    "below": "Needs to show this more often; we agreed examples to work on.",
}

SELF_HOW_COMMENT = "I worked on this all year; examples are in my check-in notes."

# The Group CFO's goals (the Finance scorecard), made up; not shown being
# entered, but the Finance people's KPIs link to them.
FINANCE_NAME = "Finance 2026"
FINANCE_LINES: list[dict[str, Any]] = [
    {
        "theme": "close",
        "supports": "ebitda",
        "category": "Control",
        "kpi_name": "Monthly close on working day 5",
        "unit": "%",
        "weight_percent": "40",
        "target_value": "100",
        "year_counted": "average",
        "monthly": 100,
        "pace": 1.0,
    },
    {
        "theme": "cash",
        "supports": "revenue",
        "category": "Cash",
        "kpi_name": "Cash collected against plan",
        "unit": "%",
        "weight_percent": "60",
        "target_value": "100",
        "year_counted": "average",
        "monthly": 100,
        "pace": 1.02,
    },
]
FINANCE_BANK: dict[str, list[dict[str, Any]]] = {
    "close": [
        down("Days to close the month", "days", 7, 6, 5, 4),
        up("Reconciliations signed off on time", "%", 85, 90, 97, 100),
        milestone("Automate the intercompany report", "2026-09-30"),
    ],
    "cash": [
        up("Receivables collected within 60 days", "%", 80, 85, 92, 97),
        down("Overdue receivables", "PKR m", 900, 800, 650, 500),
        qualitative("Keep the cash forecast within 5%", "Weekly forecast pack"),
    ],
}

# VEON's file for 2026 (made up): line, category, measure, unit, weight,
# better when, target value, threshold %, target %, stretch %, year result.
VEON_LINES = [
    [1, "Financial", "Group revenue growth", "%", 40, "higher", 6, 90, 100, 115, 6.4],
    [2, "Financial", "Group EBITDA margin", "%", 30, "higher", 42, 95, 100, 110, 41.6],
    [3, "Customer", "Digital monthly active users", "m", 30, "higher", 120, 90, 100, 120, 127],
]

# The market benchmark (made up): annual base salary in PKR at the median,
# by grade, near the middle of the made-up pay file's range for the grade.
BENCHMARK_RATES = {
    "Contractual": ("PO-CONTRACT", "Contract staff", 1_900_000),
    "L1": ("PO-ASSOCIATE", "Associate", 2_050_000),
    "L2": ("PO-OFFICER", "Officer", 3_050_000),
    "L3": ("PO-SPECIALIST", "Specialist", 4_600_000),
    "L4": ("PO-MANAGER", "Manager", 7_550_000),
    "L5": ("PO-SENIOR-MANAGER", "Senior manager", 13_500_000),
    "L6": ("PO-HEAD", "Head of function", 18_200_000),
    "M8": ("PO-MANAGER-M8", "Manager (M8)", 7_900_000),
    "ELT": ("PO-EXECUTIVE", "Executive", 48_000_000),
}
