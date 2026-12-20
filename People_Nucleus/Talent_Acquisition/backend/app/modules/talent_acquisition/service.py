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
import re

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.infra.email import notifications
from app.modules.talent_acquisition import vacancy
from app.modules.talent_acquisition import company_intro


def _pk_today() -> str:
    """Today's date in Pakistan (UTC+5 all year), as YYYY-MM-DD."""
    from datetime import datetime, timedelta, timezone
    return datetime.now(timezone(timedelta(hours=5))).date().isoformat()


log = logging.getLogger("moxiv.ta")

PENDING = "PENDING_APPROVAL"
# A Hiring Manager raised a partial requisition; it is waiting for the division's
# HRBP to add the rest (panel, internal/external, application window) and post it.
PENDING_HRBP = "PENDING_HRBP"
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


def _competencies(raw) -> list[dict]:
    """The competency list agreed in the requisition chat (from the JazzWorld
    skills taxonomy, or typed by the user), cleaned and capped."""
    out = []
    for c in (raw if isinstance(raw, list) else [])[:25]:
        if not isinstance(c, dict) or not _s(c.get("skill")):
            continue
        try:
            level = int(c.get("level"))
            level = level if 1 <= level <= 7 else None
        except (TypeError, ValueError):
            level = None
        out.append({
            "skill": _s(c.get("skill"))[:120],
            "level": level,
            "definition": _s(c.get("definition"))[:600],
            "level_description": _s(c.get("level_description"))[:1200],
            "source": "taxonomy" if c.get("source") == "taxonomy" else "manual",
        })
    return out


def _normalize(tenant_id: str, requisition_id: str, payload: dict,
               created_at: str | None) -> dict:
    title = _s(payload.get("job_title") or payload.get("title"))
    if not title:
        raise ValueError("Job title is required")
    competencies = _competencies(payload.get("competencies"))
    role = payload.get("comp_role") or payload.get("competency_role")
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
        # The vacancy as three facts: people to hire (headcount), type of vacancy
        # and, for a replacement, the reason (see vacancy.py). The older
        # hiring_type / reason_for_hiring are derived from them.
        **vacancy.normalize(payload),
        "resignation_id": _s(payload.get("resignation_id")) or None,
        "replacement_details": _s(payload.get("replacement_details")),
        "type_of_headcount": _s(payload.get("type_of_headcount")),
        "worktype": _s(payload.get("worktype")) or "Full-time",
        "plan_date": _s(payload.get("plan_date")),
        # Free-text brief from the line manager — the PRIMARY input the AI uses
        # to write the Job Description.
        "jobs_to_be_done": _s(payload.get("jobs_to_be_done")),
        # Text of a supporting document the raiser uploaded in the requisition chat
        # (an existing JD, a hiring brief, an org note). Grounds the JD draft; the
        # stored key links back to the original file. Capped so the item stays small.
        "source_document": _s(payload.get("source_document"))[:8000],
        "source_document_key": _s(payload.get("source_document_key")),
        # JD approvers (mirrors `approvers`, populated when the JD is generated).
        "jd_approvers": [],
        # ── job-posting fields (image 2) — entered AFTER approval, then posted ──
        # One application-window field: "last date to apply" is the canonical name, and
        # the HM-stage "application_deadline" is the same thing. Either one fills both so
        # whoever raised the requisition only answers it once.
        "last_date_to_apply": _s(payload.get("last_date_to_apply") or payload.get("application_deadline")),
        "role_description": _s(payload.get("role_description")),
        "role_responsibilities": payload.get("role_responsibilities") or [],
        "requirements": payload.get("requirements") or [],
        "required_skills": payload.get("required_skills") or [c["skill"] for c in competencies],
        # Competencies for the role: pulled from the JazzWorld skills taxonomy
        # (competency_role names the taxonomy role) or given by the user when the
        # role isn't in it. They shape the JD and become the job's competencies.
        "competencies": competencies,
        "competency_role": ({k: _s(role.get(k)) for k in ("title", "grade", "division", "job_family")}
                            if isinstance(role, dict) else None),
        "competency_source": _s(payload.get("competency_source")) or ("none" if not competencies else "manual"),
        "why_jazz": _s(payload.get("why_jazz")),
        "experience_level": _s(payload.get("experience_level")),
        "technical_domain": _s(payload.get("technical_domain")),
        # JD (Job Description) built after approval per the JD template + TVD
        # (JTBD/Superpowers) framework; a human approves it before posting.
        "jtbds": payload.get("jtbds") or [],
        "superpowers": payload.get("superpowers") or [],
        # Hiring-Manager-stage fields (two-stage flow): who the hire reports to, the
        # target joining date, the desired application deadline, and — set by the
        # HRBP — whether the job is posted internally only or also externally.
        "reporting_manager": _s(payload.get("reporting_manager")),
        "target_joining_date": _s(payload.get("target_joining_date")),
        # Backward-compat alias of last_date_to_apply (see above): kept so any reader of
        # application_deadline still works now the question is merged into one.
        "application_deadline": _s(payload.get("application_deadline") or payload.get("last_date_to_apply")),
        "posting_type": (_s(payload.get("posting_type")).lower() or None),  # internal | external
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
def create_requisition(tenant_id: str, payload: dict, base_url: str | None = None,
                       stage: str = "full") -> dict:
    rid = new_id("rq")
    item = _normalize(tenant_id, rid, payload, None)
    # stage="hm": a Hiring Manager raised a partial requisition that routes to the
    # division's HRBP to complete and post (no approver chain — the HRBP is the gate).
    hm_stage = stage == "hm"
    item["approvers"] = [] if hm_stage else _approvers(payload, tenant_id, rid)
    if hm_stage:
        item["status"] = PENDING_HRBP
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
    if hm_stage:
        _route_to_hrbps(tenant_id, item, base_url)
    else:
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


def delete_requisition(tenant_id: str, rid: str) -> dict:
    """Permanently remove a requisition (e.g. a draft, a pending one, or a test
    that was never approved).

    If it was posted as a live job, the job is removed too — but a job that
    already has applicants is kept and the delete is refused with a clear message,
    so a real candidate pipeline is never silently discarded (use Close instead).
    """
    req = get_requisition(tenant_id, rid)
    if not req:
        raise ValueError("Requisition not found")
    title = req.get("job_title") or "the role"
    job_id = req.get("job_id")
    if job_id:
        from app.modules.jobs import service as jobs
        # Raises ValueError("… has N applicants. Close it instead …") if it has any.
        jobs.delete_job(tenant_id, job_id)
    db.delete(config.T_REQUISITIONS, {"tenant_id": tenant_id, "requisition_id": rid})
    return {"ok": True, "deleted": True, "requisition_id": rid, "job_title": title}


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


_EMAIL_LIST_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")


def _emails(value) -> list[str]:
    """A panel/list field (list or comma string) → deduped lowercase email list."""
    text = " ".join(str(v) for v in value) if isinstance(value, (list, tuple)) else str(value or "")
    out: list[str] = []
    for m in _EMAIL_LIST_RE.findall(text):
        e = m.lower()
        if e not in out:
            out.append(e)
    return out


def _requisition_app_url(req: dict, base_url: str | None = None) -> str | None:
    base = (base_url or config.PUBLIC_APP_BASE_URL or "").rstrip("/")
    return f"{base}/talent-acquisition/{req['requisition_id']}" if base else None


def _route_to_hrbps(tenant_id: str, req: dict, base_url: str | None = None):
    """Notify every HRBP of the requisition's division that an HM-raised requisition
    is waiting for them to complete and post."""
    division = (req.get("division") or "").strip()
    hrbps = config.HRBP_BY_DIVISION.get(division, [])
    if not hrbps:
        log.warning("no HRBP configured for division %r (requisition %s)",
                    division, req["requisition_id"])
    view_url = _requisition_app_url(req, base_url)
    for email in hrbps:
        try:
            notifications.send_requisition_to_hrbp_email(
                tenant_id, req["requisition_id"], email, req=req, view_url=view_url)
            log.info("HRBP routing email to %s for %s", email, req["requisition_id"])
        except Exception as exc:  # noqa: BLE001
            log.warning("HRBP routing email to %s failed: %s", email, exc)


def hrbp_complete(tenant_id: str, requisition_id: str, payload: dict,
                  base_url: str | None = None) -> dict:
    """The division HRBP adds what the HM didn't (interview panel, internal vs
    external, how long to accept applications) and posts the job. The HRBP's submit
    IS the gate — no separate approval round. External → the Job Posting Agent
    publishes to LinkedIn + careers; internal → the internal jobs section only."""
    from datetime import datetime as _dt, timedelta as _td, timezone as _tz
    req = get_requisition(tenant_id, requisition_id)
    if not req:
        raise ValueError("requisition not found")
    panel = _emails(payload.get("interviewers"))
    if panel:
        req["interviewers"] = panel
    posting_type = (_s(payload.get("posting_type")).lower() or req.get("posting_type") or "external")
    req["posting_type"] = "internal" if posting_type == "internal" else "external"
    if _s(payload.get("last_date_to_apply")):
        req["last_date_to_apply"] = _s(payload.get("last_date_to_apply"))
    elif payload.get("application_window_days"):
        try:
            req["last_date_to_apply"] = (
                _dt.now(_tz.utc) + _td(days=int(payload["application_window_days"]))).date().isoformat()
        except (TypeError, ValueError):
            pass
    now = now_iso()
    req["status"] = APPROVED
    req["approved_at"] = now
    req["hrbp_completed_by"] = _s(payload.get("completed_by")) or None
    req["hrbp_completed_at"] = now
    if not req.get("jd"):
        try:
            req["jd"] = _draft_jd(req)
        except Exception as exc:  # noqa: BLE001
            log.warning("JD draft on HRBP complete failed for %s: %s", requisition_id, exc)
    req["jd_status"] = "APPROVED"
    # External → the Job Posting Agent picks it up and publishes. Internal → no
    # external posting; it lives in the internal jobs section (marketplace) only.
    req["post_requested"] = req["posting_type"] == "external"
    _save(req)
    try:
        from app.modules.marketplace import service as marketplace
        marketplace.sync_requisition_opportunity(tenant_id, req)
    except Exception as exc:  # noqa: BLE001
        log.warning("marketplace sync on HRBP complete failed for %s: %s", requisition_id, exc)
    if req["posting_type"] == "internal":
        req["status"] = POSTED
        req["posted_at"] = now
        req["posted_channels"] = ["Internal"]
        _save(req)
        try:
            notifications.send_job_posted_fanout(tenant_id, req, base_url=base_url)
        except Exception as exc:  # noqa: BLE001
            log.warning("posted fan-out (internal) for %s failed: %s", requisition_id, exc)
    return req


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


# ── Sequential, role-aware approval (in-app) ─────────────────────────────────
CHANGES_REQUESTED = "CHANGES_REQUESTED"
# Roles allowed to approve even when they are not the named approver (override).
_APPROVAL_OVERRIDE_ROLES = {"super_admin", "admin"}


def current_approver(req: dict) -> dict | None:
    """Whose turn it is now, in a SEQUENTIAL chain: the first approver still
    PENDING, with everyone before them already approved. None when all have
    approved, or the chain is stopped by a rejection / return-for-changes."""
    for a in req.get("approvers", []):
        st = (a.get("status") or "PENDING").upper()
        if st == "PENDING":
            return a
        if st in ("REJECTED", "RETURNED"):
            return None
    return None


def _submitter(req: dict) -> dict:
    email = (req.get("owner_email") or req.get("requisition_owner")
             or req.get("hiring_manager") or "").strip()
    name = (email.split("@")[0].replace(".", " ").replace("_", " ").title()
            if "@" in email else email)
    return {"name": name or "Unknown", "email": email}


def approval_view(req: dict, me_email: str | None = None, me_role: str | None = None) -> dict:
    """A role-aware summary of one requisition's approval: who submitted it, the
    ordered chain, whose turn it is now, whether it is the viewer's turn, and
    what is needed next, in plain words."""
    me = (me_email or "").strip().lower()
    appr = req.get("approvers", []) or []
    cur = current_approver(req)
    status = req.get("status")
    approved = sum(1 for a in appr if (a.get("status") or "").upper() == "APPROVED")
    if status == CHANGES_REQUESTED:
        what = "Returned for changes — waiting on the requester to update and resubmit."
    elif status == APPROVED:
        what = "Approved — being posted."
    elif status == POSTED:
        what = "Posted and live."
    elif status == REJECTED:
        what = "Not approved."
    elif cur:
        what = f"Waiting on {cur.get('name') or cur.get('email')} to approve."
    else:
        what = "Awaiting approval."
    is_mine = bool(cur and me and (cur.get("email") or "").strip().lower() == me)
    can_override = (me_role or "") in _APPROVAL_OVERRIDE_ROLES
    return {
        "submitter": _submitter(req),
        "current_approver": ({"name": cur.get("name"), "email": cur.get("email")} if cur else None),
        "is_my_turn": is_mine,
        "can_approve": bool(cur and (is_mine or can_override)),
        "approved_count": approved,
        "total_approvers": len(appr),
        "what_next": what,
        "changes_note": req.get("changes_note"),
        "chain": [{"name": a.get("name"), "email": a.get("email"),
                   "status": (a.get("status") or "PENDING").upper(),
                   "note": a.get("note")} for a in appr],
    }


def _finalise_approval(tenant_id: str, req: dict) -> dict:
    """Shared 'this requisition is fully approved' steps — mark approved, ensure a
    JD, request posting and refresh internal matching."""
    req["status"] = APPROVED
    req["approved_at"] = now_iso()
    if not req.get("jd"):
        try:
            req["jd"] = _draft_jd(req)
        except Exception as exc:  # noqa: BLE001
            log.warning("JD draft on approval failed for %s: %s", req.get("requisition_id"), exc)
    req["jd_status"] = "APPROVED"
    req["post_requested"] = True
    _save(req)
    try:
        from app.modules.marketplace import service as marketplace
        internal = marketplace.sync_requisition_opportunity(tenant_id, req)
        if internal:
            req["internal_opportunity_id"] = internal.get("opportunity_id")
            req["internal_match_count"] = internal.get("qualified", 0)
            _save(req)
    except Exception as exc:  # noqa: BLE001
        log.warning("internal-first matching failed for %s: %s", req.get("requisition_id"), exc)
    return req


def _email_current_approver(tenant_id: str, req: dict, base_url: str | None = None) -> None:
    """Email ONLY the current approver (sequential), so later approvers aren't
    notified before it is their turn."""
    a = current_approver(req)
    if not a or "@" not in (a.get("email") or ""):
        return
    base = (base_url or config.PUBLIC_API_BASE_URL).rstrip("/")
    notifications.send_requisition_approval_email(
        tenant_id, req["requisition_id"], a["email"],
        approver_name=a.get("name") or "there", req=req,
        approve_url=f"{base}/ta/approve/{a['token']}",
        reject_url=f"{base}/ta/reject/{a['token']}")


def _email_return_to_submitter(tenant_id: str, req: dict, note: str) -> None:
    sub = _submitter(req)
    if "@" not in (sub.get("email") or ""):
        return
    title = req.get("job_title") or "your requisition"
    body = (f"Hello {sub.get('name') or 'there'},\n\n"
            f"Your requisition for {title} has been returned for changes.\n\n"
            + (f"Note from the approver: {note}\n\n" if note else "")
            + "Please update it and resubmit it for approval.")
    notifications.send_email(tenant_id, req.get("requisition_id"), sub["email"],
                             f"Requisition returned for changes — {title}", body)


def approve_in_app(tenant_id: str, rid: str, by_email: str, by_role: str | None = None) -> dict:
    """In-app approval. Sequential: only the current approver may approve (an
    override role may act for them). Approving advances the chain and finalises
    once the last approver has signed off."""
    req = get_requisition(tenant_id, rid)
    if not req:
        raise ValueError("requisition not found")
    cur = current_approver(req)
    if not cur:
        # No one is pending. That happens three ways, so answer each clearly
        # instead of dead-ending on "no approval pending":
        chain = req.get("approvers") or []
        if req.get("status") in (APPROVED, POSTED):
            return req  # already approved / posted — nothing to do
        if any((a.get("status") or "").upper() in ("REJECTED", "RETURNED") for a in chain):
            raise ValueError("This requisition was returned for changes. "
                             "Update it and resubmit it for approval.")
        # No approval chain at all — none named on the requisition and no default
        # approvers configured. An authorised staff member approving IS the
        # sign-off, so finalise and let the Posting Agent publish, rather than
        # refusing. (The endpoint is already staff-only and tenant-scoped.)
        return _finalise_approval(tenant_id, req)
    me = (by_email or "").strip().lower()
    is_mine = (cur.get("email") or "").strip().lower() == me
    if not is_mine and (by_role or "") not in _APPROVAL_OVERRIDE_ROLES:
        raise PermissionError("It is not your turn to approve this requisition.")
    cur["status"] = "APPROVED"
    cur["decided_at"] = now_iso()
    cur["decided_by"] = by_email
    appr = req.get("approvers", [])
    if appr and all((a.get("status") or "").upper() == "APPROVED" for a in appr):
        return _finalise_approval(tenant_id, req)
    _save(req)
    try:  # the next approver's turn — notify just them
        _email_current_approver(tenant_id, req)
    except Exception as exc:  # noqa: BLE001
        log.warning("next-approver email failed for %s: %s", rid, exc)
    return req


def return_for_changes(tenant_id: str, rid: str, by_email: str, note: str = "",
                       by_role: str | None = None) -> dict:
    """The current approver sends the requisition back to the requester to edit."""
    req = get_requisition(tenant_id, rid)
    if not req:
        raise ValueError("requisition not found")
    cur = current_approver(req)
    if not cur:
        raise ValueError("this requisition has no approval pending")
    me = (by_email or "").strip().lower()
    is_mine = (cur.get("email") or "").strip().lower() == me
    if not is_mine and (by_role or "") not in _APPROVAL_OVERRIDE_ROLES:
        raise PermissionError("Only the current approver can return this requisition.")
    cur["status"] = "RETURNED"
    cur["decided_at"] = now_iso()
    cur["note"] = note or None
    req["status"] = CHANGES_REQUESTED
    req["changes_note"] = note or None
    req["returned_by"] = by_email
    req["returned_at"] = now_iso()
    _save(req)
    try:
        _email_return_to_submitter(tenant_id, req, note)
    except Exception as exc:  # noqa: BLE001
        log.warning("return email failed for %s: %s", rid, exc)
    return req


def remind_current_approver(tenant_id: str, rid: str) -> dict:
    """Re-send the approval request to whoever's turn it is now."""
    req = get_requisition(tenant_id, rid)
    if not req:
        raise ValueError("requisition not found")
    cur = current_approver(req)
    if not cur:
        return {"reminded": False, "reason": "No approval is pending."}
    _email_current_approver(tenant_id, req)
    return {"reminded": True, "approver": cur.get("name") or cur.get("email")}


def resubmit_for_approval(tenant_id: str, rid: str) -> dict:
    """After changes, the requester re-opens the approval chain from the top."""
    req = get_requisition(tenant_id, rid)
    if not req:
        raise ValueError("requisition not found")
    for a in req.get("approvers", []):
        a["status"] = "PENDING"
        a["decided_at"] = None
        a["note"] = None
    req["status"] = PENDING
    req["changes_note"] = None
    _save(req)
    try:
        _email_current_approver(tenant_id, req)
    except Exception as exc:  # noqa: BLE001
        log.warning("resubmit email failed for %s: %s", rid, exc)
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
        '"intro": ["<1-2 paragraphs about THIS ROLE and its impact only. Do NOT '
        'describe, introduce or praise the company/JazzWorld/JazzCash/Teknosys — a '
        'fixed, approved company introduction is added automatically before this, so '
        'start straight with the role>"], '
        '"what_you_own": ["<outcome-oriented ownership bullets, from the JTBDs>"], '
        '"success_looks_like": ["<what good looks like, from the JTBD measures>"], '
        '"strong_fit_if": ["<candidate profile bullets, from superpowers + requirements>"], '
        '"why_jazz": "", "apply_by": "<date or blank>"}\n'
        "Leave why_jazz as an empty string — the approved company copy is filled in "
        "automatically; do not write employer-branding text.\n"
        "When required competencies are listed, the JD must cover every one of them in "
        "what_you_own and/or strong_fit_if, pitched at the stated proficiency level "
        "(1 = follows instructions ... 7 = sets strategy). Describe the level in words; "
        "do not print level numbers."
    )
    volatile = (
        f"Requisition:\n"
        f"  Title: {req.get('job_title')}\n  Grade: {req.get('grade')}\n"
        f"  Division/Dept: {req.get('division')} / {req.get('department')}\n"
        f"  Location: {req.get('location')}\n  Worktype: {req.get('worktype')}\n"
        f"  Vacancy: {vacancy.summary(req)}\n"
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
        f"Required competencies (JazzWorld skills framework"
        f"{' role: ' + req['competency_role']['title'] if req.get('competency_role') else ''}):\n"
        + ("".join(f"  - {c['skill']} (level {c['level'] or 'not set'})"
                   f"{': ' + c['definition'] if c.get('definition') else ''}"
                   f"{'. At this level: ' + c['level_description'] if c.get('level_description') else ''}\n"
                   for c in req.get("competencies") or []) or "  (none listed)\n")
    )
    # A document the raiser attached in the chat (an existing JD, a hiring brief):
    # give it to the model as supporting reference, below the structured fields.
    doc = req.get("source_document")
    if doc:
        volatile += (
            "\nReference document the raiser attached — use it to enrich the role's "
            "ownership, success measures and candidate profile, but keep the structure, "
            "voice and company rules above; do not copy it verbatim:\n"
            f"\"\"\"\n{doc[:8000]}\n\"\"\"\n"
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
            # Overridden below with the approved "Why JazzWorld" copy; placeholder only.
            "why_jazz": "",
            "apply_by": req.get("last_date_to_apply") or "",
        }
    # The job description must OPEN with the fixed, approved company introduction
    # (JazzWorld, or JazzCash for a JazzCash role), verbatim — never the AI's own
    # wording. Pin it as the first paragraphs of the intro, whatever the AI wrote.
    # The intro opens with the ROLE (role-specific paragraphs only); strip the fixed
    # company block if the AI echoed it. The approved company copy appears once, lower
    # down, as the "Why JazzWorld / Why JazzCash" section (why_jazz) — matching the JD
    # template.
    parsed["intro"] = company_intro.strip_intro(parsed.get("intro"), req)
    parsed["why_jazz"] = company_intro.intro_for(req)
    parsed["company"] = "JazzCash" if company_intro.is_jazzcash(req) else "JazzWorld"
    # The role's title, grade/level, location and the last date to apply are facts from
    # the requisition, not the AI's to invent or drop. Pin them so the JD always carries
    # the exact title, the level (e.g. L2) and, when set, the application deadline.
    # "last_date_to_apply"
    # and the HM-stage "application_deadline" are the same thing — either fills apply_by.
    parsed["title"] = req.get("job_title") or parsed.get("title") or ""
    parsed["grade"] = req.get("grade") or parsed.get("grade") or ""
    parsed["location"] = parsed.get("location") or req.get("location") or ""
    parsed["apply_by"] = (req.get("last_date_to_apply") or req.get("application_deadline")
                          or parsed.get("apply_by") or "")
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
# Employee self-service resignation → manager + HOD approval → exit interview.
RES_PENDING = "PENDING_APPROVAL"
RES_APPROVED = "APPROVED"
ROUTE_APPROVE = "APPROVE"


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
        # The date the resignation is tendered — defaults to the submission date
        # in Pakistan (UTC+5, no daylight saving), not the UTC date.
        "resignation_date": _s(payload.get("resignation_date")) or _pk_today(),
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


# ── Employee self-service: resignation approval (manager + HOD) → exit interview ──
def request_resignation_approval(tenant_id: str, res: dict, base_url: str | None = None) -> dict:
    """On a self-service resignation: resolve the line manager and HOD from the
    directory, mark the resignation PENDING_APPROVAL, and email both an approval
    request. Either one approving triggers the exit-interview email. Best-effort:
    a directory miss falls back to whatever manager email the form carried."""
    manager_email = (res.get("line_manager_email") or "").strip().lower()
    manager_name = res.get("line_manager_name") or "Line Manager"
    hod_email, hod_name = "", "Head of Department"
    try:
        from app.modules.integrations import org_directory as org
        who = (res.get("employee_email") or res.get("submitted_by") or "").strip().lower()
        d = org.lookup(who) or {}
        if not manager_email:
            manager_email = ((d.get("manager") or {}).get("email") or "").strip().lower()
            manager_name = (d.get("manager") or {}).get("name") or manager_name
        if d.get("hod"):
            hod_email = (d["hod"].get("email") or "").strip().lower()
            hod_name = d["hod"].get("name") or hod_name
    except Exception as exc:  # noqa: BLE001 — directory is best-effort
        log.warning("resignation approval: directory lookup failed: %s", exc)

    res["manager_email"] = manager_email
    res["hod_email"] = hod_email
    res["status"] = RES_PENDING
    _save_res(res)

    base = (base_url or config.PUBLIC_API_BASE_URL).rstrip("/")
    approve_url = (f"{base}/ta/resignations/approve/"
                   f"{make_res_token(tenant_id, res['resignation_id'], ROUTE_APPROVE)}")
    recipients = []
    for email, name in ((manager_email, manager_name), (hod_email, hod_name)):
        if email and "@" in email and email not in [r[0] for r in recipients]:
            recipients.append((email, name))
    for email, name in recipients:
        try:
            notifications.send_resignation_approval_email(
                tenant_id, res["resignation_id"], email, approver_name=name, res=res,
                approve_url=approve_url)
        except Exception as exc:  # noqa: BLE001 — one bad address must not fail submit
            log.warning("resignation approval email to %s failed: %s", email, exc)
    res["_approvers_notified"] = [e for e, _ in recipients]
    return res


def approve_resignation_by_token(token: str, approver_email: str | None = None) -> dict:
    """Manager/HOD clicked Approve in their email → mark APPROVED and email the
    employee their exit-interview instructions. Idempotent."""
    tenant_id, rid, route = verify_res_token(token)
    if route != ROUTE_APPROVE:
        raise ValueError("this link is not a resignation approval link")
    res = get_resignation(tenant_id, rid)
    if not res:
        raise ValueError("resignation not found")
    if res.get("status") == RES_APPROVED:
        return res  # already approved — idempotent, no duplicate email
    res["status"] = RES_APPROVED
    res["approved_at"] = now_iso()
    res["approved_by"] = approver_email or "Line Manager / HOD (email approval)"
    _save_res(res)

    to = (res.get("employee_email") or res.get("submitted_by") or "").strip().lower()
    if to and "@" in to:
        try:
            notifications.send_exit_interview_email(
                tenant_id, rid, to, employee_name=res.get("employee_name") or "there",
                jazzmin_url=config.JAZZMIN_EXIT_URL)
        except Exception as exc:  # noqa: BLE001
            log.warning("exit-interview email to %s failed: %s", to, exc)
    return res
