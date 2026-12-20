"""
Moxiv AI-interview results are kept in OUR database, and none are dropped.

No network: the Moxiv API is stubbed. Data goes to a throwaway SQLite file.

Run:  python tests/test_moxiv_results.py
"""
import os
import sys
import tempfile

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "moxiv_test.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import from_dynamo, to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.modules.agents import moxiv_poller  # noqa: E402
from app.modules.talent_acquisition import flow, moxiv  # noqa: E402

T = "tenant_demo"
flow.after_ai_result = lambda *a, **k: "next"     # don't run the rest of the pipeline
moxiv.configured = lambda: True

REPORTS = {}


def _report(iid, cid, email, status="COMPLETED", score=82, rec="SHORTLIST"):
    REPORTS[iid] = {
        "summary": {"interview_id": iid, "external_ref": cid, "candidate_name": "Ayesha",
                    "candidate_email": email, "role_title": "AI Engineer", "status": status},
        "result": None if status == "EVAL_FAILED" else {
            "interview_id": iid, "overall_score": score, "recommendation": rec,
            "competency_scores": {"c1": {"score": 80}}, "dimension_scores": {"reasoning": {"score": 75}},
            "per_response": [{"question_number": 1, "score": 80}], "transcript": "Q: ... A: ...",
            "evaluated_at": "2026-11-20T08:00:00Z"},
        "history": [{"question": "Tell me about X", "answer": "Y"}],
        "integrity": {"integrity_score": 95, "flag_level": "LOW"},
        "recording_urls": ["https://moxiv/api/media/expiring"],
        "cv_url": "https://moxiv/api/media/cv-expiring",
        "eval_error": "model timeout" if status == "EVAL_FAILED" else None,
    }
    return {"interview_id": iid, "external_ref": cid, "candidate_email": email, "status": status,
            "overall_score": score, "evaluated_at": "2026-11-20T08:00:00Z" if status != "EVAL_FAILED" else None}


moxiv.report = lambda iid: REPORTS[iid]


def _cand(cid, email, **extra):
    db.put(config.T_CANDIDATES, to_dynamo({"tenant_id": T, "candidate_id": cid, "job_id": "job_1",
                                           "name": cid, "email": email, "status": "AI_INTERVIEW", **extra}))


def _agent(completed=(), failed=(), active=()):
    moxiv.completed_since = lambda since="": list(completed)

    def list_interviews(params=None):
        return list(failed) if (params or {}).get("status") == "EVAL_FAILED" else list(active)
    moxiv.list_interviews = list_interviews
    return moxiv_poller.MoxivPollerAgent({"tenant_id": T, "agent_id": "agent_moxiv", "config": {}})


def _saved(iid):
    return from_dynamo(db.tenant_get(config.T_MOXIV_RESULTS, T, "interview_id", iid))


def _cand_row(cid):
    return from_dynamo(db.tenant_get(config.T_CANDIDATES, T, "candidate_id", cid))


def test_full_result_is_saved_in_our_database():
    _cand("cand_a", "a@x.com", moxiv_interview_id="intv_a")
    _agent(completed=[_report("intv_a", "cand_a", "a@x.com")]).tick()
    row = _saved("intv_a")
    assert row and row["candidate_id"] == "cand_a" and row["matched"] is True
    assert row["overall_score"] == 82 and row["recommendation"] == "SHORTLIST"
    assert row["result"]["per_response"] and row["history"] and row["integrity"]["integrity_score"] == 95
    assert "recording_urls" not in row and "cv_url" not in row        # expiring links not kept
    c = _cand_row("cand_a")
    assert c["moxiv_status"] == "COMPLETED" and c["moxiv_score"] == 82


def test_result_for_a_deleted_candidate_is_kept_not_dropped():
    _agent(completed=[_report("intv_gone", "cand_deleted", "nobody@x.com")]).tick()
    row = _saved("intv_gone")
    assert row and row["matched"] is False and row["candidate_id"] == ""
    assert row["result"]["overall_score"] == 82


def test_result_is_matched_by_interview_id_when_the_ref_is_stale():
    _cand("cand_b", "b@x.com", moxiv_interview_id="intv_b")
    _agent(completed=[_report("intv_b", "cand_old_ref", "b@x.com")]).tick()
    assert _saved("intv_b")["candidate_id"] == "cand_b"
    assert _cand_row("cand_b")["moxiv_status"] == "COMPLETED"


def test_result_is_matched_by_email_of_the_one_invited_candidate():
    _cand("cand_c", "c@x.com", moxiv_status="REGISTERED")
    _agent(completed=[_report("intv_c", "", "C@x.com")]).tick()
    assert _saved("intv_c")["candidate_id"] == "cand_c"
    assert _cand_row("cand_c")["moxiv_interview_id"] == "intv_c"


def test_failed_evaluation_is_caught_without_a_watermark_hit():
    _cand("cand_d", "d@x.com", moxiv_interview_id="intv_d", moxiv_status="EVALUATING")
    _agent(failed=[_report("intv_d", "cand_d", "d@x.com", status="EVAL_FAILED")]).tick()
    assert _cand_row("cand_d")["moxiv_status"] == "EVAL_FAILED"
    assert _saved("intv_d")["eval_error"] == "model timeout"


def test_older_results_are_backfilled_on_reread():
    _cand("cand_e", "e@x.com", moxiv_interview_id="intv_e", moxiv_status="COMPLETED")
    _agent(completed=[_report("intv_e", "cand_e", "e@x.com")]).tick()
    assert _saved("intv_e")["source"] == "backfill"


if __name__ == "__main__":
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
