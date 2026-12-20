"""
Internal SMTP-relay mailer for the Culture Quotient invite.

Sends HTML mail through an internal, unauthenticated smart-host (e.g. the
corporate relay on port 25). This needs NO external egress and no Microsoft
Graph, so it works on clusters where outbound TLS to the public internet is
firewalled but the internal relay is reachable.

Configured when SMTP_RELAY_HOST is set. The envelope sender defaults to the
Culture Quotient mailbox; the relay must be willing to accept that From (ours
does — it returns 250 for that sender to both internal and external recipients).
"""
import logging
import smtplib
import time
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr, make_msgid, formatdate

from app.core import config

log = logging.getLogger("moxiv.relaymail")


def configured() -> bool:
    return bool(config.SMTP_RELAY_HOST)


def send_html(to_email: str, subject: str, html: str, sender: str | None = None,
              text: str | None = None) -> dict:
    """Send an HTML email through the internal relay. Raises on failure.
    Sends multipart/alternative (plain + HTML) when `text` is given — plain-text
    alternatives land in the inbox more reliably than HTML-only."""
    if not configured():
        raise RuntimeError("SMTP relay is not configured — set SMTP_RELAY_HOST.")
    if not to_email or "@" not in to_email:
        raise RuntimeError(f"invalid recipient: {to_email!r}")
    frm = sender or config.SMTP_RELAY_FROM or config.CQ_GRAPH_SENDER
    if not frm or "@" not in frm:
        raise RuntimeError("no sender address for the relay — set SMTP_RELAY_FROM.")

    if text:
        msg = MIMEMultipart("alternative")
        msg.attach(MIMEText(text, "plain", "utf-8"))
        msg.attach(MIMEText(html, "html", "utf-8"))
    else:
        msg = MIMEText(html, "html", "utf-8")
    msg["Subject"] = subject
    msg["From"] = formataddr((config.MAIL_SENDER_NAME or "Nucleus", frm))
    msg["To"] = to_email
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=frm.split("@")[-1])

    # One reconnect retry: the relay occasionally drops/refuses the first attempt.
    last_exc = None
    for attempt in (1, 2):
        try:
            with smtplib.SMTP(config.SMTP_RELAY_HOST, config.SMTP_RELAY_PORT, timeout=20) as s:
                s.ehlo()
                if config.SMTP_RELAY_STARTTLS and s.has_extn("starttls"):
                    s.starttls()
                    s.ehlo()
                s.sendmail(frm, [to_email], msg.as_string())
            log.info("mail sent to %s via relay %s:%s (attempt %s)", to_email,
                     config.SMTP_RELAY_HOST, config.SMTP_RELAY_PORT, attempt)
            return {"status": "SENT", "via": "relay"}
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            log.warning("relay send attempt %s to %s failed: %s", attempt, to_email, exc)
            time.sleep(0.5)
    raise RuntimeError(f"relay send failed after retries: {last_exc}")
