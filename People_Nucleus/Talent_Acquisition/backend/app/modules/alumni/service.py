"""
Alumni App (JazzWorld Connect) — admin console backing the mobile app.

Who may open the Alumni App Admin console on the Nucleus home page:
  • the SEED admins from config.ALUMNI_APP_ADMIN_EMAILS (break-glass; cannot be
    removed from the console), and
  • admins added at runtime, stored as T_ALUMNI_ADMINS rows (one per email),
    scoped to the live tenant so every pod sees the same list ("it syncs").

Keep every caller going through is_app_admin() so the two sources stay unified.
"""
import logging
import re

from app.core import config
from app.core.utils import now_iso, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.alumni")

_EMAIL_RE = re.compile(r"[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}")


def _norm(email: str | None) -> str:
    return (email or "").strip().lower()


def _seed_admins() -> set[str]:
    return {_norm(e) for e in config.ALUMNI_APP_ADMIN_EMAILS if _norm(e)}


def _stored_admins(tenant_id: str) -> list[dict]:
    if not tenant_id:
        return []
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_ADMINS, tenant_id)]
    rows.sort(key=lambda r: _norm(r.get("email")))
    return rows


def is_app_admin(email: str | None, tenant_id: str | None = None) -> bool:
    """True if this person may open the Alumni App Admin console."""
    e = _norm(email)
    if not e:
        return False
    if e in _seed_admins():
        return True
    if tenant_id:
        return bool(db.get(config.T_ALUMNI_ADMINS, {"tenant_id": tenant_id, "email": e}))
    return False


def list_admins(tenant_id: str) -> list[dict]:
    """Every admin, seed first. `seed` rows cannot be removed from the console."""
    seed = _seed_admins()
    out = [{"email": e, "seed": True, "added_by": None, "added_at": None} for e in sorted(seed)]
    for r in _stored_admins(tenant_id):
        e = _norm(r.get("email"))
        if not e or e in seed:  # a seed email also stored → show once, as seed
            continue
        out.append({"email": e, "seed": False,
                    "added_by": r.get("added_by"), "added_at": r.get("added_at")})
    return out


def add_admin(tenant_id: str, email: str, added_by: str) -> dict:
    e = _norm(email)
    if not _EMAIL_RE.fullmatch(e):
        raise ValueError("Enter a valid work email.")
    if e in _seed_admins():
        raise ValueError("That person is already an admin.")
    if db.get(config.T_ALUMNI_ADMINS, {"tenant_id": tenant_id, "email": e}):
        raise ValueError("That person is already an admin.")
    item = {"tenant_id": tenant_id, "email": e,
            "added_by": _norm(added_by) or None, "added_at": now_iso()}
    db.put(config.T_ALUMNI_ADMINS, to_dynamo(item))
    log.info("alumni admin %s added by %s", e, item["added_by"])
    return {"email": e, "seed": False, "added_by": item["added_by"], "added_at": item["added_at"]}


def remove_admin(tenant_id: str, email: str) -> None:
    e = _norm(email)
    if e in _seed_admins():
        raise ValueError("This is a built-in admin and can't be removed here.")
    if not db.get(config.T_ALUMNI_ADMINS, {"tenant_id": tenant_id, "email": e}):
        raise ValueError("That person isn't an admin.")
    db.delete(config.T_ALUMNI_ADMINS, {"tenant_id": tenant_id, "email": e})
    log.info("alumni admin %s removed", e)
