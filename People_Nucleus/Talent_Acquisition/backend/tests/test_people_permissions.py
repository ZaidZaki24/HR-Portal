"""
People & permissions, and the complete Logs, run against the real HTTP stack.

The API runs under uvicorn on a free port (SQLite in a temp dir) and is called
with `requests`, so the middleware that enforces permissions is in the path the
way a penetration tester would hit it.

Covers:
  * the defaults change nothing (they match what each role could already do)
  * switching a feature off for a role blocks its API calls, not just the menu
  * one person can be given back, or have taken away, a single feature
  * giving a line manager a feature beyond their role lets them past the
    hiring scope gate for exactly that feature
  * an employee can never be given a staff feature; an admin is never blocked
  * only admins can see or change any of it, and every change is logged in words
  * the people list; /me/permissions drives the menu
  * the Logs: page opens and record views are logged (once per half hour),
    and every sign-in in the range is shown, not just the latest 300

Run:  python tests/test_people_permissions.py
"""
import os
import socket
import sys
import tempfile
import threading
import time
import traceback

_TMP = tempfile.mkdtemp()
os.environ.update({
    "APP_ENV": "development",
    "DB_BACKEND": "local",
    "SQLITE_PATH": os.path.join(_TMP, "perm.db"),
    "STORAGE_BACKEND": "local",
    "LOCAL_BLOB_DIR": os.path.join(_TMP, "blobs"),
    "JWT_SECRET_KEY": "perm-test-secret-value-that-is-long-enough-123",
    "RATE_LIMIT_ENABLED": "false",
    "LLM_USAGE_ENABLED": "true",
    "PERMISSIONS_CACHE_SECONDS": "0",
    "CORS_ORIGINS": "http://localhost:3000",
})
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import requests  # noqa: E402
import uvicorn  # noqa: E402

from app.core import auth, config, login_audit, permissions  # noqa: E402
from app.core.utils import from_dynamo, to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.main import app  # noqa: E402
from app.modules.activity import house  # noqa: E402
from app.modules.activity import service as activity  # noqa: E402
from app.modules.integrations import org_directory as org  # noqa: E402

config.PERMISSIONS_CACHE_SECONDS = 0
T = "tenant_demo"
org.scope_emails = lambda email, role: {(email or "").lower()}


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


PORT = _free_port()
BASE = f"http://127.0.0.1:{PORT}"
_server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=_server.run, daemon=True).start()
for _ in range(100):
    try:
        requests.get(BASE + "/health", timeout=1)
        break
    except requests.ConnectionError:
        time.sleep(0.1)


def token(role: str, email: str) -> dict:
    t = auth.create_access_token({"role": role, "tenant_id": T, "sub": email, "email": email,
                                  "name": email.split("@")[0].title()})
    return {"Authorization": f"Bearer {t}"}


ADMIN = token("admin", "boss@jazz.com.pk")
HR = token("hr", "amreen.khan@jazz.com.pk")          # an HRBP on the HRBP / TA list
HR2 = token("hr", "other.hr@jazz.com.pk")
LM = token("line_manager", "lm.one@jazz.com.pk")
LM2 = token("line_manager", "lm.two@jazz.com.pk")
EMP = token("employee", "plain.person@jazz.com.pk")


def get(path, h):
    return requests.get(BASE + path, headers=h)


def reset():
    r = requests.post(BASE + "/admin/permissions/reset", headers=ADMIN)
    assert r.status_code == 200, r.text
    for who in ("lm.one@jazz.com.pk", "lm.two@jazz.com.pk", "other.hr@jazz.com.pk",
                "amreen.khan@jazz.com.pk", "plain.person@jazz.com.pk"):
        requests.put(BASE + f"/admin/people/{who}/permissions", headers=ADMIN, json={"allow": [], "deny": []})


def grid():
    return requests.get(BASE + "/admin/permissions", headers=ADMIN).json()


def save_grid(changes: dict):
    m = grid()["matrix"]
    m.update(changes)
    r = requests.put(BASE + "/admin/permissions", headers=ADMIN, json={"roles": m})
    assert r.status_code == 200, r.text
    return r.json()


def blocked(r) -> bool:
    return r.status_code == 403 and (r.json() or {}).get("code") == "permission_denied"


# ── the catalogue ────────────────────────────────────────────────────────────
def test_catalogue_is_consistent():
    used = {f for _, _, feats in permissions.RULES for f in feats}
    for f in used:
        assert f in permissions.FEATURE, f"rule names unknown feature {f}"
    for f in permissions.FEATURES:
        assert f["key"] in used or f["pages"], f"{f['key']} guards nothing"
        assert set(f["default"]) <= set(f["possible"]), f["key"]
        assert f["area"] in dict(permissions.AREAS), f["key"]
    # Any feature can be given to any role.
    for f in permissions.FEATURES:
        assert set(f["possible"]) == set(permissions.ROLES), f["key"]


def test_defaults_match_what_each_role_could_already_do():
    reset()
    assert grid()["matrix"] == permissions.default_matrix()
    # The menu each role got before (config/nav.ts) is exactly what the defaults open.
    lm = requests.get(BASE + "/me/permissions", headers=LM).json()
    allowed = {p for p, ok in lm["pages"].items() if ok}
    assert {"/dashboard", "/talent-acquisition", "/pipeline", "/logs", "/culture-quotient", "/interviews",
            "/teams-interviews", "/marketplace", "/referral", "/resignation"} <= allowed, allowed
    assert not {"/jobs", "/candidates", "/crm", "/agents", "/settings", "/organization"} & allowed
    emp = requests.get(BASE + "/me/permissions", headers=EMP).json()
    assert {p for p, ok in emp["pages"].items() if ok} == {
        "/marketplace", "/marketplace/opportunities", "/marketplace/talent", "/referral", "/resignation"}
    assert requests.get(BASE + "/me/permissions", headers=ADMIN).json()["all"] is True
    # Nothing is blocked by default.
    assert not blocked(get("/ta/requisitions", LM))
    assert not blocked(requests.post(BASE + "/ta/requisitions", headers=LM, json={}))
    assert not blocked(get("/jobs", HR))


# ── switching a feature off for a role ───────────────────────────────────────
def test_switching_off_a_role_feature_blocks_the_api():
    reset()
    save_grid({"requisitions.raise": ["hod", "hr"]})          # line managers can no longer raise
    r = requests.post(BASE + "/ta/requisitions", headers=LM, json={})
    assert blocked(r), (r.status_code, r.text)
    assert "turned off for you by an admin" in r.json()["detail"]
    assert blocked(requests.post(BASE + "/ta/requisition-chat", headers=LM, json={}))
    assert not blocked(get("/ta/requisitions", LM)), "seeing requisitions is a separate feature"
    assert not blocked(requests.post(BASE + "/ta/requisitions", headers=HR, json={}))
    me = requests.get(BASE + "/me/permissions", headers=LM).json()
    assert "requisitions.raise" not in me["features"] and me["pages"]["/talent-acquisition/new"] is False


def test_one_person_can_be_given_back_or_have_a_feature_taken():
    reset()
    login_audit.record(T, email="lm.one@jazz.com.pk", role="line_manager", event="login_ok", method="login")
    save_grid({"requisitions.raise": ["hod", "hr"]})
    r = requests.put(BASE + "/admin/people/lm.one@jazz.com.pk/permissions", headers=ADMIN,
                     json={"allow": ["requisitions.raise"], "deny": []})
    assert r.status_code == 200, r.text
    row = next(f for f in r.json()["features"] if f["key"] == "requisitions.raise")
    assert row["state"] == "allow" and row["on"] is True and row["from_role"] is False
    assert not blocked(requests.post(BASE + "/ta/requisitions", headers=LM, json={}))
    assert blocked(requests.post(BASE + "/ta/requisitions", headers=LM2, json={})), "only that person"
    # Take Jobs away from one HR person only.
    requests.put(BASE + "/admin/people/other.hr@jazz.com.pk/permissions", headers=ADMIN,
                 json={"allow": [], "deny": ["jobs"]})
    assert blocked(get("/jobs/job_x", HR2))
    assert not blocked(get("/jobs/job_x", HR))
    bad = requests.put(BASE + "/admin/people/other.hr@jazz.com.pk/permissions", headers=ADMIN,
                       json={"allow": ["jobs"], "deny": ["jobs"]})
    assert bad.status_code == 400


def test_a_line_manager_given_jobs_gets_past_the_scope_gate():
    reset()
    r = get("/jobs", LM)
    assert r.status_code == 403 and "isn't part of your access" in r.json()["detail"], r.text
    requests.put(BASE + "/admin/people/lm.one@jazz.com.pk/permissions", headers=ADMIN,
                 json={"allow": ["jobs"], "deny": []})
    assert get("/jobs", LM).status_code == 200
    assert get("/jobs", LM2).status_code == 403, "the other line manager still can't"
    # Their own team's routes still have the object check (a requisition that isn't theirs).
    assert get("/ta/requisitions/rq_not_theirs", LM).status_code in (403, 404)


EMP2 = token("employee", "second.person@jazz.com.pk")


def test_an_employee_can_be_given_a_staff_feature_and_admins_are_never_blocked():
    reset()
    assert get("/ta/requisitions", EMP).status_code == 403, "not by default"
    requests.put(BASE + "/admin/people/plain.person@jazz.com.pk/permissions", headers=ADMIN,
                 json={"allow": ["jobs", "requisitions.view"], "deny": []})
    me = requests.get(BASE + "/me/permissions", headers=EMP).json()
    assert "jobs" in me["features"] and me["pages"]["/jobs"] is True and me["pages"]["/talent-acquisition"] is True
    assert get("/jobs", EMP).status_code == 200
    assert get("/ta/requisitions", EMP).status_code == 200
    assert get("/ta/requisitions", EMP2).status_code == 403, "only the person it was given to"
    # Only exactly what was given: other staff routes still need a staff sign-in.
    assert get("/candidates", EMP).status_code == 403
    assert get("/admin/people", EMP).status_code == 403
    # Or give it to every employee from the grid.
    save_grid({"logs": ["employee", "hod", "hr", "line_manager"]})
    assert get("/activity-logs", EMP2).status_code == 200
    reset()
    requests.put(BASE + "/admin/people/plain.person@jazz.com.pk/permissions", headers=ADMIN,
                 json={"allow": [], "deny": []})
    assert get("/jobs", EMP).status_code == 403
    # Switch everything off for every role: admins still have it all.
    save_grid({k: [] for k in permissions.FEATURE})
    assert not blocked(get("/jobs", ADMIN))
    assert blocked(get("/ta/requisitions", LM))
    assert blocked(requests.get(BASE + "/me/referrals", headers=EMP))
    reset()
    assert not blocked(requests.get(BASE + "/me/referrals", headers=EMP))


def test_only_admins_see_or_change_permissions():
    for h in (HR, LM, EMP):
        for method, path, body in (("GET", "/admin/permissions", None), ("PUT", "/admin/permissions", {"roles": {}}),
                                   ("POST", "/admin/permissions/reset", None), ("GET", "/admin/people", None),
                                   ("GET", "/admin/people/lm.one@jazz.com.pk", None),
                                   ("PUT", "/admin/people/lm.one@jazz.com.pk/permissions",
                                    {"allow": ["jobs"], "deny": []})):
            r = requests.request(method, BASE + path, headers=h, json=body)
            assert r.status_code in (401, 403), (method, path, r.status_code)
    assert requests.get(BASE + "/admin/permissions").status_code in (401, 403)


def test_unknown_features_and_impossible_roles_are_refused_or_dropped():
    reset()
    r = requests.put(BASE + "/admin/permissions", headers=ADMIN, json={"roles": {"nope": ["hr"]}})
    assert r.status_code == 400
    m = save_grid({"jobs": ["hr", "employee", "nobody"]})["matrix"]
    assert m["jobs"] == ["employee", "hr"], "unknown roles are dropped"


def test_every_change_is_logged_in_words():
    reset()
    save_grid({"requisitions.delete": ["hr"]})
    requests.put(BASE + "/admin/people/lm.two@jazz.com.pk/permissions", headers=ADMIN,
                 json={"allow": [], "deny": ["logs"]})
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, T)]
    msgs = [r["message"] for r in rows]
    assert any("turned off “Delete requisitions” for HOD" in m and "Line manager" in m for m in msgs), msgs
    assert any("Lm Two (lm.two@jazz.com.pk): took away “Logs”" in m for m in msgs), msgs
    assert not any(r["action"] == "page_action" and "/admin/" in str((r.get("meta") or {}).get("path"))
                   for r in rows), "no vague duplicate line for the same change"


def test_people_list():
    reset()
    login_audit.record(T, email="lm.one@jazz.com.pk", role="line_manager", event="login_ok", method="login")
    login_audit.record(T, email="amreen.khan@jazz.com.pk", role="hr", event="login_ok", method="login")
    login_audit.record(T, email="plain.person@jazz.com.pk", role="employee", event="login_ok", method="login")
    requests.put(BASE + "/admin/people/new.joiner@jazz.com.pk/permissions", headers=ADMIN,
                 json={"allow": [], "deny": ["alex"]})
    data = requests.get(BASE + "/admin/people", headers=ADMIN).json()
    by = {p["email"]: p for p in data["people"]}
    assert by["lm.one@jazz.com.pk"]["role"] == "line_manager" and by["lm.one@jazz.com.pk"]["sign_ins"] >= 1
    assert by["amreen.khan@jazz.com.pk"]["is_hrbp"] is True and by["amreen.khan@jazz.com.pk"]["role"] == "hr"
    assert by["plain.person@jazz.com.pk"]["role"] == "employee"
    assert by["new.joiner@jazz.com.pk"]["taken"] == 1, "a person added before they ever signed in"
    d = requests.get(BASE + "/admin/people/lm.one@jazz.com.pk", headers=ADMIN).json()
    assert len(d["features"]) == len(permissions.FEATURES) and d["recent_sign_ins"]
    assert requests.get(BASE + "/admin/people/not-an-email", headers=ADMIN).status_code == 400


# ── the Logs ─────────────────────────────────────────────────────────────────
def _rows(action):
    return [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, T) if r.get("action") == action]


def test_page_opens_and_record_views_are_logged_once_per_half_hour():
    reset()
    before = len(_rows("page_opened"))
    for _ in range(3):
        assert requests.post(BASE + "/me/page-open", headers=LM, json={"path": "/pipeline"}).status_code == 200
    rows = _rows("page_opened")
    assert len(rows) == before + 1 and rows[-1]["message"] == "Opened the Candidate Pipeline"
    requests.post(BASE + "/me/page-open", headers=EMP, json={"path": "/marketplace/opportunities"})
    assert any(r["message"] == "Opened the Opportunities page" and r["actor_role"] == "employee"
               for r in _rows("page_opened"))
    db.put(config.T_CANDIDATES, to_dynamo({"tenant_id": T, "candidate_id": "cand_view", "name": "Sara Khan"}))
    v0 = len(_rows("record_viewed"))
    for _ in range(2):
        get("/candidates/cand_view", HR)
    views = _rows("record_viewed")
    assert len(views) == v0 + 1 and views[-1]["message"] == "Opened Sara Khan's profile", views[-1:]
    feed = house.activity(T, days=1, kind="view", limit=1000)["events"]
    assert feed and all(e["kind"] == "view" for e in feed)


def test_every_sign_in_in_the_range_is_shown():
    for i in range(320):
        login_audit.record(T, email=f"user{i}@jazz.com.pk", role="employee", event="login_ok", method="login")
    feed = house.activity(T, days=1, kind="sign_in", limit=20000)
    assert feed["counts"]["sign_ins"] >= 320, feed["counts"]



def test_ai_calls_are_counted_against_the_signed_in_person():
    """AI monitoring showed most calls as "unknown": only Alex recorded who
    asked. Every signed-in request now does (here: the requisition chat)."""
    from app.infra.llm import provider, usage

    class Fake:
        def small(self, prefix, volatile, max_tokens, **kw):
            usage.add("claude-haiku-5-5", input_tokens=50, output_tokens=5)
            return '{"reply": "ok", "slots": {}, "done": false}'

    saved_load, saved_key = provider._load, config.ANTHROPIC_API_KEY
    provider._load = lambda: Fake()
    config.ANTHROPIC_API_KEY = ""
    try:
        reset()
        requests.post(BASE + "/ta/requisition-chat", headers=HR,
                      json={"messages": [{"role": "user", "content": "I need a data analyst"}], "slots": {}})
        usage.flush()
    finally:
        provider._load, config.ANTHROPIC_API_KEY = saved_load, saved_key
    rows = usage.report(1)["recent"]
    mine = [r for r in rows if r["caller"].startswith("talent_acquisition.chat")]
    assert mine and mine[0]["user"] == "amreen.khan@jazz.com.pk", rows[:3]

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
