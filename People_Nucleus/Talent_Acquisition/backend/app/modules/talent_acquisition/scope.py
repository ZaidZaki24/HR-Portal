"""
Who may see which hiring work.

HR/TA (admin, recruiter, ...) see everything in their tenant. Line managers and
HODs are *scoped*: they see a requisition — and the job, candidates, pipeline
and logs hanging off it — only when one of its owner emails is in their scope.
Scope is the manager's own email plus, for an HOD, everyone in their
department, resolved from the company directory (integrations/org_directory.py).

A requisition's owners are its `owner_email` (set when a manager raises it) and
any email written into `hiring_manager` or `created_by`, so HR can raise one on
a manager's behalf by entering the manager's email as hiring manager.

`gate()` is the deny-by-default check the API middleware runs for scoped roles:
a route not listed in _ALLOWED is refused, so a new HR-only endpoint is never
silently open to line managers.
"""
import re

from app.core import config
from app.core.utils import from_dynamo
from app.db import facade as db
from app.modules.talent_acquisition import service as ta

SCOPED_ROLES = {"line_manager", "hod"}
# HR-grade roles that reach all HR routes but see only their own division(s)' data.
DIVISION_SCOPED = {"hrbp", "ta"}
_EMAIL = re.compile(r"[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


def is_scoped(me: dict | None) -> bool:
    return (me or {}).get("role") in SCOPED_ROLES


def is_division_scoped(me: dict | None) -> bool:
    return (me or {}).get("role") in DIVISION_SCOPED


def restricted(me: dict | None) -> bool:
    """Either kind of scoping — a manager (own hiring) or an HRBP / TA (division)."""
    return is_scoped(me) or is_division_scoped(me)


def my_divisions(me: dict | None) -> set:
    """The divisions an HRBP / TA covers (config roster), else an empty set."""
    me = me or {}
    email = (me.get("email") or "").strip().lower()
    if me.get("role") == "hrbp":
        return config.HRBP_DIVISIONS_OF.get(email, set())
    if me.get("role") == "ta":
        return config.TA_DIVISIONS_OF.get(email, set())
    return set()


def in_my_divisions(me: dict, division) -> bool:
    return (division or "").strip() in my_divisions(me)


def viewer_emails(me: dict) -> set[str]:
    """The caller's own email, plus — for an HOD — everyone in their department
    (from the directory, cached server-side)."""
    from app.modules.integrations import org_directory as org
    return org.scope_emails(me.get("email") or "", me.get("role"))


def owner_emails(req: dict) -> set[str]:
    out: set[str] = set()
    for k in ("owner_email", "hiring_manager", "created_by"):
        out |= {e.lower() for e in _EMAIL.findall(str(req.get(k) or ""))}
    return out


def can_see_requisition(me: dict, req: dict | None) -> bool:
    if not req:
        return False
    if is_division_scoped(me):              # HRBP / TA: their division(s) OR ones they raised
        if in_my_divisions(me, req.get("division")):
            return True
        # A TA/HRBP can raise a requisition in any division (the create route is
        # not division-filtered); they must then be able to see it through and
        # approve/publish it, even when its division is outside their roster.
        my = (me.get("email") or "").strip().lower()
        return bool(my and my in owner_emails(req))
    if not is_scoped(me):                   # HR / admin: everything
        return True
    return bool(owner_emails(req) & viewer_emails(me))  # manager / HOD: their own hiring


def visible_requisitions(me: dict, tenant_id: str) -> list[dict]:
    rows = ta.list_requisitions(tenant_id)
    return [r for r in rows if can_see_requisition(me, r)]


def requisition_for_job(tenant_id: str, job_id: str) -> dict | None:
    return next((r for r in ta.list_requisitions(tenant_id) if r.get("job_id") == job_id), None)


def can_see_job(me: dict, tenant_id: str, job_id: str) -> bool:
    if not restricted(me):
        return True
    return can_see_requisition(me, requisition_for_job(tenant_id, job_id))


def candidate(tenant_id: str, candidate_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id,
                                     "candidate_id", candidate_id))


def can_see_candidate(me: dict, tenant_id: str, candidate_id: str) -> bool:
    if not restricted(me):
        return True
    c = candidate(tenant_id, candidate_id)
    return bool(c and c.get("job_id") and can_see_job(me, tenant_id, c["job_id"]))


def can_see_resignation(me: dict, tenant_id: str, resignation_id: str) -> bool:
    if not restricted(me):
        return True
    res = ta.get_resignation(tenant_id, resignation_id)
    if not res:
        return False
    if is_division_scoped(me):              # HRBP / TA: by division
        return in_my_divisions(me, res.get("division"))
    return (res.get("line_manager_email") or "").lower() in viewer_emails(me)


# ── Route gate for scoped roles ─────────────────────────────────────────────
# (methods, path regex, object check). The object check gets the regex match
# and answers "may this caller touch this object?".
_ALLOWED = [
    ({"GET", "POST"}, r"/ta/requisitions", None),
    ({"POST"}, r"/ta/requisition-chat", None),
    ({"GET", "POST", "PUT", "DELETE"}, r"/ta/requisitions/(?P<rid>[^/]+)(/.*)?",
     lambda me, t, m: can_see_requisition(me, ta.get_requisition(t, m["rid"]))),
    ({"GET"}, r"/ta/postings", None),
    ({"GET"}, r"/ta/postings/(?P<job>[^/]+)/applicants",
     lambda me, t, m: can_see_job(me, t, m["job"])),
    ({"GET", "POST"}, r"/ta/jobs/(?P<job>[^/]+)/(pipeline|shortlist/run|shortlist/undo|linkedin-exclude|pause|extend-deadline)",
     lambda me, t, m: can_see_job(me, t, m["job"])),
    ({"GET", "POST", "DELETE"}, r"/ta/candidates/(?P<cand>[^/]+)/.+",
     lambda me, t, m: can_see_candidate(me, t, m["cand"])),
    ({"DELETE"}, r"/ta/candidates/(?P<cand>[^/]+)",
     lambda me, t, m: can_see_candidate(me, t, m["cand"])),
    ({"GET"}, r"/candidates/(?P<cand>[^/]+)",
     lambda me, t, m: can_see_candidate(me, t, m["cand"])),
    # The profile's Communication Logs tab, for the same candidates.
    ({"GET"}, r"/candidates/(?P<cand>[^/]+)/timeline",
     lambda me, t, m: can_see_candidate(me, t, m["cand"])),
    ({"GET"}, r"/ta/culture-quotient/config", None),
    ({"GET"}, r"/ta/directory", None),
    ({"GET"}, r"/ta/resignations", None),
    ({"GET"}, r"/ta/resignations/(?P<res>[^/]+)",
     lambda me, t, m: can_see_resignation(me, t, m["res"])),
    ({"GET"}, r"/ta/manager/summary", None),
    ({"GET"}, r"/ta/offboarding/sso-url", None),
    ({"GET"}, r"/ta/ascend/sso-url", None),
    ({"GET"}, r"/activity-logs", None),
    # Alex: the voice assistant only interprets the words it is sent (no
    # tenant data) and speaks; every action it then takes hits the routes above.
    ({"POST"}, r"/copilot/alex", None),
    ({"POST"}, r"/copilot/tts", None),
    ({"GET"}, r"/copilot/limits/me", None),      # their own Alex allowance
    # Which area they opened from the Nucleus home page (no tenant data).
    ({"POST"}, r"/me/hub-open", None),
    # Which page they opened (for the admin's Logs), and what they may use
    # (People & permissions: drives their menu). Their own data only.
    ({"POST"}, r"/me/page-open", None),
    ({"GET"}, r"/me/permissions", None),
]
_COMPILED = [(methods, re.compile(f"^{rx}/?$"), check) for methods, rx, check in _ALLOWED]


def gate(me: dict, method: str, path: str) -> int | None:
    """
    For a scoped caller: None if the request may proceed, else the HTTP status
    to refuse it with (403 route not available, 404 object not theirs).
    """
    if method == "OPTIONS":
        return None
    # Identity endpoints are never scope-gated: signing in as a different role
    # (or out) must work even while a scoped session (e.g. a line manager) is
    # still in the browser. Otherwise the stale cookie 403s the HR/Admin login
    # before the OTP is ever checked ("Not available for your role").
    if path.startswith("/auth/"):
        return None
    tenant = me.get("tenant_id")
    for methods, rx, check in _COMPILED:
        m = rx.match(path)
        if not m or method not in methods:
            continue
        if check is None:
            return None
        return None if (tenant and check(me, tenant, m)) else 404
    # Path not in the allow-list. Line managers / HODs are deny-by-default; HRBP / TA
    # are HR-grade and reach every HR route (their data is division-filtered on the
    # object routes above and in the list/dashboard queries).
    if me.get("role") in SCOPED_ROLES:
        return 403
    return None
