"""
Alex's spoken replies are measured, not assumed (review: "measure the actual
cost and usage of the speech services before writing a notice").

Each ElevenLabs call writes one usage row in characters read aloud, attributed
to the person; the usage report adds a `speech` summary. No price is assumed:
a cost appears only when TTS_PRICE_PER_1K_CHARS is set. No call, no row.

No network: ElevenLabs is stubbed; rows go to a throwaway SQLite file.

Run:  python tests/test_spoken_replies_usage.py
"""
import os
import sys
import tempfile
import traceback
from datetime import datetime, timezone

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "speech_usage.db")
os.environ["LLM_USAGE_ENABLED"] = "true"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import from_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.infra.llm import usage  # noqa: E402
from app.modules.copilot import service as copilot  # noqa: E402


class FakeResponse:
    def __init__(self, status=200, content=b"ID3-mp3-bytes"):
        self.status_code, self.content, self.text = status, content, "" if status == 200 else "quota exceeded"


class FakeRequests:
    def __init__(self):
        self.calls = []
        self.next = FakeResponse()
        self.raise_error = False

    def post(self, url, headers=None, json=None, timeout=None):
        self.calls.append(json)
        if self.raise_error:
            raise ConnectionError("network down")
        return self.next


FAKE = FakeRequests()
copilot.requests = FAKE


def speech_rows():
    usage.flush()
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return [r for r in (from_dynamo(x) for x in db.partition_query(config.T_LLM_USAGE, "usage#" + day))
            if r.get("task") == "tts"]


def reset(key="test-key", price=""):
    FAKE.calls.clear()
    FAKE.next = FakeResponse()
    FAKE.raise_error = False
    config.ELEVENLABS_API_KEY = key
    config.TTS_PRICE_PER_1K_CHARS = price
    usage.set_actor(None)


def test_a_spoken_reply_is_one_row_in_characters_for_that_person():
    reset()
    before = len(speech_rows())
    usage.set_actor("Sara@Jazz.com.pk")
    audio = copilot.tts("  The candidate pipeline shows every applicant by stage.  ")
    assert audio == b"ID3-mp3-bytes"
    rows = speech_rows()
    assert len(rows) == before + 1
    r = rows[-1]
    assert r["characters"] == len("The candidate pipeline shows every applicant by stage.")
    assert r["user"] == "sara@jazz.com.pk" and r["provider"] == "elevenlabs" and r["caller"] == "copilot.tts"
    assert r["model"] == config.ELEVENLABS_MODEL and r["ok"] is True
    assert r["input_tokens"] == 0 and r["output_tokens"] == 0, "voice uses no AI tokens"
    assert r.get("cost_micro_usd") is None, "no price assumed"


def test_what_is_sent_and_counted_is_capped_the_same_way():
    reset()
    copilot.tts("x" * 2000)
    assert len(FAKE.calls[-1]["text"]) == 900 and speech_rows()[-1]["characters"] == 900


def test_no_voice_service_means_no_call_and_no_row():
    reset(key="")
    before = len(speech_rows())
    assert copilot.tts("hello") is None
    assert not FAKE.calls and len(speech_rows()) == before
    reset()
    assert copilot.tts("   ") is None and not FAKE.calls


def test_failures_are_recorded_without_breaking_alex():
    reset()
    FAKE.next = FakeResponse(status=401, content=b"")
    assert copilot.tts("hello there") is None
    assert speech_rows()[-1]["ok"] is False
    FAKE.raise_error = True
    assert copilot.tts("hello again") is None
    r = speech_rows()[-1]
    assert r["ok"] is False and "network down" in r["error"]


def test_a_configured_price_gives_a_cost():
    reset(price="0.30")                      # USD per 1,000 characters
    copilot.tts("y" * 500)
    assert speech_rows()[-1]["cost_micro_usd"] == 150_000  # $0.15
    reset(price="not-a-number")
    copilot.tts("z" * 100)
    assert speech_rows()[-1].get("cost_micro_usd") is None


def test_report_has_a_speech_summary():
    reset()
    rep = usage.report(1)
    sp = rep["speech"]
    rows = speech_rows()
    assert sp["calls"] == len(rows) and sp["characters"] == sum(int(r["characters"]) for r in rows)
    assert sp["failed"] == sum(1 for r in rows if not r["ok"])
    assert sp["users"] >= 1 and sp["priced"] is False and sp["cost_usd"] is None
    reset(price="0.30")
    assert usage.report(1)["speech"]["priced"] is True
    tts_bucket = next(b for b in rep["by_caller"] if b["caller"] == "copilot.tts")
    assert tts_bucket["characters"] == sp["characters"] and tts_bucket["input_tokens"] == 0
    assert all("characters" in c for c in rep["recent"])


def test_usage_off_records_nothing():
    reset()
    config.LLM_USAGE_ENABLED = False
    try:
        before = len(speech_rows())
        copilot.tts("hello")
        assert len(speech_rows()) == before
    finally:
        config.LLM_USAGE_ENABLED = True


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
