"""
Alumni App referrals — talent (refer a person) and business (refer a company).

Talent referrals differ from the existing employee-referral flow in one key way:
they ALSO create a candidate in the Talent Acquisition pipeline (T_CANDIDATES,
source "Referral", status APPLIED) when a job is chosen — so a referred person
shows up in that job's pipeline, not only in the referrals list. The referral
record itself lands in T_REFERRALS, so recruiters still see it under /ta/referrals.

Business referrals ("refer a business") are stored in their own table and shown
in the Alumni App Admin console.

All functions here are called server-to-server from the Alumni App backend; the
referrer's identity (email/name) is passed in, already resolved from their app
session.
"""
import logging
import re

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db
from app.modules.jobs import service as jobs_mod

log = logging.getLogger("moxiv.alumni.referrals")

_EMAIL_RE = re.compile(r"[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}")

# Nucleus referral status → app ReferralStatus wire value.
_REF_STATUS_WIRE = {
    "SUBMITTED": "submitted", "DUPLICATE": "duplicate", "SCREENING": "screening",
    "INTERVIEWING": "interviewing", "OFFERED": "offered", "HIRED": "hired",
    "NOT_SELECTED": "not_selected", "WITHDRAWN": "withdrawn",
}
_LEAD_STATUS_WIRE = {
    "SUBMITTED": "submitted", "ASSIGNED": "assigned", "CONTACTED": "contacted",
    "QUALIFIED": "qualified", "WON": "won", "LOST": "lost",
}


def _s(v, n: int = 200) -> str:
    return str(v or "").strip()[:n]


def _pick(payload: dict, *keys: str) -> str:
    for k in keys:
        if payload.get(k):
            return str(payload.get(k))
    return ""


# ══ Talent referrals ════════════════════════════════════════════════════════
def _add_pipeline_candidate(tenant_id: str, job: dict, r: dict) -> str | None:
    """Create a pipeline candidate for a referral (idempotent per email+job)."""
    job_id = job["job_id"]
    email = r["referred_email"]
    for row in db.tenant_query(config.T_CANDIDATES, tenant_id):
        c = from_dynamo(row)
        if c.get("job_id") == job_id and (c.get("email") or "").lower() == email:
            return c.get("candidate_id")
    cid = new_id("cand")
    cand = {
        "tenant_id": tenant_id, "candidate_id": cid, "job_id": job_id,
        "name": r["referred_name"], "email": email,
        "phone": r.get("referred_phone", ""),
        "linkedin": r.get("linkedin", ""),
        "resume_key": "",
        "source": "Referral",
        "stage": "Application", "status": "APPLIED",
        "referred_by": r.get("referrer_email", ""),
        "referrer_name": r.get("referrer_name", ""),
        "tags": ["Referral"], "notes": [], "created_at": now_iso(),
    }
    db.put(config.T_CANDIDATES, to_dynamo(cand))
    log.info("referral pipeline candidate %s for job %s (%s)", cid, job_id, tenant_id)
    return cid


def create_talent_referral(tenant_id: str, referrer_email: str, referrer_name: str,
                           payload: dict) -> dict:
    payload = payload or {}
    name = _s(_pick(payload, "candidateName", "candidate_name", "name"), 120)
    email = _s(_pick(payload, "candidateEmail", "candidate_email", "email"), 254).lower()
    if not name:
        raise ValueError("The referred person's name is required.")
    if not _EMAIL_RE.fullmatch(email):
        raise ValueError("A valid email for the referred person is required.")
    if not payload.get("consentConfirmed", payload.get("consent_confirmed")):
        raise ValueError("Referrer consent is required.")

    job_id = _s(_pick(payload, "jobId", "job_id"), 64)
    job = jobs_mod.get_job(tenant_id, job_id) if job_id else None
    if job_id and (not job or (job.get("status") or "OPEN").upper() != "OPEN"):
        raise ValueError("That job isn't open for referrals.")

    rid = new_id("ref")
    item = {
        "tenant_id": tenant_id, "referral_id": rid,
        "job_id": job_id, "job_title": (job or {}).get("title", ""),
        "referred_name": name, "referred_email": email,
        "referred_phone": _s(_pick(payload, "candidatePhone", "candidate_phone", "phone"), 40),
        "relationship": _s(_pick(payload, "relationship"), 60),
        "target_function": _s(_pick(payload, "targetFunction", "target_function"), 120),
        "linkedin": _s(_pick(payload, "linkedInUrl", "linkedin_url", "linkedin"), 300),
        "cv_file_id": _s(_pick(payload, "cvFileId", "cv_file_id"), 200),
        "note": _s(_pick(payload, "note"), 2000),
        "resume_key": "",
        "referrer_email": (referrer_email or "").strip().lower(),
        "referrer_name": _s(referrer_name, 120),
        "channel": "alumni_app",
        "status": "SUBMITTED", "points_awarded": 0,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    candidate_id = _add_pipeline_candidate(tenant_id, job, item) if job else None
    item["candidate_id"] = candidate_id or ""
    db.put(config.T_REFERRALS, to_dynamo(item))
    log.info("alumni talent referral %s by %s (job=%s)", rid, item["referrer_email"], job_id or "-")
    return talent_to_wire(item)


def list_talent_referrals(tenant_id: str, referrer_email: str) -> list[dict]:
    email = (referrer_email or "").strip().lower()
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_REFERRALS, tenant_id)]
    rows = [r for r in rows if (r.get("referrer_email") or "").lower() == email
            and r.get("channel") == "alumni_app"]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return [talent_to_wire(r) for r in rows]


def get_talent_referral(tenant_id: str, referrer_email: str, referral_id: str) -> dict | None:
    row = db.get(config.T_REFERRALS, {"tenant_id": tenant_id, "referral_id": referral_id})
    if not row:
        return None
    r = from_dynamo(row)
    if (r.get("referrer_email") or "").lower() != (referrer_email or "").strip().lower():
        return None
    return talent_to_wire(r)


def withdraw_talent_referral(tenant_id: str, referrer_email: str, referral_id: str) -> dict:
    row = db.get(config.T_REFERRALS, {"tenant_id": tenant_id, "referral_id": referral_id})
    if not row:
        raise ValueError("That referral no longer exists.")
    r = from_dynamo(row)
    if (r.get("referrer_email") or "").lower() != (referrer_email or "").strip().lower():
        raise ValueError("That referral no longer exists.")
    r["status"] = "WITHDRAWN"
    r["updated_at"] = now_iso()
    db.put(config.T_REFERRALS, to_dynamo(r))
    return talent_to_wire(r)


def talent_to_wire(r: dict) -> dict:
    return {
        "id": r.get("referral_id"),
        "candidateName": r.get("referred_name"),
        "candidateEmail": r.get("referred_email"),
        "candidatePhone": r.get("referred_phone") or "",
        "relationship": r.get("relationship") or "",
        "status": _REF_STATUS_WIRE.get((r.get("status") or "SUBMITTED").upper(), "submitted"),
        "createdAt": r.get("created_at"),
        "history": [],
        "jobId": r.get("job_id") or None,
        "jobTitle": r.get("job_title") or None,
        "targetFunction": r.get("target_function") or None,
        "note": r.get("note") or None,
        "cv": None,
        "linkedInUrl": r.get("linkedin") or None,
        "pointsAwarded": int(r.get("points_awarded") or 0),
        "recruiterName": None,
        "referrerId": None,
        "referrerName": r.get("referrer_name") or None,
    }


# ══ Business referrals ("refer a business") ═════════════════════════════════
BUSINESS_LINES = {
    "enterprise_connectivity", "cloud", "iot", "fintech", "digital_ads",
    "messaging", "devices", "digital_services", "partnership", "other",
}


def create_business_referral(tenant_id: str, referrer_email: str, referrer_name: str,
                             payload: dict) -> dict:
    payload = payload or {}
    company = _s(_pick(payload, "companyName", "company_name"), 160)
    contact = _s(_pick(payload, "contactName", "contact_name"), 120)
    cemail = _s(_pick(payload, "contactEmail", "contact_email"), 254).lower()
    if not company:
        raise ValueError("The company name is required.")
    if not contact:
        raise ValueError("A contact name is required.")
    if cemail and not _EMAIL_RE.fullmatch(cemail):
        raise ValueError("Enter a valid contact email.")
    if not payload.get("consentConfirmed", payload.get("consent_confirmed")):
        raise ValueError("Referrer consent is required.")
    line = _s(_pick(payload, "businessLine", "business_line"), 40).lower() or "other"
    if line not in BUSINESS_LINES:
        line = "other"
    try:
        seats = int(_pick(payload, "estimatedSeats", "estimated_seats") or 0) or None
    except (TypeError, ValueError):
        seats = None

    rid = new_id("biz")
    item = {
        "tenant_id": tenant_id, "referral_id": rid,
        "company_name": company, "contact_name": contact,
        "contact_email": cemail,
        "contact_phone": _s(_pick(payload, "contactPhone", "contact_phone"), 40),
        "business_line": line,
        "requirement": _s(_pick(payload, "requirement"), 4000),
        "city": _s(_pick(payload, "city"), 120),
        "estimated_seats": seats,
        "referrer_email": (referrer_email or "").strip().lower(),
        "referrer_name": _s(referrer_name, 120),
        "status": "SUBMITTED", "points_awarded": 0,
        "assigned_team": "", "assigned_owner": "",
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_BUSINESS, to_dynamo(item))
    log.info("alumni business referral %s by %s", rid, item["referrer_email"])
    return business_to_wire(item)


def list_business_referrals(tenant_id: str, referrer_email: str | None = None) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_BUSINESS, tenant_id)]
    if referrer_email:
        e = referrer_email.strip().lower()
        rows = [r for r in rows if (r.get("referrer_email") or "").lower() == e]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return [business_to_wire(r) for r in rows]


def list_business_admin(tenant_id: str) -> list[dict]:
    """Admin view — the stored rows (snake_case) newest first."""
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_BUSINESS, tenant_id)]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def business_to_wire(r: dict) -> dict:
    return {
        "id": r.get("referral_id"),
        "companyName": r.get("company_name"),
        "contactName": r.get("contact_name"),
        "contactEmail": r.get("contact_email") or "",
        "contactPhone": r.get("contact_phone") or "",
        "businessLine": r.get("business_line") or "other",
        "requirement": r.get("requirement") or "",
        "city": r.get("city") or "",
        "status": _LEAD_STATUS_WIRE.get((r.get("status") or "SUBMITTED").upper(), "submitted"),
        "createdAt": r.get("created_at"),
        "history": [],
        "estimatedSeats": r.get("estimated_seats"),
        "assignedTeam": r.get("assigned_team") or None,
        "assignedOwner": r.get("assigned_owner") or None,
        "pointsAwarded": int(r.get("points_awarded") or 0),
        "referrerId": None,
        "referrerName": r.get("referrer_name") or None,
    }
