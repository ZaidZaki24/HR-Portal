"""
Referral routes — self-service (/me/referral*) for any signed-in person, plus a
read endpoint for HR/recruiters to see every referral.
"""
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from app.core import auth, config
from app.core.deps import rate_limit, current_tenant
from app.modules.referrals import service as referrals

router = APIRouter()
log = logging.getLogger("moxiv.referrals.router")


@router.get("/me/referral/jobs")
def referral_jobs(me: dict = Depends(auth.current_person),
                  x_tenant_id: str | None = Header(default=None)):
    """Published jobs for the referral dropdown (available to any signed-in person)."""
    return {"jobs": referrals.published_jobs(current_tenant(me, x_tenant_id))}


@router.post("/me/referral/resume-url")
def referral_resume_url(body: dict, request: Request, me: dict = Depends(auth.current_person),
                        x_tenant_id: str | None = Header(default=None)):
    """Presigned upload for the referred person's CV. Frontend PUTs the file,
    then submits `key` with the referral. The upload itself is magic-byte
    validated and size-capped by /blob/put (VAPT-012)."""
    rate_limit(request, "referral-presign", config.RL_PUBLIC_POST)
    tenant = current_tenant(me, x_tenant_id)
    filename = str((body or {}).get("filename") or "resume.pdf")
    return referrals.presign_resume(tenant, me.get("email"), filename)


@router.post("/me/referral")
def submit_referral(body: dict, request: Request,
                    me: dict = Depends(auth.current_person),
                    x_tenant_id: str | None = Header(default=None)):
    rate_limit(request, "referral-submit", config.RL_PUBLIC_POST)
    tenant = current_tenant(me, x_tenant_id)
    try:
        return referrals.create_referral(tenant, me.get("email"), me.get("name"), body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/me/referrals")
def list_my_referrals(me: dict = Depends(auth.current_person),
                      x_tenant_id: str | None = Header(default=None)):
    return {"referrals": referrals.my_referrals(current_tenant(me, x_tenant_id), me.get("email"))}


@router.get("/ta/referrals")
def all_referrals(me: dict = Depends(auth.current_staff),
                  x_tenant_id: str | None = Header(default=None)):
    """Every referral — HR / recruiter view."""
    return {"referrals": referrals.list_referrals(current_tenant(me, x_tenant_id))}
