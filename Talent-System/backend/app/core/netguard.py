"""
Outbound URL guard (OWASP A10:2021 Server-Side Request Forgery, part of A01:2025).

Staff can register webhook URLs that the server then calls. Without a check,
that is a way to make the API reach anything it can reach: the cloud metadata
service, the database, other pods, the corporate network over the VPN.

A URL is allowed only when:
  * it is https (http only if WEBHOOK_ALLOW_HTTP, for local testing)
  * it carries no credentials and uses the default port
  * every address its host resolves to is public: not private, loopback,
    link-local, multicast, reserved or unspecified
  * if WEBHOOK_ALLOWED_HOSTS is set, its host is one of them

The check runs when a webhook is registered and again before every delivery,
since a hostname can be re-pointed after it was approved (DNS rebinding), and
deliveries never follow redirects.
"""
import ipaddress
import socket
from urllib.parse import urlsplit

from app.core import config


class BlockedUrl(ValueError):
    """The URL may not be called from the server."""


def _public(ip: str) -> bool:
    """Globally routable unicast only. is_global already excludes private,
    loopback, link-local (incl. 169.254.169.254 metadata), reserved,
    unspecified and carrier-grade NAT ranges."""
    addr = ipaddress.ip_address(ip.split("%", 1)[0])
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    return addr.is_global and not addr.is_multicast


def check_path(path: str) -> str:
    """A path to append to a fixed upstream base (Moxiv, Culture Quotient). IDs
    from the request end up in it, so it may not climb out of the endpoint it
    names ("..", encoded slashes or dots) or add a query of its own."""
    p = str(path or "")
    if not p.startswith("/") or any(c in p for c in "?#\\\r\n\t ") or "%" in p:
        raise BlockedUrl("invalid upstream path")
    if any(seg in (".", "..") for seg in p.split("/")):
        raise BlockedUrl("invalid upstream path")
    return p


def check_url(url: str) -> str:
    """Return the URL if the server may call it, else raise BlockedUrl."""
    url = str(url or "").strip()
    if len(url) > 2048:
        raise BlockedUrl("URL is too long")
    parts = urlsplit(url)
    schemes = ("https", "http") if config.WEBHOOK_ALLOW_HTTP else ("https",)
    if parts.scheme not in schemes:
        raise BlockedUrl("Webhook URLs must use https")
    if parts.username or parts.password:
        raise BlockedUrl("Webhook URLs may not contain credentials")
    host = (parts.hostname or "").lower()
    if not host:
        raise BlockedUrl("Webhook URL has no host")
    if parts.port not in (None, 443) and not (config.WEBHOOK_ALLOW_HTTP and parts.port == 80):
        raise BlockedUrl("Webhook URLs must use the default port")
    if config.WEBHOOK_ALLOWED_HOSTS and host not in config.WEBHOOK_ALLOWED_HOSTS:
        raise BlockedUrl("That host is not on the webhook allowlist")
    try:
        infos = socket.getaddrinfo(host, parts.port or 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise BlockedUrl("Webhook host does not resolve") from None
    addrs = {info[4][0] for info in infos}
    if not addrs or not all(_public(a) for a in addrs):
        raise BlockedUrl("Webhook URLs must point to a public internet address")
    return url
