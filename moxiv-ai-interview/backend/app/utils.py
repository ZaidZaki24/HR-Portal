"""Shared helpers: timestamps, ids, JSON extraction, score math."""
import json
import re
import uuid
from datetime import datetime, timezone


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:24]}"


def normalize_score(value, fallback=0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = float(fallback)
    return round(max(0.0, min(100.0, number)), 2)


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
