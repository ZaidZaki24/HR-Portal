"""
Employee referrals — refer someone for a published job.

Any signed-in person (employee, manager, HR, admin) can submit a referral: a
published job + the referred person's name/contact/email + an optional CV. The
CV is uploaded with the same presigned-PUT + magic-byte-validated path as every
other upload (storage/router.py), under a per-referrer key prefix so one person
can't attach another person's file.
"""
import logging
import re

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db
from app.modules.jobs import service as jobs_mod

log = logging.getLogger("moxiv.referrals")

_ALLOWED_RESUME_EXT = {"pdf", "doc", "docx"}
_RESUME_CT = {
    "pdf": "application/pdf",
    "doc": "application/msword",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
_EMAIL_RE = re.compile(r"[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}")


def _prefix(tenant_id: str, referrer_email: str) -> str:
    safe = re.sub(r"[^a-z0-9]+", "_", (referrer_email or "").lower()).strip("_") or "anon"
    return f"tenants/{tenant_id}/referrals/{safe}/"


def published_jobs(tenant_id: str) -> list[dict]:
    """Open jobs, for the referral dropdown. Minimal fields only."""
    out = []
    for j in jobs_mod.list_jobs(tenant_id):
        if (j.get("status") or "OPEN").upper() == "OPEN":
            out.append({
                "job_id": j.get("job_id"),
                "title": j.get("title"),
                "department": j.get("department") or j.get("technical_domain") or "",
                "location": j.get("location") or "",
            })
    out.sort(key=lambda x: (x.get("title") or "").lower())
    return out


def presign_resume(tenant_id: str, referrer_email: str, filename: str) -> dict:
    from app.infra.storage import media
    fn = filename or "resume.pdf"
    ext = fn.rsplit(".", 1)[-1].lower() if "." in fn else "pdf"
    if ext not in _ALLOWED_RESUME_EXT:
        ext = "pdf"
    key = f"{_prefix(tenant_id, referrer_email)}{new_id('cv')}.{ext}"
    return {"upload_url": media.presign_put(key, _RESUME_CT[ext]), "key": key}


def create_referral(tenant_id: str, referrer_email: str, referrer_name: str, payload: dict) -> dict:
    payload = payload or {}
    job_id = str(payload.get("job_id") or "").strip()
    name = str(payload.get("name") or "").strip()[:120]
    email = str(payload.get("email") or "").strip().lower()[:254]
    phone = str(payload.get("phone") or "").strip()[:40]
    note = str(payload.get("note") or "").strip()[:2000]
    resume_key = str(payload.get("resume_key") or "").strip()

    if not job_id:
        raise ValueError("Please choose a job to refer for.")
    if not name:
        raise ValueError("The referred person's name is required.")
    if not _EMAIL_RE.fullmatch(email):
        raise ValueError("A valid email for the referred person is required.")

    job = jobs_mod.get_job(tenant_id, job_id)
    if not job or (job.get("status") or "OPEN").upper() != "OPEN":
        raise ValueError("That job isn't open for referrals.")
    # A resume key, if given, must be one this referrer uploaded (OWASP A01).
    if resume_key and not resume_key.startswith(_prefix(tenant_id, referrer_email)):
        raise ValueError("Invalid resume reference.")

    rid = new_id("ref")
    item = {
        "tenant_id": tenant_id, "referral_id": rid,
        "job_id": job_id, "job_title": job.get("title"),
        "referred_name": name, "referred_email": email, "referred_phone": phone,
        "resume_key": resume_key, "note": note,
        "referrer_email": (referrer_email or "").strip().lower(),
        "referrer_name": referrer_name or "",
        "status": "SUBMITTED",
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_REFERRALS, to_dynamo(item))
    log.info("referral %s for job %s by %s", rid, job_id, item["referrer_email"])
    return from_dynamo(item)


def my_referrals(tenant_id: str, referrer_email: str) -> list[dict]:
    email = (referrer_email or "").strip().lower()
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_REFERRALS, tenant_id)]
    rows = [r for r in rows if (r.get("referrer_email") or "") == email]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def list_referrals(tenant_id: str) -> list[dict]:
    """Every referral (HR/recruiter view)."""
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_REFERRALS, tenant_id)]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows
