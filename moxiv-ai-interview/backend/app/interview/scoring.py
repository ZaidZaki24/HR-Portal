"""
Turn a Claude evaluation into a weighted, gated hiring recommendation.

The final score measures ABILITY, from three pillars (weights in config):

    competencies    20%   the skills the admin listed for this role
    dimensions      45%   the 6 axes (technical_depth ... problem_solving)
    cv_authenticity 35%   does the candidate actually know their own CV

With no CV uploaded the third pillar cannot be measured, so its weight is
dropped and the other two are re-normalised rather than scoring it as zero.

Integrity is NOT part of that number — cheating is conduct, not ability. It is
scored separately and applied as a GATE on the recommendation, so a recruiter
can always see whether a candidate dropped because they were weak or because
they were flagged. Gating rules also prevent a STRONG_HIRE on thin evidence.
"""
from app import config
from app.utils import normalize_score, ensure_list

ALLOWED_RECOMMENDATIONS = ["REJECT", "WEAK_FIT", "REVIEW", "SHORTLIST", "STRONG_HIRE"]

DIMENSIONS = ("technical_depth", "correctness", "reasoning",
              "communication", "confidence", "problem_solving")

# Dimensions that carry a what_worked / what_didnt breakdown in the report.
_SPLIT_DIMENSIONS = ("communication", "confidence")

CV_VERDICTS = ("VERIFIED", "PARTIALLY_VERIFIED", "UNVERIFIED", "CONTRADICTED")
RESPONSE_VERDICTS = ("STRONG", "SOLID", "PARTIAL", "WEAK", "NO_ANSWER")


def _threshold(score: float) -> str:
    if score >= 85:
        return "STRONG_HIRE"
    if score >= 75:
        return "SHORTLIST"
    if score >= 65:
        return "REVIEW"
    if score >= 50:
        return "WEAK_FIT"
    return "REJECT"


def _downgrade(rec: str) -> str:
    idx = max(0, ALLOWED_RECOMMENDATIONS.index(rec) - 1)
    return ALLOWED_RECOMMENDATIONS[idx]


def _text(value) -> str:
    return (value or "").strip() if isinstance(value, str) else ""


_BEHAVIOUR_TRAITS = ("engagement", "composure", "professionalism", "honesty", "coachability")
_RATINGS = ("HIGH", "MEDIUM", "LOW")


def _behaviour(value) -> dict:
    """Normalize the behavioural assessment — each trait a rating + note + quote."""
    value = value if isinstance(value, dict) else {}
    out = {}
    for trait in _BEHAVIOUR_TRAITS:
        t = value.get(trait) if isinstance(value.get(trait), dict) else {}
        rating = str(t.get("rating") or "").upper()
        out[trait] = {
            "rating": rating if rating in _RATINGS else "MEDIUM",
            "note": _text(t.get("note")),
            "evidence": _text(t.get("evidence")),
        }
    out["summary"] = _text(value.get("summary"))
    return out


def _dicts(value, keys, limit=10) -> list[dict]:
    """Normalize a list of {point, evidence, ...} objects; tolerate bare strings."""
    out = []
    for item in (value or [])[:limit] if isinstance(value, list) else []:
        if isinstance(item, str) and item.strip():
            out.append({keys[0]: item.strip(), **{k: "" for k in keys[1:]}})
        elif isinstance(item, dict):
            row = {k: _text(item.get(k)) for k in keys}
            if any(row.values()):
                out.append(row)
    return out


# ── The three pillars ──────────────────────────────────────────────────────
def competency_component(competency_scores: dict, competencies: list[dict]) -> float:
    """Per-competency scores weighted by the role's framework."""
    total_w, acc = 0.0, 0.0
    for c in competencies:
        cid = c.get("competency_id")
        w = float(c.get("weightage", 1) or 1)
        s = normalize_score((competency_scores.get(cid) or {}).get("score"), 0)
        acc += s * w
        total_w += w
    return round(acc / total_w, 2) if total_w else 0.0


def dimension_component(dimensions: dict) -> float:
    """Mean of the 6 axes (each equally weighted within the pillar)."""
    scores = [normalize_score((dimensions.get(k) or {}).get("score"), 0) for k in DIMENSIONS]
    return round(sum(scores) / len(scores), 2) if scores else 0.0


def weights(has_cv: bool = True) -> dict:
    """Effective pillar weights as percentages of the final score."""
    wc, wd = config.WEIGHT_COMPETENCIES, config.WEIGHT_DIMENSIONS
    wv = config.WEIGHT_CV_AUTHENTICITY if has_cv else 0.0
    total = wc + wd + wv or 1.0
    return {"competencies": round(wc / total * 100, 1),
            "dimensions": round(wd / total * 100, 1),
            "cv_authenticity": round(wv / total * 100, 1)}


def final_score(competency_scores, competencies, dimensions, cv_score,
                has_cv: bool = True) -> tuple[float, dict]:
    """Weighted ability score + the breakdown that explains it to the recruiter."""
    comp = competency_component(competency_scores, competencies)
    dim = dimension_component(dimensions)
    cv = normalize_score(cv_score, 0)

    w = weights(has_cv)
    overall = round((comp * w["competencies"] + dim * w["dimensions"]
                     + cv * w["cv_authenticity"]) / 100, 2)

    breakdown = {
        "competencies": {"score": comp, "weight": w["competencies"],
                         "contribution": round(comp * w["competencies"] / 100, 2)},
        "dimensions": {"score": dim, "weight": w["dimensions"],
                       "contribution": round(dim * w["dimensions"] / 100, 2)},
        "cv_authenticity": {"score": cv if has_cv else None, "weight": w["cv_authenticity"],
                            "contribution": round(cv * w["cv_authenticity"] / 100, 2),
                            "included": has_cv},
        "final": overall,
    }
    return overall, breakdown


# ── Recommendation + gates ─────────────────────────────────────────────────
def derive_recommendation(overall, competency_scores, competencies, dimensions,
                          cv_verdict, incomplete, risk_flags) -> tuple[str, str, list[str]]:
    rec = _threshold(overall)
    applied: list[str] = []

    # Gate: any competency below its HR pass threshold blocks STRONG_HIRE.
    below = [c.get("competency") or c.get("competency_id") for c in competencies
             if normalize_score((competency_scores.get(c.get("competency_id")) or {}).get("score"), 0)
             < float(c.get("pass_threshold", 50) or 50)]
    if below and rec == "STRONG_HIRE":
        rec = "SHORTLIST"
        applied.append(f"Below the pass threshold on: {', '.join(below)} — STRONG_HIRE blocked.")

    reasoning = normalize_score((dimensions.get("reasoning") or {}).get("score"), 0)
    if rec == "STRONG_HIRE" and not (overall >= 85 and reasoning >= 70):
        rec = "SHORTLIST"
        applied.append("STRONG_HIRE requires reasoning >= 70 — downgraded to SHORTLIST.")

    # Gate: a contradicted CV can never be auto-advanced.
    if cv_verdict == "CONTRADICTED" and rec in {"STRONG_HIRE", "SHORTLIST"}:
        rec = "REVIEW"
        applied.append("CV claims were contradicted by their own answers — forced to REVIEW.")

    if incomplete:
        while rec not in {"REVIEW", "WEAK_FIT", "REJECT"}:
            rec = _downgrade(rec)
        applied.append("Interview incomplete — capped at REVIEW.")

    if len(risk_flags) >= 2:
        rec = _downgrade(rec)
        applied.append(f"{len(risk_flags)} risk flags raised — downgraded one level.")

    confidence = "HIGH"
    if incomplete or risk_flags:
        confidence = "MEDIUM"
    if incomplete and risk_flags:
        confidence = "LOW"
    return rec, confidence, applied


def apply_integrity_gate(rec: str, integrity_score, flag_level: str,
                         monitoring_complete: bool = True) -> tuple[str, list[str]]:
    """
    Integrity never touches the ability score — it only limits how far a flagged
    candidate can auto-advance. The recruiter still decides; we just refuse to
    silently shortlist someone the proctor flagged.

    A session whose mandatory monitoring or recording never reached the server
    is never treated as compliant (VAPT VULN-002): capped at REVIEW.
    """
    notes: list[str] = []
    if not monitoring_complete:
        while rec not in {"REVIEW", "WEAK_FIT", "REJECT"}:
            rec = _downgrade(rec)
        notes.append("Monitoring incomplete — the session's anti-cheat monitoring or recording "
                     "did not reach the server, so it can't be treated as compliant. "
                     "Capped at REVIEW pending recruiter decision.")
    if integrity_score is None:
        return rec, notes
    score = normalize_score(integrity_score, 100)

    if score < config.INTEGRITY_REVIEW_CAP:
        while rec not in {"REVIEW", "WEAK_FIT", "REJECT"}:
            rec = _downgrade(rec)
        notes.append(f"Integrity {score:.0f} ({flag_level} risk) — capped at REVIEW pending recruiter decision.")
    elif score < config.INTEGRITY_DOWNGRADE_AT and rec == "STRONG_HIRE":
        rec = "SHORTLIST"
        notes.append(f"Integrity {score:.0f} ({flag_level} risk) — STRONG_HIRE blocked.")
    return rec, notes


# ── Normalizer ─────────────────────────────────────────────────────────────
def sanitize_evaluation(raw, job, competencies, transcript, history, incomplete,
                        has_cv: bool = True) -> dict:
    """Normalize + weight + gate. Falls back to a conservative record if raw is bad."""
    if not isinstance(raw, dict):
        return _fallback(job, competencies, transcript, history, incomplete, has_cv)

    comp_scores = {}
    for c in competencies:
        cid = c.get("competency_id")
        payload = (raw.get("competency_scores") or {}).get(cid) or {}
        comp_scores[cid] = {
            "competency": c.get("competency") or cid,
            "weightage": float(c.get("weightage", 1) or 1),
            "pass_threshold": float(c.get("pass_threshold", 50) or 50),
            "score": normalize_score(payload.get("score"), 0),
            "evidence_ref": _text(payload.get("evidence_ref")),
            "reason": _text(payload.get("reason")),
        }

    # Dimensions: each is {score, description, evidence} (+ what_worked/what_didnt
    # on communication and confidence). Tolerate a bare number from the model.
    dims_raw = raw.get("dimension_scores") or {}
    dimensions = {}
    for key in DIMENSIONS:
        payload = dims_raw.get(key)
        if not isinstance(payload, dict):
            payload = {"score": payload}
        entry = {
            "score": normalize_score(payload.get("score"), 0),
            "description": _text(payload.get("description")),
            "evidence": _text(payload.get("evidence")),
        }
        if key in _SPLIT_DIMENSIONS:
            entry["what_worked"] = ensure_list(payload.get("what_worked"))[:5]
            entry["what_didnt"] = ensure_list(payload.get("what_didnt"))[:5]
        dimensions[key] = entry

    cv_raw = raw.get("cv_authenticity") or {}
    verdict = str(cv_raw.get("verdict") or "").upper()
    cv = {
        "score": normalize_score(cv_raw.get("score"), 0),
        "verdict": verdict if verdict in CV_VERDICTS else "UNVERIFIED",
        "description": _text(cv_raw.get("description")),
        "verified_claims": _dicts(cv_raw.get("verified_claims"), ("claim", "evidence")),
        "unverified_claims": _dicts(cv_raw.get("unverified_claims"), ("claim", "reason")),
        "contradicted_claims": _dicts(cv_raw.get("contradicted_claims"), ("claim", "evidence")),
    }

    per_response = []
    for idx, item in enumerate(raw.get("per_response") or [], start=1):
        if not isinstance(item, dict):
            continue
        rv = str(item.get("verdict") or "").upper()
        per_response.append({
            "question_number": int(item.get("question_number") or idx),
            "question": _text(item.get("question")),
            "competency_id": _text(item.get("competency_id")),
            "score": normalize_score(item.get("score"), 0),
            "verdict": rv if rv in RESPONSE_VERDICTS else "PARTIAL",
            "analysis": _text(item.get("analysis")),
            "quote": _text(item.get("quote")),
            "red_flag": _text(item.get("red_flag")) or None,
        })

    if not has_cv:
        cv.update({"score": 0, "verdict": "UNVERIFIED",
                   "description": "No CV was provided, so there were no claims to verify.",
                   "verified_claims": [], "unverified_claims": [], "contradicted_claims": []})
    cv["included"] = has_cv

    overall, breakdown = final_score(comp_scores, competencies, dimensions, cv["score"], has_cv)
    risk_flags = ensure_list(raw.get("risk_flags"))[:6]
    rec, conf, gates = derive_recommendation(
        overall, comp_scores, competencies, dimensions, cv["verdict"], incomplete, risk_flags)

    dv = raw.get("department_value") or {}
    behaviour = _behaviour(raw.get("behavioural_assessment"))
    return {
        "competency_scores": comp_scores,
        "dimension_scores": dimensions,
        "cv_authenticity": cv,
        "per_response": per_response,
        "overall_score": overall,
        "score_breakdown": breakdown,
        "recommendation": rec,
        "recommendation_confidence": conf,
        "gates_applied": gates,
        "strengths": _dicts(raw.get("strengths"), ("point", "evidence"), 8) or
        [{"point": "Completed the interview with baseline engagement.", "evidence": ""}],
        "weaknesses": _dicts(raw.get("weaknesses"), ("point", "evidence", "impact"), 8) or
        [{"point": "Insufficient depth in several answers.", "evidence": "", "impact": ""}],
        "improvements": _dicts(raw.get("improvements"), ("area", "recommendation", "evidence"), 8),
        "department_value": {
            "best_fit_area": _text(dv.get("best_fit_area")),
            "value_description": _text(dv.get("value_description")),
            "evidence": _text(dv.get("evidence")),
            "ramp_up_needed": ensure_list(dv.get("ramp_up_needed"))[:5],
        },
        "behavioural_assessment": behaviour,
        "risk_flags": risk_flags,
        "interview_summary": _text(raw.get("interview_summary")),
        "evaluator_summary": _text(raw.get("evaluator_summary")) or
        "Automated evaluation produced limited detail; review the transcript before deciding.",
    }


def _fallback(job, competencies, transcript, history, incomplete, has_cv=True) -> dict:
    """Model unavailable / unparseable -> non-decisive record, force REVIEW."""
    base = 45 if incomplete else 52
    comp_scores = {
        c.get("competency_id"): {"competency": c.get("competency") or c.get("competency_id"),
                                 "weightage": float(c.get("weightage", 1) or 1),
                                 "pass_threshold": float(c.get("pass_threshold", 50) or 50),
                                 "score": normalize_score(base),
                                 "evidence_ref": "",
                                 "reason": f"Limited evidence for {c.get('competency')}."}
        for c in competencies
    }
    dimensions = {}
    for k in DIMENSIONS:
        entry = {"score": normalize_score(base),
                 "description": "Automated evaluation unavailable — this score is a placeholder, not a judgement.",
                 "evidence": ""}
        if k in _SPLIT_DIMENSIONS:
            entry["what_worked"] = []
            entry["what_didnt"] = []
        dimensions[k] = entry

    cv = {"score": normalize_score(base) if has_cv else 0, "verdict": "UNVERIFIED",
          "description": ("CV claims could not be verified — the evaluator did not run."
                          if has_cv else "No CV was provided."),
          "verified_claims": [], "unverified_claims": [], "contradicted_claims": [],
          "included": has_cv}
    overall, breakdown = final_score(comp_scores, competencies, dimensions, cv["score"], has_cv)
    return {
        "competency_scores": comp_scores,
        "dimension_scores": dimensions,
        "cv_authenticity": cv,
        "per_response": [],
        "overall_score": overall,
        "score_breakdown": breakdown,
        "recommendation": "REVIEW",
        "recommendation_confidence": "LOW",
        "gates_applied": ["Automated evaluation unavailable — forced to REVIEW."],
        "strengths": [{"point": "Participated in the interview.", "evidence": ""}],
        "weaknesses": [{"point": "Automated evaluation was unavailable; manual review required.",
                        "evidence": "", "impact": ""}],
        "improvements": [],
        "department_value": {"best_fit_area": "", "value_description": "",
                             "evidence": "", "ramp_up_needed": []},
        "behavioural_assessment": _behaviour(None),
        "risk_flags": ["Automated evaluation unavailable — scores are non-decisive."],
        "interview_summary": "",
        "evaluator_summary": ("The automated evaluation could not run or returned invalid output. "
                              "This record must be reviewed manually; any scores here are conservative placeholders."),
    }
