"""
Claude through the Anthropic API (api.anthropic.com) — LLM_PROVIDER=anthropic.

Same surface as groq.py and bedrock.py, so switching is a config change. Uses a
direct API key from console.anthropic.com: no AWS account, and none of the
tokens-per-minute ceiling that starves the Groq free tier — there, a full
interview's evaluation prompt left the model a few hundred tokens to answer in,
so every report came back as the conservative fallback.

Model routing follows bedrock.py: the fast model writes the questions, where the
candidate is waiting on it; the strong model makes the hiring decision and reads
the room photos. The stable prefix (system prompt, JD, rubric) is marked for
prompt caching, so the repeated part of every call in an interview bills at a
fraction of the price.
"""
import base64
import logging
import threading
import time

import requests

from app import config
from app.llm import usage

log = logging.getLogger("interview.anthropic")

API_URL = "https://api.anthropic.com/v1/messages"
API_VERSION = "2023-06-01"

# One connection pool per thread: the room-photo review runs in a background
# thread while the candidate's next question is being written, and neither may
# wait on the other's connection.
_local = threading.local()


class AnthropicError(RuntimeError):
    pass


def _sess() -> requests.Session:
    s = getattr(_local, "session", None)
    if s is None:
        s = _local.session = requests.Session()
    return s


def _headers() -> dict:
    if not config.ANTHROPIC_API_KEY:
        raise AnthropicError("ANTHROPIC_API_KEY is not set")
    return {"x-api-key": config.ANTHROPIC_API_KEY, "anthropic-version": API_VERSION,
            "content-type": "application/json"}


def _text_of(payload: dict) -> str:
    """Every text block, joined. Never content[0]: a thinking block can come first."""
    text = "".join(b.get("text", "") for b in payload.get("content") or []
                   if isinstance(b, dict) and b.get("type") == "text").strip()
    if not text:
        raise AnthropicError(f"no text in the response (stop_reason={payload.get('stop_reason')})")
    return text


def _wait(r: requests.Response, attempt: int) -> float:
    try:
        return min(60.0, float(r.headers.get("retry-after") or 0) or 2.0 ** attempt)
    except ValueError:
        return 2.0 ** attempt


def _budget(max_tokens: int) -> int:
    """
    The output budget covers the model's own reasoning as well as the answer.
    The callers' budgets were sized for Groq; on Claude an exercise asked for in
    2,500 tokens ran out mid-thought and came back empty, so the exercise was
    skipped. Only tokens actually produced are billed, so a floor costs nothing.
    """
    return max(config.ANTHROPIC_MIN_OUTPUT, min(int(max_tokens), config.ANTHROPIC_MAX_OUTPUT))


def _post(body: dict, timeout: int, max_retries: int = 4, max_wait: float = 60.0) -> str:
    last = None
    for attempt in range(max_retries):
        started = time.monotonic()
        try:
            # (connect, read): a host that won't connect fails in seconds; the
            # read timeout is per call type (short while a candidate waits).
            r = _sess().post(API_URL, headers=_headers(), json=body, timeout=(10, timeout))
        except requests.RequestException as exc:  # network stall or reset: retry
            last = exc
            log.warning("Anthropic %s: %s after %.0fs — retry %s/%s", body.get("model"),
                        type(exc).__name__, time.monotonic() - started, attempt + 1, max_retries)
            _local.session = None   # drop a pool that may hold a dead connection
            time.sleep(min(max_wait, 2.0 ** attempt))
            continue
        if time.monotonic() - started > 30:
            log.info("Anthropic %s took %.0fs", body.get("model"), time.monotonic() - started)
        if r.status_code == 200:
            payload = r.json()
            usage.record(payload.get("model") or body.get("model"), payload.get("usage"))
            return _text_of(payload)
        # 429 rate limit, 529 overloaded, 5xx: wait and retry. Anything else is
        # a request the API will never accept, so fail at once.
        last = AnthropicError(f"HTTP {r.status_code} on {body.get('model')}: {r.text[:300]}")
        if (r.status_code in (429, 529) or r.status_code >= 500) and attempt < max_retries - 1:
            wait = min(max_wait, _wait(r, attempt))
            log.warning("Anthropic HTTP %s — retry in %.0fs (%s/%s)", r.status_code, wait,
                        attempt + 1, max_retries)
            time.sleep(wait)
            continue
        break
    log.error("Anthropic call failed: %s", last)
    usage.record(body.get("model"), None, ok=False)
    raise last if isinstance(last, Exception) else AnthropicError("call failed")


def invoke(model_id: str, cached_prefix: str, volatile: str, max_tokens: int = 3000,
           timeout: int | None = None, live: bool = False) -> str:
    """One Messages call. The prefix is the cacheable system prompt."""
    body: dict = {
        "model": model_id,
        "max_tokens": _budget(max_tokens),
        "messages": [{"role": "user", "content": volatile or ""}],
    }
    if cached_prefix:
        block = {"type": "text", "text": cached_prefix}
        if config.ANTHROPIC_PROMPT_CACHING:
            block["cache_control"] = {"type": "ephemeral"}
        body["system"] = [block]
    if live:   # a candidate is waiting: fail fast, the interview has a fallback
        return _post(body, timeout or config.ANTHROPIC_LIVE_TIMEOUT,
                     max_retries=config.LIVE_MAX_ATTEMPTS, max_wait=config.LIVE_MAX_RETRY_WAIT)
    return _post(body, timeout or config.ANTHROPIC_TIMEOUT)


# ── Task shortcuts (same names as groq.py / bedrock.py) ────────────────────
def generate_question(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.ANTHROPIC_MODEL_QUESTION, cached_prefix, volatile, max_tokens,
                  timeout=config.ANTHROPIC_LIVE_TIMEOUT, live=True)


def generate_followup(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.ANTHROPIC_MODEL_FOLLOWUP, cached_prefix, volatile, max_tokens,
                  timeout=config.ANTHROPIC_LIVE_TIMEOUT, live=True)


def evaluate(cached_prefix: str, volatile: str, max_tokens: int = 24000) -> str:
    # The report is large (per-answer analysis, CV check, six dimensions,
    # behaviour), so it gets the long timeout. Current Claude models take no
    # temperature setting; consistency comes from the rubric-bound prompt.
    return invoke(config.ANTHROPIC_MODEL_EVALUATION, cached_prefix, volatile, max_tokens,
                  timeout=max(config.ANTHROPIC_TIMEOUT, 600))


def parse_cv(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.ANTHROPIC_MODEL_CV_PARSE, cached_prefix, volatile, max_tokens)


def vision(prompt: str, image_jpeg: bytes, max_tokens: int = 700) -> str:
    """One room photo + one prompt → JSON text."""
    body = {
        "model": config.ANTHROPIC_MODEL_VISION,
        "max_tokens": _budget(max_tokens),
        "messages": [{"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                         "data": base64.b64encode(image_jpeg).decode()}},
            {"type": "text", "text": prompt},
        ]}],
    }
    return _post(body, config.ANTHROPIC_LIVE_TIMEOUT)
