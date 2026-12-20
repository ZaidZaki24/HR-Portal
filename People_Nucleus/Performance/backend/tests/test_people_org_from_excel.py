"""The demo's real-organisation converter (A-103), on a made-up export: only
the allowed fields reach the output, the right people are kept and roles,
managers and names come out as the backend expects."""

import importlib.util
import json
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

import pytest

from app.config import get_settings
from app.platform.stand_in import people as stand_in_people

SCRIPT = Path(__file__).parents[1] / "scripts" / "org" / "people_org_from_excel.py"
spec = importlib.util.spec_from_file_location("people_org_from_excel", SCRIPT)
converter = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
spec.loader.exec_module(converter)  # type: ignore[union-attr]

HEADER = [
    "Employee Name", "Emp #", "Email ID", "Grade", "Job title", "Division",
    "Department", "Manager Emp #", "HR Status", "Divisional Head Emp #", "HOD Emp #",
    "Date of Birth", "Gender", "CNIC", "Contact #",
]  # fmt: skip

# Made-up people. 900 heads the division and reports to 1 (not in the file).
ROWS = [
    ["Head Person", "900", "head@x.test", "L6", "Chief People Officer", "P&O Div",
     "People & Organization", "1", "Regular", "900", "1", "1970-01-01", "F", "11111-1",
     "0300-1"],
    ["Partner One", "901", "p1@x.test", "L4", "HR Business Partner", "P&O Div",
     "HR Business Partnership", "900", "Regular", "900", "900", "1980-01-01", "M", "22222-2",
     "0300-2"],
    ["Reward Lead", "902", "r@x.test", "L3", "Lead Total Rewards", "P&O Div",
     "People Performance, Rewards & Analytics", "900", "Regular", "900", "900", "1981-01-01",
     "F", "33333-3", "0300-3"],
    ["Same Name", "903", "s1@x.test", "L2", "Specialist", "P&O Div",
     "Learning & Culture", "901", "Regular", "900", "901", "1990-01-01", "M", "44444-4",
     "0300-4"],
    ["Same Name", "904", "s2@x.test", "Contractual", "Associate", "P&O Div",
     "People Experience", "905", "Contractual", "900", "902", "1991-01-01", "F", "55555-5",
     "0300-5"],
    ["Vendor Boss", "905", "v@x.test", "Vendor", "Site Lead", "P&O Div",
     "People Experience", "902", "Vendor", "900", "902", "1985-01-01", "M", "66666-6",
     "0300-6"],
    # Left out of the chain (A-105): their line never reaches their HOD...
    ["Stray Person", "906", "st@x.test", "L1", "Officer", "P&O Div",
     "People Experience", "777", "Regular", "900", "902", "1995-01-01", "F", "77777-7",
     "0300-7"],
    ["An Intern", "907", "i@x.test", "Intern", "Intern", "P&O Div",
     "People Experience", "902", "Intern", "900", "902", "2003-01-01", "M", "88888-8",
     "0300-8"],
    # ...their divisional head is someone else...
    ["Other Head", "908", "o@x.test", "L1", "Officer", "P&O Div",
     "Learning & Culture", "901", "Regular", "555", "901", "1996-01-01", "F", "99999-9",
     "0300-9"],
    # ...or their HOD is not in the export.
    ["Outside Hod", "909", "oh@x.test", "L1", "Officer", "P&O Div",
     "Learning & Culture", "901", "Regular", "900", "444", "1997-01-01", "M", "10101-0",
     "0300-0"],
]  # fmt: skip
SENSITIVE = {"@x.test", "1970-01-01", "11111-1", "0300-1", "Chief People Officer"}


def _cell(col: int, row: int, text: str) -> str:
    ref = f"{chr(65 + col)}{row}"
    return f'<c r="{ref}" t="inlineStr"><is><t>{escape(text)}</t></is></c>'


def make_xlsx(path: Path, rows: list[list[str]]) -> Path:
    sheet_rows = "".join(
        f'<row r="{i}">' + "".join(_cell(c, i, v) for c, v in enumerate(r)) + "</row>"
        for i, r in enumerate(rows, start=1)
    )
    main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr(
            "xl/workbook.xml",
            f'<workbook xmlns="{main}" xmlns:r="{rel}"><sheets>'
            '<sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>',
        )
        z.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        )
        z.writestr(
            "xl/worksheets/sheet1.xml",
            f'<worksheet xmlns="{main}"><sheetData>{sheet_rows}</sheetData></worksheet>',
        )
    return path


@pytest.fixture
def org(tmp_path):
    rows = converter.read_people(make_xlsx(tmp_path / "export.xlsx", [HEADER, *ROWS]))
    built, report = converter.build(rows, "Made Up Ceo")
    return built, report


def by_name(org: dict) -> dict[str, dict]:
    return {p["display_name"]: p for p in org["people"]}


def test_only_allowed_fields_reach_the_output(org):
    built, _ = org
    text = json.dumps(built)
    for value in SENSITIVE:
        assert value not in text
    for emp in ("900", "901", "903"):
        assert f'"{emp}"' not in text
    assert {k for p in built["people"] for k in p} == {
        "ref", "display_name", "position_ref", "grade", "manager_ref", "hod_ref", "entity_ref",
        "unit_ref",
    }  # fmt: skip


def test_staff_and_contractual_kept_vendors_and_interns_left_out(org):
    built, report = org
    names = set(by_name(built))
    assert "Vendor Boss" not in names and "An Intern" not in names
    assert report["people"] == 6  # the CEO and five from the file
    assert report["left out: Vendor"] == 1 and report["left out: Intern"] == 1


def test_ceo_cpo_and_roles(org):
    built, _ = org
    people = by_name(built)
    ceo, cpo = people["Made Up Ceo"], people["Head Person"]
    assert ceo["manager_ref"] is None and ceo["grade"] == "ELT"
    assert cpo["manager_ref"] == ceo["ref"]
    roles = {(r["position_ref"], r["role"], r["covers_unit_ref"]) for r in built["role_mapping"]}
    assert (ceo["position_ref"], "group_ceo", None) in roles
    assert (cpo["position_ref"], "cpo", None) in roles
    assert (cpo["position_ref"], "unit_cxo", "FN-HR") in roles
    assert (people["Partner One"]["position_ref"], "hrbp", "FN-HR") in roles
    assert (people["Reward Lead"]["position_ref"], "rewards", None) in roles
    assert {u["ref"]: u["name"] for u in built["units"]}["FN-HR"] == "P&O Div"


def test_managers_skip_left_out_people(org):
    built, _ = org
    people = by_name(built)
    # The associate's manager is a vendor: they move up to the vendor's manager.
    associate = people["Same Name (People Experience)"]
    assert associate["manager_ref"] == people["Reward Lead"]["ref"]


def test_people_outside_the_chain_are_left_out(org):
    built, report = org
    names = set(by_name(built))
    assert not names & {"Stray Person", "Other Head", "Outside Hod"}
    assert report["removed (chain does not fit)"] == 3
    assert report["removed because their managers' line skips their HOD"] == 1
    assert report["removed because their divisional head is not the CPO"] == 1
    assert report["removed because their HOD is not a kept person"] == 1
    assert report["chains that miss their HOD, the CPO or the CEO (should be 0)"] == 0


def test_each_person_names_their_hod(org):
    built, report = org
    people = by_name(built)
    cpo = people["Head Person"]
    assert people["Made Up Ceo"]["hod_ref"] is None and cpo["hod_ref"] is None
    assert people["Partner One"]["hod_ref"] == cpo["ref"]
    assert people["Same Name (Learning & Culture)"]["hod_ref"] == people["Partner One"]["ref"]
    assert people["Same Name (People Experience)"]["hod_ref"] == people["Reward Lead"]["ref"]
    assert report["HODs"] == 3


def test_same_names_get_their_department(org):
    built, _ = org
    names = set(by_name(built))
    assert {"Same Name (Learning & Culture)", "Same Name (People Experience)"} <= names


def test_missing_column_stops(tmp_path):
    path = make_xlsx(tmp_path / "bad.xlsx", [HEADER[:3], ROWS[0][:3]])
    with pytest.raises(SystemExit):
        converter.read_people(path)


def test_stand_in_reads_the_demo_file_when_set(org, tmp_path, monkeypatch):
    built, _ = org
    file = tmp_path / "org.json"
    file.write_text(json.dumps(built), encoding="utf-8")
    monkeypatch.setenv("PERF_STAND_IN_ORG_FILE", str(file))
    get_settings.cache_clear()
    try:
        assert stand_in_people.org_file() == file
        assert len(stand_in_people.load_org().people) == 6
        monkeypatch.setenv("PERF_STAND_IN_ORG_FILE", str(tmp_path / "missing.json"))
        get_settings.cache_clear()
        assert stand_in_people.org_file() == stand_in_people.ORG_FILE
    finally:
        monkeypatch.setenv("PERF_STAND_IN_ORG_FILE", "")
        get_settings.cache_clear()
