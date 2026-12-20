"""
Alumni App (JazzWorld Connect) admin API.

    GET    /alumni/me                     is the caller an Alumni App admin?
    GET    /alumni/admins                 list app admins (seed + added)
    POST   /alumni/admins   {email}       add an app admin
    DELETE /alumni/admins/{email}         remove an added app admin

Only an existing Alumni App admin may list or change the admin set. Seed admins
(config.ALUMNI_APP_ADMIN_EMAILS) can't be removed here. Every change is written
to the activity log so it shows on the Logs page.
"""
from fastapi import APIRouter, Depends, File, Header, HTTPException, Request, UploadFile

from app.core import auth, config
from app.core.deps import current_tenant
from app.modules.activity import service as activity
from app.modules.alumni import service as alumni
from app.modules.alumni import events as events_mod
from app.modules.alumni import referrals as referrals_mod
from app.modules.alumni import jobs as jobs_app
from app.modules.alumni import applications as applications_mod
from app.modules.alumni import news as news_mod
from app.modules.alumni import benefits as benefits_mod
from app.modules.alumni import card as card_mod
from app.modules.alumni import home as home_mod
from app.modules.alumni import community as community_mod
from app.modules.alumni import groups as groups_mod
from app.modules.alumni import messaging as messaging_mod
from app.modules.alumni import uploads as uploads_mod
from app.modules.alumni import hr_services as hr_mod
from app.modules.alumni import notifications as notifications_mod
from app.modules.alumni import app_audit as app_audit_mod

router = APIRouter()


def _ctx(request: Request, x_tenant_id: str | None):
    """The signed-in person + their tenant. Raises 403 unless they are an
    Alumni App admin."""
    me = auth.current_person(request)
    tenant = current_tenant(me, x_tenant_id)
    if not alumni.is_app_admin(me.get("email"), tenant):
        raise HTTPException(status_code=403, detail="Alumni App admin access required")
    return me, tenant


def _app_ctx(request: Request) -> str:
    """Server-to-server call from the Alumni App backend. Requires the shared
    secret; returns the tenant app submissions belong to."""
    secret = config.ALUMNI_APP_SHARED_SECRET
    sent = request.headers.get("x-alumni-secret") or ""
    if not secret or sent != secret:
        raise HTTPException(status_code=401, detail="Invalid app credentials")
    return config.ALUMNI_APP_TENANT


@router.get("/alumni/me")
def am_i_admin(request: Request, x_tenant_id: str | None = Header(default=None)):
    me = auth.current_person(request)
    tenant = current_tenant(me, x_tenant_id)
    return {"alumni_admin": alumni.is_app_admin(me.get("email"), tenant)}


@router.get("/alumni/admins")
def list_admins(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"admins": alumni.list_admins(tenant)}


@router.post("/alumni/admins")
def add_admin(body: dict, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    email = str((body or {}).get("email") or "").strip()
    try:
        added = alumni.add_admin(tenant, email, me.get("email") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_admin_added",
                        f"Added Alumni App admin {added['email']}",
                        meta={"area": "alumni_admin", "label": "Added Alumni App admin"})
    return added


@router.delete("/alumni/admins/{email}")
def remove_admin(email: str, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        alumni.remove_admin(tenant, email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_admin_removed",
                        f"Removed Alumni App admin {email.strip().lower()}",
                        meta={"area": "alumni_admin", "label": "Removed Alumni App admin"})
    return {"removed": email.strip().lower()}


# ── Events & webinars ────────────────────────────────────────────────────────
@router.get("/alumni/events")
def list_events(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"events": events_mod.list_admin(tenant)}


@router.post("/alumni/events")
def create_event(body: dict, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        ev = events_mod.create(tenant, body or {}, me.get("email") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_event_created",
                        f"Created Alumni App event “{ev.get('title')}”",
                        meta={"area": "alumni_admin", "label": "Created Alumni App event"})
    return ev


@router.put("/alumni/events/{event_id}")
def update_event(event_id: str, body: dict, request: Request,
                 x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        ev = events_mod.update(tenant, event_id, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return ev


@router.delete("/alumni/events/{event_id}")
def delete_event(event_id: str, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    events_mod.delete(tenant, event_id)
    activity.record_for(me, tenant, "alumni_event_deleted",
                        f"Deleted Alumni App event {event_id}",
                        meta={"area": "alumni_admin", "label": "Deleted Alumni App event"})
    return {"deleted": event_id}


# ── App-facing (server-to-server from the Alumni App backend) ─────────────────
# Every /alumni/app/* route requires the shared secret via _app_ctx(). The app
# backend passes the signed-in user's identity (referrerEmail / referrerName,
# or ?referrer=) resolved from their app session.
@router.get("/alumni/app/events")
def app_events(request: Request, scope: str = "upcoming", limit: int = 50,
               viewer: str | None = None):
    tenant = _app_ctx(request)
    return events_mod.list_app(tenant, scope, limit, viewer)


@router.get("/alumni/app/events/{event_id}")
def app_event_detail(event_id: str, request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    ev = events_mod.get_app(tenant, event_id, viewer)
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    return ev


@router.post("/alumni/app/events/{event_id}/rsvp")
def app_event_rsvp(event_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    viewer = (body.get("viewer") or body.get("viewerEmail")
              or request.query_params.get("viewer") or "").strip().lower()
    status = str(body.get("status") or "none")
    try:
        return events_mod.rsvp(tenant, event_id, viewer, status)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


def _referrer(body: dict | None, request: Request) -> tuple[str, str]:
    body = body or {}
    email = (body.get("referrerEmail") or body.get("referrer_email")
             or request.query_params.get("referrer") or "").strip().lower()
    name = (body.get("referrerName") or body.get("referrer_name") or "").strip()
    if not email:
        raise HTTPException(status_code=400, detail="Referrer identity is required")
    return email, name


@router.post("/alumni/app/referrals/talent")
def app_create_talent_referral(body: dict, request: Request):
    tenant = _app_ctx(request)
    email, name = _referrer(body, request)
    try:
        return referrals_mod.create_talent_referral(tenant, email, name, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/referrals/talent")
def app_list_talent_referrals(request: Request):
    tenant = _app_ctx(request)
    email, _ = _referrer(None, request)
    return referrals_mod.list_talent_referrals(tenant, email)


@router.get("/alumni/app/referrals/talent/{referral_id}")
def app_get_talent_referral(referral_id: str, request: Request):
    tenant = _app_ctx(request)
    email, _ = _referrer(None, request)
    r = referrals_mod.get_talent_referral(tenant, email, referral_id)
    if not r:
        raise HTTPException(status_code=404, detail="Referral not found")
    return r


@router.post("/alumni/app/referrals/talent/{referral_id}/withdraw")
def app_withdraw_talent_referral(referral_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _referrer(body, request)
    try:
        return referrals_mod.withdraw_talent_referral(tenant, email, referral_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ── App-facing: business referrals ───────────────────────────────────────────
@router.post("/alumni/app/referrals/business")
def app_create_business_referral(body: dict, request: Request):
    tenant = _app_ctx(request)
    email, name = _referrer(body, request)
    try:
        return referrals_mod.create_business_referral(tenant, email, name, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/referrals/business")
def app_list_business_referrals(request: Request):
    tenant = _app_ctx(request)
    email, _ = _referrer(None, request)
    return referrals_mod.list_business_referrals(tenant, email)


@router.get("/alumni/app/referrals/business/{referral_id}")
def app_get_business_referral(referral_id: str, request: Request):
    tenant = _app_ctx(request)
    email, _ = _referrer(None, request)
    for r in referrals_mod.list_business_referrals(tenant, email):
        if r.get("id") == referral_id:
            return r
    raise HTTPException(status_code=404, detail="Referral not found")


# ── App-facing: jobs & applications ──────────────────────────────────────────
@router.get("/alumni/app/jobs")
def app_jobs_list(request: Request, applicant: str | None = None):
    tenant = _app_ctx(request)
    items = jobs_app.list_app_jobs(tenant, applicant)
    return {"items": items, "page": 1, "hasMore": False, "total": len(items)}


@router.get("/alumni/app/jobs/applications")
def app_my_applications(request: Request, applicant: str | None = None):
    tenant = _app_ctx(request)
    if not applicant:
        raise HTTPException(status_code=400, detail="Applicant identity is required")
    return applications_mod.list_applications(tenant, applicant)


@router.get("/alumni/app/jobs/{job_id}")
def app_job_detail(job_id: str, request: Request, applicant: str | None = None):
    tenant = _app_ctx(request)
    j = jobs_app.get_app_job(tenant, job_id, applicant)
    if not j:
        raise HTTPException(status_code=404, detail="Job not found or closed")
    return j


@router.post("/alumni/app/jobs/{job_id}/apply")
def app_apply(job_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    email = (body.get("applicantEmail") or body.get("applicant_email")
             or request.query_params.get("applicant") or "").strip().lower()
    name = (body.get("applicantName") or body.get("applicant_name") or "").strip()
    try:
        return applications_mod.apply(tenant, email, name, job_id, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ── Admin: business referrals list ───────────────────────────────────────────
@router.get("/alumni/business")
def list_business(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"referrals": referrals_mod.list_business_admin(tenant)}


def _viewer(request: Request, body: dict | None = None) -> str:
    """The app user's identity for app-facing reads/actions (query ?viewer or
    a viewer/viewerEmail body field), lower-cased."""
    body = body or {}
    return (body.get("viewer") or body.get("viewerEmail")
            or request.query_params.get("viewer") or "").strip().lower()


# ── Admin: News ──────────────────────────────────────────────────────────────
@router.get("/alumni/news")
def list_news(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"news": news_mod.list_news(tenant)}


@router.post("/alumni/news")
def create_news(body: dict, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        item = news_mod.create_news(tenant, body or {}, me.get("email") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_news_created",
                        f"Created Alumni App news “{item.get('title')}”",
                        meta={"area": "alumni_admin", "label": "Created Alumni App news"})
    return item


@router.put("/alumni/news/{news_id}")
def update_news(news_id: str, body: dict, request: Request,
                x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    try:
        return news_mod.update_news(tenant, news_id, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/news/{news_id}")
def delete_news(news_id: str, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    news_mod.delete_news(tenant, news_id)
    activity.record_for(me, tenant, "alumni_news_deleted",
                        f"Deleted Alumni App news {news_id}",
                        meta={"area": "alumni_admin", "label": "Deleted Alumni App news"})
    return {"deleted": news_id}


# ── Admin: Spotlight ─────────────────────────────────────────────────────────
@router.get("/alumni/spotlight")
def list_spotlight(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"spotlight": news_mod.list_spotlight(tenant)}


@router.post("/alumni/spotlight")
def create_spotlight(body: dict, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        item = news_mod.create_spotlight(tenant, body or {}, me.get("email") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_spotlight_created",
                        f"Created Alumni App spotlight “{item.get('name')}”",
                        meta={"area": "alumni_admin", "label": "Created Alumni App spotlight"})
    return item


@router.put("/alumni/spotlight/{spotlight_id}")
def update_spotlight(spotlight_id: str, body: dict, request: Request,
                     x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    try:
        return news_mod.update_spotlight(tenant, spotlight_id, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/spotlight/{spotlight_id}")
def delete_spotlight(spotlight_id: str, request: Request,
                     x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    news_mod.delete_spotlight(tenant, spotlight_id)
    activity.record_for(me, tenant, "alumni_spotlight_deleted",
                        f"Deleted Alumni App spotlight {spotlight_id}",
                        meta={"area": "alumni_admin", "label": "Deleted Alumni App spotlight"})
    return {"deleted": spotlight_id}


# ── Admin: Benefits ──────────────────────────────────────────────────────────
@router.get("/alumni/benefits")
def list_benefits(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"benefits": benefits_mod.list_benefits(tenant)}


@router.post("/alumni/benefits")
def create_benefit(body: dict, request: Request, x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        item = benefits_mod.create_benefit(tenant, body or {}, me.get("email") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_benefit_created",
                        f"Created Alumni App benefit “{item.get('title')}”",
                        meta={"area": "alumni_admin", "label": "Created Alumni App benefit"})
    return item


@router.put("/alumni/benefits/{benefit_id}")
def update_benefit(benefit_id: str, body: dict, request: Request,
                   x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    try:
        return benefits_mod.update_benefit(tenant, benefit_id, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/benefits/{benefit_id}")
def delete_benefit(benefit_id: str, request: Request,
                   x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    benefits_mod.delete_benefit(tenant, benefit_id)
    activity.record_for(me, tenant, "alumni_benefit_deleted",
                        f"Deleted Alumni App benefit {benefit_id}",
                        meta={"area": "alumni_admin", "label": "Deleted Alumni App benefit"})
    return {"deleted": benefit_id}


# ── Admin: Cards (read-only + status) ────────────────────────────────────────
@router.get("/alumni/cards")
def list_cards(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"cards": card_mod.list_cards(tenant)}


@router.post("/alumni/cards/{email}/status")
def set_card_status(email: str, body: dict, request: Request,
                    x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    status = str((body or {}).get("status") or "").strip().lower()
    try:
        card = card_mod.set_card_status(tenant, email, status)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_card_status",
                        f"Set Alumni App card {email.strip().lower()} to {status}",
                        meta={"area": "alumni_admin", "label": "Changed Alumni App card status"})
    return card


# ── Admin: Home content ──────────────────────────────────────────────────────
@router.get("/alumni/home")
def get_home(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return home_mod.get_home(tenant)


@router.put("/alumni/home/{key}")
def set_home_block(key: str, body: dict, request: Request,
                   x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        saved = home_mod.set_home_block(tenant, key, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_home_updated",
                        f"Updated Alumni App home block “{saved.get('key')}”",
                        meta={"area": "alumni_admin", "label": "Updated Alumni App home"})
    return saved


# ── Admin: image upload ──────────────────────────────────────────────────────
@router.post("/alumni/uploads")
async def admin_upload(request: Request, file: UploadFile = File(...),
                       x_tenant_id: str | None = Header(default=None)):
    """Admin console image/file upload (browser multipart). Validates + stores
    via the shared uploader and returns {id, fileName, url, mimeType, sizeBytes}."""
    me, tenant = _ctx(request, x_tenant_id)
    data = await file.read()
    try:
        ref = uploads_mod.store_upload(tenant, data, file.filename or "image",
                                       file.content_type or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_image_uploaded", file.filename or "image",
                        meta={"area": "alumni_admin"})
    return ref


# ── App-facing: News & Spotlight ─────────────────────────────────────────────
# NOTE: declare literal paths before /{id} paths so e.g. /spotlight/current
# isn't captured by /spotlight/{id}.
@router.get("/alumni/app/news")
def app_news(request: Request, category: str | None = None, page: int = 1,
             featured: bool | None = None, limit: int = 20):
    tenant = _app_ctx(request)
    # The featured strip wants a bare array; the normal list wants the envelope.
    if featured:
        return news_mod.featured_app_news(tenant, limit)
    return news_mod.list_app_news(tenant, category, page, featured, limit)


@router.get("/alumni/app/news/{news_id}")
def app_news_detail(news_id: str, request: Request):
    tenant = _app_ctx(request)
    n = news_mod.get_app_news(tenant, news_id)
    if not n:
        raise HTTPException(status_code=404, detail="Article not found")
    return n


@router.get("/alumni/app/spotlight/current")
def app_spotlight_current(request: Request):
    tenant = _app_ctx(request)
    s = news_mod.current_spotlight(tenant)
    if not s:
        raise HTTPException(status_code=404, detail="No spotlight story yet")
    return s


@router.get("/alumni/app/spotlight")
def app_spotlight(request: Request, limit: int = 20):
    tenant = _app_ctx(request)
    return news_mod.list_app_spotlight(tenant, limit)


@router.get("/alumni/app/spotlight/{spotlight_id}")
def app_spotlight_detail(spotlight_id: str, request: Request):
    tenant = _app_ctx(request)
    s = news_mod.get_app_spotlight(tenant, spotlight_id)
    if not s:
        raise HTTPException(status_code=404, detail="Spotlight story not found")
    return s


# ── App-facing: Benefits ─────────────────────────────────────────────────────
@router.get("/alumni/app/benefits")
def app_benefits(request: Request, category: str | None = None,
                 featured: bool | None = None, limit: int | None = None,
                 redeemed: bool | None = None, viewer: str | None = None):
    tenant = _app_ctx(request)
    return benefits_mod.list_app_benefits(tenant, category, featured, limit, redeemed, viewer)


@router.get("/alumni/app/benefits/{benefit_id}")
def app_benefit_detail(benefit_id: str, request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    b = benefits_mod.get_app_benefit(tenant, benefit_id, viewer)
    if not b:
        raise HTTPException(status_code=404, detail="Benefit not found")
    return b


@router.post("/alumni/app/benefits/{benefit_id}/redeem")
def app_benefit_redeem(benefit_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    viewer = _viewer(request, body)
    if not viewer:
        raise HTTPException(status_code=400, detail="Member identity is required")
    try:
        return benefits_mod.redeem(tenant, benefit_id, viewer)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ── App-facing: Membership card ──────────────────────────────────────────────
@router.get("/alumni/app/card")
def app_card(request: Request, viewer: str | None = None, name: str | None = None):
    tenant = _app_ctx(request)
    v = _viewer(request)
    if not v:
        raise HTTPException(status_code=400, detail="Member identity is required")
    try:
        card = card_mod.get_or_issue_card(tenant, v, name or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return card_mod.to_app_wire(card)


@router.post("/alumni/app/card/token")
def app_card_token(request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    v = _viewer(request, body)
    if not v:
        raise HTTPException(status_code=400, detail="Member identity is required")
    try:
        return card_mod.rotate_token(tenant, v)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/card/redemptions")
def app_card_redemptions(request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    v = _viewer(request)
    if not v:
        raise HTTPException(status_code=400, detail="Member identity is required")
    return card_mod.list_redemptions(tenant, v)


# ── App-facing: Partner (point-of-sale) ──────────────────────────────────────
@router.post("/alumni/app/partner/card/validate")
def app_partner_validate(body: dict, request: Request):
    tenant = _app_ctx(request)
    token = str((body or {}).get("token") or "").strip()
    return card_mod.validate(tenant, token)


@router.post("/alumni/app/partner/redemptions")
def app_partner_redeem(body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    token = str(body.get("token") or "").strip()
    benefit_id = str(body.get("benefitId") or body.get("benefit_id") or "").strip()
    outlet = str(body.get("outlet") or "").strip()
    try:
        return card_mod.partner_redeem(tenant, token, benefit_id, outlet)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/partner/stats")
def app_partner_stats(request: Request, partnerName: str | None = None):
    tenant = _app_ctx(request)
    return card_mod.partner_stats(tenant, partnerName)


# ── App-facing: Home ─────────────────────────────────────────────────────────
@router.get("/alumni/app/home")
def app_home(request: Request):
    tenant = _app_ctx(request)
    return home_mod.get_app_home(tenant)


# ══ Community / social ═══════════════════════════════════════════════════════
# The Dart client (ApiCommunityRepository / ApiCommunityGroupsRepository) hits
# the Alumni App proxy, which forwards to these /alumni/app/* routes carrying the
# signed-in member's identity (viewer / viewerEmail + viewerName in body or
# ?viewer=). Admin moderation + communities CRUD + admin DM use _ctx().

def _actor(request: Request, body: dict | None = None) -> tuple[str, str]:
    """The app member's identity (email, display name) for app-facing writes."""
    body = body or {}
    email = (body.get("viewer") or body.get("viewerEmail") or body.get("authorEmail")
             or request.query_params.get("viewer") or "").strip().lower()
    name = (body.get("viewerName") or body.get("authorName")
            or body.get("fullName") or "").strip()
    return email, name


def _require_actor(request: Request, body: dict | None = None) -> tuple[str, str]:
    email, name = _actor(request, body)
    if not email:
        raise HTTPException(status_code=400, detail="Member identity is required")
    return email, name


# ── App-facing: Community feed (literal routes before /{id}) ─────────────────
@router.get("/alumni/app/community/posts")
def app_posts(request: Request, category: str | None = None, page: int = 1,
              page_size: int = 20, author: str | None = None, viewer: str | None = None):
    tenant = _app_ctx(request)
    return community_mod.feed(tenant, viewer=viewer, category=category, page=page,
                              page_size=page_size, author=author)


@router.post("/alumni/app/community/posts")
def app_create_post(body: dict, request: Request):
    tenant = _app_ctx(request)
    email, name = _require_actor(request, body)
    try:
        return community_mod.create(tenant, email, name, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/community/categories")
def app_post_categories(request: Request):
    _app_ctx(request)
    return community_mod.categories()


@router.post("/alumni/app/community/media")
async def app_post_media(request: Request):
    """Post image upload. Raw request-body bytes + x-file-name / content-type
    headers (the Dart proxy forwards them this way). Returns {url}."""
    tenant = _app_ctx(request)
    data = await request.body()
    filename = request.headers.get("x-file-name") or "image"
    ctype = request.headers.get("content-type") or ""
    try:
        return uploads_mod.store_image(tenant, data, filename, ctype)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/community/posts/{post_id}")
def app_post_detail(post_id: str, request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    p = community_mod.get(tenant, post_id, viewer)
    if not p:
        raise HTTPException(status_code=404, detail="Post not found")
    return p


@router.delete("/alumni/app/community/posts/{post_id}")
def app_delete_post(post_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        community_mod.delete(tenant, post_id, email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"deleted": post_id}


@router.post("/alumni/app/community/posts/{post_id}/like")
def app_react_post(post_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    body = body or {}
    email, _ = _require_actor(request, body)
    reaction = str(body.get("reaction") or "like")
    try:
        return community_mod.react(tenant, post_id, email, reaction)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/app/community/posts/{post_id}/like")
def app_unreact_post(post_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        return community_mod.unreact(tenant, post_id, email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/alumni/app/community/posts/{post_id}/share")
def app_share_post(post_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _actor(request, body)
    try:
        return community_mod.share(tenant, post_id, email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/community/posts/{post_id}/comments")
def app_list_comments(post_id: str, request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    return community_mod.list_comments(tenant, post_id, viewer)


@router.post("/alumni/app/community/posts/{post_id}/comments")
def app_add_comment(post_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    email, name = _require_actor(request, body)
    try:
        return community_mod.add_comment(tenant, post_id, email, name, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/alumni/app/community/comments/{comment_id}/like")
def app_like_comment(comment_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        return community_mod.like_comment(tenant, comment_id, email, True)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/app/community/comments/{comment_id}/like")
def app_unlike_comment(comment_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        return community_mod.like_comment(tenant, comment_id, email, False)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/alumni/app/community/posts/{post_id}/report")
def app_report_post(post_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    email, _ = _actor(request, body)
    rep = community_mod.report(tenant, post_id, email, body or {})
    return {"ok": True, "report_id": rep.get("report_id")}


# ── App-facing: Communities / circles (literal before /{id}) ─────────────────
@router.get("/alumni/app/communities")
def app_communities(request: Request, q: str = "", category: str | None = None,
                    viewer: str | None = None):
    tenant = _app_ctx(request)
    return groups_mod.list_app(tenant, viewer=viewer, term=q, category=category)


@router.get("/alumni/app/communities/featured")
def app_communities_featured(request: Request, limit: int = 4, viewer: str | None = None):
    tenant = _app_ctx(request)
    return groups_mod.featured(tenant, viewer=viewer, limit=limit)


@router.get("/alumni/app/communities/mine")
def app_communities_mine(request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    return groups_mod.mine(tenant, viewer=viewer)


@router.get("/alumni/app/communities/{community_id}")
def app_community_detail(community_id: str, request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    c = groups_mod.get_app(tenant, community_id, viewer)
    if not c:
        raise HTTPException(status_code=404, detail="Community not found")
    return c


@router.post("/alumni/app/communities/{community_id}/membership")
def app_community_join(community_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    body = body or {}
    email, name = _require_actor(request, body)
    try:
        return groups_mod.join(tenant, community_id, email, name, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/app/communities/{community_id}/membership")
def app_community_leave(community_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        return groups_mod.leave(tenant, community_id, email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/communities/{community_id}/posts")
def app_community_posts(community_id: str, request: Request, page: int = 1,
                        viewer: str | None = None):
    tenant = _app_ctx(request)
    return groups_mod.group_feed(tenant, community_id, viewer=viewer, page=page)


@router.post("/alumni/app/communities/{community_id}/posts")
def app_community_create_post(community_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    email, name = _require_actor(request, body)
    try:
        return groups_mod.create_post(tenant, community_id, email, name, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/communities/{community_id}/members")
def app_community_members(community_id: str, request: Request, limit: int = 50):
    tenant = _app_ctx(request)
    return groups_mod.members(tenant, community_id, limit)


@router.get("/alumni/app/communities/{community_id}/speaker-invites")
def app_community_invites(community_id: str, request: Request):
    tenant = _app_ctx(request)
    return groups_mod.list_invites(tenant, community_id)


@router.post("/alumni/app/communities/{community_id}/speaker-invites")
def app_community_invite(community_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    email, _ = _actor(request, body)
    try:
        return groups_mod.create_invite(tenant, community_id, body or {}, email)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ── App-facing: Direct messaging ─────────────────────────────────────────────
@router.get("/alumni/app/messages/conversations")
def app_conversations(request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    v, _ = _require_actor(request)
    return messaging_mod.list_conversations(tenant, v)


@router.post("/alumni/app/messages/conversations")
def app_open_conversation(body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    email, name = _require_actor(request, body)
    recipient_id = str(body.get("recipientId") or body.get("recipient_id") or "").strip().lower() or None
    to_admin = bool(body.get("toAdmin") or body.get("to_admin"))
    recipient_name = str(body.get("recipientName") or body.get("recipient_name") or "").strip()
    try:
        return messaging_mod.open_conversation(
            tenant, email, recipient_id=recipient_id, to_admin=to_admin,
            viewer_name=name, recipient_name=recipient_name, extra=body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/messages/conversations/{conversation_id}/messages")
def app_list_messages(conversation_id: str, request: Request, page: int = 1,
                      viewer: str | None = None):
    tenant = _app_ctx(request)
    v, _ = _require_actor(request)
    try:
        return messaging_mod.list_messages(tenant, v, conversation_id, page=page)
    except messaging_mod.Forbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/alumni/app/messages/conversations/{conversation_id}/messages")
def app_send_message(conversation_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    email, name = _require_actor(request, body)
    try:
        return messaging_mod.send_message(
            tenant, email, conversation_id, str(body.get("body") or ""),
            attachments=body.get("attachments") or [], sender_name=name, extra=body)
    except messaging_mod.Forbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/alumni/app/messages/conversations/{conversation_id}/read")
def app_mark_read(conversation_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        return messaging_mod.mark_read(tenant, email, conversation_id)
    except messaging_mod.Forbidden as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


# ── App-facing: file sharing ─────────────────────────────────────────────────
@router.post("/alumni/app/uploads")
async def app_upload(request: Request):
    """Raw request-body bytes + x-file-name / content-type headers. Returns the
    attachment ref {id, fileName, url, mimeType, sizeBytes}."""
    tenant = _app_ctx(request)
    data = await request.body()
    filename = request.headers.get("x-file-name") or "file"
    ctype = request.headers.get("content-type") or ""
    try:
        return uploads_mod.store_upload(tenant, data, filename, ctype)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ══ Admin console: moderation, communities CRUD, member→admin DM ═════════════
@router.get("/alumni/community/reports")
def admin_community_reports(request: Request, status: str | None = None,
                            x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"reports": community_mod.list_reports(tenant, status)}


@router.delete("/alumni/community/posts/{post_id}")
def admin_delete_post(post_id: str, request: Request,
                      x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    community_mod.delete_admin(tenant, post_id)
    activity.record_for(me, tenant, "alumni_post_removed",
                        f"Removed Alumni App community post {post_id}",
                        meta={"area": "alumni_admin", "label": "Removed community post"})
    return {"deleted": post_id}


@router.delete("/alumni/community/comments/{comment_id}")
def admin_delete_comment(comment_id: str, request: Request,
                         x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    community_mod.delete_comment_admin(tenant, comment_id)
    activity.record_for(me, tenant, "alumni_comment_removed",
                        f"Removed Alumni App community comment {comment_id}",
                        meta={"area": "alumni_admin", "label": "Removed community comment"})
    return {"deleted": comment_id}


@router.post("/alumni/community/posts/{post_id}/pin")
def admin_pin_post(post_id: str, body: dict, request: Request,
                   x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    pinned = bool((body or {}).get("pinned", True))
    try:
        post = community_mod.pin(tenant, post_id, pinned)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_post_pinned",
                        f"{'Pinned' if pinned else 'Unpinned'} Alumni App post {post_id}",
                        meta={"area": "alumni_admin", "label": "Pinned community post"})
    return post


# ── Admin: Communities CRUD ──────────────────────────────────────────────────
@router.get("/alumni/communities")
def admin_list_communities(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"communities": groups_mod.list_admin(tenant)}


@router.post("/alumni/communities")
def admin_create_community(body: dict, request: Request,
                           x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        c = groups_mod.create(tenant, body or {}, me.get("email") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    activity.record_for(me, tenant, "alumni_community_created",
                        f"Created Alumni App community “{c.get('name')}”",
                        meta={"area": "alumni_admin", "label": "Created community"})
    return c


@router.put("/alumni/communities/{community_id}")
def admin_update_community(community_id: str, body: dict, request: Request,
                           x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    try:
        return groups_mod.update(tenant, community_id, body or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/communities/{community_id}")
def admin_delete_community(community_id: str, request: Request,
                           x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    groups_mod.delete(tenant, community_id)
    activity.record_for(me, tenant, "alumni_community_deleted",
                        f"Deleted Alumni App community {community_id}",
                        meta={"area": "alumni_admin", "label": "Deleted community"})
    return {"deleted": community_id}


# ── Admin: member→admin direct messages ──────────────────────────────────────
@router.get("/alumni/messages")
def admin_message_threads(request: Request, x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"threads": messaging_mod.list_admin_threads(tenant)}


@router.get("/alumni/messages/{conversation_id}")
def admin_message_thread(conversation_id: str, request: Request,
                         x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    try:
        return messaging_mod.get_admin_thread(tenant, conversation_id, me.get("email") or "")
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/alumni/messages/{conversation_id}/reply")
def admin_message_reply(conversation_id: str, body: dict, request: Request,
                        x_tenant_id: str | None = Header(default=None)):
    me, tenant = _ctx(request, x_tenant_id)
    body = body or {}
    try:
        return messaging_mod.admin_reply(
            tenant, me.get("email") or "", conversation_id,
            str(body.get("body") or ""), attachments=body.get("attachments") or [],
            me_name=me.get("name") or "", extra=body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ══ App-facing: HR services ══════════════════════════════════════════════════
# Member routes carry the signed-in member's identity (viewer / viewerEmail +
# viewerName). The admin queue routes additionally require the forwarded viewer
# to be an Alumni App admin (asserted inside hr_mod). Literal paths are declared
# before /{id} paths so /hr/queue isn't captured by /hr/requests/{id}.
@router.get("/alumni/app/hr/requests")
def app_hr_requests(request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    v = _viewer(request)
    if not v:
        raise HTTPException(status_code=400, detail="Member identity is required")
    return hr_mod.list_requests(tenant, v)


@router.post("/alumni/app/hr/requests")
def app_hr_submit(body: dict, request: Request):
    tenant = _app_ctx(request)
    email, name = _require_actor(request, body)
    try:
        return hr_mod.submit(tenant, email, name, body or {})
    except hr_mod.Conflict as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/alumni/app/hr/queue")
def app_hr_queue(request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    v = _viewer(request)
    if not v:
        raise HTTPException(status_code=400, detail="Member identity is required")
    try:
        return hr_mod.queue(tenant, v)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail=str(exc))


@router.post("/alumni/app/hr/queue/{request_id}/status")
def app_hr_queue_status(request_id: str, body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    email, name = _require_actor(request, body)
    document_ref = body.get("document") or body.get("documentRef") or body.get("document_ref")
    try:
        return hr_mod.update_status(
            tenant, email, request_id, str(body.get("status") or ""),
            note=body.get("note"), document_ref=document_ref, actor_name=name)
    except ValueError as exc:
        # is_app_admin failure also raises ValueError — treat it as 403.
        detail = str(exc)
        code = 403 if "admin access" in detail.lower() else 400
        raise HTTPException(status_code=code, detail=detail)


@router.get("/alumni/app/hr/requests/{request_id}")
def app_hr_request_detail(request_id: str, request: Request, viewer: str | None = None):
    tenant = _app_ctx(request)
    v = _viewer(request)
    if not v:
        raise HTTPException(status_code=400, detail="Member identity is required")
    r = hr_mod.get_request(tenant, v, request_id)
    if not r:
        raise HTTPException(status_code=404, detail="Request not found")
    return r


@router.post("/alumni/app/hr/requests/{request_id}/cancel")
def app_hr_cancel(request_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        return hr_mod.cancel(tenant, email, request_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/alumni/app/hr/requests/{request_id}/document-link")
def app_hr_document_link(request_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    try:
        return hr_mod.document_link(tenant, email, request_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ══ App-facing: Notifications + device tokens ════════════════════════════════
@router.get("/alumni/app/notifications")
def app_notifications(request: Request, type: str | None = None,
                      unread_count: bool | None = None, viewer: str | None = None):
    tenant = _app_ctx(request)
    v = _viewer(request)
    if not v:
        raise HTTPException(status_code=400, detail="Member identity is required")
    if unread_count:
        return {"count": notifications_mod.unread_count(tenant, v)}
    return notifications_mod.list_notifications(tenant, v, type)


@router.post("/alumni/app/notifications/read-all")
def app_notifications_read_all(request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    return notifications_mod.mark_all_read(tenant, email)


@router.post("/alumni/app/notifications/device-token")
def app_register_device_token(body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    email, _ = _require_actor(request, body)
    token = str(body.get("token") or "").strip()
    try:
        return notifications_mod.register_device_token(tenant, email, token)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/alumni/app/notifications/device-token")
def app_unregister_device_token(request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    body = body or {}
    email, _ = _require_actor(request, body)
    token = str(body.get("token") or request.query_params.get("token") or "").strip()
    try:
        return notifications_mod.unregister_device_token(tenant, email, token)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/alumni/app/notifications/{notification_id}/read")
def app_notification_read(notification_id: str, request: Request, body: dict | None = None):
    tenant = _app_ctx(request)
    email, _ = _require_actor(request, body)
    n = notifications_mod.mark_read(tenant, email, notification_id)
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found")
    return n


# ══ Admin: alumni activity log ═══════════════════════════════════════════════
@router.get("/alumni/activity")
def admin_alumni_activity(request: Request, limit: int = 300,
                          x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"activity": notifications_mod.admin_activity(tenant, limit)}


# ══ Mobile-app sign-in log ("who is using the app") ══════════════════════════
# The app backend posts a sign-in event (shared secret); the admin reads them.
@router.post("/alumni/app/login-event")
def app_login_event(body: dict, request: Request):
    tenant = _app_ctx(request)
    body = body or {}
    app_audit_mod.record_login(
        tenant,
        email=str(body.get("email") or ""),
        name=body.get("name"),
        platform=body.get("platform"),
        app_version=body.get("appVersion") or body.get("app_version"),
    )
    return {"ok": True}


@router.get("/alumni/login-audit")
def admin_login_audit(request: Request, limit: int = 300,
                      x_tenant_id: str | None = Header(default=None)):
    _, tenant = _ctx(request, x_tenant_id)
    return {"events": app_audit_mod.recent_logins(tenant, limit)}
