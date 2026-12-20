"""
Admin Console → Database.

Covers: every table is listed with its kind; a table's attributes (fields, type,
how often filled) and rows page and search; records can be added, edited and
deleted in Nucleus tables; key fields can't change and duplicates are refused;
credential fields are masked and survive an edit untouched; audit trails, HR
copies and sign-in-secret tables can't be changed (and secret rows aren't
shown); unknown table names are refused; the endpoints are admin only.

Run:  python tests/test_db_admin.py
      HR_SYNC_TEST_BACKEND=postgres DATABASE_URL=postgresql://... python tests/test_db_admin.py
"""
import os
import sys
import tempfile
import traceback

os.environ["DB_BACKEND"] = os.environ.get("HR_SYNC_TEST_BACKEND", "local")
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "dbadmin.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import from_dynamo, to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.db.sql import sql_name  # noqa: E402
from app.modules.db_admin import service as dba  # noqa: E402
from app.modules.hr_sync import mirror  # noqa: E402

T = "tenant_db"
USERS, JOBS, AUDIT = sql_name(config.T_USERS), sql_name(config.T_JOBS), sql_name(config.T_AUDIT)


def setup():
    db.put(config.T_USERS, to_dynamo({"tenant_id": T, "user_id": "u1", "email": "a@jazz.com.pk",
                                      "role": "admin", "password_hash": "$2b$12$abc"}))
    for i in range(7):
        db.put(config.T_JOBS, to_dynamo({"tenant_id": T, "job_id": f"j{i}", "title": f"Engineer {i}",
                                         "headcount": i, "created_at": "2026-11-25T10:00:00"}))
    db.put(config.T_AUDIT, to_dynamo({"tenant_id": T, "sk": "2026#1", "event": "login_ok"}))
    db.put(config.T_AUTH_CODES, to_dynamo({"pk": "code-hash", "email": "a@jazz.com.pk"}))
    table = mirror.table_name("iHRMS", "dbo", "EmpBase")
    mirror.ensure(table)
    mirror.upsert(table, [("J001", {"EmpCode": "J001", "EmpName": "Ayesha"}, "h1")], "run1")
    from app.db import raw
    with raw.cursor() as cur:   # a table belonging to some other module
        cur.execute("CREATE TABLE perf_reviews (review_id INTEGER PRIMARY KEY, employee TEXT, score INTEGER)")
        cur.execute("INSERT INTO perf_reviews VALUES (1, 'J001', 4)")
        cur.execute("CREATE TABLE perf_nokey (employee TEXT, note TEXT)")


def refused(fn, *args, contains=""):
    try:
        fn(*args)
    except dba.NotAllowed as exc:
        assert contains.lower() in str(exc).lower(), str(exc)
        return
    raise AssertionError(f"{fn.__name__}{args} was allowed")


def test_lists_every_table():
    by = {t["table"]: t for t in dba.tables()}
    assert by[JOBS]["kind"] == "nucleus" and by[JOBS]["editable"] and by[JOBS]["name"] == config.T_JOBS
    assert by[JOBS]["key_fields"] == ["tenant_id", "job_id"]
    assert by["hrsrc_ihrms__dbo__empbase"]["kind"] == "hr_copy" and by["hrsrc_ihrms__dbo__empbase"]["editable"]
    assert by["perf_reviews"]["kind"] == "other" and by["perf_reviews"]["editable"]
    assert by["perf_reviews"]["key_fields"] == ["review_id"] and not by["perf_reviews"]["fields_editable"]
    assert not by["perf_nokey"]["editable"], "a table without a primary key must stay read-only"
    assert not by[AUDIT]["editable"] and by[sql_name(config.T_AUTH_CODES)]["rows_hidden"]


def test_browse_attributes_paging_search():
    page = dba.browse(JOBS, limit=5)
    assert page["total"] == 7 and len(page["rows"]) == 5
    attrs = {a["name"]: a for a in page["attributes"]}
    assert attrs["headcount"]["type"] == "number" and attrs["headcount"]["filled"] == 7   # 0 counts as filled
    assert attrs["created_at"]["type"] == "date" and attrs["title"]["filled"] == 7
    assert len(dba.browse(JOBS, offset=5, limit=5)["rows"]) == 2
    found = dba.browse(JOBS, q="Engineer 3")
    assert found["total"] == 1 and found["rows"][0]["record"]["job_id"] == "j3"
    hr = dba.browse("hrsrc_ihrms__dbo__empbase")
    assert hr["rows"][0]["record"]["EmpName"] == "Ayesha" and hr["rows"][0]["removed"] is False


def test_secrets_masked_and_hidden():
    u = dba.browse(USERS)
    assert u["rows"][0]["record"]["password_hash"] == dba.MASK
    assert next(a for a in u["attributes"] if a["name"] == "password_hash")["secret"] is True
    codes = dba.browse(sql_name(config.T_AUTH_CODES))
    assert codes["rows"] == [] and codes["total"] == 1


def test_add_edit_delete():
    new = {"tenant_id": T, "job_id": "j99", "title": "Data Analyst"}
    dba.add(JOBS, new)
    assert from_dynamo(db.tenant_get(config.T_JOBS, T, "job_id", "j99"))["title"] == "Data Analyst"
    refused(dba.add, JOBS, new, contains="already exists")
    refused(dba.add, JOBS, {"tenant_id": T, "title": "No key"}, contains="job_id")
    dba.edit(JOBS, {"pk": T, "sk": "j99"}, {**new, "title": "Senior Data Analyst", "grade": "L4"})
    got = from_dynamo(db.tenant_get(config.T_JOBS, T, "job_id", "j99"))
    assert got["title"] == "Senior Data Analyst" and got["grade"] == "L4"
    refused(dba.edit, JOBS, {"pk": T, "sk": "j99"}, {**new, "job_id": "j100"}, contains="can't be changed")
    dba.remove(JOBS, {"pk": T, "sk": "j99"})
    assert db.tenant_get(config.T_JOBS, T, "job_id", "j99") is None
    refused(dba.remove, JOBS, {"pk": T, "sk": "j99"}, contains="no longer exists")


def test_edit_keeps_masked_secret():
    rec = dba.browse(USERS)["rows"][0]
    dba.edit(USERS, rec["key"], {**rec["record"], "role": "hr"})
    got = from_dynamo(db.tenant_get(config.T_USERS, T, "user_id", "u1"))
    assert got["role"] == "hr" and got["password_hash"] == "$2b$12$abc"
    refused(dba.add, USERS, {"tenant_id": T, "user_id": "u2", "password_hash": dba.MASK}, contains="hidden")


def test_protected_tables_and_unknown_names():
    refused(dba.remove, AUDIT, {"pk": T, "sk": "2026#1"}, contains="audit")
    refused(dba.remove, sql_name(config.T_AUTH_CODES), {"pk": "code-hash", "sk": ""})
    refused(dba.browse, 'mv_jobs"; DROP TABLE mv_jobs; --', contains="no such table")
    assert dba.browse(JOBS)["total"] == 7


def jobs():
    return {j["job_id"]: from_dynamo(j) for j in db.tenant_query(config.T_JOBS, T)}


def test_fields_add_rename_delete():
    out = dba.field_add(JOBS, "location", "Islamabad")
    assert out["records_changed"] == 7 and all(j["location"] == "Islamabad" for j in jobs().values())
    assert dba.field_add(JOBS, "location", "Karachi")["records_changed"] == 0, "existing values overwritten"
    dba.field_add(JOBS, "meta", {"source": "admin", "tags": ["a"]})
    dba.field_add(JOBS, "remote", True)
    out = dba.field_rename(JOBS, "location", "city")
    j = jobs()["j1"]
    assert out["records_changed"] == 7 and j["city"] == "Islamabad" and "location" not in j
    dba.field_rename(JOBS, "meta", "details")
    dba.field_rename(JOBS, "remote", "is_remote")
    j = jobs()["j1"]
    assert j["details"] == {"source": "admin", "tags": ["a"]} and j["is_remote"] is True, j
    refused(dba.field_rename, JOBS, "city", "title", contains="already have")
    refused(dba.field_delete, JOBS, "city", "cty", contains="type the field name")
    assert dba.field_delete(JOBS, "city", "city")["records_changed"] == 7
    assert all("city" not in j for j in jobs().values())


def test_fields_protected():
    refused(dba.field_delete, JOBS, "job_id", "job_id", contains="key field")
    refused(dba.field_rename, JOBS, "tenant_id", "org", contains="key field")
    refused(dba.field_delete, USERS, "password_hash", "password_hash", contains="credentials")
    refused(dba.field_add, JOBS, "bad name;--", 1, contains="letters")
    refused(dba.field_add, AUDIT, "note", "x", contains="audit")
    refused(dba.field_add, "perf_reviews", "note", "x", contains="module")


def test_hr_copy_edit_add_delete_and_fields():
    hr = "hrsrc_ihrms__dbo__empbase"
    dba.edit(hr, {"row_key": "J001"}, {"EmpCode": "J001", "EmpName": "Ayesha Khan"})
    row = dba.browse(hr)["rows"][0]
    assert row["record"]["EmpName"] == "Ayesha Khan"
    # The sync keeps the edit while HR's own row hasn't changed (fingerprint untouched).
    assert mirror.upsert(hr, [("J001", {"EmpCode": "J001", "EmpName": "Ayesha"}, "h1")], "run2") == {"added": 0, "changed": 0}
    assert dba.browse(hr)["rows"][0]["record"]["EmpName"] == "Ayesha Khan"
    dba.add(hr, {"row_key": "J777", "EmpCode": "J777", "EmpName": "Test Person"})
    refused(dba.add, hr, {"row_key": "J777", "EmpName": "x"}, contains="already exists")
    refused(dba.add, hr, {"EmpName": "no key"}, contains="row_key")
    dba.field_add(hr, "Cost Center", "C-1")
    dba.field_rename(hr, "Cost Center", "CostCenter")
    rows = {r["key"]["row_key"]: r["record"] for r in dba.browse(hr)["rows"]}
    assert rows["J777"]["CostCenter"] == "C-1" and "Cost Center" not in rows["J001"]
    dba.field_delete(hr, "CostCenter", "CostCenter")
    dba.remove(hr, {"row_key": "J777"})
    assert [r["key"]["row_key"] for r in dba.browse(hr)["rows"]] == ["J001"]


def test_other_module_tables_by_primary_key():
    t = "perf_reviews"
    page = dba.browse(t)
    assert page["rows"][0]["key"] == {"review_id": 1}
    dba.edit(t, {"review_id": 1}, {"review_id": 1, "employee": "J001", "score": 5})
    assert dba.browse(t)["rows"][0]["record"]["score"] == 5
    refused(dba.edit, t, {"review_id": 1}, {"review_id": 9, "score": 1}, contains="can't be changed")
    dba.add(t, {"review_id": 2, "employee": "J002", "score": 3})
    refused(dba.add, t, {"review_id": 2, "employee": "dup"}, contains="refused")
    refused(dba.add, t, {"review_id": 3, "nope": 1}, contains="Not columns")
    dba.remove(t, {"review_id": 2})
    assert dba.browse(t)["total"] == 1
    refused(dba.edit, "perf_nokey", {}, {"note": "x"}, contains="primary key")


def test_endpoints_admin_only():
    from app.core import auth
    from app.modules.db_admin import router
    assert {r.path for r in router.router.routes} == {"/admin/db/tables", "/admin/db/table", "/admin/db/rows",
                                                       "/admin/db/rows/delete", "/admin/db/fields"}
    for r in router.router.routes:
        assert auth.current_super_admin in [d.call for d in r.dependant.dependencies], r.path


if __name__ == "__main__":
    setup()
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
