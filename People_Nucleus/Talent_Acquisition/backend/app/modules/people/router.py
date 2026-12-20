"""
People & permissions API.

    GET  /me/permissions                     anyone signed in: what they may use (drives the menu)
    GET  /admin/permissions                  Admin: the feature catalogue + the role grid
    PUT  /admin/permissions                  Admin: save the role grid   {roles: {feature: [roles]}}
    POST /admin/permissions/reset            Admin: back to the defaults
    GET  /admin/people                       Admin: everyone who uses Nucleus
    GET  /admin/people/{email}               Admin: one person, feature by feature
    PUT  /admin/people/{email}/permissions   Admin: give / take away features  {allow: [...], deny: [...]}

Every change is written to the activity log in plain words (who changed what
for whom), so it shows on the Logs page.
"""
from fastapi import APIRouter, Depends, Header, HTTPException, Request

from app.core import auth, permissions
from app.core.deps import current_tenant
from app.modules.activity import service as activity
from app.modules.alumni import service as alumni
from app.modules.people import service

router = APIRouter()


def _person(request: Request) -> dict:
    payload = auth.decode_token(auth.request_token(request))
    if payload.get("role") not in auth.PERSON_ROLES:
        raise HTTPException(status_code=403, detail="Sign-in required")
    return payload


@router.get("/me/permissions")
def my_permissions(me: dict = Depends(_person), x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    have = permissions.effective(tenant, me.get("role"), (me.get("email") or "").lower() or None)
    return {"role": me.get("role"), "grid_role": permissions.grid_role(me.get("role")),
            "all": have is None, "features": sorted(have) if have is not None else None,
            "alumni_admin": alumni.is_app_admin(me.get("email"), tenant),
            **permissions.pages_for(have)}


@router.get("/admin/permissions")
def admin_permissions(me: dict = Depends(auth.current_super_admin),
                      x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    return {**permissions.catalogue(), "matrix": permissions.matrix(tenant),
            "defaults": permissions.default_matrix(), **permissions.matrix_meta(tenant)}


def _who(me: dict) -> str:
    return (me.get("email") or me.get("name") or "an admin").lower()


@router.put("/admin/permissions")
def save_permissions(body: dict, me: dict = Depends(auth.current_super_admin),
                     x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    roles = (body or {}).get("roles")
    if not isinstance(roles, dict):
        raise HTTPException(status_code=400, detail="Send {roles: {feature: [roles]}}")
    before = permissions.matrix(tenant)
    try:
        after = permissions.save_matrix(tenant, roles, _who(me))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    summary = service.change_summary(before, after)
    if summary:
        activity.record_for(me, tenant, "permissions_changed", f"Changed role permissions: {summary}",
                            meta={"area": "admin_access", "label": "Changed role permissions"})
    return {"matrix": after, "changed": summary or None, **permissions.matrix_meta(tenant)}


@router.post("/admin/permissions/reset")
def reset_permissions(me: dict = Depends(auth.current_super_admin),
                      x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    before = permissions.matrix(tenant)
    after = permissions.reset_matrix(tenant, _who(me))
    summary = service.change_summary(before, after)
    activity.record_for(me, tenant, "permissions_reset",
                        "Reset role permissions to the defaults" + (f": {summary}" if summary else ""),
                        meta={"area": "admin_access", "label": "Reset role permissions"})
    return {"matrix": after, **permissions.matrix_meta(tenant)}


@router.get("/admin/people")
def admin_people(me: dict = Depends(auth.current_super_admin), x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    rows = service.people(tenant)
    counts: dict[str, int] = {}
    for p in rows:
        counts[p["role"] or "none"] = counts.get(p["role"] or "none", 0) + 1
    counts["hrbp"] = sum(1 for p in rows if p["is_hrbp"])
    return {"people": rows, "counts": counts}


def _email(email: str) -> str:
    email = (email or "").strip().lower()
    if not service.valid_email(email):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    return email


@router.get("/admin/people/{email}")
def admin_person(email: str, me: dict = Depends(auth.current_super_admin),
                 x_tenant_id: str | None = Header(default=None)):
    return service.detail(current_tenant(me, x_tenant_id), _email(email))


@router.put("/admin/people/{email}/permissions")
def save_person_permissions(email: str, body: dict, me: dict = Depends(auth.current_super_admin),
                            x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    email = _email(email)
    before = permissions.person(tenant, email)
    try:
        after = permissions.save_person(tenant, email, (body or {}).get("allow"), (body or {}).get("deny"),
                                        _who(me))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "person_permissions_changed",
                        "Changed one person's permissions: " + service.person_summary(email, before, after),
                        meta={"area": "admin_access", "label": "Changed a person's permissions", "person": email})
    return service.detail(tenant, email)
