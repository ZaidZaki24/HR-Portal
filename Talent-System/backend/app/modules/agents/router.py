"""
Agents routes.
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


# ═══ Staff: autonomous agents + monitoring ═════════════════════════════════
@router.get("/agents")
def list_agents(me: dict = Depends(auth.current_staff),
                x_tenant_id: str | None = Header(default=None)):
    """Every agent for the tenant with live status + rolling metrics. Seeds the
    default agents on first access so the tab is never empty."""
    tenant = current_tenant(me, x_tenant_id)
    return {"agents": agents_store.ensure_defaults(tenant)}


@router.get("/agents/activity")
def agents_activity(limit: int = 50, me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    """Merged activity feed across all of the tenant's agents (newest first)."""
    tenant = current_tenant(me, x_tenant_id)
    return {"activity": agents_store.tenant_activity(tenant, limit=min(limit, 200))}


@router.get("/agents/llm-usage")
def agents_llm_usage(days: int = 7, me: dict = Depends(auth.current_staff)):
    """AI token use and cost per calling agent and per model, last `days` days.
    Declared before /agents/{agent_id} so "llm-usage" isn't read as an agent id."""
    return llm_mod.usage_report(days)


@router.get("/agents/{agent_id}")
def get_agent(agent_id: str, me: dict = Depends(auth.current_staff),
              x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    agent = agents_store.get_agent(tenant, agent_id)
    if not agent:
        raise HTTPException(status_code=404, detail="Agent not found")
    return {"agent": agent,
            "activity": agents_store.recent_activity(tenant, agent_id, limit=100)}


@router.get("/agents/{agent_id}/activity")
def agent_activity(agent_id: str, limit: int = 100,
                   me: dict = Depends(auth.current_staff),
                   x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    return {"activity": agents_store.recent_activity(tenant, agent_id, limit=min(limit, 200))}


@router.post("/agents/{agent_id}/toggle")
def toggle_agent(agent_id: str, body: dict, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    agent = agents_store.set_enabled(tenant, agent_id, bool(body.get("enabled", True)))
    if not agent:
        raise HTTPException(status_code=404, detail="Agent not found")
    return {"agent": agent}


@router.put("/agents/{agent_id}/config")
def configure_agent(agent_id: str, body: dict, me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    agent = agents_store.update_config(tenant, agent_id, body or {})
    if not agent:
        raise HTTPException(status_code=404, detail="Agent not found")
    return {"agent": agent}


@router.post("/agents/{agent_id}/run-now")
def run_agent_now(agent_id: str, me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    """Run one tick synchronously — the same code the runtime loop calls. Handy
    for demos/tests: you see the effects immediately instead of waiting for the
    next scheduled tick."""
    tenant = current_tenant(me, x_tenant_id)
    if not agents_store.get_agent(tenant, agent_id):
        raise HTTPException(status_code=404, detail="Agent not found")
    try:
        summary = agent_runtime.run_agent_once(tenant, agent_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"summary": summary, "agent": agents_store.get_agent(tenant, agent_id)}


# ═══ Agent approval queue (OWASP LLM03) ════════════════════════════════════
@router.get("/agents/approvals")
def list_approvals(status: str = "PENDING", me: dict = Depends(auth.current_staff),
                   x_tenant_id: str | None = Header(default=None)):
    """Agent actions awaiting a human decision."""
    tenant = current_tenant(me, x_tenant_id)
    return approvals.list_for_tenant(tenant, status.upper() or None)


@router.post("/agents/approvals/{approval_id}/decide")
def decide_approval(approval_id: str, body: dict,
                    me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    """
    Approve or reject a queued agent action, then carry it out.

    The authorisation decision is deliberately made HERE, in ordinary
    application code, and never by the model that proposed the action. The
    effect only runs after a decision is recorded, so a failure part-way
    through leaves an auditable trail rather than a silent retry.
    """
    tenant = current_tenant(me, x_tenant_id)
    approve = bool(body.get("approve"))
    who = str(me.get("sub") or me.get("user_id") or "staff")

    rec = approvals.decide(tenant, approval_id, approve=approve,
                           decided_by=who, note=str(body.get("note") or ""))
    if not approve:
        return {"ok": True, "status": rec["status"], "executed": False}

    # Re-validate at execution time rather than trusting what was queued: the
    # candidate or role may have changed since the agent proposed this.
    result = {"executed": False}
    if rec["kind"] == approvals.ADVANCE_AND_INVITE:
        cand = crm_mod.get_candidate(tenant, rec["candidate_id"])
        if not cand:
            raise HTTPException(status_code=409, detail="Candidate no longer exists")
        job = jobs_mod.get_job(tenant, rec["job_id"]) or {}
        crm_mod.update_candidate(tenant, rec["candidate_id"],
                                 {"stage": "AI Interview", "status": "INVITED"})
        email = cand.get("email")
        token = auth.create_invite_token(tenant, rec["job_id"], email or "")
        link = f"/start/{token}"
        crm_mod.update_candidate(tenant, rec["candidate_id"],
                                 {"invite_token": token, "invite_link": link})
        emailed = False
        if email and "@" in email:
            try:
                notifications.send_invite_email(
                    tenant, rec["candidate_id"], email, link,
                    job.get("title", "the role"), config.PUBLIC_APP_BASE_URL)
                emailed = True
            except Exception as exc:  # noqa: BLE001
                log.warning("approved invite email failed for %s: %s", email, exc)
        result = {"executed": True, "emailed": emailed,
                  "invite_link": link}

    return {"ok": True, "status": rec["status"], **result}
