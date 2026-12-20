"""
Turning an uploaded CV into a registered interview.

One path, two doors: the candidate uploading their own CV on the public page,
and an admin adding someone from the panel. Both read the CV, take the
candidate's name, email and phone from it, register the interview and keep the
file for the reviewer.
"""
import re

from app import db, storage
from app.interview import cv as cv_mod
from app.interview import engine
from app.llm import guard

EMAIL_RX = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$")


def from_cv(text: str, data: bytes, filename: str, role: dict,
            name: str = "", email: str = "", client_ip: str = "", user_agent: str = "",
            source: str = "public") -> dict:
    """
    Register an interview from CV text already extracted. `name`/`email`
    override what the CV says (an admin may know better).
    """
    profile = cv_mod.parse_profile(text)
    who = cv_mod.identity(text, profile)
    name = (name or "").strip() or who["name"] or "Unnamed candidate"
    email = (email or "").strip().lower() or who["email"]
    if email and not EMAIL_RX.match(email):
        email = ""
    safe_name = re.sub(r"[^A-Za-z0-9._ -]", "_", filename or "cv")[-100:] or "cv"

    intv = engine.register(role, name, email, who["phone"], profile, None, safe_name,
                           client_ip=client_ip, user_agent=user_agent, source=source)
    key = f"interviews/{intv['interview_id']}/cv.{cv_mod.kind(filename, data) or 'bin'}"
    storage.put_bytes(key, data)
    db.patch("interviews", intv["interview_id"], {"cv_key": key})
    intv["cv_key"] = key
    return intv


# ── Scheduled by another system (Nucleus) ─────────────────────────────────
_TEXT_FIELDS = ("name", "email", "phone", "current_title", "technical_domain")
_LIST_FIELDS = ("skills", "education", "certifications", "achievements", "companies", "risk_flags")
_CHOICES = {"employment_gaps": ("none", "minor", "significant"),
            "job_hopping": ("none", "some", "frequent")}


def _clean(value, limit: int = 200) -> str:
    # Cut here rather than via max_chars, which appends a "[TRUNCATED]" marker.
    return guard.sanitize_untrusted(str(value or "")[:limit * 2], source="profile")[:limit].strip()


def normalize_profile(raw: dict) -> dict:
    """
    A profile another system parsed, reduced to the shape cv.parse_profile
    produces (see prompts.build_resume_prompt). Unknown keys are dropped and
    every string is cleaned like CV text, because it reaches the prompts.
    """
    out: dict = {}
    for k in _TEXT_FIELDS:
        if raw.get(k):
            out[k] = _clean(raw[k])
    for k in _LIST_FIELDS:
        vals = raw.get(k)
        if isinstance(vals, list):
            out[k] = [c for c in (_clean(v) for v in vals[:30]) if c]
    try:
        out["experience_years"] = max(0.0, min(60.0, float(raw.get("experience_years") or 0)))
    except (TypeError, ValueError):
        out["experience_years"] = 0
    projects = []
    raw_projects = raw.get("projects") if isinstance(raw.get("projects"), list) else []
    for p in raw_projects[:10]:
        if isinstance(p, dict) and p.get("name"):
            tech = p.get("tech") if isinstance(p.get("tech"), list) else []
            projects.append({"name": _clean(p["name"]),
                             "description": _clean(p.get("description"), 600),
                             "tech": [_clean(t, 60) for t in tech[:15]]})
    if projects:
        out["projects"] = projects
    for k, allowed in _CHOICES.items():
        if raw.get(k) in allowed:
            out[k] = raw[k]
    return out


def scheduled(role: dict, *, cnic: str, name: str, email: str, phone: str,
              profile: dict | None, cv_text: str, source: str, external_ref: str) -> dict:
    """
    Register an interview booked in advance by another system.

    With a profile AND the CV text, the profile is used as sent, minus any claim
    the text doesn't support (the same check a parsed CV gets) — no model call.
    With only the text, it is parsed here. With neither, the interview is shaped
    by the role alone.
    """
    text = (cv_text or "").strip()
    if profile:
        prof = normalize_profile(profile)
        if text:
            prof = guard.validate_profile(prof, text)
            prof["cv_excerpt"] = guard.sanitize_untrusted(text, source="cv", max_chars=4000)
    elif text:
        prof = cv_mod.parse_profile(text)
    else:
        prof = {}
    email = (email or "").strip().lower()
    if email and not EMAIL_RX.match(email):
        email = ""
    return engine.register(role, name.strip(), email, (phone or "").strip(), prof, None, None,
                           cnic=cnic, source=source, external_ref=external_ref)
