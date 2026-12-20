"""
HTTP middleware: request size ceiling and response security headers.

Registered by main.py against the app instance. Kept out of the routers because
they apply to every response including errors, which is exactly when they
matter most.
"""
import json
import logging
import re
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
from app.core.deps import audit


# Endpoints whose work is a model call (or a batch of them).
_AI_ROUTES = re.compile(
    r"^/(copilot/(query|alex|tts)|ta/requisition-chat|ta/requisitions/[^/]+/jd/(edit|regenerate)"
    r"|workable/match-roles|marketplace/opportunities/[^/]+/(match|candidates/[^/]+)"
    r"|ta/jobs/[^/]+/shortlist/run|agents/[^/]+/run-now"
    r"|ta/candidates/[^/]+/ai-interview/re-evaluate)/?$")


def _ai_limited(request: Request, claims: dict):
    if not config.RATE_LIMIT_ENABLED:
        return None
    limit, window, block = config.RL_AI_USER
    who = str(claims.get("sub") or claims.get("email") or "unknown")
    ok, retry = security.limiter.check(f"ai-user:{who}", limit, window, block)
    if ok:
        return None
    audit("rate_limit_exceeded", request, bucket="ai-user", retry_after=retry)
    return JSONResponse(status_code=429, headers={"Retry-After": str(retry)},
                        content={"detail": "Too many requests — try again later."})


def register_scope_gate(app):
    """
    Two jobs on every signed-in staff request:
      1. Deny-by-default gate for line managers and HODs
         (talent_acquisition/scope.py).
      2. After a successful hiring action, append it to the activity log
         (activity/service.py: record_from_request).

    Registered BEFORE the CORS middleware so it sits inside it and a refusal
    still carries CORS headers — otherwise the browser reports a CORS failure
    instead of the 403/404.
    """
    from starlette.concurrency import run_in_threadpool

    @app.middleware("http")
    async def scope_gate_and_activity_log(request: Request, call_next):
        # The same token the endpoint will use: Bearer header or session cookie
        # (with the browser header), so cookie sessions are gated and limited too.
        token = auth.request_token(request, strict=False)
        claims = None
        if token:
            try:
                # In a thread: checking for a revoked session can read the store.
                claims = await run_in_threadpool(auth.decode_token, token)
            except Exception:  # noqa: BLE001 — a bad token is the endpoint's problem
                claims = None
        # Employees' own actions are logged too; everything else below is for
        # staff only.
        log_claims = claims if claims and claims.get("role") in auth.PERSON_ROLES else None
        if claims and claims.get("role") not in auth.STAFF_ROLES:
            claims = None

        ai_claims = claims or log_claims   # employees use Alex too
        if ai_claims and request.method != "OPTIONS" and _AI_ROUTES.match(request.url.path):
            # Per-user ceiling on AI-backed calls (OWASP A04 / API4): each one
            # spends model tokens, so a valid token in a script can't run up cost.
            # (The daily allowance per person is in copilot/quota.py.)
            refused = await run_in_threadpool(_ai_limited, request, ai_claims)
            if refused:
                return refused

        # AI monitoring: every AI call this request makes (reading a CV, writing
        # a JD, the requisition chat, ...) is counted against the signed-in
        # person, not only Alex's. Email only: the admin token's subject is a CNIC.
        if log_claims and log_claims.get("email"):
            from app.infra.llm import usage as llm_usage
            llm_usage.set_actor(str(log_claims["email"]).lower())

        # People & permissions: a feature an admin has switched off for this
        # person (or their role) is refused here, for staff and employees alike.
        person = claims or log_claims
        if person:
            from app.core import permissions
            off = await run_in_threadpool(permissions.denied, person, request.method, request.url.path)
            if off:
                audit("permission_denied", request, role=person.get("role"), feature=off["feature"])
                return JSONResponse(status_code=403, content={
                    "detail": off["detail"],
                    "code": "permission_denied", "feature": off["feature"]})

        if claims:
            from app.modules.talent_acquisition import scope
            if scope.is_scoped(claims) or scope.is_division_scoped(claims):
                status = await run_in_threadpool(
                    scope.gate, claims, request.method, request.url.path)
                if status == 403:
                    # An admin gave this person (or all line managers / HODs) a
                    # feature beyond their role's default: let exactly that through.
                    from app.core import permissions
                    if await run_in_threadpool(permissions.granted_beyond_default, claims,
                                               request.method, request.url.path):
                        status = None
                if status:
                    audit("scoped_access_denied", request, role=claims.get("role"),
                          status=status)
                    return JSONResponse(status_code=status, content={
                        "detail": "Not available for your role" if status == 403 else "Not found"})

        response = await call_next(request)

        if request.method in ("POST", "PUT", "PATCH", "DELETE") and response.status_code < 400:
            from app.modules.activity import service as activity
            # Every signed-in person's changes are logged (staff and employees);
            # activity/service.py decides what each one is called and skips
            # sign-ins, uploads and chat turns.
            who = claims or log_claims
            if who:
                # Logging an action must NEVER turn a succeeded request into a 500.
                # (record() swallows its own write errors, but route-matching above
                # it can still raise — keep that off the response path.)
                try:
                    await run_in_threadpool(activity.record_from_request, who,
                                            request.method, request.url.path)
                except Exception:  # noqa: BLE001
                    logging.getLogger("moxiv.middleware").warning(
                        "activity log failed for %s %s", request.method,
                        request.url.path, exc_info=True)
        elif request.method == "GET" and response.status_code < 400 and (claims or log_claims):
            # Who opened a candidate, a report, a requisition (activity/service.py
            # record_view; repeat opens within half an hour are one line).
            from app.modules.activity import service as activity
            if not activity.is_view(request.url.path):
                return response
            try:
                await run_in_threadpool(activity.record_view, claims or log_claims, request.url.path)
            except Exception:  # noqa: BLE001
                logging.getLogger("moxiv.middleware").warning(
                    "view log failed for %s", request.url.path, exc_info=True)
        return response


def register(app):
    """Attach the middleware to a FastAPI instance."""

    @app.middleware("http")
    async def body_size_limit(request: Request, call_next):
        """
        Reject malformed and oversized requests before a handler sees them
        (OWASP A02/A10).

        39 endpoints still accept a free-form dict body. Regardless of what each one
        validates, none of them should be handed 200MB of JSON — parsing it is the
        denial of service. Blob uploads have their own, larger ceiling.
        """
        # Null byte (or other control chars) in the path is always malformed and
        # otherwise reaches routing and raises a 500 (VAPT VULN-006). Reject with
        # a clean 400 before any handler runs.
        if "\x00" in request.url.path or "\x00" in (request.url.query or ""):
            return JSONResponse(status_code=400, content={"detail": "Bad request"})
        limit = (config.BLOB_MAX_BYTES if request.url.path.startswith("/blob/")
                 else config.MAX_REQUEST_BYTES)
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > limit:
            audit("request_too_large", request, declared=int(declared), limit=limit)
            return JSONResponse(status_code=413, content={"detail": "Request body too large"})
        return await call_next(request)


    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        """
        Response hardening applied to every reply, including error responses.

        Set here rather than only in nginx so the guarantees travel with the app —
        if it is ever run behind a different proxy, or reached directly, the
        protections do not silently disappear.
        """
        resp = await call_next(request)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "no-referrer")
        resp.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        # API replies carry personal data (CVs, scores, interview notes): never
        # keep them in a browser or proxy cache. Routes that are meant to be
        # cached (the public job feed) set their own value first.
        resp.headers.setdefault("Cache-Control", "no-store")
        resp.headers.setdefault("Pragma", "no-cache")
        resp.headers.setdefault("Permissions-Policy",
                                "camera=(), microphone=(), geolocation=()")
        # This is a JSON API: nothing it returns should ever be executed or framed.
        resp.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        # HSTS only over TLS. Behind the OpenShift router TLS is terminated at the
        # edge, so the app sees http on the internal hop — trust X-Forwarded-Proto
        # to know the client's scheme, else HSTS would never ship in production
        # (VAPT VULN-004). Browsers ignore HSTS received over plain http anyway.
        proto = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
        if proto == "https":
            resp.headers.setdefault(
                "Strict-Transport-Security",
                "max-age=31536000; includeSubDomains")
        return resp
