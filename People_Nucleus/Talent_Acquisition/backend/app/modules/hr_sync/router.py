"""Admin Console → HR data sync. Admin only."""
from fastapi import APIRouter, Depends, HTTPException, Request

from app.core import auth
from app.modules.hr_sync import service

router = APIRouter()


@router.get("/admin/hr-sync")
def hr_sync_status(me: dict = Depends(auth.current_super_admin)):
    """Connection, schedule, live progress, every copied table and recent runs."""
    return service.status()


@router.post("/admin/hr-sync/check")
def hr_sync_check(request: Request, me: dict = Depends(auth.current_super_admin)):
    """Connect and list what would be copied (copies nothing). Runs in the background."""
    try:
        return service.start_check(me.get("email") or "admin")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/admin/hr-sync/run")
def hr_sync_run(request: Request, me: dict = Depends(auth.current_super_admin)):
    """Start a sync now (the daily one runs on its own). Runs in the background."""
    from app.core.deps import audit as security_audit
    try:
        out = service.start_now(me.get("email") or "admin")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    security_audit("hr_sync_started", request, role=me.get("role"))
    return out
