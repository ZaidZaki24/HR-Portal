"""
Health routes.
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
from fastapi import APIRouter
from app.core.deps import (
    audit, rate_limit, is_staff, current_tenant, own_key, own_interview,
    norm_cnic, log, DEV_TENANT, DEV_CNICS, _sqs,
)

router = APIRouter()


# ═══ Health ════════════════════════════════════════════════════════════════
@router.get("/health")
def health():
    return {"status": "ok"}


@router.get("/ready")
def ready():
    # No timestamp or other operational detail for anonymous callers (VAPT VULN-002).
    return {"status": "ready"}


# Detail endpoints. Each one runs a live check (a storage round trip, a paid
# model call, a database connection), so an anonymous caller gets liveness
# only and never triggers one: otherwise anybody could make the service spend
# money and connections on demand (OWASP A04, unrestricted resource use). Staff
# get the detail, rate limited.
def _staff_detail(request: Request) -> bool:
    if not is_staff(request):
        return False
    rate_limit(request, "health-detail", config.RL_HEALTH_DETAIL)
    return True


@router.get("/health/storage")
def health_storage(request: Request):
    """Which blob store is live, and can we reach it."""
    if not _staff_detail(request):
        return {"ok": True}
    out = media.storage_status()
    if config.OCR_BACKEND == "local":
        from app.infra.ocr import local as ocr_local
        out["ocr"] = ocr_local.status()
    else:
        out["ocr"] = {"backend": "textract"}
    return out


@router.get("/health/llm")
def health_llm(request: Request):
    """Provider, model and a live probe, for staff. The detail names the
    provider and model, useful to an operator and equally to someone mapping
    the system."""
    if not _staff_detail(request):
        return {"ok": True}
    return llm_mod.status()


@router.get("/health/sql")
def health_sql(request: Request):
    """
    Is HR's AI_Hiring SQL Server reachable from wherever this API is running?
    Answers the "does the VPN path work yet" question without a shell on the
    box. Never raises and never returns the password — see sqlserver.status.

    Staff only: the payload names the internal host, port and database.
    """
    if not _staff_detail(request):
        return {"ok": True}
    return sqlserver.status()
