"""
Tenant administration: org settings, branding, staff users + roles.
Tenant-scoped (a tenant admin manages only their own org). Super admin uses the
platform module for cross-tenant operations.
"""
from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, from_dynamo, to_dynamo


# ── Tenant provisioning (called by super admin) ────────────────────────────
def create_tenant(name, subdomain, branding=None):
    tenant_id = new_id("tenant")
    item = {
        "tenant_id": tenant_id, "name": name, "subdomain": subdomain,
        "branding": branding or {"colors": {}, "logo": ""},
        "languages": ["en-US"], "timezone": "UTC",
        "interview_time_limit": 1800, "retention_days": 365,
        "features": {"integrity": True, "copilot": True, "sms": False},
        "status": "active", "created_at": now_iso(),
    }
    db.put(config.T_TENANTS, to_dynamo(item))
    return from_dynamo(item)


def get_settings(tenant_id):
    return from_dynamo(db.get(config.T_TENANTS, {"tenant_id": tenant_id}))


def update_settings(tenant_id, patch: dict):
    fields = {k: patch[k] for k in
              ("name", "branding", "languages", "timezone",
               "interview_time_limit", "retention_days", "features", "ai_settings")
              if k in patch}
    if not fields:
        return get_settings(tenant_id)
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in fields)
    db.update(config.T_TENANTS, {"tenant_id": tenant_id}, expr,
              {f":{k}": to_dynamo(v) for k, v in fields.items()},
              names={f"#{k}": k for k in fields})
    return get_settings(tenant_id)


# ── Staff users + roles ────────────────────────────────────────────────────
def create_user(tenant_id, email, role, department="", permissions=None):
    user_id = new_id("user")
    item = {
        "tenant_id": tenant_id, "user_id": user_id, "email": email,
        "role": role, "department": department,
        "permissions": permissions or [], "status": "active",
        "created_at": now_iso(),
    }
    db.put(config.T_USERS, to_dynamo(item))
    return from_dynamo(item)


def list_users(tenant_id):
    return [from_dynamo(u) for u in db.tenant_query(config.T_USERS, tenant_id)]


def update_user(tenant_id, user_id, patch: dict):
    fields = {k: patch[k] for k in ("role", "department", "permissions", "status") if k in patch}
    if not fields:
        return
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in fields)
    db.update(config.T_USERS, {"tenant_id": tenant_id, "user_id": user_id}, expr,
              {f":{k}": to_dynamo(v) for k, v in fields.items()},
              names={f"#{k}": k for k in fields})
    return from_dynamo(db.tenant_get(config.T_USERS, tenant_id, "user_id", user_id))
