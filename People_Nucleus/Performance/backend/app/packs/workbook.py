"""A committee pack as an Excel workbook, on a made-up layout until X-11's
templates arrive (plan R3-5C; Developer BRD UX-08 *; owner's answers A-298 and
A-301).

Built from the pack's stored figures on every download, never worked out
again: a Cover sheet (the committee, the plan year, the pack number, who made
it and why, the SHA-256 of the figures, who downloads it, when and why:
section 12's export rule) and one sheet per section. Money is shown in
rupees or dollars from its minor units; nothing is added up here beyond what
the figures hold.
"""

from datetime import datetime
from decimal import Decimal
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.worksheet.worksheet import Worksheet

from app.packs.models import COMMITTEE_WORDS, SECTION_KEYS, SECTION_TITLES, CommitteePack
from app.platform import xlsx
from app.platform.units import person_name
from app.platform.working_days import PAKISTAN

MONEY = "#,##0.00"
STATUS_WORDS = {"final": "Final", "not_final": "Not final", "missing": "Not yet"}
FLAG_WORDS = {"on": "Within tolerance", "above": "Above the curve", "below": "Below the curve"}
GROUP_STATUS_WORDS = {"pass": "Passes", "fail": "Below four-fifths", "too_few": "Too few to test"}
DIMENSION_WORDS = {
    "gender": "Gender",
    "age_band": "Age band",
    "entity": "Entity",
    "location": "Location",
}
ELEMENT_WORDS = {"bonus": "Bonus", "merit": "Merit increase", "promotion": "Promotion increase"}


def _cell(value: object) -> object:
    """Text that a spreadsheet would run as a formula is kept as text."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@"):
        return "'" + value
    return value


def _major(minor: int | None) -> Decimal | None:
    return None if minor is None else Decimal(minor) / 100


def _when(at: datetime) -> str:
    return f"{at.astimezone(PAKISTAN):%d %b %Y at %H:%M} Pakistan time"


def file_name(pack: CommitteePack) -> str:
    return f"{COMMITTEE_WORDS[pack.committee]} pack {pack.plan_year} no {pack.pack_no}.xlsx"


class _Sheet:
    """Appends rows, keeping money columns formatted."""

    def __init__(self, book: Workbook, title: str, widths: tuple[int, ...]) -> None:
        self.sheet: Worksheet = book.create_sheet(title)
        for index, width in enumerate(widths):
            self.sheet.column_dimensions[chr(ord("A") + index)].width = width

    def heading(self, text: str) -> None:
        self.sheet.append([_cell(text)])
        self.sheet.cell(self.sheet.max_row, 1).font = Font(bold=True)

    def columns(self, names: list[str]) -> None:
        self.sheet.append(names)
        for cell in self.sheet[self.sheet.max_row]:
            cell.font = Font(bold=True)

    def row(self, values: list[object], money: tuple[int, ...] = ()) -> None:
        self.sheet.append([_cell(v) for v in values])
        for column in money:
            self.sheet.cell(self.sheet.max_row, column).number_format = MONEY

    def gap(self) -> None:
        self.sheet.append([])

    def status(self, section: dict[str, Any]) -> None:
        self.row([f"{STATUS_WORDS[section['status']]}: {section['words']}"])
        self.gap()


def _bonus_pool(book: Workbook, section: dict[str, Any]) -> None:
    out = _Sheet(book, SECTION_TITLES["bonus_pool"], (30, 18, 18, 18, 18, 18, 18, 40))
    out.status(section)
    if not section["pools"]:
        return
    out.columns(
        [
            "Currency",
            "People with a target",
            "Pool at target",
            "JazzWorld score %",
            "Funded pool",
            "Used",
            "Remaining",
            "The CPO's decision on what remains",
        ]
    )
    for p in section["pools"]:
        decision = p["decision"]
        out.row(
            [
                p["currency"],
                p["people"],
                _major(p["pool_at_target_minor"]),
                p["jw_score_percent"],
                _major(p["funded_minor"]),
                _major(p["used_minor"]),
                _major(p["remaining_minor"]),
                None
                if decision is None
                else f"{decision['decision']} ({decision['decided_by']}, "
                f"{decision['decided_on']}): {decision['reason']}",
            ],
            money=(3, 5, 6, 7),
        )
    out.gap()
    out.columns(["Currency", "People paid", "Bonus total"])
    for t in section["paid"]:
        out.row([t["currency"], t["people"], _major(t["payout_minor"])], money=(3,))


def _shares(out: _Sheet, label: str, dist: dict[str, Any]) -> None:
    for share in dist["shares"]:
        out.row(
            [
                label,
                share["code"],
                share["count"],
                share["percent"],
                share["target"],
                FLAG_WORDS.get(share["flag"] or "", "Not measured"),
            ]
        )


def _ratings(book: Workbook, section: dict[str, Any]) -> None:
    out = _Sheet(book, SECTION_TITLES["ratings"], (36, 10, 10, 12, 12, 22))
    out.status(section)
    if section["status"] == "missing":
        return
    out.row(
        [f"Curve tolerance: {section['tolerance']} points; smallest group {section['min_people']}."]
    )
    out.gap()
    out.columns(["Group", "Rating", "People", "Share %", "Curve %", "Against the curve"])
    _shares(out, "Everyone rated", section["overall"])
    for unit in section["units"]:
        _shares(out, unit["unit_name"] or unit["unit_ref"], unit)
    if section["elt"]:
        out.gap()
        out.heading("ELT members")
        out.columns(["Name", "Rating", "", "", "", "Unit"])
        for person in section["elt"]:
            out.row([person["name"], person["code"], None, None, None, person["unit_name"]])


def _merit_matrix(book: Workbook, section: dict[str, Any]) -> None:
    out = _Sheet(book, SECTION_TITLES["merit_matrix"], (28, 12, 12, 16, 12, 10, 18))
    out.status(section)
    for budget in section["budgets"]:
        head = f"{budget['entity_name']} ({budget['currency']})"
        if budget["status"] == "approved":
            out.heading(
                f"{head}: option {budget['option']} of build {budget['build_no']}, approved by "
                f"{budget['approved_by']} on {budget['approved_on']}"
            )
            out.row(
                [
                    "Budget",
                    _major(budget["budget_minor"]),
                    "Spend",
                    _major(budget["spend_minor"]),
                    "People",
                    budget["people"],
                ],
                money=(2, 4),
            )
            out.columns(
                ["Grade band", "Rating", "CR band", "Increase %", "No increase", "People", "Cost"]
            )
            for c in budget["cells"]:
                out.row(
                    [
                        c["grade_band"],
                        c["rating"],
                        c["cr_band"],
                        c["percent"],
                        "Yes" if c["zero"] else "",
                        c["people"],
                        _major(c["cost_minor"]),
                    ],
                    money=(7,),
                )
        else:
            out.heading(f"{head}: build {budget['build_no']}, waiting for the CPO's approval")
            out.row(["Budget", _major(budget["budget_minor"])], money=(2,))
            out.columns(["Option", "Spend", "People", "Lifted to a minimum", "Within 0.1%"])
            for o in budget["options"]:
                out.row(
                    [
                        o["option"],
                        _major(o["spend_minor"]),
                        o["people"],
                        o["lifted_by_floor"],
                        "Yes" if o["within_tolerance"] else "No",
                    ],
                    money=(2,),
                )
        out.gap()


def _fairness(book: Workbook, section: dict[str, Any]) -> None:
    out = _Sheet(book, SECTION_TITLES["fairness"], (16, 28, 10, 10, 10, 12, 20))
    out.status(section)
    for item in section["reports"]:
        out.heading(item["words"])
        report = item["report"]
        if report is None:
            out.gap()
            continue
        top = "EE" if item["kind"] == "ratings" else "At or above the median"
        out.columns(["Dimension", "Group", "People", top, "Rate %", "Ratio %", "Result"])
        for d in report["dimensions"]:
            for g in d["groups"]:
                out.row(
                    [
                        DIMENSION_WORDS.get(d["dimension"], d["dimension"]),
                        g["label"],
                        g["people"],
                        g["top"],
                        g["rate"],
                        g["ratio"],
                        GROUP_STATUS_WORDS.get(g["status"], g["status"]),
                    ]
                )
            if d["not_recorded"]:
                out.row(
                    [
                        DIMENSION_WORDS.get(d["dimension"], d["dimension"]),
                        "Not recorded",
                        d["not_recorded"],
                    ]
                )
        out.gap()


def _cycle(book: Workbook, section: dict[str, Any]) -> None:
    out = _Sheet(book, SECTION_TITLES["cycle"], (44, 18, 18, 18, 18))
    out.status(section)
    r = section["ratings"]
    out.heading("Ratings")
    for label, key in (
        ("People in scope (with a manager)", "in_scope"),
        ("Left out by the HRBP", "left_out"),
        ("Rated", "rated"),
        ("Ratings acknowledged", "acknowledged"),
        ("Disputes raised", "disputes_raised"),
        ("Disputes decided", "disputes_decided"),
        ("Disputes open", "disputes_open"),
    ):
        out.row([label, r[key]])
    out.gap()
    bonus = section["bonus"]
    out.heading("Bonus")
    if bonus is None:
        out.row(["No final bonus run yet."])
    else:
        out.row(["Run", bonus["run_no"]])
        out.row(["Eligible", bonus["eligible"]])
        out.row(["Calculated", bonus["calculated"]])
        out.row(["Not calculated (stopped or waiting)", bonus["not_calculated"]])
        out.row(["Kept from release (holds and disputes)", bonus["kept_back"]])
        out.row(["Paid (in an approved payroll file)", bonus["paid"]])
        for t in bonus["totals"]:
            out.row(
                [f"Total ({t['currency']}), {t['people']} people", _major(t["payout_minor"])],
                money=(2,),
            )
    out.gap()
    inc = section["increments"]
    out.heading("Increments")
    if inc is None:
        out.row(["No pay review yet."])
    else:
        out.row(["Pay review", inc["desk_no"]])
        out.row(["Signed off", "Yes" if inc["signed_off"] else "No"])
        out.row(["People", inc["people"]])
        out.row(["Promoted", inc["promoted"]])
        out.columns(
            [
                "Currency",
                "Merit budget (annual)",
                "Merit spend (annual)",
                "Promotions",
                "Promotions (monthly)",
            ]
        )
        for c in inc["by_currency"]:
            out.row(
                [
                    c["currency"],
                    _major(c["budget_minor"]),
                    _major(c["spend_minor"]),
                    c["promoted"],
                    _major(c["promotion_monthly_minor"]),
                ],
                money=(2, 3, 5),
            )
    out.gap()
    out.heading("Letters")
    out.columns(["Letter", "Letters", "Shown", "Kept back", "Acknowledged"])
    for label, key in (("Bonus", "bonus_letters"), ("Salary", "salary_letters")):
        found = section[key]
        if found is None:
            out.row([label, "Not yet"])
        else:
            out.row(
                [label, found["letters"], found["shown"], found["kept_back"], found["acknowledged"]]
            )
    out.gap()
    out.heading("Payroll files")
    out.columns(["Element", "Files", "Approved", "Reconciled"])
    for p in section["payroll"]:
        out.row(
            [
                ELEMENT_WORDS.get(p["element"], p["element"]),
                p["files"],
                p["approved"],
                p["reconciled"],
            ]
        )


def _total_compensation(book: Workbook, section: dict[str, Any]) -> None:
    out = _Sheet(book, SECTION_TITLES["total_compensation"], (30, 16, 12, 18, 18, 16, 18, 10, 12))
    out.status(section)
    out.row(
        [
            "Annual base: monthly base x 12 x FTE. Long-term incentives, commission and "
            "allowances are not in this system."
        ]
    )
    out.gap()
    no_band = "Not in the salary review" if section.get("pay_review") else "No pay review yet"
    for c in section["currencies"]:
        currency = c["currency"]
        if c["elt"]:
            out.heading(f"ELT members ({currency})")
            out.columns(
                [
                    "Name",
                    "Entity",
                    "Increase %",
                    "Annual base before",
                    "Annual base after",
                    "Bonus",
                    "Total",
                    "Promotion %",
                ]
            )
            for line in c["elt"]:
                out.row(
                    [
                        line["name"],
                        line["entity_name"],
                        line["increase_percent"],
                        _major(line["annual_base_minor"]),
                        _major(line["new_annual_base_minor"]),
                        _major(line["bonus_minor"]),
                        _major(line["total_minor"]),
                        line["promotion_percent"],
                    ],
                    money=(4, 5, 6, 7),
                )
            out.gap()
        out.heading(f"By entity and grade band ({currency})")
        out.columns(
            [
                "Entity",
                "Grade band",
                "People",
                "Annual base before",
                "Annual base after",
                "Bonus",
                "Total",
                "In the review",
                "With a bonus",
            ]
        )
        for g in c["groups"]:
            out.row(
                [
                    g["entity_name"],
                    g["grade_band"] or no_band,
                    g["people"],
                    _major(g["annual_base_minor"]),
                    _major(g["new_annual_base_minor"]),
                    _major(g["bonus_minor"]),
                    _major(g["total_minor"]),
                    g["in_review"],
                    g["with_bonus"],
                ],
                money=(4, 5, 6, 7),
            )
        t = c["total"]
        out.row(
            [
                "Everyone",
                None,
                t["people"],
                _major(t["annual_base_minor"]),
                _major(t["new_annual_base_minor"]),
                _major(t["bonus_minor"]),
                _major(t["total_minor"]),
                t["in_review"],
                t["with_bonus"],
            ],
            money=(4, 5, 6, 7),
        )
        out.gap()


BUILDERS = {
    "bonus_pool": _bonus_pool,
    "ratings": _ratings,
    "merit_matrix": _merit_matrix,
    "fairness": _fairness,
    "cycle": _cycle,
    "total_compensation": _total_compensation,
}


def build(
    pack: CommitteePack, *, downloaded_by: str, downloaded_at: datetime, reason: str
) -> bytes:
    book, cover = xlsx.new_sheet("Cover", ("Item", "Value"), (30, 90))
    sections = pack.figures["sections"]
    rows: list[tuple[str, object]] = [
        ("Committee", COMMITTEE_WORDS[pack.committee]),
        ("Plan year", pack.plan_year),
        ("Pack number", pack.pack_no),
        ("For", pack.purpose),
        ("Names ELT members", "Yes" if pack.named else "No"),
        ("Made by", f"{person_name(pack.made_by).display_name}, {_when(pack.made_at)}"),
        ("SHA-256 of the figures", pack.figures_sha256),
        ("Downloaded by", f"{person_name(downloaded_by).display_name}, {_when(downloaded_at)}"),
        ("Why", reason),
        ("Layout", "Made up until the committees' templates are known (X-11)."),
        ("Confidential", "Pay and ratings. Every download is logged."),
    ]
    rows += [
        (SECTION_TITLES[k], f"{STATUS_WORDS[sections[k]['status']]}: {sections[k]['words']}")
        for k in SECTION_KEYS
    ]
    for label, value in rows:
        cover.append([label, _cell(value)])
    for key in SECTION_KEYS:
        BUILDERS[key](book, sections[key])
    book.properties.creator = person_name(downloaded_by).display_name
    book.properties.title = file_name(pack)
    return xlsx.save(book)
