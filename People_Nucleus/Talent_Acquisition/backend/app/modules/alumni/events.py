"""
Alumni App events & webinars.

Admins create and publish events in the Alumni App Admin console; the app reads
them (upcoming / past). Stored internally in snake_case; the app-facing read
maps to the mobile app's event wire shape (camelCase) so its client parses the
rows directly.
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.alumni.events")

# Event types the mobile app understands (lib/models/enums.dart EventType).
EVENT_TYPES = {
    "meetup", "kids_day", "sports_day", "networking", "webinar",
    "workshop", "gathering", "awards", "concert",
}


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


def _int_or_none(v):
    try:
        return int(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def _normalize(payload: dict) -> dict:
    payload = payload or {}
    title = _s(payload.get("title"), 200)
    if not title:
        raise ValueError("An event title is required.")
    start_at = _s(payload.get("start_at") or payload.get("startAt"), 40)
    if not start_at:
        raise ValueError("A start date & time is required.")
    etype = _s(payload.get("event_type") or payload.get("type"), 40).lower() or "meetup"
    if etype not in EVENT_TYPES:
        etype = "meetup"
    is_online = bool(payload.get("is_online") if "is_online" in payload else payload.get("isOnline"))
    tags = payload.get("tags") or []
    if isinstance(tags, str):
        tags = [t.strip() for t in tags.split(",") if t.strip()]
    tags = [_s(t, 40) for t in tags][:12]
    return {
        "title": title,
        "event_type": etype,
        "start_at": start_at,
        "end_at": _s(payload.get("end_at") or payload.get("endAt"), 40),
        "description": _s(payload.get("description"), 6000),
        "organizer": _s(payload.get("organizer"), 160) or "JazzWorld",
        "venue": _s(payload.get("venue"), 200),
        "city": _s(payload.get("city"), 120),
        "is_online": is_online,
        "join_url": _s(payload.get("join_url") or payload.get("joinUrl"), 500),
        "image_url": _s(payload.get("image_url") or payload.get("imageUrl"), 500),
        "capacity": _int_or_none(payload.get("capacity")),
        "max_guests": _int_or_none(payload.get("max_guests") or payload.get("maxGuests")) or 0,
        "is_ticketed": bool(payload.get("is_ticketed") if "is_ticketed" in payload else payload.get("isTicketed")),
        "price_label": _s(payload.get("price_label") or payload.get("priceLabel"), 60),
        "tags": tags,
    }


def create(tenant_id: str, payload: dict, created_by: str) -> dict:
    fields = _normalize(payload)
    eid = new_id("evt")
    item = {
        "tenant_id": tenant_id, "event_id": eid,
        **fields,
        "going_count": 0, "maybe_count": 0, "waitlist_count": 0,
        "published": True,
        "created_by": (created_by or "").strip().lower() or None,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_EVENTS, to_dynamo(item))
    log.info("alumni event %s created by %s", eid, item["created_by"])
    return from_dynamo(item)


def update(tenant_id: str, event_id: str, payload: dict) -> dict:
    cur = get(tenant_id, event_id)
    if not cur:
        raise ValueError("That event no longer exists.")
    fields = _normalize({**cur, **(payload or {})})
    item = {**cur, **fields, "updated_at": now_iso()}
    db.put(config.T_ALUMNI_EVENTS, to_dynamo(item))
    return from_dynamo(item)


def delete(tenant_id: str, event_id: str) -> None:
    db.delete(config.T_ALUMNI_EVENTS, {"tenant_id": tenant_id, "event_id": event_id})


def get(tenant_id: str, event_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_EVENTS, {"tenant_id": tenant_id, "event_id": event_id})
    return from_dynamo(row) if row else None


def list_admin(tenant_id: str) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_EVENTS, tenant_id)]
    rows.sort(key=lambda r: r.get("start_at") or "", reverse=True)
    return rows


def list_app(tenant_id: str, scope: str = "upcoming", limit: int = 50,
             viewer: str | None = None) -> list[dict]:
    now = now_iso()
    rows = [r for r in (from_dynamo(x) for x in db.tenant_query(config.T_ALUMNI_EVENTS, tenant_id))
            if r.get("published", True)]
    scope = (scope or "upcoming").lower()
    v = (viewer or "").strip().lower()
    if scope == "mine":
        rows = [r for r in rows if v and v in (r.get("rsvps") or {})]
        rows.sort(key=lambda r: r.get("start_at") or "")
    elif scope == "past":
        rows = [r for r in rows if (r.get("start_at") or "") < now]
        rows.sort(key=lambda r: r.get("start_at") or "", reverse=True)
    else:  # upcoming
        rows = [r for r in rows if (r.get("start_at") or "") >= now]
        rows.sort(key=lambda r: r.get("start_at") or "")
    return [to_app_wire(r, v) for r in rows[: max(1, min(limit, 100))]]


def get_app(tenant_id: str, event_id: str, viewer: str | None = None) -> dict | None:
    e = get(tenant_id, event_id)
    return to_app_wire(e, (viewer or "").strip().lower()) if e else None


_RSVP = {"none", "going", "maybe", "waitlisted", "not_going"}


def rsvp(tenant_id: str, event_id: str, viewer: str, status: str) -> dict:
    """Record a viewer's RSVP; counts are recomputed from the per-user map."""
    e = get(tenant_id, event_id)
    if not e:
        raise ValueError("That event no longer exists.")
    v = (viewer or "").strip().lower()
    if not v:
        raise ValueError("Who's RSVP-ing?")
    status = (status or "none").strip().lower()
    if status not in _RSVP:
        status = "none"
    rsvps = dict(e.get("rsvps") or {})
    if status in ("none", "not_going"):
        rsvps.pop(v, None)
        if status == "not_going":
            rsvps[v] = "not_going"
    else:
        rsvps[v] = status
    e["rsvps"] = rsvps
    e["going_count"] = sum(1 for s in rsvps.values() if s == "going")
    e["maybe_count"] = sum(1 for s in rsvps.values() if s == "maybe")
    e["waitlist_count"] = sum(1 for s in rsvps.values() if s == "waitlisted")
    e["updated_at"] = now_iso()
    db.put(config.T_ALUMNI_EVENTS, to_dynamo(e))
    return to_app_wire(e, v)


def to_app_wire(e: dict, viewer: str | None = None) -> dict:
    """Map a stored event to the mobile app's AlumniEvent JSON shape."""
    my_rsvp = (e.get("rsvps") or {}).get((viewer or "").strip().lower(), "none")
    return {
        "id": e.get("event_id"),
        "title": e.get("title"),
        "type": e.get("event_type") or "meetup",
        "startAt": e.get("start_at"),
        "endAt": e.get("end_at") or None,
        "description": e.get("description") or "",
        "organizer": e.get("organizer") or "JazzWorld",
        "venue": e.get("venue") or None,
        "city": e.get("city") or None,
        "isOnline": bool(e.get("is_online")),
        "joinUrl": e.get("join_url") or None,
        "imageUrl": e.get("image_url") or None,
        "rsvpStatus": my_rsvp,
        "goingCount": int(e.get("going_count") or 0),
        "maybeCount": int(e.get("maybe_count") or 0),
        "capacity": e.get("capacity"),
        "tags": e.get("tags") or [],
        "waitlistCount": int(e.get("waitlist_count") or 0),
        "waitlistPosition": None,
        "guestCount": 0,
        "maxGuests": int(e.get("max_guests") or 0),
        "ticketCode": None,
        "checkedInAt": None,
        "isTicketed": bool(e.get("is_ticketed")),
        "priceLabel": e.get("price_label") or None,
        "checkedInCount": 0,
    }
