"""
Culture Quotient integration.

Flow (owned from this system):
  1. A candidate reaches the Culture Quotient stage on the pipeline.
  2. HR SCHEDULES the assessment here (a date/time). We enrol the candidate in
     Culture Quotient (HR API, when configured) and EMAIL them the invite — sent
     as the Culture Quotient mailbox over Microsoft Graph.
  3. The candidate signs in at the Culture Quotient portal with their email and
     takes the assessment.
  4. We FETCH the generated cultural profile back from the Culture Quotient HR
     API and store it on the candidate, shown in the Culture Fit tab.

The Graph email is real once CQ_GRAPH_CLIENT_SECRET is set. The HR-API calls
(enrol + fetch report) are real once CQ_API_BASE + CQ_API_KEY are set; until then
they are skipped and reported as "not configured" — the email still goes out.
"""
import logging
from datetime import datetime, timezone, timedelta

import jwt
import requests

from app.core import config
from app.db import facade as db
from app.infra.email import mailer
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.cq")

PKT = timezone(timedelta(hours=5))  # Pakistan Standard Time


# ── datetime helpers ─────────────────────────────────────────────────────────
def _fmt_when(scheduled_at: str | None) -> str:
    """'Tuesday, September 15, 2026 at 2:48 PM (PKT)' from an ISO string."""
    if not scheduled_at:
        return "at your earliest convenience"
    try:
        s = scheduled_at.replace("Z", "+00:00")
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=PKT)
        dt = dt.astimezone(PKT)
        return dt.strftime("%A, %B %-d, %Y at %-I:%M %p (PKT)")
    except Exception:  # noqa: BLE001
        return str(scheduled_at)


# ── the invite email (matches the approved Culture Quotient template) ────────
def _invite_html(name: str, when_text: str, portal_url: str, extra: str = "") -> str:
    extra_block = (f'<p style="margin:0 0 16px">{extra}</p>' if extra.strip() else "")
    return f"""\
<div style="background:#f1f0f4;padding:28px 12px;font:15px/1.6 -apple-system,Segoe UI,Roboto,system-ui,sans-serif;color:#20122a">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 8px 30px -12px rgba(40,20,50,.25)">
    <div style="background:linear-gradient(120deg,#7a1f7a,#4a1d5e);padding:22px 28px">
      <span style="color:#fff;font-size:18px;font-weight:700;letter-spacing:.2px">JazzWorld Culture-Quotient</span>
    </div>
    <div style="padding:26px 28px">
      <p style="margin:0 0 16px">Hi {name},</p>
      <p style="margin:0 0 16px">
        You've been invited to complete the <b>JazzWorld Culture-Quotient assessment</b> as part of
        your application. You can take it <b>{when_text}</b>. Please make sure you have a quiet
        ~20 minutes and a stable internet connection.
      </p>
      {extra_block}
      <div style="text-align:center;margin:26px 0 20px">
        <a href="{portal_url}" style="display:inline-block;background:#4a1d5e;color:#fff;text-decoration:none;
           padding:13px 26px;border-radius:9px;font-weight:600;font-size:15px">Start the assessment</a>
      </div>
      <p style="margin:0 0 6px;color:#6a6270;font-size:13px">Or paste this link into your browser:</p>
      <p style="margin:0 0 18px"><a href="{portal_url}" style="color:#7a1f7a;word-break:break-all">{portal_url}</a></p>
      <p style="margin:0;color:#6a6270;font-size:13px">Sign in with <b>this email address</b> to begin.</p>
    </div>
    <div style="border-top:1px solid #ececf1;padding:16px 28px">
      <p style="margin:0;color:#9a93a3;font-size:12px">JazzWorld Talent Team · Please do not reply to this automated message.</p>
    </div>
  </div>
</div>"""


# ── Culture Quotient HR API (enrol + report) ─────────────────────────────────
def api_configured() -> bool:
    return bool(config.CQ_API_BASE and config.CQ_API_KEY)


def _headers() -> dict:
    # CQ accepts either header; X-CQ-Api-Key is the one they document first.
    return {"X-CQ-Api-Key": config.CQ_API_KEY, "Content-Type": "application/json"}


def _enrol(cand: dict, role: str, scheduled_at: str | None) -> dict:
    """Create the candidate in Culture Quotient and take their invite link.

    POST /api/hr/candidates, not the scheduling campaign: campaigns take
    Workable applicant ids, and our candidates arrive from the careers site
    with no Workable record. This endpoint takes name/email/role and hands
    back a tokenised link.

    sendEmail=false because Nucleus owns the invite — CQ would otherwise send
    its own, and the candidate would get two. CQ still emails the one-time
    sign-in code when they open the link; that is the authentication step and
    is not ours to send.

    Best-effort: a failure here does not stop the invite email going out.
    """
    if not api_configured():
        return {"enrolled": False, "reason": "cq_api_not_configured"}
    payload = {
        "name": cand.get("name"),
        "email": cand.get("email"),
        "role": role or "",
        "sendEmail": False,
    }
    try:
        r = requests.post(f"{config.CQ_API_BASE}/api/hr/candidates",
                          headers=_headers(), json=payload, timeout=25)
        if r.status_code >= 300:
            log.warning("CQ enrol failed %s: %s", r.status_code, r.text[:200])
            return {"enrolled": False, "reason": f"http_{r.status_code}"}
        data = r.json() if r.content else {}
        return {
            "enrolled": True,
            "response": data,
            "cq_id": str(data.get("candidateId") or ""),
            "invite_url": str(data.get("inviteUrl") or ""),
            "invite_token": str(data.get("inviteToken") or ""),
        }
    except Exception as exc:  # noqa: BLE001
        log.warning("CQ enrol error: %s", exc)
        return {"enrolled": False, "reason": str(exc)[:120]}


def _find_cq_id(email: str) -> str | None:
    """Look a candidate up by email. view=manage is the only shape that lists
    everyone — the default returns completed assessments only."""
    if not email:
        return None
    try:
        r = requests.get(f"{config.CQ_API_BASE}/api/hr/candidates",
                         params={"view": "manage"}, headers=_headers(), timeout=25)
        if r.status_code >= 300:
            return None
        rows = r.json()
        rows = rows.get("candidates", rows) if isinstance(rows, dict) else rows
        for c in rows or []:
            if str(c.get("email", "")).lower() == email.lower():
                return str(c.get("candidateId") or c.get("id") or "")
    except Exception as exc:  # noqa: BLE001
        log.warning("CQ candidate lookup error: %s", exc)
    return None


# ── result policy ────────────────────────────────────────────────────────────
# CQ never rejects anyone: its `proceed` and `recommendation` fields are
# hardcoded and retired. The gate is ours. Scores run 33–100, not 0–100 —
# partial credit means the weakest possible sitting still returns 33.
CQ_SCORE_FLOOR = 33
HOLD_BELOW = 60  # "Limited alignment"


def _score_of(report: dict) -> float | None:
    """The headline score, whether the report came from the webhook (report.score)
    or straight off the HR API (totalScore)."""
    for key in ("score", "totalScore", "total_score"):
        v = (report or {}).get(key)
        if isinstance(v, (int, float)):
            return float(v)
    return None


def _verdict(report: dict) -> dict:
    """Our decision on a CQ result. Auto-hold below 60 so a weak cultural fit
    cannot quietly advance while nobody is looking at the tab."""
    score = _score_of(report)
    band = str((report or {}).get("band") or "")
    if score is None:
        return {"cq_verdict": "", "cq_hold": False}
    hold = score < HOLD_BELOW or band.lower().startswith("limited")
    return {
        "cq_score": score,
        "cq_band": band,
        "cq_verdict": "HOLD" if hold else "PROCEED",
        "cq_hold": hold,
    }


# ── public actions ───────────────────────────────────────────────────────────
def _cand(tenant_id: str, candidate_id: str) -> dict:
    c = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id", candidate_id))
    if not c:
        raise ValueError("Candidate not found")
    return c


def _patch(tenant_id: str, candidate_id: str, patch: dict) -> None:
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
    db.update(config.T_CANDIDATES,
              {"tenant_id": tenant_id, "candidate_id": candidate_id},
              expr,
              {f":{k}": to_dynamo(v) for k, v in patch.items()},
              names={f"#{k}": k for k in patch})


# ── same-domain redirect for the invite email ───────────────────────────────
# The email links to our own host (/public/cq/go/<token>), which 302-redirects
# to the assessment portal. A link on the SENDER's own domain is not flagged as
# a mismatched/suspicious link the way the raw culture-quotient.jazzworld.com.pk
# URL is — so the invite reaches the inbox, exactly like the Moxiv invite does.
_GO_VALID_DAYS = 30


def go_token(tenant_id: str, candidate_id: str) -> str:
    return jwt.encode(
        {"typ": "cq_invite", "tenant_id": tenant_id, "candidate_id": candidate_id,
         "exp": datetime.now(timezone.utc) + timedelta(days=_GO_VALID_DAYS)},
        config.SECRET_KEY, algorithm=config.ALGORITHM)


def read_go_token(token: str) -> dict:
    try:
        claims = jwt.decode(token, config.SECRET_KEY, algorithms=[config.ALGORITHM])
    except Exception:  # noqa: BLE001
        raise ValueError("This assessment link is no longer valid.") from None
    if claims.get("typ") != "cq_invite":
        raise ValueError("This assessment link is no longer valid.")
    return claims


def portal_url_for(tenant_id: str, candidate_id: str) -> str:
    """Where /public/cq/go sends the candidate: their own tokenised portal link
    (saved when the invite was scheduled), or the generic portal as a fallback."""
    cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id", candidate_id)) or {}
    return cand.get("cq_portal_url") or config.CQ_PORTAL_URL


def _go_link(tenant_id: str, candidate_id: str) -> str:
    base = (config.PUBLIC_API_BASE_URL or "").rstrip("/")
    return f"{base}/public/cq/go/{go_token(tenant_id, candidate_id)}"


def schedule(tenant_id: str, candidate_id: str, scheduled_at: str | None,
             role: str = "", message: str = "", by: str = "recruiter") -> dict:
    """Enrol (if the HR API is configured) and email the assessment invite."""
    cand = _cand(tenant_id, candidate_id)
    email = cand.get("email") or cand.get("account_email")
    name = (cand.get("name") or "there").split(" ")[0]
    if not email or "@" not in email:
        raise ValueError("This candidate has no email address to invite.")

    enrol = _enrol(cand, role or cand.get("job_id", ""), scheduled_at)
    when_text = _fmt_when(scheduled_at)
    # The tokenised link admits careers-site candidates; the generic portal
    # would bounce them, so only fall back to it if enrolment failed.
    link = enrol.get("invite_url") or config.CQ_PORTAL_URL
    # The email links to our OWN domain (a redirect), not straight to the CQ
    # portal: a link on a different domain than the sender is commonly dropped as
    # suspicious (which is why this invite wasn't arriving while Moxiv's — a
    # same-domain link — was). cq_portal_url (saved below) is the redirect target.
    html = _invite_html(name, when_text, _go_link(tenant_id, candidate_id), message)

    email_status = "SENT"
    email_detail = ""
    try:
        mailer.send_html(email, "Your JazzWorld Culture-Quotient assessment", html,
                         sender=config.CQ_GRAPH_SENDER)
    except Exception as exc:  # noqa: BLE001
        email_status = "NOT_CONFIGURED" if "not configured" in str(exc) else "FAILED"
        email_detail = str(exc)[:200]
        log.warning("CQ invite email to %s: %s", email, exc)

    patch = {
        "pipeline_stage": "CULTURE_QUOTIENT",
        "cq_status": "INVITED",
        "cq_scheduled_at": scheduled_at or "",
        "cq_invited_at": now_iso(),
        "cq_invited_by": by,
        "cq_email_status": email_status,
        "cq_email_detail": email_detail,
        "cq_portal_url": link,
        "cq_enrolled": bool(enrol.get("enrolled")),
    }
    if enrol.get("cq_id"):
        patch["cq_external_id"] = enrol["cq_id"]
    if enrol.get("invite_token"):
        patch["cq_invite_token"] = enrol["invite_token"]
    _patch(tenant_id, candidate_id, patch)

    return {
        "status": "invited",
        "email_status": email_status,
        "email_detail": email_detail,
        "enrolled": bool(enrol.get("enrolled")),
        "enrol_error": "" if enrol.get("enrolled") else str(enrol.get("reason") or ""),
        "invite_url": link,
        "scheduled_at": scheduled_at,
        "when_text": when_text,
        "sent_to": email,
    }


def find_candidate_id(tenant_id: str, external_ref: str = "", email: str = "") -> str | None:
    """Resolve our candidate from what Culture Quotient sends in the webhook.

    Email first: CQ's `external_ref` is the WORKABLE application id, not our
    candidate_id, so it only matches for candidates that came through Workable.
    The address is the one they authenticated with, which is the address we
    enrolled them under.
    """
    if email:
        for c in (from_dynamo(x) for x in db.tenant_query(config.T_CANDIDATES, tenant_id)):
            if str(c.get("email", "")).lower() == email.lower():
                return c["candidate_id"]
    if external_ref:
        for c in (from_dynamo(x) for x in db.tenant_query(config.T_CANDIDATES, tenant_id)):
            if external_ref in (c.get("candidate_id"), c.get("workable_id"),
                                c.get("cq_external_id")):
                return c["candidate_id"]
    return None


def enqueue_report(tenant_id: str, payload: dict) -> dict:
    """Accept-fast: durably queue an inbound Culture Quotient report and return
    immediately. The CQ inbox worker drains it onto the candidate. This is what
    lets a burst of thousands land without dropping any or blocking the request."""
    inbox_id = new_id("cqin")
    db.put(config.T_CQ_INBOX, to_dynamo({
        "tenant_id": tenant_id,
        "inbox_id": inbox_id,
        "status": "PENDING",
        "attempts": 0,
        "email": str(payload.get("email") or ""),
        "external_ref": str(payload.get("external_ref") or ""),
        "report": payload.get("report") or {},
        "received_at": now_iso(),
        "last_error": "",
    }))
    return {"status": "queued", "inbox_id": inbox_id}


def store_report(tenant_id: str, candidate_id: str, report: dict, source: str = "webhook") -> dict:
    """Store a Culture Quotient profile that arrived automatically (webhook)."""
    _cand(tenant_id, candidate_id)
    report = report if isinstance(report, dict) else {"raw": report}
    patch = {
        "cq_status": "COMPLETED",
        "cq_report": report,
        "cq_result_source": source,
        "cq_fetched_at": now_iso(),
        **_verdict(report),
    }
    _patch(tenant_id, candidate_id, patch)
    log.info("CQ report stored for %s via %s (%s)",
             candidate_id, source, patch.get("cq_verdict") or "no score")
    nxt = _advance_on_result(tenant_id, candidate_id, patch)
    return {"status": "completed", "candidate_id": candidate_id,
            "verdict": patch.get("cq_verdict", ""), "hold": patch.get("cq_hold", False), "next": nxt}


def record_result(tenant_id: str, candidate_id: str, report: dict, by: str = "recruiter") -> dict:
    """Store a Culture Quotient profile entered by HR (used when there is no HR
    API to pull from — the recruiter records the result from the CQ portal)."""
    cand = _cand(tenant_id, candidate_id)  # ensure it exists
    report = {k: v for k, v in (report or {}).items() if v not in (None, "")}
    if not report:
        raise ValueError("Nothing to record — add at least a score, band or summary.")
    # VAPT-004: a Culture Quotient score is a 0–100 percentage — reject anything
    # out of range (5000 etc.) rather than storing a fabricated value.
    if "score" in report:
        try:
            score = float(report["score"])
        except (TypeError, ValueError):
            raise ValueError("Score must be a number between 0 and 100")
        if not 0 <= score <= 100:
            raise ValueError("Score must be between 0 and 100")
        report["score"] = score
    # VAPT-004: only accept a result for a candidate actually in the Culture
    # Quotient stage, so results can't be injected onto arbitrary candidates.
    from app.modules.talent_acquisition import pipeline
    if pipeline.derive_stage(cand) != "CULTURE_QUOTIENT":
        raise ValueError("Candidate is not in the Culture Quotient stage")
    patch = {
        "cq_status": "COMPLETED",
        "cq_report": report,
        "cq_result_source": "manual",
        "cq_fetched_at": now_iso(),
        "cq_recorded_by": by,
        **_verdict(report),
    }
    _patch(tenant_id, candidate_id, patch)
    return {"status": "completed", "report": report,
            "next": _advance_on_result(tenant_id, candidate_id, patch)}


def _advance_on_result(tenant_id: str, candidate_id: str, patch: dict) -> str:
    """A PROCEED result moves the candidate on to the Panel Interview (flow.py).
    No score yet means no decision, so nothing moves."""
    if not patch.get("cq_verdict"):
        return "no score yet"
    from app.modules.talent_acquisition import flow
    return flow.after_cq_result(tenant_id, candidate_id, proceed=not patch.get("cq_hold"))


def fetch_report(tenant_id: str, candidate_id: str) -> dict:
    """Pull the candidate's cultural profile back from Culture Quotient."""
    cand = _cand(tenant_id, candidate_id)
    if not api_configured():
        return {"status": "not_configured",
                "detail": "Set CQ_API_BASE and CQ_API_KEY to fetch reports from Culture Quotient."}

    cid = cand.get("cq_external_id") or _find_cq_id(cand.get("email", ""))
    if not cid:
        return {"status": "not_found", "detail": "No matching candidate in Culture Quotient yet."}

    try:
        r = requests.get(f"{config.CQ_API_BASE}/api/hr/candidates/{cid}/report",
                         headers=_headers(), timeout=30)
        if r.status_code == 404 or r.status_code == 425:
            return {"status": "pending", "detail": "The candidate has not completed the assessment yet."}
        if r.status_code >= 300:
            return {"status": "error", "detail": f"CQ report HTTP {r.status_code}"}
        report = r.json() if r.content else {}
    except Exception as exc:  # noqa: BLE001
        log.warning("CQ report fetch error: %s", exc)
        return {"status": "error", "detail": str(exc)[:160]}

    # Optional richer pieces — never fatal.
    for extra, path in (("jd_fit", "jd-fit"), ("star", "star")):
        try:
            rr = requests.get(f"{config.CQ_API_BASE}/api/hr/candidates/{cid}/{path}",
                              headers=_headers(), timeout=20)
            if rr.status_code < 300 and rr.content:
                report[extra] = rr.json()
        except Exception:  # noqa: BLE001
            pass

    _patch(tenant_id, candidate_id, {
        "cq_status": "COMPLETED",
        "cq_report": report,
        "cq_result_source": "api",
        "cq_fetched_at": now_iso(),
        "cq_external_id": cid,
        **_verdict(report),
    })
    return {"status": "completed", "report": report, **_verdict(report)}
