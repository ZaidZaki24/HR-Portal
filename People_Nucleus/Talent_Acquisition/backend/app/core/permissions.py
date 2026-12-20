"""
People & permissions: which Nucleus features each role, and each person, may use.

The Admin Console shows one grid (features down the side, roles across the top,
like Workable's "hiring team role permissions"), and a page per person where an
admin can give or take away a single feature. This module is the source of
truth for both, and the API middleware enforces it on every request, so
unticking a box really blocks the calls behind it (not just the button).

    FEATURES     the catalogue: key, area, label, the pages it opens, and for
                 each role whether it is on by default and whether it can be
                 switched on at all
    RULES        API routes -> the feature(s) that cover them, first match
                 wins; a route shared by two pages lists both, and is allowed
                 when either is
    allowed()    the effective set for a signed-in person: the role grid,
                 then that person's own overrides
    denied()     what the middleware asks: is this request refused, and why

Roles in the grid: HR / HRBP, HOD, Line manager, Employee. Admins always have
everything (the grid shows them locked) so an admin can never lock everyone
out. The defaults are exactly what each role could do before this existed, so
switching it on changes nothing until an admin changes a box.

Any feature can be given to any role or person. Line managers and HODs are
also scoped to their own team's hiring (talent_acquisition/scope.py): turning
a feature ON for them that is not on by default (say Jobs) lets them through
that scope gate for that feature's routes. An employee given a staff feature
(say See requisitions) is let through the staff sign-in check for exactly
that feature's routes (auth.current_staff). Either way they then see all of
it, not only their team's; the grid says so.
"""
import logging
import re
import threading
import time

from app.core import config
from app.core.utils import from_dynamo, now_iso, to_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.permissions")

ROLES = ("hr", "hod", "line_manager", "employee")
ROLE_LABELS = {"admin": "Admin", "hr": "HR", "hrbp": "HRBP", "ta": "TA / Recruiter",
               "hod": "HOD", "line_manager": "Line manager", "employee": "Employee"}
STAFF = ("hr", "hod", "line_manager")
EVERYONE = ROLES
HR = ("hr",)
MANAGERS = ("hod", "line_manager")

# Sign-in roles -> the grid's columns. Anything not here (candidates, applicants,
# tokens without a role) is not a Nucleus staff/employee session and is never
# gated by this module.
_ROLE_OF = {
    "admin": "admin", "super_admin": "admin",
    # HRBP and TA get HR-grade permissions; scope.py then limits them to their divisions.
    "hr": "hr", "recruiter": "hr", "tenant_admin": "hr", "hrbp": "hr", "ta": "hr",
    "hod": "hod",
    "line_manager": "line_manager", "hiring_manager": "line_manager", "manager": "line_manager",
    "employee": "employee",
}


def grid_role(role: str | None) -> str | None:
    return _ROLE_OF.get((role or "").strip().lower())


def _f(key, area, label, description, *, pages=(), default=STAFF, possible=EVERYONE):
    return {"key": key, "area": area, "label": label, "description": description,
            "pages": list(pages), "default": list(default), "possible": list(possible)}


# Areas in the order the grid shows them.
AREAS = [
    ("home", "Home"),
    ("requisitions", "Requisitions"),
    ("pipeline", "Candidate pipeline"),
    ("interviews", "Interviews"),
    ("culture_quotient", "Culture Quotient"),
    ("talent", "Jobs, candidates & CRM"),
    ("lifecycle", "Employee Lifecycle"),
    ("intelligence", "Logs & assistants"),
    ("platform", "Organisation & settings"),
]

FEATURES = [
    # Home
    _f("dashboard", "home", "Dashboard", "The home dashboard with hiring numbers.",
       pages=["/dashboard"]),
    _f("alex", "home", "Alex, the voice assistant", "Ask Alex questions and give it spoken commands.",
       default=EVERYONE, possible=EVERYONE),
    # Requisitions
    _f("requisitions.view", "requisitions", "See requisitions",
       "Open the Requisition page and each requisition (managers see their own team's).",
       pages=["/talent-acquisition"]),
    _f("requisitions.raise", "requisitions", "Raise a requisition",
       "Raise a new requisition, with or without Alex, and resubmit a returned one.",
       pages=["/talent-acquisition/new"]),
    _f("requisitions.approve", "requisitions", "Approve or return requisitions",
       "Approve a requisition or its JD, or send it back, inside Nucleus. "
       "Approval links in emails keep working."),
    _f("requisitions.jd", "requisitions", "Edit job descriptions",
       "Edit, rewrite with Alex or regenerate a requisition's job description, and draft the posting."),
    _f("requisitions.chase", "requisitions", "Chase approvals",
       "Send reminders and re-send the approval emails."),
    _f("requisitions.delete", "requisitions", "Delete requisitions", "Delete a requisition."),
    # Candidate pipeline
    _f("pipeline.view", "pipeline", "See the candidate pipeline",
       "Open the Candidate Pipeline, each job's applicants and each candidate's profile.",
       pages=["/pipeline"]),
    _f("pipeline.move", "pipeline", "Move candidates",
       "Move candidates between stages, record hire / no-hire decisions, and hide a job from LinkedIn."),
    _f("pipeline.shortlist", "pipeline", "Run shortlisting and rounds",
       "Run or undo the shortlisting agent and send candidates to the Culture Quotient or panel round."),
    _f("pipeline.remove", "pipeline", "Remove candidates", "Remove a candidate from a job."),
    # Interviews
    _f("moxiv.view", "interviews", "See AI interviews (Moxiv)",
       "Open the Moxiv page, interview reports, recordings and integrity checks.",
       pages=["/interviews"]),
    _f("moxiv.manage", "interviews", "Manage AI interviews",
       "Schedule, re-send, re-score, give another attempt to or delete an AI interview."),
    _f("teams", "interviews", "MS Teams interviews", "Schedule Teams panel interviews and add transcripts.",
       pages=["/teams-interviews"]),
    # Culture Quotient
    _f("cq.view", "culture_quotient", "See Culture Quotient",
       "Open Culture Quotient: candidates, reports, analytics and the question bank.",
       pages=["/culture-quotient"]),
    _f("cq.manage", "culture_quotient", "Manage Culture Quotient",
       "Schedule assessments, approve or override results, and change questions and scoring."),
    # Jobs, candidates & CRM
    _f("jobs", "talent", "Jobs", "Create, edit and delete jobs and their competencies.",
       pages=["/jobs"], default=HR),
    _f("candidates", "talent", "Candidates database",
       "Search every candidate, add and edit candidates, and message them.",
       pages=["/candidates", "/workable"], default=HR),
    _f("crm", "talent", "CRM", "The candidate relationship view.", pages=["/crm"], default=HR),
    # Employee Lifecycle
    _f("marketplace", "lifecycle", "Talent marketplace", "Browse internal opportunities.",
       pages=["/marketplace", "/marketplace/opportunities"], default=EVERYONE, possible=EVERYONE),
    _f("talent_pool", "lifecycle", "Talent pool", "See employee profiles in the talent pool.",
       pages=["/marketplace/talent"], default=EVERYONE, possible=EVERYONE),
    _f("marketplace.interest", "lifecycle", "Apply to opportunities",
       "Show interest in an internal opportunity.", default=HR),
    _f("marketplace.manage", "lifecycle", "Run the marketplace",
       "Post opportunities, run matching, change their status and decide applications.", default=HR),
    _f("referral", "lifecycle", "Refer someone", "Refer a person for an open job and see your referrals.",
       pages=["/referral"], default=EVERYONE, possible=EVERYONE),
    _f("referrals.all", "lifecycle", "See every referral", "See all referrals made by everyone.", default=HR),
    _f("resignation", "lifecycle", "Resign", "Submit your own resignation and follow it.",
       pages=["/resignation"], default=EVERYONE, possible=EVERYONE),
    _f("resignations.manage", "lifecycle", "Handle resignations",
       "See resignations (managers: their team's) and accept them."),
    _f("offboarding", "lifecycle", "Offboarding Buddy", "Open Offboarding Buddy from Nucleus.",
       default=EVERYONE, possible=EVERYONE),
    _f("ascend", "lifecycle", "Ascend (learning)", "Open Ascend from Nucleus.",
       default=EVERYONE, possible=EVERYONE),
    # Logs & assistants
    _f("logs", "intelligence", "Logs", "The Logs page (managers see their own requisitions' history).",
       pages=["/logs"]),
    _f("agents", "intelligence", "Agent monitoring",
       "See the AI assistants, their activity and approvals, and switch them on or off.",
       pages=["/agents", "/automation"], default=HR),
    _f("automation", "intelligence", "Automation & webhooks", "Set up webhooks to other systems.",
       default=HR),
    # Organisation & settings
    _f("organization", "platform", "Organisation", "The Organisation page.", pages=["/organization"],
       default=HR),
    _f("settings", "platform", "Settings", "Change the organisation's settings and send test SMS.",
       pages=["/settings"], default=HR),
]
FEATURE = {f["key"]: f for f in FEATURES}

# ── API routes -> features. First match wins, so specific rules come first. ──
# (methods, path regex, features). "*" = any method. A route listed nowhere is
# not gated here (sign-in, public links, uploads, the admin console, which has
# its own admin-only check, and the few shared lookups every page needs).
_ID = r"[^/]+"
_RULES = [
    # Requisitions
    ("POST", r"/ta/requisitions", ("requisitions.raise",)),
    ("POST", r"/ta/requisition-chat", ("requisitions.raise",)),
    ("POST", rf"/ta/requisitions/{_ID}/resubmit", ("requisitions.raise",)),
    ("POST", rf"/ta/requisitions/{_ID}/(approve|return|jd/approve)", ("requisitions.approve",)),
    ("PUT", rf"/ta/requisitions/{_ID}/jd", ("requisitions.jd",)),
    ("POST", rf"/ta/requisitions/{_ID}/(jd/edit|jd/regenerate|post)", ("requisitions.jd",)),
    ("POST", rf"/ta/requisitions/{_ID}/(remind|resend)", ("requisitions.chase",)),
    ("DELETE", rf"/ta/requisitions/{_ID}", ("requisitions.delete",)),
    ("GET", rf"/ta/requisitions(/{_ID})?", ("requisitions.view",)),
    ("GET", r"/ta/postings", ("requisitions.view", "pipeline.view")),
    # Interviews (before the pipeline's general candidate routes)
    ("GET", rf"/ta/candidates/{_ID}/ai-interview/report", ("moxiv.view", "pipeline.view")),
    ("POST", rf"/ta/candidates/{_ID}/ai-interview/.+", ("moxiv.manage",)),
    ("DELETE", rf"/ta/candidates/{_ID}/ai-interview", ("moxiv.manage",)),
    ("POST", rf"/ta/moxiv/interviews/{_ID}/.+", ("moxiv.manage",)),
    ("DELETE", rf"/ta/moxiv/interviews/{_ID}", ("moxiv.manage",)),
    ("GET", r"/ta/moxiv(/.*)?", ("moxiv.view",)),
    ("GET", r"/interviews", ("moxiv.view",)),
    ("GET", r"/results/.+", ("moxiv.view",)),
    ("*", r"/interviews/teams(/.*)?", ("teams",)),
    # Culture Quotient
    ("POST", rf"/ta/candidates/{_ID}/culture-quotient/.+", ("cq.manage",)),
    ("GET", r"/ta/cq/.+", ("cq.view",)),
    ("GET", r"/ta/culture-quotient/config", ("cq.view", "pipeline.view")),
    ("POST|PUT|PATCH|DELETE", r"/ta/cq/.+", ("cq.manage",)),
    # Candidate pipeline
    ("POST", rf"/ta/candidates/{_ID}/(pipeline-stage|decision)", ("pipeline.move",)),
    ("POST", rf"/ta/jobs/{_ID}/linkedin-exclude", ("pipeline.move",)),
    ("POST", rf"/ta/jobs/{_ID}/(shortlist/run|shortlist/undo|culture/run|panel/run)", ("pipeline.shortlist",)),
    ("DELETE", rf"/ta/candidates/{_ID}", ("pipeline.remove",)),
    ("GET", rf"/ta/jobs/{_ID}/pipeline", ("pipeline.view",)),
    ("GET", rf"/ta/jobs/{_ID}/decisions", ("pipeline.view", "jobs")),
    ("GET", rf"/ta/candidates/{_ID}/.+", ("pipeline.view",)),
    ("GET", rf"/candidates/{_ID}(/timeline)?", ("pipeline.view", "candidates")),
    # Jobs, candidates & CRM
    ("GET", r"/jobs", ("jobs", "candidates")),
    ("*", r"/jobs(/.*)?", ("jobs",)),
    ("GET", r"/ta/role-competencies", ("jobs", "requisitions.raise")),
    ("GET", r"/ta/linkedin/feed-status", ("jobs",)),
    ("GET", r"/candidates", ("candidates", "crm", "teams")),
    ("POST", r"/candidates", ("candidates",)),
    ("PUT", rf"/candidates/{_ID}", ("candidates",)),
    ("POST", rf"/candidates/{_ID}/(advance|message|note)", ("candidates",)),
    ("*", r"/workable/.+", ("candidates", "crm")),
    # Employee Lifecycle (specific staff routes before the browse routes)
    ("GET", rf"/marketplace/employees/{_ID}/recommendations", ("marketplace.manage",)),
    ("GET", rf"/marketplace/opportunities/{_ID}/candidates/{_ID}", ("marketplace.manage",)),
    ("POST", rf"/marketplace/opportunities/{_ID}/interest", ("marketplace.interest",)),
    ("POST", rf"/marketplace/opportunities(/{_ID}/(match|status))?", ("marketplace.manage",)),
    ("*", r"/marketplace/applications(/.*)?", ("marketplace.manage",)),
    ("POST", r"/marketplace/(employees|seed)", ("marketplace.manage",)),
    ("GET", rf"/marketplace/employees(/{_ID})?", ("talent_pool", "marketplace.manage")),
    ("GET", rf"/marketplace/(overview|opportunities(/{_ID})?)", ("marketplace",)),
    ("*", r"/me/referrals?(/.*)?", ("referral",)),
    ("GET", r"/ta/referrals", ("referrals.all",)),
    ("*", r"/me/resignations?(/.*)?", ("resignation",)),
    # The email-link routes (/ta/resignations/approve|route/<token>) are public.
    ("*", r"/ta/resignations(/(?!approve/|route/)[^/]+(/accept)?)?", ("resignations.manage",)),
    ("GET", r"/ta/offboarding/sso-url", ("offboarding",)),
    ("GET", r"/ta/ascend/sso-url", ("ascend",)),
    # Logs & assistants
    ("GET", r"/activity-logs", ("logs",)),
    ("*", r"/agents(/.*)?", ("agents",)),
    ("*", r"/integrations/webhooks", ("automation",)),
    ("*", r"/copilot/.+", ("alex",)),
    # Home
    ("GET", r"/analytics/dashboard", ("dashboard",)),
    ("GET", r"/ta/dashboard", ("dashboard",)),
    ("GET", r"/ta/manager/summary", ("dashboard",)),
    # Organisation & settings (reading the settings is shared by every page)
    ("PUT", r"/tenant/settings", ("settings",)),
    ("POST", r"/ta/sms/test", ("settings",)),
]
RULES = [(None if m == "*" else set(m.split("|")), re.compile(f"^{rx}/?$"), feats) for m, rx, feats in _RULES]

# Never gated, whatever the rules say: signing in or out, reading one's own
# permissions, and the admin console (admin-only by its own check).
_NEVER = re.compile(r"^/(auth|admin|me/permissions|me/hub-open|me/page-open|health|ready)(/|$)")


def features_for(method: str, path: str) -> tuple[str, ...]:
    """The feature(s) covering this API call, or () when it isn't gated."""
    if method == "OPTIONS" or _NEVER.match(path):
        return ()
    for methods, rx, feats in RULES:
        if (methods is None or method in methods) and rx.match(path):
            return feats
    return ()


# ── Stored settings ──────────────────────────────────────────────────────────
# {"tenant_id", "perm_key": "matrix", "roles": {feature: [roles...]}, "updated_at", "updated_by"}
# {"tenant_id", "perm_key": "person#<email>", "email", "allow": [...], "deny": [...], ...}
_MATRIX = "matrix"
_lock = threading.Lock()
_cache: dict[str, tuple[float, object]] = {}


def _person_pk(email: str) -> str:
    return f"person#{email.strip().lower()}"


def _cached(key: str, build):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
    value = build()
    with _lock:
        _cache[key] = (now + config.PERMISSIONS_CACHE_SECONDS, value)
    return value


def forget(tenant_id: str | None = None) -> None:
    """Drop this pod's copy (after a save); other pods re-read within the TTL."""
    with _lock:
        if tenant_id is None:
            _cache.clear()
        else:
            for k in [k for k in _cache if k.startswith(tenant_id + "|")]:
                _cache.pop(k, None)


def default_matrix() -> dict[str, list[str]]:
    return {f["key"]: sorted(f["default"]) for f in FEATURES}


def _clean_roles(feature: str, roles) -> list[str]:
    possible = set(FEATURE[feature]["possible"])
    return sorted({r for r in (roles or []) if r in possible})


def matrix(tenant_id: str) -> dict[str, list[str]]:
    """feature -> roles that have it. Features the stored grid predates get
    their default, so a new feature is never silently off."""
    def build():
        try:
            row = from_dynamo(db.tenant_get(config.T_PERMISSIONS, tenant_id, "perm_key", _MATRIX)) or {}
        except Exception as exc:  # noqa: BLE001 — unreadable settings fall back to the defaults
            log.warning("permission grid unreadable, using defaults: %s", exc)
            row = {}
        stored = row.get("roles") or {}
        out = default_matrix()
        for key in out:
            if key in stored:
                out[key] = _clean_roles(key, stored[key])
        return out
    return _cached(f"{tenant_id}|matrix", build)


def matrix_meta(tenant_id: str) -> dict:
    row = from_dynamo(db.tenant_get(config.T_PERMISSIONS, tenant_id, "perm_key", _MATRIX)) or {}
    return {"updated_at": row.get("updated_at"), "updated_by": row.get("updated_by")}


def save_matrix(tenant_id: str, roles: dict, by: str | None) -> dict[str, list[str]]:
    unknown = [k for k in (roles or {}) if k not in FEATURE]
    if unknown:
        raise ValueError(f"Unknown feature(s): {', '.join(sorted(unknown)[:5])}")
    current = matrix(tenant_id)
    merged = {k: (_clean_roles(k, roles[k]) if k in roles else current[k]) for k in FEATURE}
    db.put(config.T_PERMISSIONS, to_dynamo({
        "tenant_id": tenant_id, "perm_key": _MATRIX, "roles": merged,
        "updated_at": now_iso(), "updated_by": by}))
    forget(tenant_id)
    return merged


def reset_matrix(tenant_id: str, by: str | None) -> dict[str, list[str]]:
    return save_matrix(tenant_id, default_matrix(), by)


def person(tenant_id: str, email: str) -> dict:
    email = (email or "").strip().lower()

    def build():
        try:
            row = from_dynamo(db.tenant_get(config.T_PERMISSIONS, tenant_id, "perm_key", _person_pk(email))) or {}
        except Exception as exc:  # noqa: BLE001
            log.warning("person permissions unreadable for %s: %s", email, exc)
            row = {}
        return {"allow": [k for k in row.get("allow") or [] if k in FEATURE],
                "deny": [k for k in row.get("deny") or [] if k in FEATURE],
                "updated_at": row.get("updated_at"), "updated_by": row.get("updated_by")}
    return _cached(f"{tenant_id}|person|{email}", build)


def save_person(tenant_id: str, email: str, allow, deny, by: str | None) -> dict:
    email = (email or "").strip().lower()
    allow, deny = set(allow or []), set(deny or [])
    unknown = sorted((allow | deny) - set(FEATURE))
    if unknown:
        raise ValueError(f"Unknown feature(s): {', '.join(unknown[:5])}")
    if allow & deny:
        raise ValueError("A feature can't be both given and taken away.")
    if not allow and not deny:
        db.delete(config.T_PERMISSIONS, {"tenant_id": tenant_id, "perm_key": _person_pk(email)})
    else:
        db.put(config.T_PERMISSIONS, to_dynamo({
            "tenant_id": tenant_id, "perm_key": _person_pk(email), "email": email,
            "allow": sorted(allow), "deny": sorted(deny), "updated_at": now_iso(), "updated_by": by}))
    forget(tenant_id)
    return person(tenant_id, email)


def overrides(tenant_id: str) -> dict[str, dict]:
    """email -> {allow, deny} for everyone with their own rights."""
    out = {}
    for r in db.tenant_query(config.T_PERMISSIONS, tenant_id):
        r = from_dynamo(r)
        if str(r.get("perm_key", "")).startswith("person#") and r.get("email"):
            out[r["email"]] = {"allow": r.get("allow") or [], "deny": r.get("deny") or []}
    return out


# ── Effective rights ─────────────────────────────────────────────────────────
def effective(tenant_id: str, role: str | None, email: str | None) -> set[str] | None:
    """Every feature this person may use; None means "everything" (admins)
    or "not a Nucleus person" (not gated)."""
    g = grid_role(role)
    if g is None or g == "admin":
        return None
    grid = matrix(tenant_id)
    have = {k for k, roles in grid.items() if g in roles}
    if email:
        own = person(tenant_id, email)
        possible = {k for k, f in FEATURE.items() if g in f["possible"]}
        have |= set(own["allow"]) & possible
        have -= set(own["deny"])
    return have


def for_claims(claims: dict | None) -> set[str] | None:
    claims = claims or {}
    tenant = claims.get("tenant_id")
    if not tenant:
        return None
    return effective(tenant, claims.get("role"), (claims.get("email") or "").lower() or None)


def denied(claims: dict | None, method: str, path: str) -> dict | None:
    """None when the request may go on; else the feature that is switched off."""
    feats = features_for(method, path)
    if not feats:
        return None
    have = for_claims(claims)
    if have is None or any(f in have for f in feats):
        return None
    f = FEATURE[feats[0]]
    g = grid_role((claims or {}).get("role"))
    # Switched off by an admin, or simply never part of this role's access.
    removed = any(g in FEATURE[k]["default"] for k in feats)
    detail = (f"\u201c{f['label']}\u201d has been turned off for you by an admin." if removed else
              f"\u201c{f['label']}\u201d isn't part of your access. An admin can give it to you.")
    return {"feature": f["key"], "label": f["label"], "detail": detail}


def allows_route(claims: dict | None, method: str, path: str) -> bool:
    """True when this person has been given a feature covering this route.
    Lets an employee past the staff-only check for exactly what an admin gave
    them (auth.current_staff)."""
    feats = features_for(method, path)
    if not feats:
        return False
    have = for_claims(claims)
    return have is not None and any(f in have for f in feats)


def granted_beyond_default(claims: dict | None, method: str, path: str) -> bool:
    """True when an admin has switched ON, for this person or their role, a
    feature covering this route that the role does not have by default. Used
    to let a line manager / HOD past the hiring scope gate for exactly that."""
    feats = features_for(method, path)
    g = grid_role((claims or {}).get("role"))
    if not feats or g not in MANAGERS:
        return False
    have = for_claims(claims) or set()
    return any(f in have and g not in FEATURE[f]["default"] for f in feats)


def catalogue() -> dict:
    """What the grid needs to draw itself."""
    return {
        "roles": [{"key": r, "label": ROLE_LABELS[r]} for r in ROLES],
        "areas": [{"key": k, "label": v} for k, v in AREAS],
        "features": [{k: f[k] for k in ("key", "area", "label", "description", "pages", "default", "possible")}
                     for f in FEATURES],
    }


def pages_for(features: set[str] | None) -> dict:
    """Page -> allowed, for the menu. None (admin) means every page."""
    if features is None:
        return {"all": True, "pages": {}}
    pages: dict[str, bool] = {}
    for f in FEATURES:
        for p in f["pages"]:
            pages[p] = pages.get(p, False) or f["key"] in features
    return {"all": False, "pages": pages}
