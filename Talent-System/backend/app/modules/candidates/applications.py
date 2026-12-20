"""
The candidate application record — everything a person submits when they apply.

⚠️ THIS DATA NEVER REACHES THE AI.

There are two separate records per candidate, and the split is deliberate:

  T_CANDIDATES (here)  the application: identity, contact, salary expectation,
                       EEO self-identification, Jazz-relative declarations.
  T_PROFILES           the assessment: skills, projects, years, education.
                       This is the ONLY one passed to Bedrock (see
                       prompts._candidate_context).

Gender, date of birth, disability status, salary, and relative declarations are
protected or commercially sensitive. If any of it entered the question or
evaluation prompt it could bias a hiring decision — illegal under equal-
opportunity rules and indefensible to a candidate. Keep them on this record, and
never copy them into the profile.
"""
import re

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, from_dynamo, to_dynamo

GENDERS = ("MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY")
APPLICANT_TYPES = ("INTERNAL", "EXTERNAL")
YES_NO = ("YES", "NO", "PREFER_NOT_TO_SAY")


def _s(v) -> str:
    return str(v).strip() if v is not None else ""


def _enum(v, allowed, default=""):
    v = _s(v).upper().replace(" ", "_").replace("-", "_")
    return v if v in allowed else default


def _bool(v) -> bool:
    if isinstance(v, bool):
        return v
    return _s(v).upper() in ("YES", "TRUE", "1", "Y")


def normalize_cnic(v) -> str:
    return re.sub(r"\D", "", _s(v))


def _reference(r: dict | None) -> dict:
    r = r or {}
    return {
        "name": _s(r.get("name")),
        "phone_country_code": _s(r.get("phone_country_code")) or "+92",
        "mobile_phone": _s(r.get("mobile_phone")),
        "email": _s(r.get("email")),
        "relationship": _s(r.get("relationship")),
        "company": _s(r.get("company")),
        "designation": _s(r.get("designation")),
    }


def _work_experience(items) -> list[dict]:
    out = []
    for w in items or []:
        if not isinstance(w, dict):
            continue
        row = {
            "company": _s(w.get("company")),
            "designation": _s(w.get("designation") or w.get("title")),
            "from": _s(w.get("from") or w.get("start")),
            "to": _s(w.get("to") or w.get("end")),
            "is_current": _bool(w.get("is_current")),
            "location": _s(w.get("location")),
            "description": _s(w.get("description")),
        }
        if row["company"] or row["designation"]:
            out.append(row)
    return out


def _salary(s: dict | None) -> dict:
    """Gross = basic + house rent + utility allowance. We compute it, never trust it."""
    s = s or {}
    def num(k):
        try:
            return float(s.get(k) or 0)
        except (TypeError, ValueError):
            return 0.0
    basic, rent, utility = num("basic"), num("house_rent"), num("utility_allowance")
    return {
        "currency": _s(s.get("currency")) or "PKR",
        "basic": basic,
        "house_rent": rent,
        "utility_allowance": utility,
        "gross_monthly_before_tax": round(basic + rent + utility, 2),
    }


def _jazz_relatives(r: dict | None) -> dict:
    r = r or {}
    has = _bool(r.get("has_relatives"))
    people = []
    for p in (r.get("relatives") or []) if has else []:
        if not isinstance(p, dict):
            continue
        row = {"name": _s(p.get("name")), "designation": _s(p.get("designation")),
               "relationship": _s(p.get("relationship"))}
        if row["name"]:
            people.append(row)
    return {"has_relatives": has, "relatives": people}


def _eeo(e: dict | None) -> dict:
    """
    Voluntary self-identification. Disclosed for accommodation and reporting only
    — it is never scored and never leaves this record.
    """
    e = e or {}
    identifies = _enum(e.get("identifies_as_disabled"), YES_NO, "PREFER_NOT_TO_SAY")
    return {
        "identifies_as_disabled": identifies,
        "disability_type": _s(e.get("disability_type")) if identifies == "YES" else "",
        "cnic_scan_key": _s(e.get("cnic_scan_key")),
        "impairment_confirmation_key": _s(e.get("impairment_confirmation_key")),
        "accommodations_requested": _s(e.get("accommodations_requested")),
    }


def normalize(tenant_id: str, candidate_id: str, job_id: str, payload: dict,
              created_at: str | None = None) -> dict:
    first = _s(payload.get("first_name"))
    last = _s(payload.get("last_name"))
    full = _s(payload.get("name")) or " ".join(x for x in (first, last) if x)
    if not full:
        raise ValueError("Candidate name is required")

    cnic = normalize_cnic(payload.get("cnic"))
    if len(cnic) != 13:
        raise ValueError("CNIC must be 13 digits")

    cc = _s(payload.get("phone_country_code")) or "+92"
    mobile = _s(payload.get("mobile_phone") or payload.get("phone"))

    return {
        "tenant_id": tenant_id, "candidate_id": candidate_id, "job_id": job_id,

        # ── identity & contact ──
        "first_name": first, "last_name": last, "name": full,
        "phone_country_code": cc,
        "mobile_phone": mobile,
        "phone": f"{cc} {mobile}".strip(),          # display/SMS convenience
        "email": _s(payload.get("email")),
        "location": _s(payload.get("location")),
        "permanent_address": _s(payload.get("permanent_address")),
        "cnic": cnic,
        "date_of_birth": _s(payload.get("date_of_birth")),
        "gender": _enum(payload.get("gender"), GENDERS, "PREFER_NOT_TO_SAY"),
        "photo_key": _s(payload.get("photo_key")),
        "resume_key": _s(payload.get("resume_key")),
        # scan of the candidate's CNIC — its face is matched against the live
        # selfie at the interview's identity step (see integrity.match_cnic).
        "cnic_image_key": _s(payload.get("cnic_image_key")),

        # ── the pitch ──
        "headline": _s(payload.get("headline")),
        "summary": _s(payload.get("summary")),
        "cover_letter": _s(payload.get("cover_letter")),
        "highest_degree": _s(payload.get("highest_degree")),
        "total_experience_years": float(payload.get("total_experience_years") or 0),
        "work_experience": _work_experience(payload.get("work_experience")),
        "current_company": _s(payload.get("current_company")),
        "current_title": _s(payload.get("current_title")),
        "linkedin": _s(payload.get("linkedin")),
        "portfolio": _s(payload.get("portfolio")),

        # ── references ──
        "reference_1": _reference(payload.get("reference_1")),
        "reference_2": _reference(payload.get("reference_2")),

        # ── availability & compensation ──
        "notice_period": _s(payload.get("notice_period")),
        "open_to_relocation": _bool(payload.get("open_to_relocation")),
        "other_benefits": _s(payload.get("other_benefits")),
        "salary": _salary(payload.get("salary")),

        # ── Jazz-specific declarations ──
        "applicant_type": _enum(payload.get("applicant_type"), APPLICANT_TYPES, "EXTERNAL"),
        "previously_employed_by_jazz": _bool(payload.get("previously_employed_by_jazz")),
        "jazz_relatives": _jazz_relatives(payload.get("jazz_relatives")),

        # ── voluntary EEO (never scored) ──
        "eeo": _eeo(payload.get("eeo")),

        # ── pipeline ──
        "source": _s(payload.get("source")) or "Careers Site",
        "stage": _s(payload.get("stage")) or "AI Interview",
        "status": _s(payload.get("status")) or "APPLIED",
        "tags": payload.get("tags") or [],
        "notes": payload.get("notes") or [],
        "created_at": created_at or now_iso(),
        "updated_at": now_iso(),
    }


def create(tenant_id: str, job_id: str, payload: dict) -> dict:
    from app.core.utils import new_id
    item = normalize(tenant_id, new_id("cand"), job_id, payload)
    db.put(config.T_CANDIDATES, to_dynamo(item))
    return from_dynamo(item)


def update(tenant_id: str, candidate_id: str, payload: dict) -> dict:
    existing = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id,
                                         "candidate_id", candidate_id))
    if not existing:
        raise ValueError("Candidate not found")
    item = normalize(tenant_id, candidate_id, existing.get("job_id"),
                     {**existing, **payload}, existing.get("created_at"))
    db.put(config.T_CANDIDATES, to_dynamo(item))
    return from_dynamo(item)


def with_documents(tenant_id: str, candidate: dict) -> dict:
    """Presign the stored files so the admin panel can open them."""
    from app.infra.storage import media
    out = dict(candidate)
    for field, target in (("photo_key", "photo_url"),
                          ("resume_key", "resume_url"),
                          ("cnic_image_key", "cnic_image_url")):
        key = candidate.get(field)
        if key:
            try:
                out[target] = media.presign_get(key, seconds=3600)
            except Exception:  # noqa: BLE001
                out[target] = None
    eeo = dict(candidate.get("eeo") or {})
    for field, target in (("cnic_scan_key", "cnic_scan_url"),
                          ("impairment_confirmation_key", "impairment_confirmation_url")):
        key = eeo.get(field)
        if key:
            try:
                eeo[target] = media.presign_get(key, seconds=3600)
            except Exception:  # noqa: BLE001
                eeo[target] = None
    out["eeo"] = eeo
    return out
