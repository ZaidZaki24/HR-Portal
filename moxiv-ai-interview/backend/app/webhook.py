"""
Tell another system (Nucleus) when an evaluation finishes.

Optional: nothing is sent unless WEBHOOK_URL and WEBHOOK_SECRET are both set.
Best effort — a few retries on a background thread, then logged and dropped,
so a receiver that is down never holds up an evaluation. Polling
GET /api/admin/interviews?evaluated_since=… remains the reliable path.

Each request is signed so the receiver can check it came from here:

    X-Moxiv-Timestamp: <unix seconds>
    X-Moxiv-Signature: sha256=<hex HMAC-SHA256(WEBHOOK_SECRET, "<timestamp>.<body>")>
"""
import hashlib
import hmac
import json
import logging
import threading
import time

import requests

from app import config, db

log = logging.getLogger("interview.webhook")

RETRY_DELAYS = (0, 5, 30)


def notify(interview_id: str, event: str) -> None:
    if not config.WEBHOOK_URL:
        return
    if not config.WEBHOOK_SECRET:
        log.warning("WEBHOOK_URL is set but WEBHOOK_SECRET is not — not sending unsigned webhooks")
        return
    threading.Thread(target=_deliver, args=(interview_id, event),
                     name="webhook", daemon=True).start()


def payload(interview_id: str, event: str) -> dict:
    intv = db.get("interviews", interview_id) or {}
    result = db.get("results", interview_id) or {}
    return {
        "event": event,
        "interview_id": interview_id,
        "external_ref": intv.get("external_ref") or None,
        "status": intv.get("status"),
        "overall_score": result.get("overall_score"),
        "recommendation": result.get("recommendation"),
        "integrity_score": result.get("integrity_score"),
        "integrity_flag_level": result.get("integrity_flag_level"),
        "evaluated_at": intv.get("evaluated_at"),
        "eval_error": intv.get("eval_error"),
    }


def sign(body: bytes, timestamp: str, secret: str) -> str:
    mac = hmac.new(secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256)
    return "sha256=" + mac.hexdigest()


def _deliver(interview_id: str, event: str) -> None:
    body = json.dumps(payload(interview_id, event), separators=(",", ":")).encode()
    for attempt, delay in enumerate(RETRY_DELAYS, start=1):
        time.sleep(delay)
        ts = str(int(time.time()))
        try:
            r = requests.post(config.WEBHOOK_URL, data=body, timeout=10, headers={
                "Content-Type": "application/json",
                "User-Agent": "AI-Interview-Webhook/1.0",
                "X-Moxiv-Event": event,
                "X-Moxiv-Timestamp": ts,
                "X-Moxiv-Signature": sign(body, ts, config.WEBHOOK_SECRET),
            })
            if r.status_code < 300:
                log.info("webhook %s for %s delivered", event, interview_id)
                return
            log.warning("webhook %s for %s: HTTP %s (attempt %d)",
                        event, interview_id, r.status_code, attempt)
        except requests.RequestException as exc:
            log.warning("webhook %s for %s failed (attempt %d): %s",
                        event, interview_id, attempt, exc)
    log.error("webhook %s for %s gave up after %d attempts",
              event, interview_id, len(RETRY_DELAYS))
