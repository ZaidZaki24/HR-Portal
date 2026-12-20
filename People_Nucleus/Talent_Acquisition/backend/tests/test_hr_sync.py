"""
HR source sync (Admin Console → HR data sync), against a simulated HR SQL Server.

Covers: every chosen table is copied into its own hrsrc_ table (all tables of a
"*" database, system tables and binary / credential columns left out); a second
run rewrites only what changed and marks rows gone from the source as removed;
iHRMS EmpBase fills MoxivEmployees (mapped by column name, employee-owned fields
kept, leavers marked "left" and dropped from lists, nobody given sign-in);
one run at a time across pods; the daily trigger fires once a day after 2 AM PKT
and again if that run died; an unreachable database doesn't stop the others;
the check lists what would be copied; the endpoints are admin only.

Run:  python tests/test_hr_sync.py
      HR_SYNC_TEST_BACKEND=postgres DATABASE_URL=postgresql://... python tests/test_hr_sync.py
"""
import os
import sys
import tempfile
import traceback
from datetime import datetime, timedelta, timezone
from decimal import Decimal

# HR_SYNC_TEST_BACKEND=postgres (+ DATABASE_URL) runs the same tests on Postgres.
os.environ["DB_BACKEND"] = os.environ.get("HR_SYNC_TEST_BACKEND", "local")
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "hrsync.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import from_dynamo, to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.modules.hr_sync import employees, mirror, service  # noqa: E402
from app.modules.hr_sync.source import SourceUnavailable  # noqa: E402

T = "tenant_hr"
config.HR_SYNC_TENANT = T
config.HR_SYNC_SOURCES = ("iHRMS:dbo.EmpBase;opd-claim:dbo.org_employee,dbo.opd_dpendents;"
                          "PMS:*;Offline:*")

COLS = {
    ("iHRMS", "dbo", "EmpBase"): [("EmpCode", "varchar"), ("EmpName", "nvarchar"), ("OfficialEmail", "varchar"),
                                  ("Department", "varchar"), ("Designation", "varchar"), ("Grade", "char"),
                                  ("Location", "varchar"), ("LineManagerCode", "varchar"), ("DOJ", "datetime"),
                                  ("DOL", "datetime"), ("EmpStatus", "varchar"), ("Photo", "varbinary")],
    ("opd-claim", "dbo", "org_employee"): [("emp_id", "int"), ("emp_code", "varchar")],
    ("opd-claim", "dbo", "opd_dpendents"): [("id", "int"), ("emp_id", "int"), ("dep_name", "varchar"),
                                            ("relation", "varchar")],
    ("PMS", "dbo", "Goals"): [("GoalId", "int"), ("EmpCode", "varchar"), ("Weight", "decimal")],
    ("PMS", "dbo", "AppUsers"): [("UserId", "int"), ("LoginName", "varchar"), ("PasswordHash", "varchar")],
    ("PMS", "dbo", "sysdiagrams"): [("diagram_id", "int")],
}
KEYS = {("opd-claim", "dbo", "org_employee"): ["emp_id"], ("opd-claim", "dbo", "opd_dpendents"): ["id"],
        ("PMS", "dbo", "Goals"): ["GoalId"], ("PMS", "dbo", "AppUsers"): ["UserId"]}
VIEWS = {("iHRMS", "dbo", "EmpBase")}


def emp(code, name, status="Active", dol=None, dept="Technology"):
    return {"EmpCode": code + "   ", "EmpName": name, "OfficialEmail": f"{name.split()[0]}@JAZZ.com.pk",
            "Department": dept, "Designation": "Engineer", "Grade": "L3  ", "Location": "Islamabad",
            "LineManagerCode": "J100", "DOJ": datetime(2020, 1, 5), "DOL": dol, "EmpStatus": status,
            "Photo": b"\x89PNG"}


DATA = {}


def reset_data():
    DATA.clear()
    DATA[("iHRMS", "dbo", "EmpBase")] = [emp("J001", "Ayesha Khan"), emp("J002", "Bilal Raza"),
                                         emp("J003", "Old Timer", status="Resigned", dol=datetime(2019, 1, 1))]
    DATA[("opd-claim", "dbo", "org_employee")] = [{"emp_id": 1, "emp_code": "J001"}]
    DATA[("opd-claim", "dbo", "opd_dpendents")] = [
        {"id": 10, "emp_id": 1, "dep_name": "Sara", "relation": "Daughter"},
        {"id": 11, "emp_id": 1, "dep_name": "Ali", "relation": "Son"}]
    DATA[("PMS", "dbo", "Goals")] = [{"GoalId": i, "EmpCode": "J001", "Weight": Decimal("12.50")}
                                     for i in range(2500)]                       # > one batch
    DATA[("PMS", "dbo", "AppUsers")] = [{"UserId": 1, "LoginName": "ayesha", "PasswordHash": "x$secret"}]
    DATA[("PMS", "dbo", "sysdiagrams")] = [{"diagram_id": 1}]


class FakeSource:
    """Stands in for source.Source (the real one talks to SQL Server)."""
    reads = []

    def __init__(self, database):
        self.database = database

    def __enter__(self):
        if self.database == "Offline":
            raise SourceUnavailable("Can't connect to Offline: Adaptive Server is unavailable")
        return self

    def __exit__(self, *a):
        pass

    def reopen(self):
        pass

    def tables(self):
        return [{"schema": s, "name": n, "type": "view" if (d, s, n) in VIEWS else "table"}
                for (d, s, n) in COLS if d == self.database]

    def table_info(self, schema, name):
        k = (self.database, schema, name)
        return {"columns": [{"name": c, "type": t} for c, t in COLS[k]], "key": KEYS.get(k, [])}

    def row_estimates(self):
        return {f"{s}.{n}": len(DATA.get((d, s, n), [])) for (d, s, n) in COLS if d == self.database}

    def read(self, schema, name, columns, limit):
        FakeSource.reads.append((self.database, name, tuple(columns)))
        rows = [{c: r.get(c) for c in columns} for r in DATA[(self.database, schema, name)]][:limit + 1]
        for i in range(0, len(rows), 2000):
            yield rows[i:i + 2000]


def sync():
    run_id = service.claim("manual", "admin@jazz.com.pk")
    assert run_id, "claim failed"
    return service.run(run_id, source_factory=FakeSource)


def mirrored(database, schema, name, include_removed=False):
    return list(mirror.rows(mirror.table_name(database, schema, name), include_removed=include_removed))


def staff():
    return {e["employee_id"]: from_dynamo(e) for e in db.tenant_query(config.T_EMPLOYEES, T)}


# ── tests ───────────────────────────────────────────────────────────────────
def test_names_and_values():
    assert mirror.table_name("opd-claim", "dbo", "opd_dpendents") == "hrsrc_opd_claim__dbo__opd_dpendents"
    long = mirror.table_name("PMS-Media", "dbo", "X" * 80)
    assert len(long) <= 60 and long.startswith("hrsrc_pms_media__dbo__")
    assert mirror.clean(Decimal("12.50")) == 12.5 and mirror.clean(Decimal("7")) == 7
    assert mirror.clean("L3  ") == "L3" and mirror.clean(b"\x00") is None
    assert mirror.clean(datetime(2020, 1, 5)) == "2020-01-05T00:00:00"


def test_first_sync_copies_everything():
    reset_data()
    FakeSource.reads.clear()
    summary = sync()
    state = service.status()["state"]
    assert state["state"] == "finished_with_problems", state      # the Offline database
    assert any("Offline" in p for p in summary["problems"])
    assert int(state["tables_done"]) == 5 and int(state["rows_read"]) == 3 + 1 + 2 + 2500 + 1
    assert len(mirrored("PMS", "dbo", "Goals")) == 2500
    deps = [d for d, _ in mirrored("opd-claim", "dbo", "opd_dpendents")]
    assert {d["dep_name"] for d in deps} == {"Sara", "Ali"}
    assert not any(name == "sysdiagrams" for _, name, _ in FakeSource.reads), "system table copied"
    users = [d for d, _ in mirrored("PMS", "dbo", "AppUsers")]
    assert users and "PasswordHash" not in users[0], "credential column copied"
    hr = [d for d, _ in mirrored("iHRMS", "dbo", "EmpBase")]
    assert len(hr) == 3 and "Photo" not in hr[0], "binary column copied"
    tables = {t["source"]: t for t in service.status()["tables"]}
    assert tables["PMS.dbo.AppUsers"]["skipped_columns"] == [{"column": "PasswordHash", "why": "credential"}]
    assert tables["iHRMS.dbo.EmpBase"]["row_key"] == ["EmpCode"]          # a view: keyed by employee no.
    assert tables["PMS.dbo.Goals"]["row_key"] == ["GoalId"]
    assert summary["added"] == 2507 and summary["changed"] == 0


def test_employees_filled_from_empbase():
    people = staff()
    assert set(people) == {"hr_J001", "hr_J002"}, people.keys()                     # J003 left before
    a = people["hr_J001"]
    assert (a["name"], a["email"], a["level"], a["department"]) == ("Ayesha Khan", "ayesha@jazz.com.pk",
                                                                      "L3", "Technology")
    assert a["status"] == "active" and a["joined_on"] == "2020-01-05" and a["manager_code"] == "J100"
    assert a["hr_source"] == "iHRMS.dbo.EmpBase"
    assert not list(db.tenant_query(config.T_USERS, T)), "sync must not create sign-in accounts"
    run = service.status()["runs"][0]
    assert run["summary"]["employees"]["added"] == 2
    assert run["summary"]["employees"]["mapping"]["employee_code"] == "EmpCode"


def test_second_sync_only_changes_what_changed():
    # An employee adds skills in Nucleus; HR moves Bilal and removes Ayesha's row.
    a = staff()["hr_J001"]
    a["skills"] = ["Python"]
    a["availability"] = "curious"
    db.put(config.T_EMPLOYEES, to_dynamo(a))
    DATA[("iHRMS", "dbo", "EmpBase")][1]["Department"] = "Finance"
    DATA[("opd-claim", "dbo", "opd_dpendents")].pop()                                # Ali removed
    DATA[("iHRMS", "dbo", "EmpBase")][0]["EmpStatus"] = "Resigned"
    summary = sync()
    assert summary["added"] == 0 and summary["removed"] == 1, summary
    assert summary["changed"] == 2, summary                                           # Bilal + Ayesha rows
    deps = mirrored("opd-claim", "dbo", "opd_dpendents", include_removed=True)
    assert sorted((d["dep_name"], gone) for d, gone in deps) == [("Ali", True), ("Sara", False)]
    people = staff()
    assert people["hr_J002"]["department"] == "Finance"
    a = people["hr_J001"]
    assert a["status"] == "left" and a["skills"] == ["Python"] and a["availability"] == "curious"
    from app.modules.marketplace import service as mkt
    assert [e["employee_id"] for e in mkt.list_employees(T)] == ["hr_J002"], "leaver still listed"
    assert mkt.get_employee(T, "hr_J001")["status"] == "left"


def test_unchanged_rows_are_never_rewritten():
    from app.db import raw
    table = mirror.table_name("PMS", "dbo", "Goals")
    with raw.cursor() as cur:
        cur.execute(f'SELECT COUNT(DISTINCT last_seen) FROM "{table}"')
        assert cur.fetchone()[0] == 1, "unchanged goal rows were rewritten by later runs"


def test_large_rows_written_in_small_pieces():
    writes = []
    real = mirror.upsert
    mirror.upsert = lambda table, rows, run_id: (writes.append(len(rows)), real(table, rows, run_id))[1]
    old = service.FLUSH_BYTES
    service.FLUSH_BYTES = 1000
    try:
        DATA[("PMS", "dbo", "Goals")][0]["EmpCode"] = "J001" + "x" * 5000     # one very large row
        sync()
    finally:
        mirror.upsert, service.FLUSH_BYTES = real, old
        DATA[("PMS", "dbo", "Goals")][0]["EmpCode"] = "J001"
    assert writes and max(writes) < 1000, writes


def test_manual_employees_untouched_and_gone_rows_mean_left():
    db.put(config.T_EMPLOYEES, to_dynamo({"tenant_id": T, "employee_id": "emp_manual", "name": "Added by HR"}))
    DATA[("iHRMS", "dbo", "EmpBase")].pop(1)                                         # Bilal's row disappears
    sync()
    people = staff()
    assert people["hr_J002"]["status"] == "left"
    assert people["emp_manual"].get("status") is None and people["emp_manual"]["name"] == "Added by HR"


def test_one_run_at_a_time():
    first = service.claim("manual", "a")
    assert first and service.claim("manual", "b") is None
    # A run whose pod died (no heartbeat for 20 min) can be taken over.
    old = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
    db.update(config.T_HR_SYNC, service.STATE, "SET heartbeat = :h", {":h": old})
    assert service.status()["state"]["state"] == "stalled"
    assert service.claim("manual", "c")
    service._finish(service._get(service.STATE)["run_id"], "finished", {}, None)


def test_daily_schedule():
    started = []
    real_start, real_configured = service._start_thread, service.configured
    service._start_thread = lambda run_id: started.append(run_id)
    service.configured = lambda: True
    try:
        pkt = timezone(timedelta(hours=5))
        assert service.maybe_run_scheduled(datetime(2026, 12, 1, 1, 30, tzinfo=pkt)) is None   # before 2 AM
        assert service.maybe_run_scheduled(datetime(2026, 12, 1, 2, 5, tzinfo=pkt))
        assert service.maybe_run_scheduled(datetime(2026, 12, 1, 9, 0, tzinfo=pkt)) is None   # once a day
        # That run's pod died mid-way: the same day's run is picked up again.
        old = (datetime.now(timezone.utc) - timedelta(minutes=30)).isoformat()
        db.update(config.T_HR_SYNC, service.STATE, "SET heartbeat = :h", {":h": old})
        assert service.maybe_run_scheduled(datetime(2026, 12, 1, 9, 5, tzinfo=pkt))
        service._finish(service._get(service.STATE)["run_id"], "finished", {}, None)
        assert service.maybe_run_scheduled(datetime(2026, 12, 2, 2, 0, tzinfo=pkt))           # next day
        service._finish(service._get(service.STATE)["run_id"], "finished", {}, None)
        assert len(started) == 3
        config.HR_SYNC_DAILY = False
        assert service.maybe_run_scheduled(datetime(2026, 12, 3, 3, 0, tzinfo=pkt)) is None
    finally:
        config.HR_SYNC_DAILY = True
        service._start_thread, service.configured = real_start, real_configured


def test_check_lists_what_would_be_copied():
    out = service.check(source_factory=FakeSource)
    by = {d["database"]: d for d in out["databases"]}
    assert by["Offline"]["ok"] is False and "Offline" in by["Offline"]["error"]
    assert {t["source"] for t in by["PMS"]["tables"]} == {"PMS.dbo.Goals", "PMS.dbo.AppUsers"}
    assert out["employee_mapping"]["email"] == "OfficialEmail"
    assert out["employee_mapping"]["manager_code"] == "LineManagerCode"


def test_mapping_override_and_missing_tables():
    config.HR_SYNC_EMPLOYEE_MAP = '{"employee_code": "staff_ref"}'
    try:
        assert employees.detect(["staff_ref", "EmpCode", "Name"])["employee_code"] == "staff_ref"
    finally:
        config.HR_SYNC_EMPLOYEE_MAP = ""
    chosen, missing = service.choose_tables([{"schema": "dbo", "name": "EmpBase", "type": "view"}],
                                            ["dbo.EmpBase", "dbo.Nope"])
    assert [t["name"] for t in chosen] == ["EmpBase"] and missing == ["dbo.Nope"]
    assert service.sources("A:*; B:dbo.x, dbo.y") == [("A", None), ("B", ["dbo.x", "dbo.y"])]


def test_endpoints_admin_only():
    from app.core import auth
    from app.modules.hr_sync import router
    paths = {r.path for r in router.router.routes}
    assert paths == {"/admin/hr-sync", "/admin/hr-sync/check", "/admin/hr-sync/run"}
    for r in router.router.routes:
        assert auth.current_super_admin in [d.call for d in r.dependant.dependencies], r.path
    try:
        service.start_now("x")
    except ValueError as exc:
        assert "nucleus-secret" in str(exc)
    else:
        raise AssertionError("started without credentials")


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
