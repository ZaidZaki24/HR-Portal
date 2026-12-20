"""
Fill Nucleus's employee directory (MoxivEmployees) from the copied iHRMS EmpBase.

The source's column names aren't known in advance, so each Nucleus field is
matched against the usual HR names (EmpCode / EmployeeCode / EmpNo ...).
HR_SYNC_EMPLOYEE_MAP overrides any of them once the real names are known; the
Admin Console shows which column each field came from.

Rules:
  * Only HR-owned fields are written (name, email, department, title, grade,
    location, manager, dates, status). What employees add themselves (skills,
    aspirations, bio, availability) and what the assistants work out is kept.
  * Active employees are added; someone who leaves stays, marked status "left".
    People who had already left before their first sync aren't added.
  * Employees created by hand in Nucleus (no hr_source) are never touched.
  * Sign-in access is NOT granted: that stays in Admin Console → Manage access.
"""
import json
import logging
import re
from datetime import date, datetime, timezone

from app.core import config
from app.core.utils import from_dynamo, to_dynamo
from app.db import facade as db

log = logging.getLogger("nucleus.hr_sync.employees")

# Nucleus field -> usual source column names (compared lower-case, letters and digits only).
FIELDS = {
    "employee_code": ["empcode", "employeecode", "empno", "employeeno", "employeenumber", "empnumber",
                      "empid", "employeeid", "personnelno", "personnelnumber", "staffno", "staffid",
                      "emp", "code"],
    "name": ["empname", "employeename", "fullname", "displayname", "name"],
    "first_name": ["firstname", "fname", "givenname"],
    "last_name": ["lastname", "lname", "surname", "familyname"],
    "email": ["officialemail", "officeemail", "workemail", "companyemail", "email", "emailaddress",
              "emailid", "mail"],
    "department": ["department", "departmentname", "deptname", "dept", "departmentdesc", "deptdesc"],
    "division": ["division", "divisionname", "function", "functionname", "directorate", "unit", "unitname"],
    "current_title": ["designation", "designationname", "jobtitle", "title", "position", "positionname",
                      "positiontitle", "jobname", "job"],
    "level": ["grade", "gradename", "gradecode", "jobgrade", "paygrade", "band", "level"],
    "location": ["location", "locationname", "worklocation", "city", "station", "office", "region"],
    "manager_code": ["linemanagercode", "linemanagerempcode", "lmcode", "lmempcode", "supervisorcode",
                     "managercode", "reportingtocode", "linemanagerid", "supervisorid", "managerid"],
    "manager": ["linemanagername", "linemanager", "lmname", "supervisorname", "supervisor",
                "managername", "manager", "reportingtoname", "reportingto", "reportsto"],
    "manager_email": ["linemanageremail", "lmemail", "supervisoremail", "manageremail"],
    "joined_on": ["dateofjoining", "doj", "joiningdate", "hiredate", "datejoined", "joindate"],
    "left_on": ["dateofleaving", "dol", "leavingdate", "separationdate", "resignationdate",
                "terminationdate", "exitdate", "lastworkingday", "lwd"],
    "status": ["employeestatus", "empstatus", "employmentstatus", "status", "isactive", "active",
               "activestatus"],
}
# Written by the sync; everything else on the record belongs to someone else.
HR_FIELDS = ("employee_code", "name", "email", "department", "division", "current_title", "level",
             "location", "manager", "manager_code", "manager_email", "joined_on", "left_on",
             "status", "hr_status")

# Status values that mean the person no longer works here (anything else = employed).
_LEFT = {"inactive", "i", "left", "l", "resigned", "terminated", "separated", "retired", "exit",
         "exited", "dismissed", "deceased", "expired", "0", "false", "no", "n"}


def _norm(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", str(name).lower())


def overrides() -> dict:
    try:
        raw = json.loads(config.HR_SYNC_EMPLOYEE_MAP) if config.HR_SYNC_EMPLOYEE_MAP else {}
        return {k: v for k, v in raw.items() if k in FIELDS and isinstance(v, str)}
    except ValueError:
        log.warning("HR_SYNC_EMPLOYEE_MAP is not valid JSON; ignoring it")
        return {}


def detect(columns: list[str]) -> dict:
    """{nucleus_field: source_column} for the columns this table actually has."""
    by_norm = {}
    for c in columns:
        by_norm.setdefault(_norm(c), c)
    out, used = {}, set()
    for field, names in FIELDS.items():
        for n in names:
            col = by_norm.get(n)
            if col and col not in used:
                out[field] = col
                used.add(col)
                break
    for field, col in overrides().items():
        if col in columns:
            out[field] = col
    return out


def _text(v) -> str:
    return "" if v is None else str(v).strip()


def _day(v) -> str:
    s = _text(v)
    return s[:10] if re.match(r"\d{4}-\d{2}-\d{2}", s) else s


def is_active(status, left_on: str) -> bool:
    s = _norm(status) if status is not None else ""
    if s in _LEFT:
        return False
    if left_on and re.match(r"\d{4}-\d{2}-\d{2}", left_on) and not left_on.startswith("1900"):
        if left_on[:10] <= date.today().isoformat():
            return False
    return True          # active, blank or a status we don't recognise: still employed


def employee_id(code: str) -> str:
    return "hr_" + re.sub(r"[^A-Za-z0-9_-]", "_", code)


def to_profile(row: dict, mapping: dict) -> dict | None:
    """The HR fields of one employee, or None when the row has no employee code."""
    get = lambda f: row.get(mapping[f]) if f in mapping else None  # noqa: E731
    code = _text(get("employee_code"))
    if not code:
        return None
    name = _text(get("name")) or " ".join(
        p for p in (_text(get("first_name")), _text(get("last_name"))) if p)
    left_on = _day(get("left_on"))
    raw_status = get("status")
    return {
        "employee_code": code,
        "name": name or code,
        "email": _text(get("email")).lower(),
        "department": _text(get("department")),
        "division": _text(get("division")),
        "current_title": _text(get("current_title")),
        "level": _text(get("level")),
        "location": _text(get("location")),
        "manager": _text(get("manager")),
        "manager_code": _text(get("manager_code")),
        "manager_email": _text(get("manager_email")).lower(),
        "joined_on": _day(get("joined_on")),
        "left_on": left_on,
        "hr_status": _text(raw_status),
        "status": "active" if is_active(raw_status, left_on) else "left",
    }


def apply(tenant: str, source_rows, columns: list[str], source_label: str) -> dict:
    """Upsert MoxivEmployees from (row, removed) pairs. Returns counts + the mapping used."""
    from app.modules.marketplace.service import _completeness

    mapping = detect(columns)
    result = {"mapping": mapping, "added": 0, "updated": 0, "unchanged": 0, "marked_left": 0,
              "skipped_no_code": 0, "skipped_already_left": 0}
    if "employee_code" not in mapping:
        result["error"] = ("Couldn't find the employee number column. Set HR_SYNC_EMPLOYEE_MAP, "
                           'e.g. {"employee_code": "EmpCode"}.')
        return result

    existing = {e["employee_id"]: e for e in
                (from_dynamo(x) for x in db.tenant_query(config.T_EMPLOYEES, tenant))}
    now = datetime.now(timezone.utc).isoformat()
    seen = set()
    # Rows still in the source first, so a removed old copy never outvotes them.
    for row, removed in sorted(source_rows, key=lambda pair: bool(pair[1])):
        prof = to_profile(row, mapping)
        if not prof:
            result["skipped_no_code"] += 1
            continue
        if removed:
            prof["status"] = "left"
        eid = employee_id(prof["employee_code"])
        if eid in seen:
            continue
        seen.add(eid)
        emp = existing.get(eid)
        if emp is None:
            if prof["status"] != "active":
                result["skipped_already_left"] += 1
                continue
            emp = {"tenant_id": tenant, "employee_id": eid, "created_at": now, "skills": [],
                   "aspirations": [], "inferred_skills": [], "career_suggestions": []}
            result["added"] += 1
        elif all((emp.get(f) or "") == (prof.get(f) or "") for f in HR_FIELDS):
            result["unchanged"] += 1
            continue
        else:
            if emp.get("status") != "left" and prof["status"] == "left":
                result["marked_left"] += 1
            result["updated"] += 1
        emp.update(prof)
        emp["hr_source"] = source_label
        emp["hr_synced_at"] = now
        emp["updated_at"] = now
        emp["profile_completeness"] = _completeness(emp)
        db.put(config.T_EMPLOYEES, to_dynamo(emp))

    # Synced employees no longer in the source at all: left.
    for eid, emp in existing.items():
        if emp.get("hr_source") and eid not in seen and emp.get("status") != "left":
            emp.update({"status": "left", "hr_synced_at": now, "updated_at": now})
            db.put(config.T_EMPLOYEES, to_dynamo(emp))
            result["marked_left"] += 1
    return result
