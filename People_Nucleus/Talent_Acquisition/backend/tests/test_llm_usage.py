"""
LLM usage accounting and answer reuse (app/infra/llm/usage.py via provider.py).

No network and no real database: providers are stubbed and usage rows go to a
throwaway SQLite file.

Run:  python tests/test_llm_usage.py
"""
import os
import sys
import tempfile

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "usage_test.db")
os.environ["LLM_USAGE_ENABLED"] = "true"
os.environ["LLM_REUSE_SECONDS"] = "600"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import from_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.infra.llm import provider, usage  # noqa: E402
from app.infra.llm import anthropic as anthropic_llm  # noqa: E402


# ── a fake provider that reports usage like Groq does ─────────────────────────
class FakeImpl:
    def __init__(self):
        self.calls = 0
        self.responses = []      # per call: list of (input, cached, output) attempts
        self.fail = False

    def _answer(self, prefix, volatile, max_tokens):
        self.calls += 1
        attempts = self.responses.pop(0) if self.responses else [(100, 0, 10)]
        for inp, cached, out in attempts:
            usage.add("openai/gpt-oss-20b", input_tokens=inp, cached_tokens=cached, output_tokens=out)
        if self.fail:
            raise RuntimeError("provider down")
        return f"answer:{volatile}"

    small = large = parse_cv = evaluate = copilot = generate_question = generate_followup = _answer


FAKE = FakeImpl()


def _install():
    FAKE.calls, FAKE.responses, FAKE.fail = 0, [], False
    provider._impl, provider._provider = FAKE, "groq"
    with usage._reuse_lock:
        usage._reuse.clear()


def _from(module: str, fn: str, call: str):
    """A function that lives in `module`, so caller attribution sees a real agent."""
    ns = {"__name__": module, "provider": provider}
    exec(f"def {fn}(p, v):\n    return provider.{call}(p, v, 50)\n", ns)
    return ns[fn]


def _rows():
    usage.flush()
    from datetime import datetime, timezone
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return sorted((from_dynamo(r) for r in db.partition_query(config.T_LLM_USAGE, "usage#" + day)),
                  key=lambda r: r["sk"])


# ── tests ─────────────────────────────────────────────────────────────────────
def test_records_tokens_cost_and_the_calling_agent():
    _install()
    before = len(_rows())
    FAKE.responses = [[(1000, 2000, 100)]]
    out = _from("app.modules.agents.screening", "score", "small")("SYSTEM", "cv-1")
    assert out == "answer:cv-1"
    row = _rows()[before]
    assert row["caller"] == "agents.screening.score" and row["agent"] == "agents"
    assert (row["input_tokens"], row["cached_input_tokens"], row["output_tokens"]) == (1000, 2000, 100)
    assert row["model"] == "openai/gpt-oss-20b" and row["task"] == "small" and row["ok"] is True
    want = (1000 * 0.075 + 2000 * 0.0375 + 100 * 0.30) / 1_000_000   # $0.00018
    assert row["cost_micro_usd"] == round(want * 1_000_000), row["cost_micro_usd"]


def test_retried_attempts_are_all_counted():
    _install()
    before = len(_rows())
    FAKE.responses = [[(500, 0, 0), (500, 0, 80)]]   # truncated, then retried
    _from("app.modules.agents.screening", "score", "large")("SYSTEM", "cv-2")
    row = _rows()[before]
    assert (row["input_tokens"], row["output_tokens"], row["attempts"]) == (1000, 80, 2)


def test_identical_request_is_reused_for_a_deterministic_agent():
    _install()
    before = len(_rows())
    score = _from("app.modules.agents.ats", "_score_rubric", "large")
    first, second = score("RUBRIC+JD", "same cv"), score("RUBRIC+JD", "same cv")
    assert first == second and FAKE.calls == 1, FAKE.calls
    rows = _rows()[before:]
    assert [r["reused"] for r in rows] == [False, True]
    assert rows[1]["model"] == rows[0]["model"] == "openai/gpt-oss-20b"
    assert rows[1]["cost_micro_usd"] == 0 and rows[1]["input_tokens"] == 0


def test_different_input_is_not_reused():
    _install()
    score = _from("app.modules.agents.ats", "_score_rubric", "large")
    score("RUBRIC+JD", "cv A"), score("RUBRIC+JD", "cv B")
    assert FAKE.calls == 2


def test_agents_that_want_a_fresh_answer_are_never_reused():
    _install()
    draft = _from("app.modules.talent_acquisition.service", "_draft_jd", "large")
    draft("JD PROMPT", "same requisition"), draft("JD PROMPT", "same requisition")
    assert FAKE.calls == 2      # "regenerate the JD" must produce a new draft


def test_reuse_expires():
    _install()
    score = _from("app.modules.agents.ats", "_score_rubric", "large")
    score("P", "cv")
    real = usage.time.monotonic
    usage.time.monotonic = lambda: real() + config.LLM_REUSE_SECONDS + 1
    try:
        score("P", "cv")
    finally:
        usage.time.monotonic = real
    assert FAKE.calls == 2


def test_failures_are_recorded_and_still_raised():
    _install()
    before = len(_rows())
    FAKE.fail = True
    try:
        _from("app.modules.agents.screening", "score", "small")("SYSTEM", "boom")
        raise AssertionError("the provider error was swallowed")
    except RuntimeError:
        pass
    row = _rows()[before]
    assert row["ok"] is False and "provider down" in row["error"]


def test_report_ranks_agents_by_cost():
    _install()
    FAKE.responses = [[(10_000, 0, 1_000)], [(100, 0, 10)]]
    _from("app.modules.agents.ats", "_score_rubric", "large")("BIG", "expensive cv")
    _from("app.modules.marketplace.service", "_llm_rationale", "small")("SMALL", "pair")
    rep = provider.usage_report(1)
    callers = [b["caller"] for b in rep["by_caller"]]
    assert callers.index("agents.ats._score_rubric") < callers.index("marketplace.service._llm_rationale")
    assert rep["total"]["calls"] == len(_rows()) and rep["total"]["cost_usd"] > 0


def test_anthropic_marks_the_prefix_cacheable_and_reports_cache_reads():
    sent = {}

    class Resp:
        status_code = 200
        text = ""
        def raise_for_status(self): pass
        def json(self):
            return {"content": [{"type": "text", "text": "ok"}],
                    "usage": {"input_tokens": 40, "output_tokens": 5,
                              "cache_read_input_tokens": 2500, "cache_creation_input_tokens": 0}}

    class Sess:
        def post(self, url, headers, json, timeout):
            sent.update(json)
            return Resp()

    real_sess, real_key = anthropic_llm._sess, config.ANTHROPIC_API_KEY
    anthropic_llm._sess, config.ANTHROPIC_API_KEY = (lambda: Sess()), "test-key"
    try:
        usage.begin()
        assert anthropic_llm.invoke("claude-haiku-4-5-20251001", "STABLE PREFIX", "volatile", 100) == "ok"
        acc = usage.end()
    finally:
        anthropic_llm._sess, config.ANTHROPIC_API_KEY = real_sess, real_key
    assert sent["system"] == [{"type": "text", "text": "STABLE PREFIX", "cache_control": {"type": "ephemeral"}}]
    assert (acc["input"], acc["cached"], acc["output"]) == (40, 2500, 5)
    assert usage.cost_usd(acc["model"], acc) == round((40 * 1.0 + 2500 * 0.10 + 5 * 5.0) / 1_000_000, 6)


def test_alex_falls_back_to_the_quick_model_when_the_first_one_stalls():
    import requests
    calls = []

    def fake_invoke(model, prefix, volatile, max_tokens, max_retries=3, timeout=90, **_):
        calls.append((model, timeout))
        if model == config.ANTHROPIC_MODEL_ALEX:
            raise requests.Timeout("read timed out")
        return "quick answer"

    saved = (anthropic_llm.invoke, config.ALEX_LLM_PROVIDER, config.ANTHROPIC_API_KEY,
             config.ANTHROPIC_MODEL_ALEX, config.ANTHROPIC_MODEL_SMALL)
    anthropic_llm.invoke = fake_invoke
    config.ALEX_LLM_PROVIDER, config.ANTHROPIC_API_KEY = "anthropic", "test-key"
    config.ANTHROPIC_MODEL_ALEX, config.ANTHROPIC_MODEL_SMALL = "claude-sonnet-5-5", "claude-haiku-4-5-20251001"
    _install()
    try:
        out = _from("app.modules.copilot.service", "alex", "assistant_small")("ALEX PROMPT", "go to logs")
    finally:
        (anthropic_llm.invoke, config.ALEX_LLM_PROVIDER, config.ANTHROPIC_API_KEY,
         config.ANTHROPIC_MODEL_ALEX, config.ANTHROPIC_MODEL_SMALL) = saved
    assert out == "quick answer"
    assert calls == [("claude-sonnet-5-5", config.ALEX_FIRST_TRY_SECONDS), ("claude-haiku-4-5-20251001", 90)], calls


def test_alex_commands_and_the_requisition_chat_use_their_own_models():
    used = []
    saved = (anthropic_llm.invoke, config.ALEX_LLM_PROVIDER, config.ANTHROPIC_API_KEY,
             config.ANTHROPIC_MODEL_ALEX, config.ANTHROPIC_MODEL_CHAT)
    anthropic_llm.invoke = lambda model, *a, **k: used.append(model) or "ok"
    config.ALEX_LLM_PROVIDER, config.ANTHROPIC_API_KEY = "anthropic", "test-key"
    config.ANTHROPIC_MODEL_ALEX, config.ANTHROPIC_MODEL_CHAT = "claude-sonnet-5-5", "claude-haiku-4-5-20251001"
    _install()
    try:
        _from("app.modules.copilot.service", "alex", "assistant_small")("ALEX PROMPT", "move sara")
        _from("app.modules.talent_acquisition.chat", "requisition_chat", "assistant_small")("CHAT PROMPT", "l2")
    finally:
        (anthropic_llm.invoke, config.ALEX_LLM_PROVIDER, config.ANTHROPIC_API_KEY,
         config.ANTHROPIC_MODEL_ALEX, config.ANTHROPIC_MODEL_CHAT) = saved
    assert used == ["claude-sonnet-5-5", "claude-haiku-4-5-20251001"], used



def test_moxiv_rows_are_merged_and_everyone_is_labelled():
    usage.flush()
    base = usage.report(1)
    extra = [{"caller": "moxiv.interview.evaluation", "agent": "moxiv", "task": "interview.evaluation",
              "model": "claude-sonnet-5-5", "user": "", "calls": 7, "failed": 1,
              "input_tokens": 70000, "cached_input_tokens": 0, "cache_write_tokens": 0, "output_tokens": 7000,
              "cost_micro_usd": 210000}]
    r = usage.report(1, extra)
    assert r["total"]["calls"] == base["total"]["calls"] + 7, (r["total"], base["total"])
    assert round(r["total"]["cost_usd"] - base["total"]["cost_usd"], 6) == 0.21
    row = next(b for b in r["by_caller"] if b["caller"] == "moxiv.interview.evaluation")
    assert row["calls"] == 7 and row["failed"] == 1 and row["label"] == "AI interviews: scoring"
    who = {b["user"] for b in r["by_user"]}
    assert "Candidates (AI interviews)" in who and "unknown" not in who and "" not in who
    assert all(c.get("caller") != "moxiv.interview.evaluation" for c in r["recent"]), "totals only, not calls"


def test_who_made_a_call_is_never_blank():
    assert usage.who_label({"user": "a@jazz.com.pk"}) == "a@jazz.com.pk"
    assert usage.who_label({"caller": "agents.ats._score_rubric"}) == "Assistants (automatic)"
    assert usage.who_label({"caller": "moxiv.interview.engine"}) == "Candidates (AI interviews)"
    assert usage.who_label({"caller": "talent_acquisition.service._draft_jd"}) == "Not recorded (older calls)"


def test_current_models_are_priced():
    acc = {"input": 1_000_000, "cached": 0, "cache_write": 0, "output": 1_000_000}
    assert usage.cost_usd("claude-haiku-5-5", acc) == 0.60
    assert usage.cost_usd("claude-sonnet-5-5", acc) == 12.0
    assert usage.cost_usd("claude-opus-5-5", acc) == 24.0
    assert usage.cost_usd("claude-sonnet-5", acc) == 12.0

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
