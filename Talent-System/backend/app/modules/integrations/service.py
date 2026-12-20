"""
Outbound integrations: webhooks (fired on key events, e.g. interview completed)
and ATS/HRMS export stubs. Webhook registrations live on the tenant record.
"""
import hashlib
import hmac
import json
import logging
import re
import secrets

import requests

from app.core import config, netguard
from app.db import facade as db
from app.core.utils import now_iso, new_id, from_dynamo, to_dynamo

log = logging.getLogger("moxiv.integrations")

_EVENT = re.compile(r"^(\*|[a-z][a-z0-9_.]{0,63})$")


def register_webhook(tenant_id, url, events):
    """Register an outbound webhook. The URL must be a public https address
    (netguard: no internal targets), and the hook gets its own signing secret,
    returned once, so the receiver can tell our calls from forged ones."""
    url = netguard.check_url(url)
    if not isinstance(events, list) or not events or len(events) > 20 \
            or not all(isinstance(e, str) and _EVENT.match(e) for e in events):
        raise ValueError("events must be a list of event names")
    if len(list_webhooks(tenant_id)) >= config.WEBHOOK_MAX_PER_TENANT:
        raise ValueError("Too many webhooks registered for this tenant")
    hook = {"id": new_id("wh"), "url": url, "events": events, "created_at": now_iso(),
            "secret": secrets.token_urlsafe(32)}
    db.update(config.T_TENANTS, {"tenant_id": tenant_id},
              "SET webhooks = list_append(if_not_exists(webhooks, :e), :h)",
              {":h": to_dynamo([hook]), ":e": []})
    return hook


def list_webhooks(tenant_id):
    t = from_dynamo(db.get(config.T_TENANTS, {"tenant_id": tenant_id})) or {}
    return t.get("webhooks", [])


def public_view(hook: dict) -> dict:
    """A webhook as listed back: never its signing secret."""
    return {k: v for k, v in hook.items() if k != "secret"}


def fire(tenant_id, event: str, payload: dict):
    """Deliver an event to every subscribed webhook. Best-effort."""
    for hook in list_webhooks(tenant_id):
        if event not in hook.get("events", []) and "*" not in hook.get("events", []):
            continue
        try:
            # Checked again at delivery: the host may have been re-pointed at an
            # internal address since it was registered.
            url = netguard.check_url(hook["url"])
            body = json.dumps({"event": event, "tenant_id": tenant_id,
                               "data": payload, "ts": now_iso()}, default=str).encode()
            headers = {"Content-Type": "application/json"}
            if hook.get("secret"):
                sig = hmac.new(hook["secret"].encode(), body, hashlib.sha256).hexdigest()
                headers["X-Nucleus-Signature"] = f"sha256={sig}"
            requests.post(url, data=body, headers=headers, timeout=5, allow_redirects=False)
        except Exception as exc:  # noqa: BLE001
            log.warning("webhook %s delivery failed: %s", hook.get("id"), exc)
