"""
The Nucleus House (Admin Console): agent health in plain words and one
timeline of everything that happened.

Covers the review's check: one task succeeds and another fails, and a
non-technical reader can tell which needs attention and what to do. Also: an
agent is "available" while a task failed (both facts shown); an unreachable
service makes it Unavailable and names who resolves it; switched-off and
stalled agents; raw errors only under `technical`; the timeline merges people,
agents and sign-ins with working filters; the new routes are logged; and the
endpoints are admin only.

No network; a throwaway SQLite file.

Run:  python tests/test_nucleus_house.py
"""
import os
import sys
import tempfile
import time
import traceback
from datetime import datetime, timedelta, timezone

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "house.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config, login_audit  # noqa: E402
from app.core.utils import from_dynamo, to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.modules.activity import house, service as activity  # noqa: E402
from app.modules.agents import store  # noqa: E402

T = "tenant_house"
ME = {"role": "recruiter", "email": "ayesha@jazz.com.pk", "name": "Ayesha Malik", "tenant_id": T}


def setup():
    store.ensure_defaults(T)
    for a in store.list_agents(T):
        store.record_run(T, a["agent_id"], {}, 120, {})      # everyone checked in just now
    # The reviewers' scenario on the Interview assistant: one invite sent, one failed.
    sid = "agent_screening_ranking"
    store.log_activity(T, sid, "invited", "Invited Omar Farooq to the AI interview.", level="success",
                       entity={"type": "candidate", "id": "c_omar", "label": "Omar Farooq"})
    store.log_activity(T, sid, "warning", "Invite email to Sara Khan failed: SMTP 550 5.1.1 recipient rejected",
                       level="warning", entity={"type": "candidate", "id": "c_sara", "label": "Sara Khan"})
    # CQ checker can't reach the provider on its latest run.
    for _ in range(3):
        store.log_activity(T, "agent_cq_poller", "error",
                           "Could not reach Culture Quotient: ConnectTimeout cq.example:443", level="error")
    # Shortlisting: a clean success.
    store.log_activity(T, "agent_shortlist", "shortlisted", "Moved 4 applicants to the Shortlist for AI Engineer.",
                       level="success")
    # Career pathing switched off.
    store.set_enabled(T, "agent_career_pathing", False)
    # Skills assistant stalled: last checked 3 hours ago.
    a = store.get_agent(T, "agent_skills_inference")
    old = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
    a["last_heartbeat_at"] = old
    a["last_run_at"] = old
    store.save_agent(a)
    # People's actions and a sign-in.
    activity.record_for(ME, T, "candidate_moved", "Moved Sara Khan to Shortlist",
                        candidate={"candidate_id": "c_sara", "name": "Sara Khan"})
    activity.record_for(ME, T, "referral_submitted", "Referred someone for a job")
    login_audit.record(T, email="ayesha@jazz.com.pk", role="recruiter", event="login_ok", method="hr")
    login_audit.record(T, email="who@jazz.com.pk", role="", event="login_failed", method="hr")


def agent(h, kind):
    return next(a for a in h["agents"] if a["kind"] == kind)


def test_available_while_a_task_failed_shows_both_facts():
    h = house.house(T)
    a = agent(h, "screening_ranking")
    assert a["status"] == "needs_attention" and a["available"] is True
    assert a["status_sentence"] == "Available. One invitation failed to send."
    p = a["problems"][0]
    assert p["what_happened"] == "The AI interview invitation to Sara Khan didn't send."
    assert "re-send the invitation" in p["what_to_do"] and p["who_label"] == "TA team"
    assert p["action"] == {"label": "Open Sara Khan", "href": "/candidates/c_sara"}
    assert "SMTP" not in p["what_happened"] + p["what_to_do"] + p["what_it_affects"]
    assert "SMTP 550" in p["technical"]["message"] and p["technical"]["reference"].startswith("ERR-")
    assert a["last_completed_task"]["summary"].startswith("Invited Omar Farooq")


def test_attention_list_names_the_task_and_next_step():
    h = house.house(T)
    sara = [p for p in h["attention"] if "Sara Khan" in p["what_happened"]]
    assert len(sara) == 1 and sara[0]["agent"] == "Screening assistant" and sara[0]["room"] == "pipeline"
    assert h["attention"][0]["severity"] == "blocking", "blocking problems first"


def test_unreachable_service_is_unavailable_and_names_who():
    a = agent(house.house(T), "cq_poller")
    assert a["status"] == "unavailable" and a["available"] is False
    assert a["status_sentence"] == "Can't reach Culture Quotient."
    p = a["problems"][0]
    assert p["who_label"] == "Culture Quotient provider" and "Nothing is lost" in p["what_it_affects"]
    assert p["occurrences"] == 3 and "3 times" in p["what_happened"]


def test_switched_off_stalled_and_ready():
    h = house.house(T)
    off = agent(h, "career_pathing")
    assert off["status"] == "unavailable" and off["status_sentence"] == "Switched off by an admin."
    stale = agent(h, "skills_inference")
    assert stale["status"] == "unavailable" and stale["status_sentence"].startswith("Hasn't checked for work since")
    assert stale["problems"][0]["who_label"] == "IT support"
    ok = agent(h, "shortlist")
    assert ok["status"] == "ready" and ok["status_sentence"] == "Available. Everything it did last worked."
    s = h["summary"]
    assert s["total"] == 12 and sum(s[k] for k in ("ready", "working", "needs_attention", "unavailable")) == 12


def test_rooms_cover_every_area_and_agent():
    h = house.house(T)
    areas = [a for r in h["rooms"] for a in r["areas"]]
    assert sorted(areas) == sorted(house.AREA_LABELS) and len(areas) == 12
    placed = [i for r in h["rooms"] for i in r["agents"]]
    assert sorted(placed) == sorted(a["id"] for a in h["agents"])
    pipeline = next(r for r in h["rooms"] if r["key"] == "pipeline")
    assert pipeline["status"] == "needs_attention" and pipeline["last_24h"]["people"] >= 1
    assert next(r for r in h["rooms"] if r["key"] == "cq")["status"] == "unavailable"


def test_timeline_merges_people_agents_and_sign_ins():
    out = house.activity(T)
    src = {e["source"] for e in out["events"]}
    assert {"person", "agent"} <= src
    areas = {e["area"] for e in out["events"]}
    assert {"pipeline", "referrals", "admin_access", "culture_quotient"} <= areas
    failed = [e for e in out["events"] if e["outcome"] == "failed"]
    assert failed and all(e.get("problem") for e in failed)
    sara = next(e for e in out["events"] if e["source"] == "agent" and "Sara Khan" in e["message"])
    assert sara["outcome"] == "failed" and "SMTP" not in sara["message"] and "SMTP" in sara["technical"]["message"]
    assert out["events"] == sorted(out["events"], key=lambda e: e["at"], reverse=True)


def test_timeline_filters():
    assert all(e["source"] == "person" for e in house.activity(T, source="person")["events"])
    assert all(e["area"] == "referrals" for e in house.activity(T, area="referrals")["events"])
    assert all(e["room"] == "cq" for e in house.activity(T, room="cq")["events"])
    f = house.activity(T, outcome="failed")
    assert f["counts"]["failed"] == f["counts"]["total"] > 0
    assert all("Sara" in (e["message"] + str((e.get("subject") or {}).get("label")))
               for e in house.activity(T, q="sara")["events"])
    assert all(e["actor"].get("agent_id") == "agent_cq_poller"
               for e in house.activity(T, agent="agent_cq_poller")["events"])
    assert "Ayesha Malik" in house.activity(T)["actors"]


def test_new_routes_are_logged_including_employees():
    emp = {"role": "employee", "email": "ali@jazz.com.pk", "name": "Ali Raza", "tenant_id": T}
    assert activity.PERSON_LOGGED.match("/me/resignation")
    assert not activity.PERSON_LOGGED.match("/ta/candidates/x/pipeline-stage")
    activity.record_from_request(emp, "POST", "/me/resignation")
    activity.record_from_request(ME, "DELETE", "/tenant/users/u_1")
    activity.record_from_request(ME, "POST", "/agents/agent_shortlist/run-now")
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, T)]
    acts = {r["action"]: r for r in rows}
    assert acts["resignation_submitted"]["actor_name"] == "Ali Raza"
    assert "access_removed" in acts and "agent_run_now" in acts
    areas = {e["action"]: e["area"] for e in house.activity(T)["events"]}
    assert areas["resignation_submitted"] == "resignations" and areas["access_removed"] == "admin_access"


def test_busy_agent_says_what_it_is_doing():
    aid = "agent_shortlist"
    time.sleep(1.1)   # timestamps are per second: keep setup's events before this run
    store.mark_running(T, aid)
    store.log_activity(T, aid, "shortlisted", "Ranking 40 applicants for Data Analyst.", level="info")
    try:
        a = agent(house.house(T), "shortlist")
        assert a["status"] == "working" and a["busy"] is True
        assert a["current_task"]["task"] == "Picking each job's shortlist"
        assert a["current_task"]["step"] == "Ranking 40 applicants for Data Analyst."
        assert a["status_sentence"].startswith("Busy now: picking each job's shortlist.")
        free = [x for x in house.house(T)["agents"] if not x["busy"]]
        assert free and all(x["current_task"] is None for x in free)
    finally:
        store.record_run(T, aid, {"shortlisted": 4}, 900, {})


def test_stuck_run_is_flagged_not_shown_as_busy():
    aid = "agent_job_posting"
    a = store.get_agent(T, aid)
    a["status"] = "RUNNING"
    a["run_started_at"] = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    store.save_agent(a)
    try:
        h = agent(house.house(T), "job_posting")
        assert h["busy"] is False and h["status"] == "needs_attention"
        assert h["problems"][0]["category"] == "stuck" and h["problems"][0]["who_label"] == "IT support"
    finally:
        store.record_run(T, aid, {}, 100, {})


def test_agent_detail_explains_how_it_works():
    h = house.house(T)
    for a in h["agents"]:
        g = a["guide"]
        assert g["task"] and g["trigger"] and len(g["steps"]) >= 3 and g["needs"] and g["changes"], a["kind"]
        assert a["area_label"] and "lifetime" in a and isinstance(a["recent"], list)
    s = agent(h, "shortlist")
    assert s["last_run"]["result"] == "It shortlisted 4 candidates."
    assert s["next_run_at"] and s["last_run"]["took_seconds"] == 0.9
    off = agent(h, "career_pathing")
    assert off["next_run_at"] is None


def test_every_change_is_logged_with_who_did_it():
    lm = {"role": "line_manager", "email": "lm@jazz.com.pk", "name": "Laila Manager", "tenant_id": T}
    hod = {"role": "hod", "email": "hod@jazz.com.pk", "name": "Hamid Head", "tenant_id": T}
    emp = {"role": "employee", "email": "emp@jazz.com.pk", "name": "Eman Employee", "tenant_id": T}
    hr = {"role": "hr", "email": "hrbp@jazz.com.pk", "name": "Hina HRBP", "tenant_id": T}
    before = len(list(db.tenant_query(config.T_ACTIVITY_LOGS, T)))
    activity.record_from_request(lm, "PUT", "/jobs/j_1")
    activity.record_from_request(hod, "PATCH", "/ta/cq/question-bank/q_1")
    activity.record_from_request(emp, "POST", "/marketplace/employees")
    activity.record_from_request(hr, "POST", "/ta/requisitions/r_1/something-new")
    for path in ("/auth/login", "/me/referral/resume-url", "/copilot/alex", "/ta/requisitions",
                 "/ta/requisition-chat", "/interview/answer"):
        activity.record_from_request(hr, "POST", path)
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, T)]
    assert len(rows) - before == 4, [r["action"] for r in rows]
    ev = {e["action"]: e for e in house.activity(T)["events"]}
    assert ev["job_edited"]["area"] == "jobs_postings" and ev["job_edited"]["actor"]["role"] == "line_manager"
    assert ev["cq_question_edited"]["area"] == "culture_quotient" and ev["cq_question_edited"]["actor"]["role_label"] == "HOD"
    assert ev["employee_profile"]["room"] == "marketplace" and ev["employee_profile"]["actor"]["role"] == "employee"
    assert ev["page_action"]["area"] == "requisitions" and ev["page_action"]["actor"]["role_label"] == "HR / HRBP"
    assert ev["page_action"]["message"] == "Made a change in Requisitions"
    lms = house.activity(T, role="line_manager")["events"]
    assert lms and all(e["actor"]["role"] == "line_manager" for e in lms)
    roles = {g["role"] for g in house.house(T)["people"]["by_role"]}
    assert {"line_manager", "hod", "employee", "hr"} <= roles


def test_repeated_failures_are_one_line_with_a_count():
    for _ in range(5):
        store.log_activity(T, "agent_moxiv_poller", "unmatched",
                           "Result for an unknown email (ghost@jazz.com.pk); no candidate.", level="warning")
    evs = [e for e in house.activity(T, agent="agent_moxiv_poller")["events"] if e["action"] == "unmatched"]
    assert len(evs) == 1 and evs[0]["repeats"] == 5 and evs[0]["outcome"] == "failed"


def test_bell_shows_plain_words_once_with_a_link():
    for _ in range(4):
        store.log_activity(T, "agent_moxiv_poller", "unmatched",
                           "Moxiv result intv_ee87189bac62 (moxiv-live-test@nucleus-qa.invalid) has no candidate.",
                           level="warning")
    items = house.notifications(T, 15)
    assert items and all(i["href"] and i["who"] and i["title"] for i in items)
    assert not any("agent_" in i["who"] or "_poller" in i["who"] for i in items), "plain assistant names only"
    unmatched = [i for i in items if "moxiv-live-test" in i["title"]]
    assert len(unmatched) == 1 and unmatched[0]["repeats"] >= 4
    assert "intv_" not in unmatched[0]["title"] and unmatched[0]["what_to_do"]
    assert unmatched[0]["who"] == "AI interview results checker"


def test_endpoints_are_admin_only():
    from app.core import auth
    from app.modules.activity import router
    for path in ("/admin/house", "/admin/activity"):
        route = next(r for r in router.router.routes if getattr(r, "path", "") == path)
        deps = [d.call for d in route.dependant.dependencies]
        assert auth.current_super_admin in deps, path


if __name__ == "__main__":
    setup()
    _ = to_dynamo  # imported for parity with other tests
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
