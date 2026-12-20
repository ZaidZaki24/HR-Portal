"""
Tenants routes.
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
from app.core import login_audit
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


# ═══ Tenant admin: settings, users, integrations ═══════════════════════════
@router.get("/tenant/settings")
def tenant_settings(me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    return tenants_mod.get_settings(current_tenant(me, x_tenant_id))


@router.put("/tenant/settings")
def update_tenant_settings(body: dict, me: dict = Depends(auth.current_staff),
                           x_tenant_id: str | None = Header(default=None)):
    return tenants_mod.update_settings(current_tenant(me, x_tenant_id), body)


@router.get("/tenant/users")
def tenant_users(me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    return tenants_mod.list_users(current_tenant(me, x_tenant_id))


# Roles and permissions an admin may actually assign (VAPT-005). Anything else —
# "superadmin", "god_mode", arbitrary strings — is rejected rather than stored.
# "hr" and "admin" grant login access (email+OTP), so only an admin may assign them
# (enforced in create_tenant_user), via the Admin console's "Manage HR access".
_ALLOWED_USER_ROLES = {"admin", "hr", "line_manager", "hod", "recruiter", "coordinator", "viewer"}
_ALLOWED_USER_PERMISSIONS = {"jobs", "candidates", "interviews", "requisitions",
                             "reports", "analytics", "settings"}
# Assigning one of these roles grants someone a login; restricted to admins.
_LOGIN_GRANTING_ROLES = {"hr", "admin"}


@router.post("/tenant/users")
def create_tenant_user(body: dict, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    email = str((body or {}).get("email") or "").strip().lower()
    if "@" not in email or len(email) > 254:
        raise HTTPException(status_code=400, detail="A valid email is required")
    role = str((body or {}).get("role") or "recruiter").strip().lower()
    if role not in _ALLOWED_USER_ROLES:
        raise HTTPException(status_code=400,
                            detail=f"Invalid role. Allowed: {', '.join(sorted(_ALLOWED_USER_ROLES))}")
    # Granting HR / Admin access is admin-only — a recruiter or line manager must
    # not be able to hand someone the HR or Admin login.
    if role in _LOGIN_GRANTING_ROLES and me.get("role") not in auth.PLATFORM_ROLES:
        raise HTTPException(status_code=403,
                            detail="Only an Admin can grant HR or Admin access.")
    perms = (body or {}).get("permissions") or []
    if not isinstance(perms, list) or any(
            not isinstance(p, str) or p not in _ALLOWED_USER_PERMISSIONS for p in perms):
        raise HTTPException(status_code=400,
                            detail=f"Invalid permission. Allowed: {', '.join(sorted(_ALLOWED_USER_PERMISSIONS))}")
    # Email must be unique within the tenant (VAPT-005). If a disabled row with
    # this email exists, re-enable it instead of erroring.
    for u in tenants_mod.list_users(tenant):
        if (u.get("email") or "").strip().lower() == email:
            if (u.get("status") or "active") == "disabled":
                return tenants_mod.update_user(tenant, u["user_id"],
                                               {"role": role, "status": "active"})
            raise HTTPException(status_code=409, detail="A user with this email already exists")
    return tenants_mod.create_user(tenant, email, role,
                                   str((body or {}).get("department") or ""), perms)


@router.delete("/tenant/users/{user_id}")
def disable_tenant_user(user_id: str, me: dict = Depends(auth.current_super_admin),
                        x_tenant_id: str | None = Header(default=None)):
    """Revoke a managed user's access (soft-disable; keeps the audit trail).
    Admin-only — this is how an Admin removes someone's HR/Admin login."""
    tenant = current_tenant(me, x_tenant_id)
    tenants_mod.update_user(tenant, user_id, {"status": "disabled"})
    return {"ok": True, "user_id": user_id, "status": "disabled"}


@router.get("/admin/login-audit")
def admin_login_audit(me: dict = Depends(auth.current_super_admin),
                      x_tenant_id: str | None = Header(default=None),
                      limit: int = 200, method: str | None = None, event: str | None = None):
    """The login / auth history for the Admin console. Admin-only."""
    tenant = current_tenant(me, x_tenant_id)
    return {"events": login_audit.recent(tenant, limit=limit, method=method, event=event)}


# ═══ Admin console: AI monitoring (Alex + agents) and the voice switch ═════════
@router.get("/admin/ai-usage")
def admin_ai_usage(me: dict = Depends(auth.current_super_admin), days: int = 7):
    """Every AI call — token use and cost per user, per AI system/agent, per model,
    plus the raw per-call log (each task, each token). Admin-only."""
    from app.infra.llm import provider as llm_mod
    from app.modules.talent_acquisition import moxiv
    # AI interviews run in Moxiv, a separate app: its AI use is fetched and
    # counted here too, so the totals are the whole of Nucleus's AI spend.
    extra, status = moxiv.ai_usage_rows(days)
    return {**llm_mod.usage_report(days, extra), "moxiv": status}


@router.get("/admin/ai-settings")
def admin_get_ai_settings(me: dict = Depends(auth.current_super_admin),
                          x_tenant_id: str | None = Header(default=None)):
    settings = tenants_mod.get_settings(current_tenant(me, x_tenant_id)) or {}
    ai = settings.get("ai_settings") or {}
    return {"alex_voice_enabled": bool(ai.get("alex_voice_enabled", True))}


@router.put("/admin/ai-settings")
def admin_set_ai_settings(body: dict, me: dict = Depends(auth.current_super_admin),
                          x_tenant_id: str | None = Header(default=None)):
    """Turn Alex's voice (TTS) on or off for everyone. Admin-only."""
    tenant = current_tenant(me, x_tenant_id)
    settings = tenants_mod.get_settings(tenant) or {}
    ai = dict(settings.get("ai_settings") or {})
    if "alex_voice_enabled" in (body or {}):
        ai["alex_voice_enabled"] = bool(body["alex_voice_enabled"])
    tenants_mod.update_settings(tenant, {"ai_settings": ai})
    return {"alex_voice_enabled": bool(ai.get("alex_voice_enabled", True))}


# ═══ SUPER ADMIN (platform, cross-tenant) ══════════════════════════════════
@router.post("/admin/platform/tenants")
def create_tenant(body: dict, me: dict = Depends(auth.current_super_admin)):
    t = tenants_mod.create_tenant(body["name"], body["subdomain"], body.get("branding"))
    platform_admin.write_audit("PLATFORM", me.get("sub"), "create_tenant", t["tenant_id"])
    return t

    return t
@router.get("/admin/platform/overview")
def platform_overview(me: dict = Depends(auth.current_super_admin)):
    return platform_admin.overview()


@router.get("/admin/platform/live")
def platform_live(me: dict = Depends(auth.current_super_admin)):
    return platform_admin.live_interviews()


@router.get("/admin/platform/jobs")
def platform_jobs(me: dict = Depends(auth.current_super_admin)):
    return platform_admin.all_jobs()


@router.get("/admin/platform/interviews")
def platform_interviews(me: dict = Depends(auth.current_super_admin)):
    return platform_admin.search_interviews()


@router.get("/admin/platform/integrity")
def platform_integrity(me: dict = Depends(auth.current_super_admin)):
    return platform_admin.integrity_center()


@router.get("/admin/platform/audit")
def platform_audit(me: dict = Depends(auth.current_super_admin)):
    return platform_admin.audit_log()


@router.get("/admin/platform/health")
def platform_health(me: dict = Depends(auth.current_super_admin)):
    return platform_admin.system_health()


@router.get("/admin/platform/tenants")
def platform_tenants(me: dict = Depends(auth.current_super_admin)):
    return [from_dynamo(t) for t in db.scan_all(config.T_TENANTS)]
