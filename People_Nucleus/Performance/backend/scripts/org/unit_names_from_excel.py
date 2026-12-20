"""Real division names for the made-up organisation's units (demo only;
owner, 19 Oct 2026). Reads ONLY the division (or department) column of an
employee export, counts people per division, and picks for each made-up unit
the largest division whose name fits it. Writes {unit_ref: name} to a local
file the backend reads through PERF_ORG_UNIT_NAMES_FILE.

No person's data is read into the output, and nothing read from the file is
printed: the report says which column was used and how many divisions fitted
each unit, never their names. Open the output file yourself to check it.

    python scripts/org/unit_names_from_excel.py --xlsx C:/path/ActiveEmployees.xlsx
    python scripts/org/unit_names_from_excel.py --xlsx ... --out local/org_unit_names.json

Standard library only (an .xlsx file is a zip of XML).
"""

import argparse
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

# Which real division each made-up unit stands for, by the words in its name.
# The board has no division; it keeps its made-up name.
FITS: dict[str, str] = {
    "FN-HR": r"\bpeople\b|\bhuman\b|\bhr\b|\bp\s*&\s*o\b|talent",
    "FN-FINANCE": r"financ",
    "FN-COMPLIANCE": r"complian|\blegal\b|regulat|\brisk\b|audit",
    "FN-CEO-OFFICE": r"\bceo\b|chief executive|president|strategy",
    "SBU-JAZZCASH": r"jazz\s*cash|mobile financial|digital financial|fintech",
    "SBU-CONSUMER": r"consumer|commercial|marketing|\bsales\b",
}
COLUMNS = (r"\bdivision\b", r"\bdepartment\b", r"\bdept\b")
# Columns about a person, never the unit itself ("Division Head", "Department
# Manager Email", "Division Code"): skipped so no person's data is read.
PERSONAL = re.compile(
    r"head|\bhod\b|manager|owner|lead|director|chief|email|mail|code|\bid\b|\bno\b|number|emp",
    re.I,
)


def _col(ref: str) -> int:
    letters = re.match(r"[A-Z]+", ref).group(0)  # type: ignore[union-attr]
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n - 1


def rows(path: Path):
    """Each row of the first sheet as {column index: text}.

    The standard library's parser is enough here (S314): the file is the
    owner's own export, run on their machine; ElementTree resolves no external
    entities and its expat refuses entity expansion attacks."""
    with zipfile.ZipFile(path) as z:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):  # noqa: S314 (see rows())
                shared.append("".join(t.text or "" for t in si.iter(f"{{{NS['m']}}}t")))
        book = ET.fromstring(z.read("xl/workbook.xml"))  # noqa: S314
        first = book.find("m:sheets/m:sheet", NS)
        rid = first.get(f"{{{REL_NS}}}id")  # type: ignore[union-attr]
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))  # noqa: S314
        target = next(r.get("Target") for r in rels if r.get("Id") == rid)
        target = target.lstrip("/")
        sheet = target if target.startswith("xl/") else f"xl/{target}"
        for row in ET.fromstring(z.read(sheet)).iter(f"{{{NS['m']}}}row"):  # noqa: S314
            out: dict[int, str] = {}
            for c in row.findall("m:c", NS):
                kind, v = c.get("t"), c.find("m:v", NS)
                if kind == "s" and v is not None:
                    text = shared[int(v.text or 0)]
                elif kind == "inlineStr":
                    text = "".join(t.text or "" for t in c.iter(f"{{{NS['m']}}}t"))
                else:
                    text = v.text if v is not None and v.text else ""
                if text.strip():
                    out[_col(c.get("r", "A1"))] = text.strip()
            yield out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--xlsx", required=True, type=Path)
    ap.add_argument("--out", type=Path, default=Path("local/org_unit_names.json"))
    args = ap.parse_args()

    column: int | None = None
    counts: Counter[str] = Counter()
    for n, row in enumerate(rows(args.xlsx)):
        if column is None:
            if n > 20:
                break
            for pattern in COLUMNS:  # division first, else department
                hit = [
                    i
                    for i, text in row.items()
                    if re.search(pattern, text, re.I) and not PERSONAL.search(text)
                ]
                if hit:
                    column = hit[0]
                    print(f"Header found on row {n + 1}; using column {column + 1} ({pattern}).")
                    break
            continue
        if row.get(column):
            counts[row[column]] += 1
    if column is None:
        print("No division or department column in the first 20 rows. Nothing written.")
        return 1
    print(f"{sum(counts.values())} rows with a value; {len(counts)} distinct values.")

    names: dict[str, str] = {}
    for unit, pattern in FITS.items():
        fitting = [(d, k) for d, k in counts.items() if re.search(pattern, d, re.I)]
        if not fitting:
            print(f"  {unit}: no fitting division, keeps its made-up name")
            continue
        chosen = max(fitting, key=lambda dk: dk[1])[0]
        if chosen in names.values():
            print(f"  {unit}: its best fit is already used, keeps its made-up name")
            continue
        names[unit] = chosen
        note = "" if len(fitting) == 1 else f" (largest of {len(fitting)} that fit)"
        print(f"  {unit}: renamed{note}")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(names, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(names)} names to {args.out} (git ignores it).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
