"""
Org directory — who someone is, who they report to, and whose hiring they oversee.

Reads the Entra (Azure AD) directory through Microsoft Graph with the same app
registration the Teams integration uses (MS_* settings; needs User.Read.All).

Roles come from the person's job title and reporting line, the way Jazz is
actually organised (… → Stream Head → Head of X → Chief → CEO):
    hod           title is a department head: "Head of …", "HOD …"
                  (HOD_TITLE_PATTERN). Their department is everyone below them,
                  at any depth.
    line_manager  anyone else with at least one direct report. Their HOD is the
                  first department head found walking up their reporting line.
Anyone else is not a manager and cannot sign in by email.

"Manager of managers" was the earlier rule and it was wrong: a Stream Head often
has team leads under them without being a head of department.

Lookups are cached for ORG_DIRECTORY_CACHE_SECONDS so a sign-in, a page load or
a chat turn does not fan out to Graph every time.
"""
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests

from app.core import config
from app.modules.integrations import teams

log = logging.getLogger("moxiv.org")

_GRAPH = "https://graph.microsoft.com/v1.0"
_USER_FIELDS = "id,displayName,mail,userPrincipalName,jobTitle,department,officeLocation,city,accountEnabled"
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
HOD_TITLE = re.compile(config.HOD_TITLE_PATTERN, re.IGNORECASE)
MAX_DEPARTMENT = 3000      # people walked under one HOD before we stop
MAX_CHAIN = 8              # levels walked up to find someone's HOD

LINE_MANAGER = "line_manager"
HOD = "hod"


class DirectoryUnavailable(Exception):
    """Graph is not configured or did not answer."""


_cache: dict[str, tuple[float, object]] = {}
_lock = threading.Lock()


def configured() -> bool:
    return bool(config.MS_TENANT_ID and config.MS_CLIENT_ID and config.MS_CLIENT_SECRET)


def is_hod_title(title: str | None) -> bool:
    return bool(title and HOD_TITLE.search(title))


def _cached(key: str, build):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
    value = build()
    with _lock:
        _cache[key] = (now + config.ORG_DIRECTORY_CACHE_SECONDS, value)
    return value


def _get(path_or_url: str, params: dict | None = None, headers: dict | None = None) -> dict | None:
    if not configured():
        raise DirectoryUnavailable("MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET are not set")
    url = path_or_url if path_or_url.startswith("http") else f"{_GRAPH}{path_or_url}"
    last: Exception | None = None
    for attempt in range(2):  # Graph occasionally stalls; one retry
        try:
            r = requests.get(url, params=params, timeout=15, headers={
                "Authorization": f"Bearer {teams._token()}", **(headers or {})})
        except requests.RequestException as exc:
            last = exc
            continue
        except Exception as exc:  # noqa: BLE001 — token errors
            raise DirectoryUnavailable(str(exc)) from exc
        if r.status_code == 404:
            return None
        if r.status_code in (429, 503, 504) and attempt == 0:
            time.sleep(1)
            continue
        if not r.ok:
            log.warning("graph GET %s -> %s %s", url.split("?")[0], r.status_code, r.text[:200])
            raise DirectoryUnavailable(f"Graph returned {r.status_code}")
        return r.json()
    raise DirectoryUnavailable(str(last) if last else "Graph did not answer")


def _person(u: dict) -> dict:
    email = (u.get("mail") or u.get("userPrincipalName") or "").strip().lower()
    # Jazz display names read "Full Name/DEPT/CITY"; keep the person's name.
    name = (u.get("displayName") or "").split("/")[0].strip()
    return {
        "id": u.get("id"),
        "name": name or email,
        "email": email,
        "job_title": u.get("jobTitle") or "",
        "department": u.get("department") or "",
        "location": u.get("city") or u.get("officeLocation") or "",
    }


def _short(p: dict | None) -> dict | None:
    return {k: p[k] for k in ("name", "email", "job_title")} if p else None


def _user_by_email(email: str) -> dict | None:
    q = email.replace("'", "''")  # OData string literal escaping
    data = _get("/users", {"$filter": f"mail eq '{q}' or userPrincipalName eq '{q}'",
                           "$select": _USER_FIELDS, "$top": "2"})
    users = [u for u in (data or {}).get("value", []) if u.get("accountEnabled", True)]
    return users[0] if users else None


def search(query: str, limit: int = 10) -> list[dict]:
    """People matching a typed name/email fragment — the interviewer picker's
    typeahead. Searches the Entra/MS Teams directory on display name and email
    (Graph $search token match) and returns each person's name, job title,
    department and the correct email to save. Results are cached briefly so a
    keystroke burst doesn't hammer Graph. Raises DirectoryUnavailable when Graph
    isn't configured/reachable, so the caller can fall back to manual entry."""
    q = (query or "").strip()
    if len(q) < 2:
        return []
    limit = min(max(int(limit or 10), 1), 25)
    safe = q.replace('"', "").replace("\\", "")  # keep out of the $search phrase

    def _run() -> list[dict]:
        data = _get("/users", {
            "$search": f'"displayName:{safe}" OR "mail:{safe}"',
            "$select": _USER_FIELDS,
            "$top": str(limit),
        }, headers={"ConsistencyLevel": "eventual"})
        out: list[dict] = []
        seen: set[str] = set()
        for u in (data or {}).get("value", []):
            if not u.get("accountEnabled", True):
                continue
            p = _person(u)
            if not p["email"] or p["email"] in seen:
                continue
            seen.add(p["email"])
            out.append({k: p[k] for k in ("name", "email", "job_title", "department", "location")})
        return out[:limit]

    return _cached(f"dirsearch:{safe.lower()}:{limit}", _run)


def _direct_reports(user_id: str) -> list[dict]:
    out: list[dict] = []
    data = _get(f"/users/{user_id}/directReports", {"$select": _USER_FIELDS, "$top": "999"})
    while data:
        out += [u for u in data.get("value", [])
                if u.get("@odata.type", "#microsoft.graph.user") == "#microsoft.graph.user"
                and u.get("accountEnabled", True)]
        nxt = data.get("@odata.nextLink")
        data = _get(nxt) if nxt else None
    return out


def _manager(user_id: str) -> dict | None:
    return _get(f"/users/{user_id}/manager", {"$select": _USER_FIELDS})


def _chain_up(user_id: str) -> list[dict]:
    """The person's managers, nearest first, up to and including the first head
    of department (no need to walk on to the CEO)."""
    out, cur = [], user_id
    for _ in range(MAX_CHAIN):
        m = _manager(cur)
        if not m:
            break
        out.append(m)
        if is_hod_title(m.get("jobTitle")):
            break
        cur = m["id"]
    return out


def _department(head_id: str) -> list[dict]:
    """Everyone under a head of department, at any depth, each with who they
    report to and whether they manage people. Breadth-first, a level at a time."""
    people: list[dict] = []
    level = [(head_id, None)]
    seen = {head_id}
    with ThreadPoolExecutor(max_workers=8) as pool:
        while level and len(people) < MAX_DEPARTMENT:
            results = list(pool.map(lambda node: (node, _safe_reports(node[0])), level))
            nxt = []
            for (node_id, _), reports in results:
                for u in reports:
                    if u["id"] in seen:
                        continue
                    seen.add(u["id"])
                    people.append({"user": u, "manager_id": node_id})
                    nxt.append((u["id"], node_id))
            level = nxt
    has_reports = {p["manager_id"] for p in people}
    by_id = {p["user"]["id"]: p["user"] for p in people}
    return [{
        **_person(p["user"]),
        "is_manager": p["user"]["id"] in has_reports,
        "reports_to": _person(by_id[p["manager_id"]])["name"] if p["manager_id"] in by_id else None,
    } for p in people]


def _safe_reports(user_id: str) -> list[dict]:
    try:
        return _direct_reports(user_id)
    except DirectoryUnavailable as exc:
        log.warning("department walk: skipped %s: %s", user_id, exc)
        return []


def lookup(email: str) -> dict | None:
    """
    Anyone in the directory, by work email:
        {name, email, job_title, department, location, is_manager, reports,
         role: "hod" | "line_manager" | None, manager: {...}, hod: {...}}
    `hod` is the person themself when they are a head of department.
    """
    key = (email or "").strip().lower()
    if not EMAIL_RE.match(key):
        return None

    def build():
        u = _user_by_email(key)
        if not u:
            return None
        me = _person(u)
        reports = _direct_reports(u["id"])
        chain = _chain_up(u["id"])
        hod = me if is_hod_title(me["job_title"]) else next(
            (_person(m) for m in chain if is_hod_title(m.get("jobTitle"))), None)
        role = HOD if is_hod_title(me["job_title"]) else (LINE_MANAGER if reports else None)
        return {**me, "is_manager": bool(reports), "reports": len(reports), "role": role,
                "manager": _short(_person(chain[0])) if chain else None, "hod": _short(hod)}

    return _cached(f"lookup:{key}", build)


def find_by_name(name: str, limit: int = 5) -> list[dict]:
    """People whose name is exactly `name` (case-insensitive). Display names are
    "Full Name/DEPT/CITY", so this matches on the part before the first slash."""
    n = " ".join((name or "").split()).strip()
    if len(n) < 3:
        return []

    def build():
        q = n.replace("'", "''")
        data = _get("/users", {"$filter": f"startswith(displayName,'{q}')",
                               "$select": _USER_FIELDS, "$top": "25"})
        out = []
        for u in (data or {}).get("value", []):
            p = _person(u)
            if u.get("accountEnabled", True) and p["name"].lower() == n.lower() and p["email"]:
                out.append(p)
        return out[:limit]

    return _cached(f"name:{n.lower()}", build)


def profile(email: str) -> dict | None:
    """
    A manager's sign-in profile: lookup() plus, for an HOD, their department
    (`team`: everyone under them who manages people). None when the email is not
    in the directory or the person is not a manager.
    Raises DirectoryUnavailable when Graph cannot be asked.
    """
    p = lookup(email)
    if not p or not p["role"]:
        return None
    if p["role"] == HOD:
        dept = department(p["email"])
        team = [m for m in dept if m["is_manager"]]
        team.sort(key=lambda m: m["name"].lower())
        return {**p, "team": team}
    return {**p, "team": []}


def department(email: str) -> list[dict]:
    """Everyone under a head of department (cached)."""
    key = (email or "").strip().lower()

    def build():
        u = _user_by_email(key)
        return _department(u["id"]) if u else []

    return _cached(f"dept:{key}", build)


def scope_emails(email: str, role: str | None) -> set[str]:
    """Whose hiring someone oversees: themself, plus (HOD) everyone in their
    department. Kept server-side — a department can be hundreds of people, too
    many to carry in a sign-in token."""
    key = (email or "").strip().lower()
    out = {key} if key else set()
    if role == HOD and key:
        try:
            out |= {m["email"] for m in department(key) if m["email"]}
        except DirectoryUnavailable as exc:
            log.warning("scope for %s limited to self: %s", key, exc)
    return out
