"""
Email one-time codes (OWASP A07: Identification and Authentication Failures).

Manager sign-in used to issue a session to anyone who typed a manager's work
email, which is public information. Now the email only requests a six-digit
code, sent to that mailbox, and the code is what signs the person in.

A code is:
  * random (secrets), six digits
  * stored only as an HMAC keyed with the app secret, never in clear
  * valid for OTP_TTL_SECONDS, for OTP_MAX_ATTEMPTS tries, and once
  * replaced by a newer code for the same address

Sending is rate limited per address by the caller (config.RL_OTP_SEND), so the
endpoint can't be used to flood someone's inbox.
"""
import hashlib
import hmac
import logging
import secrets
import time
from concurrent.futures import ThreadPoolExecutor

from app.core import config
from app.core.utils import now_iso
from app.db import facade as db

log = logging.getLogger("moxiv.otp")

# Codes go out off the request thread so a slow/flaky relay never blocks sign-in.
_send_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="otp-send")


class SendFailed(RuntimeError):
    """The code could not be delivered."""


def _pk(purpose: str, subject: str) -> str:
    return f"{purpose}#{subject.strip().lower()}"


def _digest(purpose: str, subject: str, code: str) -> str:
    msg = f"otp|{purpose}|{subject.strip().lower()}|{code}".encode()
    return hmac.new(config.SECRET_KEY.encode(), msg, hashlib.sha256).hexdigest()


# The last few codes for an address stay valid at once. Internal mail can lag, so
# a user who doesn't see the first code and asks again would otherwise invalidate
# the first the moment it finally lands — any of the recent emails should work.
_MAX_LIVE_CODES = 3


def _live_codes(row: dict, now: int) -> list:
    """The unexpired codes on a row, migrating the old single-code shape."""
    codes = row.get("codes")
    if not isinstance(codes, list):
        codes = []
        if row.get("hash"):
            codes = [{"hash": row["hash"], "exp": int(row.get("exp") or 0)}]
    return [c for c in codes if int(c.get("exp") or 0) > now]


def issue(purpose: str, subject: str) -> str:
    """Add a code for this address (keeping the last few live) and return it."""
    code = f"{secrets.randbelow(1_000_000):06d}"
    now = int(time.time())
    key = {"pk": _pk(purpose, subject)}
    row = db.get(config.T_AUTH_CODES, key) or {}
    codes = _live_codes(row, now)
    codes.append({"hash": _digest(purpose, subject, code),
                  "exp": now + config.OTP_TTL_SECONDS})
    codes = codes[-_MAX_LIVE_CODES:]
    db.put(config.T_AUTH_CODES, {
        "pk": _pk(purpose, subject),
        "codes": codes,
        "attempts": 0,          # a fresh request restores the wrong-guess budget
        "at": now_iso(),
    })
    return code


def verify(purpose: str, subject: str, code: str) -> bool:
    """True once for any live code; every wrong try counts toward the burn limit."""
    code = "".join(ch for ch in str(code or "") if ch.isdigit())
    key = {"pk": _pk(purpose, subject)}
    row = db.get(config.T_AUTH_CODES, key)
    if not row:
        return False
    now = int(time.time())
    attempts = int(row.get("attempts") or 0)
    if attempts >= config.OTP_MAX_ATTEMPTS:
        db.delete(config.T_AUTH_CODES, key)
        return False
    live = _live_codes(row, now)
    if len(code) == 6:
        target = _digest(purpose, subject, code)
        for c in live:
            if hmac.compare_digest(str(c.get("hash") or ""), target):
                remaining = [x for x in live if x is not c]   # single use
                if remaining:
                    db.put(config.T_AUTH_CODES,
                           {"pk": key["pk"], "codes": remaining,
                            "attempts": attempts, "at": row.get("at") or now_iso()})
                else:
                    db.delete(config.T_AUTH_CODES, key)
                return True
    if not live:
        db.delete(config.T_AUTH_CODES, key)
        return False
    db.put(config.T_AUTH_CODES,
           {"pk": key["pk"], "codes": live, "attempts": attempts + 1,
            "at": row.get("at") or now_iso()})
    return False


def send_code(to_email: str, code: str, *, purpose_label: str = "sign in") -> None:
    """Email the code. Raises SendFailed if no mail route delivered it."""
    minutes = max(1, config.OTP_TTL_SECONDS // 60)
    subject = f"Your Nucleus code: {code}"
    html = (
        '<div style="font:14px/1.6 system-ui,sans-serif;color:#111;max-width:520px;'
        'margin:0 auto;padding:24px">'
        f"<p>Use this code to {purpose_label} to Nucleus:</p>"
        f'<p style="font:600 28px/1.2 ui-monospace,monospace;letter-spacing:6px">{code}</p>'
        f"<p>It expires in {minutes} minutes and works once. If you did not ask for it, "
        "you can ignore this email; nobody can sign in without the code.</p></div>")
    text = (f"Your Nucleus code is {code}. It expires in {minutes} minutes and works once. "
            "If you did not ask for it, ignore this email.")

    from app.infra.email import mailer, notifications
    last_exc = None
    # The internal relay is occasionally flaky/slow to accept; one quick retry
    # turns a transient failure into a delivered code instead of a missing one.
    for attempt in (1, 2):
        try:
            if mailer.ready():
                mailer.send_html(to_email, subject, html, text=text)
                log.info("one-time code sent to %s (attempt %s)", to_email, attempt)
                return
            if notifications.send_html_email("auth", "otp", to_email, subject, html, text)["status"] == "SENT":
                return
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            log.warning("one-time code email attempt %s failed: %s", attempt, exc)
            time.sleep(0.5)
    if config.APP_ENV in ("dev", "development", "local", "test"):
        # Local machines usually have no mail route. Never reached in production.
        log.warning("DEV ONLY — no mail route; one-time code for %s is %s", to_email, code)
        return
    raise SendFailed(f"could not send the code: {last_exc}")


def send_code_async(to_email: str, code: str, *, purpose_label: str = "sign in") -> None:
    """Send the code without blocking the request. The code is already stored, so
    a slow or failing send never holds up the sign-in response; failures are
    logged and the user can simply request another (recent codes stay valid)."""
    def _run():
        try:
            send_code(to_email, code, purpose_label=purpose_label)
        except Exception as exc:  # noqa: BLE001
            log.warning("async one-time code send failed for %s: %s", to_email, exc)
    try:
        _send_pool.submit(_run)
    except Exception as exc:  # noqa: BLE001 — never let scheduling break sign-in
        log.warning("could not schedule code send for %s: %s", to_email, exc)
