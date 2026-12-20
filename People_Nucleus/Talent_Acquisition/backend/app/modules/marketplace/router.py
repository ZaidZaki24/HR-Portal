"""
Internal Talent Marketplace — HTTP surface.

All routes are staff-facing (an HR/manager cockpit) and tenant-scoped through the
same auth helpers as the rest of the app. Paths live under /marketplace.
"""
import logging

from fastapi import APIRouter, Depends, Header, HTTPException

from app.core import auth, config
from app.core.deps import current_tenant
from app.modules.marketplace import service as mkt
from app.modules.marketplace import seed as mkt_seed

log = logging.getLogger("moxiv.marketplace.router")
router = APIRouter()


def _tenant(me, x_tenant_id):
    return current_tenant(me, x_tenant_id)


# ── Overview ─────────────────────────────────────────────────────────────────
@router.get("/marketplace/overview")
def overview(me: dict = Depends(auth.current_mobility_user),
             x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    return {"stats": mkt.stats(tenant),
            "opportunities": mkt.list_opportunities(tenant, status="OPEN")[:6]}


@router.post("/marketplace/seed")
def seed(me: dict = Depends(auth.current_staff),
         x_tenant_id: str | None = Header(default=None)):
    """Seed demo employees + opportunities and run initial matching. Idempotent.
    Refused in the live system (DEMO_DATA_ENABLED off): it holds real data only."""
    if not config.DEMO_DATA_ENABLED:
        raise HTTPException(403, "Sample data is switched off: this system holds live data only.")
    tenant = _tenant(me, x_tenant_id)
    return mkt_seed.seed_demo(tenant)


# ── Employees / talent profiles ──────────────────────────────────────────────
@router.get("/marketplace/employees")
def list_employees(me: dict = Depends(auth.current_mobility_user),
                   x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    return {"employees": mkt.list_employees(tenant)}


@router.get("/marketplace/employees/{employee_id}")
def get_employee(employee_id: str, me: dict = Depends(auth.current_mobility_user),
                 x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    emp = mkt.get_employee(tenant, employee_id)
    if not emp:
        raise HTTPException(404, "employee not found")
    out = {"employee": emp}
    # Who has applied / been shortlisted is HR-only — a plain employee browsing
    # the talent pool must not see other people's mobility applications.
    if me.get("role") in auth.STAFF_ROLES:
        out["applications"] = mkt.list_applications(tenant, employee_id=employee_id)
    return out


@router.post("/marketplace/employees")
def create_employee(body: dict, me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    return {"employee": mkt.upsert_employee(tenant, body or {},
                                            employee_id=(body or {}).get("employee_id"))}


@router.get("/marketplace/employees/{employee_id}/recommendations")
def recommendations(employee_id: str, me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    try:
        return mkt.recommend_for_employee(tenant, employee_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc))


# ── Opportunities ────────────────────────────────────────────────────────────
@router.get("/marketplace/opportunities")
def list_opportunities(status: str | None = None,
                       me: dict = Depends(auth.current_mobility_user),
                       x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    return {"opportunities": mkt.list_opportunities(tenant, status=status)}


@router.get("/marketplace/opportunities/{opportunity_id}")
def get_opportunity(opportunity_id: str, me: dict = Depends(auth.current_mobility_user),
                    x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    opp = mkt.get_opportunity(tenant, opportunity_id)
    if not opp:
        raise HTTPException(404, "opportunity not found")
    out = {"opportunity": opp}
    # Applicant list is HR-only — employees see the posting, not who applied.
    if me.get("role") in auth.STAFF_ROLES:
        out["applications"] = mkt.list_applications(tenant, opportunity_id=opportunity_id)
    return out


@router.post("/marketplace/opportunities")
def create_opportunity(body: dict, me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    return {"opportunity": mkt.create_opportunity(tenant, body or {})}


@router.post("/marketplace/opportunities/{opportunity_id}/match")
def match(opportunity_id: str, body: dict | None = None,
          me: dict = Depends(auth.current_staff),
          x_tenant_id: str | None = Header(default=None)):
    """Run the AI matcher against the internal population. `rationale:true` adds
    the LLM one-liner per match (slower, needs Groq)."""
    tenant = _tenant(me, x_tenant_id)
    body = body or {}
    try:
        return mkt.run_match(tenant, opportunity_id,
                             top_n=body.get("top_n"),
                             with_rationale=bool(body.get("rationale", True)))
    except ValueError as exc:
        raise HTTPException(404, str(exc))


@router.get("/marketplace/opportunities/{opportunity_id}/candidates/{employee_id}")
def candidate_match(opportunity_id: str, employee_id: str,
                    me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    """Full, explainable match analysis of one employee against one opportunity —
    the detailed candidate view opened from a requisition's internal-candidate list."""
    tenant = _tenant(me, x_tenant_id)
    try:
        return mkt.match_detail(tenant, opportunity_id, employee_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc))


@router.post("/marketplace/opportunities/{opportunity_id}/status")
def set_status(opportunity_id: str, body: dict,
               me: dict = Depends(auth.current_staff),
               x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    opp = mkt.set_opportunity_status(tenant, opportunity_id, (body or {}).get("status", "OPEN"))
    if not opp:
        raise HTTPException(404, "opportunity not found")
    return {"opportunity": opp}


# ── Applications / interests ─────────────────────────────────────────────────
@router.get("/marketplace/applications")
def list_applications(me: dict = Depends(auth.current_staff),
                      x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    return {"applications": mkt.list_applications(tenant)}


@router.post("/marketplace/opportunities/{opportunity_id}/interest")
def express_interest(opportunity_id: str, body: dict,
                     me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    body = body or {}
    if not body.get("employee_id"):
        raise HTTPException(400, "employee_id is required")
    try:
        return {"application": mkt.express_interest(
            tenant, opportunity_id, body["employee_id"],
            note=body.get("note", ""), source=body.get("source", "employee"))}
    except ValueError as exc:
        raise HTTPException(404, str(exc))


@router.post("/marketplace/applications/{application_id}/decide")
def decide_application(application_id: str, body: dict,
                       me: dict = Depends(auth.current_staff),
                       x_tenant_id: str | None = Header(default=None)):
    tenant = _tenant(me, x_tenant_id)
    try:
        return {"application": mkt.decide_application(
            tenant, application_id, (body or {}).get("status", ""),
            by=me.get("name") or "manager")}
    except ValueError as exc:
        raise HTTPException(400, str(exc))
