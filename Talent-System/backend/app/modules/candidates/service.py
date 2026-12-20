"""
Candidate CRM: record, tags, notes, status, and the communication timeline.
Tenant-scoped.
"""
from app.core import config
from app.db import facade as db
from app.infra.email import notifications
from app.core.utils import now_iso, new_id, from_dynamo, to_dynamo


def create_candidate(tenant_id: str, payload: dict) -> dict:
    """
    Add a person to the interview system by hand.

    Recruiters meet candidates outside the careers site — a referral, a CV over
    email, someone sourced on LinkedIn — and until now there was no way to get
    them into an AI interview without them applying first.

    A profile row is written alongside the candidate whenever CV-ish details
    are supplied, because that is what the question generator reads: without it
    the interview falls back to generic questions instead of ones built from
    the person's own background.
    """
    name = (payload.get("name") or "").strip()
    email = (payload.get("email") or "").strip().lower()
    job_id = (payload.get("job_id") or "").strip()
    if not name:
        raise ValueError("Candidate name is required")
    if not email:
        raise ValueError("Email is required — the interview invite is sent to it")
    if not job_id:
        raise ValueError("Pick the role this candidate is being considered for")

    # One application per person per role. Re-adding someone should update
    # them, not create a second record that splits their history.
    existing = [from_dynamo(c) for c in db.query_index(
        config.T_CANDIDATES, "email-index", "email", email)
        if c.get("tenant_id") == tenant_id and c.get("job_id") == job_id]

    candidate_id = existing[0]["candidate_id"] if existing else new_id("cand")
    item = {
        "tenant_id": tenant_id, "candidate_id": candidate_id, "job_id": job_id,
        "name": name, "email": email,
        "phone": (payload.get("phone") or "").strip(),
        "cnic": (payload.get("cnic") or "").strip(),
        "location": (payload.get("location") or "").strip(),
        "headline": (payload.get("headline") or "").strip(),
        "current_company": (payload.get("current_company") or "").strip(),
        "source": (payload.get("source") or "Added by recruiter").strip(),
        "stage": payload.get("stage") or "AI_INTERVIEW",
        "status": "INVITED",
        "tags": payload.get("tags") or [],
        "notes": existing[0].get("notes", []) if existing else [],
        "created_at": existing[0].get("created_at") if existing else now_iso(),
        "updated_at": now_iso(),
    }
    db.put(config.T_CANDIDATES, to_dynamo(item))

    skills = payload.get("skills") or []
    if isinstance(skills, str):
        skills = [x.strip() for x in skills.replace("\n", ",").split(",") if x.strip()]
    if skills or payload.get("summary") or payload.get("years_experience"):
        db.put(config.T_PROFILES, to_dynamo({
            "tenant_id": tenant_id, "candidate_id": candidate_id,
            "headline": item["headline"], "summary": payload.get("summary") or "",
            "skills": skills,
            "years_experience": payload.get("years_experience") or 0,
            "education": payload.get("education") or "",
            "experience": payload.get("experience") or [],
            "updated_at": now_iso(),
        }))

    return {**from_dynamo(item), "existing": bool(existing), "skills": skills}


def get_candidate(tenant_id, candidate_id):
    return from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id", candidate_id))


def update_candidate(tenant_id, candidate_id, patch: dict):
    allowed = {}
    if "status" in patch:
        allowed["status"] = patch["status"]
    if "stage" in patch:
        allowed["stage"] = patch["stage"]
    if "tags" in patch:
        allowed["tags"] = patch["tags"]
    if not allowed:
        return get_candidate(tenant_id, candidate_id)
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in allowed)
    db.update(
        config.T_CANDIDATES,
        {"tenant_id": tenant_id, "candidate_id": candidate_id},
        expr,
        {f":{k}": to_dynamo(v) for k, v in allowed.items()},
        names={f"#{k}": k for k in allowed},
    )
    return get_candidate(tenant_id, candidate_id)


def add_note(tenant_id, candidate_id, author, text):
    note = {"author": author, "text": text, "ts": now_iso()}
    db.update(
        config.T_CANDIDATES,
        {"tenant_id": tenant_id, "candidate_id": candidate_id},
        "SET notes = list_append(if_not_exists(notes, :e), :n)",
        {":n": to_dynamo([note]), ":e": []},
    )
    return note


def timeline(tenant_id, candidate_id):
    """Communications (email/sms/whatsapp) newest first."""
    return [from_dynamo(x) for x in db.partition_query(
        config.T_COMMS, f"{tenant_id}#{candidate_id}", descending=True)]


def message(tenant_id, candidate_id, channel, body, subject="Update on your application"):
    cand = get_candidate(tenant_id, candidate_id) or {}
    if channel == "email":
        return notifications.send_email(tenant_id, candidate_id, cand.get("email"), subject, body)
    if channel == "sms":
        return notifications.send_sms(tenant_id, candidate_id, cand.get("phone"), body)
    raise ValueError(f"unsupported channel: {channel}")
