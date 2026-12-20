"""
Microsoft Graph mailer for the Culture Quotient invite.

The invite is sent as the Culture Quotient mailbox (contact-culture-quotient@
jazz.com.pk) using an application-permission (Mail.Send) app registration —
client-credentials flow, no user sign-in. This is deliberately separate from the
Teams integration's Graph app: a different registration, sender and secret.

Configured only when CQ_GRAPH_CLIENT_SECRET is set (the tenant / client id /
sender have safe defaults in config).
"""
import time
import logging

import requests

from app.core import config

log = logging.getLogger("moxiv.graphmail")
_cache = {"tok": None, "exp": 0.0}


def configured() -> bool:
    return bool(config.CQ_GRAPH_TENANT_ID and config.CQ_GRAPH_CLIENT_ID
                and config.CQ_GRAPH_CLIENT_SECRET and config.CQ_GRAPH_SENDER)


def _token() -> str:
    now = time.time()
    if _cache["tok"] and _cache["exp"] > now + 60:
        return _cache["tok"]
    url = f"https://login.microsoftonline.com/{config.CQ_GRAPH_TENANT_ID}/oauth2/v2.0/token"
    r = requests.post(url, data={
        "client_id": config.CQ_GRAPH_CLIENT_ID,
        "client_secret": config.CQ_GRAPH_CLIENT_SECRET,
        "scope": "https://graph.microsoft.com/.default",
        "grant_type": "client_credentials",
    }, timeout=20)
    if r.status_code >= 300:
        raise RuntimeError(f"Graph token failed {r.status_code}: {r.text[:200]}")
    d = r.json()
    _cache["tok"] = d["access_token"]
    _cache["exp"] = now + int(d.get("expires_in", 3600))
    return _cache["tok"]


def send_mail(to_email: str, subject: str, html: str) -> dict:
    """Send an HTML email from the Culture Quotient mailbox. Raises on failure."""
    if not configured():
        raise RuntimeError(
            "Culture Quotient Graph mail is not configured — set CQ_GRAPH_CLIENT_SECRET in backend/.env.")
    if not to_email or "@" not in to_email:
        raise RuntimeError(f"invalid recipient: {to_email!r}")
    payload = {
        "message": {
            "subject": subject,
            "body": {"contentType": "HTML", "content": html},
            "from": {"emailAddress": {"name": config.MAIL_SENDER_NAME or "Nucleus",
                                      "address": config.CQ_GRAPH_SENDER}},
            "toRecipients": [{"emailAddress": {"address": to_email}}],
        },
        "saveToSentItems": True,
    }
    url = f"https://graph.microsoft.com/v1.0/users/{config.CQ_GRAPH_SENDER}/sendMail"
    r = requests.post(url, headers={"Authorization": f"Bearer {_token()}",
                                    "Content-Type": "application/json"},
                      json=payload, timeout=30)
    if r.status_code >= 300:
        raise RuntimeError(f"Graph sendMail failed {r.status_code}: {r.text[:300]}")
    log.info("CQ invite sent to %s", to_email)
    return {"status": "SENT"}
