"""
Self-serve careers accounts.

A candidate creates one account (email + password), then applies to any number of
jobs from it — each application becomes a candidate record the Screening Agent
picks up, and the account can see the status of all of them. Returning applicants
sign in and their profile pre-fills the form.

Account   → CandidateAccounts (email + password hash + saved profile)
Application → MoxivCandidates row (status APPLIED, linked by account_email)
"""
import functools
import logging
import re

from app.core import config
from app.core import security
from app.db import facade as db
from app.modules.jobs import service as jobs_mod
from app.modules.candidates import applications as applications_mod
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.careers")

PROFILE_FIELDS = ("phone", "location", "current_title", "current_company",
                  "total_experience_years", "skills", "summary", "linkedin",
                  "headline", "resume_key")
# Longest value kept per field; anything longer is cut, not stored whole.
_MAX_LEN = {"summary": 4000, "linkedin": 300, "headline": 200, "resume_key": 512}
_EMAIL = re.compile(r"^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$")


@functools.lru_cache(maxsize=1)
def _dummy_hash() -> str:
    """Checked against when an email has no account, so a sign-in takes as long
    whether or not the account exists (no timing-based account discovery)."""
    return security.hash_password("timing-equaliser-not-a-password")


def _s(v) -> str:
    return str(v).strip() if v is not None else ""


def resume_prefix(tenant_id: str, email: str) -> str:
    """Where this account's résumé uploads live (see /careers/resume-url)."""
    return f"tenants/{tenant_id}/careers/{re.sub(r'[^a-z0-9]+', '_', _s(email).lower())}/"


def _own_resume_key(tenant_id: str, email: str, key) -> str:
    """The key if it is one of this account's own uploads, else "" (OWASP A01):
    a key pointing anywhere else would have the screening agent read, and staff
    open, someone else's file as this applicant's CV."""
    key = _s(key)
    if not key:
        return ""
    if ".." in key or "//" in key or "\\" in key or not re.fullmatch(r"[A-Za-z0-9/_.\-]{1,512}", key):
        return ""
    return key if key.startswith(resume_prefix(tenant_id, email)) else ""


class EmailInUse(ValueError):
    """Signup for an email that already has an account — caught so the endpoint
    can answer generically and not disclose that the email exists (VAPT-006)."""


# A small blocklist of obviously weak/predictable passwords (VAPT-011). Not a
# substitute for HIBP, but it refuses the common ones a spray would try first.
_COMMON_PASSWORDS = frozenset({
    "password12", "qwerty1234", "abcdefgh12", "password123", "password1234",
    "qwerty12345", "letmein1234", "welcome1234", "admin1234567", "iloveyou123",
    "password@123", "qwerty@1234", "abcd@12345", "pakistan123", "jazz@12345",
})


def password_problem(password: str) -> str | None:
    """Why a password is refused, or None (OWASP A07 / VAPT-011: weak passwords).
    Requires length + mixed case + digit + special, and rejects obvious patterns."""
    p = password or ""
    if len(p) < 12:
        return "Password must be at least 12 characters"
    if len(p) > 128:
        return "Password must be at most 128 characters"
    if not re.search(r"[a-z]", p):
        return "Password must contain a lowercase letter"
    if not re.search(r"[A-Z]", p):
        return "Password must contain an uppercase letter"
    if not re.search(r"\d", p):
        return "Password must contain a digit"
    if not re.search(r"[^A-Za-z0-9]", p):
        return "Password must contain a special character"
    if p.lower() in _COMMON_PASSWORDS or re.search(r"(.)\1\1\1", p):
        return "Password is too common or predictable — choose a stronger one"
    return None


def get_account(tenant_id: str, email: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_CANDIDATE_ACCOUNTS, tenant_id, "email", _s(email).lower()))


def create_account(tenant_id: str, email: str, password: str, name: str) -> dict:
    email = _s(email).lower()
    if not _EMAIL.match(email):
        raise ValueError("Enter a valid email")
    problem = password_problem(password)
    if problem:
        raise ValueError(problem)
    if not _s(name) or len(_s(name)) > 120:
        raise ValueError("Enter your name")
    if get_account(tenant_id, email):
        raise EmailInUse("email already registered")
    acct = {
        "tenant_id": tenant_id, "email": email, "name": _s(name),
        "password_hash": security.hash_password(password),
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_CANDIDATE_ACCOUNTS, to_dynamo(acct))
    log.info("careers account created: %s", email)
    return _public(acct)


def login(tenant_id: str, email: str, password: str) -> dict | None:
    password = str(password or "")[:256]
    acct = get_account(tenant_id, _s(email).lower()[:254])
    ok = security.verify_password(password, acct.get("password_hash", "") if acct else _dummy_hash())
    if not acct or not ok:
        return None
    return _public(acct)


def _clean(field: str, value):
    if field == "skills":
        items = value if isinstance(value, list) else str(value).split(",")
        return [_s(x)[:60] for x in items if _s(x)][:40]
    if field == "total_experience_years":
        try:
            return max(0.0, min(60.0, float(value)))
        except (TypeError, ValueError):
            return 0.0
    return _s(value)[:_MAX_LEN.get(field, 120)]


def update_profile(tenant_id: str, email: str, fields: dict) -> dict:
    acct = get_account(tenant_id, email)
    if not acct:
        raise ValueError("account not found")
    for f in PROFILE_FIELDS:
        if f in fields and fields[f] not in (None, ""):
            acct[f] = _clean(f, fields[f])
    acct["resume_key"] = _own_resume_key(tenant_id, email, acct.get("resume_key"))
    if _s(fields.get("name")):
        acct["name"] = _s(fields["name"])[:120]
    acct["updated_at"] = now_iso()
    db.put(config.T_CANDIDATE_ACCOUNTS, to_dynamo(acct))
    return _public(acct)


def _public(acct: dict) -> dict:
    return {k: v for k, v in acct.items() if k != "password_hash"}


# ── Applications ────────────────────────────────────────────────────────────
def apply(tenant_id: str, email: str, job_id: str, fields: dict) -> dict:
    acct = get_account(tenant_id, email)
    if not acct:
        raise ValueError("account not found")
    job = jobs_mod.get_job(tenant_id, job_id)
    if not job or (job.get("status") or "OPEN").upper() != "OPEN":
        raise ValueError("This job is no longer accepting applications")

    # Save the profile onto the account so it pre-fills next time.
    update_profile(tenant_id, email, fields)
    acct = get_account(tenant_id, email)

    # One application per job per account.
    existing = [c for c in my_applications(tenant_id, email) if c.get("job_id") == job_id]
    if existing:
        return {"already_applied": True, "candidate_id": existing[0]["candidate_id"],
                "job_title": job.get("title")}

    skills = acct.get("skills") or []
    if isinstance(skills, str):
        skills = [s.strip() for s in skills.split(",") if s.strip()]

    # Mandatory identity + declarations collected on every application. Normalised
    # with the same helpers the admin path uses, so the shape is identical.
    cnic = applications_mod.normalize_cnic(fields.get("cnic"))
    if len(cnic) != 13:
        raise ValueError("CNIC must be 13 digits")
    previously_employed_by_jazz = applications_mod._bool(fields.get("previously_employed_by_jazz"))
    jazz_relatives = applications_mod._jazz_relatives(fields.get("jazz_relatives"))

    # ISG Cybersecurity: explicit, recorded consent for processing the candidate's
    # CV, CNIC and interview video recording (including AI-assisted assessment)
    # before any of it is collected/used. Applying without consent is refused.
    if not applications_mod._bool(fields.get("consent")):
        raise ValueError(
            "Please accept the data-processing consent to submit your application.")
    consent = {
        "accepted": True,
        "scope": ["cv", "cnic", "interview_video", "ai_assisted_assessment"],
        "text_version": "v1-2026-11",
    }

    cid = new_id("cand")
    cand = {
        "tenant_id": tenant_id, "candidate_id": cid, "job_id": job_id,
        "account_email": email, "name": acct.get("name"), "email": email,
        "phone": _s(fields.get("phone"))[:32] or acct.get("phone", ""),
        "cnic": cnic,
        "previously_employed_by_jazz": previously_employed_by_jazz,
        "jazz_relatives": jazz_relatives,
        "consent": consent, "consent_at": now_iso(),
        "location": acct.get("location", ""),
        "headline": acct.get("headline") or acct.get("current_title", ""),
        "summary": acct.get("summary", ""),
        "current_title": acct.get("current_title", ""),
        "current_company": acct.get("current_company", ""),
        "total_experience_years": float(acct.get("total_experience_years") or 0),
        "linkedin": acct.get("linkedin", ""),
        "resume_key": (_own_resume_key(tenant_id, email, fields.get("resume_key"))
                       or acct.get("resume_key", "")),
        "source": "Careers Site",
        "stage": "Application", "status": "APPLIED",
        "tags": [], "notes": [], "created_at": now_iso(),
    }
    db.put(config.T_CANDIDATES, to_dynamo(cand))
    if skills or cand["total_experience_years"]:
        db.put(config.T_PROFILES, to_dynamo({
            "tenant_id": tenant_id, "candidate_id": cid,
            "skills": [str(s) for s in skills][:40],
            "years_experience": cand["total_experience_years"],
            "headline": cand["headline"]}))
    log.info("careers application %s for job %s by %s", cid, job_id, email)
    return {"ok": True, "candidate_id": cid, "job_title": job.get("title")}


def my_applications(tenant_id: str, email: str) -> list[dict]:
    # Only applications made from this account. Sign-up doesn't prove the
    # email is yours, so matching on a candidate's plain email would let anyone
    # register someone else's address and read their applications.
    email = _s(email).lower()
    rows = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant_id)
            if (c.get("account_email") or "").lower() == email]
    out = []
    for c in rows:
        job = jobs_mod.get_job(tenant_id, c.get("job_id")) or {}
        out.append({
            "candidate_id": c["candidate_id"], "job_id": c.get("job_id"),
            "job_title": job.get("title"), "location": job.get("location"),
            "status": c.get("status"), "stage": c.get("stage"),
            "applied_at": (c.get("created_at") or "")[:10],
        })
    out.sort(key=lambda x: x.get("applied_at") or "", reverse=True)
    return out
