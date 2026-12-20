"""
Alumni App sign-in log — "who is using the app / who signs in".

The mobile app's backend posts a sign-in event (server-to-server, shared secret)
each time a member signs in; we store one row per event so an admin can see who
is actually using the app. Writes NEVER raise — a logging failure must not break
the member's sign-in.

Stored row (T_ALUMNI_LOGIN_AUDIT): {tenant_id, id(uuid), email(lowercased), name,
platform, app_version, source:"mobile", at: iso-utc-now}. The admin read maps to
a camelCase wire shape {id, email, name, platform, appVersion, at}.
"""
import logging
import uuid

from app.core import config
from app.core.utils import now_iso
from app.db import facade as db

log = logging.getLogger("moxiv.alumni.app_audit")


def _s(v, n: int = 300) -> str:
    return str(v or "").strip()[:n]


def record_login(tenant_id: str, *, email: str, name: str | None = None,
                 platform: str | None = None, app_version: str | None = None) -> None:
    """Write one sign-in event for the tenant. NEVER raises."""
    try:
        addr = _s(email, 320).lower()
        if not addr:
            return
        item = {
            "tenant_id": tenant_id,
            "id": uuid.uuid4().hex,
            "email": addr,
            "name": _s(name, 200) or None,
            "platform": _s(platform, 80) or None,
            "app_version": _s(app_version, 80) or None,
            "source": "mobile",
            "at": now_iso(),
        }
        db.put(config.T_ALUMNI_LOGIN_AUDIT, item)
    except Exception as exc:  # noqa: BLE001
        log.warning("alumni login audit failed (%s): %s", email, exc)


def to_wire(r: dict) -> dict:
    """Map a stored row to the admin wire shape (camelCase)."""
    return {
        "id": r.get("id"),
        "email": r.get("email") or "",
        "name": r.get("name") or None,
        "platform": r.get("platform") or None,
        "appVersion": r.get("app_version") or None,
        "at": r.get("at"),
    }


def recent_logins(tenant_id: str, limit: int = 300) -> list[dict]:
    """Recent sign-in events for this tenant, newest first."""
    rows = list(db.tenant_query(config.T_ALUMNI_LOGIN_AUDIT, tenant_id))
    rows.sort(key=lambda r: r.get("at") or "", reverse=True)
    rows = rows[: max(1, min(int(limit or 300), 1000))]
    return [to_wire(r) for r in rows]
