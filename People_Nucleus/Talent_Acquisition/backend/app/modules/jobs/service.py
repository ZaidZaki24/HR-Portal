"""
Jobs + competency framework + candidate invites (tenant-scoped, staff only).
HR authors the JD and competencies here; these drive question generation and
evaluation.
"""
from app.core import config
from app.db import facade as db
from app.core import auth
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo


# ── Jobs ───────────────────────────────────────────────────────────────────
def _lines(value) -> list[str]:
    """
    Accept either a list or a pasted block of text. HR authors these sections in
    Word/the careers site as bullet lists, so one-bullet-per-line is what they
    actually paste in. Strips bullet glyphs and blank lines.
    """
    if isinstance(value, list):
        raw = [str(v) for v in value]
    elif isinstance(value, str):
        raw = value.splitlines()
    else:
        return []
    out = []
    for line in raw:
        line = line.strip().lstrip("•-*–·\t ").strip()
        if line:
            out.append(line)
    return out


def _normalize(tenant_id: str, job_id: str, payload: dict, created_at: str | None) -> dict:
    """One shape for the job record, so create and update can never diverge."""
    title = (payload.get("title") or "").strip()
    if not title:
        raise ValueError("Job title is required")
    return {
        "tenant_id": tenant_id, "job_id": job_id,
        # ── the posting, as HR writes it ──
        "title": title,
        "grade_level": (payload.get("grade_level") or "").strip(),
        "location": (payload.get("location") or "").strip(),
        "last_date_to_apply": (payload.get("last_date_to_apply") or "").strip(),
        "description": (payload.get("description") or "").strip(),
        "key_responsibilities": _lines(payload.get("key_responsibilities")),
        "key_deliverables": _lines(payload.get("key_deliverables")),
        "requirements": _lines(payload.get("requirements")),
        "experience_education": _lines(payload.get("experience_education")),
        "benefits": (payload.get("benefits") or "").strip(),
        # ── used by the interview engine ──
        "department": payload.get("department"),
        "hiring_manager": payload.get("hiring_manager"),
        # Official emails of the interview panel (from the requisition). The
        # candidate's self-scheduling slots are the times ALL of these are free.
        "interviewers": [e.strip().lower() for e in (payload.get("interviewers") or [])
                         if isinstance(e, str) and "@" in e],
        "experience_level": payload.get("experience_level"),
        "technical_domain": payload.get("technical_domain"),
        "required_skills": _lines(payload.get("required_skills")),
        "preferred_skills": _lines(payload.get("preferred_skills")),
        "total_questions": int(payload.get("total_questions") or config.DEFAULT_TOTAL_QUESTIONS),
        "language": payload.get("language") or config.INTERVIEW_LANGUAGE,
        # ── misc ──
        "salary": payload.get("salary"),
        "work_model": payload.get("work_model"),
        "status": payload.get("status") or "OPEN",
        "created_at": created_at or now_iso(),
        "updated_at": now_iso(),
    }


def create_job(tenant_id: str, payload: dict) -> dict:
    item = _normalize(tenant_id, new_id("job"), payload, None)
    db.put(config.T_JOBS, to_dynamo(item))
    return from_dynamo(item)


def update_job(tenant_id: str, job_id: str, payload: dict) -> dict:
    existing = get_job(tenant_id, job_id)
    if not existing:
        raise ValueError("Job not found")
    # merge so a partial PUT can't wipe fields it didn't send
    item = _normalize(tenant_id, job_id, {**existing, **payload}, existing.get("created_at"))
    db.put(config.T_JOBS, to_dynamo(item))
    return from_dynamo(item)


def get_job(tenant_id: str, job_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_JOBS, tenant_id, "job_id", job_id))


def set_linkedin_excluded(tenant_id: str, job_id: str, excluded: bool) -> dict:
    """Include or exclude one job from the LinkedIn XML feed (and so from LinkedIn
    once it next crawls the feed) and the careers site's LinkedIn surface.

    A targeted flag update: it writes the whole job back unchanged except for the
    flag, so it never re-normalises or drops other fields the way update_job would.
    """
    existing = get_job(tenant_id, job_id)
    if not existing:
        raise ValueError("Job not found")
    existing["linkedin_excluded"] = bool(excluded)
    existing["updated_at"] = now_iso()
    db.put(config.T_JOBS, to_dynamo(existing))
    return existing


def set_hiring_paused(tenant_id: str, job_id: str, paused: bool) -> dict:
    """Pause or resume hiring for a job. Paused → status PAUSED, so it stops
    accepting applications (careers.apply only takes OPEN jobs) and drops out of the
    LinkedIn feed (LIVE_STATUSES); resume → status OPEN. Targeted update like
    set_linkedin_excluded — it never re-normalises the rest of the job."""
    existing = get_job(tenant_id, job_id)
    if not existing:
        raise ValueError("Job not found")
    existing["status"] = "PAUSED" if paused else "OPEN"
    existing["hiring_paused"] = bool(paused)
    existing["updated_at"] = now_iso()
    db.put(config.T_JOBS, to_dynamo(existing))
    return existing


def set_apply_deadline(tenant_id: str, job_id: str, last_date_to_apply: str) -> dict:
    """Extend (or set) the application deadline for a job. Enforced in careers.apply:
    once past, the job stops accepting applications; extending it reopens them."""
    existing = get_job(tenant_id, job_id)
    if not existing:
        raise ValueError("Job not found")
    existing["last_date_to_apply"] = (last_date_to_apply or "").strip()
    existing["updated_at"] = now_iso()
    db.put(config.T_JOBS, to_dynamo(existing))
    return existing


def delete_job(tenant_id: str, job_id: str) -> dict:
    """Permanently remove a job and its competency framework + pipeline config.

    Refuses when the job already has applicants, so a real pipeline is never
    silently discarded — the caller is told to CLOSE it instead (which keeps the
    candidate records but stops new applications and drops it from LinkedIn/the
    careers site). Meant for accidental / junk postings with no applicants.
    """
    job = get_job(tenant_id, job_id)
    if not job:
        raise ValueError("Job not found")
    applicants = sum(1 for c in db.tenant_query(config.T_CANDIDATES, tenant_id)
                     if from_dynamo(c).get("job_id") == job_id)
    if applicants:
        raise ValueError(
            f"This job has {applicants} applicant{'s' if applicants != 1 else ''}. "
            f"Close it instead of deleting, so their records aren't lost.")
    for e in db.query_prefix(config.T_COMPETENCIES, tenant_id, f"{job_id}#"):
        db.delete(config.T_COMPETENCIES, {"tenant_id": tenant_id, "sk": e["sk"]})
    try:
        db.delete(config.T_PIPELINES, {"tenant_id": tenant_id, "job_id": job_id})
    except Exception:  # noqa: BLE001 — a job may have no saved pipeline config
        pass
    db.delete(config.T_JOBS, {"tenant_id": tenant_id, "job_id": job_id})
    return {"ok": True, "job_id": job_id, "deleted": True}


def list_jobs(tenant_id: str, with_counts: bool = True) -> list[dict]:
    """
    Jobs, each carrying its REAL pipeline counts.

    The list screen was reading `interviewed` and `shortlisted` off the job
    record — fields nothing ever wrote — so every stat rendered 0 while 23 roles
    sat there. Counting from candidates and interviews makes the numbers mean
    something; zeros that are actually zero are fine, zeros that are a missing
    field are not.
    """
    rows = [from_dynamo(j) for j in db.tenant_query(config.T_JOBS, tenant_id)]
    if not with_counts:
        return rows

    # Counted in the database. This used to download every candidate, every
    # interview and every result row to produce three small integers per job —
    # three full table transfers across the VPN for numbers SQL can GROUP BY.
    by_job_cands = db.count_by(config.T_CANDIDATES, tenant_id, "job_id")
    by_job_intv = db.count_by(config.T_INTERVIEWS, tenant_id, "job_id",
                              where=("status", ["COMPLETED", "EVALUATING"]))
    by_job_short = db.count_by(config.T_RESULTS, tenant_id, "job_id",
                               where=("recommendation",
                                      ["STRONG_HIRE", "HIRE", "SHORTLIST"]))

    for j in rows:
        jid = j.get("job_id")
        j["applicants"] = by_job_cands.get(jid, 0)
        j["interviewed"] = by_job_intv.get(jid, 0)
        j["shortlisted"] = by_job_short.get(jid, 0)
    return rows


# ── Competency framework ───────────────────────────────────────────────────
def list_competencies(tenant_id: str, job_id: str) -> list[dict]:
    return [from_dynamo(c) for c in
            db.query_prefix(config.T_COMPETENCIES, tenant_id, f"{job_id}#")]



def set_competencies(tenant_id: str, job_id: str, competencies: list[dict]) -> list[dict]:
    """Replace the framework for a job. Each carries weight, threshold, rubric."""
    existing = db.query_prefix(config.T_COMPETENCIES, tenant_id, f"{job_id}#")
    for e in existing:
        db.delete(config.T_COMPETENCIES, {"tenant_id": tenant_id, "sk": e["sk"]})

    saved = []
    for c in competencies:
        cid = c.get("competency_id") or new_id("comp")
        item = {
            "tenant_id": tenant_id, "sk": f"{job_id}#{cid}",
            "job_id": job_id, "competency_id": cid,
            "competency": c.get("competency"),
            "sub_competencies": c.get("sub_competencies", []),
            "weightage": c.get("weightage", 1),
            "pass_threshold": c.get("pass_threshold", 50),
            "rubric": c.get("rubric", ""),
        }
        db.put(config.T_COMPETENCIES, to_dynamo(item))
        saved.append(from_dynamo(item))
    return saved


# ── Candidate invite (magic link, no OTP) ──────────────────────────────────
def invite_candidate(tenant_id: str, job_id: str, email: str, name: str = "") -> dict:
    candidate_id = new_id("cand")
    item = {
        "tenant_id": tenant_id, "candidate_id": candidate_id,
        "email": email, "name": name, "job_id": job_id,
        "stage": "AI_INTERVIEW", "status": "INVITED",
        "tags": [], "notes": [], "created_at": now_iso(),
    }
    db.put(config.T_CANDIDATES, to_dynamo(item))
    token = auth.create_invite_token(tenant_id, job_id, email)
    # app/(interview)/start/[token] — redeems the invite, then drops the
    # candidate on the waiting room. NOT /invite/, which is the staff
    # "join this organisation" page, and not "/i/", which never existed.
    return {"candidate_id": candidate_id, "invite_token": token,
            "invite_link": f"/start/{token}"}
