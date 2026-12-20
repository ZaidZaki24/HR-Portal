"""
Copilot routes.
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


from app.infra.llm import usage as llm_usage


def _voice_enabled(tenant: str) -> bool:
    """Admin switch (Admin Console → AI Monitoring). Voice is on unless turned off."""
    try:
        settings = tenants_mod.get_settings(tenant) or {}
        return bool((settings.get("ai_settings") or {}).get("alex_voice_enabled", True))
    except Exception:  # noqa: BLE001
        return True


@router.post("/copilot/query")
def copilot_query(body: dict, me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    # Attribute this AI usage to the signed-in user (Admin Console → AI Monitoring).
    llm_usage.set_actor(me.get("email") or me.get("sub"))
    return copilot_mod.ask(current_tenant(me, x_tenant_id), body.get("question", ""))


@router.post("/copilot/alex")
def copilot_alex(body: dict, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    """Alex, the voice assistant — turns a spoken command into one structured action."""
    llm_usage.set_actor(me.get("email") or me.get("sub"))
    return copilot_mod.alex(current_tenant(me, x_tenant_id),
                            body.get("transcript", ""), body.get("context") or {})


@router.post("/copilot/tts")
def copilot_tts(body: dict, me: dict = Depends(auth.current_staff),
                x_tenant_id: str | None = Header(default=None)):
    """Alex's voice — MP3 from ElevenLabs; 204 when unconfigured so the client
    falls back to the browser voice. Returns 403 when an admin has turned voice off."""
    from fastapi import Response
    if not _voice_enabled(current_tenant(me, x_tenant_id)):
        raise HTTPException(status_code=403, detail="Voice (Alex) is disabled by your administrator.")
    audio = copilot_mod.tts(body.get("text", ""))
    if not audio:
        return Response(status_code=204)
    return Response(content=audio, media_type="audio/mpeg")
