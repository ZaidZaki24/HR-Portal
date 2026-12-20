"""
Talent Acquisition — the requisition lifecycle.

Flow (the agentic hiring funnel):

    HRBP fills the requisition form  ─────────────────────────────┐
      → requisition created (PENDING_APPROVAL)                     │
      → approval emails sent to the POCs (each a signed link)      │  this module
      → POCs approve/reject via their link                        │
      → all approve  → requisition APPROVED ───────────────────┐  ┘
                                                               │
    Job Posting Agent picks up APPROVED requisitions ──────────┘  (agents/job_posting.py)
      → drafts a job posting, publishes it (LinkedIn, Easy-Apply off)
      → applicants land on our own /apply page → status APPLIED
      → Screening & Ranking Agent screens them          (agents/screening.py)

This module owns requisition storage + the POC approval, and exposes helpers the
Job Posting Agent and the public application endpoint call.
"""
import base64
import hashlib
import hmac
import logging

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.infra.email import notifications

log = logging.getLogger("moxiv.ta")

PENDING = "PENDING_APPROVAL"
APPROVED = "APPROVED"
REJECTED = "REJECTED"
POSTED = "POSTED"


def _s(v) -> str:
    return str(v).strip() if v is not None else ""


# ── Approval token (HMAC, signed with the app secret) ───────────────────────
def _sign(msg: str) -> str:
    sig = hmac.new(config.SECRET_KEY.encode(), msg.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(sig).decode().rstrip("=")


def make_approval_token(tenant_id: str, requisition_id: str, email: str) -> str:
    payload = f"{tenant_id}|{requisition_id}|{email}"
    raw = f"{payload}|{_sign(payload)}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def verify_approval_token(token: str) -> tuple[str, str, str]:
    """Return (tenant_id, requisition_id, email) or raise ValueError."""
    try:
        pad = token + "=" * (-len(token) % 4)
        tenant_id, requisition_id, email, sig = base64.urlsafe_b64decode(
            pad).decode().split("|")
    except Exception as exc:  # noqa: BLE001
        raise ValueError("malformed approval token") from exc
    if not hmac.compare_digest(sig, _sign(f"{tenant_id}|{requisition_id}|{email}")):
        raise ValueError("bad approval token signature")
    return tenant_id, requisition_id, email


def make_jd_token(tenant_id: str, requisition_id: str, email: str) -> str:
    """A distinct token for JD approval (namespaced with 'jd|' so it can't be
    confused with a requisition-approval token)."""
    payload = f"jd|{tenant_id}|{requisition_id}|{email}"
    raw = f"{payload}|{_sign(payload)}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def verify_jd_token(token: str) -> tuple[str, str, str]:
    try:
        pad = token + "=" * (-len(token) % 4)
        marker, tenant_id, requisition_id, email, sig = base64.urlsafe_b64decode(
            pad).decode().split("|")
    except Exception as exc:  # noqa: BLE001
        raise ValueError("malformed JD token") from exc
    if marker != "jd" or not hmac.compare_digest(
            sig, _sign(f"jd|{tenant_id}|{requisition_id}|{email}")):
        raise ValueError("bad JD token signature")
    return tenant_id, requisition_id, email


# ── Normalisation ───────────────────────────────────────────────────────────
def _approvers(payload: dict, tenant_id: str, requisition_id: str) -> list[dict]:
    emails = payload.get("approvers") or payload.get("approver_emails") or []
    if isinstance(emails, str):
        emails = [e.strip() for e in emails.replace("\n", ",").split(",") if e.strip()]
    emails = [e for e in emails if "@" in e] or list(config.TA_DEFAULT_APPROVERS)
    out = []
    for e in emails:
        out.append({
            "email": e,
            "name": e.split("@")[0].replace(".", " ").title(),
            "status": "PENDING",
            "token": make_approval_token(tenant_id, requisition_id, e),
            "decided_at": None,
            "note": None,
        })
    return out


def _normalize(tenant_id: str, requisition_id: str, payload: dict,
               created_at: str | None) -> dict:
    title = _s(payload.get("job_title") or payload.get("title"))
    if not title:
        raise ValueError("Job title is required")
    return {
        "tenant_id": tenant_id,
        "requisition_id": requisition_id,
        # ── requisition fields (image 1) ──
        "job_title": title,
        "department": _s(payload.get("department")),
        "sub_department": _s(payload.get("sub_department")),
        "division": _s(payload.get("division")),
        "location": _s(payload.get("location")),
        "grade": _s(payload.get("grade")),
        "hiring_manager": _s(payload.get("hiring_manager")),
        "requisition_owner": _s(payload.get("requisition_owner")),
        # Official emails of the interview panel — the people who will interview
        # candidates for this role. Collected and re-confirmed in the requisition
        # chat; used to compute common calendar availability when a candidate
        # self-schedules their interview.
        "interviewers": [e.strip().lower() for e in (payload.get("interviewers") or [])
                         if isinstance(e, str) and "@" in e],
        "reason_for_hiring": _s(payload.get("reason_for_hiring")),
        # resignation | new_headcount | backfill — drives the funnel entry point.
        "hiring_type": _s(payload.get("hiring_type")) or "new_headcount",
        "resignation_id": _s(payload.get("resignation_id")) or None,
        "replacement_details": _s(payload.get("replacement_details")),
        "type_of_headcount": _s(payload.get("type_of_headcount")),
        "headcount": int(payload.get("headcount") or 1),
        "worktype": _s(payload.get("worktype")) or "Full-time",
        "plan_date": _s(payload.get("plan_date")),
        # Free-text brief from the line manager — the PRIMARY input the AI uses
        # to write the Job Description.
        "jobs_to_be_done": _s(payload.get("jobs_to_be_done")),
        # JD approvers (mirrors `approvers`, populated when the JD is generated).
        "jd_approvers": [],
        # ── job-posting fields (image 2) — entered AFTER approval, then posted ──
        "last_date_to_apply": _s(payload.get("last_date_to_apply")),
        "role_description": _s(payload.get("role_description")),
        "role_responsibilities": payload.get("role_responsibilities") or [],
        "requirements": payload.get("requirements") or [],
        "required_skills": payload.get("required_skills") or [],
        "why_jazz": _s(payload.get("why_jazz")),
        "experience_level": _s(payload.get("experience_level")),
        "technical_domain": _s(payload.get("technical_domain")),
        # JD (Job Description) built after approval per the JD template + TVD
        # (JTBD/Superpowers) framework; a human approves it before posting.
        "jtbds": payload.get("jtbds") or [],
        "superpowers": payload.get("superpowers") or [],
        "jd": None,                # structured JD once generated
        "jd_status": None,         # None | DRAFT | APPROVED
        # True once the JD is approved — the Job Posting Agent only posts then.
        "post_requested": False,
        # ── lifecycle ──
        "status": PENDING,
        "created_at": created_at or now_iso(),
        "updated_at": now_iso(),
        "created_by": _s(payload.get("created_by")),
        # The line manager / HOD who raised it (scope.owner_emails) — empty when
        # HR raised it; then hiring_manager's email (if any) decides who sees it.
        "owner_email": _s(payload.get("owner_email")).lower() or None,
        "job_id": None,
        "apply_url": None,
        "posted_at": None,
        "posted_channels": [],
    }


# ── CRUD ────────────────────────────────────────────────────────────────────
def create_requisition(tenant_id: str, payload: dict, base_url: str | None = None) -> dict:
    rid = new_id("rq")
    item = _normalize(tenant_id, rid, payload, None)
    item["approvers"] = _approvers(payload, tenant_id, rid)
    # Generate the JD immediately, at raise, so it is shown on the Approval stage.
    # One approval now covers BOTH the requisition and its JD — there is no
    # separate JD approval round.
    try:
        item["jd"] = _draft_jd(item)
        item["jd_status"] = "PENDING_APPROVAL"
    except Exception as exc:  # noqa: BLE001 — JD can be regenerated later
        log.warning("JD draft at raise failed for %s: %s", rid, exc)
    db.put(config.T_REQUISITIONS, to_dynamo(item))
    # Back-link the resignation this requisition was raised from, so the
    # resignation view can show "→ requisition raised".
    if item.get("resignation_id"):
        res = get_resignation(tenant_id, item["resignation_id"])
        if res:
            res["requisition_id"] = rid
            _save_res(res)
    # Internal-first at RAISE time: match the internal talent pool against the role
    # the moment it is raised (skills read from the brief), so internal candidates
    # can be examined before the role ever goes external. Best-effort — a
    # marketplace hiccup must never block raising a requisition.
    try:
        from app.modules.marketplace import service as marketplace
        internal = marketplace.sync_requisition_opportunity(tenant_id, item)
        if internal:
            item["internal_opportunity_id"] = internal.get("opportunity_id")
            item["internal_match_count"] = internal.get("qualified", 0)
            db.put(config.T_REQUISITIONS, to_dynamo(item))
    except Exception as exc:  # noqa: BLE001
        log.warning("internal-first match at raise failed for %s: %s", rid, exc)
    send_approval_emails(tenant_id, item, base_url)
    return from_dynamo(item)


def list_requisitions(tenant_id: str) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_REQUISITIONS, tenant_id)]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def get_requisition(tenant_id: str, requisition_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_REQUISITIONS, tenant_id,
                                     "requisition_id", requisition_id))


def _save(item: dict):
    item["updated_at"] = now_iso()
    db.put(config.T_REQUISITIONS, to_dynamo(item))


# ── Approval ────────────────────────────────────────────────────────────────
def send_approval_emails(tenant_id: str, req: dict, base_url: str | None = None):
    base = (base_url or config.PUBLIC_API_BASE_URL).rstrip("/")
    for a in req.get("approvers", []):
        if a.get("status") != "PENDING":
            continue
        try:
            notifications.send_requisition_approval_email(
                tenant_id, req["requisition_id"], a["email"],
                approver_name=a.get("name") or "there", req=req,
                approve_url=f"{base}/ta/approve/{a['token']}",
                reject_url=f"{base}/ta/reject/{a['token']}")
            log.info("approval email sent to %s for %s", a["email"], req["requisition_id"])
        except Exception as exc:  # noqa: BLE001
            log.warning("approval email to %s failed: %s", a["email"], exc)


def decide_by_token(token: str, approve: bool, note: str = "") -> dict:
    tenant_id, rid, email = verify_approval_token(token)
    req = get_requisition(tenant_id, rid)
    if not req:
        raise ValueError("requisition not found")

    approvers = req.get("approvers", [])
    matched = False
    for a in approvers:
        if a.get("email") == email:
            matched = True
            if a.get("status") == "PENDING":
                a["status"] = "APPROVED" if approve else "REJECTED"
                a["decided_at"] = now_iso()
                a["note"] = note or None
    if not matched:
        raise ValueError("approver not on this requisition")

    # Roll up: any rejection rejects the requisition; all approvals approve it.
    if any(a["status"] == "REJECTED" for a in approvers):
        req["status"] = REJECTED
    elif approvers and all(a["status"] == "APPROVED" for a in approvers):
        req["status"] = APPROVED
        req["approved_at"] = now_iso()
    req["approvers"] = approvers
    _save(req)
    log.info("requisition %s -> %s (by %s)", rid, req["status"], email)
    # Single approval: approving the requisition also approves its (already
    # generated) JD and clears it to be posted — no separate JD approval round.
    if req["status"] == APPROVED:
        if not req.get("jd"):
            try:
                req["jd"] = _draft_jd(req)
            except Exception as exc:  # noqa: BLE001
                log.warning("JD draft on approval failed for %s: %s", rid, exc)
        req["jd_status"] = "APPROVED"
        req["post_requested"] = True
        _save(req)
    # Internal-first: mirror the approved requisition into the marketplace and run
    # matching, so internal candidates surface before the role is posted outside.
    # Best-effort and lazily imported — a marketplace hiccup must never block a
    # requisition approval.
    if req["status"] == APPROVED:
        try:
            from app.modules.marketplace import service as marketplace
            internal = marketplace.sync_requisition_opportunity(tenant_id, req)
            if internal:
                req["internal_opportunity_id"] = internal.get("opportunity_id")
                req["internal_match_count"] = internal.get("qualified", 0)
                _save(req)
        except Exception as exc:  # noqa: BLE001 — never break approval on marketplace
            log.warning("internal-first matching failed for %s: %s", rid, exc)
    return req


def _start_jd_approval(tenant_id: str, req: dict, base_url: str | None = None) -> dict:
    """AI-draft the JD from the requisition (primarily `jobs_to_be_done`) and send
    it to the approvers for approval by email. Called automatically once a
    requisition is fully approved."""
    base = (base_url or config.PUBLIC_API_BASE_URL).rstrip("/")
    req["jd"] = _draft_jd(req)
    req["jd_status"] = "PENDING_APPROVAL"
    req["post_requested"] = False
    jd_approvers = [{
        "name": a.get("name"), "email": a.get("email"),
        "token": make_jd_token(tenant_id, req["requisition_id"], a["email"]),
        "status": "PENDING", "decided_at": None,
    } for a in (req.get("approvers") or []) if a.get("email")]
    if not jd_approvers:  # fall back to hiring manager / TA responsible
        for who in (req.get("hiring_manager"), req.get("requisition_owner")):
            if who and "@" in who:
                jd_approvers.append({"name": who, "email": who,
                    "token": make_jd_token(tenant_id, req["requisition_id"], who),
                    "status": "PENDING", "decided_at": None})
    req["jd_approvers"] = jd_approvers
    _save(req)
    for a in jd_approvers:
        try:
            notifications.send_jd_approval_email(
                tenant_id, req["requisition_id"], a["email"],
                approver_name=a.get("name") or "there", req=req,
                approve_url=f"{base}/ta/jd/approve/{a['token']}",
                reject_url=f"{base}/ta/jd/reject/{a['token']}")
        except Exception as exc:  # noqa: BLE001
            log.warning("JD approval email to %s failed: %s", a.get("email"), exc)
    return req


def decide_jd_by_token(token: str, approve: bool, note: str = "") -> dict:
    """Approve/reject the AI-generated JD from an email link. All approvers must
    approve → jd_status APPROVED and the Job Posting Agent publishes."""
    tenant_id, rid, email = verify_jd_token(token)
    req = get_requisition(tenant_id, rid)
    if not req:
        raise ValueError("requisition not found")
    jd_approvers = req.get("jd_approvers") or []
    matched = False
    for a in jd_approvers:
        if a.get("email") == email:
            matched = True
            if a.get("status") == "PENDING":
                a["status"] = "APPROVED" if approve else "REJECTED"
                a["decided_at"] = now_iso()
                a["note"] = note or None
    if not matched:
        raise ValueError("approver not on this JD")
    if any(a["status"] == "REJECTED" for a in jd_approvers):
        req["jd_status"] = "REJECTED"
        req["post_requested"] = False
    elif jd_approvers and all(a["status"] == "APPROVED" for a in jd_approvers):
        req["jd_status"] = "APPROVED"
        req["post_requested"] = True   # Job Posting Agent publishes now
    req["jd_approvers"] = jd_approvers
    _save(req)
    log.info("JD %s -> %s (by %s)", rid, req.get("jd_status"), email)
    return req


# ── JD formulation (after approval, per JD template + TVD, human-approved) ───
POSTING_FIELDS = ("last_date_to_apply", "role_description", "role_responsibilities",
                  "requirements", "required_skills", "why_jazz",
                  "experience_level", "technical_domain", "jtbds", "superpowers")


def generate_jd(tenant_id: str, requisition_id: str, payload: dict) -> dict:
    """Save job details + TVD inputs (JTBDs / Superpowers) and DRAFT a Job
    Description in the JazzWorld JD-template structure using the LLM. The JD must
    be human-approved (approve_jd) before the Job Posting Agent publishes it."""
    req = get_requisition(tenant_id, requisition_id)
    if not req:
        raise ValueError("requisition not found")
    if req.get("status") != APPROVED:
        raise ValueError(f"requisition is {req.get('status','').lower()}, not approved yet")
    for f in POSTING_FIELDS:
        if f in payload and payload[f] not in (None, ""):
            req[f] = payload[f]
    req["jd"] = _draft_jd(req)
    req["jd_status"] = "DRAFT"
    req["post_requested"] = False   # awaits JD approval
    _save(req)
    return req


def regenerate_jd(tenant_id: str, requisition_id: str) -> dict:
    """Re-draft the JD with the AI and re-send it to the approvers by email."""
    req = get_requisition(tenant_id, requisition_id)
    if not req:
        raise ValueError("requisition not found")
    return _start_jd_approval(tenant_id, req)


def save_jd(tenant_id: str, requisition_id: str, jd: dict) -> dict:
    """Persist a human-edited JD (keeps it in DRAFT)."""
    req = get_requisition(tenant_id, requisition_id)
    if not req:
        raise ValueError("requisition not found")
    req["jd"] = jd or req.get("jd")
    req["jd_status"] = "DRAFT"
    _save(req)
    return req


def approve_jd(tenant_id: str, requisition_id: str) -> dict:
    """Human-in-the-loop approves the JD → the job is cleared to be posted."""
    req = get_requisition(tenant_id, requisition_id)
    if not req:
        raise ValueError("requisition not found")
    if not req.get("jd"):
        raise ValueError("no JD to approve — formulate the JD first")
    req["jd_status"] = "APPROVED"
    req["post_requested"] = True
    _save(req)
    return req


def approve_requisition(tenant_id: str, requisition_id: str) -> dict:
    """One approval for BOTH the requisition and its JD (the single Approval stage).
    Marks every approver approved, clears the JD, requests posting, and refreshes
    the internal-candidate matching against the (now final) JD."""
    req = get_requisition(tenant_id, requisition_id)
    if not req:
        raise ValueError("requisition not found")
    now = now_iso()
    for a in req.get("approvers", []):
        if a.get("status") == "PENDING":
            a["status"] = "APPROVED"
            a["decided_at"] = now
    req["status"] = APPROVED
    req["approved_at"] = now
    if not req.get("jd"):
        try:
            req["jd"] = _draft_jd(req)
        except Exception as exc:  # noqa: BLE001
            log.warning("JD draft on approve failed for %s: %s", requisition_id, exc)
    req["jd_status"] = "APPROVED"
    req["post_requested"] = True
    _save(req)
    # Refresh internal matching against the final JD.
    try:
        from app.modules.marketplace import service as marketplace
        internal = marketplace.sync_requisition_opportunity(tenant_id, req)
        if internal:
            req["internal_opportunity_id"] = internal.get("opportunity_id")
            req["internal_match_count"] = internal.get("qualified", 0)
            _save(req)
    except Exception as exc:  # noqa: BLE001
        log.warning("matching on approve failed for %s: %s", requisition_id, exc)
    return req


def _draft_jd(req: dict) -> dict:
    """LLM-draft a JD in the JazzWorld template, informed by the TVD (JTBD +
    Superpowers) framework. Falls back to a straightforward JD if the LLM fails."""
    from app.infra.llm import provider as llm
    from app.core.utils import extract_json_block

    jtbds = req.get("jtbds") or []
    supers = req.get("superpowers") or []
    prefix = (
        "You write senior job descriptions for JazzWorld (a Pakistani telecom / "
        "digital-services company) using the 'Hiring to Value' framework.\n"
        "A JOB TO BE DONE (JTBD) is a measurable business outcome (WHAT/HOW/HOW "
        "MUCH/BY WHEN + weight). A SUPERPOWER is a capability the hire must be "
        "exceptional at. Turn the requisition + any JTBDs/superpowers into a JD "
        "that follows this exact structure and voice.\n"
        "Respond ONLY with a JSON object:\n"
        '{"title": "...", "grade": "...", "location": "...", "company": "JazzWorld", '
        '"tagline": "<one bold line, e.g. Build the network that keeps Pakistan connected>", '
        '"intro": ["<2-3 paragraphs introducing the role and its impact>"], '
        '"what_you_own": ["<outcome-oriented ownership bullets, from the JTBDs>"], '
        '"success_looks_like": ["<what good looks like, from the JTBD measures>"], '
        '"strong_fit_if": ["<candidate profile bullets, from superpowers + requirements>"], '
        '"why_jazz": "<2-3 sentences of employer branding>", "apply_by": "<date or blank>"}'
    )
    volatile = (
        f"Requisition:\n"
        f"  Title: {req.get('job_title')}\n  Grade: {req.get('grade')}\n"
        f"  Division/Dept: {req.get('division')} / {req.get('department')}\n"
        f"  Location: {req.get('location')}\n  Worktype: {req.get('worktype')}\n"
        f"  Reason: {req.get('reason_for_hiring')} ({req.get('hiring_type')})\n"
        f"  *** Jobs to be done (the line manager's brief — treat this as the "
        f"PRIMARY source for what the role owns and delivers): "
        f"{req.get('jobs_to_be_done') or '(none provided)'}\n"
        f"  Role description: {req.get('role_description')}\n"
        f"  Responsibilities: {req.get('role_responsibilities')}\n"
        f"  Requirements: {req.get('requirements')}\n"
        f"  Required skills: {req.get('required_skills')}\n"
        f"  Last date to apply: {req.get('last_date_to_apply')}\n"
        f"JTBDs (Jobs to Be Done): {jtbds}\n"
        f"Superpowers: {supers}\n"
    )
    try:
        parsed = extract_json_block(llm.large(prefix, volatile, max_tokens=2500)) or {}
    except Exception as exc:  # noqa: BLE001
        log.warning("JD draft failed: %s", exc)
        parsed = {}
    if not parsed.get("title"):
        parsed = {
            "title": req.get("job_title"), "grade": req.get("grade"),
            "location": req.get("location"), "company": "JazzWorld",
            "tagline": f"Join JazzWorld as {req.get('job_title')}",
            "intro": [req.get("role_description") or req.get("jobs_to_be_done") or ""],
            "what_you_own": req.get("role_responsibilities") or [],
            "success_looks_like": [], "strong_fit_if": req.get("requirements") or [],
            "why_jazz": "JazzWorld is building Pakistan's next-generation digital platform.",
            "apply_by": req.get("last_date_to_apply") or "",
        }
    parsed.setdefault("company", "JazzWorld")
    return parsed


# ── Applicants for a posted requisition's job ───────────────────────────────


# ── Applicants for a posted requisition's job ───────────────────────────────
def applicants_for_job(tenant_id: str, job_id: str) -> list[dict]:
    rows = [from_dynamo(c) for c in db.query_index(
        config.T_CANDIDATES, "job-index", "job_id", job_id)]
    rows = [c for c in rows if c.get("tenant_id") == tenant_id]
    rows.sort(key=lambda c: c.get("created_at") or "", reverse=True)
    return rows


# ══ Resignations (PeopleHub trigger → accept → route TM/TA) ═════════════════
RES_ALERTED = "ALERTED"
RES_ACCEPTED = "ACCEPTED"
RES_ROUTED = "ROUTED"
ROUTE_TM = "TALENT_MANAGEMENT"
ROUTE_TA = "TALENT_ACQUISITION"


def make_res_token(tenant_id: str, resignation_id: str, route: str) -> str:
    payload = f"res|{tenant_id}|{resignation_id}|{route}"
    raw = f"{payload}|{_sign(payload)}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def verify_res_token(token: str) -> tuple[str, str, str]:
    try:
        pad = token + "=" * (-len(token) % 4)
        tag, tenant_id, resignation_id, route, sig = base64.urlsafe_b64decode(
            pad).decode().split("|")
        assert tag == "res"
    except Exception as exc:  # noqa: BLE001
        raise ValueError("malformed resignation token") from exc
    if not hmac.compare_digest(sig, _sign(f"res|{tenant_id}|{resignation_id}|{route}")):
        raise ValueError("bad resignation token signature")
    return tenant_id, resignation_id, route


def create_resignation_alert(tenant_id: str, payload: dict) -> dict:
    """Manual stand-in for the PeopleHub resignation webhook. Records an alert
    that shows up in the system so the flow is testable end to end."""
    rid = new_id("res")

    def _notice(v):
        v = _s(v).lower()
        return v if v in ("full", "partial", "none") else ""

    def _waiver(v):
        try:
            return max(1, min(90, int(v)))
        except (TypeError, ValueError):
            return None

    item = {
        "tenant_id": tenant_id, "resignation_id": rid,
        "employee_name": _s(payload.get("employee_name")),
        "position": _s(payload.get("position") or payload.get("designation")),
        "department": _s(payload.get("department")),
        "division": _s(payload.get("division")),
        "location": _s(payload.get("location")),
        "grade": _s(payload.get("grade")),
        "line_manager_name": _s(payload.get("line_manager_name")),
        "line_manager_email": _s(payload.get("line_manager_email")),
        "resignation_date": _s(payload.get("resignation_date")),
        "last_working_day": _s(payload.get("last_working_day")),
        "source": _s(payload.get("source")) or "PeopleHub (manual trigger)",
        "status": RES_ALERTED,
        "route": None,
        "requisition_id": None,
        "accepted_by": None, "accepted_at": None, "routed_at": None,
        "created_at": now_iso(), "updated_at": now_iso(),
        # ── Employee self-service fields (the PeopleHub-style form) ──────────
        "employee_email": _s(payload.get("employee_email")).lower(),
        "employee_number": _s(payload.get("employee_number")),
        "designation": _s(payload.get("designation") or payload.get("position")),
        "company": _s(payload.get("company")),
        "sub_department": _s(payload.get("sub_department")),
        "date_of_joining": _s(payload.get("date_of_joining")),
        "notice_period": _notice(payload.get("notice_period")),
        "notice_period_waiver_days": _waiver(payload.get("notice_period_waiver_days")),
        "retain_official_number": bool(payload.get("retain_official_number")),
        "personal_contact_number": _s(payload.get("personal_contact_number")),
        "personal_email": _s(payload.get("personal_email")).lower(),
        "home_address": _s(payload.get("home_address")),
        "submitted_by": _s(payload.get("submitted_by")).lower(),
    }
    if not item["employee_name"]:
        raise ValueError("employee_name is required")
    db.put(config.T_RESIGNATIONS, to_dynamo(item))
    return from_dynamo(item)


def my_resignations(tenant_id: str, email: str) -> list[dict]:
    """Resignations this employee submitted (by their work email)."""
    email = (email or "").strip().lower()
    rows = [r for r in list_resignations(tenant_id)
            if (r.get("submitted_by") or "") == email
            or (r.get("employee_email") or "") == email]
    return rows


def list_resignations(tenant_id: str) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_RESIGNATIONS, tenant_id)]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def get_resignation(tenant_id: str, resignation_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_RESIGNATIONS, tenant_id,
                                     "resignation_id", resignation_id))


def _save_res(item: dict):
    item["updated_at"] = now_iso()
    db.put(config.T_RESIGNATIONS, to_dynamo(item))


def accept_resignation(tenant_id: str, resignation_id: str, by: str,
                       base_url: str | None = None) -> dict:
    """HRBP/Recruiter accepts the resignation → email the Line Manager the exact
    'Resignation Accepted' template with the TM / TA decision buttons."""
    res = get_resignation(tenant_id, resignation_id)
    if not res:
        raise ValueError("resignation not found")
    res["status"] = RES_ACCEPTED
    res["accepted_by"] = by
    res["accepted_at"] = now_iso()
    _save_res(res)

    base = (base_url or config.PUBLIC_API_BASE_URL).rstrip("/")
    tm_url = f"{base}/ta/resignations/route/{make_res_token(tenant_id, resignation_id, ROUTE_TM)}"
    ta_url = f"{base}/ta/resignations/route/{make_res_token(tenant_id, resignation_id, ROUTE_TA)}"
    if res.get("line_manager_email") and "@" in res["line_manager_email"]:
        notifications.send_resignation_accepted_email(
            tenant_id, resignation_id, res["line_manager_email"],
            employee_name=res.get("employee_name"), position=res.get("position"),
            department=res.get("department"), location=res.get("location"),
            resignation_date=res.get("resignation_date"),
            last_working_day=res.get("last_working_day"),
            line_manager_name=res.get("line_manager_name") or "Line Manager",
            tm_url=tm_url, ta_url=ta_url)
    return res


def peek_resignation_token(token: str) -> dict:
    """What a TM/TA link would do, without doing it: the resignation with the
    link's route, for the confirmation page."""
    tenant_id, rid, route = verify_res_token(token)
    res = get_resignation(tenant_id, rid)
    if not res:
        raise ValueError("resignation not found")
    return {**res, "route": route}


def route_resignation_by_token(token: str) -> dict:
    """Line Manager clicked Initiate Talent Management / Talent Acquisition."""
    tenant_id, rid, route = verify_res_token(token)
    res = get_resignation(tenant_id, rid)
    if not res:
        raise ValueError("resignation not found")
    if res.get("route"):
        return res  # already decided — idempotent
    res["route"] = route
    res["status"] = RES_ROUTED
    res["routed_at"] = now_iso()
    _save_res(res)
    return res
