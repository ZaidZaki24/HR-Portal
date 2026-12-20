"""
Alumni App job applications.

When an alumnus applies through the app, they fill the same details as the Talent
Acquisition careers form (résumé optional, phone, CNIC, experience, skills,
consent, Jazz declarations). We create a pipeline candidate (T_CANDIDATES,
status APPLIED, source "Alumni App") so the application lands in that job's
Talent Acquisition pipeline exactly like a careers-site application.

Called server-to-server from the Alumni App backend; the applicant's identity
(email/name) is passed in, resolved from their app session.
"""
import logging
import re

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db
from app.modules.jobs import service as jobs_mod
from app.modules.alumni import jobs as app_jobs

log = logging.getLogger("moxiv.alumni.applications")

_EMAIL_RE = re.compile(r"[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}")

# Nucleus candidate status → app JobApplicationStatus wire value.
_APP_STATUS_WIRE = {
    "APPLIED": "submitted", "INVITED": "submitted", "SCREENING": "under_review",
    "SHORTLISTED": "under_review", "INTERVIEW": "interviewing",
    "INTERVIEWING": "interviewing", "OFFER": "offer", "OFFERED": "offer",
    "HIRED": "offer", "REJECTED": "rejected", "NOT_SELECTED": "rejected",
    "WITHDRAWN": "withdrawn",
}


def _s(v, n: int = 200) -> str:
    return str(v or "").strip()[:n]


def apply(tenant_id: str, applicant_email: str, applicant_name: str,
          job_id: str, payload: dict) -> dict:
    payload = payload or {}
    email = (applicant_email or "").strip().lower()
    if not _EMAIL_RE.fullmatch(email):
        raise ValueError("A valid applicant email is required.")
    job_id = _s(job_id, 64)
    job = jobs_mod.get_job(tenant_id, job_id) if job_id else None
    if not job or (job.get("status") or "OPEN").upper() != "OPEN":
        raise ValueError("That job isn't open for applications.")

    # Idempotency: one application per email+job.
    for row in db.tenant_query(config.T_CANDIDATES, tenant_id):
        c = from_dynamo(row)
        if c.get("job_id") == job_id and (c.get("email") or "").lower() == email:
            return app_jobs.to_app_job(job, applied=True)

    cnic = re.sub(r"\D", "", str(payload.get("cnic") or ""))
    if len(cnic) != 13:
        raise ValueError("CNIC must be 13 digits.")
    if not payload.get("consent"):
        raise ValueError("Please accept the data-processing consent to apply.")

    try:
        years = max(0.0, min(60.0, float(payload.get("total_experience_years")
                                         or payload.get("totalExperienceYears") or 0)))
    except (TypeError, ValueError):
        years = 0.0
    skills = payload.get("skills") or []
    if isinstance(skills, str):
        skills = [s.strip() for s in skills.split(",") if s.strip()]
    skills = [str(s)[:60] for s in skills][:40] if isinstance(skills, list) else []

    relatives = payload.get("jazz_relatives") or payload.get("jazzRelatives") or {}
    cid = new_id("cand")
    cand = {
        "tenant_id": tenant_id, "candidate_id": cid, "job_id": job_id,
        "name": _s(applicant_name, 120) or email.split("@")[0],
        "email": email,
        "phone": _s(payload.get("phone"), 40),
        "cnic": cnic,
        "current_title": _s(payload.get("current_title") or payload.get("currentTitle")),
        "current_company": _s(payload.get("current_company") or payload.get("currentCompany")),
        "total_experience_years": years,
        "summary": _s(payload.get("summary"), 4000),
        "cover_letter": _s(payload.get("coverNote") or payload.get("cover_note")
                           or payload.get("cover_letter"), 4000),
        "linkedin": _s(payload.get("linkedin") or payload.get("linkedInUrl"), 300),
        "previously_employed_by_jazz": bool(payload.get("previously_employed_by_jazz")
                                            or payload.get("previouslyEmployedByJazz")),
        "jazz_relatives": relatives if isinstance(relatives, dict) else {},
        "resume_key": "",
        "source": "Alumni App",
        "stage": "Application", "status": "APPLIED",
        "job_title": job.get("title", ""),
        "consent": {"scope": ["cv", "cnic", "interview_video", "ai_assisted_assessment"],
                    "text_version": "v1-2026-11", "at": now_iso()},
        "tags": ["Alumni App"], "notes": [], "created_at": now_iso(),
    }
    db.put(config.T_CANDIDATES, to_dynamo(cand))
    if skills or years:
        db.put(config.T_PROFILES, to_dynamo({
            "tenant_id": tenant_id, "candidate_id": cid,
            "skills": skills, "years_experience": years,
            "headline": _s(payload.get("current_title") or payload.get("currentTitle")),
        }))
    log.info("alumni application %s for job %s (%s)", cid, job_id, tenant_id)
    return app_jobs.to_app_job(job, applied=True)


def list_applications(tenant_id: str, applicant_email: str) -> list[dict]:
    email = (applicant_email or "").strip().lower()
    out = []
    for row in db.tenant_query(config.T_CANDIDATES, tenant_id):
        c = from_dynamo(row)
        if (c.get("email") or "").lower() != email or c.get("source") != "Alumni App":
            continue
        out.append({
            "id": c.get("candidate_id"),
            "jobId": c.get("job_id"),
            "jobTitle": c.get("job_title") or "",
            "status": _APP_STATUS_WIRE.get((c.get("status") or "APPLIED").upper(), "submitted"),
            "submittedAt": c.get("created_at"),
            "coverNote": c.get("cover_letter") or None,
        })
    out.sort(key=lambda a: a.get("submittedAt") or "", reverse=True)
    return out
