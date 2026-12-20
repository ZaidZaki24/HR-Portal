"""
Outgoing email over SMTP — today only the candidate's sign-in code.

Configured with SMTP_HOST / SMTP_PORT / SMTP_SECURITY / SMTP_USERNAME /
SMTP_PASSWORD / SMTP_FROM. Callers send from a background thread (see
otp.send), so no response waits on the mail server.
"""
import smtplib
import ssl
from email.message import EmailMessage

from app import config


def configured() -> bool:
    return bool(config.SMTP_HOST and config.SMTP_FROM)


def send(to: str, subject: str, body: str) -> None:
    """Send one plain-text message now. Raises on failure."""
    msg = EmailMessage()
    msg["From"] = config.SMTP_FROM
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    context = ssl.create_default_context()
    if config.SMTP_SECURITY == "ssl":
        server = smtplib.SMTP_SSL(config.SMTP_HOST, config.SMTP_PORT, timeout=20, context=context)
    else:
        server = smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=20)
    with server:
        if config.SMTP_SECURITY == "starttls":
            server.starttls(context=context)
        if config.SMTP_USERNAME:
            server.login(config.SMTP_USERNAME, config.SMTP_PASSWORD)
        server.send_message(msg)

