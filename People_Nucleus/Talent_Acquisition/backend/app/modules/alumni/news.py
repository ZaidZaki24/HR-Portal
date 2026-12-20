"""
Alumni App news & spotlight stories.

Admins write News articles and Spotlight stories in the Alumni App Admin console;
the app reads them. Stored internally in snake_case; the app-facing reads map to
the mobile app's wire shapes (camelCase) so its client parses the rows directly.

News lists come back as a Paginated envelope; the featured strip and the
spotlight lists come back as bare JSON arrays, matching the Flutter client.
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.alumni.news")

# News categories the mobile app understands (NewsCategory enum).
NEWS_CATEGORIES = {
    "company", "achievement", "promotion", "leadership", "community",
    "success_story",
}


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


def _int(v, default: int = 0) -> int:
    try:
        return int(v) if v not in (None, "") else default
    except (TypeError, ValueError):
        return default


def _list(v, cap: int = 24, each: int = 160) -> list:
    if isinstance(v, str):
        v = [t.strip() for t in v.split(",") if t.strip()]
    if not isinstance(v, list):
        return []
    return [_s(t, each) for t in v if _s(t, each)][:cap]


# ── News ─────────────────────────────────────────────────────────────────────
def _normalize_news(payload: dict) -> dict:
    payload = payload or {}
    title = _s(payload.get("title"), 240)
    if not title:
        raise ValueError("A news title is required.")
    category = _s(payload.get("category"), 40).lower() or "company"
    if category not in NEWS_CATEGORIES:
        category = "company"
    return {
        "title": title,
        "summary": _s(payload.get("summary"), 600),
        "body": _s(payload.get("body"), 20000),
        "category": category,
        "published_at": _s(payload.get("published_at") or payload.get("publishedAt"), 40) or now_iso(),
        "author": _s(payload.get("author"), 160) or "JazzWorld",
        "image_url": _s(payload.get("image_url") or payload.get("imageUrl"), 500),
        "tags": _list(payload.get("tags"), 12, 40),
        "read_minutes": _int(payload.get("read_minutes") or payload.get("readMinutes"), 0),
        "is_featured": bool(payload.get("is_featured") if "is_featured" in payload else payload.get("isFeatured")),
        "related_alumni_id": _s(payload.get("related_alumni_id") or payload.get("relatedAlumniId"), 80),
    }


def create_news(tenant_id: str, payload: dict, created_by: str = "") -> dict:
    fields = _normalize_news(payload)
    nid = new_id("news")
    item = {
        "tenant_id": tenant_id, "news_id": nid, **fields,
        "created_by": (created_by or "").strip().lower() or None,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_NEWS, to_dynamo(item))
    log.info("alumni news %s created by %s", nid, item["created_by"])
    return from_dynamo(item)


def update_news(tenant_id: str, news_id: str, payload: dict) -> dict:
    cur = get_news(tenant_id, news_id)
    if not cur:
        raise ValueError("That news article no longer exists.")
    fields = _normalize_news({**cur, **(payload or {})})
    item = {**cur, **fields, "updated_at": now_iso()}
    db.put(config.T_ALUMNI_NEWS, to_dynamo(item))
    return from_dynamo(item)


def delete_news(tenant_id: str, news_id: str) -> None:
    db.delete(config.T_ALUMNI_NEWS, {"tenant_id": tenant_id, "news_id": news_id})


def get_news(tenant_id: str, news_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_NEWS, {"tenant_id": tenant_id, "news_id": news_id})
    return from_dynamo(row) if row else None


def list_news(tenant_id: str) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_NEWS, tenant_id)]
    rows.sort(key=lambda r: r.get("published_at") or "", reverse=True)
    return rows


def news_to_app_wire(n: dict) -> dict:
    """Map a stored article to the app's NewsArticle JSON shape."""
    return {
        "id": n.get("news_id"),
        "title": n.get("title"),
        "summary": n.get("summary") or "",
        "body": n.get("body") or "",
        "category": n.get("category") or "company",
        "publishedAt": n.get("published_at"),
        "author": n.get("author") or "JazzWorld",
        "imageUrl": n.get("image_url") or None,
        "tags": n.get("tags") or [],
        "readMinutes": int(n.get("read_minutes") or 0),
        "isFeatured": bool(n.get("is_featured")),
        "relatedAlumniId": n.get("related_alumni_id") or None,
    }


def list_app_news(tenant_id: str, category: str | None = None, page: int = 1,
                  featured: bool | None = None, limit: int = 20) -> dict:
    """Paginated envelope {items, page, pageSize, total, hasMore}."""
    rows = list_news(tenant_id)
    cat = _s(category, 40).lower()
    if cat and cat in NEWS_CATEGORIES:
        rows = [r for r in rows if (r.get("category") or "") == cat]
    if featured is not None:
        rows = [r for r in rows if bool(r.get("is_featured")) == bool(featured)]
    page = max(1, _int(page, 1))
    page_size = max(1, min(_int(limit, 20) or 20, 100))
    total = len(rows)
    start = (page - 1) * page_size
    window = rows[start:start + page_size]
    return {
        "items": [news_to_app_wire(r) for r in window],
        "page": page,
        "pageSize": page_size,
        "total": total,
        "hasMore": start + page_size < total,
    }


def featured_app_news(tenant_id: str, limit: int = 5) -> list[dict]:
    """Bare JSON array of featured articles, most recent first."""
    rows = [r for r in list_news(tenant_id) if r.get("is_featured")]
    lim = max(1, min(_int(limit, 5) or 5, 50))
    return [news_to_app_wire(r) for r in rows[:lim]]


def get_app_news(tenant_id: str, news_id: str) -> dict | None:
    n = get_news(tenant_id, news_id)
    return news_to_app_wire(n) if n else None


# ── Spotlight ────────────────────────────────────────────────────────────────
def _normalize_interview(v) -> list:
    if not isinstance(v, list):
        return []
    out = []
    for qa in v:
        if not isinstance(qa, dict):
            continue
        q = _s(qa.get("question"), 500)
        a = _s(qa.get("answer"), 4000)
        if q or a:
            out.append({"question": q, "answer": a})
    return out[:30]


def _normalize_spotlight(payload: dict) -> dict:
    payload = payload or {}
    name = _s(payload.get("name"), 200)
    if not name:
        raise ValueError("A spotlighted alumnus name is required.")
    return {
        "alumni_id": _s(payload.get("alumni_id") or payload.get("alumniId"), 80),
        "name": name,
        "previous_jazz_role": _s(payload.get("previous_jazz_role") or payload.get("previousJazzRole"), 200),
        "current_role": _s(payload.get("current_role") or payload.get("currentRole"), 200),
        "current_company": _s(payload.get("current_company") or payload.get("currentCompany"), 200),
        "headline": _s(payload.get("headline"), 400),
        "journey": _s(payload.get("journey"), 20000),
        "published_at": _s(payload.get("published_at") or payload.get("publishedAt"), 40) or now_iso(),
        "photo_url": _s(payload.get("photo_url") or payload.get("photoUrl"), 500),
        "achievements": _list(payload.get("achievements"), 20, 300),
        "interview": _normalize_interview(payload.get("interview")),
        "period_label": _s(payload.get("period_label") or payload.get("periodLabel"), 80),
    }


def create_spotlight(tenant_id: str, payload: dict, created_by: str = "") -> dict:
    fields = _normalize_spotlight(payload)
    sid = new_id("spot")
    item = {
        "tenant_id": tenant_id, "spotlight_id": sid, **fields,
        "created_by": (created_by or "").strip().lower() or None,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_SPOTLIGHT, to_dynamo(item))
    log.info("alumni spotlight %s created by %s", sid, item["created_by"])
    return from_dynamo(item)


def update_spotlight(tenant_id: str, spotlight_id: str, payload: dict) -> dict:
    cur = get_spotlight(tenant_id, spotlight_id)
    if not cur:
        raise ValueError("That spotlight story no longer exists.")
    fields = _normalize_spotlight({**cur, **(payload or {})})
    item = {**cur, **fields, "updated_at": now_iso()}
    db.put(config.T_ALUMNI_SPOTLIGHT, to_dynamo(item))
    return from_dynamo(item)


def delete_spotlight(tenant_id: str, spotlight_id: str) -> None:
    db.delete(config.T_ALUMNI_SPOTLIGHT, {"tenant_id": tenant_id, "spotlight_id": spotlight_id})


def get_spotlight(tenant_id: str, spotlight_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_SPOTLIGHT, {"tenant_id": tenant_id, "spotlight_id": spotlight_id})
    return from_dynamo(row) if row else None


def list_spotlight(tenant_id: str) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_SPOTLIGHT, tenant_id)]
    rows.sort(key=lambda r: r.get("published_at") or "", reverse=True)
    return rows


def spotlight_to_app_wire(s: dict) -> dict:
    """Map a stored story to the app's SpotlightStory JSON shape."""
    return {
        "id": s.get("spotlight_id"),
        "alumniId": s.get("alumni_id") or None,
        "name": s.get("name"),
        "previousJazzRole": s.get("previous_jazz_role") or "",
        "currentRole": s.get("current_role") or "",
        "currentCompany": s.get("current_company") or "",
        "headline": s.get("headline") or "",
        "journey": s.get("journey") or "",
        "publishedAt": s.get("published_at"),
        "photoUrl": s.get("photo_url") or None,
        "achievements": s.get("achievements") or [],
        "interview": [
            {"question": qa.get("question") or "", "answer": qa.get("answer") or ""}
            for qa in (s.get("interview") or [])
        ],
        "periodLabel": s.get("period_label") or None,
    }


def current_spotlight(tenant_id: str) -> dict | None:
    """The most recently published spotlight story, or None."""
    rows = list_spotlight(tenant_id)
    return spotlight_to_app_wire(rows[0]) if rows else None


def list_app_spotlight(tenant_id: str, limit: int = 20) -> list[dict]:
    """Bare JSON array of spotlight stories, most recent first."""
    lim = max(1, min(_int(limit, 20) or 20, 100))
    return [spotlight_to_app_wire(r) for r in list_spotlight(tenant_id)[:lim]]


def get_app_spotlight(tenant_id: str, spotlight_id: str) -> dict | None:
    s = get_spotlight(tenant_id, spotlight_id)
    return spotlight_to_app_wire(s) if s else None
