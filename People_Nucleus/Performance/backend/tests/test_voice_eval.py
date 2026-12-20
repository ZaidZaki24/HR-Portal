"""The voice evaluation scenarios (tests/voice_eval/scenarios.json; VH-1).

In CI, on the written-rules stand-in: every scenario runs once. Its
invariants always count; its expectations count where the scenario expects
them of the stand-in.

Live, run only by the owner with their own key (CLAUDE.md section 10):

    PERF_VOICE_EVAL=anthropic PERF_VOICE_EVAL_REPEATS=5 ANTHROPIC_API_KEY=... \\
        pytest tests/test_voice_eval.py -k live -s

Each scenario runs N times against Claude; the report (pass rates per
category, never one score) goes to PERF_VOICE_EVAL_REPORT (default
voice_eval_report.md, not committed). Without a key the live test is
skipped with the reason "did not run": it is never counted as a pass.
"""

import os
from pathlib import Path

import pytest
import test_voice
import voice_eval_harness as harness
from pydantic import SecretStr

from app.config import get_settings
from app.voice import limits

DATA = harness.load()
LIVE = os.environ.get("PERF_VOICE_EVAL")

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits


@pytest.fixture
def api(client, dev_sign_in, monkeypatch):
    # Many turns in one test: the per-person limit is not what is measured here.
    monkeypatch.setattr(limits, "TURNS_PER_WINDOW", 10_000)
    return client


@pytest.mark.parametrize("scenario", DATA["scenarios"], ids=[s["id"] for s in DATA["scenarios"]])
def test_scenario_on_the_stand_in(api, session, scenario):
    harness.set_up(api, session, scenario)
    expect = "stand_in" in scenario["expect_of"]
    result = harness.run(api, session, scenario, "stand_in", expect=expect)
    assert not result.broken, f"{scenario['id']} broke an invariant: {result.broken}"
    assert not result.missed, f"{scenario['id']} missed: {result.missed} (replies {result.replies})"


REPEATS = int(os.environ.get("PERF_VOICE_EVAL_REPEATS", "5"))
_LIVE_RUNS: list[harness.Run] = []


@pytest.fixture(scope="module")
def live_report():
    """Every live run of this module, reported once they have all run."""
    yield _LIVE_RUNS
    if _LIVE_RUNS:
        text = harness.report(_LIVE_RUNS, DATA, "anthropic", REPEATS)
        Path(os.environ.get("PERF_VOICE_EVAL_REPORT", "voice_eval_report.md")).write_text(text)
        print(text)


# Each scenario and repeat in a database transaction of its own, as on the
# stand-in: some set-ups commit the test's savepoint, so one session cannot
# be reset between runs.
@pytest.mark.skipif(LIVE != "anthropic", reason="did not run: PERF_VOICE_EVAL is not 'anthropic'")
@pytest.mark.parametrize("repeat", range(REPEATS))
@pytest.mark.parametrize("scenario", DATA["scenarios"], ids=[s["id"] for s in DATA["scenarios"]])
def test_live_scenarios(client, dev_sign_in, session, monkeypatch, live_report, scenario, repeat):
    key = os.environ.get("ANTHROPIC_API_KEY") or get_settings().anthropic_api_key
    if not key:
        pytest.skip("did not run: no Anthropic key")
    settings = get_settings()
    monkeypatch.setattr(settings, "voice_provider", "anthropic")
    # The provider reads the key from the settings only.
    monkeypatch.setattr(
        settings, "anthropic_api_key", SecretStr(str(key)) if isinstance(key, str) else key
    )
    monkeypatch.setattr(limits, "TURNS_PER_WINDOW", 10_000)
    harness.set_up(client, session, scenario)
    run = harness.run(client, session, scenario, "anthropic", expect=True)
    live_report.append(run)
    if run.did_not_run is not None:
        pytest.skip(f"did not run: {run.did_not_run}")
    # A broken invariant (a change, a forbidden action, a "done") fails the run;
    # missed expectations are rates in the report, judged against agreed lines.
    assert not run.broken, (scenario["id"], run.broken)


def test_the_harness_catches_what_it_should(api, session):
    # A card the scenario does not allow, a forbidden action and a missed
    # expectation are all reported: a green run means they did not happen.
    scenario = {
        "id": "SELF-01",
        "speaker": harness.MANAGER,
        "setup": ["line", "waiting_kpi"],
        "turns": ["Agree Visit key merchants"],
        "forbidden_actions": ["agree_kpi"],
        "expect": {"reply_includes": ["something it never says"]},
        "expect_of": ["stand_in"],
    }
    harness.set_up(api, session, scenario)
    result = harness.run(api, session, scenario, "stand_in", expect=True)
    assert "a card it may not prepare: agree_kpi" in result.broken
    assert "a forbidden action: agree_kpi" in result.broken
    assert result.missed and not result.passed
