"""
Login / access audit trail — the durable, admin-readable record of who signed
in (and who failed to), surfaced in the Admin console.

The security `audit()` in core/deps.py still emits every auth event to the SIEM
log stream (CloudWatch); this is the in-app copy an Admin can actually browse,
since login history was previously only in the log stream.

Never raises: an auditing failure must never break a sign-in.
"""
import logging

from app.core import config, security
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.login_audit")

_DEV_TENANT = "tenant_demo"


def record(tenant_id, *, email=None, role=None, event="login_ok",
           method="", request=None, detail=""):
    """Append one auth event.

    event:  login_ok | login_failed | otp_sent | logout
    method: staff | manager | employee | hr | admin
    """
    try:
        ts = now_iso()
        rid = new_id("la")
        ip, ua = "", ""
        if request is not None:
            try:
                ip = security.client_ip(request)
            except Exception:  # noqa: BLE001
                ip = ""
            ua = (request.headers.get("user-agent") or "")[:300]
        item = {
            "tenant_id": tenant_id or _DEV_TENANT,
            "sk": f"{ts}#{rid}",
            "id": rid,
            "ts": ts,
            "email": (email or "").lower(),
            "role": role or "",
            "event": event,
            "method": method,
            "ip": ip,
            "user_agent": ua,
            "detail": detail or "",
        }
        db.put(config.T_LOGIN_AUDIT, to_dynamo(item))
    except Exception as exc:  # noqa: BLE001 — auditing must not break login
        log.warning("login audit write failed: %s", exc)


def recent(tenant_id, limit=200, method=None, event=None, since=None):
    """Most-recent auth events for the Admin console (newest first). `since`
    (ISO time) keeps only newer rows; the Logs page passes its date range, so
    every sign-in in the range is shown, not just the latest few hundred."""
    try:
        rows = [from_dynamo(r) for r in db.tenant_query(config.T_LOGIN_AUDIT, tenant_id)]
    except Exception as exc:  # noqa: BLE001
        log.warning("login audit read failed: %s", exc)
        return []
    if method:
        rows = [r for r in rows if r.get("method") == method]
    if event:
        rows = [r for r in rows if r.get("event") == event]
    if since:
        rows = [r for r in rows if (r.get("ts") or "") >= since]
    rows.sort(key=lambda r: r.get("ts", ""), reverse=True)
    return rows[: max(1, min(int(limit or 200), 100000))]
