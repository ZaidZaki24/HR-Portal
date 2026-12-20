"""
Moxiv AI interview integration.

Nucleus is the front door: it already holds the CV, the parsed profile and the
candidate's CNIC, so Moxiv never asks for any of it. We create the interview
ahead of time, email our own invite, and pull the result back — the same shape
as the Culture Quotient integration next door.

Two details drive the design.

The invite link. Moxiv's candidate session lasts hours, so a token minted when
we schedule would be dead before the candidate opened the email. Instead the
email carries OUR permanent link; when they click it we mint a fresh Moxiv
invite and redirect. Links never rot, and revoking access stays ours.

Identity. The Moxiv link alone is not a session: the candidate must also enter
the CNIC we registered. Neither half is sufficient, which matters because a
CNIC is a national identifier, not a secret — the same reason /auth/dev-login
was removed from this codebase.
"""
import logging
from datetime import datetime, timedelta, timezone

import jwt
import requests

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, from_dynamo, to_dynamo
from app.infra.email import mailer
from app.modules.candidates import resume as resume_mod

log = logging.getLogger("moxiv.ai_interview")

TIMEOUT = 30
SLOW_TIMEOUT = 90
INVITE_VALID_DAYS = 30  # our link; Moxiv's own is minted per click


class MoxivError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def configured() -> bool:
    return bool(config.MOXIV_API_BASE and config.MOXIV_API_KEY)


def _headers() -> dict:
    return {"X-Moxiv-Api-Key": config.MOXIV_API_KEY,
            "Content-Type": "application/json"}


def call(method: str, path: str, *, params: dict | None = None,
         json_body: dict | None = None, timeout: int = TIMEOUT):
    if not configured():
        raise MoxivError(503, "The AI interview system is not configured on this server.")
    from app.core import netguard
    try:
        path = netguard.check_path(path)   # ids from the request are in it
    except netguard.BlockedUrl:
        raise MoxivError(400, "Invalid id.") from None
    url = f"{config.MOXIV_API_BASE.rstrip('/')}{path}"
    try:
        r = requests.request(method, url, headers=_headers(), params=params,
                             json=json_body, timeout=timeout,
                             verify=config.MOXIV_VERIFY_TLS)
    except requests.Timeout:
        raise MoxivError(504, "Moxiv did not respond in time.") from None
    except Exception as exc:  # noqa: BLE001
        log.warning("Moxiv %s %s failed: %s", method, path, exc)
        raise MoxivError(502, "Could not reach Moxiv.") from None

    if r.status_code >= 300:
        detail = ""
        try:
            body = r.json()
            detail = str(body.get("detail") or body.get("error") or "")[:300]
        except Exception:  # noqa: BLE001
            detail = (r.text or "")[:300]
        raise MoxivError(r.status_code, detail or f"Moxiv returned {r.status_code}")
    return r.json() if r.content else {}


# ── roles: one Moxiv role per Nucleus job ────────────────────────────────────
def ensure_role(tenant_id: str, job: dict) -> str:
    """Return the Moxiv role id for this job, creating it on first use.

    cv_based is false: the job's own skills define the rubric — one competency
    per skill — and the profile we send tailors the questions to the person.
    cv_based true is for interviews with no job behind them.
    """
    existing = str(job.get("moxiv_role_id") or "")
    if existing:
        return existing

    created = call("POST", "/api/admin/roles", json_body=_role_body(job))
    role_id = str(created.get("role_id") or created.get("id") or "")
    if not role_id:
        raise MoxivError(502, "Moxiv created the role but returned no role_id.")

    db.update(config.T_JOBS, {"tenant_id": tenant_id, "job_id": job["job_id"]},
              "SET moxiv_role_id = :r", {":r": role_id})
    log.info("mapped job %s -> moxiv role %s", job.get("job_id"), role_id)
    return role_id


def _role_body(job: dict, active: bool = True) -> dict:
    """A Nucleus job as a Moxiv role.

    required_skills IS the rubric — one competency per skill, ten at most — so
    the list is trimmed rather than sent whole. cv_based stays false: the job
    defines the role, and the profile we send tailors the questions.
    """
    skills = job.get("required_skills") or job.get("skills") or []
    return {
        "title": job.get("title") or "Role",
        "department": job.get("department") or "",
        "experience_level": job.get("grade_level") or job.get("experience_level") or "",
        "description": (job.get("description") or "")[:4000],
        "required_skills": [str(s) for s in skills][:10],
        "total_questions": 10,
        "language": "en-US",
        "cv_based": False,
        "is_active": bool(active),
    }


def sync_role(tenant_id: str, job: dict, active: bool = True) -> str:
    """Push a job's current shape to its Moxiv role, creating it if needed.

    Best-effort by design: a job must still open, save or close when Moxiv is
    down. The next schedule call creates the role if this never landed.
    """
    role_id = str(job.get("moxiv_role_id") or "")
    try:
        if role_id:
            call("PUT", f"/api/admin/roles/{role_id}", json_body=_role_body(job, active))
            return role_id
        return ensure_role(tenant_id, job)
    except MoxivError as exc:
        log.warning("Moxiv role sync for %s failed: %s", job.get("job_id"), exc.detail)
        return role_id


# ── profile: ours, in their shape ────────────────────────────────────────────
_PROFILE_KEYS = ("skills", "education", "certifications", "achievements",
                 "projects", "risk_flags", "technical_domain",
                 "employment_gaps", "job_hopping")


def _profile_for(tenant_id: str, cand: dict) -> tuple[dict, str]:
    """The parsed profile and the CV text behind it.

    Moxiv cross-checks the profile against the text and drops anything the CV
    does not support, so both are sent: the profile saves them a model call,
    the text keeps it honest.
    """
    profile, cv_text = {}, ""
    stored = from_dynamo(db.tenant_get(config.T_PROFILES, tenant_id,
                                       "candidate_id", cand["candidate_id"])) or {}
    for k in _PROFILE_KEYS:
        if stored.get(k) not in (None, "", []):
            profile[k] = stored[k]
    if stored.get("experience_years") is not None:
        profile["experience_years"] = stored["experience_years"]

    profile["name"] = cand.get("name") or ""
    profile["email"] = cand.get("email") or ""
    profile["phone"] = cand.get("phone") or ""
    if cand.get("headline"):
        profile["current_title"] = cand["headline"]

    key = cand.get("resume_key") or stored.get("cv_key") or ""
    if key:
        try:
            cv_text = resume_mod.extract_text(key) or ""
        except Exception as exc:  # noqa: BLE001 — a missing CV must not block the interview
            log.warning("Moxiv: CV text unavailable for %s: %s",
                        cand.get("candidate_id"), exc)
    return profile, cv_text


# ── our permanent invite link ────────────────────────────────────────────────
def invite_token(tenant_id: str, candidate_id: str) -> str:
    return jwt.encode(
        {"typ": "moxiv_invite", "tenant_id": tenant_id, "candidate_id": candidate_id,
         "exp": datetime.now(timezone.utc) + timedelta(days=INVITE_VALID_DAYS)},
        config.SECRET_KEY, algorithm=config.ALGORITHM)


def read_invite_token(token: str) -> dict:
    try:
        claims = jwt.decode(token, config.SECRET_KEY, algorithms=[config.ALGORITHM])
    except Exception:  # noqa: BLE001
        raise MoxivError(401, "This interview link is no longer valid.") from None
    if claims.get("typ") != "moxiv_invite":
        raise MoxivError(401, "This interview link is no longer valid.")
    return claims


def live_interview_url(tenant_id: str, candidate_id: str) -> str:
    """Mint a fresh Moxiv invite for a candidate about to start.

    Called when they click our link, not when we schedule — Moxiv's invite is
    good for 72 hours and the candidate may open the email days later.
    """
    cand = _cand(tenant_id, candidate_id)
    iid = str(cand.get("moxiv_interview_id") or "")
    if not iid:
        raise MoxivError(409, "No AI interview has been scheduled for this candidate.")
    res = call("POST", f"/api/admin/interviews/{iid}/invite", json_body={})
    url = str(res.get("link_url") or "")
    if not url:
        raise MoxivError(502, "Moxiv returned no interview link.")
    return url


# ── scheduling ───────────────────────────────────────────────────────────────
def _cand(tenant_id: str, candidate_id: str) -> dict:
    c = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id,
                                  "candidate_id", candidate_id))
    if not c:
        raise ValueError("Candidate not found")
    return c


def _patch(tenant_id: str, candidate_id: str, patch: dict) -> None:
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
    db.update(config.T_CANDIDATES, {"tenant_id": tenant_id, "candidate_id": candidate_id},
              expr, {f":{k}": to_dynamo(v) for k, v in patch.items()},
              names={f"#{k}": k for k in patch})


def _invite_html(name: str, link: str, role_title: str, message: str = "") -> str:
    extra = f'<p style="margin:0 0 16px">{message}</p>' if message.strip() else ""
    return f"""\
<div style="background:#f1f0f4;padding:28px 12px;font:15px/1.6 -apple-system,Segoe UI,Roboto,system-ui,sans-serif;color:#20122a">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 8px 30px -12px rgba(40,20,50,.25)">
    <div style="background:linear-gradient(120deg,#7a1f7a,#4a1d5e);padding:22px 28px">
      <span style="color:#fff;font-size:18px;font-weight:700;letter-spacing:.2px">JazzWorld — AI Interview</span>
    </div>
    <div style="padding:26px 28px">
      <p style="margin:0 0 16px">Hi {name},</p>
      <p style="margin:0 0 16px">
        You've been invited to an <b>AI interview</b> for <b>{role_title}</b>. It takes
        about 30 minutes. Please use a laptop with a working camera and microphone,
        in a quiet room with a stable internet connection.
      </p>
      {extra}
      <div style="text-align:center;margin:26px 0 20px">
        <a href="{link}" style="display:inline-block;background:#4a1d5e;color:#fff;text-decoration:none;
           padding:13px 26px;border-radius:9px;font-weight:600;font-size:15px">Start your interview</a>
      </div>
      <p style="margin:0 0 6px;color:#6a6270;font-size:13px">Or paste this link into your browser:</p>
      <p style="margin:0 0 18px"><a href="{link}" style="color:#7a1f7a;word-break:break-all">{link}</a></p>
      <p style="margin:0;color:#6a6270;font-size:13px">
        You'll be asked for your <b>CNIC</b> to confirm it's you. Use the same number you applied with.
      </p>
    </div>
    <div style="border-top:1px solid #ececf1;padding:16px 28px">
      <p style="margin:0;color:#9a93a3;font-size:12px">JazzWorld Talent Team · Please do not reply to this automated message.</p>
    </div>
  </div>
</div>"""


def schedule(tenant_id: str, candidate_id: str, message: str = "",
             by: str = "recruiter", send_email: bool = True) -> dict:
    """Register the interview in Moxiv and email our invite.

    external_ref is our candidate_id: Moxiv returns it on every result, so
    matching is exact rather than by email as it is with Culture Quotient.
    Re-sending the same ref while the interview is open is a no-op their side,
    which makes this safe to retry.
    """
    from app.modules.jobs import service as jobs_mod

    cand = _cand(tenant_id, candidate_id)
    email = cand.get("email") or cand.get("account_email") or ""
    cnic = str(cand.get("cnic") or "").strip()
    if not cnic:
        raise ValueError("This candidate has no CNIC on file — Moxiv needs it to let them in.")
    if send_email and "@" not in email:
        raise ValueError("This candidate has no email address to invite.")

    job = jobs_mod.get_job(tenant_id, cand.get("job_id", "")) or {}
    role_id = ensure_role(tenant_id, job)
    profile, cv_text = _profile_for(tenant_id, cand)

    body = {
        "role_id": role_id,
        "cnic": cnic,
        "name": cand.get("name") or "",
        "email": email,
        "phone": cand.get("phone") or "",
        "profile": profile,
        "cv_text": cv_text[:120000],
        "external_ref": candidate_id,
    }
    try:
        created = call("POST", "/api/admin/interviews/scheduled", json_body=body, timeout=SLOW_TIMEOUT)
    except MoxivError as exc:
        # The role this job was mapped to has been deleted in Moxiv: map the
        # job to a fresh role and try once more, rather than failing forever.
        if exc.status != 404 or "role" not in str(exc.detail).lower():
            raise
        log.warning("Moxiv role %s for job %s is gone; recreating it", role_id, job.get("job_id"))
        job = {**job, "moxiv_role_id": ""}
        role_id = body["role_id"] = ensure_role(tenant_id, job)
        created = call("POST", "/api/admin/interviews/scheduled", json_body=body, timeout=SLOW_TIMEOUT)

    iid = str(created.get("interview_id") or "")
    link = (f"{config.PUBLIC_API_BASE_URL.rstrip('/')}"
            f"/public/interview/go/{invite_token(tenant_id, candidate_id)}")

    email_status, email_detail = "SKIPPED", ""
    if send_email:
        email_status = "SENT"
        try:
            mailer.send_html(email, f"Your AI interview for {job.get('title', 'the role')}",
                             _invite_html((cand.get("name") or "there").split(" ")[0],
                                          link, job.get("title", "the role"), message))
        except Exception as exc:  # noqa: BLE001
            email_status = "NOT_CONFIGURED" if "not configured" in str(exc) else "FAILED"
            email_detail = str(exc)[:200]
            log.warning("Moxiv invite email to %s: %s", email, exc)

    _patch(tenant_id, candidate_id, {
        "moxiv_interview_id": iid,
        "moxiv_status": "SCHEDULED",
        "moxiv_role_id": role_id,
        "moxiv_invite_url": link,
        "moxiv_invited_at": now_iso(),
        "moxiv_invited_by": by,
        "moxiv_email_status": email_status,
        "moxiv_email_detail": email_detail,
        "moxiv_reused": not bool(created.get("created", True)),
    })
    return {"status": "scheduled", "interview_id": iid, "invite_url": link,
            "email_status": email_status, "email_detail": email_detail,
            "already_existed": not bool(created.get("created", True))}


# ── results ──────────────────────────────────────────────────────────────────
# Only the fields Moxiv calls stable are stored. Their prose — strengths,
# per-response notes, summaries — is display-only and re-worded between
# evaluation versions, and the recording and CV links expire after two hours,
# so those are fetched live from the report instead of copied here.
def _distil(report: dict) -> dict:
    res = (report or {}).get("result") or {}
    return {
        "overall_score": res.get("overall_score"),
        "recommendation": res.get("recommendation"),
        "recommendation_confidence": res.get("recommendation_confidence"),
        "competency_scores": res.get("competency_scores") or {},
        "dimension_scores": res.get("dimension_scores") or {},
        "cv_authenticity": res.get("cv_authenticity") or {},
        "integrity_score": res.get("integrity_score"),
        "integrity_flag_level": res.get("integrity_flag_level"),
        "gates_applied": res.get("gates_applied"),
        "evaluated_at": res.get("evaluated_at"),
        "evaluation_version": res.get("evaluation_version"),
    }


# Moxiv grades, it does not decide. REJECT and WEAK_FIT hold the candidate for
# a person to look at, the same rule Culture Quotient results follow.
HOLD_RECOMMENDATIONS = {"REJECT", "WEAK_FIT"}


# Signed media links in a report expire after two hours, so they are not kept;
# the report is still re-fetchable from Moxiv for the recordings themselves.
_EPHEMERAL_KEYS = ("recording_urls", "cv_url")


def save_full_report(tenant_id: str, candidate_id: str, report: dict,
                     source: str = "poll") -> str:
    """Copy the whole Moxiv result for one interview into our database
    (T_MOXIV_RESULTS). Returns the interview id it was saved under, or "".

    Everything Moxiv scored is kept: overall score and recommendation,
    competency and dimension scores, CV authenticity, per-answer analysis,
    strengths and weaknesses, transcript, task results and the integrity
    record. Expiring media links are dropped. candidate_id is "" when the
    result could not be matched to a candidate yet, so it is never lost.
    """
    report = report or {}
    summary = report.get("summary") or {}
    result = report.get("result") or {}
    iid = str(summary.get("interview_id") or result.get("interview_id")
              or report.get("interview_id") or "")
    if not iid:
        return ""
    screening = dict(report.get("screening_log") or {})
    screening.pop("captures", None)          # photo links expire too
    row = {
        "tenant_id": tenant_id,
        "interview_id": iid,
        "candidate_id": candidate_id or "",
        "matched": bool(candidate_id),
        "external_ref": str(summary.get("external_ref") or ""),
        "candidate_name": summary.get("candidate_name") or (report.get("candidate") or {}).get("name"),
        "candidate_email": summary.get("candidate_email") or (report.get("candidate") or {}).get("email"),
        "role_id": summary.get("role_id"),
        "role_title": summary.get("role_title") or (report.get("role") or {}).get("title"),
        "status": summary.get("status"),
        "overall_score": result.get("overall_score"),
        "recommendation": result.get("recommendation"),
        "evaluated_at": result.get("evaluated_at") or summary.get("evaluated_at"),
        "result": result,
        "integrity": report.get("integrity") or {},
        "history": report.get("history") or [],
        "task_results": report.get("task_results") or [],
        "competencies": report.get("competencies") or [],
        "profile": report.get("profile") or {},
        "screening_log": screening,
        "eval_error": report.get("eval_error"),
        "weights": report.get("weights"),
        "source": source,
        "saved_at": now_iso(),
    }
    row = {k: v for k, v in row.items() if k not in _EPHEMERAL_KEYS}
    db.put(config.T_MOXIV_RESULTS, to_dynamo(row))
    return iid


def store_result(tenant_id: str, candidate_id: str, report: dict,
                 source: str = "poll") -> dict:
    _cand(tenant_id, candidate_id)
    try:
        save_full_report(tenant_id, candidate_id, report, source)
    except Exception as exc:  # noqa: BLE001 — the headline result below still lands
        log.warning("Moxiv full report for %s not saved: %s", candidate_id, exc)
    distilled = _distil(report)
    rec = str(distilled.get("recommendation") or "")
    hold = rec in HOLD_RECOMMENDATIONS
    _patch(tenant_id, candidate_id, {
        "moxiv_status": "COMPLETED",
        "moxiv_result": distilled,
        "moxiv_score": distilled.get("overall_score"),
        "moxiv_recommendation": rec,
        "moxiv_integrity_flag": distilled.get("integrity_flag_level"),
        "moxiv_verdict": "HOLD" if hold else "PROCEED",
        "moxiv_hold": hold,
        "moxiv_result_source": source,
        "moxiv_fetched_at": now_iso(),
    })
    log.info("Moxiv result stored for %s via %s (%s)", candidate_id, source, rec or "no rec")
    from app.modules.talent_acquisition import flow
    nxt = flow.after_ai_result(tenant_id, candidate_id, proceed=not hold)
    return {"status": "completed", "candidate_id": candidate_id,
            "recommendation": rec, "hold": hold, "next": nxt}


def _absolute_media(report: dict) -> dict:
    """Point the report's media at the public host.

    Moxiv returns paths (/api/media/<signed token>), and in the cluster we talk
    to its Service — an address no recruiter's browser can resolve. These links
    expire after two hours, which is why the report is always fetched fresh
    rather than cached.
    """
    base = (config.MOXIV_PUBLIC_BASE or "").rstrip("/")
    if not base:
        return report

    def abs_url(u):
        return f"{base}{u}" if isinstance(u, str) and u.startswith("/") else u

    report["recording_urls"] = [abs_url(u) for u in report.get("recording_urls") or []]
    if report.get("cv_url"):
        report["cv_url"] = abs_url(report["cv_url"])
    log_ = report.get("screening_log") or {}
    for cap in log_.get("captures") or []:
        if isinstance(cap, dict) and cap.get("url"):
            cap["url"] = abs_url(cap["url"])
    return report


def report(interview_id: str) -> dict:
    """The full live report — including the signed recording and CV links,
    which is why it is fetched on demand rather than stored."""
    return _absolute_media(call("GET", f"/api/admin/interviews/{interview_id}",
                                timeout=SLOW_TIMEOUT))


def fetch_result(tenant_id: str, candidate_id: str) -> dict:
    """Pull this candidate's interview result now, without waiting for the poller."""
    cand = _cand(tenant_id, candidate_id)
    iid = str(cand.get("moxiv_interview_id") or "")
    if not iid:
        return {"status": "not_scheduled",
                "detail": "No AI interview has been scheduled for this candidate."}
    rep = report(iid)
    status = str((rep.get("summary") or {}).get("status") or "")
    if not (rep.get("result") or {}).get("evaluated_at"):
        return {"status": "pending", "detail": f"The interview is {status or 'not finished'}."}
    return {"status": "completed", **store_result(tenant_id, candidate_id, rep, source="api")}


def completed_since(since_iso: str = "") -> list[dict]:
    """Interviews Moxiv has finished evaluating since a timestamp."""
    params = {"status": "COMPLETED,EVAL_FAILED"}
    if since_iso:
        params["evaluated_since"] = since_iso
    data = call("GET", "/api/admin/interviews", params=params, timeout=SLOW_TIMEOUT)
    rows = data.get("interviews", data) if isinstance(data, dict) else data
    return rows or []


# ── status ───────────────────────────────────────────────────────────────────
# Moxiv's vocabulary, in words a recruiter reads on a candidate row.
STATUS_LABELS = {
    "REGISTERED": "Invited",
    "IN_PROGRESS": "In interview",
    "ABANDONED": "Left mid-interview",
    "EVALUATING": "Scoring",
    "COMPLETED": "Result ready",
    "EVAL_FAILED": "Scoring failed",
}


def list_interviews(params: dict | None = None) -> list[dict]:
    data = call("GET", "/api/admin/interviews", params=params or {}, timeout=SLOW_TIMEOUT)
    rows = data.get("interviews", data) if isinstance(data, dict) else data
    return rows or []


# ── HR actions ───────────────────────────────────────────────────────────────
def re_evaluate(interview_id: str) -> dict:
    """Re-run the scoring. Also closes out an interview abandoned mid-way."""
    return call("POST", f"/api/admin/interviews/{interview_id}/evaluate",
                json_body={}, timeout=SLOW_TIMEOUT)


def review_environment(interview_id: str) -> dict:
    return call("POST", f"/api/admin/interviews/{interview_id}/environment-review",
                json_body={}, timeout=SLOW_TIMEOUT)


def interview_again(tenant_id: str, candidate_id: str) -> dict:
    """A second attempt: same CNIC, same external_ref, a NEW interview id —
    so the candidate record has to point at the new one."""
    cand = _cand(tenant_id, candidate_id)
    iid = str(cand.get("moxiv_interview_id") or "")
    if not iid:
        raise ValueError("No AI interview has been scheduled for this candidate.")
    res = call("POST", f"/api/admin/interviews/{iid}/again", json_body={},
               timeout=SLOW_TIMEOUT)
    new_id = str(res.get("interview_id") or "")
    if new_id:
        _patch(tenant_id, candidate_id, {
            "moxiv_interview_id": new_id,
            "moxiv_status": "SCHEDULED",
            "moxiv_result": {},
            "moxiv_score": None,
            "moxiv_recommendation": "",
            "moxiv_verdict": "",
            "moxiv_hold": False,
            "moxiv_reinvited_at": now_iso(),
        })
    return res


def delete_interview(tenant_id: str, candidate_id: str) -> dict:
    """Permanently remove the interview, its recording, photos and report."""
    cand = _cand(tenant_id, candidate_id)
    iid = str(cand.get("moxiv_interview_id") or "")
    if not iid:
        raise ValueError("No AI interview has been scheduled for this candidate.")
    res = call("DELETE", f"/api/admin/interviews/{iid}")
    _patch(tenant_id, candidate_id, {
        "moxiv_interview_id": "", "moxiv_status": "DELETED",
        "moxiv_result": {}, "moxiv_score": None, "moxiv_recommendation": "",
        "moxiv_verdict": "", "moxiv_hold": False, "moxiv_deleted_at": now_iso(),
    })
    return res


def ai_usage_rows(days: int = 7) -> tuple[list[dict], dict]:
    """Moxiv's AI use (AI interviews: questions, scoring, identity / live checks,
    video review) as usage rows for the Admin Console's AI monitoring, with the
    cost worked out here from tokens and model. Returns (rows, status); never
    raises, so AI monitoring still loads if Moxiv can't be reached."""
    from app.infra.llm import usage
    if not configured():
        return [], {"included": False, "reason": "Moxiv is not connected"}
    try:
        data = call("GET", "/api/admin/llm-usage", params={"days": max(1, min(int(days or 7), 366))}, timeout=15)
    except Exception as exc:  # noqa: BLE001
        log.warning("Moxiv AI usage unavailable: %s", exc)
        return [], {"included": False, "reason": "Moxiv couldn't be reached just now"}
    rows = []
    for r in (data or {}).get("rows") or []:
        acc = {"input": int(r.get("input_tokens") or 0), "cached": int(r.get("cached_input_tokens") or 0),
               "cache_write": int(r.get("cache_write_tokens") or 0), "output": int(r.get("output_tokens") or 0)}
        cost = usage.cost_usd(r.get("model"), acc)
        caller = "moxiv." + str(r.get("caller") or "unknown")
        rows.append({
            "caller": caller, "agent": "moxiv", "task": str(r.get("caller") or ""), "model": r.get("model"),
            "user": "", "calls": int(r.get("calls") or 0), "failed": int(r.get("failed") or 0),
            "input_tokens": acc["input"], "cached_input_tokens": acc["cached"],
            "cache_write_tokens": acc["cache_write"], "output_tokens": acc["output"],
            "cost_micro_usd": None if cost is None else int(round(cost * 1_000_000)),
            "day": r.get("day"),
        })
    return rows, {"included": True, "calls": sum(r["calls"] for r in rows)}
