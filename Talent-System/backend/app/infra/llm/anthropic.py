"""
Anthropic (Claude) LLM provider — the Messages API at api.anthropic.com.

Implements the same surface as groq.py / bedrock.py (`invoke` + the task
shortcuts) so callers stay provider-agnostic. Selected by LLM_PROVIDER=anthropic.

Uses a direct Anthropic API key (console.anthropic.com), NOT AWS Bedrock. The
stable prefix is sent as the `system` message (Claude supports prompt caching,
but we keep it simple here). JSON-mode is a no-op: our prompts already ask for
JSON and callers run it through extract_json_block.
"""
import logging
import time

import requests

from app.core import config
from app.infra.llm import blocks, usage

log = logging.getLogger("moxiv.anthropic")

API_URL = "https://api.anthropic.com/v1/messages"
ANTHROPIC_VERSION = "2023-06-01"

_session: requests.Session | None = None


def _sess() -> requests.Session:
    global _session
    if _session is None:
        _session = requests.Session()
    return _session


class AnthropicError(RuntimeError):
    pass


def invoke(model_id: str, cached_prefix: str, volatile: str,
           max_tokens: int = 3000, max_retries: int = 3, timeout: float = 90,
           schema: dict | None = None, **_ignored) -> str:
    """Single Messages API call with light retry on rate-limit / 5xx."""
    if not config.ANTHROPIC_API_KEY:
        raise AnthropicError("ANTHROPIC_API_KEY not set")
    headers = {
        "x-api-key": config.ANTHROPIC_API_KEY,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
    }
    if config.ANTHROPIC_WORKSPACE_ID:
        headers["anthropic-workspace-id"] = config.ANTHROPIC_WORKSPACE_ID
    body: dict = {
        "model": model_id,
        "max_tokens": max(64, int(max_tokens)),
        "messages": [{"role": "user", "content": volatile or ""}],
    }
    if cached_prefix:
        # The stable prefix is marked cacheable, so repeats bill at the cache-read
        # price. Below the model's minimum cacheable length (e.g. 4,096 tokens on
        # Haiku 4.5) Claude simply doesn't cache it; nothing breaks.
        # A prefix joined with blocks.CACHE_BREAK becomes one cached block per
        # part, so a shared core stays cached across different add-on parts.
        system = []
        for part in blocks.split(cached_prefix):
            block = {"type": "text", "text": part}
            if config.ANTHROPIC_PROMPT_CACHING:
                block["cache_control"] = {"type": "ephemeral"}
                if config.ANTHROPIC_CACHE_TTL == "1h":
                    block["cache_control"]["ttl"] = "1h"
            system.append(block)
        body["system"] = system
    if schema:
        # Strict structured output: the answer is guaranteed to match the schema,
        # so a malformed reply can't trigger a retry or a silent fallback.
        body["output_config"] = {"format": {"type": "json_schema", "schema": schema}}

    last_exc: Exception | None = None
    for attempt in range(max_retries):
        try:
            r = _sess().post(API_URL, headers=headers, json=body, timeout=timeout)
            if r.status_code == 429 or r.status_code >= 500:
                last_exc = AnthropicError(f"HTTP {r.status_code}: {r.text[:200]}")
                time.sleep(1.5 * (attempt + 1))
                continue
            r.raise_for_status()
            data = r.json()
            u = data.get("usage") or {}
            usage.add(model_id, input_tokens=u.get("input_tokens"), output_tokens=u.get("output_tokens"),
                      cached_tokens=u.get("cache_read_input_tokens"),
                      cache_write_tokens=u.get("cache_creation_input_tokens"))
            parts = data.get("content") or []
            text = "".join(p.get("text", "") for p in parts if p.get("type") == "text").strip()
            if text:
                return text
            last_exc = AnthropicError(f"empty content (stop_reason={data.get('stop_reason')})")
        except requests.RequestException as e:  # noqa: PERF203
            last_exc = e
        if attempt < max_retries - 1:
            time.sleep(1.0 * (attempt + 1))
    raise last_exc or AnthropicError("invoke exhausted retries")


# ── Task shortcuts — same names/defaults as groq.py / bedrock.py ─────────────
def generate_question(cached_prefix: str, volatile: str, max_tokens: int = 2000, schema: dict | None = None) -> str:
    return invoke(config.ANTHROPIC_MODEL_QUESTION, cached_prefix, volatile, max_tokens, schema=schema)


def generate_followup(cached_prefix: str, volatile: str, max_tokens: int = 2000, schema: dict | None = None) -> str:
    return invoke(config.ANTHROPIC_MODEL_FOLLOWUP, cached_prefix, volatile, max_tokens, schema=schema)


def evaluate(cached_prefix: str, volatile: str, max_tokens: int = 24000, schema: dict | None = None) -> str:
    return invoke(config.ANTHROPIC_MODEL_EVALUATION, cached_prefix, volatile, max_tokens, schema=schema)


def parse_cv(cached_prefix: str, volatile: str, max_tokens: int = 2000, schema: dict | None = None) -> str:
    return invoke(config.ANTHROPIC_MODEL_CV_PARSE, cached_prefix, volatile, max_tokens, schema=schema)


def copilot(cached_prefix: str, volatile: str, max_tokens: int = 1500, schema: dict | None = None) -> str:
    return invoke(config.ANTHROPIC_MODEL_COPILOT, cached_prefix, volatile, max_tokens, schema=schema)


def small(cached_prefix: str, volatile: str, max_tokens: int = 1500, schema: dict | None = None) -> str:
    """Fast, cheap tier (Alex, fit scoring, CV parse)."""
    return invoke(config.ANTHROPIC_MODEL_SMALL, cached_prefix, volatile, max_tokens, schema=schema)


def large(cached_prefix: str, volatile: str, max_tokens: int = 4000, schema: dict | None = None) -> str:
    """Strongest tier (evaluation, copilot)."""
    return invoke(config.ANTHROPIC_MODEL_LARGE, cached_prefix, volatile, max_tokens, schema=schema)


def status() -> dict:
    """Cheap health probe for /health — never raises, never leaks the key."""
    if not config.ANTHROPIC_API_KEY:
        return {"configured": False, "reachable": False, "detail": "ANTHROPIC_API_KEY not set"}
    try:
        out = invoke(config.ANTHROPIC_MODEL_SMALL, "", "Reply with the word OK.",
                     max_tokens=16, max_retries=1)
        return {"configured": True, "reachable": True,
                "model": config.ANTHROPIC_MODEL_SMALL, "sample": out[:40]}
    except Exception as e:  # noqa: BLE001
        return {"configured": True, "reachable": False, "detail": str(e)[:200]}
