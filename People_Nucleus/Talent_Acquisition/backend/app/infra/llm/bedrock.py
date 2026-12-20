"""
Amazon Bedrock (Claude) wrapper with cost-optimized model routing + prompt
caching. Ported from the v1 call_claude with retry/backoff, extended to:

- route each task to the cheapest capable model (Haiku for generation,
  Sonnet for the hiring decision),
- cache the stable JD/rubric/system prefix so repeated context bills at ~10%.

`cached_prefix` is the text that is identical across many calls (system prompt,
JD, competency rubric). `volatile` is the per-call part (this candidate's
answer / transcript). Only the prefix gets a cache_control breakpoint.
"""
import json
import time
import logging

import boto3
from botocore.config import Config

from app.core import config
from app.infra.llm import blocks, usage

log = logging.getLogger("moxiv.bedrock")

_client = None


def client():
    global _client
    if _client is None:
        _client = boto3.client(
            "bedrock-runtime",
            region_name=config.BEDROCK_REGION,
            # The evaluation is a large structured report (12k tokens on Sonnet) —
            # it can take a few minutes, well past botocore's 60s default, so give
            # it real headroom and one retry for a transient timeout.
            config=Config(read_timeout=300, connect_timeout=10, retries={"max_attempts": 2}),
        )
    return _client


def _is_throttle(exc: Exception) -> bool:
    m = str(exc).lower()
    return any(t in m for t in ("throttl", "too many requests", "rate exceeded",
                                "serviceunavailable", "service unavailable"))


def _text_of(payload: dict) -> str:
    """
    Pull the answer out of a Bedrock response.

    Never index content[0] — the newer Claude models can put a non-text block
    (e.g. thinking) first, and blindly taking the first block raises KeyError,
    which silently sends every evaluation down the conservative fallback path.
    Concatenate every text block instead.
    """
    parts = [b.get("text", "") for b in payload.get("content", [])
             if isinstance(b, dict) and b.get("type") == "text"]
    if not parts:  # no typed text block — fall back to anything carrying text
        parts = [b.get("text", "") for b in payload.get("content", [])
                 if isinstance(b, dict) and b.get("text")]
    text = "".join(parts).strip()
    if not text:
        raise ValueError(f"Bedrock returned no text block: {str(payload)[:300]}")
    return text


def invoke(
    model_id: str,
    cached_prefix: str,
    volatile: str,
    max_tokens: int = 3000,
    max_retries: int = 3,
) -> str:
    """
    Single Claude call. The prefix is marked cacheable; the volatile part is not.
    Returns the concatenated text of the response.
    """
    system = []
    cached_prefix = blocks.plain(cached_prefix)
    if cached_prefix:
        block = {"type": "text", "text": cached_prefix}
        if config.BEDROCK_PROMPT_CACHING:
            block["cache_control"] = {"type": "ephemeral"}
        system.append(block)

    body = {
        "anthropic_version": "bedrock-2023-05-31",
        "max_tokens": max_tokens,
        "system": system,
        "messages": [{"role": "user", "content": [{"type": "text", "text": volatile}]}],
    }

    last_exc = None
    for attempt in range(max_retries):
        try:
            resp = client().invoke_model(modelId=model_id, body=json.dumps(body))
            payload = json.loads(resp["body"].read())
            u = payload.get("usage") or {}
            usage.add(model_id, input_tokens=u.get("input_tokens"), output_tokens=u.get("output_tokens"),
                      cached_tokens=u.get("cache_read_input_tokens"),
                      cache_write_tokens=u.get("cache_creation_input_tokens"))
            return _text_of(payload)
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            if _is_throttle(exc) and attempt < max_retries - 1:
                wait = 2 ** attempt
                log.warning("Bedrock throttled — retry in %ss (%s/%s)", wait, attempt + 1, max_retries)
                time.sleep(wait)
                continue
            log.error("Bedrock invoke failed on %s: %s", model_id, exc)
            raise
    raise last_exc


# Task-specific shortcuts (model chosen in config) ──────────────────────────
# max_tokens covers the model's own reasoning too, not just the JSON we read.
# Too tight and the response truncates mid-object, extract_json_block returns
# None, and the interview silently serves the generic fallback question instead
# of the scenario we built from the candidate's CV.
def generate_question(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.MODEL_FOR_QUESTION, cached_prefix, volatile, max_tokens)


def generate_followup(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.MODEL_FOR_FOLLOWUP, cached_prefix, volatile, max_tokens)


def evaluate(cached_prefix: str, volatile: str, max_tokens: int = 24000) -> str:
    # Sonnet 5 spends output tokens on extended thinking BEFORE it writes the
    # JSON. The report is large (per-question analysis, CV verification, per-
    # dimension narrative, behavioural assessment), so the budget must cover
    # thinking AND the full output — otherwise the model burns the whole budget
    # thinking and returns no text block, and the evaluation falls back.
    return invoke(config.MODEL_FOR_EVALUATION, cached_prefix, volatile, max_tokens)


def parse_cv(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.MODEL_FOR_CV_PARSE, cached_prefix, volatile, max_tokens)


def copilot(cached_prefix: str, volatile: str, max_tokens: int = 1500) -> str:
    return invoke(config.MODEL_FOR_COPILOT, cached_prefix, volatile, max_tokens)


def small(cached_prefix: str, volatile: str, max_tokens: int = 1500) -> str:
    """Fast, cheap model for high-volume low-stakes calls (fit scoring)."""
    return invoke(config.MODEL_HAIKU, cached_prefix, volatile, max_tokens)


def large(cached_prefix: str, volatile: str, max_tokens: int = 4000) -> str:
    """Strongest model, for anything a hiring decision rests on."""
    return invoke(config.MODEL_SONNET, cached_prefix, volatile, max_tokens)
