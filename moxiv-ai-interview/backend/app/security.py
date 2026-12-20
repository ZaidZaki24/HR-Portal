"""
Sessions, API keys and rate limiting.

Sessions are short-lived signed tokens:

    candidate  minted when someone registers for an interview; it is scoped to
               that ONE interview, so a candidate can never read or write
               anyone else's session. It travels only in an HttpOnly cookie,
               so no script on the page can read it
    invite     the link a candidate is sent. POST /api/interview/begin
               exchanges it for a candidate session — together with the CNIC
               when the interview was booked under one, so then neither a
               forwarded email nor a known CNIC is enough

The admin API has no sign-in of its own: hiring is run from Nucleus, which
calls it with a named key in the X-Moxiv-Api-Key header (config.API_KEYS), from
inside the cluster — requests that came through the public route are refused.
"""
import hmac
import ipaddress
import logging
import re
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Cookie, Header, HTTPException, Request, Response
from jwt import PyJWTError

from app import config

log = logging.getLogger("interview.security")


# ══ Tokens ═════════════════════════════════════════════════════════════════
def create_token(claims: dict, minutes: int) -> str:
    now = datetime.now(timezone.utc)
    payload = {**claims, "iat": now, "exp": now + timedelta(minutes=minutes)}
    return jwt.encode(payload, config.SECRET_KEY, algorithm=config.ALGORITHM)


def _decode(authorization: str | None) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not signed in")
    try:
        return jwt.decode(authorization.split(" ", 1)[1], config.SECRET_KEY,
                          algorithms=[config.ALGORITHM])
    except PyJWTError:
        raise HTTPException(status_code=401, detail="Session expired — please start again")


def candidate_token(interview_id: str) -> str:
    return create_token({"role": "candidate", "iid": interview_id},
                        config.CANDIDATE_TOKEN_MINUTES)


def invite_token(interview_id: str, minutes: int | None = None) -> str:
    return create_token({"role": "invite", "iid": interview_id},
                        minutes or config.INVITE_TOKEN_HOURS * 60)


# ══ Candidate session cookie ════════════════════════════════════════════════
SESSION_COOKIE = "moxiv_session"
# Sent by the website with every interview call. A page on another site can't
# add a custom header without a CORS preflight, which this API refuses — a
# second guard against cross-site requests, on top of SameSite=Strict.
CLIENT_HEADER = "X-Moxiv-Client"


def set_session(response: Response, interview_id: str) -> None:
    response.set_cookie(
        SESSION_COOKIE, candidate_token(interview_id),
        max_age=config.CANDIDATE_TOKEN_MINUTES * 60, path="/api",
        httponly=True, secure=config.SESSION_COOKIE_SECURE, samesite="strict")


def clear_session(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/api", httponly=True,
                           secure=config.SESSION_COOKIE_SECURE, samesite="strict")


def invited_interview(token: str) -> str:
    """The interview an invitation link is for, or 401."""
    claims = _decode(f"Bearer {token}")
    if claims.get("role") != "invite" or not claims.get("iid"):
        raise HTTPException(status_code=401, detail="Session expired — please start again")
    return claims["iid"]


def api_client(key: str) -> str | None:
    """
    The name of the system holding `key`, or None. Every configured key is
    compared, in constant time, so the timing says nothing about how close a
    guess came or which key it resembled.
    """
    found = None
    for known, name in config.API_KEYS.items():
        if hmac.compare_digest(key.encode(), known.encode()):
            found = name
    return found


def via_public_route(headers) -> bool:
    """
    Whether a request came in through the platform's router (the public site).
    The router always adds forwarding headers; a call from inside the cluster
    straight to the API service has none, and an outside caller can't remove them.
    """
    return any(h in headers for h in ("x-forwarded-for", "forwarded", "x-forwarded-host"))


def require_admin(request: Request,
                  x_moxiv_api_key: str | None = Header(default=None)) -> dict:
    if x_moxiv_api_key is None:
        raise HTTPException(status_code=401, detail="API key required")
    client = api_client(x_moxiv_api_key)
    if not client:
        rate_limit(request, "api-key", config.RL_API_KEY)
        raise HTTPException(status_code=401, detail="Invalid API key")
    log.info("api key %s: %s %s", client, request.method, request.url.path)
    return {"role": "admin", "client": client}


# ══ CNIC ═══════════════════════════════════════════════════════════════════
_CNIC_RX = re.compile(r"^\d{5}-?\d{7}-?\d$")


def normalize_cnic(value: str) -> str:
    """13 digits, with or without the usual dashes (35202-1234567-1)."""
    v = "".join(str(value or "").split())
    if not _CNIC_RX.match(v):
        raise ValueError("A CNIC is 13 digits, e.g. 35202-1234567-1")
    return v.replace("-", "")


def cnic_matches(stored: str, given: str) -> bool:
    try:
        given = normalize_cnic(given)
    except ValueError:
        return False
    return bool(stored) and hmac.compare_digest(stored.encode(), given.encode())


def require_candidate(moxiv_session: str | None = Cookie(default=None),
                      x_moxiv_client: str | None = Header(default=None)) -> str:
    """The interview id this candidate session is allowed to touch."""
    if not moxiv_session:
        raise HTTPException(status_code=401, detail="Not signed in")
    if not x_moxiv_client:
        raise HTTPException(status_code=403, detail="Interview session required")
    claims = _decode(f"Bearer {moxiv_session}")
    if claims.get("role") != "candidate" or not claims.get("iid"):
        raise HTTPException(status_code=403, detail="Interview session required")
    return claims["iid"]


# ══ Rate limiting ══════════════════════════════════════════════════════════
class RateLimiter:
    """
    In-process sliding window. Counts requests seen by THIS process, which is
    the whole deployment for this app. `block_seconds` adds a penalty box so a
    slow, steady key guesser cannot simply pace itself to the window.
    """

    def __init__(self):
        self._hits: dict[str, deque] = defaultdict(deque)
        self._blocked: dict[str, float] = {}
        self._lock = threading.Lock()

    def check(self, bucket: str, limit: int, window: int,
              block_seconds: int = 0) -> tuple[bool, int]:
        now = time.time()
        with self._lock:
            until = self._blocked.get(bucket)
            if until:
                if now < until:
                    return False, int(until - now) + 1
                del self._blocked[bucket]

            q = self._hits[bucket]
            while q and q[0] < now - window:
                q.popleft()
            if len(q) >= limit:
                if block_seconds:
                    self._blocked[bucket] = now + block_seconds
                    q.clear()
                    return False, block_seconds
                return False, int(window - (now - q[0])) + 1
            q.append(now)

            if len(self._hits) > 4096:
                for k in [k for k, v in self._hits.items() if not v]:
                    del self._hits[k]
            return True, 0


limiter = RateLimiter()


def client_ip(request: Request) -> str:
    """
    Caller IP. Only the LAST X-Forwarded-For hop is trusted — that is the one
    the reverse proxy (the OpenShift router) observed; anything before it is
    whatever the caller claimed.

    The router adds its hop as a SEPARATE header line after any the caller sent,
    so every X-Forwarded-For line is read, in order. Reading only the first line
    (headers.get) returned the caller's own spoofed value, which is how the VAPT
    bypassed the per-IP limits (VULN-005). A last hop that is not a valid IP
    address is ignored rather than trusted.
    """
    parts = [p.strip() for line in request.headers.getlist("x-forwarded-for")
             for p in line.split(",") if p.strip()]
    if parts:
        try:
            return str(ipaddress.ip_address(parts[-1]))
        except ValueError:
            log.warning("ignoring malformed X-Forwarded-For hop %r", parts[-1][:60])
    return getattr(request.client, "host", "") or "unknown"


def rate_limit(request: Request, name: str, rule: tuple[int, int, int]) -> None:
    rate_limit_bucket(f"{name}:{client_ip(request)}", rule)


def rate_limit_bucket(bucket: str, rule: tuple[int, int, int]) -> None:
    """Rate-limit on any key — e.g. one invitation, whichever IPs try it."""
    if not config.RATE_LIMIT_ENABLED:
        return
    limit, window, block = rule
    ok, retry = limiter.check(bucket, limit, window, block)
    if not ok:
        raise HTTPException(status_code=429, detail="Too many requests — please slow down",
                            headers={"Retry-After": str(retry)})
