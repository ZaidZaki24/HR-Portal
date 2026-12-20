"""
Alumni App notifications + device tokens, and a mirror of every notification into
the admin activity log.

A notification is a targeted, 1:1 message to one member (a new comment on their
post, a new DM, an HR request status change). We DO NOT fan notifications out to
all members — content the admin publishes (news / benefit / event) is broadcast
on the app side, not per-member here.

Stored internally in snake_case (T_ALUMNI_NOTIFICATIONS); the app-facing reads
map to the mobile app's AppNotification wire shape (camelCase) so the Flutter
client (lib/models/app_notification.dart) parses the rows directly.

Device tokens (T_ALUMNI_DEVICE_TOKENS, id = f"{email}#{token}") are stored for a
future push integration; registering/unregistering is idempotent.

`notify(...)` is the one entry point other modules call. It writes the row AND
mirrors it to the admin activity log (meta.area 'alumni_notification'), wrapped so
it can NEVER raise into the action that triggered it.
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db
from app.modules.activity import service as activity

log = logging.getLogger("moxiv.alumni.notifications")

# NotificationType wire values (lib/models/enums.dart NotificationType).
NOTIFICATION_TYPES = {
    "job", "event", "message", "comment", "connection", "announcement",
    "news", "benefit", "referral", "hr_request", "rewards", "profile",
}


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


def _norm(email: str | None) -> str:
    return (email or "").strip().lower()


def to_wire(n: dict) -> dict:
    """Map a stored notification to the mobile app's AppNotification JSON shape."""
    return {
        "id": n.get("notification_id"),
        "type": n.get("type") or "announcement",
        "title": n.get("title") or "",
        "body": n.get("body") or "",
        "createdAt": n.get("created_at"),
        "isRead": bool(n.get("is_read")),
        "route": n.get("route") or None,
        "avatarUrl": n.get("avatar_url") or None,
        "actorName": n.get("actor_name") or None,
        "isImportant": bool(n.get("is_important")),
    }


# ── Core helper ──────────────────────────────────────────────────────────────
def notify(tenant_id: str, recipient_email: str, *, ntype: str, title: str,
           body: str, route: str | None = None, actor_name: str | None = None,
           avatar_url: str | None = None, is_important: bool = False) -> dict | None:
    """Write a notification for one recipient AND mirror it to the admin activity
    log. NEVER raises — a notification failure must not fail the action that
    triggered it. Returns the stored notification (wire shape) or None on failure."""
    try:
        recipient = _norm(recipient_email)
        if not recipient:
            return None
        ntype = _s(ntype, 40).lower()
        if ntype not in NOTIFICATION_TYPES:
            ntype = "announcement"
        nid = new_id("ntf")
        now = now_iso()
        item = {
            "tenant_id": tenant_id, "notification_id": nid,
            "recipient_email": recipient,
            "type": ntype,
            "title": _s(title, 300),
            "body": _s(body, 2000),
            "created_at": now,
            "is_read": False,
            "route": _s(route, 500) or None,
            "avatar_url": _s(avatar_url, 500) or None,
            "actor_name": _s(actor_name, 200) or None,
            "is_important": bool(is_important),
        }
        db.put(config.T_ALUMNI_NOTIFICATIONS, to_dynamo(item))

        # Mirror into the admin activity log so it shows on the Logs page.
        activity.record_for(
            {"email": recipient, "name": _s(actor_name, 200) or recipient,
             "role": "automation"},
            tenant_id, "alumni_notification", _s(title, 300),
            meta={"area": "alumni_notification", "ntype": ntype,
                  "recipient": recipient, "route": _s(route, 500) or None})
        return to_wire(from_dynamo(item))
    except Exception as exc:  # noqa: BLE001
        log.warning("alumni notify failed (%s -> %s): %s", ntype, recipient_email, exc)
        return None


# ── App API: notifications (viewer = member email) ───────────────────────────
def list_notifications(tenant_id: str, viewer: str,
                       ntype: str | None = None) -> list[dict]:
    """The viewer's notifications, newest first, optionally filtered by type."""
    v = _norm(viewer)
    if not v:
        return []
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_NOTIFICATIONS, tenant_id)]
    rows = [r for r in rows if _norm(r.get("recipient_email")) == v]
    f = _s(ntype, 40).lower()
    if f and f in NOTIFICATION_TYPES:
        rows = [r for r in rows if (r.get("type") or "") == f]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return [to_wire(r) for r in rows]


def unread_count(tenant_id: str, viewer: str) -> int:
    """How many of the viewer's notifications are unread."""
    v = _norm(viewer)
    if not v:
        return 0
    n = 0
    for raw in db.tenant_query(config.T_ALUMNI_NOTIFICATIONS, tenant_id):
        r = from_dynamo(raw)
        if _norm(r.get("recipient_email")) == v and not r.get("is_read"):
            n += 1
    return n


def mark_read(tenant_id: str, viewer: str, notification_id: str) -> dict | None:
    """Mark one of the viewer's notifications read (owner only)."""
    row = db.get(config.T_ALUMNI_NOTIFICATIONS,
                 {"tenant_id": tenant_id, "notification_id": notification_id})
    r = from_dynamo(row) if row else None
    if not r or _norm(r.get("recipient_email")) != _norm(viewer):
        return None
    if not r.get("is_read"):
        r["is_read"] = True
        r["read_at"] = now_iso()
        db.put(config.T_ALUMNI_NOTIFICATIONS, to_dynamo(r))
    return to_wire(r)


def mark_all_read(tenant_id: str, viewer: str) -> dict:
    """Mark every one of the viewer's notifications read. Returns {updated}."""
    v = _norm(viewer)
    updated = 0
    if not v:
        return {"updated": 0}
    for raw in db.tenant_query(config.T_ALUMNI_NOTIFICATIONS, tenant_id):
        r = from_dynamo(raw)
        if _norm(r.get("recipient_email")) == v and not r.get("is_read"):
            r["is_read"] = True
            r["read_at"] = now_iso()
            db.put(config.T_ALUMNI_NOTIFICATIONS, to_dynamo(r))
            updated += 1
    return {"updated": updated}


# ── App API: device tokens ────────────────────────────────────────────────────
def register_device_token(tenant_id: str, viewer: str, token: str) -> dict:
    """Store a push token for the member (idempotent, id = f"{email}#{token}")."""
    v = _norm(viewer)
    tok = _s(token, 500)
    if not v or not tok:
        raise ValueError("A device token is required.")
    tid = f"{v}#{tok}"
    db.put(config.T_ALUMNI_DEVICE_TOKENS, to_dynamo({
        "tenant_id": tenant_id, "id": tid,
        "email": v, "token": tok, "updated_at": now_iso(),
    }))
    return {"registered": True}


def unregister_device_token(tenant_id: str, viewer: str, token: str) -> dict:
    v = _norm(viewer)
    tok = _s(token, 500)
    if not v or not tok:
        raise ValueError("A device token is required.")
    db.delete(config.T_ALUMNI_DEVICE_TOKENS, {"tenant_id": tenant_id, "id": f"{v}#{tok}"})
    return {"unregistered": True}


# ── Admin: alumni activity view ───────────────────────────────────────────────
def admin_activity(tenant_id: str, limit: int = 300) -> list[dict]:
    """Recent activity-log rows for this tenant whose meta.area starts with
    "alumni" — covers alumni admin actions AND the notification mirrors above.

    The standard activity.list_for is requisition-scoped and hides these alumni
    rows (they carry no requisition_id), so this queries the log directly and
    filters here rather than touching activity/service.py.
    """
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, tenant_id)]
    rows = [r for r in rows
            if str(((r.get("meta") or {}).get("area")) or "").startswith("alumni")]
    rows.sort(key=lambda r: r.get("sk") or "", reverse=True)
    return rows[: max(1, min(int(limit or 300), 1000))]
