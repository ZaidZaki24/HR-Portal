"""
Token-saving paths: each must save model calls without losing what the feature does.

  * a CV parsed once is reused by fingerprint (same person, another role)
  * a JD edit merges only the sections the model changed
  * the marketplace match list makes no model call; opening a match does
  * the requisition chat answers a plain reply to its own question without the model
  * Alex sends only the instruction sections a command needs, never fewer tools
  * prompt parts joined with a cache break are cached separately on Claude

No network and no real database: models are stubbed and rows go to a throwaway
SQLite file.

Run:  python tests/test_token_efficiency.py
"""
import json
import os
import sys
import tempfile

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "efficiency_test.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.infra.llm import blocks, provider  # noqa: E402
from app.infra.llm import anthropic as anthropic_llm  # noqa: E402
from app.modules.candidates import resume  # noqa: E402
from app.modules.copilot import service as copilot  # noqa: E402
from app.modules.marketplace import service as market  # noqa: E402
from app.modules.talent_acquisition import chat  # noqa: E402


class Stub:
    """Replace module attributes for one test, counting the calls made."""
    def __init__(self, target, **fns):
        self.target, self.fns, self.saved, self.calls = target, fns, {}, []

    def __enter__(self):
        for name, fn in self.fns.items():
            self.saved[name] = getattr(self.target, name)
            setattr(self.target, name, self._counted(name, fn))
        return self

    def _counted(self, name, fn):
        def wrapper(*a, **k):
            self.calls.append((name, a, k))
            return fn(*a, **k)
        return wrapper

    def __exit__(self, *exc):
        for name, fn in self.saved.items():
            setattr(self.target, name, fn)


# ── CV parse reuse ────────────────────────────────────────────────────────────
CV = "Ayesha Khan\nPython developer at Acme Corp\nBuilt data pipelines in Python and SQL\nBS Computer Science"
PROFILE = {"skills": ["Python", "SQL"], "experience_years": 0, "education": ["BS Computer Science"],
           "projects": [], "certifications": [], "achievements": [], "companies": ["Acme Corp"],
           "employment_gaps": "none", "job_hopping": "none", "technical_domain": "data", "risk_flags": []}
JOB = {"required_skills": ["Python"]}


def test_the_same_cv_is_parsed_once():
    with Stub(provider, parse_cv=lambda *a, **k: json.dumps(PROFILE)) as s:
        first = resume.parse_from_text("t_cv", "c1", JOB, "cv/1.pdf", CV)
        # The same CV again, for another role, with different line breaks.
        second = resume.parse_from_text("t_cv", "c2", JOB, "cv/2.pdf", CV.replace("\n", "  \n "))
    assert len(s.calls) == 1, s.calls
    assert s.calls[0][2].get("schema") is resume.PROFILE_SCHEMA
    assert first["skills"] == second["skills"] == ["Python", "SQL"]
    assert second["candidate_id"] == "c2" and second["cv_key"] == "cv/2.pdf"


def test_a_different_cv_or_tenant_is_parsed_again():
    with Stub(provider, parse_cv=lambda *a, **k: json.dumps(PROFILE)) as s:
        resume.parse_from_text("t_cv2", "c1", JOB, "cv/1.pdf", CV)
        resume.parse_from_text("t_cv2", "c2", JOB, "cv/2.pdf", CV + "\nAlso knows Python testing")
        resume.parse_from_text("t_other", "c3", JOB, "cv/3.pdf", CV)   # tenants never share
    assert len(s.calls) == 3, len(s.calls)


def test_an_empty_parse_is_not_remembered():
    with Stub(provider, parse_cv=lambda *a, **k: "not json") as s:
        resume.parse_from_text("t_cv3", "c1", JOB, "cv/1.pdf", CV)
        resume.parse_from_text("t_cv3", "c2", JOB, "cv/2.pdf", CV)
    assert len(s.calls) == 2   # a failed parse is retried next time, not cached


# ── JD edits return only what changed ────────────────────────────────────────
def test_jd_edit_merges_only_the_changed_sections():
    jd = {"title": "Data Scientist", "grade": "L2", "location": "Lahore", "tagline": "Old",
          "intro": ["Para one."], "what_you_own": ["Models"], "success_looks_like": ["Lift"],
          "strong_fit_if": ["3+ years"], "why_jazz": "Scale.", "apply_by": "", "company": "JazzWorld"}
    req = {"tenant_id": "t_jd", "requisition_id": "rq_1", "jd": dict(jd)}
    reply = json.dumps({"tagline": "New", "what_you_own": ["Models", "Mentoring"], "bogus": "x", "intro": []})
    with Stub(chat.ta, get_requisition=lambda *a: req), Stub(provider, large=lambda *a, **k: reply) as s:
        out = chat.edit_jd("t_jd", "rq_1", "add mentoring and a punchier tagline")
    assert s.calls[0][2].get("schema") is chat.JD_PATCH_SCHEMA
    got = out["jd"]
    assert got["tagline"] == "New" and got["what_you_own"] == ["Models", "Mentoring"]
    assert got["intro"] == ["Para one."], "an empty section must not wipe the original"
    assert "bogus" not in got
    for k in ("title", "grade", "location", "success_looks_like", "strong_fit_if"):
        assert got[k] == jd[k], k
    # The "Why JazzWorld" section is always the approved company copy, verbatim — it is
    # not the AI's to edit, and it must not be repeated inside the intro.
    assert got["why_jazz"] == chat.company_intro.intro_for(req)


def test_jd_edit_that_fails_leaves_the_jd_alone():
    jd = {"title": "Data Scientist", "tagline": "Old"}
    req = {"tenant_id": "t_jd", "requisition_id": "rq_2", "jd": dict(jd)}
    def boom(*a, **k):
        raise RuntimeError("model down")
    with Stub(chat.ta, get_requisition=lambda *a: req), Stub(provider, large=boom):
        out = chat.edit_jd("t_jd", "rq_2", "anything")
    assert out["jd"] == jd


# ── Marketplace: explanation only when a match is opened ─────────────────────
def test_match_list_needs_no_model_but_opening_a_match_does():
    opp = market.create_opportunity("t_mk", {"title": "Data Analyst", "required_skills": "python, sql, tableau"})
    emp = market.upsert_employee("t_mk", {"name": "Hina Shah", "current_title": "Analyst",
                                          "skills": "python, sql, tableau", "aspirations": "data analyst"})
    with Stub(market, _llm_rationale=lambda *a: "AI sentence.") as s:
        res = market.run_match("t_mk", opp["opportunity_id"], with_rationale=True)
        assert s.calls == [], "the list must use the score-based sentence"
        assert res["matches"] and res["matches"][0]["rationale"] != "AI sentence."
        detail = market.match_detail("t_mk", opp["opportunity_id"], emp["employee_id"])
    assert len(s.calls) == 1
    assert "AI sentence." in json.dumps(detail)


# ── Requisition chat: rules first ────────────────────────────────────────────
def _turn(history, slots):
    msgs = [{"role": r, "content": c} for r, c in history]
    with Stub(chat, directory_people=lambda text: ([], [])), \
         Stub(provider, assistant_small=lambda *a, **k: json.dumps({"say": "MODEL", "slots": {}, "ask": ""})) as s:
        out = chat.requisition_chat("t_chat", msgs, slots)
    return out, len(s.calls)


BASE = {"job_title": "Data Scientist", "division": "Technology", "location": "Lahore"}


def test_a_plain_answer_to_the_question_asked_needs_no_model():
    out, calls = _turn([("assistant", "What grade is this role?"), ("user", "l2")], dict(BASE))
    assert calls == 0
    assert out["slots"]["grade"] == "L2"
    assert out["say"] == "Got it. " + chat._QUESTIONS["jobs_to_be_done"]


def test_the_role_brief_needs_no_model():
    slots = {**BASE, "grade": "L2"}
    out, calls = _turn([("assistant", "In a line, what will this role own?"),
                        ("user", "build churn models for jazzcash and put them in production")], slots)
    assert calls == 0
    assert out["slots"]["jobs_to_be_done"].startswith("build churn models")
    # next comes the role's competencies from the skills taxonomy (no model call)
    assert out["ask"]["field"] == "competencies" and "skills framework" in out["say"], out["say"]
    out, calls = _turn([("assistant", out["say"]), ("user", "use these")], out["slots"])
    assert calls == 0
    assert "interview" in out["say"].lower(), "then the interview panel"


def test_the_interview_panel_needs_no_model():
    slots = {**BASE, "grade": "L2", "jobs_to_be_done": "Build models", "comp_status": "confirmed"}
    slots["comp_key"] = chat._comp_key(slots)       # competencies already settled
    ask = "Who will interview candidates for this role? Please share the official email addresses."
    out, calls = _turn([("assistant", ask), ("user", "ali@jazz.com.pk, sara@jazz.com.pk")], dict(slots))
    assert calls == 0 and out["slots"]["interviewers"] == ["ali@jazz.com.pk", "sara@jazz.com.pk"]
    # Confirming the panel leads to the one remaining question — the last date to apply.
    out, calls = _turn([("assistant", out["say"]), ("user", "yes")], out["slots"])
    assert calls == 0 and out["ready"] is False and out["ask"]["field"] == "last_date_to_apply"
    # A plain date answers it without a model call, and the requisition is ready to draft.
    out, calls = _turn([("assistant", out["say"]), ("user", "2026-02-15")], out["slots"])
    assert calls == 0 and out["ready"] is True and out["slots"]["last_date_to_apply"] == "2026-02-15"


def test_corrections_questions_and_new_requests_still_use_the_model():
    cases = [
        ([("assistant", "What grade is this role?"), ("user", "actually make it l3")], dict(BASE)),
        ([("assistant", "What grade is this role?"), ("user", "what grades are there?")], dict(BASE)),
        ([("assistant", "What grade is this role?"), ("user", "lahore")], dict(BASE)),   # not what was asked
        ([("user", "create a requisition for a data scientist in karachi")], {}),
    ]
    for history, slots in cases:
        _, calls = _turn(history, slots)
        assert calls == 1, history[-1][1]


# ── Alex: only the instructions a command needs ──────────────────────────────
def test_alex_router_picks_sections_and_sends_everything_when_unsure():
    ctx = {"path": "/pipeline?job=j1", "history": []}
    pick = copilot._alex_sections
    assert pick("move sara khan to the shortlist", ctx) == ["pipeline"]
    assert pick("create a requisition for a data scientist", {"path": "/dashboard"}) == ["requisitions"]
    assert pick("what does the shortlisting agent do", {"path": "/dashboard"}) == ["pipeline", "portal"]
    assert pick("set the grade to l2", {"path": "/talent-acquisition/new"}) == ["requisitions"]
    every = [name for name, _ in copilot._ALEX_SECTIONS]
    assert pick("hmm okay", {"path": "/dashboard"}) == every
    assert pick("yes", {"path": "/pipeline", "history": [{"u": "move sara", "a": "Which Sara?"}]}) == every


def test_every_alex_prompt_keeps_every_tool():
    for say in ("move sara to shortlist", "raise a req", "what can you do", "hmm"):
        prompt = copilot._alex_prompt(say, {"path": "/dashboard"})
        for tool in copilot._ALEX_TOOLS - {"fill_requisition", "submit_requisition"}:
            assert f'"tool":"{tool}"' in prompt, (say, tool)
        assert prompt.startswith(copilot._ALEX_CORE)
    assert len(copilot._alex_prompt("move sara to shortlist", {})) < len(copilot._ALEX_SYSTEM)


def test_alex_sends_the_routed_prompt():
    with Stub(provider, assistant_small=lambda *a, **k: '{"tool":"navigate","args":{"to":"logs"},"say":"ok"}') as s:
        copilot.alex("t", "move sara khan to shortlist", {"path": "/pipeline"})
    sent = s.calls[0][1][0]
    assert sent == copilot._alex_prompt("move sara khan to shortlist", {"path": "/pipeline"})
    assert copilot._ALEX_REQUISITIONS not in sent and copilot._ALEX_PIPELINE in sent


# ── Separate cache blocks on Claude ──────────────────────────────────────────
def test_cache_break_parts_become_separately_cached_blocks():
    sent = {}

    class Resp:
        status_code, text = 200, ""
        def raise_for_status(self): pass
        def json(self): return {"content": [{"type": "text", "text": "ok"}], "usage": {}}

    class Sess:
        def post(self, url, headers, json, timeout):
            sent.update(json)
            return Resp()

    real_sess, real_key = anthropic_llm._sess, config.ANTHROPIC_API_KEY
    anthropic_llm._sess, config.ANTHROPIC_API_KEY = (lambda: Sess()), "test-key"
    try:
        anthropic_llm.invoke("claude-sonnet-5-5", blocks.CACHE_BREAK.join(["CORE", "PIPELINE"]), "v", 50)
    finally:
        anthropic_llm._sess, config.ANTHROPIC_API_KEY = real_sess, real_key
    assert [b["text"] for b in sent["system"]] == ["CORE", "PIPELINE"]
    assert all(b["cache_control"]["type"] == "ephemeral" for b in sent["system"])
    assert blocks.plain(blocks.CACHE_BREAK.join(["A", "B"])) == "A\n\nB"
    assert len(blocks.split(blocks.CACHE_BREAK.join("ABCDEF"))) == 4


if __name__ == "__main__":
    tests = [(n, f) for n, f in sorted(globals().items())
             if n.startswith("test_") and callable(f)]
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
