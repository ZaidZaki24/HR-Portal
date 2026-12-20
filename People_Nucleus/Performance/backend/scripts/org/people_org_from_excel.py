"""Real People & Organization people for the local demo (owner, 20 Oct 2026,
A-103). Turns the division's employee export into an organisation file in the
shape of app/platform/stand_in/jazzworld_org.json, which the backend reads
through PERF_STAND_IN_ORG_FILE instead of the made-up organisation.

Kept: graded staff (L1, L2, ... M8) and contractual staff; vendors, third
parties, interns and consultants are left out. The CEO is not in the export
and is added by name. Each row is cut down at once to the columns below;
email, joining date, phone, date of birth, gender, CNIC, location and every
other column are never kept. Employee numbers link people to their managers
and HODs, and job titles pick out the HRBPs and Rewards; neither is written out.

The chain (owner, 20 Oct 2026, A-105): employee -> line manager -> HOD ->
divisional head (the CPO) -> CEO. Someone whose line does not fit it is left
out of the demo: their HOD is not a kept person, their managers' line does not
pass through their HOD, or their divisional head is not the CPO.

Nothing read from the file is printed: the report gives counts only. The
output holds real people's names: it goes to git-ignored local/ and must
never be committed.

    python -I scripts/org/people_org_from_excel.py --xlsx C:/path/export.xlsx --ceo "Name"

Standard library only.
"""

import argparse
import hashlib
import importlib.util
import json
import re
import sys
from collections import Counter
from pathlib import Path

# The only columns used, by header (case and spacing ignored).
NAME, EMP, GRADE, TITLE, DEPT, MANAGER, STATUS, DIVISION, DIV_HEAD, HOD = (
    "employee name",
    "emp #",
    "grade",
    "job title",
    "department",
    "manager emp #",
    "hr status",
    "division",
    "divisional head emp #",
    "hod emp #",
)
USED = (NAME, EMP, GRADE, TITLE, DEPT, MANAGER, STATUS, DIVISION, DIV_HEAD, HOD)

STAFF_GRADE = re.compile(r"^[LM]\d+$", re.I)
CONTRACTUAL = "contractual"

HR_UNIT, CEO_UNIT, ENTITY = "FN-HR", "FN-CEO-OFFICE", "JAZZWORLD"
CEO_REF = "PO-CEO"

# Roles picked out by department and job title (stand-in for X-21).
HRBP_DEPT, HRBP_TITLE = (
    re.compile(r"business partner", re.I),
    re.compile(r"business partner|\bhrbp\b", re.I),
)
REWARDS_DEPT, REWARDS_TITLE = (
    re.compile(r"reward", re.I),
    re.compile(r"reward|compensation|benefit", re.I),
)


def _reader():
    """rows() from the sibling unit-names script (loaded by path: `python -I`
    leaves the script's folder off the import path)."""
    path = Path(__file__).with_name("unit_names_from_excel.py")
    spec = importlib.util.spec_from_file_location("unit_names_from_excel", path)
    module = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module.rows


def _key(header: str) -> str:
    return re.sub(r"\s+", " ", header).strip().casefold()


def read_people(path: Path) -> list[dict[str, str]]:
    """Every row as {used column: text}; the other columns are dropped here."""
    rows = iter(_reader()(path))
    header = next(rows, {})
    where = {_key(h): c for c, h in header.items()}
    missing = [h for h in USED if h not in where]
    if missing:
        raise SystemExit(f"Columns not found: {', '.join(missing)}")
    people = []
    for row in rows:
        kept = {h: re.sub(r"\s+", " ", row.get(where[h], "")).strip() for h in USED}
        if kept[EMP]:
            people.append(kept)
    return people


def ref_for(emp: str) -> str:
    return "PO-" + hashlib.sha256(emp.encode("utf-8")).hexdigest()[:8]


def build(rows: list[dict[str, str]], ceo_name: str) -> tuple[dict, Counter]:
    """The organisation file and counts for the report."""
    report: Counter = Counter()
    by_emp = {r[EMP]: r for r in rows}
    kept = {
        r[EMP]: r for r in rows if STAFF_GRADE.match(r[GRADE]) or r[GRADE].casefold() == CONTRACTUAL
    }
    for r in rows:
        if r[EMP] not in kept:
            report[f"left out: {r[GRADE] or 'no grade'}"] += 1

    # The CPO heads the division and reports to someone outside the export.
    heads = Counter(r[DIV_HEAD] for r in rows if r[DIV_HEAD])
    cpo = next(
        (e for e, _ in heads.most_common() if e in kept and kept[e][MANAGER] not in by_emp),
        None,
    )
    if cpo is None:
        raise SystemExit("No divisional head in the export reports outside it: no CPO found.")

    def line_above(emp: str) -> list[str]:
        """Everyone above in the export, by Manager Emp #, nearest first."""
        found: list[str] = []
        boss = by_emp[emp][MANAGER]
        while boss in by_emp and boss not in found and boss != emp:
            found.append(boss)
            boss = by_emp[boss][MANAGER]
        return found

    # The chain the demo shows (A-105); whoever does not fit it is left out,
    # until no one else is (leaving out an HOD can leave out their people).
    changed = True
    while changed:
        changed = False
        for emp, r in list(kept.items()):
            if emp == cpo:
                continue
            reasons = []
            if r[HOD] not in kept:
                reasons.append("their HOD is not a kept person")
            elif r[HOD] != emp and r[HOD] not in line_above(emp):
                reasons.append("their managers' line skips their HOD")
            if r[DIV_HEAD] != cpo:
                reasons.append("their divisional head is not the CPO")
            if reasons:
                del kept[emp]
                changed = True
                report["removed (chain does not fit)"] += 1
                for reason in reasons:
                    report[f"removed because {reason}"] += 1

    refs = {e: ref_for(e) for e in kept}
    if len(set(refs.values())) != len(refs):
        raise SystemExit("Two people got the same ref; lengthen the hash.")

    def manager_of(emp: str) -> str:
        """The nearest kept manager; the CPO when the line leaves the export."""
        seen = {emp}
        boss = by_emp[emp][MANAGER]
        while boss in by_emp and boss not in seen:
            if boss in kept:
                return refs[boss]
            seen.add(boss)
            boss = by_emp[boss][MANAGER]
        return refs[cpo]

    division = Counter(r[DIVISION] for r in rows if r[DIVISION]).most_common(1)
    units = [
        {"ref": CEO_UNIT, "name": "Office of the Group CEO", "kind": "function"},
        {
            "ref": HR_UNIT,
            "name": division[0][0] if division else "People & Organization",
            "kind": "function",
        },
    ]

    people = [
        {
            "ref": CEO_REF,
            "display_name": ceo_name.strip(),
            "position_ref": "POS-PO-CEO",
            "grade": "ELT",
            "manager_ref": None,
            "hod_ref": None,
            "entity_ref": ENTITY,
            "unit_ref": CEO_UNIT,
        }
    ]
    roles = [{"position_ref": "POS-PO-CEO", "role": "group_ceo", "covers_unit_ref": None}]
    departments: dict[str, str] = {}
    for emp, r in kept.items():
        ref = refs[emp]
        position = f"POS-{ref}"
        if emp == cpo:
            boss, hod = CEO_REF, None
        else:
            boss = manager_of(emp)
            hod = refs[r[HOD]] if r[HOD] != emp else None
            if r[MANAGER] not in kept:
                report["managers re-attached (theirs left out or outside)"] += 1
        people.append(
            {
                "ref": ref,
                "display_name": r[NAME],
                "position_ref": position,
                "grade": r[GRADE],
                "manager_ref": boss,
                "hod_ref": hod,
                "entity_ref": ENTITY,
                "unit_ref": HR_UNIT,
            }
        )
        departments[ref] = r[DEPT]
        if emp == cpo:
            roles.append({"position_ref": position, "role": "cpo", "covers_unit_ref": None})
            roles.append({"position_ref": position, "role": "unit_cxo", "covers_unit_ref": HR_UNIT})
        elif HRBP_DEPT.search(r[DEPT]) and HRBP_TITLE.search(r[TITLE]):
            roles.append({"position_ref": position, "role": "hrbp", "covers_unit_ref": HR_UNIT})
        elif REWARDS_DEPT.search(r[DEPT]) and REWARDS_TITLE.search(r[TITLE]):
            roles.append({"position_ref": position, "role": "rewards", "covers_unit_ref": None})

    # Two people with one name: say which department each is in.
    names = Counter(p["display_name"].casefold() for p in people)
    for p in people:
        if names[p["display_name"].casefold()] > 1 and departments.get(p["ref"]):
            p["display_name"] = f"{p['display_name']} ({departments[p['ref']]})"
            report["names given their department"] += 1
    taken: Counter = Counter()
    for p in people:
        taken[p["display_name"].casefold()] += 1
        if taken[p["display_name"].casefold()] > 1:
            p["display_name"] = f"{p['display_name']} ({taken[p['display_name'].casefold()]})"

    report["people"] = len(people)
    for p in people:
        report[f"grade {p['grade']}"] += 1
    for row in roles:
        report[f"role {row['role']}"] += 1
    bosses = Counter(p["manager_ref"] for p in people if p["manager_ref"])
    report["managers"] = len(bosses)
    by_ref = {p["ref"]: p for p in people}

    def depth(p: dict) -> int:
        d = 0
        while p["manager_ref"] and d <= len(people):
            p, d = by_ref[p["manager_ref"]], d + 1
        return d

    report["levels below the CEO (deepest)"] = max(depth(p) for p in people)
    report["HODs"] = len({p["hod_ref"] for p in people if p["hod_ref"]})

    def reaches(p: dict, ref: str | None) -> bool:
        while p["manager_ref"]:
            if p["manager_ref"] == ref:
                return True
            p = by_ref[p["manager_ref"]]
        return False

    cpo_ref = refs[cpo]
    report["chains that miss their HOD, the CPO or the CEO (should be 0)"] = sum(
        1
        for p in people
        if p["ref"] not in (CEO_REF, cpo_ref)
        and not (
            (p["hod_ref"] is None or reaches(p, p["hod_ref"]))
            and reaches(p, cpo_ref)
            and reaches(p, CEO_REF)
        )
    )

    org = {
        "_about": (
            "REAL PEOPLE: the People & Organization division for the local demo "
            "(A-103), made by scripts/org/people_org_from_excel.py. Never commit "
            "this file or copy it out of this machine."
        ),
        "units": units,
        "entities": [{"ref": ENTITY, "name": "JazzWorld"}],
        "people": people,
        "role_mapping": roles,
    }
    return org, report


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--xlsx", required=True, type=Path)
    ap.add_argument("--ceo", required=True, help="the Group CEO's name (not in the export)")
    ap.add_argument("--out", type=Path, default=Path("local/org_people_and_org.json"))
    args = ap.parse_args()

    org, report = build(read_people(args.xlsx), args.ceo)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(org, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    for key in sorted(report):
        print(f"{key}: {report[key]}")
    print(f"Written to {args.out} (real people: never commit it).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
