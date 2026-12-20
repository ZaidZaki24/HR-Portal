"""
Object-level access control (OWASP A01:2025 — Broken Access Control).

Tenant isolation was already correct: auth.resolve_tenant refuses a mismatched
X-Tenant-Id with 403. What was missing is the layer below it — ownership of a
specific object.

Every candidate-facing interview endpoint took `interview_id` straight from the
request body and used it with only the caller's tenant for scoping. A valid
candidate token is therefore enough to act on ANOTHER candidate's interview in
the same tenant: submit answers into it, push integrity events at it, upload
frames under its key prefix, or mark it complete so the victim's session ends
mid-interview. That is a textbook IDOR, and the fix is to check the object's
owner against the token on every request rather than trusting the identifier.

Deny by default: a missing interview, a missing owner field, or a token without
a candidate_id all fail closed.
"""
import logging
import re

from app.core import config
from app.db import facade as db
from app.core.utils import from_dynamo

log = logging.getLogger("moxiv.access")


class Forbidden(Exception):
    """Caller is authenticated but not entitled to this object."""


class NotFound(Exception):
    """Object does not exist (or is not visible to this tenant)."""


def load_interview(me: dict, interview_id: str) -> dict:
    """
    Fetch an interview the caller is entitled to, or raise.

    Returns the record so callers do not read it twice — the check and the use
    share one read, which also removes the window where the row could change
    between verifying and acting on it.
    """
    tenant = me.get("tenant_id")
    if not tenant:
        raise Forbidden("token carries no tenant")
    if not interview_id or not isinstance(interview_id, str):
        raise NotFound("interview_id is required")

    row = from_dynamo(db.tenant_get(
        config.T_INTERVIEWS, tenant, "interview_id", interview_id))
    if not row:
        # Same response for "absent" and "another tenant's" — distinguishing
        # them would let a caller enumerate which ids exist.
        raise NotFound("interview not found")

    role = me.get("role")
    if role == "candidate":
        owner = row.get("candidate_id")
        caller = me.get("candidate_id") or me.get("sub")
        if not owner or not caller or owner != caller:
            log.warning(
                "IDOR attempt: candidate %s tried to use interview %s owned by %s",
                caller, interview_id, owner)
            raise Forbidden("this interview does not belong to you")
    elif role not in ("recruiter", "hiring_manager", "tenant_admin",
                      "super_admin", "admin", "proctor"):
        raise Forbidden("role may not access interviews")

    return row


def own_interview_id(me: dict, interview_id: str) -> str:
    """Ownership check when only the id is needed onward."""
    return load_interview(me, interview_id)["interview_id"]


# Storage keys are built server-side as
#   tenants/{tenant_id}/interviews/{interview_id}/...
# so the prefix is an authorisation statement and can be verified.
_KEY_SAFE = re.compile(r"^[A-Za-z0-9/_.\-]+$")


def assert_owns_key(me: dict, key: str, *, kind: str = "object") -> str:
    """
    Verify a caller-supplied storage key belongs to them (OWASP A01).

    Two endpoints accept a key from the request body — /cv/parse takes
    `cv_key`, /interview/check-frame takes `frame_key` — and passed it straight
    to storage. Confirmed exploitable: any candidate token could read another
    candidate's CV, and any other TENANT's objects, simply by naming the key.

    Every key must therefore sit under the caller's own tenant prefix, and for a
    candidate under their own interview or candidate segment. Traversal
    sequences and absolute paths are rejected outright — the current Postgres
    store is key-value so they cannot escape to the filesystem, but the S3
    backend resolves keys differently and this must not depend on which
    backend happens to be configured.
    """
    if not key or not isinstance(key, str):
        raise Forbidden("a storage key is required")
    if len(key) > 512:
        raise Forbidden("storage key too long")
    if ".." in key or key.startswith("/") or "\\" in key or "//" in key:
        log.warning("path traversal attempt in %s key: %r", kind, key[:120])
        raise Forbidden("invalid storage key")
    if not _KEY_SAFE.match(key):
        raise Forbidden("invalid storage key")

    tenant = me.get("tenant_id")
    if not tenant:
        raise Forbidden("token carries no tenant")
    prefix = f"tenants/{tenant}/"
    if not key.startswith(prefix):
        log.warning("cross-tenant %s key attempt by %s: %r",
                    kind, me.get("sub"), key[:120])
        raise Forbidden("this object does not belong to you")

    if me.get("role") == "candidate":
        caller = me.get("candidate_id") or me.get("sub") or ""
        # The key's own segments must name either this candidate or one of
        # their interviews. Interview ownership is re-checked by the caller.
        segs = key.split("/")
        if caller and caller not in segs:
            interviews = [s for i, s in enumerate(segs)
                          if i and segs[i - 1] == "interviews"]
            if not interviews:
                raise Forbidden("this object does not belong to you")
            for iid in interviews:
                load_interview(me, iid)      # raises if not theirs
    return key


def assert_candidate_owns(me: dict, candidate_id: str) -> str:
    """
    A candidate may only act on their own candidate record.

    Used by the endpoints that take a candidate_id directly rather than an
    interview_id.
    """
    if me.get("role") != "candidate":
        return candidate_id
    caller = me.get("candidate_id") or me.get("sub")
    if not caller or caller != candidate_id:
        log.warning("IDOR attempt: candidate %s tried to access candidate %s",
                    caller, candidate_id)
        raise Forbidden("this record does not belong to you")
    return candidate_id
