"""The access policy for release 1, over the access map (Proposal A, T-01).

Implements AccessPolicy (app/platform/access.py) from plain BRD section 12,
rows "Goals and progress" and "Scorecards", plus the release 1 actions:
creating, editing and agreeing KPIs (section 5), giving team KPIs (R-01),
entering scorecards (R-04), changing run-time settings (DM-09, R-07),
reading one's own notifications, and plan 3C's oversight: break-glass (R-08,
A-19 to A-22), the AI acceptance report (R-09, A-26) and the audit-chain
check's results (A-28). Every decision names the rule behind it.

Release 2 (plan R2-1A) adds feedback and check-ins (P2), transcripts (P5)
and scorecard results, from sections 6 and 12. Where the two sections
disagree, only what both allow is built (C-01, C-02, C-08): "manager" is the
person's direct line manager, "manager's manager" is that manager's own
manager (C-08), "HRBP" covers the person's unit. Unit CXOs, the Group CEO
and the CPO see no P2 until C-01 is ruled; break-glass opens neither class
(A-19); transcripts are for the two people in the meeting only.

Plan R2-3B adds the year-end lock (the Group CFO, every scorecard; A-128),
restatements (Finance enters; the Group CFO approves, or another Finance
person when the CFO made it; A-131) and the underpin penalty, which no role
records until I-19 is answered (UNDERPIN_RECORDED_BY; A-132).

Plan R2-3C adds the Forecast Agent's ELT note (Finance sends it; the ELT,
the Group CEO, the CPO and Finance read it; A-143). The forecast itself is
read as its scorecard is: the agent sees what the person sees (section 12).

Plan R3-1A adds the plan-year rules (F53): Rewards changes them and records
the year's three approvals, the CPO approves the year (R-03, A-155); Rewards,
the CPO, the Group CEO and the People Committee read the rules, Finance the
budgets only (section 12: "Pool totals only"); the calculation checks are for
Rewards and the CPO (A-162).

Plan R3-1B adds ratings (P3) and pay (P4), from section 12's two rows (A-176
to A-186): read rules for every role, "totals only" for the People Committee
(and the pool's totals for Finance), the line manager's and skip-level's pay
only while the salary-review window is open (A-178), a person's own only
after the CPO's release date (A-179), and the ELT named for the People
Committee (A-186). Nobody changes pay here: those moves come with the plans
that build them (R3-3, R3-4). Pay holds (Compliance raises and lifts; Compliance,
Rewards, the CPO and the Group CEO read; A-182 to A-184) and pay exports
(Rewards, the CPO and the Group CEO; R-06, A-181) are P4 kinds too.

Plan R3-2A adds the moves on ratings (A-189 to A-199): the direct manager
proposes, gives the "how" and levels qualitative KPIs; the skip-level
adjusts; the unit CXO and the HRBP covering the unit change ratings in the
unit step and the unit CXO marks the unit calibrated; the Group CEO, the CPO
and a unit CXO (their unit) change them in the ELT step; the CPO marks ELT
calibration and locks. The HRBP covering a person excludes them, records
long leave and decides a dispute with the skip-level; the CPO decides an
escalation. Where no unit CXO covers a unit, or no HRBP, the CPO stands in
(built as proposed). Nobody gives, changes or decides their own rating.
Which step a rating is in, and the rating window, are the ratings module's.

Plan R3-2D (the Calibration Authority Matrix, A-312 to A-318) replaces the
steps: the direct manager proposes (S1); the person's HOD (every L5, and an
L4 whose position is mapped to `hod`, the nearest one above them) changes
and approves the department (S2); the unit CXO changes and approves the
division (S3); the Group CEO changes ratings at the leadership table and
signs it off (S4), where the CPO only proposes changes (the unit CXO agrees,
or the Group CEO rules); the CPO locks (S5). The skip-level, the HRBP and the
CPO no longer change ratings. Nobody sees their own rating before release,
whatever their role, and an ELT member's rating is read before the lock only
by those who see everyone's (the leadership table's closed session).

Plan R3-3A adds the bonus (A-201 to A-211): Rewards takes the eligibility
snapshot, runs the bonus and sets one person's own target; Rewards, the CPO
and the Group CEO read the runs and what-if results; the HRBP covering a
person (the CPO where none does) brings them in or leaves them out and marks
a leaver. A final result is read as the person's pay record is. Nobody
changes their own.

Break-glass widens only the READ checks of the classes a grant opens (goals,
ratings, pay; A-185), for the requester of an active grant, and never
`visible()`: a grant opens one person's goals by direct
link, never adds them to a list. Each such read is written to the audit log
(once per grant and request path per request) and marks the session so the
request commits it (app/db.py).

Roles: everyone in the access map is an employee. Line manager and skip-level
come from the reporting lines. All other roles come from position through
role_mapping (stand-in for X-21).
"""

from datetime import UTC, datetime

from sqlalchemy import exists, select
from sqlalchemy.orm import Session, aliased

from app.config import get_settings
from app.platform.access import (
    Action,
    Actor,
    DataClass,
    Decision,
    Resource,
    Role,
    VisibleSet,
)
from app.platform.access_refresh import ACCESS_MAP_GENERATION
from app.platform.models import AccessMapEntry, BreakGlassGrant, RoleMapping

# Section 12: roles that see every row of a data class.
SEES_ALL_GOALS = frozenset({Role.GROUP_CEO, Role.CPO})
SEES_ALL_SCORECARDS = frozenset(
    {Role.REWARDS, Role.FINANCE, Role.GROUP_CEO, Role.CPO, Role.PEOPLE_COMMITTEE}
)
# Roles whose "Unit" scope is the unit(s) they cover in role_mapping.
UNIT_ROLES_GOALS = frozenset({Role.HRBP, Role.UNIT_CXO})
# With goals following the reporting chain (goal_parent_rule "manager", A-105),
# everyone else sees scorecards along the chain too (A-239, replacing section
# 12's scorecard row below the roles above): the ones they enter and the ones
# their direct manager enters, with no unit scope (the HRBP's included). With
# the BRD's "cascade" rule, section 12 as written: JazzWorld for everyone, the
# own unit, and the units an HRBP or unit CXO covers.
UNIT_ROLES_SCORECARDS = frozenset({Role.HRBP, Role.UNIT_CXO})


def _scorecards_follow_chain() -> bool:
    """A-239 holds where goals follow the reporting chain (A-105)."""
    return get_settings().goal_parent_rule == "manager"


KIND_KPI = "kpi"
KIND_TEAM_KPI = "team_kpi"
# The 3-minute measure across everyone (plan 3A): medians, nobody's name.
KIND_ENTRY_TIMES = "entry_times"
KIND_SCORECARD = "scorecard"
KIND_SETTING = "setting"
KIND_NOTIFICATION = "notification"
KIND_BREAK_GLASS_GRANT = "break_glass_grant"
KIND_ACCEPTANCE_SUMMARY = "acceptance_summary"
KIND_ACCEPTANCE_MANAGERS = "acceptance_managers"
KIND_AUDIT_CHECKS = "audit_checks"

# Release 2 (plan R2-1A). For feedback, subject_person_ref is the person it is
# about and author_person_ref its giver.
KIND_SELF_REFLECTION = "feedback_self_reflection"
KIND_MANAGER_FEEDBACK = "feedback_manager"
KIND_PEER_FEEDBACK = "feedback_peer"
KIND_UPWARD_FEEDBACK = "feedback_upward"  # one answer: its giver only (C-02)
KIND_UPWARD_COMBINED = "feedback_upward_combined"  # subject: the manager it is about
# The feedback_item.kind values and the access kind for each.
FEEDBACK_KIND = {
    "self_reflection": KIND_SELF_REFLECTION,
    "manager": KIND_MANAGER_FEEDBACK,
    "peer": KIND_PEER_FEEDBACK,
    "upward": KIND_UPWARD_FEEDBACK,
}
# A check-in, its summaries and the employee's responses: subject is the
# employee, author the manager who took part (the organiser, R-02).
KIND_CHECK_IN = "check_in"
KIND_CHECK_IN_CONSENT = "check_in_consent"  # a consent tap, by either person for themselves
# A request for feedback on a KPI: subject is the KPI's owner, author the
# requester (A-34). One person's ask: subject is the person asked.
KIND_FEEDBACK_REQUEST = "feedback_request"
KIND_FEEDBACK_ASK = "feedback_ask"
# Data class P5: subject is the employee, author the manager in the meeting.
KIND_TRANSCRIPT = "transcript"
# A scorecard result (section 7; U-11): author is its maker.
KIND_SCORECARD_RESULT = "scorecard_result"
# A result still waiting for its check, or rejected: Finance only (A-119).
KIND_UNCHECKED_RESULT = "scorecard_result_unchecked"
# Plan R2-3B. The year-end lock of a scorecard's results: the Group CFO (A-128).
KIND_SCORECARD_LOCK = "scorecard_lock"
# A restated year result after the lock; author is its maker (A-131).
KIND_RESTATEMENT = "scorecard_restatement"
# The underpin penalty on a scorecard (F38, A-132).
KIND_UNDERPIN = "scorecard_underpin"
# Plan R3-1C. The VEON Group scorecard (section 7): it arrives as a file that
# Finance loads (A-169) and is read by the roles that see every scorecard and
# the Group CFO it measures (A-168), never by everyone as JazzWorld's is.
KIND_VEON_SCORECARD = "veon_scorecard"
# Plan R2-3C. The Forecast Agent's one-page note to the ELT after a month-end
# close (section 7): a Finance person sends it; the ELT (unit CXOs), the
# Group CEO and the CPO read it, and so does Finance (A-143).
KIND_FORECAST_NOTE = "forecast_note"
FORECAST_NOTE_READERS = frozenset({Role.FINANCE, Role.UNIT_CXO, Role.GROUP_CEO, Role.CPO})
# I-19 is open: who sets the underpin penalty. Until it is answered nobody
# records one (A-132); the answer goes here.
UNDERPIN_RECORDED_BY: frozenset[Role] = frozenset()

# Plan R3-1C, reference files (A-167, A-168): the market benchmark and the
# sales-commission population. Section 12 gives pay "All" to Rewards, the
# Group CEO and the CPO; Rewards loads them and a second Rewards person checks.
KIND_BENCHMARK = "benchmark"
KIND_COMMISSION_POPULATION = "commission_population"
PAY_DATA_KINDS = frozenset({KIND_BENCHMARK, KIND_COMMISSION_POPULATION})
PAY_DATA_READERS = frozenset({Role.REWARDS, Role.GROUP_CEO, Role.CPO})
VEON_SCORECARD_READERS = SEES_ALL_SCORECARDS | {Role.GROUP_CFO}
# Plan R3-1A (A-155, A-164). A plan year: its status, approvals count and gate.
KIND_PLAN_YEAR = "plan_year"
# One rule kind's versions (targets, mixes, rating scale, curve, matrix
# design, rounding); budgets are their own kind, since Finance reads them.
KIND_PLAN_RULE = "plan_rule"
KIND_PLAN_BUDGET = "plan_budget"
# The year's approval records (R-03).
KIND_PLAN_APPROVAL = "plan_approval"
# The nightly replay of calculations and the records it checks (A-162).
KIND_CALCULATION_CHECKS = "calculation_checks"
PLAN_RULE_READERS = frozenset({Role.REWARDS, Role.CPO, Role.GROUP_CEO, Role.PEOPLE_COMMITTEE})
PLAN_YEAR_READERS = PLAN_RULE_READERS | {Role.FINANCE}
CALCULATION_CHECK_READERS = frozenset({Role.REWARDS, Role.CPO})

# Plan R3-1B: ratings (P3) and pay (P4), section 12 (A-176 to A-186).
KIND_RATING = "rating"  # one person's rating of a plan year (the ratings: R3-2)
KIND_RATING_TOTALS = "rating_totals"  # counts by rating, never a name
KIND_PAY_RECORD = "pay_record"  # one person's salary, compa-ratio, bonus, increment
KIND_PAY_TOTALS = "pay_totals"  # counts and sums, never a name (A-186)
KIND_POOL_TOTALS = "pool_totals"  # the bonus pool's totals (R3-3): Finance's "pool totals only"
KIND_PAY_EXPORT = "pay_export"  # an export of pay data (R-06, A-181)
KIND_PAY_HOLD = "pay_hold"  # a compliance or disciplinary hold (F58; A-182 to A-184)
KIND_PAY_DISPUTE = "pay_dispute"  # raise, check, decide (A-282, A-291)
KIND_PAY_DISPUTE_ESCALATION = "pay_dispute_escalation"  # escalate, the CPO decides
KIND_RELEASE_DATES = "release_dates"  # the CPO's release dates of a plan year (A-179)
# Plan R3-2A: the moves on a rating (A-189 to A-199), each its own kind so a
# decision names the rule. subject: the person rated; unit_ref for a unit's mark.
KIND_RATING_PROPOSAL = "rating_proposal"  # propose, or change one's own proposal
KIND_RATING_DEPARTMENT_STEP = "rating_department_step"  # S2: the HOD changes (A-313)
KIND_RATING_DEPARTMENT_MARK = "rating_department_mark"  # S2: the HOD approves (A-313)
KIND_RATING_UNIT_STEP = "rating_unit_step"  # S3: the unit CXO changes (A-313)
KIND_RATING_ELT_STEP = "rating_elt_step"  # S4: the Group CEO changes (A-313)
KIND_RATING_UNIT_MARK = "rating_unit_mark"  # S3: the unit CXO approves (A-313)
KIND_RATING_SIGN_OFF = "rating_sign_off"  # S4: the Group CEO signs off (A-314)
KIND_RATING_YEAR = "rating_year"  # S5: the CPO locks (A-195)
# S4: the CPO proposes a change; the unit CXO agrees or the Group CEO rules (A-314).
KIND_RATING_ADJUSTMENT = "rating_adjustment"
KIND_RATING_ADJUSTMENT_ANSWER = "rating_adjustment_answer"
KIND_RATING_ADJUSTMENT_RULING = "rating_adjustment_ruling"
# A-316: the manager answers on an HOD's change to their team.
KIND_RATING_CONSULTATION = "rating_consultation"
KIND_RATING_EXCLUSION = "rating_exclusion"  # not rated this year (A-193)
KIND_SELF_ASSESSMENT = "rating_self_assessment"  # the "how", by the person (A-191)
KIND_MANAGER_ASSESSMENT = "rating_manager_assessment"  # the "how", by the manager
KIND_RATING_KPI_LEVEL = "rating_kpi_level"  # a qualitative KPI's level (A-190)
KIND_RATING_ACKNOWLEDGEMENT = "rating_acknowledgement"  # A-196
# Plan R3-2C (A-253): the four-fifths fairness test of a year's ratings,
# counts by group only. Read by the People Committee, the CPO, the Group CEO
# and Rewards; run on demand by Rewards and the CPO (and at the CPO's lock).
KIND_FAIRNESS_REPORT = "fairness_report"
FAIRNESS_READERS = frozenset({Role.PEOPLE_COMMITTEE, Role.CPO, Role.GROUP_CEO, Role.REWARDS})
FAIRNESS_RUNNERS = frozenset({Role.REWARDS, Role.CPO})
KIND_RATING_DISPUTE = "rating_dispute"  # the file: raise, read (A-197, A-321)
# Plan R3-2D slice 3 (A-321, A-322): the CPO appoints the panel, the manager
# gives a statement, the panel's HRBP (or the Group CEO for a head of
# department or above) records the outcome; the People Committee reads counts.
KIND_RATING_DISPUTE_PANEL = "rating_dispute_panel"
KIND_RATING_DISPUTE_STATEMENT = "rating_dispute_statement"
KIND_RATING_DISPUTE_OUTCOME = "rating_dispute_outcome"
KIND_RATING_DISPUTE_SUMMARY = "rating_dispute_summary"
RATING_DISPUTE_KINDS = frozenset(
    {
        KIND_RATING_DISPUTE,
        KIND_RATING_DISPUTE_PANEL,
        KIND_RATING_DISPUTE_STATEMENT,
        KIND_RATING_DISPUTE_OUTCOME,
    }
)
DISPUTE_SUMMARY_READERS = frozenset({Role.PEOPLE_COMMITTEE, Role.CPO, Role.GROUP_CEO})
# A-320: the fairness test shown live at S3 and S4, a warning: the unit CXO
# their division, the HRBP their units, the CPO and the Group CEO everyone.
KIND_FAIRNESS_LIVE = "fairness_live"
KIND_RATING_HANDOVER = "rating_handover"  # the old manager's note (A-198)
KIND_RATING_LEAVE = "rating_leave"  # long leave an HRBP records (A-199)
# Plan R3-2D slice 2, the matrix's guardrails: the HRBP acknowledges a change
# that needs it (8c) and records a concern for the next stage (8d), the CPO
# reads the flag-dismissal and DIST reports.
KIND_RATING_SCRUTINY = "rating_scrutiny"
KIND_RATING_CONCERN = "rating_concern"
KIND_RATING_GUARDRAIL_REPORT = "rating_guardrail_report"
# The leadership table (S4): the Group CEO chairs and changes, the CPO
# facilitates and proposes (A-313, A-314); both calibrate everyone.
RATING_ELT_STEP_ALL = frozenset({Role.GROUP_CEO, Role.CPO})
# A-315: every L5 heads a department; an L4 does where their position is mapped.
HOD_GRADE = "L5"
# Plan R3-3A: the bonus (A-201 to A-211). A plan year's snapshots, runs and
# what-if results; a final result is read as the pay record (KIND_PAY_RECORD).
KIND_BONUS_RUN = "bonus_run"
KIND_BONUS_TARGET = "bonus_target"  # one person's own target (A-201; STI-02 *)
KIND_BONUS_EXCEPTION = "bonus_exception"  # bring in or leave out (A-208)
KIND_BONUS_LEAVER = "bonus_leaver"  # good leaver or resigned (A-206)
# Plan R3-3C (A-247 to A-249): the People Committee approves or rejects a final
# or restatement run (STI-11 *), read by those who see runs and the committee;
# the CPO decides about an overpaid amount after a restatement (6.9 *, D-I).
# One's own letter is one's own pay record, after that year's release date.
KIND_BONUS_APPROVAL = "bonus_approval"
KIND_BONUS_RECOVERY = "bonus_recovery"
# Plan R3-3B: the bonus pool (A-228 to A-231). The pool's totals are
# KIND_POOL_TOTALS above (Rewards, the Group CEO, the CPO, the People
# Committee and Finance read them). The projection and the accrual use the
# Forecast Agent's score, so they go to who reads its ELT note (C-03, C-04;
# section 7: "the CFO, the CPO and the ELT") and not to Rewards. The CPO
# decides what remains of a pool (Developer BRD 6.6 *).
KIND_POOL_PROJECTION = "pool_projection"
KIND_POOL_ACCRUAL = "pool_accrual"
KIND_POOL_DECISION = "pool_decision"
POOL_PROJECTION_READERS = frozenset(
    {Role.FINANCE, Role.GROUP_CFO, Role.UNIT_CXO, Role.GROUP_CEO, Role.CPO}
)
POOL_ACCRUAL_MAKERS = frozenset({Role.FINANCE, Role.GROUP_CFO})
# ENABLE history (I-12; A-221): past goals and team links are goals (P1);
# reviews, competencies and final ratings are ratings (P3), long released.
# Read only: nothing in them is ever changed here.
KIND_ENABLE_GOALS = "enable_goals"
KIND_ENABLE_REVIEWS = "enable_reviews"
# Plan R3-4A: the merit matrix (A-244). Rewards builds it, the CPO approves
# one option per budget; Rewards, the CPO, the Group CEO and the People
# Committee read every build (cells and counts, never a name); Finance reads
# the approved matrices' totals only, as the pool's ("budget only", section 12).
KIND_SALARY_MATRIX = "salary_matrix"
KIND_SALARY_MATRIX_TOTALS = "salary_matrix_totals"
SALARY_MATRIX_READERS = frozenset({Role.REWARDS, Role.GROUP_CEO, Role.CPO, Role.PEOPLE_COMMITTEE})
# Plan R3-4B: the pay review desk (A-254 to A-257). The desk as a whole (every
# sheet, unit and band) is read by those who see all pay; Rewards opens it,
# records promotions and checks each unit; a manager changes their direct
# reports' increases while the salary-review window is open; the skip-level
# (in the window) and then the unit CXO (the CPO where a unit has none)
# approve or send back a sheet; the CPO signs off the year and the Group CEO
# the ELT members' increases.
KIND_SALARY_DESK = "salary_desk"
KIND_SALARY_PROMOTION = "salary_promotion"
KIND_SALARY_ADJUSTMENT = "salary_adjustment"  # subject: the person whose increase it is
KIND_SALARY_SHEET_SKIP = "salary_sheet_skip_level"  # subject: the sheet's manager
KIND_SALARY_SHEET_UNIT = "salary_sheet_unit"  # unit_ref: the sheet's unit
KIND_SALARY_SIGN_OFF = "salary_sign_off"
KIND_SALARY_SIGN_OFF_ELT = "salary_sign_off_elt"
SALARY_DESK_KINDS = frozenset(
    {
        KIND_SALARY_DESK,
        KIND_SALARY_PROMOTION,
        KIND_SALARY_ADJUSTMENT,
        KIND_SALARY_SHEET_SKIP,
        KIND_SALARY_SHEET_UNIT,
        KIND_SALARY_SIGN_OFF,
        KIND_SALARY_SIGN_OFF_ELT,
    }
)
# Plan R3-5A: the payroll file (A-271, A-276, A-278). Rewards makes a file,
# a second Rewards person checks it (the maker never checks their own, in
# the service), Rewards uploads the return and explains its breaks; Rewards
# downloads an approved file; Rewards, the CPO and the Group CEO read every
# file and the reconciliation; Finance reads each file's control totals.
KIND_PAYROLL_FILE = "payroll_file"
KIND_PAYROLL_DOWNLOAD = "payroll_download"
KIND_PAYROLL_TOTALS = "payroll_totals"
PAYROLL_KINDS = frozenset({KIND_PAYROLL_FILE, KIND_PAYROLL_DOWNLOAD, KIND_PAYROLL_TOTALS})
# Plan R3-5C: the committee packs (A-298 to A-306). Rewards and the CPO make a
# pack; Rewards, the CPO and the Group CEO read and download every pack; the
# People Committee reads and downloads its own (A-302). Finance and everyone
# else see none. A download is a read: the service logs it as an export.
KIND_COMMITTEE_PACK = "committee_pack"  # any pack: the Board's, VEON RemCo's
KIND_PEOPLE_COMMITTEE_PACK = "people_committee_pack"  # the People Committee's own
PACK_KINDS = frozenset({KIND_COMMITTEE_PACK, KIND_PEOPLE_COMMITTEE_PACK})
PACK_MAKERS = frozenset({Role.REWARDS, Role.CPO})
# Section 12: "All" for ratings (Rewards; Group CEO, CPO) and for pay
# (Rewards "sets the rules"; Group CEO, CPO "signs off").
SEES_ALL_PAY = frozenset({Role.REWARDS, Role.GROUP_CEO, Role.CPO})
SEES_ALL_RATINGS = SEES_ALL_PAY
# Section 12: "Unit" for ratings and pay.
UNIT_ROLES_PAY = frozenset({Role.HRBP, Role.UNIT_CXO})
PAY_EXPORTERS = SEES_ALL_PAY  # R-06 (A-181)
PAY_HOLD_READERS = frozenset({Role.COMPLIANCE, Role.REWARDS, Role.CPO, Role.GROUP_CEO})
PAY_HOLD_KEEPERS = frozenset({Role.COMPLIANCE})  # X-07, X-08 open (A-182, A-183)
# A-186: who the People Committee sees by name, until I-2 and X-21 say.
ELT_GRADE = "ELT"
# Break-glass (A-185): the classes a grant may open.
BREAK_GLASS_OPENS = ("goals", "ratings", "pay")
_OPENS_OF = {DataClass.GOALS: "goals", DataClass.RATINGS: "ratings", DataClass.PAY: "pay"}

# R-08 (owner, 5 Oct 2026): who may ask for break-glass access.
BREAK_GLASS_REQUESTERS = frozenset({Role.HRBP, Role.COMPLIANCE})
# R-09, A-26 (owner, 9 Oct 2026): who reads the acceptance report.
ACCEPTANCE_SUMMARY_READERS = frozenset({Role.PEOPLE_COMMITTEE, Role.CPO, Role.GROUP_CEO, Role.HRBP})
ACCEPTANCE_ALL_MANAGERS = frozenset({Role.CPO, Role.GROUP_CEO})
# Session flag: this request wrote audit entries for reads; commit them.
COMMIT_READS = "commit_reads"


def allow(rule: str) -> Decision:
    return Decision(allowed=True, reason=rule)


def deny(rule: str) -> Decision:
    return Decision(allowed=False, reason=rule)


class AccessMapPolicy:
    def __init__(self, session: Session, request_path: str | None = None) -> None:
        self.session = session
        # Recorded with each read made under break-glass (A-22).
        self.request_path = request_path
        self._reads_logged: set[tuple[str, str | None]] = set()
        # Facts read from the access map, kept for this policy's life (one
        # request or one job run), so a list of N rows checks N rows without
        # N queries. Dropped whenever the session refreshes the access map
        # (ACCESS_MAP_GENERATION), so a check never uses an old map. Break-glass
        # grants are never kept: they change during a request and end by time.
        self._memo: dict[tuple, object] = {}
        self._memo_generation: int | None = None

    def _cached(self, key: tuple, compute):  # noqa: ANN001, ANN202 (any fact)
        generation = self.session.info.get(ACCESS_MAP_GENERATION, 0)
        if generation != self._memo_generation:
            self._memo.clear()
            self._memo_generation = generation
        if key not in self._memo:
            self._memo[key] = compute()
        return self._memo[key]

    # ---- facts from the access map -------------------------------------------

    def entry(self, person_ref: str) -> AccessMapEntry | None:
        # Kept here as well as in the session: the session's identity map holds
        # objects weakly, so without this every check queried the row again.
        return self._cached(
            ("entry", person_ref), lambda: self.session.get(AccessMapEntry, person_ref)
        )

    def _mapped(self, person_ref: str) -> list[tuple[str, str | None]]:
        """(role, covers_unit_ref) rows for the person's position."""

        def compute() -> tuple[tuple[str, str | None], ...]:
            stmt = (
                select(RoleMapping.role, RoleMapping.covers_unit_ref)
                .join(AccessMapEntry, AccessMapEntry.position_ref == RoleMapping.position_ref)
                .where(AccessMapEntry.person_ref == person_ref)
            )
            return tuple((role, unit) for role, unit in self.session.execute(stmt))

        return list(self._cached(("mapped", person_ref), compute))

    def _line(self, manager_ref: str) -> set[str]:
        """Direct and indirect reports (section 12, "Line"). UNION, not UNION
        ALL, so a cycle in bad source data cannot loop forever."""

        def compute() -> frozenset[str]:
            line = (
                select(AccessMapEntry.person_ref)
                .where(AccessMapEntry.manager_ref == manager_ref)
                .cte("line", recursive=True)
            )
            line = line.union(
                select(AccessMapEntry.person_ref).join(
                    line, AccessMapEntry.manager_ref == line.c.person_ref
                )
            )
            return frozenset(self.session.scalars(select(line.c.person_ref)))

        return set(self._cached(("line", manager_ref), compute))

    def _covered_units(self, person_ref: str, roles: frozenset[Role]) -> set[str]:
        return {
            unit
            for role, unit in self._mapped(person_ref)
            if unit is not None and Role(role) in roles
        }

    def units_covered_as(self, person_ref: str, role: Role) -> set[str]:
        """The units a person's position covers in one mapped role."""
        return {unit for mapped, unit in self._mapped(person_ref) if unit and mapped == role.value}

    def units_led(self, actor: Actor) -> set[str]:
        """The units the actor leads as unit CXO (R-01, R-04): where they enter
        the scorecard and give unit-wide team KPIs."""
        return self._covered_units(actor.person_ref, actor.roles & {Role.UNIT_CXO})

    def _scorecards_entered(self, person_ref: str, roles: frozenset[Role]) -> tuple[bool, set[str]]:
        """The scorecards a person enters, as the edit rule below has it
        (R-04): JazzWorld for the Group CEO, and the units they lead as unit CXO."""
        return Role.GROUP_CEO in roles, self._covered_units(person_ref, roles & {Role.UNIT_CXO})

    def line_of(self, manager_ref: str) -> set[str]:
        """Everyone below a person, directly or not (section 12, "Line")."""
        return self._line(manager_ref)

    def hod_map(self) -> dict[str, str | None]:
        """Each person's HOD (A-315): the nearest person above them in the
        reporting line who heads a department, being L5 or holding a
        position mapped to `hod`; None where nobody above them does."""

        def compute() -> dict[str, str | None]:
            rows = self.session.execute(
                select(AccessMapEntry.person_ref, AccessMapEntry.manager_ref)
            ).all()
            manager = {ref: mgr for ref, mgr in rows}
            heads = self.heads_of_department()
            found: dict[str, str | None] = {}
            for ref in manager:
                above, seen = manager.get(ref), {ref}
                while above is not None and above not in heads and above not in seen:
                    seen.add(above)
                    above = manager.get(above)
                found[ref] = above if above in heads else None
            return found

        return self._cached(("hod_map",), compute)

    def heads_of_department(self) -> set[str]:
        """Everyone who heads a department (A-315): L5, or a position mapped to `hod`."""

        def compute() -> frozenset[str]:
            graded = select(AccessMapEntry.person_ref).where(AccessMapEntry.grade == HOD_GRADE)
            mapped = (
                select(AccessMapEntry.person_ref)
                .join(RoleMapping, RoleMapping.position_ref == AccessMapEntry.position_ref)
                .where(RoleMapping.role == Role.HOD.value)
            )
            return frozenset(self.session.scalars(graded)) | frozenset(self.session.scalars(mapped))

        return set(self._cached(("heads",), compute))

    def hod_of(self, person_ref: str) -> str | None:
        """The person's HOD (A-315), or None."""
        return self.hod_map().get(person_ref)

    def senior(self, person_ref: str) -> bool:
        """A head of department or above (A-321): grade ELT, a head of
        department, or above one in the reporting line. The Group CEO decides
        their disputes alone."""
        entry = self.entry(person_ref)
        if entry is None:
            return False
        if entry.grade == ELT_GRADE:
            return True
        heads = self.heads_of_department()
        return person_ref in heads or bool(self._line(person_ref) & heads)

    def dispute_panel(self, person_ref: str, plan_year: int | None) -> tuple[str | None, ...]:
        """The panels appointed on the person's disputes (A-321): HRBP, senior
        leader, HRBP, ... (one pair a year); empty when none. None (no year)
        reads every year. Kept for the request; `forget_panels` after an
        appointment."""

        def compute() -> dict[str, tuple[tuple[int, str, str], ...]]:
            from app.ratings.models import Rating, RatingDispute

            rows = self.session.execute(
                select(
                    Rating.person_ref,
                    Rating.plan_year,
                    RatingDispute.panel_hrbp_person_ref,
                    RatingDispute.panel_leader_person_ref,
                )
                .join(Rating, Rating.id == RatingDispute.rating_id)
                .where(RatingDispute.panel_hrbp_person_ref.is_not(None))
            )
            found: dict[str, list[tuple[int, str, str]]] = {}
            for ref, year, hrbp, leader in rows:
                found.setdefault(ref, []).append((year, hrbp, leader))
            return {ref: tuple(panels) for ref, panels in found.items()}

        found: list[str | None] = []
        for year, hrbp, leader in self._cached(("panels",), compute).get(person_ref, ()):
            if plan_year is None or year == plan_year:
                found += [hrbp, leader]
        return tuple(found)

    def forget_panels(self) -> None:
        """A panel was appointed in this request: read them again."""
        self._memo.pop(("panels",), None)

    def department_of(self, hod_ref: str) -> set[str]:
        """Everyone whose HOD this person is."""
        return {ref for ref, hod in self.hod_map().items() if hod == hod_ref}

    def people_with_role(self, role: Role) -> list[str]:
        """Everyone whose position carries a mapped role (e.g. the CPO), to tell them something."""
        stmt = (
            select(AccessMapEntry.person_ref)
            .join(RoleMapping, RoleMapping.position_ref == AccessMapEntry.position_ref)
            .where(RoleMapping.role == role.value)
            .order_by(AccessMapEntry.person_ref)
        )
        return list(dict.fromkeys(self.session.scalars(stmt)))

    def units_covered_by_role(self, role: Role) -> set[str]:
        """Every unit some position covers in this role (a unit no unit CXO
        covers, or no HRBP, has the CPO stand in; plan R3-2A)."""

        def compute() -> frozenset[str]:
            stmt = select(RoleMapping.covers_unit_ref).where(
                RoleMapping.role == role.value, RoleMapping.covers_unit_ref.is_not(None)
            )
            return frozenset(self.session.scalars(stmt))

        return set(self._cached(("covered_by", role), compute))

    def hrbp_units(self, actor: Actor) -> set[str]:
        """The units an HRBP covers."""
        return self._covered_units(actor.person_ref, actor.roles & {Role.HRBP})

    def manager_of(self, person_ref: str) -> str | None:
        """The person's direct line manager, from the access map."""
        entry = self.entry(person_ref)
        return entry.manager_ref if entry else None

    def _direct_reports(self, manager_ref: str) -> set[str]:
        def compute() -> frozenset[str]:
            stmt = select(AccessMapEntry.person_ref).where(
                AccessMapEntry.manager_ref == manager_ref
            )
            return frozenset(self.session.scalars(stmt))

        return set(self._cached(("direct", manager_ref), compute))

    def _two_levels(self, manager_ref: str) -> set[str]:
        """Direct reports and their direct reports: the people whose manager
        or manager's manager this person is (C-08)."""
        direct = self._direct_reports(manager_ref)
        below: set[str] = set()
        if direct:
            stmt = select(AccessMapEntry.person_ref).where(AccessMapEntry.manager_ref.in_(direct))
            below = set(self.session.scalars(stmt))
        return direct | below

    def active_grant(
        self,
        requester_ref: str,
        subject_ref: str,
        now: datetime | None = None,
        opens: str = "goals",
    ) -> BreakGlassGrant | None:
        """The requester's approved break-glass grant on this person that has
        not reached its end and opens this class (A-19, A-20, A-185); None
        otherwise."""
        now = now or datetime.now(UTC)
        return self.session.scalar(
            select(BreakGlassGrant)
            .where(
                BreakGlassGrant.requester_person_ref == requester_ref,
                BreakGlassGrant.subject_person_ref == subject_ref,
                BreakGlassGrant.status == "approved",
                BreakGlassGrant.ends_at > now,
                BreakGlassGrant.opens.any(opens),
            )
            .order_by(BreakGlassGrant.ends_at.desc())
            .limit(1)
        )

    def _log_break_glass_read(self, actor: Actor, grant: BreakGlassGrant) -> None:
        """Every look under break-glass is logged: who, whose, when and why
        (section 12; A-22). Once per grant and page per request, so a list of
        ten KPIs is one entry, not ten."""
        from app.platform import audit

        key = (str(grant.id), self.request_path)
        if key in self._reads_logged:
            return
        self._reads_logged.add(key)
        audit.record(
            self.session,
            who=audit.person(actor.person_ref),
            action="read",
            subject_type="break_glass_grant",
            subject_id=str(grant.id),
            reason=grant.reason,
            detail={"person": grant.subject_person_ref, "path": self.request_path},
        )
        self.session.info[COMMIT_READS] = True

    # ---- AccessPolicy --------------------------------------------------------

    def roles_of(self, person_ref: str) -> frozenset[Role]:
        return self._cached(("roles", person_ref), lambda: self._roles_of(person_ref))

    def _roles_of(self, person_ref: str) -> frozenset[Role]:
        if self.entry(person_ref) is None:
            return frozenset()
        roles = {Role.EMPLOYEE}
        report = aliased(AccessMapEntry)
        report_of_report = aliased(AccessMapEntry)
        has_reports = self.session.scalar(select(exists().where(report.manager_ref == person_ref)))
        if has_reports:
            roles.add(Role.LINE_MANAGER)
            has_indirect = self.session.scalar(
                select(
                    exists()
                    .where(report.manager_ref == person_ref)
                    .where(report_of_report.manager_ref == report.person_ref)
                )
            )
            if has_indirect:
                roles.add(Role.SKIP_LEVEL)
        roles.update(Role(role) for role, _ in self._mapped(person_ref))
        if self.entry(person_ref).grade == HOD_GRADE:  # type: ignore[union-attr]
            roles.add(Role.HOD)  # A-315
        return frozenset(roles)

    def visible(self, actor: Actor, data_class: DataClass) -> VisibleSet:
        if data_class in (DataClass.PAY, DataClass.RATINGS):
            # Turns on the review window and the release dates, which can change
            # within one request: never kept.
            return self._visible(actor, data_class)
        return self._cached(
            ("visible", actor, data_class), lambda: self._visible(actor, data_class)
        )

    def _visible(self, actor: Actor, data_class: DataClass) -> VisibleSet:
        me = self.entry(actor.person_ref)
        if me is None:
            return VisibleSet(everyone=False, person_refs=frozenset(), unit_refs=frozenset())

        if data_class is DataClass.GOALS:
            if actor.roles & SEES_ALL_GOALS:
                return VisibleSet(everyone=True, person_refs=frozenset(), unit_refs=frozenset())
            people = {actor.person_ref} | self._line(actor.person_ref)
            units = self._covered_units(actor.person_ref, actor.roles & UNIT_ROLES_GOALS)
            return VisibleSet(
                everyone=False, person_refs=frozenset(people), unit_refs=frozenset(units)
            )

        if data_class is DataClass.FEEDBACK:
            # Feedback differs by kind: use visible_feedback().
            return VisibleSet(everyone=False, person_refs=frozenset(), unit_refs=frozenset())

        if data_class is DataClass.SCORECARDS:
            if actor.roles & SEES_ALL_SCORECARDS:
                return VisibleSet(everyone=True, person_refs=frozenset(), unit_refs=frozenset())
            if not _scorecards_follow_chain():
                units = {me.unit_ref} | self._covered_units(
                    actor.person_ref, actor.roles & UNIT_ROLES_SCORECARDS
                )
                return VisibleSet(
                    everyone=False,
                    person_refs=frozenset(),
                    unit_refs=frozenset(units),
                    jazzworld=True,
                )
            # A-239: the scorecards one enters (the CEO JazzWorld, a unit CXO
            # their unit's; A-116) and the ones one's direct manager enters.
            jazzworld, units = self._scorecards_entered(actor.person_ref, actor.roles)
            if me.manager_ref is not None:
                above = self._scorecards_entered(me.manager_ref, self.roles_of(me.manager_ref))
                jazzworld = jazzworld or above[0]
                units = units | above[1]
            return VisibleSet(
                everyone=False,
                person_refs=frozenset(),
                unit_refs=frozenset(units),
                jazzworld=jazzworld,
            )

        if data_class in (DataClass.PAY, DataClass.RATINGS):
            return self._visible_pay_or_ratings(actor, data_class)

        return VisibleSet(everyone=False, person_refs=frozenset(), unit_refs=frozenset())

    def _visible_pay_or_ratings(self, actor: Actor, data_class: DataClass) -> VisibleSet:
        """Section 12's ratings and pay rows, for lists. The person's own row
        once released (the current pay record: any year's date, A-179); never
        a break-glass subject."""
        pay = data_class is DataClass.PAY
        if actor.roles & (SEES_ALL_PAY if pay else SEES_ALL_RATINGS):
            return VisibleSet(everyone=True, person_refs=frozenset(), unit_refs=frozenset())
        people: set[str] = set()
        if self.released("pay" if pay else "ratings", None):
            people.add(actor.person_ref)
        if not pay or self.review_window_open():
            people |= self._line(actor.person_ref)
        if not pay:
            people |= self.department_of(actor.person_ref)  # A-315: the HOD's department
        if Role.PEOPLE_COMMITTEE in actor.roles:
            people |= self.elt_people()
        units = self._covered_units(actor.person_ref, actor.roles & UNIT_ROLES_PAY)
        return VisibleSet(everyone=False, person_refs=frozenset(people), unit_refs=frozenset(units))

    # ---- facts for ratings and pay (plan R3-1B) -------------------------------

    def released(self, kind: str, plan_year: int | None) -> bool:
        """Whether the CPO's release date of that kind (ratings, pay) has
        passed for the plan year; for None, for any plan year (A-179)."""
        from app.pay import release

        return release.released(self.session, kind, plan_year)

    def review_window_open(self) -> bool:
        """Whether the salary-review window (a run-time setting, A-178) is open today."""
        from app.pay import release

        return release.review_window_open(self.session)

    def elt_people(self) -> set[str]:
        """People whose grade is ELT (A-186)."""

        def compute() -> frozenset[str]:
            stmt = select(AccessMapEntry.person_ref).where(AccessMapEntry.grade == ELT_GRADE)
            return frozenset(self.session.scalars(stmt))

        return set(self._cached(("elt",), compute))

    def visible_feedback(self, actor: Actor, kind: str) -> VisibleSet:
        """For list queries of one kind of P2 data: the people whose feedback
        or check-ins of this kind the actor may see because of who they are
        (section 6; C-01, C-02, C-08). Add the actor's own items as giver, and
        check-ins they took part in as manager, in the query itself (A-31):
        those rows are allowed by author, not by subject."""
        none = VisibleSet(everyone=False, person_refs=frozenset(), unit_refs=frozenset())
        if self.entry(actor.person_ref) is None:
            return none
        me = actor.person_ref
        if kind in (KIND_SELF_REFLECTION, KIND_PEER_FEEDBACK):
            people = {me} | self._direct_reports(me)
            return VisibleSet(everyone=False, person_refs=frozenset(people), unit_refs=frozenset())
        if kind in (KIND_MANAGER_FEEDBACK, KIND_CHECK_IN):
            people = {me} | self._two_levels(me)
            units = self.hrbp_units(actor)
            return VisibleSet(
                everyone=False, person_refs=frozenset(people), unit_refs=frozenset(units)
            )
        if kind == KIND_UPWARD_COMBINED:
            return VisibleSet(everyone=False, person_refs=frozenset({me}), unit_refs=frozenset())
        return none

    def people_in(self, visible_set: VisibleSet) -> set[str]:
        """Resolve a visible set to the people it covers, from the access map."""

        def compute() -> frozenset[str]:
            stmt = select(AccessMapEntry.person_ref)
            if not visible_set.everyone:
                stmt = stmt.where(
                    AccessMapEntry.person_ref.in_(visible_set.person_refs)
                    | AccessMapEntry.unit_ref.in_(visible_set.unit_refs)
                )
            return frozenset(self.session.scalars(stmt))

        return set(self._cached(("people_in", visible_set), compute))

    def check(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        if self.entry(actor.person_ref) is None:
            return deny("actor_not_in_access_map")
        if resource.data_class is DataClass.GOALS:
            return self._check_goals(actor, action, resource)
        if resource.data_class is DataClass.SCORECARDS:
            return self._check_scorecards(actor, action, resource)
        if resource.data_class is DataClass.FEEDBACK:
            return self._check_feedback(actor, action, resource)
        if resource.data_class is DataClass.TRANSCRIPTS:
            return self._check_transcript(actor, action, resource)
        if resource.data_class is DataClass.SETTINGS:
            return self._check_settings(actor, action)
        if resource.data_class is DataClass.NOTIFICATIONS:
            return self._check_notifications(actor, resource)
        if resource.data_class is DataClass.BREAK_GLASS:
            return self._check_break_glass(actor, action, resource)
        if resource.data_class is DataClass.AGENT_REPORT:
            return self._check_agent_report(actor, action, resource)
        if resource.data_class is DataClass.AUDIT:
            return self._check_audit(actor, action, resource)
        if resource.data_class is DataClass.PAY_DATA:
            return self._check_pay_data(actor, action, resource)
        if resource.data_class is DataClass.REWARD_RULES:
            return self._check_reward_rules(actor, action, resource)
        if resource.data_class in (DataClass.PAY, DataClass.RATINGS):
            return self._check_pay_or_ratings(actor, action, resource)
        return deny("no_rule_for_data_class")

    # ---- goals ---------------------------------------------------------------

    def _check_goals(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        if resource.kind == KIND_ENABLE_GOALS and action is not Action.READ:
            return deny("enable_history_read_only")
        if resource.kind == KIND_ENTRY_TIMES:
            # Owner, 9 Oct 2026: the CPO sees how long entering and agreeing take.
            if action is Action.READ and Role.CPO in actor.roles:
                return allow("entry_times_cpo")
            return deny("entry_times_cpo_only")
        subject_ref = resource.subject_person_ref
        subject = self.entry(subject_ref) if subject_ref else None

        if action is Action.READ:
            if subject is None:
                return deny("subject_not_in_access_map")
            seen = self.visible(actor, DataClass.GOALS)
            if seen.everyone:
                return allow("goals_all")
            if subject.person_ref == actor.person_ref:
                return allow("goals_own")
            if subject.person_ref in seen.person_refs:
                return allow("goals_line")
            if subject.unit_ref in seen.unit_refs:
                return allow("goals_unit")
            grant = self.active_grant(actor.person_ref, subject.person_ref)
            if grant is not None:
                # Read only: every other goals action stays refused (A-19).
                self._log_break_glass_read(actor, grant)
                return Decision(allowed=True, reason="goals_break_glass", via_break_glass=True)
            return deny("goals_not_in_scope")

        if resource.kind == KIND_TEAM_KPI and action is Action.CREATE and subject_ref is None:
            # Creating a team KPI (R-01): a unit CXO for a unit they cover
            # (resource.unit_ref); otherwise a line manager, for their line.
            if resource.unit_ref is not None:
                covered = self._covered_units(actor.person_ref, actor.roles & {Role.UNIT_CXO})
                if resource.unit_ref in covered:
                    return allow("team_kpi_unit_cxo_creates")
                return deny("team_kpi_unit_cxo_only")
            if Role.LINE_MANAGER in actor.roles:
                return allow("team_kpi_line_manager_creates")
            return deny("team_kpi_line_manager_only")

        if resource.kind == KIND_TEAM_KPI and action is Action.CREATE:
            # Giving a team KPI to a person (R-01): line manager for their own
            # line; unit CXO for the whole unit.
            if subject is None:
                return deny("subject_not_in_access_map")
            if subject.person_ref in self._line(actor.person_ref):
                return allow("team_kpi_line_manager_own_line")
            covered = self._covered_units(actor.person_ref, actor.roles & {Role.UNIT_CXO})
            if subject.unit_ref in covered:
                return allow("team_kpi_unit_cxo_own_unit")
            return deny("team_kpi_not_in_line_or_unit")

        if action in (Action.CREATE, Action.EDIT):
            if subject is not None and subject.person_ref == actor.person_ref:
                return allow("goals_own_edit")
            return deny("goals_edit_own_only")

        if action is Action.APPROVE:
            # Agreeing a KPI or a mid-year change: the owner's line manager (section 5).
            if subject is not None and subject.manager_ref == actor.person_ref:
                return allow("goals_direct_manager_agrees")
            return deny("goals_agree_direct_manager_only")

        return deny("no_rule_for_action")

    # ---- scorecards ----------------------------------------------------------

    def _check_scorecards(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        unit = resource.unit_ref  # None means the JazzWorld scorecard

        if resource.kind == KIND_SCORECARD_RESULT and action is not Action.READ:
            # Section 7: Finance enters results; a second Finance person
            # approves closed and manual ones (maker-checker; U-11).
            if Role.FINANCE not in actor.roles:
                return deny("scorecard_result_finance_only")
            if action is Action.CREATE:
                return allow("scorecard_result_finance_enters")
            if action is Action.APPROVE:
                if resource.author_person_ref == actor.person_ref:
                    return deny("scorecard_result_not_own_entry")
                return allow("scorecard_result_second_finance_person")
            return deny("scorecard_result_never_edited")

        if resource.kind == KIND_SCORECARD_LOCK and action is not Action.READ:
            # Section 7: year-end results are "locked by the Group CFO", for
            # every scorecard (A-128). No delegate until one is named.
            if action is Action.APPROVE and Role.GROUP_CFO in actor.roles:
                return allow("scorecard_lock_group_cfo")
            return deny("scorecard_lock_group_cfo_only")

        if resource.kind == KIND_RESTATEMENT and action is not Action.READ:
            # Section 4: Finance restates a result after locking; the Group
            # CFO approves it, or another Finance person if the CFO made it.
            # Never the maker (A-131).
            if Role.FINANCE not in actor.roles:
                return deny("restatement_finance_only")
            if action is Action.CREATE:
                return allow("restatement_finance_enters")
            if action is Action.APPROVE:
                maker = resource.author_person_ref
                if maker == actor.person_ref:
                    return deny("restatement_not_own_entry")
                if Role.GROUP_CFO in actor.roles:
                    return allow("restatement_group_cfo_approves")
                if maker is not None and Role.GROUP_CFO in self.roles_of(maker):
                    return allow("restatement_second_finance_for_cfo")
                return deny("restatement_group_cfo_approves_only")
            return deny("restatement_never_edited")

        if resource.kind == KIND_UNDERPIN and action is not Action.READ:
            # I-19 open: no role records the penalty yet (A-132).
            if action is Action.CREATE and actor.roles & UNDERPIN_RECORDED_BY:
                return allow("underpin_recorded_by_i19_role")
            return deny("underpin_awaits_i19")

        if resource.kind == KIND_VEON_SCORECARD:
            # A-168, A-169: read by the all-scorecards roles and the Group
            # CFO; Finance loads it from VEON's file (create, and replacing
            # its lines while it has no results). Nobody types it in.
            if action is Action.READ:
                if actor.roles & VEON_SCORECARD_READERS:
                    return allow("veon_scorecard_readers")
                return deny("veon_scorecard_readers_only")
            if action in (Action.CREATE, Action.EDIT) and Role.FINANCE in actor.roles:
                return allow("veon_scorecard_finance_loads")
            return deny("veon_scorecard_finance_loads_only")
        if resource.kind == KIND_FORECAST_NOTE:
            # A-143 (owner, 26 Oct 2026): Finance sends the note; it is for
            # the ELT, the Group CEO and the CPO. It covers the JazzWorld
            # scorecard only; its readers are named here, apart from who may
            # open the scorecard itself (A-239).
            if action is Action.READ:
                if actor.roles & FORECAST_NOTE_READERS:
                    return allow("forecast_note_elt_and_finance_read")
                return deny("forecast_note_elt_and_finance_only")
            if action is Action.CREATE and Role.FINANCE in actor.roles:
                return allow("forecast_note_finance_sends")
            return deny("forecast_note_finance_sends_only")

        if resource.kind == KIND_UNCHECKED_RESULT:
            # A-119 (owner, 23 Oct 2026): an unchecked or rejected number
            # never shows as a result to anyone but Finance.
            if action is Action.READ and Role.FINANCE in actor.roles:
                return allow("scorecard_result_unchecked_finance")
            return deny("scorecard_result_unchecked_finance_only")

        if action is Action.READ:
            if not _scorecards_follow_chain():
                # The BRD's cascade rule: section 12 as written.
                if unit is None:
                    return allow("scorecard_jazzworld_everyone")
                seen = self.visible(actor, DataClass.SCORECARDS)
                if seen.everyone:
                    return allow("scorecards_all")
                if unit in seen.unit_refs:
                    return allow("scorecards_own_or_covered_unit")
                return deny("scorecards_not_in_scope")
            # A-239: along the reporting chain (see visible()).
            seen = self.visible(actor, DataClass.SCORECARDS)
            if seen.everyone:
                return allow("scorecards_all")
            if unit is None:
                if seen.jazzworld:
                    return allow("scorecard_jazzworld_own_or_manager")
                return deny("scorecards_not_in_chain")
            if unit in seen.unit_refs:
                return allow("scorecard_own_or_manager")
            return deny("scorecards_not_in_chain")

        if action in (Action.CREATE, Action.EDIT):
            # R-04: the CEO enters the company scorecard; each CXO their own SBU.
            if unit is None:
                if Role.GROUP_CEO in actor.roles:
                    return allow("scorecard_jazzworld_ceo_enters")
                return deny("scorecard_jazzworld_ceo_only")
            covered = self._covered_units(actor.person_ref, actor.roles & {Role.UNIT_CXO})
            if unit in covered:
                return allow("scorecard_unit_cxo_enters")
            return deny("scorecard_unit_cxo_only")

        return deny("no_rule_for_action")

    # ---- feedback and check-ins (P2) and transcripts (P5), release 2 ---------

    def _check_feedback(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        subject = self.entry(resource.subject_person_ref) if resource.subject_person_ref else None
        if subject is None:
            return deny("subject_not_in_access_map")
        me = actor.person_ref
        kind = resource.kind
        author = resource.author_person_ref
        manager = subject.manager_ref
        managers_manager = self.manager_of(manager) if manager else None
        is_hrbp = subject.unit_ref in self.hrbp_units(actor)

        if action is Action.READ:
            if kind in FEEDBACK_KIND.values() and author == me:
                return allow("feedback_giver_sees_own")  # A-31
            if kind == KIND_SELF_REFLECTION:
                # Section 6: employee and manager.
                if me in (subject.person_ref, manager):
                    return allow("self_reflection_employee_and_manager")
                return deny("self_reflection_employee_and_manager_only")
            if kind == KIND_PEER_FEEDBACK:
                # Section 6: the employee and the manager (C-02).
                if me in (subject.person_ref, manager):
                    return allow("peer_feedback_employee_and_manager")
                return deny("peer_feedback_employee_and_manager_only")
            if kind == KIND_UPWARD_FEEDBACK:
                # Nobody but its giver sees a single upward answer (C-02).
                return deny("upward_answer_giver_only")
            if kind == KIND_UPWARD_COMBINED:
                # The manager, combined only; the three-answer rule is the
                # service's (section 6).
                if me == subject.person_ref:
                    return allow("upward_combined_manager_only")
                return deny("upward_combined_manager_only")
            if kind in (KIND_MANAGER_FEEDBACK, KIND_CHECK_IN):
                # Section 6: employee, manager, skip-level (C-08) and HRBP;
                # for a check-in also the manager who took part.
                if me == subject.person_ref:
                    return allow("p2_own")
                if kind == KIND_CHECK_IN and author == me:
                    return allow("check_in_participant")
                if me == manager:
                    return allow("p2_manager")
                if me == managers_manager:
                    return allow("p2_managers_manager")
                if is_hrbp:
                    return allow("p2_hrbp_unit")
                return deny("p2_not_in_scope")
            if kind == KIND_CHECK_IN_CONSENT:
                if me in (subject.person_ref, author):
                    return allow("consent_participants")
                return deny("consent_participants_only")
            if kind == KIND_FEEDBACK_REQUEST:
                if me in (author, subject.person_ref, manager):
                    return allow("feedback_request_requester_owner_manager")
                return deny("feedback_request_not_in_scope")
            if kind == KIND_FEEDBACK_ASK:
                if me == subject.person_ref:
                    return allow("feedback_ask_person_asked")
                return deny("feedback_ask_person_asked_only")
            return deny("no_rule_for_kind")

        if action is Action.CREATE:
            if kind == KIND_SELF_REFLECTION:
                if me == subject.person_ref:
                    return allow("self_reflection_own")
                return deny("self_reflection_own_only")
            if kind == KIND_MANAGER_FEEDBACK:
                if me == manager:
                    return allow("manager_feedback_line_manager")
                return deny("manager_feedback_line_manager_only")
            if kind == KIND_PEER_FEEDBACK:
                # "Anyone asked, or anyone who wants to" (section 6).
                if me != subject.person_ref:
                    return allow("peer_feedback_anyone")
                return deny("peer_feedback_not_about_oneself")
            if kind == KIND_UPWARD_FEEDBACK:
                if self.manager_of(me) == subject.person_ref:
                    return allow("upward_feedback_direct_report")
                return deny("upward_feedback_direct_reports_only")
            if kind == KIND_CHECK_IN:
                # R-02: only the manager books a check-in.
                if me == manager:
                    return allow("check_in_manager_books")
                return deny("check_in_manager_books_only")
            if kind == KIND_CHECK_IN_CONSENT:
                if me in (subject.person_ref, author):
                    return allow("consent_participant_for_themselves")
                return deny("consent_participants_only")
            if kind == KIND_FEEDBACK_REQUEST:
                # A-34: the KPI's owner or their line manager.
                if me in (subject.person_ref, manager):
                    return allow("feedback_request_owner_or_manager")
                return deny("feedback_request_owner_or_manager_only")
            return deny("no_rule_for_kind")

        if action is Action.EDIT and kind == KIND_CHECK_IN:
            # The organiser: schedule, reschedule, mode, send the summary (R-02).
            if me == author:
                return allow("check_in_organiser")
            return deny("check_in_organiser_only")

        if action is Action.APPROVE and kind == KIND_CHECK_IN:
            # The employee confirms or comments on the summary (section 6; A-32).
            if me == subject.person_ref:
                return allow("check_in_employee_answers")
            return deny("check_in_employee_answers_only")

        # Feedback is never edited once given (A-31).
        return deny("no_rule_for_action")

    def _check_transcript(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        """Section 12: "Own meetings, until deleted", for the employee and the
        line manager in the meeting; nobody else, not even the CPO. Only the
        system writes one. A deleted transcript no longer exists to read."""
        if action is not Action.READ:
            return deny("transcript_written_by_system_only")
        if actor.person_ref in (resource.subject_person_ref, resource.author_person_ref):
            return allow("transcript_own_meeting")
        return deny("transcript_own_meeting_only")

    # ---- run-time settings and notifications ---------------------------------

    def _check_settings(self, actor: Actor, action: Action) -> Decision:
        if action is Action.READ:
            # The values in force shape everyone's screens (weight limits, window).
            return allow("settings_read_signed_in")
        if action in (Action.CREATE, Action.EDIT) and Role.CPO in actor.roles:
            # DM-09 (owner, 7 Oct 2026): only the CPO changes settings, as for
            # the agent off switch (R-07).
            return allow("settings_cpo_only")
        return deny("settings_cpo_only")

    def _check_notifications(self, actor: Actor, resource: Resource) -> Decision:
        if resource.subject_person_ref == actor.person_ref:
            return allow("notifications_own")
        return deny("notifications_own_only")

    # ---- oversight (plan 3C) -------------------------------------------------

    def _check_break_glass(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        # For an existing grant, subject_person_ref is its requester.
        requester = resource.subject_person_ref
        if action is Action.CREATE:
            if actor.roles & BREAK_GLASS_REQUESTERS:
                return allow("break_glass_hrbp_or_compliance_requests")
            return deny("break_glass_hrbp_or_compliance_only")
        if action is Action.APPROVE:
            # Section 12: approved by the CPO; never one's own request.
            if Role.CPO not in actor.roles:
                return deny("break_glass_cpo_approves")
            if requester == actor.person_ref:
                return deny("break_glass_not_own_request")
            return allow("break_glass_cpo_approves")
        if action in (Action.READ, Action.EDIT):
            # A-22: the requester and the CPO; EDIT is ending it early (A-20).
            if requester is not None and requester == actor.person_ref:
                return allow("break_glass_requester")
            if Role.CPO in actor.roles:
                return allow("break_glass_cpo")
            return deny("break_glass_requester_or_cpo")
        return deny("no_rule_for_action")

    def _check_agent_report(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        if action is not Action.READ:
            return deny("agent_report_read_only")
        if resource.kind == KIND_ACCEPTANCE_SUMMARY:
            if actor.roles & ACCEPTANCE_SUMMARY_READERS:
                return allow("acceptance_summary_readers")
            return deny("acceptance_summary_readers_only")
        if resource.kind == KIND_ACCEPTANCE_MANAGERS:
            # One manager's figures; unit_ref is the manager's unit.
            if actor.roles & ACCEPTANCE_ALL_MANAGERS:
                return allow("acceptance_managers_all")
            if resource.unit_ref is not None and resource.unit_ref in self.hrbp_units(actor):
                return allow("acceptance_managers_hrbp_unit")
            return deny("acceptance_managers_not_in_scope")
        return deny("no_rule_for_kind")

    # ---- reference files for pay (plan R3-1C) ---------------------------------

    def _check_pay_data(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        if resource.kind not in PAY_DATA_KINDS:
            return deny("no_rule_for_kind")
        if action is Action.READ:
            if actor.roles & PAY_DATA_READERS:
                return allow("pay_data_readers")
            return deny("pay_data_readers_only")
        if Role.REWARDS not in actor.roles:
            return deny("pay_data_rewards_only")
        if action is Action.CREATE:
            return allow("pay_data_rewards_loads")
        if action is Action.APPROVE:
            # A-167: a second Rewards person, never the one who loaded it.
            if resource.author_person_ref == actor.person_ref:
                return deny("pay_data_not_own_upload")
            return allow("pay_data_second_rewards_person")
        return deny("pay_data_never_edited")

    def _check_audit(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        is_read = resource.kind == KIND_AUDIT_CHECKS and action is Action.READ
        if is_read and Role.CPO in actor.roles:
            return allow("audit_checks_cpo")
        return deny("audit_checks_cpo_only")

    # ---- plan-year rules (plan R3-1A) ----------------------------------------

    def _check_reward_rules(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        kind = resource.kind
        if kind == KIND_CALCULATION_CHECKS:
            # A-162: the replay's alerts go to Rewards and the CPO; so does the view.
            if action is Action.READ and actor.roles & CALCULATION_CHECK_READERS:
                return allow("calculation_checks_rewards_and_cpo")
            return deny("calculation_checks_rewards_and_cpo_only")
        if action is Action.READ:
            if kind == KIND_PLAN_YEAR:
                if actor.roles & PLAN_YEAR_READERS:
                    return allow("plan_year_rewards_cpo_ceo_pc_finance_read")
                return deny("plan_year_not_in_scope")
            if kind == KIND_PLAN_BUDGET:
                # Section 12: Finance sees "pool totals only"; the budgets are those totals.
                if actor.roles & PLAN_YEAR_READERS:
                    return allow("plan_budget_rule_readers_and_finance")
                return deny("plan_budget_not_in_scope")
            if kind in (KIND_PLAN_RULE, KIND_PLAN_APPROVAL):
                if actor.roles & PLAN_RULE_READERS:
                    return allow("plan_rule_rewards_cpo_ceo_pc_read")
                return deny("plan_rule_not_in_scope")
            return deny("no_rule_for_kind")
        if action is Action.APPROVE and kind == KIND_PLAN_YEAR:
            # R-03 (owner, 26 Oct 2026): the CPO approves the year.
            if Role.CPO in actor.roles:
                return allow("plan_year_cpo_approves")
            return deny("plan_year_cpo_approves_only")
        if action in (Action.CREATE, Action.EDIT) and kind in (
            KIND_PLAN_YEAR,
            KIND_PLAN_RULE,
            KIND_PLAN_BUDGET,
            KIND_PLAN_APPROVAL,
        ):
            # Section 12: Rewards "sets the rules"; R-03: Rewards records the approvals.
            if Role.REWARDS in actor.roles:
                return allow("plan_rules_rewards_sets")
            return deny("plan_rules_rewards_only")
        return deny("no_rule_for_action")

    # ---- ratings (P3) and pay (P4), plan R3-1B --------------------------------

    def _check_pay_or_ratings(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        pay = resource.data_class is DataClass.PAY
        kind = resource.kind
        if kind in (KIND_PAY_TOTALS, KIND_POOL_TOTALS, KIND_RATING_TOTALS):
            if (kind == KIND_RATING_TOTALS) == pay:  # rating totals are P3, the others P4
                return deny("no_rule_for_kind")
            return self._check_totals(actor, action, resource)
        if not pay:
            if kind == KIND_ENABLE_REVIEWS:
                if action is not Action.READ:
                    return deny("enable_history_read_only")
                if resource.subject_person_ref == actor.person_ref:
                    # A-221: past years count as released.
                    return allow("enable_reviews_own")
                return self._read_person(actor, resource, pay=False)
            if kind == KIND_RATING:
                if action is not Action.READ:
                    return deny("rating_changed_through_its_steps")
                return self._read_person(actor, resource, pay=False)
            if kind == KIND_FAIRNESS_REPORT:
                if action is Action.READ and actor.roles & FAIRNESS_READERS:
                    return allow("fairness_report_readers")
                if action is Action.CREATE and actor.roles & FAIRNESS_RUNNERS:
                    return allow("fairness_report_rewards_cpo")
                return deny("fairness_report_readers_only")
            if kind == KIND_FAIRNESS_LIVE:
                return self._check_fairness_live(actor, action, resource)
            if kind == KIND_RATING_DISPUTE_SUMMARY:
                # The matrix 10c: outcomes in total for the People Committee.
                if action is Action.READ and actor.roles & DISPUTE_SUMMARY_READERS:
                    return allow("rating_dispute_summary_readers")
                return deny("rating_dispute_summary_readers_only")
            return self._check_rating_moves(actor, action, resource)
        if kind == KIND_PAY_RECORD:
            if action is not Action.READ:
                # A-176: approving and signing off come with R3-3 and R3-4.
                return deny("pay_changes_not_built")
            return self._read_person(actor, resource, pay=True)
        if kind == KIND_PAY_EXPORT:
            # R-06 (A-181): Rewards, the CPO and the Group CEO, with a reason.
            if action is Action.CREATE and actor.roles & PAY_EXPORTERS:
                return allow("pay_export_rewards_cpo_ceo")
            return deny("pay_export_rewards_cpo_ceo_only")
        if kind == KIND_PAY_HOLD:
            if action is Action.READ:
                # A-184: the person, their managers and HRBPs are not shown (as A-21).
                if actor.roles & PAY_HOLD_READERS:
                    return allow("pay_hold_compliance_rewards_cpo_ceo_read")
                return deny("pay_hold_readers_only")
            if action in (Action.CREATE, Action.EDIT) and actor.roles & PAY_HOLD_KEEPERS:
                # A-182, A-183: Compliance raises (CREATE) and lifts (EDIT).
                if resource.subject_person_ref == actor.person_ref:
                    return deny("pay_hold_not_on_oneself")
                return allow("pay_hold_compliance")
            return deny("pay_hold_compliance_only")
        if kind in (KIND_BONUS_RUN, KIND_BONUS_TARGET, KIND_BONUS_EXCEPTION, KIND_BONUS_LEAVER):
            return self._check_bonus(actor, action, resource)
        if kind in (KIND_BONUS_APPROVAL, KIND_BONUS_RECOVERY):
            return self._check_bonus_decision(actor, action, kind)
        if kind in (KIND_POOL_PROJECTION, KIND_POOL_ACCRUAL, KIND_POOL_DECISION):
            return self._check_pool(actor, action, kind)
        if kind in (KIND_SALARY_MATRIX, KIND_SALARY_MATRIX_TOTALS):
            return self._check_salary_matrix(actor, action, kind)
        if kind in SALARY_DESK_KINDS:
            return self._check_salary_desk(actor, action, resource)
        if kind in PAYROLL_KINDS:
            return self._check_payroll(actor, action, kind)
        if kind in (KIND_PAY_DISPUTE, KIND_PAY_DISPUTE_ESCALATION):
            return self._check_pay_dispute(actor, action, resource)
        if kind in PACK_KINDS:
            return self._check_packs(actor, action, kind)
        if kind == KIND_RELEASE_DATES:
            # A-179: everyone reads the dates, as settings are; the CPO sets them.
            if action is Action.READ:
                return allow("release_dates_read_signed_in")
            if action is Action.CREATE and Role.CPO in actor.roles:
                return allow("release_dates_cpo_sets")
            return deny("release_dates_cpo_only")
        return deny("no_rule_for_kind")

    def _read_person(self, actor: Actor, resource: Resource, *, pay: bool) -> Decision:
        """One person's rating or pay, section 12. Rules are tried from the
        widest; the first that fits names the decision."""
        subject_ref = resource.subject_person_ref
        subject = self.entry(subject_ref) if subject_ref else None
        if subject is None:
            return deny("subject_not_in_access_map")
        what = "pay" if pay else "rating"
        me = actor.person_ref
        stages = not pay and resource.kind != KIND_ENABLE_REVIEWS
        if stages and subject.person_ref == me:
            # A-317: one's own rating only after release, whatever one's role.
            if self.released("ratings", resource.plan_year):
                return allow("rating_own_after_release")
            return deny("rating_own_before_release")
        if actor.roles & (SEES_ALL_PAY if pay else SEES_ALL_RATINGS):
            return allow(f"{what}_all")
        if subject.person_ref == me and self.released(
            "pay" if pay else "ratings", resource.plan_year
        ):
            return allow(f"{what}_own_after_release")
        if stages and subject.grade == ELT_GRADE and not self._ratings_locked(resource.plan_year):
            # A-317: the leadership table's closed session (the Group CEO and the CPO).
            return deny("rating_elt_closed_session")
        if subject.unit_ref in self.hrbp_units(actor):
            return allow(f"{what}_hrbp_unit")
        if subject.unit_ref in self.units_led(actor):
            return allow(f"{what}_unit_cxo_unit")
        if stages and self.hod_of(subject.person_ref) == me:
            return allow("rating_hod_department")
        if subject.person_ref in self._line(me):
            if not pay:
                return allow("rating_line")
            if self.review_window_open():
                return allow("pay_line_review_window")
        if Role.PEOPLE_COMMITTEE in actor.roles and subject.grade == ELT_GRADE:
            return allow(f"{what}_people_committee_named_elt")
        if stages and me in self.dispute_panel(subject.person_ref, resource.plan_year):
            # A-321: the panel sees the full pack and the change log.
            return allow("rating_dispute_panel")
        data_class = DataClass.PAY if pay else DataClass.RATINGS
        grant = self.active_grant(me, subject.person_ref, opens=_OPENS_OF[data_class])
        if grant is not None:
            self._log_break_glass_read(actor, grant)
            return Decision(allowed=True, reason=f"{what}_break_glass", via_break_glass=True)
        if subject.person_ref == me:
            return deny(f"{what}_own_before_release")
        if subject.person_ref in self._line(me):
            return deny("pay_line_outside_review_window")
        return deny(f"{what}_not_in_scope")

    def _ratings_locked(self, plan_year: int | None) -> bool:
        """Whether the CPO has locked the year's ratings; None (no year) counts
        as not locked. Never kept: the lock happens within a request."""
        if plan_year is None:
            return False
        from app.ratings.models import RatingYearStep

        return bool(
            self.session.scalar(
                select(
                    exists().where(
                        RatingYearStep.plan_year == plan_year, RatingYearStep.step == "locked"
                    )
                )
            )
        )

    def _check_totals(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        """Counts and sums, never a name (A-186). Unit totals (unit_ref) for
        those who see the unit; everyone's (None) for the all-seeing roles and
        the People Committee; the pool's for Finance too (section 12)."""
        if action is not Action.READ:
            return deny("totals_read_only")
        if actor.roles & (SEES_ALL_PAY | {Role.PEOPLE_COMMITTEE}):
            return allow("totals_all_and_people_committee")
        if resource.kind == KIND_POOL_TOTALS and Role.FINANCE in actor.roles:
            return allow("pool_totals_finance")
        unit = resource.unit_ref
        if unit is not None and unit in self._covered_units(
            actor.person_ref, actor.roles & UNIT_ROLES_PAY
        ):
            return allow("totals_unit")
        return deny("totals_not_in_scope")

    def _check_pool(self, actor: Actor, action: Action, kind: str) -> Decision:
        """Plan R3-3B (A-228 to A-231): the pool's decision, projection and accrual."""
        if kind == KIND_POOL_DECISION:
            if action is Action.READ:
                # Whoever reads the pool's totals reads what was decided about it.
                if actor.roles & (SEES_ALL_PAY | {Role.FINANCE, Role.PEOPLE_COMMITTEE}):
                    return allow("pool_decision_pool_readers")
                return deny("pool_decision_pool_readers_only")
            if action is Action.CREATE and Role.CPO in actor.roles:
                return allow("pool_decision_cpo")
            return deny("pool_decision_cpo_only")
        if action is Action.READ:
            if actor.roles & POOL_PROJECTION_READERS:
                return allow("pool_projection_cfo_cpo_elt_read")
            return deny("pool_projection_cfo_cpo_elt_only")
        if kind == KIND_POOL_ACCRUAL and action is Action.CREATE:
            if actor.roles & POOL_ACCRUAL_MAKERS:
                return allow("pool_accrual_finance")
            return deny("pool_accrual_finance_only")
        return deny("no_rule_for_action")

    def _check_salary_matrix(self, actor: Actor, action: Action, kind: str) -> Decision:
        """Plan R3-4A (A-244): building, approving and reading the merit matrix."""
        if action is Action.READ:
            if actor.roles & SALARY_MATRIX_READERS:
                return allow("salary_matrix_rewards_cpo_ceo_committee_read")
            if kind == KIND_SALARY_MATRIX_TOTALS and Role.FINANCE in actor.roles:
                return allow("salary_matrix_totals_finance")
            return deny("salary_matrix_readers_only")
        if kind != KIND_SALARY_MATRIX:
            return deny("no_rule_for_action")
        if action is Action.CREATE:
            if Role.REWARDS in actor.roles:
                return allow("salary_matrix_rewards_builds")
            return deny("salary_matrix_rewards_only")
        if action is Action.APPROVE:
            if Role.CPO in actor.roles:
                return allow("salary_matrix_cpo_approves")
            return deny("salary_matrix_cpo_only")
        return deny("no_rule_for_action")

    def _check_payroll(self, actor: Actor, action: Action, kind: str) -> Decision:
        """Plan R3-5A (A-271, A-276, A-278): the payroll files."""
        if kind == KIND_PAYROLL_TOTALS:
            if action is not Action.READ:
                return deny("totals_read_only")
            if actor.roles & (SEES_ALL_PAY | {Role.FINANCE}):
                return allow("payroll_totals_rewards_cpo_ceo_finance")
            return deny("payroll_totals_not_in_scope")
        if kind == KIND_PAYROLL_DOWNLOAD:
            if action is Action.READ and Role.REWARDS in actor.roles:
                return allow("payroll_download_rewards")
            return deny("payroll_download_rewards_only")
        if action is Action.READ:
            if actor.roles & SEES_ALL_PAY:
                return allow("payroll_file_rewards_cpo_ceo_read")
            return deny("payroll_file_not_in_scope")
        # CREATE: make a file; APPROVE: check one; EDIT: a return, an explanation.
        if Role.REWARDS in actor.roles:
            return allow("payroll_file_rewards")
        return deny("payroll_file_rewards_only")

    def _check_pay_dispute(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        """Plan R3-5B, second half (A-282, A-291): the person raises and
        escalates; Rewards checks the inputs; the HRBP covering the person
        (the CPO where none does) decides; the CPO decides an escalation.
        Those four read the case. The skip-level is not part of it (A-282).
        Nobody checks or decides a dispute of their own pay."""
        subject_ref = resource.subject_person_ref
        subject = self.entry(subject_ref) if subject_ref else None
        if subject is None:
            return deny("subject_not_in_access_map")
        own = subject.person_ref == actor.person_ref
        hrbp = subject.unit_ref in self.hrbp_units(actor) or self._unit_stand_in(
            actor, subject.unit_ref, Role.HRBP
        )
        if action is Action.READ:
            if own:
                return allow("pay_dispute_own")
            if actor.roles & {Role.REWARDS, Role.CPO}:
                return allow("pay_dispute_rewards_cpo")
            if hrbp:
                return allow("pay_dispute_hrbp")
            return deny("pay_dispute_not_in_scope")
        if action is Action.CREATE:
            if own:
                return allow("pay_dispute_own")
            return deny("pay_dispute_own_only")
        if own:
            return deny("pay_dispute_not_on_oneself")
        if action is Action.EDIT:
            if resource.kind == KIND_PAY_DISPUTE and Role.REWARDS in actor.roles:
                return allow("pay_dispute_rewards_checks")
            return deny("pay_dispute_rewards_only")
        if action is Action.APPROVE:
            if resource.kind == KIND_PAY_DISPUTE_ESCALATION:
                if Role.CPO in actor.roles:
                    return allow("pay_escalation_cpo")
                return deny("pay_escalation_cpo_only")
            if hrbp:
                return allow("pay_dispute_hrbp_decides")
            return deny("pay_dispute_hrbp_only")
        return deny("no_rule_for_action")

    def _check_packs(self, actor: Actor, action: Action, kind: str) -> Decision:
        """Plan R3-5C (A-302): the committee packs. Break-glass never opens
        them: a pack is no one person's record."""
        if action is Action.READ:
            if actor.roles & SEES_ALL_PAY:
                return allow("committee_pack_rewards_cpo_ceo")
            if kind == KIND_PEOPLE_COMMITTEE_PACK and Role.PEOPLE_COMMITTEE in actor.roles:
                return allow("committee_pack_people_committee_own")
            return deny("committee_pack_not_in_scope")
        if action is Action.CREATE and kind == KIND_COMMITTEE_PACK and actor.roles & PACK_MAKERS:
            return allow("committee_pack_rewards_cpo_make")
        return deny("committee_pack_rewards_cpo_only")

    def _check_salary_desk(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        """Plan R3-4B (A-254 to A-257): the pay review desk's moves. Who may
        read each person's row is the pay record's own rule (section 12)."""
        kind = resource.kind
        me = actor.person_ref
        if kind in (KIND_SALARY_DESK, KIND_SALARY_PROMOTION):
            if action is Action.READ:
                if actor.roles & SEES_ALL_PAY:
                    return allow(f"{kind}_rewards_cpo_ceo_read")
                return deny(f"{kind}_rewards_cpo_ceo_only")
            if action not in (Action.CREATE, Action.APPROVE):
                return deny("no_rule_for_action")
            if Role.REWARDS not in actor.roles:
                return deny(f"{kind}_rewards_only")
            if resource.subject_person_ref == me:
                return deny(f"{kind}_not_own")
            return allow(f"{kind}_rewards")
        if kind == KIND_SALARY_ADJUSTMENT:
            if action is not Action.EDIT:
                return deny("no_rule_for_action")
            subject_ref = resource.subject_person_ref
            if subject_ref is None or subject_ref == me:
                return deny("salary_adjustment_not_own")
            if self.manager_of(subject_ref) != me:
                return deny("salary_adjustment_direct_manager_only")
            if not self.review_window_open():
                return deny("salary_adjustment_outside_review_window")
            return allow("salary_adjustment_direct_manager")
        if kind == KIND_SALARY_SHEET_SKIP:
            if action is not Action.APPROVE:
                return deny("no_rule_for_action")
            manager = resource.subject_person_ref
            if manager is None or self.manager_of(manager) != me:
                return deny("salary_sheet_skip_level_only")
            if not self.review_window_open():
                return deny("salary_sheet_outside_review_window")
            return allow("salary_sheet_skip_level")
        if kind == KIND_SALARY_SHEET_UNIT:
            if action is not Action.APPROVE:
                return deny("no_rule_for_action")
            unit = resource.unit_ref
            if unit is not None and unit in self.units_led(actor):
                return allow("salary_sheet_unit_cxo")
            if self._unit_stand_in(actor, unit, Role.UNIT_CXO) or (
                unit is None and Role.CPO in actor.roles
            ):
                return allow("salary_sheet_cpo_stands_in")
            return deny("salary_sheet_unit_cxo_only")
        if kind in (KIND_SALARY_SIGN_OFF, KIND_SALARY_SIGN_OFF_ELT):
            if action is not Action.APPROVE:
                return deny("no_rule_for_action")
            role = Role.CPO if kind == KIND_SALARY_SIGN_OFF else Role.GROUP_CEO
            if role in actor.roles:
                return allow(f"{kind}_{role.value}")
            return deny(f"{kind}_{role.value}_only")
        return deny("no_rule_for_kind")

    def _check_bonus(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        """Plan R3-3A (A-201, A-206, A-208, A-211)."""
        kind = resource.kind
        if kind == KIND_BONUS_RUN:
            if action is Action.READ:
                if actor.roles & SEES_ALL_PAY:
                    return allow("bonus_run_rewards_cpo_ceo_read")
                return deny("bonus_run_rewards_cpo_ceo_only")
            if action is Action.CREATE and Role.REWARDS in actor.roles:
                return allow("bonus_run_rewards")
            return deny("bonus_run_rewards_only")
        subject_ref = resource.subject_person_ref
        subject = self.entry(subject_ref) if subject_ref else None
        if subject is None:
            return deny("subject_not_in_access_map")
        if action is not Action.EDIT:
            return deny("no_rule_for_action")
        if subject.person_ref == actor.person_ref:
            return deny(f"{kind}_not_own")
        if kind == KIND_BONUS_TARGET:
            if Role.REWARDS in actor.roles:
                return allow("bonus_target_rewards")
            return deny("bonus_target_rewards_only")
        if subject.unit_ref in self.hrbp_units(actor):
            return allow(f"{kind}_hrbp")
        if self._unit_stand_in(actor, subject.unit_ref, Role.HRBP):
            return allow(f"{kind}_cpo_no_hrbp")
        return deny(f"{kind}_hrbp_only")

    def _check_bonus_decision(self, actor: Actor, action: Action, kind: str) -> Decision:
        """Plan R3-3C (A-247, A-249): the People Committee's approval of a run,
        and the CPO's decision about an overpaid amount."""
        if kind == KIND_BONUS_APPROVAL:
            if action is Action.READ:
                if actor.roles & (SEES_ALL_PAY | {Role.PEOPLE_COMMITTEE}):
                    return allow("bonus_approval_runs_readers_and_people_committee")
                return deny("bonus_approval_readers_only")
            if action is Action.APPROVE and Role.PEOPLE_COMMITTEE in actor.roles:
                return allow("bonus_approval_people_committee")
            return deny("bonus_approval_people_committee_only")
        if action is Action.READ:
            if actor.roles & SEES_ALL_PAY:
                return allow("bonus_recovery_rewards_cpo_ceo_read")
            return deny("bonus_recovery_rewards_cpo_ceo_only")
        if action is Action.CREATE and Role.CPO in actor.roles:
            return allow("bonus_recovery_cpo")
        return deny("bonus_recovery_cpo_only")

    # ---- the moves on ratings (plan R3-2A) ------------------------------------

    def _unit_stand_in(self, actor: Actor, unit_ref: str | None, role: Role) -> bool:
        """The CPO stands in for a unit no position covers in this role."""
        return (
            Role.CPO in actor.roles
            and unit_ref is not None
            and unit_ref not in self.units_covered_by_role(role)
        )

    def calibration_units(self, actor: Actor) -> set[str]:
        """The units whose calibration the actor takes part in (plan R3-2B;
        A-313): a unit CXO's units (S3), an HRBP's (who challenges, never
        changes), the units an HOD's department sits in (S2), and every unit for
        the Group CEO and the CPO (the leadership table, S4)."""
        units = set(self.session.scalars(select(AccessMapEntry.unit_ref).distinct()))
        if actor.roles & RATING_ELT_STEP_ALL:
            return units
        department = {
            entry.unit_ref
            for ref in self.department_of(actor.person_ref)
            if (entry := self.entry(ref)) is not None
        }
        return (self.units_led(actor) | self.hrbp_units(actor) | department) & units

    def skip_level_of(self, person_ref: str) -> str | None:
        """The person's manager's manager (C-08), from the access map."""
        manager = self.manager_of(person_ref)
        return self.manager_of(manager) if manager else None

    def _check_rating_moves(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        kind = resource.kind
        me = actor.person_ref
        if kind == KIND_RATING_YEAR:
            # A-195, A-313: the CPO locks the year (S5).
            if action is Action.APPROVE and Role.CPO in actor.roles:
                return allow("rating_year_cpo")
            return deny("rating_year_cpo_only")
        if kind == KIND_RATING_SIGN_OFF:
            # A-314: the Group CEO signs off the leadership table (S4).
            if action is Action.APPROVE and Role.GROUP_CEO in actor.roles:
                return allow("rating_sign_off_group_ceo")
            return deny("rating_sign_off_group_ceo_only")
        if kind == KIND_RATING_DEPARTMENT_MARK:
            # A-313: the HOD approves their own department (S2), named as author.
            if (
                action is Action.APPROVE
                and resource.author_person_ref == me
                and (self.department_of(me))
            ):
                return allow("rating_department_mark_hod")
            return deny("rating_department_mark_hod_only")
        if kind == KIND_RATING_ADJUSTMENT_RULING:
            # A-314: the Group CEO rules on a change the unit CXO did not agree.
            if action is Action.APPROVE and Role.GROUP_CEO in actor.roles:
                if resource.subject_person_ref == me:
                    return deny("rating_not_on_oneself")
                return allow("rating_adjustment_group_ceo_rules")
            return deny("rating_adjustment_group_ceo_only")
        if kind == KIND_RATING_GUARDRAIL_REPORT:
            # Plan R3-2D slice 2: the flag-dismissal and DIST reports, to the CPO.
            if action is Action.READ and Role.CPO in actor.roles:
                return allow("rating_guardrail_report_cpo")
            return deny("rating_guardrail_report_cpo_only")
        if kind == KIND_RATING_UNIT_MARK:
            if action is not Action.APPROVE:
                return deny("no_rule_for_action")
            if resource.unit_ref in self.units_led(actor):
                return allow("rating_unit_mark_unit_cxo")
            if self._unit_stand_in(actor, resource.unit_ref, Role.UNIT_CXO):
                return allow("rating_unit_mark_cpo_no_unit_cxo")
            return deny("rating_unit_mark_unit_cxo_only")
        subject_ref = resource.subject_person_ref
        subject = self.entry(subject_ref) if subject_ref else None
        if subject is None:
            return deny("subject_not_in_access_map")
        own = subject.person_ref == me
        if kind == KIND_SELF_ASSESSMENT:
            if action is Action.READ:
                if own:
                    return allow("self_assessment_own")
                return self._read_person(actor, resource, pay=False)
            if action is Action.CREATE and own:
                return allow("self_assessment_own")
            return deny("self_assessment_own_only")
        if action is Action.READ and kind in (
            KIND_MANAGER_ASSESSMENT,
            KIND_RATING_HANDOVER,
            KIND_RATING_LEAVE,
        ):
            # Read like the rating (A-191, A-198, A-199): the person after release.
            if kind == KIND_RATING_HANDOVER and resource.author_person_ref == me:
                return allow("rating_handover_writer")
            return self._read_person(actor, resource, pay=False)
        if kind == KIND_RATING_ACKNOWLEDGEMENT:
            if action is Action.CREATE and own:
                return allow("rating_acknowledgement_own")
            return deny("rating_acknowledgement_own_only")
        if kind in RATING_DISPUTE_KINDS:
            return self._check_dispute(actor, action, resource, subject)
        if kind == KIND_RATING_HANDOVER:
            # A-198: only its writer, the old manager, writes it.
            if action is Action.EDIT and resource.author_person_ref == me and not own:
                return allow("rating_handover_writer")
            return deny("rating_handover_writer_only")
        if own:
            return deny("rating_not_on_oneself")
        if kind in (KIND_RATING_PROPOSAL, KIND_MANAGER_ASSESSMENT, KIND_RATING_KPI_LEVEL):
            # A-194: the direct manager (the Group CEO for their direct reports).
            if action in (Action.CREATE, Action.EDIT) and subject.manager_ref == me:
                return allow("rating_direct_manager")
            return deny("rating_direct_manager_only")
        if kind == KIND_RATING_CONSULTATION:
            # A-316: the direct manager answers on an HOD's change to their team.
            if action is Action.EDIT and subject.manager_ref == me:
                return allow("rating_consultation_direct_manager")
            return deny("rating_consultation_direct_manager_only")
        unit = subject.unit_ref
        elt = subject.grade == ELT_GRADE
        if kind == KIND_RATING_DEPARTMENT_STEP:
            # A-313: the person's HOD (S2).
            if action is Action.EDIT and self.hod_of(subject.person_ref) == me:
                return allow("rating_department_step_hod")
            return deny("rating_department_step_hod_only")
        if kind == KIND_RATING_UNIT_STEP:
            # A-313: the unit CXO (S3); the CPO where no unit CXO covers the
            # unit. An ELT member's rating waits for the leadership table.
            if action is not Action.EDIT:
                return deny("no_rule_for_action")
            if elt:
                return deny("rating_elt_closed_session")
            if unit in self.units_led(actor):
                return allow("rating_unit_step_unit_cxo")
            if self._unit_stand_in(actor, unit, Role.UNIT_CXO):
                return allow("rating_unit_step_cpo_no_unit_cxo")
            return deny("rating_unit_step_unit_cxo_only")
        if kind == KIND_RATING_ELT_STEP:
            # A-313: the Group CEO changes at the leadership table (S4).
            if action is Action.EDIT and Role.GROUP_CEO in actor.roles:
                return allow("rating_elt_step_group_ceo")
            return deny("rating_elt_step_group_ceo_only")
        if kind == KIND_RATING_ADJUSTMENT:
            # A-314: the CPO proposes a change at the leadership table (S4).
            if action is Action.CREATE and Role.CPO in actor.roles:
                return allow("rating_adjustment_cpo")
            return deny("rating_adjustment_cpo_only")
        if kind == KIND_RATING_ADJUSTMENT_ANSWER:
            # A-314: the unit CXO of the person's unit agrees or not.
            if action is Action.APPROVE and not elt and unit in self.units_led(actor):
                return allow("rating_adjustment_unit_cxo")
            return deny("rating_adjustment_unit_cxo_only")
        if kind in (KIND_RATING_SCRUTINY, KIND_RATING_CONCERN):
            # 8c, 8d: the HRBP covering the person acknowledges a change and
            # records a concern; the CPO where no HRBP does. Never a change.
            wanted = Action.APPROVE if kind == KIND_RATING_SCRUTINY else Action.CREATE
            if action is not wanted:
                return deny("no_rule_for_action")
            if unit in self.hrbp_units(actor):
                return allow(f"{kind}_hrbp")
            if self._unit_stand_in(actor, unit, Role.HRBP):
                return allow(f"{kind}_cpo_no_hrbp")
            return deny(f"{kind}_hrbp_only")
        if kind in (KIND_RATING_EXCLUSION, KIND_RATING_LEAVE):
            # A-193, A-199: the HRBP covering the person; the CPO where none does.
            if action not in (Action.CREATE, Action.EDIT):
                return deny("no_rule_for_action")
            if unit in self.hrbp_units(actor):
                return allow(f"{kind}_hrbp")
            if self._unit_stand_in(actor, unit, Role.HRBP):
                return allow(f"{kind}_cpo_no_hrbp")
            return deny(f"{kind}_hrbp_only")
        return deny("no_rule_for_kind")

    def _check_dispute(
        self, actor: Actor, action: Action, resource: Resource, subject: AccessMapEntry
    ) -> Decision:
        """The matrix's dispute file (S8, A-321, A-322). The person files it and
        reads it; the CPO reads every one and appoints the panel; the Group
        CEO reads and decides those of a head of department or above; the
        panel's HRBP and senior leader read theirs, the HRBP records the
        outcome; a head of department and the unit CXO above the person read
        it; the manager gives a statement and sees only that."""
        me = actor.person_ref
        own = subject.person_ref == me
        kind = resource.kind
        senior = self.senior(subject.person_ref)
        if kind == KIND_RATING_DISPUTE:
            if action is Action.CREATE:
                return allow("rating_dispute_own") if own else deny("rating_dispute_own_only")
            if action is not Action.READ:
                return deny("no_rule_for_action")
            if own:
                return allow("rating_dispute_own")
            if Role.CPO in actor.roles:
                return allow("rating_dispute_cpo")
            if Role.GROUP_CEO in actor.roles and senior:
                return allow("rating_dispute_group_ceo_senior")
            panel = self.dispute_panel(subject.person_ref, resource.plan_year)
            if me in panel[0::2]:
                return allow("rating_dispute_panel_hrbp")
            if me in panel[1::2]:
                return allow("rating_dispute_panel_leader")
            if subject.unit_ref in self.units_led(actor):
                return allow("rating_dispute_unit_cxo")
            if me in self.heads_of_department() and subject.person_ref in self._line(me):
                return allow("rating_dispute_hod")
            if subject.manager_ref == me:
                # "Statement only": the case's state and their own statement.
                return allow("rating_dispute_statement_only")
            return deny("rating_dispute_not_in_scope")
        if own:
            return deny("rating_not_on_oneself")
        if kind == KIND_RATING_DISPUTE_PANEL:
            if action is Action.APPROVE and Role.CPO in actor.roles and not senior:
                return allow("rating_dispute_panel_cpo")
            return deny("rating_dispute_panel_cpo_only")
        if kind == KIND_RATING_DISPUTE_STATEMENT:
            if action is Action.EDIT and subject.manager_ref == me:
                return allow("rating_dispute_statement_manager")
            return deny("rating_dispute_statement_manager_only")
        if kind == KIND_RATING_DISPUTE_OUTCOME and action is Action.APPROVE:
            # author_person_ref: the panel's HRBP, once the CPO has appointed one.
            if resource.author_person_ref is not None:
                if resource.author_person_ref == me and Role.HRBP in actor.roles:
                    return allow("rating_dispute_panel_hrbp_decides")
                return deny("rating_dispute_panel_hrbp_only")
            if senior and Role.GROUP_CEO in actor.roles:
                return allow("rating_dispute_group_ceo_decides")
            return deny("rating_dispute_group_ceo_only" if senior else "rating_dispute_panel_first")
        return deny("no_rule_for_action")

    def _check_fairness_live(self, actor: Actor, action: Action, resource: Resource) -> Decision:
        """A-320: the live fairness summary, counts only. Everyone's (unit_ref
        None) for the CPO and the Group CEO; a unit's for its unit CXO and
        HRBP too."""
        if action is not Action.READ:
            return deny("fairness_live_read_only")
        if actor.roles & {Role.CPO, Role.GROUP_CEO}:
            return allow("fairness_live_org")
        unit = resource.unit_ref
        if unit is not None and unit in self.units_led(actor):
            return allow("fairness_live_unit_cxo")
        if unit is not None and unit in self.hrbp_units(actor):
            return allow("fairness_live_hrbp")
        return deny("fairness_live_not_in_scope")
