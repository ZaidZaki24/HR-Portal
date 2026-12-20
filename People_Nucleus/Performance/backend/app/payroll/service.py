"""The payroll file and its reconciliation (plan R3-5A, F68; plain BRD section
9: "The People Committee approves it before the payroll file is created";
Developer BRD 6.10, 6.9 and TST-20 *; owner's answers A-270 to A-281).

What each person is owed comes from the approved numbers, never typed:

- the bonus: the People Committee's run in force (A-247), less what approved
  or waiting files already hold for the person. A restatement that raised it
  gives a top-up; one that lowered it gives a recovery (a negative line) only
  as far as the CPO decided to recover (A-249, A-274); a waived amount is
  left out; one not yet decided waits.
- the merit and promotion increases: the signed-off pay review desk (the
  CPO's sign-off, and the Group CEO's for the ELT, A-255), each person's
  increase as their calculation has it; the effective date from the year's
  `asr_eligibility`.

Someone with an open pay hold on the element (TST-20 *), an open rating
dispute (A-197) or an open pay dispute of that element (A-283) waits, and
comes in a supplementary file once it ends (A-272). Each person is paid once
per element and year. While any pay dispute is open the year is not closed.

Rewards makes the files (one per element, currency and kind, A-270); a
second Rewards person checks the control totals and approves or rejects
with a reason (A-271, A-278); only an approved file is downloaded, each
download logged (A-276). Rewards uploads the payroll return against a file,
the system matches each person exactly and lists the breaks, and Rewards
explains each (A-273, A-280). The CPO closes the year once everyone is
settled (A-281).
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from openpyxl.styles import Font
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.bonus import approval
from app.bonus.models import StiResult, StiRun
from app.pay import holds, release
from app.paydispute import corrections as pay_corrections
from app.paydispute import service as pay_disputes
from app.payroll.models import (
    CHECK_DECISIONS,
    ELEMENTS,
    REASON_MAX,
    PayrollBreak,
    PayrollBreakExplanation,
    PayrollFile,
    PayrollFileCheck,
    PayrollLine,
    PayrollReturn,
)
from app.platform import audit, notifications, workflow, xlsx
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    COMMIT_READS,
    KIND_PAYROLL_DOWNLOAD,
    KIND_PAYROLL_FILE,
    KIND_PAYROLL_TOTALS,
    KIND_PLAN_YEAR,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.platform.units import person_name
from app.platform.workflow import PLAN_YEAR_MACHINE
from app.platform.working_days import PAKISTAN
from app.ratings import disputes
from app.reward import canonical, plan_years, rules
from app.reward.models import Calculation, PlanYear
from app.salary_review import desk as desks

ELEMENT_WORDS = {"bonus": "Bonus", "merit": "Merit increase", "promotion": "Promotion increase"}
KIND_WORDS = {"main": "First file", "supplementary": "Supplementary", "restatement": "Restatement"}
RETURN_SHEET = "Return"
RETURN_COLUMNS = ("Employee reference", "Amount paid", "Currency", "Paid on")
RETURN_WIDTHS = (20, 18, 10, 14)
RETURN_NOTES = (
    "The payroll return for one payroll file (made up until X-01 to X-03 give KPMG's format).",
    "One row a person paid: their employee reference as the file has it, the amount paid in",
    "the file's currency (a recovery as a negative amount, at most two decimal places), the",
    "currency (PKR or USD) and the day it was paid (YYYY-MM-DD).",
    "Each person once. A person missing, extra or paid a different amount is a break for",
    "Rewards to explain.",
)
_PAGE = "payroll"


# ---- who may ---------------------------------------------------------------------------


def _resource(kind: str) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=kind)


def may(
    policy: AccessMapPolicy, actor: Actor, action: Action, kind: str = KIND_PAYROLL_FILE
) -> bool:
    return policy.check(actor, action, _resource(kind)).allowed


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return may(policy, actor, Action.READ)


def may_read_totals(policy: AccessMapPolicy, actor: Actor) -> bool:
    return may(policy, actor, Action.READ, KIND_PAYROLL_TOTALS)


def may_close(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(
        actor,
        Action.APPROVE,
        Resource(
            DataClass.REWARD_RULES, subject_person_ref=None, unit_ref=None, kind=KIND_PLAN_YEAR
        ),
    ).allowed


def _refuse(policy: AccessMapPolicy, actor: Actor, message: str) -> ProblemError:
    if may_read_totals(policy, actor):
        return ProblemError(403, "forbidden", message)
    return ProblemError(404, "not_found")


def _reason(text: str | None, *, required: bool, field_name: str = "reason") -> str | None:
    found = (text or "").strip()
    if not found:
        if required:
            raise ProblemError(
                422,
                "reason_required",
                "Some answers need changing.",
                [FieldError(field=field_name, code="reason_required", message="Give a reason.")],
            )
        return None
    if len(found) > REASON_MAX:
        raise ProblemError(
            422,
            "validation_failed",
            "Some answers need changing.",
            [
                FieldError(
                    field=field_name,
                    code="too_long",
                    message=f"At most {REASON_MAX} characters.",
                )
            ],
        )
    return found


# ---- the plan year ---------------------------------------------------------------------


def plan_year(session: Session, year: int) -> PlanYear:
    found = plan_years.find(session, year)
    if found is None:
        raise ProblemError(404, "not_found", f"Plan year {year} is not set up.")
    return found


def _open_year(session: Session, year: int) -> PlanYear:
    found = plan_year(session, year)
    if found.status == "closed":
        raise ProblemError(409, "plan_year_closed", f"Plan year {year} is closed.")
    if found.status != "approved":
        raise ProblemError(409, "plan_year_not_approved", f"Plan year {year} is not approved.")
    return found


# ---- the files as they stand -----------------------------------------------------------


def files_of(session: Session, year: int, element: str | None = None) -> list[PayrollFile]:
    stmt = select(PayrollFile).where(PayrollFile.plan_year == year)
    if element is not None:
        stmt = stmt.where(PayrollFile.element == element)
    return list(
        session.scalars(
            stmt.order_by(PayrollFile.element, PayrollFile.currency, PayrollFile.file_no)
        )
    )


def checks_of(session: Session, files: list[PayrollFile]) -> dict[Any, PayrollFileCheck]:
    if not files:
        return {}
    return {
        c.file_id: c
        for c in session.scalars(
            select(PayrollFileCheck).where(PayrollFileCheck.file_id.in_([f.id for f in files]))
        )
    }


def state_of(check: PayrollFileCheck | None) -> str:
    return "waiting" if check is None else check.decision


def lines_of(session: Session, file: PayrollFile) -> list[PayrollLine]:
    return list(
        session.scalars(
            select(PayrollLine)
            .where(PayrollLine.file_id == file.id)
            .order_by(PayrollLine.person_ref)
        )
    )


def returns_of(session: Session, file: PayrollFile) -> list[PayrollReturn]:
    """Every return uploaded against the file, newest first (the newest counts)."""
    return list(
        session.scalars(
            select(PayrollReturn)
            .where(PayrollReturn.file_id == file.id)
            .order_by(PayrollReturn.return_no.desc())
        )
    )


def breaks_of(
    session: Session, returned: PayrollReturn
) -> list[tuple[PayrollBreak, PayrollBreakExplanation | None]]:
    found = list(
        session.scalars(
            select(PayrollBreak)
            .where(PayrollBreak.return_id == returned.id)
            .order_by(PayrollBreak.person_ref)
        )
    )
    explained = (
        {
            e.break_id: e
            for e in session.scalars(
                select(PayrollBreakExplanation).where(
                    PayrollBreakExplanation.break_id.in_([b.id for b in found])
                )
            )
        }
        if found
        else {}
    )
    return [(b, explained.get(b.id)) for b in found]


@dataclass(frozen=True)
class Reconciliation:
    returned: PayrollReturn | None  # the newest
    breaks: int
    unexplained: int

    @property
    def reconciled(self) -> bool:
        return self.returned is not None and self.unexplained == 0


def reconciliation(session: Session, file: PayrollFile) -> Reconciliation:
    found = returns_of(session, file)
    if not found:
        return Reconciliation(None, 0, 0)
    breaks = breaks_of(session, found[0])
    return Reconciliation(found[0], len(breaks), sum(1 for _, e in breaks if e is None))


@dataclass
class _Filed:
    total: int = 0  # every amount in a live file
    recovered: int = 0  # the recoveries among them, as a positive amount
    lines: int = 0


def _filed(session: Session, year: int, element: str) -> dict[str, _Filed]:
    """What approved or waiting files already hold, by person: a rejected file
    counts for nothing (A-271)."""
    files = files_of(session, year, element)
    checks = checks_of(session, files)
    live = [f.id for f in files if state_of(checks.get(f.id)) != "rejected"]
    out: dict[str, _Filed] = defaultdict(_Filed)
    if not live:
        return out
    for line in session.scalars(select(PayrollLine).where(PayrollLine.file_id.in_(live))):
        found = out[line.person_ref]
        found.total += line.amount_minor
        found.lines += 1
        if line.amount_minor < 0:
            found.recovered -= line.amount_minor
    return out


# ---- what each person is owed ----------------------------------------------------------


@dataclass(frozen=True)
class Owed:
    person_ref: str
    currency: str
    amount_minor: int  # signed: a recovery is negative
    basis: str  # payment, top_up, recovery
    effective_on: date | None
    old_base_minor: int | None
    new_base_minor: int | None
    calculation_id: uuid.UUID | None


@dataclass(frozen=True)
class Waiting:
    person_ref: str
    currency: str
    amount_minor: int  # what would be filed
    reasons: tuple[str, ...]  # pay_hold, rating_dispute, pay_dispute, recovery_undecided


@dataclass
class Position:
    """One element of a plan year: what can go in a file now and who waits."""

    element: str
    blocked: str | None  # bonus_not_approved, increases_not_signed_off
    source: dict = field(default_factory=dict)
    approvals: list[str] = field(default_factory=list)
    owed: list[Owed] = field(default_factory=list)
    waiting: list[Waiting] = field(default_factory=list)
    not_calculated: int = 0  # the bonus: stopped or waiting in the run in force


def _waits(session: Session, year: int, person_ref: str, element: str) -> list[str]:
    found = []
    if holds.is_held(session, person_ref, "bonus" if element == "bonus" else "increment"):
        found.append("pay_hold")
    if disputes.is_open(session, year, person_ref):
        found.append("rating_dispute")
    if pay_disputes.is_open(session, year, person_ref, element):
        found.append("pay_dispute")  # that element's line only (A-283)
    return found


def _day(at: datetime) -> str:
    return f"{at.astimezone(PAKISTAN):%d %b %Y}"


def _recoveries(session: Session, year: int) -> tuple[dict[str, int], set[str]]:
    """Across the year's approved restatements: by person, what the CPO decided
    to recover, and who has an overpaid amount not yet decided (A-249)."""
    decided = approval.decisions(session, year)
    runs = session.scalars(
        select(StiRun).where(StiRun.plan_year == year, StiRun.mode == "restatement")
    )
    cap: dict[str, int] = defaultdict(int)
    undecided: set[str] = set()
    for run in runs:
        found = decided.get(run.id)
        if found is None or found.decision != "approved":
            continue
        for item in approval.overpaid(session, run):
            ref = item.result.person_ref
            if item.decision is None:
                undecided.add(ref)
            elif item.decision.decision == "recover":
                cap[ref] += item.decision.overpaid_minor
    return cap, undecided


def _bonus_day(session: Session, year: int) -> date | None:
    """The bonus lines' effective date: the CPO's pay release date of the year."""
    found = release.dates(session, year).pay
    return found.release_on if found else None


def _bonus(session: Session, year: int) -> Position:
    run = approval.in_force(session, year)
    if run is None:
        return Position("bonus", "bonus_not_approved")
    decided = approval.decision_of(session, run)
    kind = "restatement" if run.mode == "restatement" else "final run"
    approvals = []
    if decided is not None:
        approvals.append(
            f"Bonus {kind} {run.run_no} approved by the People Committee "
            f"({person_name(decided.decided_by).display_name}) on {_day(decided.decided_at)}: "
            f"{decided.reason}"
        )
    results = list(session.scalars(select(StiResult).where(StiResult.run_id == run.id)))
    by_ref = {r.person_ref: r for r in results}
    filed = _filed(session, year, "bonus")
    cap, undecided = _recoveries(session, year)
    on = _bonus_day(session, year)
    position = Position(
        "bonus",
        None,
        {"run_no": run.run_no, "mode": run.mode},
        approvals,
        not_calculated=sum(1 for r in results if r.status in ("stopped", "waiting")),
    )
    for ref in sorted(set(by_ref) | set(filed)):
        result = by_ref.get(ref)
        currency = result.currency if result is not None else None
        if currency is None:
            continue  # never calculated, so nothing was ever filed for them
        target = (result.payout_minor or 0) if result.status == "calculated" else 0
        had = filed.get(ref, _Filed())
        delta = target - had.total
        if delta > 0:
            amount, basis = delta, ("payment" if had.lines == 0 else "top_up")
        elif delta < 0:
            take = min(-delta, max(cap.get(ref, 0) - had.recovered, 0))
            if take == 0:
                if ref in undecided:
                    position.waiting.append(Waiting(ref, currency, delta, ("recovery_undecided",)))
                continue  # waived (A-274)
            amount, basis = -take, "recovery"
        else:
            continue
        waits = _waits(session, year, ref, "bonus")
        if waits:
            position.waiting.append(Waiting(ref, currency, amount, tuple(waits)))
            continue
        position.owed.append(
            Owed(ref, currency, amount, basis, on, None, None, result.calculation_id)
        )
    return position


def _increase(session: Session, year: int, element: str) -> Position:
    desk = desks.newest(session, year)
    if desk is None or not desks.complete(session, desk):
        return Position(element, "increases_not_signed_off")
    signed = desks.sign_offs(session, desk)
    approvals = [
        f"Pay review signed off by the CPO ({person_name(signed['year'].signed_by).display_name}) "
        f"on {_day(signed['year'].signed_at)}"
    ]
    if "elt" in signed:
        approvals.append(
            "ELT members' increases signed off by the Group CEO "
            f"({person_name(signed['elt'].signed_by).display_name}) "
            f"on {_day(signed['elt'].signed_at)}"
        )
    eligibility = plan_years.rules_in_force(session, year).get("asr_eligibility")
    on = (
        rules.SCHEMAS["asr_eligibility"].model_validate(eligibility.content).effective_on(year)
        if eligibility
        else None
    )
    filed = _filed(session, year, element)
    position = Position(element, None, {"desk_no": desk.desk_no}, approvals)
    # A-288, A-293: an approved correction after a pay dispute is the person's
    # increase from then on; the signed-off desk itself never changes.
    corrected = pay_corrections.approved_by_person(session, year)
    for row in desks.rows_of(session, desk):
        correction = corrected.get(row.rec.person_ref)
        calc_id = correction.calculation_id if correction else row.calculation_id
        calc = session.get(Calculation, calc_id)
        if calc is None:  # the foreign key keeps it
            continue
        out = calc.output
        base = int(out["monthly_base_minor"])
        promotion = int(out["promotion_minor"])
        if element == "promotion":
            target, old, new = promotion, base, base + promotion
        else:
            target, old, new = (
                int(out["merit_minor"]),
                base + promotion,
                int(out["new_monthly_base_minor"]),
            )
        ref = row.rec.person_ref
        had = filed.get(ref, _Filed())
        # Only what is not yet filed. A lower corrected figure is recovered
        # only where the CPO said so in the approval (A-289, A-294).
        delta = target - had.total
        if delta < 0 and correction is not None and correction.overpaid == "recover":
            basis = "recovery"
        elif delta <= 0:
            continue
        else:
            basis = "payment" if had.lines == 0 else "top_up"
        waits = _waits(session, year, ref, element)
        if waits:
            position.waiting.append(Waiting(ref, row.rec.currency, delta, tuple(waits)))
            continue
        position.owed.append(Owed(ref, row.rec.currency, delta, basis, on, old, new, calc_id))
    # The file names every correction it pays, as it names the sign-off (A-288).
    owed_refs = {o.person_ref for o in position.owed}
    for ref, correction in sorted(corrected.items()):
        if ref not in owed_refs or correction.decided_by is None:
            continue
        overpaid = f", overpaid amount: {correction.overpaid}" if correction.overpaid else ""
        position.approvals.append(
            f"Correction of {person_name(ref).display_name}'s increase after a pay dispute "
            f"approved by the CPO ({person_name(correction.decided_by).display_name}) on "
            f"{_day(correction.decided_at)}{overpaid}: {correction.decision_reason}"
        )
    return position


def position_of(session: Session, year: int, element: str) -> Position:
    if element not in ELEMENTS:
        raise ProblemError(404, "not_found")
    return _bonus(session, year) if element == "bonus" else _increase(session, year, element)


# ---- making a file (A-270 to A-272, A-274, A-279) --------------------------------------


def _line_facts(line: PayrollLine | Owed) -> list[Any]:
    return [
        line.person_ref,
        line.basis,
        line.amount_minor,
        line.effective_on.isoformat() if line.effective_on else None,
        line.old_base_minor,
        line.new_base_minor,
    ]


def lines_hash(lines: list[PayrollLine] | list[Owed]) -> str:
    """SHA-256 over the lines (A-275), in person order."""
    return canonical.digest(sorted((_line_facts(x) for x in lines), key=lambda f: f[0]))


def _tell(
    policy: AccessMapPolicy,
    recipients: list[str],
    *,
    kind: notifications.NotificationKind,
    title: str,
    body: str,
    year: int,
    subject_type: str,
    subject_id: str,
) -> None:
    for recipient in recipients:
        notifications.notify(
            policy.session,
            recipient=recipient,
            kind=kind,
            title=title,
            body=body,
            link_path=f"/pay?tab=payroll&year={year}",
            subject_type=subject_type,
            subject_id=subject_id,
        )


def make(policy: AccessMapPolicy, actor: Actor, *, year: int, element: str) -> list[PayrollFile]:
    """Rewards makes the element's files from what is owed now: per currency,
    one for payments (the first file, or a supplementary one) and one for a
    restatement's differences (A-270, A-272, A-274)."""
    session = policy.session
    if not may(policy, actor, Action.CREATE):
        raise _refuse(policy, actor, "Rewards makes the payroll files.")
    if element not in ELEMENTS:
        raise ProblemError(404, "not_found")
    _open_year(session, year)
    existing = files_of(session, year, element)
    checks = checks_of(session, existing)
    if any(state_of(checks.get(f.id)) == "waiting" for f in existing):
        raise ProblemError(
            409,
            "file_waiting",
            f"A {ELEMENT_WORDS[element].lower()} file waits for its check. "
            "Check it before making another.",
        )
    position = position_of(session, year, element)
    if position.blocked == "bonus_not_approved":
        raise ProblemError(
            409, "bonus_not_approved", "The People Committee has not approved a bonus run yet."
        )
    if position.blocked == "increases_not_signed_off":
        raise ProblemError(409, "increases_not_signed_off", "The pay review is not signed off yet.")
    if not position.owed:
        raise ProblemError(
            409,
            "nothing_owed",
            "Everyone owed is in a file already, or waits.",
        )
    groups: dict[tuple[str, str], list[Owed]] = defaultdict(list)
    for item in position.owed:
        group = "payments" if item.basis == "payment" else "differences"
        groups[(item.currency, group)].append(item)
    made: list[PayrollFile] = []
    for (currency, group), items in sorted(groups.items()):
        earlier = [f for f in existing + made if f.currency == currency]
        live = [f for f in earlier if state_of(checks.get(f.id)) != "rejected"]
        # A restatement's differences go in their own file (A-270); payments
        # in the first file of the element and currency, then supplementary
        # ones (A-272).
        kind = "restatement" if group == "differences" else ("supplementary" if live else "main")
        number = max((f.file_no for f in earlier), default=0) + 1
        file = PayrollFile(
            plan_year=year,
            element=element,
            currency=currency,
            file_no=number,
            kind=kind,
            source=position.source,
            approvals=position.approvals,
            headcount=len(items),
            total_minor=sum(i.amount_minor for i in items),
            lines_sha256=lines_hash(items),
            made_by=actor.person_ref,
        )
        session.add(file)
        session.flush()
        for item in items:
            session.add(
                PayrollLine(
                    file_id=file.id,
                    person_ref=item.person_ref,
                    basis=item.basis,
                    amount_minor=item.amount_minor,
                    effective_on=item.effective_on,
                    old_base_minor=item.old_base_minor,
                    new_base_minor=item.new_base_minor,
                    calculation_id=item.calculation_id,
                )
            )
        session.flush()
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="create",
            subject_type="payroll_file",
            subject_id=str(file.id),
            detail={
                "plan_year": year,
                "element": element,
                "currency": currency,
                "file_no": number,
                "kind": kind,
                "source": position.source,
                "headcount": file.headcount,
                "total_minor": file.total_minor,
                "lines_sha256": file.lines_sha256,
            },
        )
        made.append(file)
    checkers = [p for p in policy.people_with_role(Role.REWARDS) if p != actor.person_ref]
    for file in made:
        _tell(
            policy,
            checkers,
            kind="payroll_file_waiting",
            title=(
                f"{year} {ELEMENT_WORDS[element].lower()} payroll file {file.file_no} "
                f"({file.currency}) waits for your check"
            ),
            body="Check its control totals, then approve it or reject it with a reason.",
            year=year,
            subject_type="payroll_file",
            subject_id=str(file.id),
        )
    return made


def get_file(session: Session, year: int, file_id: uuid.UUID) -> PayrollFile:
    found = session.get(PayrollFile, file_id)
    if found is None or found.plan_year != year:
        raise ProblemError(404, "not_found")
    return found


# ---- the check (A-271, A-278) ----------------------------------------------------------


def check(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    file_id: uuid.UUID,
    decision: str,
    reason: str | None,
) -> PayrollFileCheck:
    session = policy.session
    if not may(policy, actor, Action.APPROVE):
        raise _refuse(policy, actor, "A second Rewards person checks a payroll file.")
    file = get_file(session, year, file_id)
    if decision not in CHECK_DECISIONS:
        raise ProblemError(
            422,
            "validation_failed",
            "Some answers need changing.",
            [FieldError(field="decision", code="decision_unknown", message="Approve or reject.")],
        )
    text = _reason(reason, required=decision == "rejected")
    if session.scalar(select(PayrollFileCheck).where(PayrollFileCheck.file_id == file.id)):
        raise ProblemError(409, "checked_already", "This file is checked already.")
    if file.made_by == actor.person_ref:
        raise ProblemError(
            403, "forbidden", "Someone other than its maker checks a payroll file (A-278)."
        )
    if decision == "approved":
        lines = lines_of(session, file)
        if (
            len(lines) != file.headcount
            or sum(x.amount_minor for x in lines) != file.total_minor
            or lines_hash(lines) != file.lines_sha256
        ):
            raise ProblemError(
                409,
                "control_totals_differ",
                "The lines do not match the file's control totals. Reject it.",
            )
    row = PayrollFileCheck(
        file_id=file.id, decision=decision, reason=text, checked_by=actor.person_ref
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve",
        subject_type="payroll_file",
        subject_id=str(file.id),
        reason=text,
        detail={
            "plan_year": year,
            "element": file.element,
            "currency": file.currency,
            "file_no": file.file_no,
            "decision": decision,
        },
    )
    words = "approved" if decision == "approved" else f"rejected: {text}"
    _tell(
        policy,
        [file.made_by],
        kind="payroll_file_checked",
        title=(
            f"{year} {ELEMENT_WORDS[file.element].lower()} payroll file {file.file_no} "
            f"({file.currency}) {'approved' if decision == 'approved' else 'rejected'}"
        ),
        body=(
            f"It was {words}. "
            + (
                "It can be downloaded for payroll."
                if decision == "approved"
                else "Make the file again once the cause is fixed."
            )
        ),
        year=year,
        subject_type="payroll_file",
        subject_id=str(file.id),
    )
    return row


# ---- the download (A-275, A-276) -------------------------------------------------------


def _major(minor: int | None) -> Decimal | None:
    return None if minor is None else Decimal(minor) / 100


def _cell(value: object) -> object:
    """Text that a spreadsheet would run as a formula is kept as text."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@"):
        return "'" + value
    return value


def file_name(file: PayrollFile) -> str:
    return (
        f"Payroll {file.plan_year} {ELEMENT_WORDS[file.element]} {file.currency} "
        f"file {file.file_no}.xlsx"
    )


def download(
    policy: AccessMapPolicy, actor: Actor, *, year: int, file_id: uuid.UUID
) -> tuple[bytes, str]:
    """The approved file as an .xlsx: "Control" and "Lines" (A-275), built from
    the stored lines; each download logged as an export (A-276)."""
    session = policy.session
    if not may(policy, actor, Action.READ, KIND_PAYROLL_DOWNLOAD):
        raise _refuse(policy, actor, "Rewards downloads a payroll file.")
    file = get_file(session, year, file_id)
    checked = session.scalar(select(PayrollFileCheck).where(PayrollFileCheck.file_id == file.id))
    if checked is None or checked.decision != "approved":
        raise ProblemError(
            409, "not_approved", "Only a file a second Rewards person approved is downloaded."
        )
    lines = lines_of(session, file)
    now = datetime.now(UTC)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="export",
        subject_type="payroll_file",
        subject_id=str(file.id),
        detail={
            "plan_year": year,
            "element": file.element,
            "currency": file.currency,
            "file_no": file.file_no,
            "headcount": file.headcount,
            "people": [x.person_ref for x in lines],
        },
    )
    session.info[COMMIT_READS] = True
    increases = file.element != "bonus"
    book, control = xlsx.new_sheet("Control", ("Item", "Value"), (28, 90))
    control_rows: list[tuple[str, object]] = [
        ("Plan year", file.plan_year),
        ("Element", ELEMENT_WORDS[file.element]),
        ("Currency", file.currency),
        ("File number", file.file_no),
        ("Kind", KIND_WORDS[file.kind]),
        ("Headcount", file.headcount),
        ("Total", _major(file.total_minor)),
        ("SHA-256 of the lines", file.lines_sha256),
    ]
    control_rows += [("Approval", text) for text in file.approvals]
    control_rows += [
        ("Made by", f"{person_name(file.made_by).display_name}, {_day(file.made_at)}"),
        (
            "Checked by",
            f"{person_name(checked.checked_by).display_name}, {_day(checked.checked_at)}",
        ),
        (
            "Downloaded by",
            f"{person_name(actor.person_ref).display_name}, "
            f"{now.astimezone(PAKISTAN):%d %b %Y at %H:%M} Pakistan time",
        ),
        ("Confidential", "Pay data. Every download is logged."),
    ]
    for label, value in control_rows:
        control.append([label, _cell(value)])
        if label == "Total":
            control.cell(control.max_row, 2).number_format = "#,##0.00"
    columns = ["Employee reference", "Name", "Amount", "Effective date", "Basis"]
    widths = [20, 32, 18, 14, 12]
    if increases:
        columns += ["Old monthly base", "New monthly base"]
        widths += [20, 20]
    sheet = book.create_sheet("Lines")
    sheet.append(columns)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for index, width in enumerate(widths):
        sheet.column_dimensions[chr(ord("A") + index)].width = width
    sheet.freeze_panes = "A2"
    basis_words = {"payment": "Payment", "top_up": "Top-up", "recovery": "Recovery"}
    for line in lines:
        row: list[object] = [
            _cell(line.person_ref),
            _cell(person_name(line.person_ref).display_name),
            _major(line.amount_minor),
            line.effective_on,
            basis_words[line.basis],
        ]
        if increases:
            row += [_major(line.old_base_minor), _major(line.new_base_minor)]
        sheet.append(row)
        sheet.cell(sheet.max_row, 3).number_format = "#,##0.00"
        sheet.cell(sheet.max_row, 4).number_format = "yyyy-mm-dd"
        if increases:
            sheet.cell(sheet.max_row, 6).number_format = "#,##0.00"
            sheet.cell(sheet.max_row, 7).number_format = "#,##0.00"
    book.properties.creator = person_name(actor.person_ref).display_name
    book.properties.title = file_name(file)
    return xlsx.save(book), file_name(file)


def return_template() -> bytes:
    book, sheet = xlsx.new_sheet(RETURN_SHEET, RETURN_COLUMNS, RETURN_WIDTHS)
    xlsx.offer_choices(sheet, "C", ("PKR", "USD"), xlsx.MAX_ROWS + 1)
    xlsx.add_notes(book, RETURN_NOTES)
    return xlsx.save(book)


# ---- the return (A-273, A-280) ---------------------------------------------------------


@dataclass(frozen=True)
class ReturnRow:
    person_ref: str
    paid_minor: int
    paid_on: date


def read_return(data: bytes, currency: str) -> list[ReturnRow]:
    """The return's rows; one wrong row refuses the file."""
    errors: list[FieldError] = []
    found: list[ReturnRow] = []
    seen: set[str] = set()
    filled = 0
    for number, (ref, amount, cur, paid_on) in xlsx.rows_of(data, RETURN_SHEET, RETURN_COLUMNS):
        if xlsx.blank((ref, amount, cur, paid_on)):
            continue
        filled += 1
        if filled > xlsx.MAX_ROWS:
            raise xlsx.too_many_rows()
        person = xlsx.text(ref)
        row_errors = []
        if not person or len(person) > 64:
            row_errors.append(
                xlsx.row_error(
                    number,
                    "person_ref",
                    RETURN_COLUMNS[0],
                    "required",
                    "Required, at most 64 characters.",
                )
            )
        elif person in seen:
            row_errors.append(
                xlsx.row_error(
                    number,
                    "person_ref",
                    RETURN_COLUMNS[0],
                    "duplicate",
                    "This person is listed already.",
                )
            )
        value = xlsx.number(amount)
        minor = None if value is None else value * 100
        if minor is None or minor != minor.to_integral_value() or minor == 0:
            row_errors.append(
                xlsx.row_error(
                    number,
                    "amount",
                    RETURN_COLUMNS[1],
                    "amount_invalid",
                    "A non-zero amount with at most two decimal places.",
                )
            )
        if xlsx.text(cur).upper() != currency:
            row_errors.append(
                xlsx.row_error(
                    number,
                    "currency",
                    RETURN_COLUMNS[2],
                    "currency_differs",
                    f"This file pays {currency}.",
                )
            )
        day = xlsx.date_of(paid_on)
        if day is None:
            row_errors.append(
                xlsx.row_error(
                    number, "paid_on", RETURN_COLUMNS[3], "date_invalid", "A date, YYYY-MM-DD."
                )
            )
        if row_errors:
            errors.extend(row_errors)
            continue
        seen.add(person)
        found.append(ReturnRow(person, int(minor), day))  # type: ignore[arg-type]
    if errors:
        raise xlsx.refused(errors)
    if not found:
        raise xlsx.empty()
    return found


def upload_return(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    file_id: uuid.UUID,
    data: bytes,
    name: str,
) -> PayrollReturn:
    session = policy.session
    if not may(policy, actor, Action.EDIT):
        raise _refuse(policy, actor, "Rewards uploads the payroll return.")
    _open_year(session, year)
    file = get_file(session, year, file_id)
    checked = session.scalar(select(PayrollFileCheck).where(PayrollFileCheck.file_id == file.id))
    if checked is None or checked.decision != "approved":
        raise ProblemError(
            409, "not_approved", "A return is uploaded against an approved file only."
        )
    rows = read_return(data, file.currency)
    expected = {x.person_ref: x.amount_minor for x in lines_of(session, file)}
    paid = {r.person_ref: r for r in rows}
    number = (
        session.scalar(
            select(func.max(PayrollReturn.return_no)).where(PayrollReturn.file_id == file.id)
        )
        or 0
    ) + 1
    returned = PayrollReturn(
        file_id=file.id,
        return_no=number,
        file_name=name,
        file_sha256=xlsx.sha256(data),
        rows=len(rows),
        matched=sum(1 for ref, r in paid.items() if expected.get(ref) == r.paid_minor),
        paid_minor=sum(r.paid_minor for r in rows),
        uploaded_by=actor.person_ref,
    )
    session.add(returned)
    session.flush()
    breaks = 0
    for ref in sorted(set(expected) | set(paid)):
        row = paid.get(ref)
        want = expected.get(ref)
        if row is not None and want == row.paid_minor:
            continue
        kind = "extra" if want is None else ("missing" if row is None else "amount_differs")
        session.add(
            PayrollBreak(
                return_id=returned.id,
                person_ref=ref,
                kind=kind,
                expected_minor=want,
                paid_minor=row.paid_minor if row else None,
                paid_on=row.paid_on if row else None,
            )
        )
        breaks += 1
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="payroll_return",
        subject_id=str(returned.id),
        detail={
            "plan_year": year,
            "file_id": str(file.id),
            "return_no": number,
            "file_name": name,
            "sha256": returned.file_sha256,
            "rows": returned.rows,
            "matched": returned.matched,
            "breaks": breaks,
        },
    )
    if breaks == 0:
        tell_if_ready(policy, year)
    return returned


def explain(
    policy: AccessMapPolicy, actor: Actor, *, year: int, break_id: uuid.UUID, reason: str
) -> PayrollBreakExplanation:
    session = policy.session
    if not may(policy, actor, Action.EDIT):
        raise _refuse(policy, actor, "Rewards explains a break.")
    _open_year(session, year)
    found = session.get(PayrollBreak, break_id)
    returned = session.get(PayrollReturn, found.return_id) if found else None
    file = session.get(PayrollFile, returned.file_id) if returned else None
    if found is None or returned is None or file is None or file.plan_year != year:
        raise ProblemError(404, "not_found")
    text = _reason(reason, required=True)
    if returns_of(session, file)[0].id != returned.id:
        raise ProblemError(
            409, "not_newest_return", "A newer return replaced this one: explain its breaks."
        )
    if session.scalar(
        select(PayrollBreakExplanation).where(PayrollBreakExplanation.break_id == found.id)
    ):
        raise ProblemError(409, "explained_already", "This break is explained already.")
    row = PayrollBreakExplanation(break_id=found.id, reason=text, explained_by=actor.person_ref)
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="payroll_break",
        subject_id=str(found.id),
        reason=text,
        detail={
            "plan_year": year,
            "file_id": str(file.id),
            "return_no": returned.return_no,
            "person_ref": found.person_ref,
            "kind": found.kind,
        },
    )
    if reconciliation(session, file).reconciled:
        tell_if_ready(policy, year)
    return row


def file_of_break(session: Session, break_id: uuid.UUID) -> uuid.UUID:
    found = session.get(PayrollBreak, break_id)
    returned = session.get(PayrollReturn, found.return_id) if found else None
    if returned is None:
        raise ProblemError(404, "not_found")
    return returned.file_id


# ---- closing the year (A-273, A-281) ---------------------------------------------------


def blockers(session: Session, year: int) -> list[FieldError]:
    """What keeps the year open: everyone settled, every file checked and
    reconciled with every break explained (A-281)."""
    found: list[FieldError] = []
    open_disputes = pay_disputes.open_count(session, year)
    if open_disputes:
        # A-283: even where the line was filed before the dispute was raised.
        found.append(
            FieldError(
                field="disputes",
                code="pay_disputes_open",
                message=f"{open_disputes} pay disputes are not settled.",
            )
        )
    for element in ELEMENTS:
        words = ELEMENT_WORDS[element]
        position = position_of(session, year, element)
        if position.blocked == "bonus_not_approved":
            found.append(
                FieldError(
                    field="bonus", code="bonus_not_approved", message="No bonus run is approved."
                )
            )
            continue
        if position.blocked == "increases_not_signed_off":
            if element == "merit":
                found.append(
                    FieldError(
                        field="increases",
                        code="increases_not_signed_off",
                        message="The pay review is not signed off.",
                    )
                )
            continue
        if position.not_calculated:
            found.append(
                FieldError(
                    field=element,
                    code="not_calculated",
                    message=(
                        f"{position.not_calculated} people are not calculated in the bonus "
                        "run in force."
                    ),
                )
            )
        if position.owed:
            found.append(
                FieldError(
                    field=element,
                    code="people_owed",
                    message=f"{words}: {len(position.owed)} people are owed and in no file.",
                )
            )
        if position.waiting:
            found.append(
                FieldError(
                    field=element,
                    code="people_waiting",
                    message=f"{words}: {len(position.waiting)} people wait.",
                )
            )
        files = files_of(session, year, element)
        checks = checks_of(session, files)
        for file in files:
            state = state_of(checks.get(file.id))
            label = f"{words} file {file.file_no} ({file.currency})"
            if state == "waiting":
                found.append(
                    FieldError(
                        field=element, code="file_waiting", message=f"{label} waits for its check."
                    )
                )
            elif state == "approved":
                done = reconciliation(session, file)
                if done.returned is None:
                    found.append(
                        FieldError(
                            field=element,
                            code="no_return",
                            message=f"{label} has no payroll return.",
                        )
                    )
                elif done.unexplained:
                    found.append(
                        FieldError(
                            field=element,
                            code="break_unexplained",
                            message=f"{label}: {done.unexplained} breaks to explain.",
                        )
                    )
    return found


def tell_if_ready(policy: AccessMapPolicy, year: int) -> None:
    session = policy.session
    found = plan_years.find(session, year)
    if found is None or found.status != "approved" or blockers(session, year):
        return
    _tell(
        policy,
        policy.people_with_role(Role.CPO),
        kind="plan_year_ready_to_close",
        title=f"Plan year {year} is ready to close",
        body="Everyone is paid and every payroll file is reconciled.",
        year=year,
        subject_type="plan_year",
        subject_id=str(found.id),
    )


def close(policy: AccessMapPolicy, actor: Actor, *, year: int, reason: str | None) -> PlanYear:
    session = policy.session
    if not may_close(policy, actor):
        raise _refuse(policy, actor, "The CPO closes the plan year.")
    found = _open_year(session, year)
    text = _reason(reason, required=False)
    errors = blockers(session, year)
    if errors:
        raise ProblemError(
            422, "plan_year_not_settled", f"Plan year {year} can't be closed yet.", errors
        )
    found.status = workflow.apply(
        session,
        policy,
        PLAN_YEAR_MACHINE,
        subject_id=found.id,
        state=found.status,
        name="close",
        actor=actor,
        resource=plan_years.resource(KIND_PLAN_YEAR),
        reason=text,
    )
    found.closed_by = actor.person_ref
    found.closed_at = datetime.now(UTC)
    session.flush()
    _tell(
        policy,
        [p for p in policy.people_with_role(Role.REWARDS) if p != actor.person_ref],
        kind="plan_year_closed",
        title=f"Plan year {year} is closed",
        body="Everyone is paid and reconciled. Nothing in the year changes now.",
        year=year,
        subject_type="plan_year",
        subject_id=str(found.id),
    )
    return found
