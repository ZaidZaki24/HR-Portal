"""
Groq Cloud LLM provider — the OpenAI-compatible chat-completions API.

Implements the exact same surface as bedrock.py (`invoke` + the five task
shortcuts) so `llm.py` can dispatch between them and no caller changes.

Two things about Groq that differ from Bedrock and matter here:

1. NO PROMPT CACHING. Bedrock let us mark the stable JD/rubric prefix cacheable
   so repeated context billed at ~10%. Groq has no equivalent, so `cached_prefix`
   is simply sent as the system message every call. Functionally identical,
   just not discounted.

2. THE gpt-oss MODELS ARE REASONING MODELS. They spend output tokens on private
   chain-of-thought, returned in a separate `reasoning` field, and only then
   write `content`. If the token budget runs out during reasoning you get
   finish_reason="length" with an EMPTY content string — which upstream would
   see as "the model returned nothing" and silently fall back to a generic
   question or a conservative evaluation. So this module detects that case
   explicitly and retries with a larger budget and less reasoning, rather than
   returning empty text.
"""
import json
import logging
import os
import time

import requests

from app import config

log = logging.getLogger("interview.groq")

API_URL = f"{config.GROQ_BASE_URL}/chat/completions"

# Groq sits behind Cloudflare, which rejects the default Python HTTP client
# signature with a 403 "error code: 1010". curl works, urllib does not. A real
# User-Agent is all it takes — without this every call fails and the whole
# product silently falls back to canned questions.
HEADERS = {"User-Agent": "AI-Interview/1.0", "Content-Type": "application/json"}

# One pooled session: TLS handshakes are not free and this is called per answer.
_session: requests.Session | None = None


def _sess() -> requests.Session:
    global _session
    if _session is None:
        _session = requests.Session()
        _session.headers.update(HEADERS)
    return _session

# Per-model output ceilings.
#
# These differ sharply and in opposite directions, which is easy to trip over:
#   gpt-oss-120b   131k context, but this key's tier allows only 8k tokens/min,
#                  and max_completion_tokens counts toward that — so a large
#                  request 413s on rate limit.
#   groq/compound  70k tokens/min, but hard-caps max_completion_tokens at 8192,
#                  so a large request 400s instead.
# Clamping here means a caller can ask for its natural budget and get the
# largest value the model will actually accept, rather than an error.
OUTPUT_CAP = {
    "groq/compound": 8192,
    "groq/compound-mini": 8192,
}
DEFAULT_OUTPUT_CAP = int(os.environ.get("GROQ_DEFAULT_OUTPUT_CAP", "8000"))


def _cap_for(model_id: str) -> int:
    return OUTPUT_CAP.get(model_id, DEFAULT_OUTPUT_CAP)


def _est_tokens(text: str) -> int:
    """
    Rough token count. ~3.5 chars/token for English prose, rounded up.

    Only needs to be conservative, not exact: it exists to keep
    prompt + completion under the tier's per-minute ceiling.
    """
    return int(len(text) / 3.5) + 1


def _tpm_budget(prompt_chars: int, wanted: int, cap: int) -> int:
    """
    Largest completion budget that will not trip the TPM limit.

    Groq bills prompt + max_completion_tokens against tokens-per-minute, so
    asking for a big completion on a big prompt returns HTTP 413 — "request too
    large" — no matter how much context window the model has. Without this the
    truncation-retry below would double the budget straight into a 413, turning
    a recoverable short answer into a hard failure.
    """
    budget = min(wanted, cap)
    if config.GROQ_TPM_LIMIT <= 0:
        return budget
    headroom = config.GROQ_TPM_LIMIT - _est_tokens_from_chars(prompt_chars) - 200
    return max(256, min(budget, headroom))


def _est_tokens_from_chars(n: int) -> int:
    return int(n / 3.5) + 1


# Reasoning effort per task. Generation wants the budget spent on the answer;
# the hiring decision is worth thinking about.
EFFORT = {
    "question": "low",
    "followup": "low",
    "cv_parse": "low",
    "evaluation": "medium",
}


class GroqError(RuntimeError):
    pass


def _post(payload: dict, timeout: int):
    """Returns (status_code, parsed_json_or_None, raw_text)."""
    r = _sess().post(
        API_URL,
        data=json.dumps(payload),
        headers={"Authorization": f"Bearer {config.GROQ_API_KEY}"},
        timeout=timeout,
    )
    try:
        return r.status_code, r.json(), r.text
    except ValueError:
        return r.status_code, None, r.text


def _retry_after(resp_text: str, headers) -> int:
    try:
        return int((headers or {}).get("retry-after", "") or 0)
    except (TypeError, ValueError):
        return 0


def invoke(
    model_id: str,
    cached_prefix: str,
    volatile: str,
    max_tokens: int = 3000,
    max_retries: int = 3,
    effort: str | None = None,
    json_mode: bool = False,
    temperature: float | None = None,
    live: bool = False,
) -> str:
    """
    One Groq chat completion. Returns the assistant's text.

    Signature mirrors bedrock.invoke so the two are interchangeable.
    """
    if not config.GROQ_API_KEY:
        raise GroqError("GROQ_API_KEY is not set")

    messages = []
    if cached_prefix:
        messages.append({"role": "system", "content": cached_prefix})
    messages.append({"role": "user", "content": volatile})

    cap = _cap_for(model_id)
    prompt_chars = len(cached_prefix or "") + len(volatile or "")
    budget = _tpm_budget(prompt_chars, max_tokens, cap)
    if budget < max_tokens:
        log.info("max_completion_tokens %s -> %s (model cap %s, TPM %s, prompt ~%s tok)",
                 max_tokens, budget, cap, config.GROQ_TPM_LIMIT,
                 _est_tokens_from_chars(prompt_chars))
    reasoning = effort or "low"
    last_exc: Exception | None = None
    # A candidate is waiting: short timeout, few attempts, short waits.
    timeout = config.LIVE_TIMEOUT if live else config.GROQ_TIMEOUT
    if live:
        max_retries = min(max_retries, config.LIVE_MAX_ATTEMPTS)
    pause = (lambda w: min(w, config.LIVE_MAX_RETRY_WAIT)) if live else (lambda w: w)

    for attempt in range(max_retries):
        payload = {
            "model": model_id,
            "messages": messages,
            # `max_completion_tokens` is the correct parameter for reasoning
            # models; it bounds reasoning + answer together.
            "max_completion_tokens": budget,
            "temperature": config.GROQ_TEMPERATURE if temperature is None else temperature,
        }
        # Only gpt-oss accepts reasoning_effort; sending it to others 400s.
        if "gpt-oss" in model_id:
            payload["reasoning_effort"] = reasoning

        # Constrained decoding. Every prompt in this product that asks for JSON
        # used to rely on the model choosing to obey — and groq/compound simply
        # did not: given a transcript and "respond ONLY with JSON", it wrote a
        # markdown essay ANSWERING the interview questions instead of scoring
        # them. json_object makes malformed output impossible rather than
        # unlikely, which matters because the caller's fallback on unparseable
        # output is a silent conservative score.
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        try:
            # Evaluation prompts are large and slow; give them real headroom.
            code, data, raw = _post(payload, timeout=timeout)
        except Exception as exc:  # noqa: BLE001 — network/timeout
            last_exc = exc
            if attempt < max_retries - 1:
                wait = pause(2 ** attempt)
                log.warning("Groq call failed (%s) — retry in %ss", exc, wait)
                time.sleep(wait)
                continue
            raise GroqError(f"Groq request failed: {exc}") from exc

        if code != 200 or data is None:
            # JSON mode refuses a response it could not finish. The model was
            # producing correct JSON and simply ran out of budget mid-object, so
            # the fix is a bigger budget, not a different prompt. Without this
            # branch every long evaluation 400s and falls back to a conservative
            # score that looks like a real assessment.
            if (code == 400 and isinstance(data, dict)
                    and (data.get("error") or {}).get("code") == "json_validate_failed"
                    and attempt < max_retries - 1):
                bigger = _tpm_budget(
                    prompt_chars, min(budget * 2, config.GROQ_MAX_COMPLETION_CAP), cap)
                if bigger > budget:
                    log.warning("JSON truncated at %s tokens — retrying with %s",
                                budget, bigger)
                    budget = bigger
                    continue
                # No headroom left: the full response genuinely does not fit
                # this tier. Say so plainly instead of retrying into a 413.
                log.error("JSON truncated at %s and no headroom remains "
                          "(cap=%s tpm=%s, prompt ~%s tok)",
                          budget, cap, config.GROQ_TPM_LIMIT,
                          _est_tokens_from_chars(prompt_chars))
                raise GroqError(
                    f"Evaluation response does not fit this API tier: prompt is "
                    f"~{_est_tokens_from_chars(prompt_chars)} tokens and only {budget} "
                    f"completion tokens fit under the {config.GROQ_TPM_LIMIT}/min limit. "
                    f"Raise the tier or shorten the evaluation schema.")

            # 429 = rate limited, 5xx = transient. Both are worth a retry.
            if (code == 429 or 500 <= code < 600) and attempt < max_retries - 1:
                wait = pause(_retry_after(raw, None) or (2 ** attempt))
                log.warning("Groq %s — retry in %ss (%s/%s)",
                            code, wait, attempt + 1, max_retries)
                time.sleep(wait)
                continue
            log.error("Groq HTTP %s on %s: %s", code, model_id, str(raw)[:300])
            last_exc = GroqError(f"Groq HTTP {code}: {str(raw)[:300]}")
            raise last_exc

        choice = (data.get("choices") or [{}])[0]
        msg = choice.get("message") or {}
        text = (msg.get("content") or "").strip()
        finish = choice.get("finish_reason")

        if text:
            return text

        # Empty content. The model was cut off mid-reasoning, so the budget was
        # too small — raise it and think less, then try again. Returning "" here
        # is what would quietly degrade an interview to fallback questions.
        thought = (msg.get("reasoning") or "")
        if finish == "length" and attempt < max_retries - 1:
            grown = _tpm_budget(
                prompt_chars, min(budget * 2, config.GROQ_MAX_COMPLETION_CAP), cap)
            if grown <= budget:
                # Already at the model cap or the tier's TPM headroom. Doubling
                # would only produce HTTP 413, so fail with something actionable
                # instead of burning retries on a request that cannot succeed.
                log.error("cannot grow budget: at ceiling (budget=%s cap=%s tpm=%s)",
                          budget, cap, config.GROQ_TPM_LIMIT)
                raise GroqError(
                    f"Response truncated at {budget} tokens and the budget cannot be "
                    f"raised: prompt is ~{_est_tokens_from_chars(prompt_chars)} tokens "
                    f"against a {config.GROQ_TPM_LIMIT} tokens/min limit. Shorten the "
                    f"prompt or raise the API tier.")
            budget = grown
            reasoning = "low"
            log.warning("only reasoning returned (%s chars) — retrying with %s tokens",
                        len(thought), budget)
            continue

        last_exc = GroqError(
            f"Groq returned no content (finish={finish}, "
            f"reasoning={len(thought)} chars)")
        if attempt < max_retries - 1:
            continue
        raise last_exc

    raise last_exc or GroqError("Groq invoke exhausted retries")


# ── Task shortcuts — same names/defaults as bedrock.py ─────────────────────
def generate_question(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.GROQ_MODEL_QUESTION, cached_prefix, volatile,
                  max_tokens, effort=EFFORT["question"], json_mode=True, live=True)


def generate_followup(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.GROQ_MODEL_FOLLOWUP, cached_prefix, volatile,
                  max_tokens, effort=EFFORT["followup"], json_mode=True, live=True)


def evaluate(cached_prefix: str, volatile: str, max_tokens: int = 24000) -> str:
    # Callers pass Bedrock-era budgets (24k). On this tier the request total must
    # stay under 8k tokens/min, so cap it here rather than 413 on every call.
    return invoke(config.GROQ_MODEL_EVALUATION, cached_prefix, volatile,
                  min(max_tokens, config.GROQ_EVAL_MAX_TOKENS),
                  effort=EFFORT["evaluation"], json_mode=True,
                  temperature=config.GROQ_EVAL_TEMPERATURE)


def parse_cv(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return invoke(config.GROQ_MODEL_CV_PARSE, cached_prefix, volatile,
                  max_tokens, effort=EFFORT["cv_parse"], json_mode=True)


def _wait_seconds(headers) -> float:
    """How long Groq asks us to wait: retry-after, else the token-window reset ("43.6s", "1m2s")."""
    try:
        return float(headers.get("retry-after") or 0) or _duration(headers.get("x-ratelimit-reset-tokens", ""))
    except (TypeError, ValueError):
        return 0.0


def _duration(text: str) -> float:
    import re
    total = 0.0
    for num, unit in re.findall(r"([\d.]+)(ms|m|s)", text or ""):
        total += float(num) / 1000 if unit == "ms" else float(num) * (60 if unit == "m" else 1)
    return total


def vision(prompt: str, image_jpeg: bytes, max_tokens: int = 700) -> str:
    """
    One image + one prompt → JSON text. The free tier allows only a few photos
    a minute, so a 429 waits for the window Groq names (up to a minute) rather
    than failing the review.
    """
    import base64
    if not config.GROQ_API_KEY:
        raise GroqError("GROQ_API_KEY is not set")
    payload = {
        "model": config.GROQ_MODEL_VISION,
        "max_completion_tokens": max_tokens,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {
                "url": "data:image/jpeg;base64," + base64.b64encode(image_jpeg).decode()}},
        ]}],
    }
    for attempt in range(5):
        r = _sess().post(API_URL, data=json.dumps(payload),
                         headers={"Authorization": f"Bearer {config.GROQ_API_KEY}"},
                         timeout=config.GROQ_TIMEOUT)
        if r.status_code == 200:
            return ((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        if (r.status_code == 429 or r.status_code >= 500) and attempt < 4:
            wait = min(65.0, max(2.0, _wait_seconds(r.headers) + 1))
            log.info("vision: HTTP %s — waiting %.0fs", r.status_code, wait)
            time.sleep(wait)
            continue
        raise GroqError(f"Groq vision HTTP {r.status_code}: {r.text[:300]}")
    raise GroqError("Groq vision exhausted retries")
