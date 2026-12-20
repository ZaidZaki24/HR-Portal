"""
Everyone who uses Nucleus, for the Admin Console's People & permissions tab.

There is no single "users" list in Nucleus: people sign in with their work
email and get a role on the spot (auth/router.py). So the list is built from
what Nucleus knows:

    sign-in history      everyone who has signed in, with the role they got
    granted access       the HR / Admin access an admin gave (Manage access)
    allow-lists          the configured HR and Admin mailboxes
    own permissions      anyone an admin has given or taken a feature from
    added by an admin    a person added here before they ever signed in

HRBPs sign in as HR; the HRBP / TA list (talent_acquisition/directory.py)
tags them so an admin can tell them apart.
"""
import re

from app.core import config, login_audit, permissions
from app.modules.talent_acquisition import directory

_EMAIL = re.compile(r"^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def valid_email(email: str) -> bool:
    return bool(_EMAIL.match((email or "").strip()))


def display_name(email: str) -> str:
    return (email or "").split("@")[0].replace(".", " ").replace("_", " ").title()


def _norm(name: str) -> str:
    return re.sub(r"[^a-z]", "", (name or "").lower())


def _hrbp_keys() -> tuple[set[str], set[str]]:
    names, emails = set(), set()
    for div in directory.DIVISIONS.values():
        for n in div.get("hrbps") or []:
            names.add(_norm(n))
            e = directory.email_for(n)
            if e:
                emails.add(e.lower())
    return names, emails


def _granted(tenant_id: str) -> dict[str, dict]:
    from app.modules.tenants import service as tenants_mod
    out = {}
    try:
        for u in tenants_mod.list_users(tenant_id):
            email = (u.get("email") or "").strip().lower()
            if email:
                out[email] = {"role": (u.get("role") or "").lower(), "status": u.get("status") or "active",
                              "user_id": u.get("user_id"), "department": u.get("department")}
    except Exception:  # noqa: BLE001 — the list still works from sign-ins
        pass
    return out


def people(tenant_id: str) -> list[dict]:
    """Everyone, newest sign-in first."""
    hrbp_names, hrbp_emails = _hrbp_keys()
    rows: dict[str, dict] = {}

    def row(email: str) -> dict:
        email = email.strip().lower()
        if email not in rows:
            rows[email] = {"email": email, "name": display_name(email), "role": None, "signed_in_role": None,
                           "last_sign_in": None, "sign_ins": 0, "failed_sign_ins": 0, "sources": set()}
        return rows[email]

    for r in login_audit.recent(tenant_id, limit=100000):
        email = (r.get("email") or "").strip().lower()
        if not valid_email(email):
            continue
        p = row(email)
        p["sources"].add("sign_in")
        if r.get("event") == "login_ok":
            p["sign_ins"] += 1
            if not p["last_sign_in"] or (r.get("ts") or "") > p["last_sign_in"]:
                p["last_sign_in"] = r.get("ts")
                if r.get("role") and r.get("role") != "pending":
                    p["signed_in_role"] = r.get("role")
        elif r.get("event") == "login_failed":
            p["failed_sign_ins"] += 1

    granted = _granted(tenant_id)
    for email, g in granted.items():
        p = row(email)
        p["sources"].add("granted")
        p["granted_role"] = g["role"]
        p["access_status"] = g["status"]
        p["user_id"] = g["user_id"]
    for email in config.HR_LOGIN_EMAILS:
        row(email)["sources"].add("hr_list")
    for email in config.ADMIN_LOGIN_EMAILS:
        row(email)["sources"].add("admin_list")
    own = permissions.overrides(tenant_id)
    for email, o in own.items():
        row(email)["sources"].add("own_rights")

    out = []
    for email, p in rows.items():
        g = granted.get(email) or {}
        active_grant = g.get("role") if g.get("status", "active") != "disabled" else None
        if email in config.ADMIN_LOGIN_EMAILS or active_grant == "admin":
            role = "admin"
        elif email in config.HR_LOGIN_EMAILS or active_grant == "hr":
            role = "hr"
        else:
            role = permissions.grid_role(p["signed_in_role"]) or (
                "employee" if email.split("@")[-1] in config.EMPLOYEE_LOGIN_DOMAINS else None)
        o = own.get(email) or {"allow": [], "deny": []}
        out.append({
            "email": email, "name": p["name"], "role": role,
            "role_label": permissions.ROLE_LABELS.get(role or "", "Not signed in yet"),
            "is_hrbp": email in hrbp_emails or _norm(p["name"]) in hrbp_names,
            "last_sign_in": p["last_sign_in"], "sign_ins": p["sign_ins"], "failed_sign_ins": p["failed_sign_ins"],
            "access_status": p.get("access_status"), "granted_role": p.get("granted_role"),
            "given": len(o["allow"]), "taken": len(o["deny"]),
            "sources": sorted(p["sources"]),
        })
    out.sort(key=lambda x: (x["last_sign_in"] or "", x["email"]), reverse=True)
    return out


def detail(tenant_id: str, email: str) -> dict:
    email = (email or "").strip().lower()
    base = next((p for p in people(tenant_id) if p["email"] == email), None) or {
        "email": email, "name": display_name(email), "role": None, "role_label": "Not signed in yet",
        "is_hrbp": False, "last_sign_in": None, "sign_ins": 0, "failed_sign_ins": 0,
        "given": 0, "taken": 0, "sources": []}
    own = permissions.person(tenant_id, email)
    role = base["role"]
    grid = permissions.matrix(tenant_id)
    features = []
    for f in permissions.FEATURES:
        from_role = None if role in (None, "admin") else role in grid[f["key"]]
        possible = role == "admin" or (role is not None and role in f["possible"])
        state = "allow" if f["key"] in own["allow"] else "deny" if f["key"] in own["deny"] else "role"
        on = True if role == "admin" else (
            (state == "allow" and possible) or (state == "role" and bool(from_role)))
        features.append({"key": f["key"], "from_role": from_role, "possible": possible, "state": state,
                         "on": on})
    recent = [r for r in login_audit.recent(tenant_id, limit=100000)
              if (r.get("email") or "").lower() == email][:20]
    return {**base, "features": features, "updated_at": own.get("updated_at"),
            "updated_by": own.get("updated_by"),
            "recent_sign_ins": [{"at": r.get("ts"), "event": r.get("event"), "role": r.get("role"),
                                 "method": r.get("method")} for r in recent]}


def change_summary(before: dict, after: dict) -> str:
    """Plain words for the log: what an admin changed in the role grid."""
    parts = []
    for key in permissions.FEATURE:
        b, a = set(before.get(key) or []), set(after.get(key) or [])
        label = permissions.FEATURE[key]["label"]
        for r in sorted(a - b):
            parts.append(f"turned on “{label}” for {permissions.ROLE_LABELS[r]}")
        for r in sorted(b - a):
            parts.append(f"turned off “{label}” for {permissions.ROLE_LABELS[r]}")
    return "; ".join(parts)


def person_summary(email: str, before: dict, after: dict) -> str:
    def lbl(k):
        return "“" + permissions.FEATURE[k]["label"] + "”"
    parts = []
    gave = set(after["allow"]) - set(before["allow"])
    took = set(after["deny"]) - set(before["deny"])
    back = (set(before["allow"]) | set(before["deny"])) - (set(after["allow"]) | set(after["deny"]))
    if gave:
        parts.append("gave " + ", ".join(lbl(k) for k in sorted(gave)))
    if took:
        parts.append("took away " + ", ".join(lbl(k) for k in sorted(took)))
    if back:
        parts.append("set back to their role's default: " + ", ".join(lbl(k) for k in sorted(back)))
    return f"{display_name(email)} ({email}): " + ("; ".join(parts) or "no change")

