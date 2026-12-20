"""
Alumni App jobs — expose Nucleus open jobs in the mobile app's Job wire shape,
and track which jobs the app user has applied to.

The mobile app's Job model uses a fixed set of enum wire values; Nucleus stores
these as free text, so we map with safe fallbacks (an unknown value never breaks
the client — it falls back to a valid enum member).
"""
import logging

from app.core import config
from app.db import facade as db
from app.core.utils import from_dynamo
from app.modules.jobs import service as jobs_mod

log = logging.getLogger("moxiv.alumni.jobs")

_DEPARTMENTS = {
    "technology", "digital", "commercial", "marketing", "finance", "hr",
    "customer_experience", "network_ops", "strategy", "legal",
    "data_analytics", "enterprise",
}
_DEPT_HINTS = [
    ("data", "data_analytics"), ("analyt", "data_analytics"), ("network", "network_ops"),
    ("ops", "network_ops"), ("customer", "customer_experience"), ("legal", "legal"),
    ("finance", "finance"), ("account", "finance"), ("market", "marketing"),
    ("brand", "marketing"), ("hr", "hr"), ("people", "hr"), ("talent", "hr"),
    ("commercial", "commercial"), ("sales", "commercial"), ("strategy", "strategy"),
    ("digital", "digital"), ("enterprise", "enterprise"), ("tech", "technology"),
    ("engineer", "technology"), ("it", "technology"), ("software", "technology"),
]
_EXP_HINTS = [
    ("exec", "executive"), ("chief", "executive"), ("head", "lead"), ("lead", "lead"),
    ("principal", "lead"), ("senior", "senior"), ("sr", "senior"), ("mid", "mid"),
    ("associate", "associate"), ("junior", "entry"), ("jr", "entry"),
    ("entry", "entry"), ("intern", "entry"), ("fresh", "entry"),
]


def _map(text: str, hints, valid: set, default: str) -> str:
    t = (text or "").strip().lower()
    if t in valid:
        return t
    for needle, out in hints:
        if needle in t:
            return out
    return default


def _work_mode(text: str) -> str:
    t = (text or "").strip().lower()
    if "remote" in t:
        return "remote"
    if "hybrid" in t:
        return "hybrid"
    return "onsite"


def _years(j: dict) -> int:
    for k in ("min_years_experience", "min_experience", "years_experience"):
        try:
            v = j.get(k)
            if v not in (None, ""):
                return max(0, int(float(v)))
        except (TypeError, ValueError):
            pass
    return 0


def to_app_job(j: dict, applied: bool = False) -> dict:
    return {
        "id": j.get("job_id"),
        "title": j.get("title") or "",
        "department": _map(j.get("department"), _DEPT_HINTS, _DEPARTMENTS, "technology"),
        "location": j.get("location") or "",
        "employmentType": "full_time",
        "workMode": _work_mode(j.get("work_model")),
        "description": j.get("description") or "",
        "postedAt": j.get("created_at") or j.get("posted_at") or None,
        "deadline": j.get("last_date_to_apply") or None,
        "responsibilities": j.get("key_responsibilities") or [],
        "requiredSkills": j.get("required_skills") or [],
        "niceToHaveSkills": j.get("nice_to_have_skills") or [],
        "minYearsExperience": _years(j),
        "experienceLevel": _map(j.get("experience_level"), _EXP_HINTS,
                                {"entry", "associate", "mid", "senior", "lead", "executive"}, "mid"),
        "salaryRange": j.get("salary") or None,
        "isSaved": False,
        "applicationStatus": "submitted" if applied else "not_applied",
        "matchScore": None,
        "matchReasons": [],
        "applicantCount": 0,
        "isAlumniPriority": False,
    }


def _applied_job_ids(tenant_id: str, applicant_email: str | None) -> set:
    if not applicant_email:
        return set()
    e = applicant_email.strip().lower()
    out = set()
    for row in db.tenant_query(config.T_CANDIDATES, tenant_id):
        c = from_dynamo(row)
        if (c.get("email") or "").lower() == e and c.get("job_id"):
            out.add(c.get("job_id"))
    return out


def list_app_jobs(tenant_id: str, applicant_email: str | None = None) -> list[dict]:
    applied = _applied_job_ids(tenant_id, applicant_email)
    out = []
    for j in jobs_mod.list_jobs(tenant_id, with_counts=False):
        if (j.get("status") or "OPEN").upper() != "OPEN":
            continue
        out.append(to_app_job(j, j.get("job_id") in applied))
    out.sort(key=lambda x: x.get("title") or "")
    return out


def get_app_job(tenant_id: str, job_id: str, applicant_email: str | None = None) -> dict | None:
    j = jobs_mod.get_job(tenant_id, job_id)
    if not j or (j.get("status") or "OPEN").upper() != "OPEN":
        return None
    applied = job_id in _applied_job_ids(tenant_id, applicant_email)
    return to_app_job(j, applied)
