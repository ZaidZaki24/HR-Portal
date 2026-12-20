"""
Internal Talent Marketplace — data + the AI matching engine.

Three record types, all tenant-scoped, same document-per-row shape as the rest of
the platform:

  T_EMPLOYEES         one talent profile per employee (skills, aspirations,
                      availability, seniority). Partition = tenant_id.
  T_OPPORTUNITIES     one internal opening (role / gig / mentorship / rotation),
                      carrying its cached ranked matches. Partition = tenant_id.
  T_MKT_APPLICATIONS  one expression-of-interest / application linking an
                      employee to an opportunity. Partition = tenant_id.

The matcher (`score_match`) scores an employee against an opportunity on a 0–100
fit built from three explainable parts — skills overlap, aspiration alignment and
seniority proximity — weighted by config. It is deterministic (so it always works,
offline, instantly), and when Groq is reachable it adds a one-line natural-language
rationale on top. This is the same idea as the ATS résumé-vs-JD scorer, pointed at
the internal population instead of external applicants.
"""
import logging
import math
import re

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.modules.marketplace import taxonomy

log = logging.getLogger("moxiv.marketplace")

OPP_TYPES = ("role", "gig", "mentorship", "rotation")
AVAILABILITY = ("open", "curious", "not_looking")
APP_STATUSES = ("INTERESTED", "SHORTLISTED", "ADVANCED", "DECLINED", "PLACED")


# ── Skill / text normalisation ───────────────────────────────────────────────
# Matching is only as good as the vocabulary it compares. We lowercase, strip
# punctuation, and fold a handful of well-known equivalences so "JS" and
# "JavaScript" or "ML" and "Machine Learning" are the same token. This is a small
# curated map, not an ontology — it is the cheap 80% that makes demo matches read
# as sensible rather than literal.
_SYNONYMS = {
    "js": "javascript", "ts": "typescript", "py": "python",
    "ml": "machine learning", "ai": "artificial intelligence",
    "dl": "deep learning", "nlp": "natural language processing",
    "k8s": "kubernetes", "gcp": "google cloud", "aws": "amazon web services",
    "pm": "project management", "ux": "user experience", "ui": "user interface",
    "sql": "sql", "postgres": "postgresql", "pg": "postgresql",
    "react.js": "react", "reactjs": "react", "node": "node.js", "nodejs": "node.js",
    "genai": "generative ai", "llm": "large language models", "llms": "large language models",
    "ba": "business analysis", "qa": "quality assurance",
}


def _norm(skill: str) -> str:
    s = re.sub(r"[^a-z0-9+#. ]", " ", (skill or "").lower()).strip()
    s = re.sub(r"\s+", " ", s)
    return _SYNONYMS.get(s, s)


def _skill_set(*groups) -> set[str]:
    out: set[str] = set()
    for g in groups:
        for item in (g or []):
            n = _norm(item)
            if n:
                out.add(n)
    return out


def _tokens(*texts: str) -> set[str]:
    """Word tokens from free text, for aspiration matching (drops stopwords)."""
    stop = {"a", "an", "the", "to", "of", "in", "for", "and", "or", "with",
            "as", "on", "at", "into", "team", "role", "work", "working"}
    out: set[str] = set()
    for t in texts:
        for w in re.split(r"[^a-z0-9+#]+", (t or "").lower()):
            if len(w) > 2 and w not in stop:
                out.add(_SYNONYMS.get(w, w))
    return out


# Seniority ladder → number, so "one level up" is a real, comparable distance.
_LEVELS = [
    (1, ("intern", "trainee", "graduate")),
    (2, ("junior", "associate", "analyst", "l1", "l2", "officer")),
    (3, ("mid", "engineer", "specialist", "executive", "l3", "consultant")),
    (4, ("senior", "sr", "lead", "l4", "manager")),
    (5, ("principal", "staff", "head", "l5", "senior manager")),
    (6, ("director", "vp", "chief", "l6", "gm", "general manager")),
]


def _seniority(*labels: str) -> int:
    """Best seniority band we can read out of a title/level string (1..6)."""
    text = " ".join((l or "").lower() for l in labels)
    best = 0
    for band, words in _LEVELS:
        if any(w in text for w in words):
            best = max(best, band)
    return best or 3  # default to mid if unknown


# ── The matcher ──────────────────────────────────────────────────────────────
def employee_skill_levels(emp: dict) -> tuple[dict[str, int], dict[str, str]]:
    """The skills this employee effectively holds, as {normalised skill -> level
    1..7}, plus a {normalised -> display label} map.

    A real employee synced from HR has no skills of their own — their competencies
    are whatever their CURRENT ROLE is assigned in the skills taxonomy, each at that
    role's level. Skills the employee (or an assistant) added explicitly always
    count at full level, and win over the inferred ones.
    """
    levels: dict[str, int] = {}
    labels: dict[str, str] = {}
    role = taxonomy.resolve(emp.get("current_title"), emp.get("division"), emp.get("level"))
    if role:
        for sk in role["skills"]:
            n = _norm(sk["skill"])
            if n:
                levels[n] = max(levels.get(n, 0), int(sk.get("level") or 0))
                labels.setdefault(n, sk["skill"])
    # Anything already stored as inferred (no level) — treat as held at mid level.
    for s in (emp.get("inferred_skills") or []):
        n = _norm(s)
        if n and n not in levels:
            levels[n] = 5
            labels.setdefault(n, s)
    # Declared skills always meet the bar (level 7) and win the label.
    for s in (emp.get("skills") or []):
        n = _norm(s)
        if n:
            levels[n] = 7
            labels[n] = s
    return levels, labels


def _required_levels(opp: dict) -> dict[str, int]:
    """{normalised required skill -> level 1..7} when the opportunity came from the
    taxonomy; empty when its skills were read from free text (then level isn't
    checked and any match counts in full)."""
    return {str(k): int(v or 0) for k, v in (opp.get("required_skill_levels") or {}).items()}


def score_match(emp: dict, opp: dict) -> dict:
    """Score one employee against one opportunity → 0–100 fit + full breakdown.

    Explainable by construction: every sub-score is a ratio the UI can show, and
    the matched / missing skills are exactly why. No black box. Skill matching is
    level-aware when both sides come from the taxonomy — having a required skill
    *below* its level earns partial, not full, credit.
    """
    emp_levels, emp_labels = employee_skill_levels(emp)
    have = set(emp_levels)
    required = _skill_set(opp.get("required_skills"))
    nice = _skill_set(opp.get("nice_to_have"))
    req_levels = _required_levels(opp)
    req_label = {_norm(s): s for s in (opp.get("required_skills") or [])}
    nice_label = {_norm(s): s for s in (opp.get("nice_to_have") or [])}

    matched_n = sorted(have & required)
    missing_n = sorted(required - have)
    nice_n = sorted(have & nice)
    matched = [req_label.get(n) or emp_labels.get(n) or n for n in matched_n]
    missing = [req_label.get(n) or n for n in missing_n]
    nice_hit = [nice_label.get(n) or emp_labels.get(n) or n for n in nice_n]

    # Skills: level-aware coverage of the required set, + a small nice-to-have bonus
    # so two people who both cover the essentials are separated by their breadth.
    if required:
        credit = 0.0
        for rs in required:
            if rs not in have:
                continue
            need = req_levels.get(rs, 0)
            got = emp_levels.get(rs, 0)
            if not need or got >= need:
                credit += 1.0                      # no level asked, or level met
            elif got <= 0:
                credit += 0.7                      # has the skill, level unknown
            else:
                credit += max(0.5, got / need)     # has it, but below the asked level
        base = credit / len(required)
    else:
        base = 0.6  # no explicit requirements → neutral-positive, judge on the rest
    bonus = 0.1 * (len(nice_n) / len(nice)) if nice else 0.0
    skills_ratio = min(1.0, base + bonus)

    # Aspiration: does this opportunity point where the person said they want to
    # go? Token overlap of their aspirations with the role's title + skills.
    asp = _tokens(*(emp.get("aspirations") or []))
    target = _tokens(opp.get("title", ""), opp.get("department", "")) | required
    asp_ratio = (len(asp & target) / len(asp)) if asp else 0.3

    # Seniority: ideal is at or one band below the opening (room to grow). Same
    # band = 1.0, one below = 0.9, two apart = 0.6, further = 0.3.
    es, os_ = _seniority(emp.get("current_title"), emp.get("level")), \
        _seniority(opp.get("title"), opp.get("level"))
    gap = os_ - es
    sen_ratio = {0: 1.0, 1: 0.9, -1: 0.75}.get(gap, 0.6 if abs(gap) == 2 else 0.35)

    # Weights: a person who stated aspirations keeps the three-way split; one who
    # didn't (e.g. everyone synced from HR) uses the skills-dominant split, so the
    # dead aspiration dimension doesn't drag every real employee's score down.
    if emp.get("aspirations"):
        w_sk, w_asp, w_sen = (config.MATCH_WEIGHT_SKILLS,
                              config.MATCH_WEIGHT_ASPIRATION, config.MATCH_WEIGHT_SENIORITY)
    else:
        w_sk, w_asp, w_sen = config.MATCH_WEIGHT_SKILLS_NOASP, 0.0, config.MATCH_WEIGHT_SENIORITY_NOASP

    score = round(min(100.0, w_sk * skills_ratio + w_asp * asp_ratio + w_sen * sen_ratio), 1)

    return {
        "employee_id": emp.get("employee_id"),
        "name": emp.get("name") or emp.get("email"),
        "current_title": emp.get("current_title"),
        "department": emp.get("department"),
        "availability": emp.get("availability") or "open",
        "score": score,
        "matched_skills": matched,
        "missing_skills": missing,
        "nice_to_have_hits": nice_hit,
        "breakdown": {
            "skills": round(w_sk * skills_ratio, 1),
            "aspiration": round(w_asp * asp_ratio, 1),
            "seniority": round(w_sen * sen_ratio, 1),
        },
        "weights": {"skills": round(w_sk), "aspiration": round(w_asp), "seniority": round(w_sen)},
        "rationale": _rationale(emp, opp, matched, missing, score),
    }


def _rationale(emp: dict, opp: dict, matched: list[str], missing: list[str],
               score: float) -> str:
    """A plain, deterministic sentence explaining the match — always present."""
    name = (emp.get("name") or "This employee").split()[0]
    strong = ", ".join(matched[:4]) if matched else "transferable experience"
    tail = ""
    if missing:
        tail = f" Would need to pick up {', '.join(missing[:2])}."
    verdict = ("a strong internal fit" if score >= 75 else
               "a promising internal fit" if score >= 60 else
               "a stretch move worth a look" if score >= config.MATCH_MIN_SCORE else
               "a weak fit for now")
    return f"{name} is {verdict} — covers {strong}.{tail}"


def _llm_rationale(emp: dict, opp: dict, m: dict) -> str | None:
    """Optional richer rationale from Groq. Best-effort: any failure (no key, no
    egress, timeout) silently falls back to the deterministic sentence."""
    if not config.MATCH_LLM_RATIONALE:
        return None
    try:
        from app.infra.llm import provider
        prefix = ("You are an internal mobility advisor. In ONE sentence (max 30 "
                  "words), say why this employee is or isn't a fit for the role. "
                  "Be concrete about skills. No preamble.")
        volatile = (
            f"ROLE: {opp.get('title')} ({opp.get('type')}). "
            f"Required: {', '.join(opp.get('required_skills') or []) or 'n/a'}. "
            f"EMPLOYEE: {emp.get('current_title')}. "
            f"Skills: {', '.join(emp.get('skills') or []) or 'n/a'}. "
            f"Aspires to: {', '.join(emp.get('aspirations') or []) or 'n/a'}. "
            f"Overlap: {', '.join(m.get('matched_skills') or []) or 'none'}. "
            f"Gaps: {', '.join(m.get('missing_skills') or []) or 'none'}. "
            f"Computed fit: {m.get('score')}/100.")
        out = (provider.small(prefix, volatile, max_tokens=90) or "").strip()
        # Keep it to one clean line.
        out = re.sub(r"\s+", " ", out).strip().strip('"')
        return out[:220] or None
    except Exception as exc:  # noqa: BLE001 — rationale is a nicety, never a blocker
        log.debug("llm rationale skipped: %s", exc)
        return None


# ── Employees (talent profiles) ──────────────────────────────────────────────
def list_employees(tenant: str, include_left: bool = False) -> list[dict]:
    """Current employees. People the HR sync marked as left are kept on record
    (get_employee still finds them) but drop out of lists, matching and stats."""
    emps = [from_dynamo(e) for e in db.tenant_query(config.T_EMPLOYEES, tenant)]
    return emps if include_left else [e for e in emps if e.get("status") != "left"]


def get_employee(tenant: str, employee_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_EMPLOYEES, tenant, "employee_id", employee_id))


def _completeness(emp: dict) -> int:
    have = sum(1 for f in ("skills", "aspirations", "current_title", "department",
                           "bio", "email") if emp.get(f))
    return round(100 * have / 6)


def upsert_employee(tenant: str, payload: dict, employee_id: str | None = None) -> dict:
    now = now_iso()
    existing = get_employee(tenant, employee_id) if employee_id else None
    emp = existing or {
        "tenant_id": tenant,
        "employee_id": employee_id or new_id("emp"),
        "created_at": now,
        "inferred_skills": [],
        "career_suggestions": [],
    }
    for f in ("name", "email", "department", "division", "current_title", "level",
              "location", "manager", "manager_email", "bio", "availability"):
        if f in payload and payload[f] is not None:
            emp[f] = payload[f]
    if "skills" in payload and payload["skills"] is not None:
        emp["skills"] = [s.strip() for s in _as_list(payload["skills"]) if s.strip()]
    if "aspirations" in payload and payload["aspirations"] is not None:
        emp["aspirations"] = [s.strip() for s in _as_list(payload["aspirations"]) if s.strip()]
    emp.setdefault("availability", "open")
    emp.setdefault("skills", [])
    emp.setdefault("aspirations", [])
    emp["profile_completeness"] = _completeness(emp)
    emp["updated_at"] = now
    db.put(config.T_EMPLOYEES, to_dynamo(emp))
    return emp


def _as_list(v) -> list[str]:
    if isinstance(v, list):
        return [str(x) for x in v]
    if isinstance(v, str):
        return [p for p in re.split(r"[,\n;]+", v) if p.strip()]
    return []


# ── Opportunities ────────────────────────────────────────────────────────────
def list_opportunities(tenant: str, status: str | None = None) -> list[dict]:
    rows = [from_dynamo(o) for o in db.tenant_query(config.T_OPPORTUNITIES, tenant)]
    if status:
        rows = [o for o in rows if (o.get("status") or "").upper() == status.upper()]
    rows.sort(key=lambda o: o.get("created_at") or "", reverse=True)
    return rows


def get_opportunity(tenant: str, opportunity_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_OPPORTUNITIES, tenant,
                                     "opportunity_id", opportunity_id))


def create_opportunity(tenant: str, payload: dict) -> dict:
    now = now_iso()
    otype = (payload.get("type") or "role").lower()
    opp = {
        "tenant_id": tenant,
        "opportunity_id": payload.get("opportunity_id") or new_id("opp"),
        "title": payload.get("title") or "Untitled opportunity",
        "type": otype if otype in OPP_TYPES else "role",
        "department": payload.get("department") or "",
        "division": payload.get("division") or "",
        "location": payload.get("location") or "",
        "level": payload.get("level") or "",
        "summary": payload.get("summary") or "",
        "description": payload.get("description") or "",
        "required_skills": [s.strip() for s in _as_list(payload.get("required_skills")) if s.strip()],
        "required_skill_levels": payload.get("required_skill_levels") or {},
        "nice_to_have": [s.strip() for s in _as_list(payload.get("nice_to_have")) if s.strip()],
        "commitment": payload.get("commitment") or ("Full-time" if otype == "role" else ""),
        "owner_name": payload.get("owner_name") or "",
        "owner_email": payload.get("owner_email") or "",
        "status": "OPEN",
        "source": payload.get("source") or "manual",
        "requisition_id": payload.get("requisition_id"),
        "matches": [],
        "matched_at": None,
        "created_at": now,
        "updated_at": now,
    }
    db.put(config.T_OPPORTUNITIES, to_dynamo(opp))
    return opp


def set_opportunity_status(tenant: str, opportunity_id: str, status: str) -> dict | None:
    opp = get_opportunity(tenant, opportunity_id)
    if not opp:
        return None
    opp["status"] = (status or "OPEN").upper()
    opp["updated_at"] = now_iso()
    db.put(config.T_OPPORTUNITIES, to_dynamo(opp))
    return opp


def run_match(tenant: str, opportunity_id: str, top_n: int | None = None,
              with_rationale: bool = False) -> dict:
    """Rank the internal population against one opportunity, cache the top slice on
    the opportunity, and return it. `with_rationale=True` adds the LLM sentence
    (used by the manual 'Run AI Match' button; the agent leaves it off to stay
    fast). Employees marked not_looking are ranked but flagged, never hidden — a
    manager decides whether to reach out."""
    top_n = int(top_n or config.MATCH_TOP_N)
    opp = get_opportunity(tenant, opportunity_id)
    if not opp:
        raise ValueError("opportunity not found")

    scored = [score_match(e, opp) for e in list_employees(tenant)]
    scored = [m for m in scored if m["score"] >= config.MATCH_MIN_SCORE]
    scored.sort(key=lambda m: m["score"], reverse=True)
    top = scored[:top_n]

    # The list shows the plain-language sentence built from the match scores.
    # The AI-written explanation is made only when someone opens a match
    # (match_detail), not for every row of every run.
    if with_rationale and config.MATCH_LLM_RATIONALE_IN_LIST:
        for m in top:
            emp = get_employee(tenant, m["employee_id"]) or {}
            better = _llm_rationale(emp, opp, m)
            if better:
                m["rationale"] = better

    opp["matches"] = top
    opp["match_count"] = len(scored)
    opp["matched_at"] = now_iso()
    opp["updated_at"] = opp["matched_at"]
    db.put(config.T_OPPORTUNITIES, to_dynamo(opp))
    return {"opportunity_id": opportunity_id, "title": opp.get("title"),
            "pool": len(list_employees(tenant)), "qualified": len(scored),
            "matches": top}


# ── Full match detail (one employee vs one opportunity) ──────────────────────
_LEVEL_NAMES = {1: "Entry", 2: "Junior", 3: "Mid", 4: "Senior",
                5: "Lead / Principal", 6: "Director+"}


def match_detail(tenant: str, opportunity_id: str, employee_id: str,
                 with_rationale: bool = True) -> dict:
    """Everything the detailed candidate view needs: the person's full profile, the
    role, and a complete, explainable analysis of how they fit it — skill by skill,
    across the three fit dimensions, seniority side by side, and which of their
    aspirations point at this role. The internal equivalent of an ATS scorecard."""
    emp = get_employee(tenant, employee_id)
    opp = get_opportunity(tenant, opportunity_id)
    if not emp or not opp:
        raise ValueError("employee or opportunity not found")

    m = score_match(emp, opp)
    if with_rationale:
        better = _llm_rationale(emp, opp, m)
        if better:
            m["rationale"] = better

    emp_levels, emp_labels = employee_skill_levels(emp)
    have = set(emp_levels)
    declared = {_norm(s) for s in (emp.get("skills") or [])}
    req_levels = _required_levels(opp)

    def _row(skill: str) -> dict:
        n = _norm(skill)
        has = n in have
        src = "declared" if n in declared else "inferred" if has else None
        return {"skill": skill, "has": has, "source": src,
                "employee_level": emp_levels.get(n) or None,
                "required_level": req_levels.get(n) or None}

    required_rows = [_row(s) for s in (opp.get("required_skills") or [])]
    nice_rows = [_row(s) for s in (opp.get("nice_to_have") or [])]
    covered = sum(1 for r in required_rows if r["has"])

    eb = _seniority(emp.get("current_title"), emp.get("level"))
    rb = _seniority(opp.get("title"), opp.get("level"))
    gap = rb - eb
    seniority = {
        "employee_band": eb, "role_band": rb,
        "employee_label": _LEVEL_NAMES.get(eb, "Mid"),
        "role_label": _LEVEL_NAMES.get(rb, "Mid"),
        "verdict": ("At level" if gap == 0 else
                    "One step up — room to grow" if gap == 1 else
                    "A stretch upward" if gap >= 2 else
                    "One step below the role" if gap == -1 else
                    "Above the role's level"),
    }

    asp = emp.get("aspirations") or []
    target = _tokens(opp.get("title", ""), opp.get("department", "")) | _skill_set(opp.get("required_skills"))
    aligned = [a for a in asp if _tokens(a) & target]

    # Extra skills the person brings that the role didn't ask for — signal of range.
    req_norm = {_norm(s) for s in (opp.get("required_skills") or [])} | \
               {_norm(s) for s in (opp.get("nice_to_have") or [])}
    extra = sorted({emp_labels[n] for n in have if n not in req_norm})

    return {
        "employee": emp,
        "opportunity": {
            "opportunity_id": opp["opportunity_id"], "title": opp.get("title"),
            "type": opp.get("type"), "department": opp.get("department"),
            "level": opp.get("level"), "required_skills": opp.get("required_skills") or [],
            "nice_to_have": opp.get("nice_to_have") or [],
            "source": opp.get("source"), "requisition_id": opp.get("requisition_id"),
        },
        "match": m,
        "skills": {
            "required": required_rows, "nice_to_have": nice_rows,
            "required_covered": covered, "required_total": len(required_rows),
            "extra_strengths": extra[:12],
        },
        "seniority": seniority,
        "aspiration": {"all": asp, "aligned": aligned},
        "career_path": career_path(tenant, emp),
    }


# ── Recommendations + career pathing (employee side) ─────────────────────────
def recommend_for_employee(tenant: str, employee_id: str,
                           top_n: int | None = None) -> dict:
    """The opportunities that best fit one employee, plus their career path — the
    'where could I go next' view."""
    emp = get_employee(tenant, employee_id)
    if not emp:
        raise ValueError("employee not found")
    opps = list_opportunities(tenant, status="OPEN")
    return {"employee": emp, "recommendations": recommendations_for(emp, opps, top_n),
            "career_path": career_path(tenant, emp, opps)}


def recommendations_for(emp: dict, opps: list[dict], top_n: int | None = None) -> list[dict]:
    """Best-fitting open opportunities for an employee already in hand (no reads,
    so the career-pathing assistant can loop over thousands of employees)."""
    top_n = int(top_n or config.MATCH_TOP_N)
    recs = []
    for o in opps:
        m = score_match(emp, o)
        if m["score"] >= config.MATCH_MIN_SCORE:
            recs.append({
                "opportunity_id": o["opportunity_id"], "title": o["title"],
                "type": o["type"], "department": o.get("department"),
                "commitment": o.get("commitment"),
                "score": m["score"], "matched_skills": m["matched_skills"],
                "missing_skills": m["missing_skills"], "rationale": m["rationale"],
            })
    recs.sort(key=lambda r: r["score"], reverse=True)
    return recs[:top_n]


def career_path(tenant: str, emp: dict, opps: list[dict] | None = None) -> list[dict]:
    """Next-role suggestions derived from the opportunity corpus: roles one
    seniority band up whose skills the person mostly-but-not-fully covers are the
    natural next step, and the skills they'd close are the development plan."""
    opps = opps if opps is not None else list_opportunities(tenant, status="OPEN")
    es = _seniority(emp.get("current_title"), emp.get("level"))
    have = _skill_set(emp.get("skills"), emp.get("inferred_skills"))
    out = []
    seen = set()
    for o in opps:
        title = o.get("title")
        if not title or title in seen or title == emp.get("current_title"):
            continue
        os_ = _seniority(o.get("title"), o.get("level"))
        if os_ < es:  # only lateral or upward is a "path"
            continue
        required = _skill_set(o.get("required_skills"))
        if not required:
            continue
        gap = sorted(required - have)
        covered = len(required) - len(gap)
        # A good "next step" is mostly covered (>=40%) but not already done.
        if required and 0 < covered and covered / len(required) >= 0.4 and gap:
            seen.add(title)
            out.append({
                "role": title, "department": o.get("department"),
                "step": "upward" if os_ > es else "lateral",
                "coverage": round(100 * covered / len(required)),
                "skill_gaps": gap[:5],
                "opportunity_id": o.get("opportunity_id"),
            })
    out.sort(key=lambda r: r["coverage"], reverse=True)
    return out[:4]


# ── Applications / interests ─────────────────────────────────────────────────
def list_applications(tenant: str, opportunity_id: str | None = None,
                      employee_id: str | None = None) -> list[dict]:
    rows = [from_dynamo(a) for a in db.tenant_query(config.T_MKT_APPLICATIONS, tenant)]
    if opportunity_id:
        rows = [a for a in rows if a.get("opportunity_id") == opportunity_id]
    if employee_id:
        rows = [a for a in rows if a.get("employee_id") == employee_id]
    rows.sort(key=lambda a: a.get("created_at") or "", reverse=True)
    return rows


def _resolve_job(tenant: str, opp: dict) -> tuple[str | None, str]:
    """The posted job (id, title) this opportunity maps to, via its requisition —
    or (None, "") if the role isn't posted yet (nothing to add to a pipeline)."""
    rid = opp.get("requisition_id")
    if not rid:
        return None, ""
    req = from_dynamo(db.tenant_get(config.T_REQUISITIONS, tenant, "requisition_id", rid))
    if not req:
        return None, ""
    return req.get("job_id"), (req.get("job_title") or req.get("title") or "")


def _add_to_pipeline(tenant: str, job_id: str, emp: dict, opp: dict, m: dict,
                     by: str = "Internal Marketplace") -> str:
    """Place an invited internal employee directly into a job's hiring pipeline at
    INTERVIEW_1. The internal invite IS the shortlist — they've already been matched
    and picked — so they skip Applied/Longlist/Shortlist. Idempotent per
    (job, employee): re-inviting returns the existing pipeline candidate."""
    eid = emp["employee_id"]
    for c in (from_dynamo(x) for x in db.query_index(
            config.T_CANDIDATES, "job-index", "job_id", job_id)):
        if c.get("tenant_id") == tenant and c.get("internal_employee_id") == eid:
            return c["candidate_id"]

    score = float(m.get("score") or 0)
    band = "Strong" if score >= 75 else "Good" if score >= 60 else "Partial"
    now = now_iso()
    cid = new_id("cand")
    cand = {
        "tenant_id": tenant, "candidate_id": cid, "job_id": job_id,
        "name": emp.get("name"), "email": emp.get("email", ""),
        "location": emp.get("location", ""),
        "headline": emp.get("current_title", ""),
        "current_title": emp.get("current_title", ""),
        "current_company": "JazzWorld (internal)",
        "source": "Internal Marketplace",
        "is_internal": True,
        "internal_employee_id": eid,
        "internal_opportunity_id": opp.get("opportunity_id"),
        "tags": ["Internal"],
        "screening_score": round(score),
        "screening_scorecard": {
            "band_label": f"Internal · {band} fit",
            "status": "internal_match",
            "matched_skills": m.get("matched_skills", []),
        },
        "pipeline_stage": "INTERVIEW_1",
        "status": "INVITED",
        "stage": "Interview",
        "pipeline_updated_at": now,
        "pipeline_history": [{"from": None, "to": "INTERVIEW_1", "at": now, "by": by}],
        "notes": [], "created_at": now,
    }
    db.put(config.T_CANDIDATES, to_dynamo(cand))
    skills = list(emp.get("skills") or []) + list(emp.get("inferred_skills") or [])
    if skills:
        db.put(config.T_PROFILES, to_dynamo({
            "tenant_id": tenant, "candidate_id": cid,
            "skills": [str(s) for s in skills][:40],
            "headline": cand["headline"]}))
    # Auto-book the Round 1 interview + email the candidate — identical to what the
    # Shortlisting Agent does for external candidates, so internal and external
    # reach Round 1 the same way. Best-effort: the pipeline placement stands even
    # if Graph/mail is down (it books a simulated meeting locally).
    try:
        from app.modules.agents.shortlist import _book_round_one
        _book_round_one(tenant, cid, cand, by=by)
    except Exception as exc:  # noqa: BLE001
        log.warning("internal R1 booking failed for %s: %s", cid, exc)
    # Courtesy heads-up to the employee's CURRENT line manager that their team
    # member has been shortlisted for an interview on another role. Best-effort:
    # a mail hiccup must never undo the pipeline placement.
    mgr_email = (emp.get("manager_email") or "").strip()
    if "@" in mgr_email:
        try:
            from app.infra.email import notifications
            role_title = (opp.get("title") or opp.get("role_title")
                          or _resolve_job(tenant, opp)[1] or "an internal role")
            notifications.send_internal_shortlist_manager_email(
                tenant, mgr_email,
                manager_name=emp.get("manager") or "",
                employee_name=emp.get("name") or emp.get("email") or "your team member",
                role_title=role_title)
        except Exception as exc:  # noqa: BLE001
            log.warning("line-manager shortlist notice failed for %s: %s", cid, exc)
    log.info("internal invite: %s -> job %s pipeline @INTERVIEW_1 (cand %s)", eid, job_id, cid)
    return cid


def express_interest(tenant: str, opportunity_id: str, employee_id: str,
                     note: str = "", source: str = "employee") -> dict:
    """Invite an internal employee to an opportunity. If the role is a posted job,
    this ALSO drops them straight into that job's hiring pipeline at Interview
    Round 1 (the invite is the shortlist). Otherwise it just records the interest
    (e.g. a gig/mentorship, or a role not yet posted). Idempotent per
    (employee, opportunity)."""
    emp = get_employee(tenant, employee_id)
    opp = get_opportunity(tenant, opportunity_id)
    if not emp or not opp:
        raise ValueError("employee or opportunity not found")

    m = score_match(emp, opp)
    job_id, job_title = _resolve_job(tenant, opp)
    pipeline_cid = _add_to_pipeline(tenant, job_id, emp, opp, m) if job_id else None
    now = now_iso()

    # Did Round 1 actually get booked? (read the round1 fields the booking wrote.)
    scheduled, join_url, scheduled_at = False, None, None
    if pipeline_cid:
        pc = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant, "candidate_id", pipeline_cid))
        scheduled = bool(pc and pc.get("round1_interview_id"))
        join_url = (pc or {}).get("round1_join_url")
        scheduled_at = (pc or {}).get("round1_scheduled_at")

    _extra = {"pipelined": bool(pipeline_cid), "job_id": job_id, "job_title": job_title,
              "pipeline_stage": "INTERVIEW_1" if pipeline_cid else None,
              "scheduled": scheduled, "join_url": join_url, "scheduled_at": scheduled_at}

    existing = list_applications(tenant, opportunity_id=opportunity_id, employee_id=employee_id)
    if existing:
        a = existing[0]
        a["note"] = note or a.get("note")
        a["updated_at"] = now
        if pipeline_cid:
            a["status"] = "SHORTLISTED"
            a["pipeline_candidate_id"] = pipeline_cid
            a["job_id"] = job_id
        db.put(config.T_MKT_APPLICATIONS, to_dynamo(a))
        return {**a, **_extra}

    app = {
        "tenant_id": tenant,
        "application_id": new_id("mapp"),
        "opportunity_id": opportunity_id,
        "opportunity_title": opp.get("title"),
        "employee_id": employee_id,
        "employee_name": emp.get("name") or emp.get("email"),
        "employee_title": emp.get("current_title"),
        "note": note,
        "source": source,
        "score": m["score"],
        "matched_skills": m["matched_skills"],
        # If we pushed them into the pipeline, they're shortlisted, not just curious.
        "status": "SHORTLISTED" if pipeline_cid else "INTERESTED",
        "pipeline_candidate_id": pipeline_cid,
        "job_id": job_id,
        "history": [{"status": "SHORTLISTED" if pipeline_cid else "INTERESTED",
                     "at": now, "by": source}],
        "created_at": now,
        "updated_at": now,
    }
    db.put(config.T_MKT_APPLICATIONS, to_dynamo(app))
    return {**app, **_extra}


def decide_application(tenant: str, application_id: str, status: str,
                       by: str = "manager") -> dict:
    status = (status or "").upper()
    if status not in APP_STATUSES:
        raise ValueError(f"unknown status '{status}'")
    app = from_dynamo(db.tenant_get(config.T_MKT_APPLICATIONS, tenant,
                                    "application_id", application_id))
    if not app:
        raise ValueError("application not found")
    app["status"] = status
    app["updated_at"] = now_iso()
    hist = list(app.get("history") or [])
    hist.append({"status": status, "at": app["updated_at"], "by": by})
    app["history"] = hist[-40:]
    db.put(config.T_MKT_APPLICATIONS, to_dynamo(app))
    return app


# ── Overview / stats ─────────────────────────────────────────────────────────
def stats(tenant: str) -> dict:
    emps = list_employees(tenant)
    opps = list_opportunities(tenant)
    apps = list_applications(tenant)
    open_opps = [o for o in opps if (o.get("status") or "").upper() == "OPEN"]
    return {
        "employees": len(emps),
        "open_to_move": sum(1 for e in emps if (e.get("availability") or "") in ("open", "curious")),
        "opportunities_open": len(open_opps),
        "opportunities_total": len(opps),
        "applications": len(apps),
        "placements": sum(1 for a in apps if a.get("status") == "PLACED"),
        "by_type": {t: sum(1 for o in open_opps if o.get("type") == t) for t in OPP_TYPES},
    }


# ── Internal-first: requisition → marketplace ────────────────────────────────
def _known_skill_vocab(tenant: str) -> set[str]:
    """Every normalised skill the tenant actually uses — the vocabulary we can
    confidently recognise inside a free-text brief."""
    vocab: set[str] = set()
    for e in list_employees(tenant):
        vocab |= _skill_set(e.get("skills"), e.get("inferred_skills"))
    for o in list_opportunities(tenant):
        vocab |= _skill_set(o.get("required_skills"), o.get("nice_to_have"))
    return vocab


# Role/title keyword → the skills that role implies. Names are chosen to match the
# skills the workforce actually lists, so they intersect during matching. This is
# what saves a bare title like "Backend Engineer" (no brief) from either matching
# everyone (no required skills) or no one.
_ROLE_IMPLIES = {
    "backend": ["Python", "PostgreSQL", "REST APIs", "Microservices"],
    "frontend": ["JavaScript", "React", "TypeScript"],
    "full stack": ["JavaScript", "React", "Python", "REST APIs"],
    "full-stack": ["JavaScript", "React", "Python", "REST APIs"],
    "data scientist": ["Python", "Machine Learning", "Statistics", "SQL"],
    "data science": ["Python", "Machine Learning", "Statistics", "SQL"],
    "machine learning": ["Python", "Machine Learning", "Statistics"],
    "ml engineer": ["Python", "Machine Learning", "AWS", "MLOps"],
    "ai engineer": ["Python", "Machine Learning", "NLP", "Statistics"],
    "data engineer": ["Python", "SQL", "ETL", "Spark"],
    "data analyst": ["SQL", "Analytics", "Data Visualization"],
    "analyst": ["SQL", "Analytics"],
    "devops": ["Kubernetes", "AWS", "CI/CD", "Docker"],
    "platform engineer": ["Kubernetes", "AWS", "CI/CD", "Terraform"],
    "sre": ["Kubernetes", "AWS", "Monitoring", "Linux"],
    "network": ["Networking", "Linux", "Automation"],
    "product manager": ["Product Management", "Roadmapping", "Analytics"],
    "product owner": ["Product Management", "Roadmapping", "Agile"],
    "designer": ["User Experience", "Prototyping", "User Research"],
    "ux": ["User Experience", "User Research", "Prototyping"],
    "marketing": ["Campaign Management", "Analytics", "Content Strategy"],
    "finance": ["Financial Modeling", "Forecasting", "Excel"],
    "scrum master": ["Agile", "Scrum", "Facilitation"],
    "business analyst": ["Business Analysis", "Requirements", "SQL"],
}


def derive_skills_from_text(tenant: str, *texts: str) -> list[str]:
    """Pull recognisable skills out of a requisition's free-text brief (title +
    jobs-to-be-done). At raise time a requisition rarely lists explicit skills, so
    this is what lets internal matching run the moment a role is raised.

    Two passes: (1) match skill phrases the workforce actually uses inside the
    brief, longest first so 'machine learning' wins over 'learning'; (2) if the
    brief is thin, fall back to what the role TITLE implies — so even a bare
    'Backend Engineer' with no description gets sensible required skills instead of
    matching everyone or no one."""
    raw = " ".join(t or "" for t in texts).lower()
    text = re.sub(r"\s+", " ", re.sub(r"[^a-z0-9+#. ]", " ", raw))
    found: list[str] = []
    for s in sorted(_known_skill_vocab(tenant), key=len, reverse=True):
        if s and s in text and s not in found:
            found.append(s)
    # Fold in role-title implications (deduped against what we already found).
    have = {_norm(s) for s in found}
    for key, implied in _ROLE_IMPLIES.items():
        if key in text:
            for s in implied:
                if _norm(s) not in have:
                    found.append(s)
                    have.add(_norm(s))
    return found[:12]


def _jd_text(jd) -> str:
    """Flatten every string in a generated JD (title, intro, responsibilities,
    requirements, skills, …) so the matcher can read skills out of the whole JD."""
    out: list[str] = []
    def walk(v):
        if isinstance(v, str):
            out.append(v)
        elif isinstance(v, list):
            for x in v:
                walk(x)
        elif isinstance(v, dict):
            for x in v.values():
                walk(x)
    walk(jd)
    return " ".join(out)


def sync_requisition_opportunity(tenant: str, req: dict, run: bool = True) -> dict | None:
    """Mirror a hiring requisition into the marketplace as an internal opportunity
    and (re)run matching, so the strongest internal candidates can be examined
    before the role is posted externally. Called at BOTH raise and approval:
    idempotent (one opportunity per requisition), and it refreshes the opportunity
    each time — so once approval fills in explicit required_skills, the match
    sharpens automatically. Best-effort by contract; the caller never breaks on it.
    """
    if not config.INTERNAL_FIRST_ENABLED:
        return None
    rid = req.get("requisition_id")
    title = req.get("job_title") or req.get("title") or "New role"
    division = req.get("division") or req.get("department") or ""
    grade = req.get("experience_level") or req.get("grade") or ""
    # Prefer the taxonomy: resolve the requisition's role to its assigned skills +
    # levels, so the job and the employees are scored on the ONE skill vocabulary and
    # overlap is exact. Fall back to any skills on the requisition, then to reading
    # them out of the role's own words (brief + generated JD).
    req_levels: dict[str, int] = {}
    role = taxonomy.resolve(title, division, grade)
    if role and role["skills"]:
        skills = [sk["skill"] for sk in role["skills"]]
        req_levels = {_norm(sk["skill"]): int(sk.get("level") or 0) for sk in role["skills"]}
    else:
        skills = [s for s in _as_list(req.get("required_skills")) if str(s).strip()]
        if not skills:
            skills = derive_skills_from_text(
                tenant, title, req.get("jobs_to_be_done"), req.get("role_description"),
                _jd_text(req.get("jd")))
    summary = req.get("jobs_to_be_done") or req.get("role_description") or ""
    owner = req.get("hiring_manager") or req.get("requisition_owner") or ""

    existing = None
    for o in list_opportunities(tenant):
        if o.get("requisition_id") == rid:
            existing = o
            break
    if existing:
        existing["title"] = title
        existing["department"] = req.get("department") or req.get("division") or existing.get("department")
        existing["level"] = req.get("experience_level") or req.get("grade") or existing.get("level")
        existing["summary"] = summary or existing.get("summary")
        existing["description"] = summary or existing.get("description")
        if skills:
            existing["required_skills"] = skills
            existing["required_skill_levels"] = req_levels
        existing["updated_at"] = now_iso()
        db.put(config.T_OPPORTUNITIES, to_dynamo(existing))
        opp = existing
    else:
        opp = create_opportunity(tenant, {
            "title": title, "type": "role",
            "department": req.get("department") or req.get("division") or "",
            "division": req.get("division") or "",
            "location": req.get("location") or "",
            "level": req.get("experience_level") or req.get("grade") or "",
            "summary": summary, "description": summary,
            "required_skills": skills,
            "required_skill_levels": req_levels,
            "owner_name": owner,
            "owner_email": owner if "@" in str(owner) else "",
            "source": f"requisition:{rid}",
            "requisition_id": rid,
        })
    result = run_match(tenant, opp["opportunity_id"]) if run else {
        "qualified": opp.get("match_count", 0), "matches": opp.get("matches") or []}
    return {"opportunity_id": opp["opportunity_id"], **result}


# Backwards-compatible alias (the approval path called this name first).
def on_requisition_approved(tenant: str, req: dict) -> dict | None:
    return sync_requisition_opportunity(tenant, req, run=True)


def matches_for_requisition(tenant: str, req: dict) -> dict:
    """The cached internal matches for a requisition's mirrored opportunity — what
    the requisition screen shows so internal talent is examined first."""
    oid = req.get("internal_opportunity_id")
    if not oid:
        for o in list_opportunities(tenant):
            if o.get("requisition_id") == req.get("requisition_id"):
                oid = o["opportunity_id"]
                break
    if not oid:
        return {"opportunity_id": None, "matches": [], "match_count": 0}
    opp = get_opportunity(tenant, oid) or {}
    return {"opportunity_id": oid,
            "matches": opp.get("matches") or [],
            "match_count": opp.get("match_count", len(opp.get("matches") or []))}
