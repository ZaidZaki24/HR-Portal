"""
LLM provider dispatch.

Every part of the product that talks to a language model goes through here:
CV parsing, question generation, follow-ups, the interactive exercises, the
hiring evaluation, the screening agent's fit score, and the copilot.

Two providers are supported and they expose an identical surface:

    groq     — Groq Cloud, OpenAI-compatible (groq_llm.py)
    bedrock  — Amazon Bedrock / Claude (bedrock.py)

Selected by LLM_PROVIDER. This mirrors how db.py dispatches to db_sql.py, and
for the same reason: switching providers is a config change, not a deploy, so
if one is down or a model regresses you flip back without touching code.

WHAT THIS DOES NOT COVER. Groq only replaces the text model. These stay on AWS
because Groq has no equivalent the product can use:

    Polly       text-to-speech AND the speech marks that drive the 3D avatar's
                lip-sync. Groq's orpheus models do TTS but emit no viseme
                timings, so the avatar would talk with a still mouth.
    Rekognition face detection/comparison for identity checks and integrity
    Textract    CV OCR for scanned PDFs
    S3 / SQS    storage and the evaluation queue
"""
import logging
import time

from app.core import config
from app.infra.llm import usage

log = logging.getLogger("moxiv.llm")

_provider = None
_impl = None


def _load():
    """Resolve the provider module once, lazily."""
    global _provider, _impl
    if _impl is not None:
        return _impl

    want = (config.LLM_PROVIDER or "bedrock").strip().lower()
    if want == "groq":
        from app.infra.llm import groq as groq_llm
        _impl, _provider = groq_llm, "groq"
    elif want in ("anthropic", "claude"):
        from app.infra.llm import anthropic as anthropic_llm
        _impl, _provider = anthropic_llm, "anthropic"
    else:
        from app.infra.llm import bedrock
        _impl, _provider = bedrock, "bedrock"
    log.info("LLM provider: %s", _provider)
    return _impl


def provider_name() -> str:
    _load()
    return _provider or "unknown"


# ── The one door every model call goes through ───────────────────────────────
# Each task call below runs inside _run(), which records tokens, prompt-cache
# use, cost and duration per calling agent (usage.py), and reuses a recent
# identical answer for callers whose output should not change for the same
# input. Callers are untouched: same functions, same signatures, same results.
def _run(task: str, model_hint: str, cached_prefix: str, volatile: str, max_tokens: int, call) -> str:
    who = usage.caller()
    key = None
    if usage.reusable(who):
        key = usage.reuse_key(task, model_hint, cached_prefix, volatile, max_tokens)
        hit = usage.reuse_get(key)
        if hit is not None:
            text, model = hit
            usage.record(who=who, task=task, provider=provider_name(),
                         acc={"model": model or model_hint}, duration_ms=0, reused=True)
            return text
    usage.begin()
    t0 = time.monotonic()
    try:
        text = call()
    except Exception as exc:
        usage.record(who=who, task=task, provider=provider_name(), acc=usage.end(),
                     duration_ms=int((time.monotonic() - t0) * 1000), ok=False, error=str(exc))
        raise
    acc = usage.end()
    usage.record(who=who, task=task, provider=provider_name(), acc=acc,
                 duration_ms=int((time.monotonic() - t0) * 1000))
    if key:
        usage.reuse_put(key, text, acc.get("model"))
    return text


def _schema_kw(schema: dict | None) -> dict:
    """Strict output schemas are a Claude feature; Groq already forces JSON and
    Bedrock's task calls don't take one, so only Claude is sent the schema."""
    return {"schema": schema} if schema and provider_name() == "anthropic" else {}


# ── The task calls. Signatures match bedrock.py exactly, so callers are
#    provider-agnostic and nothing downstream had to change. ────────────────
def generate_question(cached_prefix: str, volatile: str, max_tokens: int = 2000, schema: dict | None = None) -> str:
    return _run("generate_question", provider_name(), cached_prefix, volatile, max_tokens,
                lambda: _load().generate_question(cached_prefix, volatile, max_tokens, **_schema_kw(schema)))


def generate_followup(cached_prefix: str, volatile: str, max_tokens: int = 2000, schema: dict | None = None) -> str:
    return _run("generate_followup", provider_name(), cached_prefix, volatile, max_tokens,
                lambda: _load().generate_followup(cached_prefix, volatile, max_tokens, **_schema_kw(schema)))


def evaluate(cached_prefix: str, volatile: str, max_tokens: int = 24000, schema: dict | None = None) -> str:
    return _run("evaluate", provider_name(), cached_prefix, volatile, max_tokens,
                lambda: _load().evaluate(cached_prefix, volatile, max_tokens, **_schema_kw(schema)))


def parse_cv(cached_prefix: str, volatile: str, max_tokens: int = 2000, schema: dict | None = None) -> str:
    return _run("parse_cv", provider_name(), cached_prefix, volatile, max_tokens,
                lambda: _load().parse_cv(cached_prefix, volatile, max_tokens, **_schema_kw(schema)))


def copilot(cached_prefix: str, volatile: str, max_tokens: int = 1500, schema: dict | None = None) -> str:
    return _run("copilot", provider_name(), cached_prefix, volatile, max_tokens,
                lambda: _load().copilot(cached_prefix, volatile, max_tokens, **_schema_kw(schema)))


def small(cached_prefix: str, volatile: str, max_tokens: int = 1500, schema: dict | None = None) -> str:
    """Fast/cheap tier. Use instead of naming a model id in a caller."""
    return _run("small", provider_name(), cached_prefix, volatile, max_tokens,
                lambda: _load().small(cached_prefix, volatile, max_tokens, **_schema_kw(schema)))


def assistant_small(cached_prefix: str, volatile: str, max_tokens: int = 1500, schema: dict | None = None) -> str:
    """Fast tier for the Alex voice assistant (see config.ALEX_LLM_PROVIDER):
    Claude when configured for it, falling back to the main provider if Claude
    fails, so Alex keeps working either way."""
    def call():
        want = config.ALEX_LLM_PROVIDER
        use_claude = want in ("anthropic", "claude") or (want == "auto" and bool(config.ANTHROPIC_API_KEY))
        if use_claude and _load() is not None:
            from app.infra.llm import anthropic as anthropic_llm
            quick = config.ANTHROPIC_MODEL_SMALL
            # Model per assistant job, chosen here so callers stay unchanged:
            # Alex's commands (long fixed prompt, short answers) gain from caching
            # on the Alex model; the requisition chat runs cheaper on the small one.
            first = (config.ANTHROPIC_MODEL_CHAT if usage.caller().startswith("talent_acquisition.chat")
                     else config.ANTHROPIC_MODEL_ALEX)
            try:
                # One quick try on the Alex model: a stalled answer falls through
                # to the faster model rather than leaving the user waiting.
                return anthropic_llm.invoke(first, cached_prefix, volatile, max_tokens, schema=schema,
                                            max_retries=1 if quick != first else 2,
                                            timeout=config.ALEX_FIRST_TRY_SECONDS if quick != first else 90)
            except Exception as exc:  # noqa: BLE001
                log.warning("Alex model %s did not answer (%s); trying %s", first, str(exc)[:120], quick)
            if quick != first:
                try:
                    return anthropic_llm.invoke(quick, cached_prefix, volatile, max_tokens, max_retries=2,
                                                schema=schema)
                except Exception as exc:  # noqa: BLE001
                    log.warning("Alex on Claude failed, using %s instead: %s", _provider, str(exc)[:160])
        return _load().small(cached_prefix, volatile, max_tokens, **_schema_kw(schema))
    return _run("assistant_small", "alex:" + str(config.ALEX_LLM_PROVIDER), cached_prefix, volatile, max_tokens, call)


def large(cached_prefix: str, volatile: str, max_tokens: int = 4000, schema: dict | None = None) -> str:
    """Strongest tier."""
    return _run("large", provider_name(), cached_prefix, volatile, max_tokens,
                lambda: _load().large(cached_prefix, volatile, max_tokens, **_schema_kw(schema)))


def invoke(model_id: str, cached_prefix: str, volatile: str,
           max_tokens: int = 3000, max_retries: int = 3) -> str:
    """Escape hatch for callers that pick their own model id."""
    return _run("invoke", model_id, cached_prefix, volatile, max_tokens,
                lambda: _load().invoke(model_id, cached_prefix, volatile, max_tokens, max_retries))


def usage_report(days: int = 7, extra: list[dict] | None = None) -> dict:
    """Token use and cost per calling agent and per model (see usage.report)."""
    return usage.report(days, extra)


def status() -> dict:
    """Health probe for /health/llm. Never raises."""
    try:
        impl = _load()
    except Exception as exc:  # noqa: BLE001
        return {"provider": config.LLM_PROVIDER, "configured": False,
                "reachable": False, "detail": str(exc)[:200]}

    if hasattr(impl, "status"):
        out = impl.status()
        out["provider"] = provider_name()
        return out
    # Bedrock has no status() — a live call is the only real check, and it is
    # too expensive for a health endpoint, so report configuration only.
    return {"provider": provider_name(), "configured": True, "reachable": None,
            "detail": "no probe implemented for this provider"}
