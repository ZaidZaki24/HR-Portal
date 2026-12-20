"""
Alex's daily allowance per person, set by admins (Admin Console → "Alex usage &
limits").

Every question someone asks Alex (typed or spoken, and each requisition-chat
turn) uses one "text" turn; every reply Alex reads aloud uses one "voice" turn,
because the speech service is the expensive part. Each role has a daily
allowance, and an admin can give one person more, less, or switch Alex off
for them. Allowances reset at midnight Pakistan time. Background assistants
(screening, ranking...) never use anyone's allowance.

Counters are rows in the LlmUsage table (pk "quota#<tenant>#<day>", sk the
person's email), bumped atomically. The settings live on the tenant record
under `alex_limits`.
"""
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException

from app.core import config
from app.core.utils import from_dynamo, to_dynamo
from app.db import facade as db

KINDS = ("text", "voice")
GROUPS = ("employee", "manager", "hr", "admin")
GROUP_LABELS = {"employee": "Employees", "manager": "Line managers / HODs", "hr": "HR / HRBP", "admin": "Admins"}
ROLE_GROUP = {
    "admin": "admin", "super_admin": "admin",
    "hr": "hr", "recruiter": "hr", "tenant_admin": "hr",
    "line_manager": "manager", "hiring_manager": "manager", "hod": "manager",
    "employee": "employee",
}
# None = no limit.
DEFAULTS = {
    "employee": {"text": 20, "voice": 5},
    "manager": {"text": 40, "voice": 10},
    "hr": {"text": 100, "voice": 30},
    "admin": {"text": None, "voice": None},
}
_PKT = timedelta(hours=5)
MAX_LIMIT = 10_000


def group_of(role: str | None) -> str:
    return ROLE_GROUP.get(role or "", "employee")


def today(now: datetime | None = None) -> str:
    """The allowance day, in Pakistan time (where everyone using Nucleus is)."""
    return ((now or datetime.now(timezone.utc)) + _PKT).strftime("%Y-%m-%d")


def resets_at(now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    local = now + _PKT
    midnight = (local + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return (midnight - _PKT).isoformat()


def _clean_limit(v):
    """An allowance: a whole number from 0 to MAX_LIMIT, or None for no limit."""
    if v is None or v == "" or (isinstance(v, str) and v.strip().lower() in ("none", "unlimited", "no limit")):
        return None
    try:
        n = int(float(v))
    except (TypeError, ValueError):
        raise ValueError(f"Not a number: {v!r}")
    if n < 0:
        raise ValueError("A limit can't be negative.")
    return min(n, MAX_LIMIT)


def _whole(v):
    """Stored numbers come back as 3.0; allowances are whole numbers or None."""
    try:
        return None if v is None else int(float(v))
    except (TypeError, ValueError):
        return None


# ── settings ─────────────────────────────────────────────────────────────────
def settings(tenant_id: str) -> dict:
    """Role allowances (defaults filled in) and per-person overrides."""
    raw = {}
    try:
        t = from_dynamo(db.get(config.T_TENANTS, {"tenant_id": tenant_id})) or {}
        raw = t.get("alex_limits") or {}
    except Exception:  # noqa: BLE001 — a settings read must never block Alex
        raw = {}
    roles = {}
    for g in GROUPS:
        stored = (raw.get("roles") or {}).get(g) or {}
        roles[g] = {k: (_whole(stored[k]) if k in stored else DEFAULTS[g][k]) for k in KINDS}
    people = {}
    for email, p in (raw.get("people") or {}).items():
        people[email.lower()] = {"text": _whole(p.get("text")), "voice": _whole(p.get("voice")),
                                 "blocked": bool(p.get("blocked")), "note": p.get("note") or ""}
    return {"roles": roles, "people": people}


def save(tenant_id: str, body: dict) -> dict:
    """Store new allowances. Raises ValueError with a plain message on bad input."""
    current = settings(tenant_id)
    roles = current["roles"]
    for g, lim in ((body or {}).get("roles") or {}).items():
        if g not in GROUPS or not isinstance(lim, dict):
            continue
        for k in KINDS:
            if k in lim:
                roles[g][k] = _clean_limit(lim[k])
    people = current["people"]
    if "people" in (body or {}):
        people = {}
        for email, p in (body.get("people") or {}).items():
            e = str(email or "").strip().lower()
            if "@" not in e or not isinstance(p, dict):
                continue
            people[e] = {"text": _clean_limit(p.get("text")), "voice": _clean_limit(p.get("voice")),
                         "blocked": bool(p.get("blocked")), "note": str(p.get("note") or "")[:200]}
    value = {"roles": roles, "people": people}
    db.update(config.T_TENANTS, {"tenant_id": tenant_id}, "SET alex_limits = :v",
              {":v": to_dynamo(value)})
    return settings(tenant_id)


def limit_for(tenant_id: str, email: str, role: str | None, cfg: dict | None = None) -> dict:
    """This person's allowance today: their own override, else their role's."""
    cfg = cfg or settings(tenant_id)
    g = group_of(role)
    base = cfg["roles"][g]
    own = cfg["people"].get((email or "").lower())
    if own:
        return {"text": own["text"], "voice": own["voice"], "blocked": own["blocked"],
                "source": "person", "group": g}
    return {"text": base["text"], "voice": base["voice"], "blocked": False, "source": "role", "group": g}


# ── counting ─────────────────────────────────────────────────────────────────
def _key(tenant_id: str, email: str, day: str) -> dict:
    return {"pk": f"quota#{tenant_id}#{day}", "sk": (email or "").lower()}


def used(tenant_id: str, email: str, day: str | None = None) -> dict:
    try:
        row = from_dynamo(db.get(config.T_LLM_USAGE, _key(tenant_id, email, day or today()))) or {}
    except Exception:  # noqa: BLE001
        row = {}
    return {k: int(float(row.get(k) or 0)) for k in KINDS}


def _bump(tenant_id: str, me: dict, kind: str) -> None:
    now = datetime.now(timezone.utc).isoformat()
    db.update(config.T_LLM_USAGE, _key(tenant_id, me.get("email") or "", today()),
              "SET #k = if_not_exists(#k, :z) + :one, #r = :r, #n = :n, last_at = :t",
              {":z": 0, ":one": 1, ":r": me.get("role") or "", ":n": me.get("name") or "", ":t": now},
              names={"#k": kind, "#r": "role", "#n": "name"})


def consume(tenant_id: str, me: dict, kind: str) -> dict:
    """Use one turn of `kind` for this person, or refuse with a plain message:
    403 when an admin switched Alex off for them, 429 when today's allowance is
    used up. Returns what is left."""
    email = (me.get("email") or "").lower()
    if "@" not in email:
        # The emergency staff sign-in carries a national ID, not an email: it is
        # never counted (and the ID is never stored).
        return {"kind": kind, "limit": None, "left": None}
    lim = limit_for(tenant_id, email, me.get("role"))
    if lim["blocked"]:
        raise HTTPException(status_code=403, detail={
            "code": "alex_blocked", "kind": kind,
            "message": "An admin has switched Alex off for your account. Ask an admin if you need it."})
    cap = lim[kind]
    if cap is not None:
        n = used(tenant_id, email)[kind]
        if n >= cap:
            what = (("question" if cap == 1 else "questions") + " to Alex") if kind == "text" \
                else (("spoken reply" if cap == 1 else "spoken replies") + " from Alex")
            extra = "" if kind == "text" else " Alex keeps answering in writing and with the basic browser voice."
            raise HTTPException(status_code=429, headers={"Retry-After": "3600"}, detail={
                "code": "alex_limit", "kind": kind, "limit": cap, "resets_at": resets_at(),
                "message": (f"You've used today's {cap} {what}. They reset at midnight (Pakistan time).{extra}"
                            " Ask an admin if you need more.")})
    try:
        _bump(tenant_id, me, kind)
    except Exception:  # noqa: BLE001 — counting must never stop the answer
        pass
    left = None if cap is None else max(0, cap - used(tenant_id, email)[kind])
    return {"kind": kind, "limit": cap, "left": left}


def mine(tenant_id: str, me: dict) -> dict:
    """What the signed-in person has left today (for the Alex panel)."""
    email = (me.get("email") or "").lower()
    lim = limit_for(tenant_id, email, me.get("role"))
    u = used(tenant_id, email) if "@" in email else {k: 0 for k in KINDS}
    return {"blocked": lim["blocked"], "resets_at": resets_at(),
            **{k: {"used": u[k], "limit": lim[k],
                   "left": None if lim[k] is None else max(0, lim[k] - u[k])} for k in KINDS}}


# ── the admin view ───────────────────────────────────────────────────────────
def usage(tenant_id: str, days: int = 1) -> dict:
    """Everyone who used Alex in the last `days` days (1 = today), with today's
    count against their allowance, the period's totals, tokens and cost."""
    days = max(1, min(int(days or 1), 31))
    cfg = settings(tenant_id)
    now = datetime.now(timezone.utc)
    day_keys = [today(now - timedelta(days=i)) for i in range(days)]
    people: dict[str, dict] = {}
    for i, day in enumerate(day_keys):
        try:
            rows = [from_dynamo(r) for r in db.partition_query(config.T_LLM_USAGE, f"quota#{tenant_id}#{day}")]
        except Exception:  # noqa: BLE001
            rows = []
        for r in rows:
            email = (r.get("sk") or "").lower()
            if not email:
                continue
            p = people.setdefault(email, {"email": email, "name": r.get("name") or "", "role": r.get("role") or "",
                                          "today": {"text": 0, "voice": 0}, "period": {"text": 0, "voice": 0},
                                          "last_used": None})
            p["name"] = p["name"] or r.get("name") or ""
            p["role"] = p["role"] or r.get("role") or ""
            for k in KINDS:
                n = int(float(r.get(k) or 0))
                p["period"][k] += n
                if i == 0:
                    p["today"][k] = n
            if r.get("last_at") and (not p["last_used"] or r["last_at"] > p["last_used"]):
                p["last_used"] = r["last_at"]
    # People with an override show up even before they use Alex.
    for email, own in cfg["people"].items():
        people.setdefault(email, {"email": email, "name": "", "role": "", "today": {"text": 0, "voice": 0},
                                  "period": {"text": 0, "voice": 0}, "last_used": None})
    # Tokens and cost per person, from the AI usage records.
    cost: dict[str, dict] = {}
    try:
        from app.infra.llm import usage as llm_usage
        for b in llm_usage.report(days).get("by_user") or []:
            key = (b.get("key") or b.get("user") or "").lower()
            if key:
                cost[key] = b
    except Exception:  # noqa: BLE001
        cost = {}
    out = []
    for email, p in people.items():
        lim = limit_for(tenant_id, email, p["role"], cfg)
        c = cost.get(email) or {}
        out.append({**p, "group": lim["group"], "group_label": GROUP_LABELS[lim["group"]],
                    "limit": {k: lim[k] for k in KINDS}, "blocked": lim["blocked"], "limit_source": lim["source"],
                    "tokens": int(float(c.get("input_tokens") or 0) + float(c.get("output_tokens") or 0)),
                    "cost_usd": c.get("cost_usd"),
                    "at_limit": any(lim[k] is not None and p["today"][k] >= lim[k] for k in KINDS)})
    out.sort(key=lambda p: (-(p["today"]["text"] + p["today"]["voice"]), -(p["period"]["text"] + p["period"]["voice"]), p["email"]))
    totals = {k: sum(p["period"][k] for p in out) for k in KINDS}
    totals["people"] = sum(1 for p in out if p["period"]["text"] or p["period"]["voice"])
    totals["at_limit"] = sum(1 for p in out if p["at_limit"])
    return {"days": days, "today": day_keys[0], "resets_at": resets_at(now), "settings": cfg,
            "groups": GROUP_LABELS, "people": out, "totals": totals}
