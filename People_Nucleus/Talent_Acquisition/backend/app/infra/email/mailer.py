"""
Mail transport picker for the Culture Quotient invite.

Chooses between the internal SMTP relay (no external egress) and Microsoft Graph
based on EMAIL_BACKEND:
  auto  — relay if configured, else Graph
  relay — force the internal relay
  graph — force Microsoft Graph
"""
from app.core import config
from app.infra.email import graph_mail, relay_mail


def backend() -> str:
    b = (config.EMAIL_BACKEND or "auto").lower()
    if b in ("relay", "smtp"):
        return "relay"
    if b == "graph":
        return "graph"
    # auto
    if relay_mail.configured():
        return "relay"
    if graph_mail.configured():
        return "graph"
    return "none"


def ready() -> bool:
    return backend() in ("relay", "graph")


def send_html(to_email: str, subject: str, html: str, sender: str | None = None,
              text: str | None = None) -> dict:
    """Send an HTML email via the chosen backend. Raises on failure.
    `text` is an optional plain-text alternative (better deliverability)."""
    b = backend()
    if b == "relay":
        return relay_mail.send_html(to_email, subject, html, sender, text=text)
    if b == "graph":
        return graph_mail.send_mail(to_email, subject, html)
    raise RuntimeError(
        "email is not configured — set SMTP_RELAY_HOST (internal relay) "
        "or CQ_GRAPH_CLIENT_SECRET (Microsoft Graph).")


def status() -> dict:
    return {
        "backend": backend(),
        "relay_ready": relay_mail.configured(),
        "graph_ready": graph_mail.configured(),
        "ready": ready(),
    }
