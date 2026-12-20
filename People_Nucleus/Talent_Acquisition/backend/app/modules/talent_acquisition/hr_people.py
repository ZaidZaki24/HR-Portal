"""
Look up a former employee from the synced HR records.

A requisition raised to backfill someone who has resigned names a person the
live company directory (integrations/org_directory.py) no longer carries — it
holds current staff only. Their role still exists in the HR records copied into
Nucleus every night: iHRMS EmpBase, mirrored as `hrsrc_ihrms__dbo__empbase`,
which keeps people after they leave. This reads that copy so Alex can pre-fill
the former role (title, grade, department, division, location) and the hiring
manager does not retype it. Anything the record does not have, Alex asks for in
the chat, exactly as for a new role.

Only the role fields the sync already maps are returned — never CNIC or any
other sensitive column. The set comes from hr_sync/employees.to_profile(), the
same mapping that builds the employee directory, so this never widens it.
"""
import re
import time
from datetime import date

from app.core import config
from app.modules.hr_sync import mirror
from app.modules.hr_sync import employees as hr_emp


def _norm_region(raw) -> str:
    """The raw HR region ("North", "Central A", "South-2") → one of the three the
    off-boarding guide uses. Anything else returns "" so callers fall back safely."""
    s = str(raw or "").strip().lower()
    if s.startswith("north"):
        return "North"
    if s.startswith("south"):
        return "South"
    if s.startswith(("central", "centre", "center")):
        return "Central"
    return ""


def _tenure_years(joined_on) -> int | None:
    """Whole years from an ISO joining date to today, or None when it can't be read."""
    s = str(joined_on or "")[:10]
    try:
        jd = date(int(s[0:4]), int(s[5:7]), int(s[8:10]))
    except (ValueError, TypeError):
        return None
    today = date.today()
    yrs = today.year - jd.year - ((today.month, today.day) < (jd.month, jd.day))
    return yrs if 0 <= yrs <= 60 else None


def _tenure_months(joined_on) -> int | None:
    """Whole months from an ISO joining date to today, or None when it can't be read.
    Lets Jazzmin show real months for someone under a year instead of "0 years"."""
    s = str(joined_on or "")[:10]
    try:
        jd = date(int(s[0:4]), int(s[5:7]), int(s[8:10]))
    except (ValueError, TypeError):
        return None
    today = date.today()
    months = (today.year - jd.year) * 12 + (today.month - jd.month) - (1 if today.day < jd.day else 0)
    return months if 0 <= months <= 720 else None

# The HR copy changes once a day, so a short in-memory cache spares a full-table
# scan on every replacement turn.
_TTL = 600
_cache: dict = {"at": 0.0, "profiles": None}
# Column detection for the copy, cached so a targeted single-email lookup knows
# which JSON keys hold email/region without reading the whole table.
_meta: dict = {"at": 0.0, "mapping": None, "region_col": None, "email_col": None}


def _region_col(columns: list[str]):
    # Region is not one of the mapped role fields (the sync folds it into
    # location), so it is read from the raw REGION column when the table has one.
    return next(
        (c for c in columns if re.sub(r"[^a-z0-9]", "", str(c).lower()) == "region"), None)


def _profile_from(data: dict, mapping: dict, region_col) -> dict | None:
    """Map one raw HR row to the off-boarding profile. Only the role fields —
    to_profile already excludes CNIC and the like."""
    prof = hr_emp.to_profile(data, mapping)
    if not prof or not prof.get("name"):
        return None
    return {
        "name": prof["name"],
        "employee_code": prof.get("employee_code") or "",
        "email": prof.get("email") or "",
        "current_title": prof.get("current_title") or "",
        "department": prof.get("department") or "",
        "division": prof.get("division") or "",
        "grade": prof.get("level") or "",
        "location": prof.get("location") or "",
        "region": _norm_region(data.get(region_col)) if region_col else "",
        "manager": prof.get("manager") or "",
        "manager_email": prof.get("manager_email") or "",
        "joined_on": prof.get("joined_on") or "",
        "left_on": prof.get("left_on") or "",
        "status": prof.get("status") or "",
    }


def _table() -> str:
    """The mirror table for the configured employee source (default iHRMS.dbo.EmpBase)."""
    src = (config.HR_SYNC_EMPLOYEE_SOURCE or "iHRMS.dbo.EmpBase").strip()
    parts = [p for p in src.split(".") if p]
    if len(parts) >= 3:
        database, schema, name = parts[0], parts[1], ".".join(parts[2:])
    elif len(parts) == 2:
        database, schema, name = parts[0], "dbo", parts[1]
    else:
        database, schema, name = "iHRMS", "dbo", parts[0] if parts else "EmpBase"
    return mirror.table_name(database, schema, name)


def _load() -> list[dict]:
    now = time.time()
    if _cache["profiles"] is not None and (now - _cache["at"]) < _TTL:
        return _cache["profiles"]
    profiles: list[dict] = []
    try:
        rows = list(mirror.rows(_table()))
    except Exception:  # noqa: BLE001 — the copy table may not exist until the first sync
        rows = []
    if rows:
        columns = list(rows[0][0].keys())
        mapping = hr_emp.detect(columns)
        region_col = _region_col(columns)
        for data, _removed in rows:
            prof = _profile_from(data, mapping, region_col)
            if prof:
                profiles.append(prof)
    _cache["profiles"] = profiles
    _cache["at"] = now
    return profiles


def _label(p: dict) -> str:
    return f'{p["name"]} ({p["employee_code"]})' if p.get("employee_code") else p["name"]


def separated_lookup(text: str, phrases: list[str]) -> tuple[dict | None, list[dict]]:
    """(best match, ambiguous) for a person named in `text`.

    A record matches when a two/three-word name phrase equals or is contained in
    its name, or when its employee code is mentioned verbatim. When several
    records share the name none is chosen: they come back as `ambiguous` so Alex
    can ask which one. The match is returned with a `label` ("Name (CODE)") for
    the requisition's "replacing" line.
    """
    profiles = _load()
    if not profiles:
        return None, []
    low = (text or "").lower()
    phrases_low = [p.lower() for p in (phrases or []) if p]
    hits: list[dict] = []
    for p in profiles:
        name = p["name"].lower()
        code = p["employee_code"].lower()
        by_name = bool(name) and any(ph == name or ph in name or name in ph for ph in phrases_low)
        by_code = bool(code) and re.search(rf"(?<![\w-]){re.escape(code)}(?![\w-])", low) is not None
        if by_name or by_code:
            hits.append(p)
    # The copy can hold a stale and a current row for one person: collapse by code.
    seen, unique = set(), []
    for p in hits:
        key = p["employee_code"] or p["name"].lower()
        if key in seen:
            continue
        seen.add(key)
        unique.append(p)
    if len(unique) == 1:
        p = dict(unique[0])
        p["label"] = _label(p)
        return p, []
    if len(unique) > 1:
        # An exact full-name match resolves the common "two people, one typed in
        # full" case without an extra question.
        exact = [p for p in unique if p["name"].lower() in phrases_low]
        if len(exact) == 1:
            p = dict(exact[0])
            p["label"] = _label(p)
            return p, []
        amb = [{"name": p["name"], "employee_code": p["employee_code"],
                "former_title": p["current_title"], "department": p["department"],
                "left_on": p["left_on"] or "unknown"} for p in unique[:8]]
        return None, amb
    return None, []


def _detect_meta() -> dict | None:
    """Cached {mapping, region_col, email_col} for the copy, detected from a
    single sampled row. None when the copy is empty / not created yet, so the
    caller falls back to the full scan."""
    now = time.time()
    if _meta["mapping"] is not None and (now - _meta["at"]) < _TTL:
        return _meta
    data = mirror.sample(_table())
    if not data:
        return None
    columns = list(data.keys())
    mapping = hr_emp.detect(columns)
    _meta.update(at=now, mapping=mapping, region_col=_region_col(columns),
                 email_col=mapping.get("email"))
    return _meta


def _targeted(email_key: str) -> list[dict] | None:
    """Matching profiles for one email via a targeted query (no full-table
    scan). None when the lookup can't run (copy empty, no email column, or a
    query error) so the caller falls back to the cached scan; an empty list
    means the query ran and the email simply isn't in the copy."""
    meta = _detect_meta()
    if not meta or not meta.get("email_col"):
        return None
    try:
        raw = list(mirror.rows_where(_table(), meta["email_col"], email_key))
    except Exception:  # noqa: BLE001 — fall back to the scan on any query error
        return None
    out = []
    for data, _removed in raw:
        p = _profile_from(data, meta["mapping"], meta["region_col"])
        if p and p.get("email") == email_key:
            out.append(p)
    return out


def context_by_email(email: str) -> dict | None:
    """The off-boarding context for one employee, by work email, from the HR copy:
    their division, grade, region, tenure (whole years since joining) and line
    manager. Used to personalise the Jazzmin exit interview. Returns None when the
    email isn't in the HR records. Never returns CNIC or any sensitive column.

    When the copy holds more than one row for the person (e.g. a rehire, or a stale
    and a current row), the current/most-recent one is chosen — never the old or
    resigned row."""
    key = (email or "").strip().lower()
    if not key:
        return None
    rows = _targeted(key)
    if rows is None:  # targeted lookup unavailable → fall back to the cached full scan
        rows = [p for p in _load() if p.get("email") == key]
    if not rows:
        return None
    rows.sort(key=lambda p: (p.get("status") == "active", p.get("joined_on") or ""), reverse=True)
    p = rows[0]
    return {
        "division": p.get("division") or "",
        "grade": p.get("grade") or "",
        "location": p.get("location") or "",
        "region": p.get("region") or "",
        "tenure_years": _tenure_years(p.get("joined_on")),
        "tenure_months": _tenure_months(p.get("joined_on")),
        "manager_name": p.get("manager") or "",
        "manager_email": p.get("manager_email") or "",
        "left_on": p.get("left_on") or "",
    }
