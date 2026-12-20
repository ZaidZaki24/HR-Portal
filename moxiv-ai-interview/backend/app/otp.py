"""
One-time sign-in codes for CNIC entry.

A CNIC is not a secret, so entering with it alone proves nothing. The candidate
gives their CNIC, gets a 6-digit code at the email address Nucleus booked the
interview under, and only CNIC + code opens it. Each code:

- is bound to one interview (stored under its id, the CNIC alongside),
- expires after OTP_MINUTES, is burned on first use and after OTP_MAX_TRIES
  wrong guesses, and is replaced by any newer code for that interview,
- is never stored in clear (an HMAC under the app secret) and never returned.
"""
import hashlib
import hmac
import logging
import secrets
import threading
import time

from app import config, db, mailer

log = logging.getLogger("interview.otp")

DIGITS = 6

_MAIL = """Your sign-in code for the {company} AI interview is:

    {code}

It expires in {minutes} minutes and works once. Enter it on the interview page
together with your CNIC.

If you didn't ask for this code, you can ignore this email: nobody can open
your interview without it.
"""


def _digest(interview_id: str, code: str) -> str:
    return hmac.new(config.SECRET_KEY.encode(), f"otp|{interview_id}|{code}".encode(),
                    hashlib.sha256).hexdigest()


def issue(interview_id: str, cnic: str) -> str:
    """A fresh code for this interview; any earlier one stops working."""
    code = f"{secrets.randbelow(10 ** DIGITS):0{DIGITS}d}"
    db.put("otps", interview_id, {
        "interview_id": interview_id, "cnic": cnic, "digest": _digest(interview_id, code),
        "expires_at": time.time() + config.OTP_MINUTES * 60, "tries": 0})
    return code


def send(interview_id: str, cnic: str, email: str) -> None:
    """
    Issue a code and email it, on a background thread. The request that asked
    for it then takes the same time whether or not the CNIC had an interview —
    the timing can't tell anyone who has been invited.
    """
    def run():
        code = issue(interview_id, cnic)
        try:
            mailer.send(email, f"{config.COMPANY_NAME} interview: your sign-in code",
                        _MAIL.format(company=config.COMPANY_NAME, code=code,
                                     minutes=config.OTP_MINUTES))
            log.info("sign-in code emailed for interview %s", interview_id)
        except Exception as exc:  # noqa: BLE001 — never surfaces to the caller
            log.error("could not email the sign-in code for interview %s: %s", interview_id, exc)

    threading.Thread(target=run, name="otp-mail", daemon=True).start()


def redeem(interview_id: str, cnic: str, code: str) -> bool:
    """True once for the right code within its lifetime; the code is gone after."""
    ok = False

    def check(doc):
        nonlocal ok
        if not doc or doc.get("spent"):
            return None                                   # nothing to change
        if time.time() > doc["expires_at"]:
            return {**doc, "spent": True}
        if (hmac.compare_digest(doc["cnic"], cnic)
                and hmac.compare_digest(doc["digest"], _digest(interview_id, code))):
            ok = True
            return {**doc, "spent": True}                 # single use
        tries = doc["tries"] + 1
        return {**doc, "tries": tries, "spent": tries >= config.OTP_MAX_TRIES}

    db.mutate("otps", interview_id, check)                # atomic: two guesses can't race
    return ok
