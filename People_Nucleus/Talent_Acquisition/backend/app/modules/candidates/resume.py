"""
CV intelligence: Amazon Textract extracts text from the uploaded CV (PDF/image);
Claude (Haiku) structures it into a candidate profile; then we derive JD match,
skill gap, and experience gap against the job.
"""
import hashlib
import json
import logging

import boto3

from app.core import config
from app.db import facade as db
from app.infra.llm import provider as bedrock  # provider-agnostic; see llm.py
from app.infra.llm import prompts
from app.infra.llm import guard as llm_guard
from app.core.utils import now_iso, to_dynamo, extract_json_block

log = logging.getLogger("moxiv.resume")
_textract = None


def textract():
    global _textract
    if _textract is None:
        _textract = boto3.client("textract", region_name=config.AWS_REGION)
    return _textract


def extract_text(cv_key: str) -> str:
    """
    Text of an uploaded CV.

    Routed on OCR_BACKEND. Textract reads straight from the S3 object; the local
    path pulls the bytes out of whichever blob store is configured and runs
    pypdf, falling back to Tesseract only for scanned pages.
    """
    if config.OCR_BACKEND == "local":
        from app.infra.storage import media
        from app.infra.ocr import local as ocr_local
        return ocr_local.extract_or_raise(media.get_bytes(cv_key), cv_key)

    resp = textract().detect_document_text(
        Document={"S3Object": {"Bucket": config.ARTIFACTS_BUCKET, "Name": cv_key}})
    lines = [b["Text"] for b in resp.get("Blocks", []) if b["BlockType"] == "LINE"]
    return "\n".join(lines)


def parse(tenant_id: str, candidate_id: str, job: dict, cv_key: str) -> dict:
    cv_text = extract_text(cv_key)
    return parse_from_text(tenant_id, candidate_id, job, cv_key, cv_text)


# The parsed-profile shape, enforced as a strict schema on Claude.
PROFILE_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["skills", "experience_years", "education", "projects", "certifications",
                 "achievements", "companies", "employment_gaps", "job_hopping",
                 "technical_domain", "risk_flags"],
    "properties": {
        "skills": {"type": "array", "items": {"type": "string"}},
        "experience_years": {"type": "number"},
        "education": {"type": "array", "items": {"type": "string"}},
        "projects": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["name", "description", "tech"],
            "properties": {"name": {"type": "string"}, "description": {"type": "string"},
                           "tech": {"type": "array", "items": {"type": "string"}}}}},
        "certifications": {"type": "array", "items": {"type": "string"}},
        "achievements": {"type": "array", "items": {"type": "string"}},
        "companies": {"type": "array", "items": {"type": "string"}},
        "employment_gaps": {"type": "string", "enum": ["none", "minor", "significant"]},
        "job_hopping": {"type": "string", "enum": ["none", "some", "frequent"]},
        "technical_domain": {"type": "string"},
        "risk_flags": {"type": "array", "items": {"type": "string"}},
    },
}


def fingerprint(tenant_id: str, cv_text: str) -> str:
    """Identity of a parse: the tenant, the parser's instructions and the CV text.
    The same CV sent to a second role is the same parse; a changed prompt is not."""
    prefix, _ = prompts.build_resume_prompt("")
    norm = " ".join((cv_text or "").split())
    return f"{tenant_id}#" + hashlib.sha256((prefix + "\x00" + norm).encode("utf-8", "ignore")).hexdigest()


def cached_parse(tenant_id: str, cv_text: str) -> dict | None:
    """A previously parsed (and validated) profile for this exact CV, or None."""
    try:
        hit = db.get(config.T_CV_PARSE_CACHE, {"pk": fingerprint(tenant_id, cv_text)})
    except Exception as exc:  # noqa: BLE001 — a cache miss, never a failure
        log.debug("cv parse cache read failed: %s", exc)
        return None
    if not hit:
        return None
    try:
        return json.loads(hit.get("parsed") or "{}") or None
    except ValueError:
        return None


def parse_from_text(tenant_id: str, candidate_id: str, job: dict,
                    cv_key: str, cv_text: str) -> dict:
    """parse() when the CV text is already in hand — avoids re-running OCR.

    Used by the ATS engine, which extracts the résumé text once and feeds it
    both to the structured parser (here) and to the rubric scorer. A CV parsed
    before (the same person applying to another role) is reused, not re-parsed.
    """
    parsed = cached_parse(tenant_id, cv_text)
    if parsed is None:
        # Strip CNIC/phone/email from the CV before it reaches the model (ISG:
        # keep identity/contact PII out of AI). Validation + caching still use the
        # full text; only the model input is redacted.
        prefix, volatile = prompts.build_resume_prompt(llm_guard.redact_pii(cv_text))
        raw = bedrock.parse_cv(prefix, volatile, schema=PROFILE_SCHEMA)
        parsed = extract_json_block(raw) or {}
    return store_parsed(tenant_id, candidate_id, job, cv_key, cv_text, parsed)


def parse_fields(tenant_id: str, cv_text: str) -> dict:
    """Structured profile fields from CV text, WITHOUT storing a candidate profile.

    Used by the careers form auto-fill, which runs before a candidate record even
    exists. Reuses the same parser + cache as parse_from_text, so a CV parsed here
    costs nothing to re-parse at screening time. PII is redacted before the model
    (ISG); contact details (phone/email/LinkedIn) are read separately, by regex.
    """
    parsed = cached_parse(tenant_id, cv_text)
    if parsed is None:
        prefix, volatile = prompts.build_resume_prompt(llm_guard.redact_pii(cv_text))
        raw = bedrock.parse_cv(prefix, volatile, schema=PROFILE_SCHEMA)
        parsed = extract_json_block(raw) or {}
        parsed = llm_guard.validate_profile(parsed, cv_text)
        if parsed and any(parsed.get(k) for k in ("skills", "projects", "companies", "education")):
            try:
                db.put(config.T_CV_PARSE_CACHE, {"pk": fingerprint(tenant_id, cv_text),
                                                 "parsed": json.dumps(parsed), "at": now_iso()})
            except Exception as exc:  # noqa: BLE001
                log.debug("cv parse cache write failed: %s", exc)
    return parsed or {}


# Lean schema for the careers-form auto-fill — only what the form asks for, so the
# model returns little and responds fast (unlike the full screening PROFILE_SCHEMA).
_FORM_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["current_title", "current_company", "total_experience_years", "skills", "summary"],
    "properties": {
        "current_title": {"type": "string"},
        "current_company": {"type": "string"},
        "total_experience_years": {"type": "number"},
        "skills": {"type": "array", "items": {"type": "string"}},
        "summary": {"type": "string"},
    },
}


def parse_form_fields(cv_text: str) -> dict:
    """Fast, lean parse of just the careers-form fields (current title/company,
    total years of experience, key skills, a short summary).

    Small schema + small token budget + a trimmed CV = a quick response. Contact
    PII (phone/email/CNIC) is NOT asked of the model — those are read by regex —
    so the CV is redacted before the model (ISG). Best-effort: returns {} on error.
    """
    prefix = (
        "You extract a candidate's professional profile from their CV to pre-fill a job "
        "application form. Return ONLY the schema fields. total_experience_years is a single "
        "number of years; current_title/current_company are their most recent role; summary is "
        "1-2 plain sentences. Use \"\", [] or 0 for anything not stated in the CV."
    )
    volatile = llm_guard.redact_pii(cv_text or "")[:20000]
    if not volatile.strip():
        return {}
    try:
        raw = bedrock.parse_cv(prefix, volatile, max_tokens=600, schema=_FORM_SCHEMA)
        return extract_json_block(raw) or {}
    except Exception as exc:  # noqa: BLE001 — auto-fill is best-effort, never blocks applying
        log.warning("resume form parse failed: %s", exc)
        return {}


def store_parsed(tenant_id: str, candidate_id: str, job: dict, cv_key: str,
                 cv_text: str, parsed: dict) -> dict:
    """Validate a parsed profile against its CV, remember it by fingerprint, and
    save it as the candidate's profile."""
    # Verify the model's output against the CV it was given. A prompt injection
    # in the document can make the parser emit an invented profile — this drops
    # any skill, employer, qualification or year-count the source text does not
    # actually support. Runs in plain Python, never via another model call.
    parsed = llm_guard.validate_profile(parsed, cv_text, candidate=candidate_id)
    if parsed and any(parsed.get(k) for k in ("skills", "projects", "companies", "education")):
        try:
            db.put(config.T_CV_PARSE_CACHE, {"pk": fingerprint(tenant_id, cv_text),
                                             "parsed": json.dumps(parsed), "at": now_iso()})
        except Exception as exc:  # noqa: BLE001
            log.debug("cv parse cache write failed: %s", exc)

    profile = {
        "tenant_id": tenant_id,
        "candidate_id": candidate_id,
        "skills": parsed.get("skills", []),
        "experience_years": parsed.get("experience_years", 0),
        "education": parsed.get("education", []),
        "projects": parsed.get("projects", []),
        "certifications": parsed.get("certifications", []),
        "achievements": parsed.get("achievements", []),
        "employment_gaps": parsed.get("employment_gaps", "none"),
        "job_hopping": parsed.get("job_hopping", "none"),
        "technical_domain": parsed.get("technical_domain", ""),
        "risk_flags": parsed.get("risk_flags", []),
        "cv_key": cv_key,
        "created_at": now_iso(),
    }
    profile.update(_derive_match(profile, job))
    db.put(config.T_PROFILES, to_dynamo(profile))
    return profile


def _derive_match(profile: dict, job: dict) -> dict:
    """Cheap deterministic match signals against the JD (no extra model call)."""
    req = {s.lower().strip() for s in job.get("required_skills", [])}
    have = {s.lower().strip() for s in profile.get("skills", [])}
    matched = req & have
    resume_match = round(len(matched) / len(req) * 100, 1) if req else 0.0
    skill_gap = sorted(req - have)

    level_years = {"junior": 1, "mid": 3, "senior": 6, "lead": 9}
    need = level_years.get(str(job.get("experience_level", "")).lower(), 2)
    have_years = float(profile.get("experience_years", 0) or 0)
    experience_gap = max(0, round(need - have_years, 1))

    return {
        "resume_match": resume_match,
        "job_match": resume_match,
        "skill_gap": skill_gap,
        "experience_gap": experience_gap,
    }
