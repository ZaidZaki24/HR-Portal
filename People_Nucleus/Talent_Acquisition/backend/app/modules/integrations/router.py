"""
Integrations routes.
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


# ═══ PUBLIC webhook: external systems trigger the Requisition Agent ═════════
# No login — an external system authenticates with the shared key in X-Api-Key.
# Give the key (REQUISITION_WEBHOOK_KEY) only to the person integrating that
# system. This is the single endpoint they connect to.
@router.get("/webhooks/requisition/health")
def requisition_webhook_health():
    """Unauthenticated connectivity check for the external integrator."""
    return {"ok": True, "service": "requisition-webhook",
            "configured": bool(config.REQUISITION_WEBHOOK_KEY)}


@router.post("/webhooks/requisition")
def requisition_webhook(request: Request, body: dict,
                        x_api_key: str | None = Header(default=None, alias="X-Api-Key")):
    """
    External alert/notification entry point. Authenticates with X-Api-Key, then
    hands the payload to the Requisition Agent (visible live in Agent Monitoring).
    Body is free-form JSON; optional keys: tenant_id, source, external_id.
    """
    rate_limit(request, "webhook", config.RL_WEBHOOK)
    if not config.REQUISITION_WEBHOOK_KEY:
        raise HTTPException(status_code=503, detail="Requisition webhook is not configured")
    # Constant-time: a plain != returns sooner the earlier the first wrong
    # character is, which lets the key be guessed one character at a time.
    import hmac
    if not x_api_key or not hmac.compare_digest(x_api_key.encode(), config.REQUISITION_WEBHOOK_KEY.encode()):
        audit("webhook_key_rejected", request)
        raise HTTPException(status_code=401, detail="Invalid or missing X-Api-Key")

    payload = body if isinstance(body, dict) else {"raw": body}
    tenant = payload.get("tenant_id") or config.REQUISITION_DEFAULT_TENANT
    source = payload.get("source") or payload.get("system")
    try:
        request_id = agent_requisition.receive_trigger(tenant, payload, source=source)
    except Exception as exc:  # noqa: BLE001
        log.exception("requisition webhook failed: %s", exc)
        raise HTTPException(status_code=500, detail="Could not record the trigger")
    return {"ok": True, "request_id": request_id,
            "message": "Requisition trigger received and queued for the Requisition Agent"}


@router.get("/integrations/webhooks")
def list_webhooks(me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    return [integrations_mod.public_view(h)
            for h in integrations_mod.list_webhooks(current_tenant(me, x_tenant_id))]


@router.post("/integrations/webhooks")
def add_webhook(body: dict, me: dict = Depends(auth.current_staff),
                x_tenant_id: str | None = Header(default=None)):
    """Register a webhook. The response is the only time its signing secret
    (for checking X-Nucleus-Signature) is shown."""
    try:
        return integrations_mod.register_webhook(current_tenant(me, x_tenant_id),
                                                 (body or {}).get("url"),
                                                 (body or {}).get("events", ["*"]))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
