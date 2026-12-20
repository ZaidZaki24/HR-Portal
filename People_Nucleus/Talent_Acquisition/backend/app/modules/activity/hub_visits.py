"""
Which area of Nucleus people open from the home page (the hub): Talent
Acquisition, Employee Lifecycle, Performance Management or Offboarding
Journey. Each click is one activity-log row ("hub_opened"), so it also shows
in the admin Logs; this module adds the admin table (GET /admin/hub-visits).

Clicks on areas that aren't open yet ("Soon") are kept too: they show demand.
"""
from datetime import datetime, timedelta, timezone

from app.core import config
from app.core.utils import from_dynamo
from app.db import facade as db
from app.modules.activity import service as activity

AREAS = {
    "ta": "Talent Acquisition",
    "el": "Employee Lifecycle",
    "pm": "Performance Management",
    "off": "Offboarding Journey",
}
ROLE_LABELS = {
    "admin": "Admin", "super_admin": "Admin", "hr": "HR / HRBP", "recruiter": "HR / TA", "tenant_admin": "HR / TA",
    "line_manager": "Line manager", "hiring_manager": "Line manager", "hod": "HOD", "employee": "Employee",
}


def record(me: dict, tenant_id: str, area: str, soon: bool = False) -> bool:
    """Log one click on an area. Unknown areas are ignored (returns False)."""
    label = AREAS.get(area)
    if not label:
        return False
    activity.record_for(me, tenant_id, "hub_opened",
                        f"Opened {label} from the Nucleus home" + (" (not open yet)" if soon else ""),
                        meta={"area": "admin_access", "label": "Opened an area", "pillar": area,
                              "pillar_label": label, "soon": bool(soon)})
    return True


def visits(tenant_id: str, days: int = 7) -> dict:
    """Every click in the last `days` days, newest first, with totals per area
    and per person."""
    days = max(1, min(int(days or 7), 90))
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    try:
        rows = [from_dynamo(r) for r in db.tenant_query(config.T_ACTIVITY_LOGS, tenant_id)]
    except Exception:  # noqa: BLE001
        rows = []
    out = []
    for r in rows:
        if r.get("action") != "hub_opened" or (r.get("at") or "") < since:
            continue
        m = r.get("meta") or {}
        role = r.get("actor_role") or ""
        out.append({
            "_order": r.get("sk") or r.get("at") or "",
            "at": r.get("at"), "name": r.get("actor_name") or "", "email": r.get("actor_email") or "",
            "role": role, "role_label": ROLE_LABELS.get(role, role.replace("_", " ").title()),
            "area": m.get("pillar") or "", "area_label": m.get("pillar_label") or AREAS.get(m.get("pillar") or "", ""),
            "soon": bool(m.get("soon")),
        })
    out.sort(key=lambda v: v["_order"], reverse=True)   # sk keeps same-second clicks in order
    for v in out:
        v.pop("_order", None)
    by_area = []
    for key, label in AREAS.items():
        mine = [v for v in out if v["area"] == key]
        by_area.append({"area": key, "label": label, "opens": len(mine),
                        "people": len({v["email"] or v["name"] for v in mine}),
                        "last": mine[0]["at"] if mine else None})
    people: dict[str, dict] = {}
    for v in out:
        k = v["email"] or v["name"]
        p = people.setdefault(k, {"name": v["name"], "email": v["email"], "role_label": v["role_label"],
                                  "opens": 0, "areas": {}, "last": v["at"]})
        p["opens"] += 1
        p["areas"][v["area_label"]] = p["areas"].get(v["area_label"], 0) + 1
    return {"days": days, "visits": out[:2000], "by_area": by_area,
            "people": sorted(people.values(), key=lambda p: -p["opens"]),
            "total": len(out)}
