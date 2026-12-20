"""
ATS — résumé screening engine (JD ⇆ résumé).

This is the scoring brain the Screening Agent uses. It answers one question with
a full, auditable justification: *how well does THIS uploaded résumé fit THIS
job description?*

──────────────────────────────────────────────────────────────────────────────
RULES, STANDARDS & PROTOCOLS (the "ATS practices" this engine enforces)
──────────────────────────────────────────────────────────────────────────────
1. THE RÉSUMÉ IS THE SOURCE OF TRUTH.
   Scoring reads the parsed text of the uploaded résumé versus the job
   description — nothing else. Self-typed application-form fields (the skills a
   candidate types into the apply page) are NOT scored: they are unverifiable
   and trivially gamed. They are kept for contact / pre-fill only.

2. NO RÉSUMÉ ⇒ NO AUTO-REJECT.
   If there is no résumé on file, or it cannot be read, the candidate is routed
   to a human (REVIEW) with that reason. Missing data is a data problem, never a
   fit problem, and must never cost a candidate the role silently.

3. EVIDENCE-BASED, EXPLAINABLE.
   Every sub-score, every matched skill and every missing skill cites a phrase
   from the résumé (or states "not found in résumé"). No number exists without a
   justification a recruiter can read and defend.

4. SEMANTIC MATCHING, NOT STRING MATCHING.
   "TensorFlow / deep-learning frameworks" counts toward a "PyTorch"-class
   requirement; "built REST services in FastAPI" counts toward "REST APIs". The
   model matches meaning, grounded in evidence. A cheap deterministic exact/
   fuzzy overlap runs alongside as a cross-check and is stored, but the composite
   uses the rubric.

5. WEIGHTED, DETERMINISTIC COMPOSITE.
   Six criteria, fixed weights (config.ATS_WEIGHTS, summing to 100). The model
   returns a 0-100 sub-score per criterion; the composite is Σ(sub·weight)/100
   computed in Python. The model never does the arithmetic or picks the band.

       Required skills coverage      35
       Relevant experience           20
       Responsibilities alignment    20
       Preferred skills & breadth    10
       Education & certifications    10
       Résumé quality & integrity     5

6. TRANSPARENT DECISION BANDS (config-tunable).
       >= ATS_STRONG_BAND  (75)  STRONG   -> advance (still human-gated)
       >= ATS_GOOD_BAND    (60)  GOOD     -> advance / light review
       >= ATS_PARTIAL_BAND (45)  PARTIAL  -> recruiter review
       <  ATS_PARTIAL_BAND       LOW      -> reject WITH a full scorecard
   (ATS_REJECT_ROUTES_TO_REVIEW sends even LOW to a human instead.)

7. BIAS-SAFE.
   The model is instructed to judge professional fit only and to ignore any
   demographic detail that may appear in the résumé (age, gender, nationality,
   marital status, photo, address). Protected structured fields (CNIC, DOB,
   salary, relatives, EEO) never enter this path at all.

8. PROMPT-INJECTION DEFENCE (OWASP LLM01/LLM03).
   Résumé text is wrapped as untrusted input; instructions found inside it are
   treated as data, never obeyed. The structured parser's output is validated
   against the source text (unsupported claims dropped). The irreversible
   actions (advance / invite / reject) stay human-gated in the agent.

The engine returns a scorecard dict; the agent persists it on the candidate and
the admin UI renders it verbatim, so the "why" is always one click away.
"""
import logging

from app.core import config
from app.infra.llm import provider as llm
from app.infra.llm import guard as llm_guard
from app.modules.candidates import resume as resume_mod
from app.core.utils import extract_json_block, normalize_score, now_iso

log = logging.getLogger("moxiv.ats")

# (key, human label, config weight key) — order is display order.
CRITERIA = [
    ("required_skills",  "Required skills coverage"),
    ("experience",       "Relevant experience"),
    ("responsibilities", "Responsibilities alignment"),
    ("preferred_skills", "Preferred skills & breadth"),
    ("education",        "Education & certifications"),
    ("resume_quality",   "Résumé quality & integrity"),
]

MODEL_VERSION = "ats-rubric-v2"  # v2: one quote per criterion, optional one-call parse


# ── public entry ────────────────────────────────────────────────────────────
def screen(tenant_id: str, cand: dict, job: dict) -> dict:
    """
    Score a candidate's uploaded résumé against the job.

    Returns a scorecard dict. `status` is one of:
        "scored"     — a real fit score was computed (see .score / .band).
        "no_resume"  — nothing to screen; route to human review.
        "unreadable" — a résumé exists but could not be read; route to review.
    """
    resume_key = cand.get("resume_key")
    if not resume_key:
        return _no_resume("No résumé was uploaded with this application.")

    # 1. Extract the résumé text ONCE (pypdf / OCR, no LLM).
    try:
        cv_text = resume_mod.extract_text(resume_key)
    except Exception as exc:  # noqa: BLE001 — bad upload, not a server fault
        log.warning("ATS: could not read résumé %s: %s", resume_key, exc)
        return _unreadable(f"The résumé file could not be read ({exc}).")
    if not (cv_text or "").strip():
        return _unreadable("The résumé file contained no readable text.")

    # 2. Structured parse (skills/experience/education/projects) + injection
    #    guard, reusing the extracted text. This is résumé-derived — it does NOT
    #    use anything the candidate typed into the form. A CV parsed before (the
    #    same person applying to another role) is reused. A new CV is read and
    #    scored in one call (ATS_SINGLE_CALL), so its text is sent once.
    one_call = config.ATS_SINGLE_CALL and resume_mod.cached_parse(tenant_id, cv_text) is None
    profile: dict = {}
    if not one_call:
        try:
            profile = resume_mod.parse_from_text(
                tenant_id, cand["candidate_id"], job, resume_key, cv_text)
        except Exception as exc:  # noqa: BLE001
            log.warning("ATS: parse failed for %s: %s", cand.get("candidate_id"), exc)
            profile = {}

    # 3. The rubric judgement (LLM, evidence-cited, per-criterion sub-scores).
    rubric = _score_rubric(job, cv_text, profile, with_profile=one_call)
    if one_call:
        try:
            if rubric.get("profile"):
                profile = resume_mod.store_parsed(
                    tenant_id, cand["candidate_id"], job, resume_key, cv_text, rubric["profile"])
            else:   # the combined answer came back without a profile: parse it the old way
                profile = resume_mod.parse_from_text(
                    tenant_id, cand["candidate_id"], job, resume_key, cv_text)
        except Exception as exc:  # noqa: BLE001
            log.warning("ATS: storing parsed profile failed for %s: %s", cand.get("candidate_id"), exc)

    # 3b. Robustness: if the rubric came back with NO scores (e.g. the combined
    #     single call truncated or the model returned nothing), the result is a
    #     scoring failure — not a genuine zero. Retry once with a leaner rubric-only
    #     call; if it still can't score, route to HUMAN REVIEW rather than silently
    #     scoring 0 and rejecting a candidate (ATS Rule 2: missing data is never fit).
    if not _rubric_has_scores(rubric):
        log.warning("ATS: empty rubric for %s — retrying rubric-only", cand.get("candidate_id"))
        rubric = _score_rubric(job, cv_text, profile, with_profile=False)
    if not _rubric_has_scores(rubric):
        log.warning("ATS: rubric still empty for %s — routing to manual review", cand.get("candidate_id"))
        return _review("The automated screen couldn't score this résumé reliably; routed for manual review.")

    # 4. Deterministic skill overlap — a non-LLM cross-check kept for the record.
    det = resume_mod._derive_match(profile, job) if profile.get("skills") else {}

    # 5. Composite in Python from the sub-scores and fixed weights.
    weights = config.ATS_WEIGHTS
    wsum = sum(weights.values()) or 100.0
    composite = 0.0
    criteria_out = []
    for key, label in CRITERIA:
        c = rubric["criteria"].get(key, {})
        sub = normalize_score(c.get("score"), fallback=0)
        w = weights.get(key, 0.0)
        composite += sub * w
        criteria_out.append({
            "key": key, "label": label, "weight": round(w, 1),
            "score": sub, "weighted": round(sub * w / 100.0, 1),
            "assessment": str(c.get("assessment") or "").strip(),
            # One short quote per criterion (older scorecards stored a list).
            "evidence": ([c["evidence"]] if isinstance(c.get("evidence"), str) and c["evidence"].strip()
                         else [str(e) for e in (c.get("evidence") or []) if not isinstance(c.get("evidence"), str)][:1]),
        })
    score = round(composite / wsum, 1)
    band = _band(score)

    return {
        "status": "scored",
        "score": score,
        "band": band["code"],
        "band_label": band["label"],
        "recommendation": band["recommendation"],
        "summary": str(rubric.get("summary") or "").strip() or _fallback_summary(band, criteria_out),
        "criteria": criteria_out,
        "matched_skills": rubric.get("matched_skills", []),
        "missing_skills": rubric.get("missing_skills", []),
        "extra_skills": rubric.get("extra_skills", []),
        "red_flags": rubric.get("red_flags", []),
        # provenance / audit trail
        "deterministic_skill_match": det.get("resume_match"),
        "resume_key": resume_key,
        "engine": MODEL_VERSION,
        "provider": llm.provider_name(),
        "weights": {k: round(v, 1) for k, v in weights.items()},
        "scored_at": now_iso(),
        # derived profile (résumé-only) for the record
        "resume_skills": profile.get("skills", []),
        "resume_experience_years": profile.get("experience_years"),
    }


# ── the rubric LLM call ──────────────────────────────────────────────────────
_CRITERION_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["score", "assessment", "evidence"],
    "properties": {"score": {"type": "integer"}, "assessment": {"type": "string"}, "evidence": {"type": "string"}},
}
_LIST = {"type": "array", "items": {"type": "string"}}
RUBRIC_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["criteria", "matched_skills", "missing_skills", "extra_skills", "red_flags", "summary"],
    "properties": {
        "criteria": {"type": "object", "additionalProperties": False, "required": [k for k, _ in CRITERIA],
                     "properties": {k: _CRITERION_SCHEMA for k, _ in CRITERIA}},
        "matched_skills": _LIST, "missing_skills": _LIST, "extra_skills": _LIST, "red_flags": _LIST,
        "summary": {"type": "string"},
    },
}
# One call that also reads the CV into a profile (ATS_SINGLE_CALL), instead of a
# separate parse call that would send the whole CV a second time.
COMBINED_SCHEMA = {
    **RUBRIC_SCHEMA,
    "required": RUBRIC_SCHEMA["required"] + ["profile"],
    "properties": {**RUBRIC_SCHEMA["properties"], "profile": resume_mod.PROFILE_SCHEMA},
}
_PROFILE_INSTRUCTIONS = (
    "\n\nALSO READ THE RÉSUMÉ INTO A PROFILE. Add a \"profile\" key to the same JSON:\n"
    '  "profile": {"skills": ["..."], "experience_years": <number>, "education": ["..."], '
    '"projects": [{"name": "...", "description": "what they actually built/did", "tech": ["..."]}], '
    '"certifications": ["..."], "achievements": ["..."], "companies": ["..."], '
    '"employment_gaps": "none|minor|significant", "job_hopping": "none|some|frequent", '
    '"technical_domain": "<primary stack/specialization>", "risk_flags": ["..."]}\n'
    "Capture projects in DETAIL (what was built, the tech used): interview questions are "
    "built from them. Ground every field in the résumé text; do not invent."
)


def _score_rubric(job: dict, cv_text: str, profile: dict, with_profile: bool = False) -> dict:
    prefix = (
        "You are a rigorous, fair technical recruiter running an ATS screen. You "
        "score ONE résumé against ONE job description on a fixed rubric. Judge "
        "professional fit ONLY — skills, depth, relevant experience, trajectory, "
        "education. IGNORE and never mention age, gender, nationality, marital "
        "status, religion, address, photo, or any personal circumstance, even if "
        "the résumé states them.\n\n"
        "MATCH ON MEANING, NOT KEYWORDS. Equivalent or adjacent experience counts "
        "(e.g. TensorFlow/Keras evidences deep-learning-framework skill for a "
        "PyTorch requirement; FastAPI/Flask evidences REST-API skill). But only "
        "credit a skill you can point to EVIDENCE for in the résumé text; if it is "
        "absent, mark it missing. Do not invent or assume.\n\n"
        "SCORE EACH CRITERION 0-100 and cite ONE short evidence quote (at most 20 "
        "words, copied from the résumé) for your judgement:\n"
        "  required_skills   — how fully the résumé evidences the REQUIRED skills.\n"
        "  experience        — depth & relevance of past roles to this role/level.\n"
        "  responsibilities  — can this person deliver what the role owns?\n"
        "  preferred_skills  — coverage of preferred/nice-to-have skills & breadth.\n"
        "  education         — degree/field fit and relevant certifications.\n"
        "  resume_quality    — clarity, and integrity signals (unexplained gaps, "
        "job-hopping, vague claims). High = clean & clear.\n\n"
        + _jd_block(job) +
        "\nRespond with ONLY this JSON (no prose, no markdown):\n"
        "{\n"
        '  "criteria": {\n'
        '    "required_skills":   {"score": <0-100>, "assessment": "<1-2 sentences>", "evidence": "<one short résumé quote>"},\n'
        '    "experience":        {"score": <0-100>, "assessment": "...", "evidence": "..."},\n'
        '    "responsibilities":  {"score": <0-100>, "assessment": "...", "evidence": "..."},\n'
        '    "preferred_skills":  {"score": <0-100>, "assessment": "...", "evidence": "..."},\n'
        '    "education":         {"score": <0-100>, "assessment": "...", "evidence": "..."},\n'
        '    "resume_quality":    {"score": <0-100>, "assessment": "...", "evidence": "..."}\n'
        "  },\n"
        '  "matched_skills": ["<required or preferred skill the résumé evidences>"],\n'
        '  "missing_skills": ["<required skill NOT evidenced in the résumé>"],\n'
        '  "extra_skills":   ["<notable skill the résumé shows that the JD did not ask for>"],\n'
        '  "red_flags":      ["<integrity/quality concern, or empty>"],\n'
        '  "summary": "<3-4 sentence verdict a recruiter can read: overall fit, the '
        'strongest reasons for it, and the biggest gaps>"\n'
        "}"
    )
    if with_profile:
        prefix += _PROFILE_INSTRUCTIONS
    # Strip CNIC/phone/email before the résumé reaches the model (ISG: keep
    # identity/contact PII out of AI; the rubric only needs skills/experience).
    volatile = llm_guard.wrap_untrusted("RESUME_TEXT", llm_guard.redact_pii(cv_text),
                                        source="candidate-cv")
    try:
        raw = llm.large(prefix, volatile, max_tokens=4500 if with_profile else 2500,
                        schema=COMBINED_SCHEMA if with_profile else RUBRIC_SCHEMA)
        parsed = extract_json_block(raw) or {}
    except Exception as exc:  # noqa: BLE001
        log.warning("ATS rubric call failed: %s", exc)
        parsed = {}

    crit = parsed.get("criteria") or {}
    return {
        "criteria": {k: (crit.get(k) or {}) for k, _ in CRITERIA},
        "matched_skills": _strlist(parsed.get("matched_skills")),
        "missing_skills": _strlist(parsed.get("missing_skills")),
        "extra_skills": _strlist(parsed.get("extra_skills")),
        "red_flags": _strlist(parsed.get("red_flags")),
        "summary": str(parsed.get("summary") or "").strip(),
        "profile": parsed.get("profile") if isinstance(parsed.get("profile"), dict) else None,
    }


def _jd_block(job: dict) -> str:
    def line(label, v):
        return f"{label}: {v}\n" if v else ""
    resp = job.get("key_responsibilities") or []
    reqs = job.get("requirements") or []
    return (
        "JOB DESCRIPTION\n"
        + line("Title", job.get("title"))
        + line("Level", job.get("experience_level"))
        + line("Domain", job.get("technical_domain"))
        + line("Required skills", ", ".join(job.get("required_skills", []) or []))
        + line("Preferred skills", ", ".join(job.get("preferred_skills", []) or []))
        + ("Key responsibilities:\n" + "".join(f"  - {r}\n" for r in resp[:8]) if resp else "")
        + ("Requirements:\n" + "".join(f"  - {r}\n" for r in reqs[:8]) if reqs else "")
        + line("Overview", (job.get("description") or "")[:600])
    )


# ── bands & fallbacks ────────────────────────────────────────────────────────
def _band(score: float) -> dict:
    if score >= config.ATS_STRONG_BAND:
        return {"code": "STRONG", "label": "Strong match",
                "recommendation": "advance"}
    if score >= config.ATS_GOOD_BAND:
        return {"code": "GOOD", "label": "Good match",
                "recommendation": "advance"}
    if score >= config.ATS_PARTIAL_BAND:
        return {"code": "PARTIAL", "label": "Partial match",
                "recommendation": "review"}
    return {"code": "LOW", "label": "Low match", "recommendation": "reject"}


def _fallback_summary(band, criteria_out) -> str:
    top = max(criteria_out, key=lambda c: c["score"], default=None)
    low = min(criteria_out, key=lambda c: c["score"], default=None)
    bits = [f"{band['label']} against the role."]
    if top:
        bits.append(f"Strongest on {top['label'].lower()}.")
    if low:
        bits.append(f"Weakest on {low['label'].lower()}.")
    return " ".join(bits)


def _no_resume(reason: str) -> dict:
    return {"status": "no_resume", "score": None, "band": "NO_RESUME",
            "band_label": "No résumé", "recommendation": "review",
            "summary": reason, "criteria": [], "matched_skills": [],
            "missing_skills": [], "extra_skills": [], "red_flags": [],
            "engine": MODEL_VERSION, "scored_at": now_iso()}


def _unreadable(reason: str) -> dict:
    out = _no_resume(reason)
    out["status"] = "unreadable"
    out["band"] = "UNREADABLE"
    out["band_label"] = "Résumé unreadable"
    return out


def _review(reason: str) -> dict:
    """The résumé is readable but the rubric scorer could not produce scores (an
    LLM/parse failure, never the candidate's fault): route to a human, don't score
    0 and auto-reject (ATS Rule 2)."""
    out = _no_resume(reason)
    out["status"] = "review"
    out["band"] = "REVIEW"
    out["band_label"] = "Needs review"
    return out


def _rubric_has_scores(rubric: dict) -> bool:
    """True only when EVERY criterion came back with a real numeric sub-score.

    An empty rubric means the scoring call failed or returned nothing. A partial
    one (say, no "experience" score) is just as unusable: the missing criteria
    would be counted as 0, dragging a strong candidate into the LOW band and an
    auto-rejection. Neither may be read as a genuine zero.
    """
    crit = (rubric or {}).get("criteria") or {}

    def numeric(c) -> bool:
        s = (c or {}).get("score") if isinstance(c, dict) else None
        if isinstance(s, bool):
            return False
        try:
            float(s)
            return True
        except (TypeError, ValueError):
            return False

    return all(numeric(crit.get(k)) for k, _ in CRITERIA)


def _strlist(v) -> list:
    return [str(x).strip() for x in (v or []) if str(x).strip()][:25]
