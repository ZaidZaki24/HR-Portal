"""Shared helpers: decimals, timestamps, JSON extraction, score math."""
import json
import re
import decimal
from decimal import Decimal, ROUND_HALF_UP
from datetime import datetime, timezone


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id(prefix: str) -> str:
    """Time-sortable-ish id without external deps beyond uuid."""
    import uuid
    return f"{prefix}_{uuid.uuid4().hex[:24]}"


# ── Dynamo <-> Python number handling ──────────────────────────────────────
def decimalize(value) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def to_dynamo(value):
    """Recursively convert floats to Decimal so DynamoDB accepts them."""
    if isinstance(value, dict):
        return {k: to_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [to_dynamo(v) for v in value]
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return value
    if isinstance(value, Decimal):
        return value
    if isinstance(value, (int, float)):
        return decimalize(value)
    return str(value)


def from_dynamo(obj):
    """Recursively convert Decimal back to float/int for JSON responses."""
    if isinstance(obj, list):
        return [from_dynamo(i) for i in obj]
    if isinstance(obj, dict):
        return {k: from_dynamo(v) for k, v in obj.items()}
    if isinstance(obj, decimal.Decimal):
        f = float(obj)
        return int(f) if f.is_integer() else f
    return obj


# ── Score math ─────────────────────────────────────────────────────────────
def normalize_score(value, fallback=0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = float(fallback)
    return round(max(0.0, min(100.0, number)), 2)


def average_scores(scores, fallback=0) -> float:
    valid = [normalize_score(s, fallback) for s in scores]
    if not valid:
        return normalize_score(fallback)
    return round(sum(valid) / len(valid), 2)


# ── Claude JSON extraction (ported from v1, hardened) ──────────────────────
def extract_json_block(text):
    """Pull a JSON object out of a model response, tolerant of stray prose."""
    if not text:
        return None
    text = text.strip()
    try:
        return json.loads(text, strict=False)
    except Exception:
        pass
    match = re.search(r"\{[\s\S]*\}", text)
    if not match:
        return None
    cleaned = "".join(ch for ch in match.group(0) if ord(ch) >= 32 or ch in "\n\r\t")
    try:
        return json.loads(cleaned, strict=False)
    except Exception:
        return None


def ensure_list(value):
    if isinstance(value, list):
        return [str(v).strip() for v in value if str(v).strip()]
    if isinstance(value, str) and value.strip():
        return [value.strip()]
    return []


def build_transcript_text(history: list[dict]) -> str:
    lines = []
    for idx, item in enumerate(history, start=1):
        lines.append(f"Q{idx}: {(item.get('question') or '').strip()}")
        lines.append(f"A{idx}: {(item.get('answer') or '').strip()}")
    return "\n".join(lines).strip()
