"""
Authentication & tenancy resolution.

- Candidates: redeem a signed invite link (magic-link token) -> short-lived JWT.
  No OTP, no CNIC. The invite token itself carries tenant_id + job_id + email.
- Staff (recruiter / tenant admin): JWT minted after Cognito login (Cognito
  verification is stubbed here behind `verify_staff_token` — swap in JWKS
  validation for production).
- Super admin: same JWT with role=super_admin; the only role allowed to cross
  the tenant boundary.
"""
import logging
import threading
import time
import uuid
from datetime import datetime, timedelta

from fastapi import Header, HTTPException, Request
import jwt
from jwt import PyJWTError

from app.core import config
from app.core.utils import now_iso, new_id

log = logging.getLogger("moxiv.auth")


# ── Token creation ─────────────────────────────────────────────────────────
def create_access_token(data: dict, minutes: int | None = None) -> str:
    to_encode = data.copy()
    exp = datetime.utcnow() + timedelta(minutes=minutes or config.ACCESS_TOKEN_EXPIRE_MINUTES)
    # typ keeps a session token from being accepted where a link token is
    # expected (and the reverse); jti names this token so sign-out can revoke it.
    to_encode.update({"exp": exp, "iat": datetime.utcnow(), "typ": "access",
                      "jti": uuid.uuid4().hex})
    return jwt.encode(to_encode, config.SECRET_KEY, algorithm=config.ALGORITHM)


def create_invite_token(tenant_id: str, job_id: str, email: str) -> str:
    """Signed single-use-ish invite link payload emailed to the candidate."""
    exp = datetime.utcnow() + timedelta(hours=config.INVITE_TOKEN_EXPIRE_HOURS)
    payload = {
        "typ": "invite",
        "tenant_id": tenant_id,
        "job_id": job_id,
        "email": email,
        "invite_id": new_id("inv"),
        "exp": exp,
    }
    return jwt.encode(payload, config.SECRET_KEY, algorithm=config.ALGORITHM)


def decode_token(token: str, purpose: str = "access") -> dict:
    """
    Verify a token issued by this API for `purpose` ("access" for sessions,
    "invite" for candidate invite links).

    The reason for a failure is logged, never returned: "Signature has expired"
    versus "Signature verification failed" tells a prober which of their forged
    tokens came closest.
    """
    required = ["exp", "iat"] if purpose == "access" else ["exp"]
    try:
        claims = jwt.decode(token or "", config.SECRET_KEY, algorithms=[config.ALGORITHM],
                            options={"require": required})
    except PyJWTError as exc:
        log.info("token rejected: %s", type(exc).__name__)
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    # Every signed link (scheduling, interview, invite) shares the signing key,
    # so the type is what stops one kind being used as another. Sessions issued
    # before types existed carry none and stay valid until they expire.
    typ = claims.get("typ")
    if purpose == "access" and typ not in (None, "access"):
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    if purpose != "access" and typ != purpose:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    # Mass invalidation (OWASP A07). A JWT is stateless and stays valid until it
    # expires, so after a compromise there is otherwise no way to log everyone
    # out. Raising TOKEN_EPOCH past a token's issue time revokes it.
    if config.TOKEN_EPOCH:
        issued = claims.get("iat")
        if not issued or int(issued) < config.TOKEN_EPOCH:
            raise HTTPException(
                status_code=401,
                detail="Session invalidated — please sign in again.")
    if purpose == "access" and claims.get("jti") and is_revoked(claims["jti"]):
        raise HTTPException(status_code=401, detail="Session ended — please sign in again.")
    return claims


# ── Sign-out (OWASP A07) ────────────────────────────────────────────────────
# A revoked token id is kept until the token would have expired anyway. The
# answer for each id is cached briefly per process: revocation is immediate on
# the pod that signed the user out and reaches the others within that window.
_REVOKED_CACHE_SECONDS = 30
_revoked_cache: dict[str, tuple[float, bool]] = {}
_revoked_lock = threading.Lock()


def revoke(claims: dict) -> None:
    jti, exp = claims.get("jti"), claims.get("exp")
    if not jti:
        return
    from app.db import facade as db
    db.put(config.T_REVOKED_TOKENS, {"pk": "jti#" + jti, "exp": int(exp or 0),
                                     "sub": str(claims.get("sub") or ""), "at": now_iso()})
    with _revoked_lock:
        _revoked_cache[jti] = (time.monotonic(), True)


def is_revoked(jti: str) -> bool:
    now = time.monotonic()
    with _revoked_lock:
        hit = _revoked_cache.get(jti)
        if hit and (hit[1] or now - hit[0] < _REVOKED_CACHE_SECONDS):
            return hit[1]
    try:
        from app.db import facade as db
        revoked = bool(db.get(config.T_REVOKED_TOKENS, {"pk": "jti#" + jti}))
    except Exception as exc:  # noqa: BLE001 — a store outage must not sign everyone out
        log.warning("revocation check failed: %s", exc)
        return False
    with _revoked_lock:
        if len(_revoked_cache) > 20000:
            _revoked_cache.clear()
        _revoked_cache[jti] = (now, revoked)
    return revoked


# ── Browser sessions: HttpOnly cookies (OWASP A07 / XSS impact) ─────────────
# The browser never holds the token where script can read it: sign-in sets it
# as an HttpOnly, SameSite=Strict cookie on the API host, and the frontend
# keeps only a non-secret marker (role, name, expiry) for display. Injected
# script can't steal a session it can't read.
#
# Cross-site request forgery: the frontend and API are different origins on
# the same site, and other apps on that site could make the browser send the
# cookie. So a cookie is only accepted together with the X-Requested-With
# header below. A page on any other origin can't add that header without a
# CORS preflight, which the origin allowlist refuses.
#
# Non-browser clients (tests, integrations) keep using Authorization: Bearer,
# which is not sent automatically and needs no such check.
BROWSER_HEADER = "x-requested-with"
BROWSER_VALUE = "nucleus"
_COOKIE_BASE = {"session": "nucleus_session", "careers": "nucleus_careers"}


def cookie_name(kind: str = "session") -> str:
    # __Host- binds the cookie to the API host, https and path / (browsers
    # refuse it otherwise); plain http local development can't use it.
    base = _COOKIE_BASE[kind]
    return f"__Host-{base}" if config.SESSION_COOKIE_SECURE else base


def is_browser(request) -> bool:
    return (request.headers.get(BROWSER_HEADER) or "").lower() == BROWSER_VALUE


def request_token(request, kind: str = "session", strict: bool = True) -> str | None:
    """The token a request carries: Authorization: Bearer, else the session
    cookie (only with the browser header). strict=False returns None instead
    of raising, for middleware that only wants to know."""
    authz = request.headers.get("authorization") or ""
    if authz.startswith("Bearer "):
        token = authz.split(" ", 1)[1].strip()
        if token:
            return token
    cookie = request.cookies.get(cookie_name(kind))
    if cookie:
        if is_browser(request):
            return cookie
        if strict:
            raise HTTPException(status_code=403, detail="Missing request header")
        return None
    if strict:
        raise HTTPException(status_code=401, detail="Missing bearer token")
    return None


def issue_session(request, response, claims: dict, kind: str = "session") -> dict:
    """Mint a session for these claims. A browser gets it as an HttpOnly cookie
    and only a display marker in the body; any other client gets the token."""
    token = create_access_token(claims)
    if not is_browser(request):
        return {"access_token": token}
    minutes = config.ACCESS_TOKEN_EXPIRE_MINUTES
    response.set_cookie(cookie_name(kind), token, max_age=minutes * 60, path="/",
                        secure=config.SESSION_COOKIE_SECURE, httponly=True, samesite="strict")
    return {"session": {
        "role": claims.get("role"), "tenant_id": claims.get("tenant_id"),
        "name": claims.get("name"), "email": claims.get("email"),
        "sub": claims.get("sub") if claims.get("role") != "candidate" else None,
        "expires_at": int(time.time()) + minutes * 60,
    }}


def clear_session(response, kind: str = "session") -> None:
    response.delete_cookie(cookie_name(kind), path="/", secure=config.SESSION_COOKIE_SECURE,
                           httponly=True, samesite="strict")


# ── Dependencies (FastAPI) ─────────────────────────────────────────────────
def _bearer(authorization: str) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing bearer token")
    return token


def current_applicant(request: Request) -> dict:
    """A self-serve careers-site candidate (email/password account). Distinct from
    `current_candidate`, which is an invite-token interview candidate."""
    payload = decode_token(request_token(request, "careers"))
    if payload.get("role") != "applicant":
        raise HTTPException(status_code=403, detail="Applicant sign-in required")
    if not payload.get("email"):
        raise HTTPException(status_code=403, detail="Token missing account")
    return payload


def current_candidate(request: Request) -> dict:
    payload = decode_token(request_token(request))
    if payload.get("role") != "candidate":
        raise HTTPException(status_code=403, detail="Candidate token required")
    if not payload.get("tenant_id"):
        raise HTTPException(status_code=403, detail="Token missing tenant")
    return payload


STAFF_ROLES = {"recruiter", "hiring_manager", "line_manager", "hod", "tenant_admin", "super_admin", "admin", "hr", "hrbp", "ta"}
PLATFORM_ROLES = {"super_admin", "admin"}
# A signed-in *person* with a work email: every staff role plus a plain employee.
# Backs the self-service /me/* pages (resignation, referral) and the internal
# talent marketplace, which an employee is meant to browse.
PERSON_ROLES = STAFF_ROLES | {"employee"}


def current_staff(request: Request) -> dict:
    """Any staff role. Tenant-scoped. An employee an admin has given a feature
    (People & permissions) also gets through, for that feature's routes only."""
    payload = decode_token(request_token(request))
    role = payload.get("role")
    if role not in STAFF_ROLES:
        from app.core import permissions
        if not (role == "employee" and payload.get("email")
                and permissions.allows_route(payload, request.method, request.url.path)):
            raise HTTPException(status_code=403, detail="Staff token required")
    if role != "super_admin" and not payload.get("tenant_id"):
        raise HTTPException(status_code=403, detail="Token missing tenant")
    return payload


def current_super_admin(request: Request) -> dict:
    """Platform (cross-tenant) access. The single 'admin' role qualifies too."""
    payload = decode_token(request_token(request))
    if payload.get("role") not in PLATFORM_ROLES:
        raise HTTPException(status_code=403, detail="Admin access required")
    return payload


def current_person(request: Request) -> dict:
    """Any signed-in person who has a work email — staff of any kind OR a plain
    employee. Backs the self-service /me/* endpoints (resignation, referral),
    which identify the submitter by their email."""
    payload = decode_token(request_token(request))
    if payload.get("role") not in PERSON_ROLES:
        raise HTTPException(status_code=403, detail="Sign-in required")
    if not payload.get("email"):
        raise HTTPException(status_code=403, detail="This sign-in has no email on file")
    if not payload.get("tenant_id"):
        raise HTTPException(status_code=403, detail="Token missing tenant")
    return payload


def current_mobility_user(request: Request) -> dict:
    """Staff OR a plain employee — for browsing the internal talent marketplace.
    (No email requirement, so the CNIC-based admin still qualifies.)"""
    payload = decode_token(request_token(request))
    if payload.get("role") not in PERSON_ROLES:
        raise HTTPException(status_code=403, detail="Sign-in required")
    if not payload.get("tenant_id"):
        raise HTTPException(status_code=403, detail="Token missing tenant")
    return payload


def resolve_tenant(payload: dict, requested_tenant: str | None = None) -> str:
    """
    Tenant for a request. For staff/candidates it comes from the verified token.
    Super admin may target any tenant via `requested_tenant` (X-Tenant-Id header).
    """
    if payload.get("role") == "super_admin":
        if not requested_tenant:
            raise HTTPException(status_code=400, detail="Super admin must specify X-Tenant-Id")
        return requested_tenant
    tenant = payload.get("tenant_id")
    if requested_tenant and requested_tenant != tenant:
        raise HTTPException(status_code=403, detail="Tenant mismatch")
    return tenant
