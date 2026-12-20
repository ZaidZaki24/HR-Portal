"""
LLM provider dispatch.

Everything that talks to a language model goes through here: CV parsing,
question generation, follow-ups, the interactive exercises and the evaluation.

    anthropic — Claude through the Anthropic API (anthropic.py). The default.
                Needs ANTHROPIC_API_KEY.
    groq      — Groq Cloud, OpenAI-compatible (groq.py). Its free tier allows
                8,000 tokens a minute, too few for a full evaluation.
    bedrock   — Amazon Bedrock / Claude (bedrock.py). Needs AWS credentials.

Selected by LLM_PROVIDER. All three expose the same functions, so switching
is a config change, not a code change.
"""
import logging

from app import config

log = logging.getLogger("interview.llm")

_impl = None


def _load():
    global _impl
    if _impl is None:
        if config.LLM_PROVIDER == "anthropic":
            from app.llm import anthropic as impl
        elif config.LLM_PROVIDER == "bedrock":
            from app.llm import bedrock as impl
        else:
            from app.llm import groq as impl
        _impl = impl
        log.info("LLM provider: %s", config.LLM_PROVIDER)
    return _impl


def generate_question(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return _load().generate_question(cached_prefix, volatile, max_tokens)


def generate_followup(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return _load().generate_followup(cached_prefix, volatile, max_tokens)


def evaluate(cached_prefix: str, volatile: str, max_tokens: int = 24000) -> str:
    return _load().evaluate(cached_prefix, volatile, max_tokens)


def parse_cv(cached_prefix: str, volatile: str, max_tokens: int = 2000) -> str:
    return _load().parse_cv(cached_prefix, volatile, max_tokens)


def vision(prompt: str, image_jpeg: bytes, max_tokens: int = 700) -> str:
    """Describe one image (JSON out). Used for the environment photos."""
    return _load().vision(prompt, image_jpeg, max_tokens)
