"""
Alumni App home feed content.

Admins edit the app's home screen in the Alumni App Admin console: a hero
banner, a welcome block, and a "what's new" list. Each block is one row in
T_ALUMNI_HOME keyed by a short `key` ("hero", "welcome", "whats_new").

Stored internally in snake_case; the app-facing read composes the blocks into a
single camelCase payload and always returns sensible empty defaults (never 500)
so the app renders even before an admin has set anything.
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.alumni.home")

HOME_KEYS = {"hero", "welcome", "whats_new"}


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


# ── Per-block normalizers (accept snake_case or camelCase) ───────────────────
def _normalize_hero(p: dict) -> dict:
    p = p or {}
    return {
        "title": _s(p.get("title"), 240),
        "subtitle": _s(p.get("subtitle"), 600),
        "image_url": _s(p.get("image_url") or p.get("imageUrl"), 500),
        "cta_label": _s(p.get("cta_label") or p.get("ctaLabel"), 80),
        "cta_route": _s(p.get("cta_route") or p.get("ctaRoute"), 200),
    }


def _normalize_welcome(p: dict) -> dict:
    p = p or {}
    return {
        "title": _s(p.get("title"), 240),
        "body": _s(p.get("body"), 6000),
    }


def _normalize_whats_new(p: dict) -> dict:
    p = p or {}
    items = p.get("items") if isinstance(p, dict) else p
    if not isinstance(items, list):
        items = []
    out = []
    for it in items:
        if not isinstance(it, dict):
            continue
        title = _s(it.get("title"), 240)
        if not title:
            continue
        out.append({
            "id": _s(it.get("id"), 80) or new_id("wn"),
            "title": title,
            "body": _s(it.get("body"), 4000),
            "published_at": _s(it.get("published_at") or it.get("publishedAt"), 40) or now_iso(),
            "image_url": _s(it.get("image_url") or it.get("imageUrl"), 500),
            "route": _s(it.get("route"), 200),
        })
    return {"items": out[:50]}


_NORMALIZERS = {
    "hero": _normalize_hero,
    "welcome": _normalize_welcome,
    "whats_new": _normalize_whats_new,
}


# ── Admin ────────────────────────────────────────────────────────────────────
def _get_block(tenant_id: str, key: str) -> dict:
    row = db.get(config.T_ALUMNI_HOME, {"tenant_id": tenant_id, "key": key})
    if not row:
        return {}
    return from_dynamo(row).get("payload") or {}


def get_home(tenant_id: str) -> dict:
    """All home blocks (stored snake_case payloads), keyed by block name."""
    return {
        "hero": _get_block(tenant_id, "hero"),
        "welcome": _get_block(tenant_id, "welcome"),
        "whats_new": _get_block(tenant_id, "whats_new"),
    }


def set_home_block(tenant_id: str, key: str, payload: dict) -> dict:
    key = (key or "").strip().lower()
    if key not in HOME_KEYS:
        raise ValueError(f"Unknown home block. Use one of: {', '.join(sorted(HOME_KEYS))}.")
    normalized = _NORMALIZERS[key](payload or {})
    item = {
        "tenant_id": tenant_id, "key": key,
        "payload": normalized, "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_HOME, to_dynamo(item))
    log.info("alumni home block %s updated", key)
    return {"key": key, "payload": normalized}


# ── App-facing ───────────────────────────────────────────────────────────────
def get_app_home(tenant_id: str) -> dict:
    """Composite home payload with empty-but-valid defaults when unset."""
    hero = _get_block(tenant_id, "hero")
    welcome = _get_block(tenant_id, "welcome")
    whats_new = _get_block(tenant_id, "whats_new")
    items = (whats_new or {}).get("items") if isinstance(whats_new, dict) else None
    if not isinstance(items, list):
        items = []
    return {
        "hero": {
            "title": (hero or {}).get("title") or "",
            "subtitle": (hero or {}).get("subtitle") or "",
            "imageUrl": (hero or {}).get("image_url") or None,
            "ctaLabel": (hero or {}).get("cta_label") or None,
            "ctaRoute": (hero or {}).get("cta_route") or None,
        },
        "welcome": {
            "title": (welcome or {}).get("title") or "",
            "body": (welcome or {}).get("body") or "",
        },
        "whatsNew": [
            {
                "id": it.get("id"),
                "title": it.get("title") or "",
                "body": it.get("body") or "",
                "publishedAt": it.get("published_at"),
                "imageUrl": it.get("image_url") or None,
                "route": it.get("route") or None,
            }
            for it in items
        ],
    }
