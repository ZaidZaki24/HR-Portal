"""
Shared request-scoped helpers for the routers.

These used to be private functions inside a 1,606-line app.py. Now that routers
live in their own modules they are a real, named interface, so the underscore
prefixes are gone: a module importing `own_interview` is stating a dependency,
which is the point of splitting things up.

Nothing here holds domain logic — it is authorisation, rate limiting and audit,
the three things every route needs and none should reimplement.
"""
import json
import logging
import uuid
import threading
import time
import boto3
from fastapi import FastAPI, Depends, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core import config
from app.db import facade as db
from app.db import sqlserver
from app.infra.llm import provider as llm_mod
from app.core import security
from app.modules.agents import approvals
from app.core import access
from app.core import schemas
from app.infra.ocr import local as ocr_local
from app.core import preflight
from app.core import auth
from app.modules.jobs import service as jobs_mod
from app.modules.candidates import resume as resume_mod
from app.modules.interviews import service as interview_mod
from app.modules.integrity import service as integrity_mod
from app.modules.evaluation import ranking as ranking_mod
from app.modules.tenants import platform_admin
from app.infra.storage import media
from app.modules.candidates import service as crm_mod
from app.modules.candidates import applications
from app.infra.email import notifications
from app.modules.jobs import pipeline as pipeline_mod
from app.modules.analytics import service as analytics_mod
from app.modules.copilot import service as copilot_mod
from app.modules.workable import admin as wk_admin
from app.modules.tenants import service as tenants_mod
from app.modules.integrations import service as integrations_mod
from app.modules.agents import store as agents_store
from app.modules.agents import requisition as agent_requisition
from app.modules.agents import runtime as agent_runtime
from app.modules.interviews import pipeline as interview_pipeline
from app.modules.integrations import teams as teams
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.api")


# ══ A09: Security Logging and Alerting ═════════════════════════════════════
sec_log = logging.getLogger("moxiv.security.audit")


def audit(event: str, request: Request | None = None, **fields) -> None:
    """
    One structured line per security-relevant event.

    Emitted on a dedicated logger so it can be shipped to a SIEM without
    dragging along application chatter. Deliberately records the event, the
    actor, the source and the path — and never the credential, the token, or
    request bodies, which is how audit logs turn into the breach.
    """
    payload = {"event": event}
    if request is not None:
        payload["ip"] = security.client_ip(request)
        payload["method"] = request.method
        payload["path"] = request.url.path
        ua = request.headers.get("user-agent", "")
        payload["ua"] = ua[:120]
    payload.update({k: v for k, v in fields.items() if v is not None})
    sec_log.info("SECURITY %s", json.dumps(payload, default=str, ensure_ascii=False))


def rate_limit(request: Request, bucket: str, rule: tuple, subject: str | None = None) -> None:
    """Apply a rate-limit rule or raise 429. No-op when disabled.

    Counted per client IP, or per `subject` when given (an account, an email
    address, a signed-in user), so one account can't be attacked from many
    addresses and one user can't exceed their share from many."""
    if not config.RATE_LIMIT_ENABLED:
        return
    limit, window, block = rule
    who = f"id:{subject.strip().lower()}" if subject else security.client_ip(request)
    key = f"{bucket}:{who}"
    ok, retry = security.limiter.check(key, limit, window, block)
    if not ok:
        audit("rate_limit_exceeded", request, bucket=bucket, retry_after=retry)
        raise HTTPException(
            status_code=429, detail="Too many requests — try again later.",
            headers={"Retry-After": str(retry)})


_sqs = boto3.client("sqs", region_name=config.SQS_REGION)


def is_staff(request: Request) -> bool:
    """True when the caller presents a valid staff session (header or cookie).
    Never raises."""
    try:
        token = auth.request_token(request, strict=False)
        if not token:
            return False
        claims = auth.decode_token(token)
        return claims.get("role") in auth.STAFF_ROLES
    except Exception:  # noqa: BLE001 — a bad token is simply "not staff"
        return False


# ═══ Staff login ═══════════════════════════════════════════════════════════
# CNIC identifies the staff member; STAFF_PASSWORD_HASH authorises. This is a
# shared staff password, which is a stopgap — per-user credentials with
# individual hashes are the proper end state, and the CNIC map below is where
# that would attach. It is nonetheless the difference between "anyone who knows
# a national ID number is an admin" and "you need a secret".
DEV_TENANT = "tenant_demo"

DEV_TENANT = "tenant_demo"
# One admin, all features. Role "admin" is treated as staff (tenant-scoped for
# jobs/candidates/etc.) AND is allowed on the platform/super-admin endpoints.
# Line managers and HODs do not sign in by CNIC — they use their work email
# (/auth/manager-login), resolved against the company directory.
DEV_CNICS = {
    # HR / full access (also platform admin). Uses the shared STAFF_PASSWORD_HASH.
    "6110136307989": {"role": "admin", "tenant_id": DEV_TENANT},
    # Second admin for UAT/VAPT, with its OWN password (pbkdf2 hash of the agreed
    # test password — the plaintext is deliberately not stored here). TEST
    # CREDENTIAL: remove this entry before production.
    "6110136307980": {
        "role": "admin", "tenant_id": DEV_TENANT,
        "password_hash": "pbkdf2_sha256$600000$61fb416cd6f78f5feaa1b6d1f794a69a$fad995cd9d8eefba30070891a4497e9d2b6ac2b7b53a4c34859e3ff281fef8bb",
    },
}


def norm_cnic(v: str) -> str:
    import re
    return re.sub(r"\D", "", v or "")


# ═══ Staff: jobs + competencies + invites ══════════════════════════════════
def current_tenant(me: dict, x_tenant_id: str | None) -> str:
    return auth.resolve_tenant(me, x_tenant_id)


def own_key(me: dict, key: str, *, kind: str = "object") -> str:
    """Ownership check for a caller-supplied storage key (OWASP A01)."""
    try:
        return access.assert_owns_key(me, key, kind=kind)
    except access.NotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except access.Forbidden as exc:
        audit("storage_key_denied", None, kind=kind, actor=me.get("sub"))
        raise HTTPException(status_code=403, detail=str(exc))


def own_interview(me: dict, interview_id: str) -> str:
    """
    Object-level access control for interview ids (OWASP A01).

    Every candidate endpoint below used to take interview_id from the request
    body and scope it by tenant alone, so any valid candidate token could act on
    another candidate's interview in the same tenant. This verifies the caller
    owns it, on every request, before anything else happens.
    """
    try:
        return access.own_interview_id(me, interview_id)
    except access.NotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except access.Forbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc))
