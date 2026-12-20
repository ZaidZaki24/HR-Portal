"""
Go-live reset (Admin Console → "Go-live reset").

Covers: the preview only counts and changes nothing; a wrong phrase is refused;
the reset deletes every hiring and people record (including rows keyed by
job / candidate / assistant); it keeps users and admin access, the
organisation's settings, the assistants and their settings (Moxiv read-up-to
mark included), sign-in and security audit, and AI usage history; it reports
progress; it is admin only; sample data can't be loaded back while demo data is
switched off.

Run:  python tests/test_go_live_reset.py
"""
import os
import sys
import tempfile
import time
import traceback

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "reset.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import from_dynamo, to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.modules.agents import store as agents_store  # noqa: E402
from app.modules.talent_acquisition import data_reset  # noqa: E402

T = "tenant_reset"


def put(table, item):
    db.put(table, to_dynamo({"tenant_id": T, **item}))


def setup():
    put(config.T_TENANTS, {"name": "Jazz", "ai_settings": {"alex_voice_enabled": True}})
    put(config.T_USERS, {"user_id": "u1", "email": "hr@jazz.com.pk", "role": "admin"})
    put(config.T_REQUISITIONS, {"requisition_id": "rq1", "job_title": "AI Engineer"})
    put(config.T_JOBS, {"job_id": "j1", "title": "AI Engineer"})
    put(config.T_COMPETENCIES, {"sk": "j1#c1", "job_id": "j1"})
    put(config.T_CANDIDATES, {"candidate_id": "c1", "job_id": "j1", "name": "Testing"})
    put(config.T_CANDIDATES, {"candidate_id": "demo_sds_01", "job_id": "j1", "name": "Demo"})
    put(config.T_PROFILES, {"candidate_id": "c1"})
    put(config.T_INTERVIEWS, {"interview_id": "i1", "candidate_id": "c1"})
    put(config.T_RESULTS, {"interview_id": "i1"})
    put(config.T_MOXIV_RESULTS, {"interview_id": "m1", "candidate_id": "c1"})
    put(config.T_RESIGNATIONS, {"resignation_id": "r1"})
    put(config.T_REFERRALS, {"referral_id": "f1"})
    put(config.T_EMPLOYEES, {"employee_id": "emp_seed_bilal"})
    put(config.T_OPPORTUNITIES, {"opportunity_id": "opp_seed_mlplatform"})
    put(config.T_ACTIVITY_LOGS, {"sk": "2026-11-24#1", "action": "candidate_moved"})
    db.put(config.T_RANKINGS, to_dynamo({"pk": f"{T}#j1", "candidate_id": "c1"}))
    db.put(config.T_COMMS, to_dynamo({"pk": f"{T}#c1", "ts": "2026-11-24T10:00:00"}))
    db.put(config.T_CV_PARSE_CACHE, to_dynamo({"pk": "fingerprint-1", "parsed": {}}))
    agents_store.ensure_defaults(T)
    a = agents_store.get_agent(T, "agent_moxiv_poller")
    a["config"]["evaluated_since"] = "2026-11-20T00:00:00Z"
    a["metrics"]["total_runs"] = 99
    agents_store.save_agent(a)
    agents_store.log_activity(T, "agent_moxiv_poller", "stored", "Saved a result", level="success")
    put(config.T_AUDIT, {"sk": "2026#a", "event": "login_ok"})
    put(config.T_LOGIN_AUDIT, {"sk": "2026#l", "event": "login_ok"})
    db.put(config.T_LLM_USAGE, to_dynamo({"pk": "usage#2026-11-24", "sk": "x", "caller": "copilot.alex"}))


def count(table):
    return len(list(db.tenant_query(table, T)))


def test_preview_only_counts():
    p = data_reset.preview(T)
    by = {g["label"]: g["count"] for g in p["groups"]}
    assert by["Candidates"] == 2 and by["Jobs"] == 1 and by["Candidate rankings"] == 1
    assert by["Messages sent to candidates"] == 1 and by["Assistant activity feeds"] >= 1
    assert p["phrase"] == "DELETE ALL DATA" and "Who has HR and Admin access" in p["kept"]
    assert count(config.T_CANDIDATES) == 2, "preview must not delete"


def test_wrong_phrase_is_refused():
    for bad in ("", "delete all data", "DELETE"):
        try:
            data_reset.start(T, bad, "admin@jazz.com.pk")
        except ValueError:
            continue
        raise AssertionError(f"accepted {bad!r}")
    assert count(config.T_JOBS) == 1


def test_reset_deletes_everything_and_keeps_setup():
    state = data_reset.run(T, "admin@jazz.com.pk")       # the same work start() runs in the background
    assert state["state"] == "finished", state
    for table in (config.T_REQUISITIONS, config.T_JOBS, config.T_COMPETENCIES, config.T_CANDIDATES,
                  config.T_PROFILES, config.T_INTERVIEWS, config.T_RESULTS, config.T_MOXIV_RESULTS,
                  config.T_RESIGNATIONS, config.T_REFERRALS, config.T_EMPLOYEES, config.T_OPPORTUNITIES,
                  config.T_ACTIVITY_LOGS):
        assert count(table) == 0, table
    assert not db.partition_query(config.T_RANKINGS, f"{T}#j1")
    assert not db.partition_query(config.T_COMMS, f"{T}#c1")
    assert not db.partition_query(config.T_AGENT_ACTIVITY, f"{T}#agent_moxiv_poller")
    assert not db.scan_all(config.T_CV_PARSE_CACHE)
    # Kept:
    assert count(config.T_USERS) == 1 and count(config.T_AUDIT) == 1 and count(config.T_LOGIN_AUDIT) == 1
    assert from_dynamo(db.get(config.T_TENANTS, {"tenant_id": T}))["ai_settings"]["alex_voice_enabled"] is True
    assert db.get(config.T_LLM_USAGE, {"pk": "usage#2026-11-24", "sk": "x"})
    a = agents_store.get_agent(T, "agent_moxiv_poller")
    assert a["config"]["evaluated_since"] == "2026-11-20T00:00:00Z", "read-up-to mark kept"
    assert int(a["metrics"]["total_runs"]) == 0 and len(agents_store.list_agents(T)) >= 10
    assert state["done"]["Candidates"] == 2


def test_progress_is_saved():
    s = data_reset.preview(T)["status"]
    assert s["state"] == "finished" and s["by"] == "admin@jazz.com.pk" and s["finished_at"]
    assert data_reset.preview(T)["total"] == 0


def test_background_start():
    put(config.T_JOBS, {"job_id": "j2", "title": "Another"})
    data_reset.start(T, "DELETE ALL DATA", "admin@jazz.com.pk")
    for _ in range(50):
        if data_reset.preview(T)["status"].get("state") != "running":
            break
        time.sleep(0.1)
    assert count(config.T_JOBS) == 0


def test_hr_dashboard_counts_live_data_only():
    from app.modules.talent_acquisition import hr_dashboard as dash
    empty = dash.dashboard(T)
    assert empty["has_data"] is False and empty["kpis"]["applicants"] == 0 and empty["kpis"]["hired"] == 0
    put(config.T_REQUISITIONS, {"requisition_id": "rq9", "job_id": "j9", "status": "POSTED", "division": "Technology",
                                "grade": "L3", "headcount": 3, "vacancy_type": "new_position",
                                "created_at": "2026-03-01T10:00:00+00:00"})
    put(config.T_REQUISITIONS, {"requisition_id": "rq8", "job_id": "j8", "status": "PENDING_APPROVAL",
                                "division": "Finance", "headcount": 1, "vacancy_type": "replacement",
                                "replacement_reason": "resignation", "created_at": "2026-04-01T10:00:00+00:00"})
    put(config.T_CANDIDATES, {"candidate_id": "h1", "job_id": "j9", "source": "LinkedIn", "gender": "FEMALE",
                              "created_at": "2026-03-02T10:00:00+00:00", "hiring_decision": "HIRED",
                              "hiring_decision_at": "2026-03-22T10:00:00+00:00"})
    put(config.T_CANDIDATES, {"candidate_id": "h2", "job_id": "j9", "source": "Careers Site",
                              "created_at": "2026-03-05T10:00:00+00:00"})
    d = dash.dashboard(T)
    k = d["kpis"]
    assert (k["open_requisitions"], k["open_positions"], k["live_jobs"], k["awaiting_approval"]) == (2, 4, 1, 1)
    assert (k["applicants"], k["hired"], k["avg_days_to_hire"]) == (2, 1, 20)
    assert {s["label"]: s["value"] for s in d["vacancy_types"]} == {"New position": 1, "Replacement": 1}
    assert d["replacement_reasons"] == [{"label": "Resignation", "value": 1}]
    assert {s["label"]: s["hired"] for s in d["sources"]}["LinkedIn"] == 1
    assert next(s for s in d["stages"] if s["key"] == "HIRED")["value"] == 1
    tech = dash.dashboard(T, division="Technology")
    assert tech["kpis"]["open_requisitions"] == 1 and tech["kpis"]["applicants"] == 2
    assert dash.dashboard(T, year=2025)["kpis"]["applicants"] == 0
    assert d["filters"]["divisions"] == ["Finance", "Technology"] and 2026 in d["filters"]["years"]


def test_endpoints_admin_only_and_no_sample_data():
    from app.core import auth
    from app.modules.talent_acquisition import router
    for path in ("/admin/data-reset",):
        for route in [r for r in router.router.routes if getattr(r, "path", "") == path]:
            assert auth.current_super_admin in [d.call for d in route.dependant.dependencies], route.methods
    assert config.DEMO_DATA_ENABLED is False
    from app.modules.talent_acquisition import chat
    assert chat.find_employee("replace Zaid Ahmed") is None, "sample employee list is off"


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
