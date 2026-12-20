"""Pay exports (F69; plain BRD section 12: "Any export of pay data carries the
exporter's name and the time, and needs a reason"; SEC-07 *; R-06, A-181).

Rewards, the CPO and the Group CEO export the pay records they may see. An
export is two steps, so a repeated request never makes a second file and no
salary is ever kept in a stored answer:

1. `record` writes the export to the audit log (who, when, the reason and
   how many rows) and returns its id;
2. `build` makes the Excel file for that export, for its maker only, within
   EXPORT_WINDOW. The file is headed with the exporter's name, the time and
   the reason, and it is not kept.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from openpyxl import Workbook
from openpyxl.styles import Font
from sqlalchemy import select

from app.pay import records
from app.platform import audit, xlsx
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_PAY_EXPORT, AccessMapPolicy
from app.platform.models import AuditEntry
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.platform.units import unit_name
from app.platform.working_days import PAKISTAN

EXPORT_WINDOW = timedelta(minutes=10)
REASON_MAX = 1000
COLUMNS = (
    "Person",
    "Name",
    "Unit",
    "Grade",
    "Currency",
    "Monthly base salary",
    "FTE",
    "Segments",
    "Unpaid leave",
)
WIDTHS = (10, 32, 26, 8, 9, 20, 6, 60, 40)


def resource() -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=KIND_PAY_EXPORT)


def may_export(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, resource()).allowed


@dataclass(frozen=True)
class Export:
    id: uuid.UUID
    at: datetime
    rows: int
    file_name: str


def _file_name(at: datetime) -> str:
    return f"Pay records {at.astimezone(PAKISTAN):%Y-%m-%d %H%M}.xlsx"


def record(policy: AccessMapPolicy, actor: Actor, reason: str) -> Export:
    if not may_export(policy, actor):
        raise ProblemError(403, "forbidden", "Only Rewards, the CPO and the Group CEO export pay.")
    reason = reason.strip()
    if not reason:
        raise ProblemError(
            422,
            "reason_required",
            "Some answers need changing.",
            [FieldError(field="reason", code="reason_required", message="Required.")],
        )
    rows = records.people(policy, actor, "export", log=False)
    export_id = uuid.uuid4()
    entry = audit.record(
        policy.session,
        who=audit.person(actor.person_ref),
        action="export",
        subject_type="pay_export",
        subject_id=str(export_id),
        reason=reason,
        detail={"rows": len(rows), "people": [r.person.ref for r in rows]},
    )
    at = entry.occurred_at or datetime.now(UTC)
    return Export(export_id, at, len(rows), _file_name(at))


def _cell(value: object) -> object:
    """Text that a spreadsheet would run as a formula is kept as text."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@"):
        return "'" + value
    return value


def _major(minor: int) -> Decimal:
    return Decimal(minor) / 100


def build(
    policy: AccessMapPolicy, actor: Actor, export_id: uuid.UUID, now: datetime | None = None
) -> tuple[bytes, str]:
    """The file of an export just recorded by this person (404 otherwise)."""
    now = now or datetime.now(UTC)
    entry = policy.session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "pay_export",
            AuditEntry.subject_id == str(export_id),
            AuditEntry.action == "export",
            AuditEntry.actor_person_ref == actor.person_ref,
        )
    )
    if entry is None or not may_export(policy, actor):
        raise ProblemError(404, "not_found")
    if now - entry.occurred_at > EXPORT_WINDOW:
        raise ProblemError(
            410, "export_expired", "This export has expired. Export again, with a reason."
        )
    allowed = set((entry.detail or {}).get("people", []))
    rows = [
        r for r in records.people(policy, actor, "export", log=False) if r.person.ref in allowed
    ]
    directory = get_people_directory()
    exporter = directory.get(actor.person_ref)
    when = entry.occurred_at.astimezone(PAKISTAN)
    book = Workbook()
    sheet = book.active
    sheet.title = "Pay records"
    sheet.append(
        [
            _cell(
                f"Exported by {exporter.display_name if exporter else actor.person_ref} on "
                f"{when:%d %b %Y at %H:%M} Pakistan time — {entry.reason}"
            )
        ]
    )
    sheet["A1"].font = Font(bold=True)
    sheet.append(["Confidential: pay data. Every export is logged."])
    sheet.append([])
    sheet.append(list(COLUMNS))
    for cell in sheet[4]:
        cell.font = Font(bold=True)
    for index, width in enumerate(WIDTHS):
        sheet.column_dimensions[chr(ord("A") + index)].width = width
    sheet.freeze_panes = "A5"
    for row in rows:
        rec = row.record
        segments = "; ".join(
            f"{s.starts_on:%d %b %Y} to {s.ends_on:%d %b %Y}"
            if s.ends_on
            else f"{s.starts_on:%d %b %Y} on"
            for s in rec.segments
        )
        segment_words = "; ".join(
            f"{part}: {unit_name(s.unit_ref)} {s.grade}"
            for part, s in zip(segments.split("; "), rec.segments, strict=True)
        )
        leave = "; ".join(
            f"{u.starts_on:%d %b %Y} to {u.ends_on:%d %b %Y}" for u in rec.unpaid_leave
        )
        sheet.append(
            [
                _cell(row.person.ref),
                _cell(row.person.display_name),
                _cell(unit_name(row.person.unit_ref)),
                _cell(row.person.grade),
                rec.currency,
                _major(rec.monthly_base),
                float(rec.fte),
                _cell(segment_words),
                _cell(leave),
            ]
        )
        sheet.cell(sheet.max_row, 6).number_format = "#,##0.00"
    book.properties.creator = exporter.display_name if exporter else actor.person_ref
    book.properties.title = sheet["A1"].value
    return xlsx.save(book), _file_name(entry.occurred_at)
