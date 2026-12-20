"""
Exception handlers.

The catch-all is the A10 control: without it an uncaught error returns whatever
the ASGI server decides, which in development is a traceback containing file
paths, SQL text and library versions. Every failure now yields a correlation
reference instead, and is logged against it.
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
from app.core.deps import audit, log


def register(app):
    """Attach the exception handlers to a FastAPI instance."""

    # ══ A10: Mishandling of Exceptional Conditions ═════════════════════════════
    @app.exception_handler(Exception)
    async def unhandled_exception(request: Request, exc: Exception):
        """
        Last-resort handler so an unexpected failure never leaks internals.

        Without this, an uncaught exception returns whatever the ASGI server decides
        — and in development that is a full traceback with file paths, SQL text and
        library versions. It also means every real failure is now logged with a
        correlation id the caller can quote, instead of vanishing.
        """
        ref = uuid.uuid4().hex[:12]
        log.exception("unhandled error ref=%s %s %s",
                      ref, request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error", "reference": ref},
        )


    @app.exception_handler(sqlserver.SqlUnavailable)
    async def sql_unavailable(request: Request, exc):
        """The Workable warehouse sits behind the corporate VPN.

        Handled rather than left to escape, for a reason worth spelling out: an
        unhandled exception becomes a 500 from Starlette's error middleware,
        which sits OUTSIDE the CORS middleware — so that response carries no
        Access-Control-Allow-Origin header and the browser reports a CORS
        violation. Time gets spent chasing a CORS misconfiguration that does not
        exist. A handled response keeps its CORS headers and says the true thing.
        """
        log.warning("SQL warehouse unavailable: %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=503,
            content={"detail": "The Workable warehouse is not reachable from here — "
                               "it needs the corporate VPN.",
                     "reason": "sql_unavailable"},
        )


    @app.exception_handler(ocr_local.UnreadableDocument)
    async def unreadable_document(request: Request, exc):
        """A file we cannot parse is the caller's problem, not a 500."""
        audit("unreadable_upload", request)
        return JSONResponse(status_code=400, content={"detail": str(exc)})


    @app.exception_handler(access.Forbidden)
    async def forbidden_handler(request: Request, exc: access.Forbidden):
        audit("authz_denied", request, detail=str(exc))
        return JSONResponse(status_code=403, content={"detail": str(exc)})


    @app.exception_handler(access.NotFound)
    async def notfound_handler(request: Request, exc: access.NotFound):
        return JSONResponse(status_code=404, content={"detail": str(exc)})
