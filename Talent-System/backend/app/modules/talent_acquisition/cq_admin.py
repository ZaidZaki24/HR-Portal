"""
Culture Quotient admin, driven from Nucleus.

CQ's own console stays exactly as it is — this does not replace it. It gives
Nucleus the same reach over the same data, so recruiters work in one place
instead of two, and every action here is a real action on CQ.

Why a proxy rather than calling CQ from the browser: the key is a full-access
admin credential (it can delete candidates), so it never leaves the server.
The browser talks to Nucleus, Nucleus talks to CQ, and our own staff auth
decides who is allowed to ask.

Every call is a pass-through: we do not cache CQ's data or keep a second copy
of it. CQ remains the system of record for assessments; what Nucleus stores is
only what it needs on its own candidates (see culture_quotient.py).
"""
import logging

import requests

from app.core import config

log = logging.getLogger("moxiv.cq.admin")

TIMEOUT = 30
# Report generation and the Workable sync are slow enough that the default
# would cut them off mid-flight.
SLOW_TIMEOUT = 90


class CQError(Exception):
    """A call to Culture Quotient failed. Carries CQ's own status so the route
    can pass it through rather than flattening everything to a 500."""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def configured() -> bool:
    return bool(config.CQ_API_BASE and config.CQ_API_KEY)


def _headers() -> dict:
    return {"X-CQ-Api-Key": config.CQ_API_KEY, "Content-Type": "application/json"}


def call(method: str, path: str, *, params: dict | None = None,
         json_body: dict | None = None, timeout: int = TIMEOUT,
         raw: bool = False):
    """One call to CQ. `raw` returns the Response itself, for the PDF."""
    if not configured():
        raise CQError(503, "Culture Quotient is not configured on this server.")
    from app.core import netguard
    try:
        path = netguard.check_path(path)   # ids from the request are in it
    except netguard.BlockedUrl:
        raise CQError(400, "Invalid id.") from None
    url = f"{config.CQ_API_BASE.rstrip('/')}{path}"
    try:
        r = requests.request(method, url, headers=_headers(), params=params,
                             json=json_body, timeout=timeout)
    except requests.Timeout:
        raise CQError(504, "Culture Quotient did not respond in time.") from None
    except Exception as exc:  # noqa: BLE001
        log.warning("CQ %s %s failed: %s", method, path, exc)
        raise CQError(502, "Could not reach Culture Quotient.") from None

    if r.status_code >= 300:
        # Cloudflare sits in front of Culture Quotient and rejects PUT, PATCH
        # and DELETE outright — the request never reaches CQ. It answers with
        # an HTML block page, so without this the recruiter would see a slab of
        # markup and think CQ was broken. Name the real obstacle instead.
        ctype = r.headers.get("content-type", "")
        if "html" in ctype and r.status_code in (403, 405):
            log.warning("CQ %s %s blocked upstream (cf-ray %s)",
                        method, path, r.headers.get("cf-ray", "?"))
            raise CQError(502,
                          f"Blocked by Cloudflare before reaching Culture Quotient "
                          f"({method} is filtered). CQ needs to allow {method} on "
                          f"/api/hr/* for this to work from Nucleus.")

        # Otherwise pass CQ's own message through — "Daily limit is 500…" is
        # useful to the recruiter, "upstream error" is not.
        detail = ""
        try:
            body = r.json()
            detail = str(body.get("error") or body.get("detail") or "")[:300]
        except Exception:  # noqa: BLE001
            detail = (r.text or "")[:300]
        raise CQError(r.status_code, detail or f"Culture Quotient returned {r.status_code}")

    if raw:
        return r
    return r.json() if r.content else {}


# ── candidates ───────────────────────────────────────────────────────────────
def list_candidates() -> list[dict]:
    """Every candidate CQ knows about, assessed or not.

    view=manage is deliberate: the default shape returns only completed
    assessments, which would hide everyone still pending. CQ has no pagination
    here — it returns the lot — so any filtering is ours to do.
    """
    data = call("GET", "/api/hr/candidates", params={"view": "manage"})
    rows = data.get("candidates", data) if isinstance(data, dict) else data
    return rows or []


def create_candidate(name: str, email: str, role: str = "",
                     send_email: bool = False) -> dict:
    """Create a candidate and take their invite link.

    send_email defaults to False because Nucleus owns the invite. Pass True
    only when you want CQ to send its own.
    """
    return call("POST", "/api/hr/candidates", json_body={
        "name": name, "email": email, "role": role, "sendEmail": bool(send_email)})


# Cloudflare blocks PUT, PATCH and DELETE to CQ outright — they never reach
# the application. CQ re-exported each affected handler under a POST path, so
# every write below goes through POST. These are not second implementations on
# their side; they call the same handler, so behaviour and responses match the
# original verbs.
def delete_candidate(cq_id: str) -> dict:
    return call("POST", f"/api/hr/candidates/{cq_id}/delete", json_body={})


def clear_result(cq_id: str) -> dict:
    """Wipe the result so the candidate can sit the assessment again."""
    return call("POST", f"/api/hr/candidates/{cq_id}/result/clear", json_body={})


def report(cq_id: str) -> dict:
    return call("GET", f"/api/hr/candidates/{cq_id}/report", timeout=SLOW_TIMEOUT)


def answers(cq_id: str) -> dict:
    return call("GET", f"/api/hr/candidates/{cq_id}/answers")


def star_guide(cq_id: str) -> dict:
    return call("GET", f"/api/hr/candidates/{cq_id}/star", timeout=SLOW_TIMEOUT)


def jd_fit(cq_id: str) -> dict:
    return call("GET", f"/api/hr/candidates/{cq_id}/jd-fit", timeout=SLOW_TIMEOUT)


def report_pdf(cq_id: str):
    """The printable report, as bytes — streamed back under our own auth."""
    return call("GET", f"/api/hr/candidates/{cq_id}/pdf", timeout=SLOW_TIMEOUT, raw=True)


def approve_coaching(cq_id: str, body: dict) -> dict:
    """Approve the coaching report. THIS EMAILS THE CANDIDATE. CQ needs the
    coaching role, the report language and the email to send it to:
    {"role": "...", "language": "en", "email": "..."}."""
    return call("POST", f"/api/hr/candidates/{cq_id}/approve", json_body=body or {},
                timeout=SLOW_TIMEOUT)


def override(cq_id: str, body: dict) -> dict:
    return call("POST", f"/api/hr/candidates/{cq_id}/override", json_body=body or {})


# ── scheduling ───────────────────────────────────────────────────────────────
def applicants(params: dict | None = None) -> dict:
    """Workable applicants CQ can invite."""
    return call("GET", "/api/hr/scheduling/applicants", params=params or {},
                timeout=SLOW_TIMEOUT)


def campaign(workable_ids: list[str], scheduled_at: str, note: str = "") -> dict:
    """Schedule invites for Workable applicants. THIS EMAILS THEM.

    CQ silently drops anyone hired, disqualified, duplicated or already
    invited, and reports the count as skippedInvited — so the number of
    recipients is not always the number of ids sent.
    """
    body = {"workableIds": list(workable_ids), "scheduledAt": scheduled_at}
    if note:
        body["note"] = note
    return call("POST", "/api/hr/scheduling/campaign", json_body=body,
                timeout=SLOW_TIMEOUT)


def invited() -> dict:
    """Delivery status of invites already sent."""
    return call("GET", "/api/hr/scheduling/invited")


def sync_workable() -> dict:
    return call("POST", "/api/hr/scheduling/sync", json_body={}, timeout=SLOW_TIMEOUT)


# ── roles ────────────────────────────────────────────────────────────────────
def roles() -> dict:
    return call("GET", "/api/hr/roles")


def get_job_description(role: str) -> dict:
    return call("GET", f"/api/hr/roles/{role}/job-description")


def set_job_description(role: str, body: dict) -> dict:
    return call("POST", f"/api/hr/roles/{role}/job-description", json_body=body or {})


def get_mission_critical(role: str) -> dict:
    return call("GET", f"/api/hr/roles/{role}/mission-critical")


def set_mission_critical(role: str, body: dict) -> dict:
    return call("POST", f"/api/hr/roles/{role}/mission-critical", json_body=body or {})


def role_summary(role: str) -> dict:
    return call("GET", f"/api/hr/roles/{role}/summary", timeout=SLOW_TIMEOUT)


# ── question bank + scoring ──────────────────────────────────────────────────
def questions() -> dict:
    return call("GET", "/api/hr/question-bank")


def add_question(body: dict) -> dict:
    return call("POST", "/api/hr/question-bank", json_body=body or {})


def update_question(qid: str, body: dict) -> dict:
    return call("POST", f"/api/hr/question-bank/{qid}/update", json_body=body or {})


def delete_question(qid: str) -> dict:
    return call("POST", f"/api/hr/question-bank/{qid}/delete", json_body={})


def export_questions():
    return call("GET", "/api/hr/question-bank/export", raw=True)


def evaluation() -> dict:
    return call("GET", "/api/hr/evaluation")


def set_evaluation(body: dict) -> dict:
    return call("POST", "/api/hr/evaluation/update", json_body=body or {})


# ── analytics + audit ────────────────────────────────────────────────────────
def analytics() -> dict:
    return call("GET", "/api/hr/analytics", timeout=SLOW_TIMEOUT)


def audit() -> dict:
    return call("GET", "/api/hr/audit")
