"""
Candidate CRM: record, tags, notes, status, and the communication timeline.
Tenant-scoped.
"""
import logging

from app.core import config
from app.db import facade as db
from app.infra.email import notifications
from app.core.utils import now_iso, new_id, from_dynamo, to_dynamo

log = logging.getLogger("moxiv.candidates")


def delete_candidate(tenant_id: str, candidate_id: str) -> dict:
    """Permanently remove a candidate and everything attached to them — their ATS
    profile, every interview with its results and integrity report, and all logged
    communications. When this was the person's ONLY application, their careers
    sign-up account is removed too, so a test applicant can register again with the
    same email. For clearing a test or duplicate applicant. There is no undo.
    """
    cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id", candidate_id))
    if not cand:
        raise ValueError("Candidate not found")
    name = cand.get("name") or candidate_id
    email = (cand.get("account_email") or cand.get("email") or "").strip().lower()

    def _del(table, key):
        try:
            db.delete(table, key)
        except Exception as exc:  # noqa: BLE001 — a missing sub-record must not block the rest
            log.warning("delete_candidate %s: %s row not removed: %s", candidate_id, table, exc)

    # This candidate's interviews, with their results and integrity reports.
    for row in db.tenant_query(config.T_INTERVIEWS, tenant_id):
        iv = from_dynamo(row)
        if iv.get("candidate_id") != candidate_id or not iv.get("interview_id"):
            continue
        iid = iv["interview_id"]
        _del(config.T_RESULTS, {"tenant_id": tenant_id, "interview_id": iid})
        _del(config.T_INTEGRITY, {"tenant_id": tenant_id, "interview_id": iid})
        _del(config.T_INTERVIEWS, {"tenant_id": tenant_id, "interview_id": iid})

    # ATS profile.
    _del(config.T_PROFILES, {"tenant_id": tenant_id, "candidate_id": candidate_id})

    # Communication timeline (partitioned by tenant#candidate).
    part = f"{tenant_id}#{candidate_id}"
    try:
        for rec in list(db.partition_query(config.T_COMMS, part)):
            _del(config.T_COMMS, {"pk": part, "ts": from_dynamo(rec).get("ts")})
    except Exception as exc:  # noqa: BLE001
        log.warning("delete_candidate %s comms: %s", candidate_id, exc)

    # Finally the candidate record itself.
    _del(config.T_CANDIDATES, {"tenant_id": tenant_id, "candidate_id": candidate_id})

    # If this was the person's ONLY application, remove their careers sign-up
    # account too, so they can register again with the same email (needed for
    # re-testing — create_account refuses an email that already has an account).
    # Keep the account if they still have other applications.
    account_deleted = False
    if email and "@" in email:
        still_applying = False
        for c in db.tenant_query(config.T_CANDIDATES, tenant_id):
            cc = from_dynamo(c)
            if (cc.get("account_email") or cc.get("email") or "").strip().lower() == email:
                still_applying = True
                break
        if not still_applying:
            _del(config.T_CANDIDATE_ACCOUNTS, {"tenant_id": tenant_id, "email": email})
            account_deleted = True

    return {"ok": True, "deleted": True, "candidate_id": candidate_id, "name": name,
            "account_deleted": account_deleted}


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
