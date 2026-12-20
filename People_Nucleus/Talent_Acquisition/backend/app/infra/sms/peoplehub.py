"""
Jazz PeopleHub SMS gateway client.

Sends plain-text SMS to candidates via the People Experience gateway
(sender mask 5002). The endpoint is on the Jazz network and needs:

  * HTTP Basic auth (WWW-Authenticate: Basic realm="Peoplehub")  -> username/password
  * an `authKey` body field                                      -> shared API key
  * contactNum in 03XXXXXXXXX form, msg <= 250 chars plain text

Nothing is sent unless config.SMS_ENABLED is on AND all three credentials are
configured, so the integration stays dark until it is wired up by ops.
"""
import logging
import re

import requests
from requests.auth import HTTPBasicAuth

from app.core import config

log = logging.getLogger("moxiv.sms")


def normalize_msisdn(raw: str) -> str:
    """Return the number in PeopleHub's 03XXXXXXXXX form, or '' if it can't be
    made valid. Accepts 0306-8342788, +923068342788, 923068342788, 3068342788…"""
    d = re.sub(r"\D", "", raw or "")
    if d.startswith("0092"):
        d = d[4:]
    elif d.startswith("92") and len(d) == 12:
        d = d[2:]
    if len(d) == 10 and d.startswith("3"):   # 3068342788 -> 03068342788
        d = "0" + d
    return d if (len(d) == 11 and d.startswith("03")) else ""


def configured() -> bool:
    return bool(config.PEOPLEHUB_SMS_USERNAME and config.PEOPLEHUB_SMS_PASSWORD
                and config.PEOPLEHUB_SMS_AUTH_KEY)


def send(contact_num: str, msg: str) -> dict:
    """Send one SMS. Returns {ok, status, detail}; never raises (a failed SMS
    must not break the flow that triggered it)."""
    num = normalize_msisdn(contact_num)
    if not num:
        return {"ok": False, "status": "bad_number", "detail": f"invalid number: {contact_num!r}"}
    text = (msg or "").strip()[:config.SMS_MAX_LEN]
    if not configured():
        return {"ok": False, "status": "not_configured",
                "detail": "PEOPLEHUB_SMS_USERNAME / PASSWORD / AUTH_KEY not set"}
    try:
        r = requests.post(
            config.PEOPLEHUB_SMS_URL,
            auth=HTTPBasicAuth(config.PEOPLEHUB_SMS_USERNAME, config.PEOPLEHUB_SMS_PASSWORD),
            data={"contactNum": num, "msg": text, "authKey": config.PEOPLEHUB_SMS_AUTH_KEY},
            timeout=config.PEOPLEHUB_SMS_TIMEOUT)
        body = (r.text or "")[:300]
        ok = r.status_code == 200 and ('"200"' in r.text or "successfully done" in r.text.lower())
        if not ok:
            log.warning("PeopleHub SMS to %s -> HTTP %s: %s", num, r.status_code, body)
        return {"ok": ok, "status": str(r.status_code), "detail": body}
    except Exception as exc:  # noqa: BLE001
        log.warning("PeopleHub SMS error for %s: %s", num, exc)
        return {"ok": False, "status": "error", "detail": str(exc)[:200]}


# ── message templates (plain text, <= 250 chars) ────────────────────────────
def _first_name(full: str) -> str:
    full = (full or "").strip()
    return full.split()[0] if full else "there"


def tpl_interview_invite(name: str, role: str) -> str:
    """Stage 1 — candidate must pick an interview slot."""
    return (f"Hi {_first_name(name)}, we'd like to invite you to interview for "
            f"{role or 'the role'} at JazzWorld. Please check your email and use the "
            f"link to choose a suitable time.")


def tpl_application_update(name: str, role: str) -> str:
    """Stage 2 — there is an update on the application after the interview."""
    return (f"Hi {_first_name(name)}, thank you for interviewing with JazzWorld. "
            f"We've emailed you an update on your application for {role or 'the role'}. "
            f"Please check your inbox for details.")


def tpl_offer(name: str, role: str) -> str:
    """Stage 3 — candidate is selected / offered the role."""
    return (f"Congratulations, {_first_name(name)}! We're pleased to offer you the "
            f"{role or 'role'} position at JazzWorld. Please check your email for your "
            f"offer and next steps.")
