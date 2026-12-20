"""
A scoring failure must never reject a candidate.

When the AI rubric call fails, or answers without a score for every criterion,
the ATS used to score the gaps as 0, which lands in the LOW band and
auto-rejects ("Not selected") someone nobody assessed. It must report
"review" so the screening agent routes the candidate to a recruiter.

No network and no real database: the résumé reader and the model are stubbed.

Run:  python tests/test_ats_not_scored.py
"""
import json
import os
import sys
import tempfile

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "ats_test.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
os.environ["ATS_SINGLE_CALL"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.modules.agents import ats  # noqa: E402

CAND = {"candidate_id": "cand_1", "resume_key": "tenants/t/careers/_guest/cv_1.pdf"}
JOB = {"job_id": "job_1", "title": "AI Engineer", "required_skills": ["Python"]}
FULL = {k: {"score": 80, "assessment": "ok", "evidence": "built things"} for k, _ in ats.CRITERIA}

ats.resume_mod.extract_text = lambda key: "Python engineer, 5 years building ML services."
ats.resume_mod.parse_from_text = lambda *a, **k: {"skills": ["Python"]}
ats.resume_mod._derive_match = lambda profile, job: {"resume_match": 100}


def _model(answer):
    def large(prefix, volatile, **kw):
        if isinstance(answer, Exception):
            raise answer
        return answer
    ats.llm.large = large


def _rubric(criteria):
    return json.dumps({"criteria": criteria, "matched_skills": ["Python"], "missing_skills": [],
                       "extra_skills": [], "red_flags": [], "summary": "Good fit."})


def test_model_failure_is_not_a_rejection():
    _model(RuntimeError("provider down"))
    card = ats.screen("t", CAND, JOB)
    assert card["status"] == "review", card
    assert card["recommendation"] == "review" and card["score"] is None
    assert "manual review" in card["summary"]


def test_unparseable_answer_is_not_a_rejection():
    _model("sorry, I cannot help with that")
    card = ats.screen("t", CAND, JOB)
    assert card["status"] == "review" and card["recommendation"] == "review"


def test_missing_criterion_is_not_scored_as_zero():
    partial = {k: v for k, v in FULL.items() if k != "experience"}
    _model(_rubric(partial))
    card = ats.screen("t", CAND, JOB)
    assert card["status"] == "review" and card["recommendation"] == "review"


def test_non_numeric_score_is_not_scored():
    bad = {**FULL, "education": {"score": "n/a", "assessment": "", "evidence": ""}}
    _model(_rubric(bad))
    assert ats.screen("t", CAND, JOB)["status"] == "review"


def test_a_complete_answer_is_still_scored_normally():
    _model(_rubric(FULL))
    card = ats.screen("t", CAND, JOB)
    assert card["status"] == "scored" and card["score"] == 80.0
    assert card["recommendation"] == "advance"


def test_a_genuinely_low_score_still_rejects():
    low = {k: {"score": 10, "assessment": "weak", "evidence": "x"} for k, _ in ats.CRITERIA}
    _model(_rubric(low))
    card = ats.screen("t", CAND, JOB)
    assert card["status"] == "scored" and card["recommendation"] == "reject"


def test_zero_is_a_real_score():
    zero = {**FULL, "education": {"score": 0, "assessment": "none", "evidence": "-"}}
    _model(_rubric(zero))
    assert ats.screen("t", CAND, JOB)["status"] == "scored"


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
