"""
Activity log + manager overview.

    GET /activity-logs            log rows the caller can see (?requisition_id=)
    GET /ta/manager/summary       dashboard numbers for a line manager / HOD
    GET /admin/house              Admin only: agent health, rooms and problems (house.py)
    GET /admin/activity           Admin only: one timeline of people, agents and sign-ins
    POST /me/hub-open             anyone signed in: record which area they opened from the home page
    GET /admin/hub-visits         Admin only: who opened which area, and when (hub_visits.py)
    GET /notifications            HR / admin: the bell's latest assistant events, in plain words
"""
import logging
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from app.core import auth
from app.core.deps import current_tenant
from app.modules.activity import house as house_mod
from app.modules.activity import hub_visits
from app.modules.activity import service as activity
from app.modules.integrations import org_directory as org
from app.modules.talent_acquisition import pipeline as ta_pipeline
from app.modules.talent_acquisition import scope
from app.modules.talent_acquisition import service as ta

log = logging.getLogger("moxiv.activity.router")
router = APIRouter()


def _week(iso: str | None) -> str | None:
    """The Monday (YYYY-MM-DD) of the week an ISO timestamp falls in."""
    if not iso:
        return None
    try:
        d = datetime.fromisoformat(str(iso).replace("Z", "+00:00")).date()
    except ValueError:
        return None
    return (d - timedelta(days=d.weekday())).isoformat()


@router.get("/admin/house")
def admin_house(me: dict = Depends(auth.current_super_admin),
                x_tenant_id: str | None = Header(default=None)):
    """The Nucleus House (Admin Console): every agent's plain status, each room
    of the house, and the problems that need someone. Admin only."""
    return house_mod.house(current_tenant(me, x_tenant_id))


@router.get("/admin/activity")
def admin_activity(source: str = "", area: str = "", room: str = "", outcome: str = "",
                   agent: str = "", actor: str = "", job: str = "", role: str = "", days: int = 7,
                   q: str = "", kind: str = "", limit: int = 300, me: dict = Depends(auth.current_super_admin),
                   x_tenant_id: str | None = Header(default=None)):
    """Everything that happened: people's actions, agents' actions and sign-ins,
    newest first, filtered. Admin only."""
    return house_mod.activity(current_tenant(me, x_tenant_id), source=source, area=area, room=room,
                              outcome=outcome, agent=agent, actor=actor, job=job, role=role, days=days, q=q,
                              kind=kind, limit=limit)


@router.get("/activity-logs")
def activity_logs(requisition_id: str | None = None, limit: int = 300,
                  me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    reqs = scope.visible_requisitions(me, tenant)
    return {
        "logs": activity.list_for(me, tenant, requisition_id, limit=max(1, min(limit, 1000))),
        "requisitions": [{"requisition_id": r["requisition_id"], "job_title": r.get("job_title"),
                          "status": r.get("status")} for r in reqs],
    }


@router.get("/ta/manager/summary")
def manager_summary(me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    """What a line manager / HOD sees on their dashboard: their requisitions by
    status, their candidates by pipeline stage, per-manager totals (HOD), and
    the latest activity."""
    tenant = current_tenant(me, x_tenant_id)
    reqs = scope.visible_requisitions(me, tenant)

    status_counts = {s: 0 for s in (ta.PENDING, ta.APPROVED, ta.POSTED, ta.REJECTED)}
    stage_counts = {s["key"]: 0 for s in ta_pipeline.STAGES}
    items = []
    for r in reqs:
        status_counts[r.get("status")] = status_counts.get(r.get("status"), 0) + 1
        n = 0
        mine: dict[str, int] = {}
        weeks: dict[str, int] = {}   # applications by week (Monday, YYYY-MM-DD)
        if r.get("job_id"):
            for c in ta.applicants_for_job(tenant, r["job_id"]):
                st = ta_pipeline.derive_stage(c)
                stage_counts[st] = stage_counts.get(st, 0) + 1
                mine[st] = mine.get(st, 0) + 1
                n += 1
                wk = _week(c.get("created_at") or c.get("applied_at"))
                if wk:
                    weeks[wk] = weeks.get(wk, 0) + 1
        items.append({
            "requisition_id": r["requisition_id"], "job_title": r.get("job_title"),
            "status": r.get("status"), "job_id": r.get("job_id"),
            "hiring_manager": r.get("hiring_manager"), "owners": sorted(scope.owner_emails(r)),
            "created_at": r.get("created_at"), "candidates": n, "stage_counts": mine, "applied_weeks": weeks,
            "department": r.get("department"), "division": r.get("division"),
            "grade": r.get("grade"), "location": r.get("location"),
            "headcount": r.get("headcount") or 1, "reason_for_hiring": r.get("reason_for_hiring"),
            "hiring_type": r.get("hiring_type"), "worktype": r.get("worktype"),
            "vacancy_type": r.get("vacancy_type"), "replacement_reason": r.get("replacement_reason"),
            "resignation_id": r.get("resignation_id"), "replacement_details": r.get("replacement_details"),
            "posted_at": r.get("posted_at"), "updated_at": r.get("updated_at"),
            "approvals_total": len(r.get("approvers") or []),
            "approvals_done": sum(1 for a in (r.get("approvers") or []) if a.get("status") == "APPROVED"),
            # When the last approver signed off — for "days to approval".
            "approved_at": (max((a.get("decided_at") or "" for a in (r.get("approvers") or [])), default="") or None)
            if r.get("status") in (ta.APPROVED, ta.POSTED) else None,
        })

    # Newest log entry per requisition — "what happened last" on each role.
    latest: dict = {}
    for l in activity.list_for(me, tenant, limit=1000):
        latest.setdefault(l.get("requisition_id"), l)
    for i in items:
        l = latest.get(i["requisition_id"])
        i["last_activity"] = ({"at": l["at"], "message": l["message"], "actor_name": l["actor_name"],
                               "actor_role_label": l.get("actor_role_label")} if l else None)

    team = []
    who: dict = {}
    if me.get("email"):
        try:
            prof = org.profile(me["email"]) or {}
        except org.DirectoryUnavailable as exc:
            log.warning("directory unavailable for summary: %s", exc)
            prof = {}
        who = {"job_title": prof.get("job_title"), "department": prof.get("department"),
               "manager": prof.get("manager"), "hod": prof.get("hod")}
        for m in prof.get("team", []):   # an HOD's managers, any level down
            mine = [i for i in items if m["email"] in i["owners"]]
            team.append({"name": m["name"], "email": m["email"], "job_title": m["job_title"],
                         "is_manager": m["is_manager"], "reports_to": m.get("reports_to"),
                         "requisitions": len(mine),
                         "open": sum(1 for i in mine if i["status"] in (ta.PENDING, ta.APPROVED, ta.POSTED))})

    return {
        "me": {"name": me.get("name"), "email": me.get("email"), "role": me.get("role"), **who},
        "requisitions": items,
        "status_counts": status_counts,
        "stages": [{"key": s["key"], "label": s["label"], "count": stage_counts.get(s["key"], 0)}
                   for s in ta_pipeline.STAGES],
        "team": team,
        "recent": activity.list_for(me, tenant, limit=8),
    }


def _signed_in(request: Request) -> dict:
    """Any staff sign-in, or an employee with a work email."""
    payload = auth.decode_token(auth.request_token(request))
    if payload.get("role") in auth.STAFF_ROLES or (payload.get("role") == "employee" and payload.get("email")):
        return payload
    raise HTTPException(status_code=403, detail="Sign-in required")


@router.post("/me/hub-open")
def hub_open(body: dict, me: dict = Depends(_signed_in), x_tenant_id: str | None = Header(default=None)):
    """Record which area someone opened from the Nucleus home page."""
    ok = hub_visits.record(me, current_tenant(me, x_tenant_id), str((body or {}).get("area") or ""),
                           soon=bool((body or {}).get("soon")))
    return {"ok": ok}


@router.post("/me/page-open")
def page_open(body: dict, request: Request, x_tenant_id: str | None = Header(default=None)):
    """Record which page someone opened, for the admin's Logs (repeat opens
    within half an hour are one line). Anyone signed in to Nucleus."""
    payload = auth.decode_token(auth.request_token(request))
    if payload.get("role") not in auth.PERSON_ROLES:
        raise HTTPException(status_code=403, detail="Sign-in required")
    return {"ok": activity.page_open(payload, current_tenant(payload, x_tenant_id),
                                     str((body or {}).get("path") or ""))}


@router.get("/admin/hub-visits")
def admin_hub_visits(days: int = 7, me: dict = Depends(auth.current_super_admin),
                     x_tenant_id: str | None = Header(default=None)):
    """Admin only: who opened which area from the home page, and when."""
    return hub_visits.visits(current_tenant(me, x_tenant_id), days)


@router.get("/notifications")
def notifications(limit: int = 15, me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    """The top bar's bell: the latest assistant events in plain words, a
    repeated event once with a count, each linking to what it is about."""
    items = house_mod.notifications(current_tenant(me, x_tenant_id), limit)
    if me.get("role") not in auth.PLATFORM_ROLES:
        # Only admins have the full Logs; HR opens the assistant's own page.
        for i in items:
            if i["href"].startswith("/logs?agent="):
                i["href"] = f"/agents/{i['agent_id']}" if i.get("agent_id") else "/agents"
    return {"items": items}
