"""
Backfilling a resigned employee: the requisition chat pulls the former role from
the HR records copy (iHRMS EmpBase, mirrored as hrsrc_ihrms__dbo__empbase), which
keeps people after they leave, when the live directory can no longer find them.

Covers: the role fields are pulled from the record; CNIC and other sensitive
columns are never surfaced; two former employees who share a name come back as
ambiguous; an unknown name matches nothing; and requisition_chat pre-fills the
role from HR records and still asks the raiser for whatever the record lacks.

All data here is made up. Run:  python tests/test_hr_resigned_lookup.py
"""
import json
import os
import sys
import tempfile
import traceback

os.environ["DB_BACKEND"] = os.environ.get("HR_SYNC_TEST_BACKEND", "local")
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "hr_resigned.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.modules.hr_sync import mirror                       # noqa: E402
from app.modules.talent_acquisition import hr_people         # noqa: E402

# ── made-up HR records (column names as iHRMS EmpBase uses them) ──────────────
RESIGNED = {"EmpCode": "E1001", "EmpName": "Ahmed Raza", "OfficialEmail": "ahmed@example.com",
            "Department": "Engineering", "Division": "Technology", "Designation": "Backend Engineer",
            "Grade": "L2", "Location": "Lahore", "DOJ": "2020-01-01", "DOL": "2025-03-01",
            "EmpStatus": "Resigned", "CNIC": "00000-0000000-0"}
ACTIVE = {"EmpCode": "E1500", "EmpName": "Sana Iqbal", "OfficialEmail": "sana@example.com",
          "Department": "Product", "Division": "Commercial", "Designation": "Product Manager",
          "Grade": "L3", "Location": "Karachi", "DOJ": "2021-06-01", "DOL": None,
          "EmpStatus": "Active", "CNIC": "11111-1111111-1"}
DUP1 = {"EmpCode": "E2001", "EmpName": "Zoya Malik", "Designation": "Data Analyst",
        "Department": "Analytics", "Division": "Technology", "Grade": "L1", "Location": "Islamabad",
        "EmpStatus": "Resigned", "DOL": "2024-11-01", "CNIC": "22222-2222222-2"}
DUP2 = {"EmpCode": "E2002", "EmpName": "Zoya Malik", "Designation": "Finance Officer",
        "Department": "Finance", "Division": "Commercial", "Grade": "L2", "Location": "Lahore",
        "EmpStatus": "Resigned", "DOL": "2023-05-01", "CNIC": "33333-3333333-3"}


def _seed(records):
    table = hr_people._table()
    rows = []
    for d in records:
        _raw, h = mirror.encode(d)
        rows.append((mirror.row_key(d, ["EmpCode"], h), d, h))
    mirror.upsert(table, rows, "test_run")
    hr_people._cache["profiles"] = None          # bust the cache so new rows are read


def test_resigned_employee_fields_pulled():
    _seed([RESIGNED, ACTIVE])
    prof, amb = hr_people.separated_lookup("raise a backfill for Ahmed Raza who resigned",
                                           ["Ahmed Raza"])
    assert amb == []
    assert prof is not None
    assert prof["current_title"] == "Backend Engineer"
    assert prof["grade"] == "L2"
    assert prof["division"] == "Technology"
    assert prof["location"] == "Lahore"
    assert prof["label"] == "Ahmed Raza (E1001)"
    assert prof["status"] == "left"


def test_cnic_and_sensitive_not_surfaced():
    _seed([RESIGNED])
    prof, _ = hr_people.separated_lookup("backfill Ahmed Raza", ["Ahmed Raza"])
    blob = json.dumps(prof)
    assert "00000-0000000-0" not in blob
    assert not any("cnic" in k.lower() for k in prof)
    assert "ahmed@example.com" not in blob      # the work email isn't pulled into the requisition


def test_two_people_same_name_are_ambiguous():
    _seed([DUP1, DUP2])
    prof, amb = hr_people.separated_lookup("backfill Zoya Malik", ["Zoya Malik"])
    assert prof is None
    assert len(amb) == 2
    assert {a["employee_code"] for a in amb} == {"E2001", "E2002"}


def test_unknown_person_no_match():
    _seed([RESIGNED])
    prof, amb = hr_people.separated_lookup("backfill Imran Siddiqui", ["Imran Siddiqui"])
    assert prof is None and amb == []


def test_requisition_chat_prefills_from_hr_records_and_asks_for_rest():
    _seed([RESIGNED])
    from app.modules.talent_acquisition import chat
    from app.modules.integrations import org_directory as org
    org.configured = lambda: False                  # no live directory in the test
    chat.llm.assistant_small = lambda *a, **k: "{}"  # no model call
    res = chat.requisition_chat(
        "tenant_hr",
        [{"role": "user", "content": "raise a backfill for Ahmed Raza who resigned"}], {})
    s = res["slots"]
    assert s.get("job_title") == "Backend Engineer"
    assert s.get("division") == "Technology"
    assert s.get("grade") == "L2"
    assert s.get("location") == "Lahore"
    assert s.get("vacancy_type") == "Replacement"
    assert s.get("replacement_reason") == "Resignation"
    assert s.get("replacement_details") == "Ahmed Raza (E1001)"
    # The pulled details are surfaced as a card for the raiser to see (no "source"
    # key, so the UI labels it "from HR records"); left_on marks a former employee.
    pulled = res["pulled"]
    assert pulled and pulled["current_title"] == "Backend Engineer"
    assert pulled["division"] == "Technology" and pulled["left_on"] == "2025-03-01"
    assert "source" not in pulled
    assert "00000-0000000-0" not in json.dumps(pulled)
    # jobs_to_be_done is not in HR records, so the chat is not finished: it asks the raiser.
    assert res["ready"] is False


if __name__ == "__main__":
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            traceback.print_exc()
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
