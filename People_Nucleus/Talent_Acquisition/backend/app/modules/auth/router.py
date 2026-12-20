"""
Auth routes.
"""
import json
import logging
import uuid
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import boto3
from fastapi import FastAPI, Depends, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core import config
from app.db import facade as db
from app.db import sqlserver
from app.infra.llm import provider as llm_mod
from app.core import security
from app.modules.agents import approvals
from app.core import access
from app.core import schemas
from app.infra.ocr import local as ocr_local
from app.core import preflight
from app.core import auth
from app.core import login_audit
from app.modules.jobs import service as jobs_mod
from app.modules.candidates import resume as resume_mod
from app.modules.interviews import service as interview_mod
from app.modules.integrity import service as integrity_mod
from app.modules.evaluation import ranking as ranking_mod
from app.modules.tenants import platform_admin
from app.infra.storage import media
from app.modules.candidates import service as crm_mod
from app.modules.candidates import applications
from app.infra.email import notifications
from app.modules.jobs import pipeline as pipeline_mod
from app.modules.analytics import service as analytics_mod
from app.modules.copilot import service as copilot_mod
from app.modules.workable import admin as wk_admin
from app.modules.tenants import service as tenants_mod
from app.modules.integrations import service as integrations_mod
from app.modules.agents import store as agents_store
from app.modules.agents import requisition as agent_requisition
from app.modules.agents import runtime as agent_runtime
from app.modules.interviews import pipeline as interview_pipeline
from app.modules.integrations import teams as teams
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from fastapi import APIRouter, Response
from app.core.deps import (
    audit, rate_limit, is_staff, current_tenant, own_key, own_interview,
    norm_cnic, log, DEV_TENANT, DEV_CNICS, _sqs,
)

router = APIRouter()


@router.post("/auth/staff-login")
def staff_login(body: schemas.StaffLogin, request: Request, response: Response):
    """
    Staff sign-in: CNIC identifies who, password authorises.

    This replaces /auth/dev-login, which accepted a CNIC and nothing else and
    returned an 8-hour admin token. A CNIC is a national identifier, not a
    secret, and the admin's CNIC was additionally shipped to every browser in
    the frontend bundle — so the credential was effectively public.

    Rate limited with a penalty box (see config.RL_LOGIN): five failures from
    an IP and it waits, which is what makes guessing impractical rather than
    just slower.

    Responses are deliberately identical for "unknown CNIC" and "wrong
    password" so this cannot be used to enumerate valid staff identities.
    """
    rate_limit(request, "staff-login", config.RL_LOGIN)
    # Global cap across all callers (keyed on a constant): caps password-spraying
    # throughput and can't be bypassed by rotating X-Forwarded-For or spreading
    # the spray over many CNICs (VAPT-002).
    rate_limit(request, "staff-login-global", config.RL_LOGIN_GLOBAL, subject="all")
    # Per account as well as per IP: spreading guesses over many addresses
    # doesn't get round the limit for one CNIC.
    rate_limit(request, "staff-login-account", config.RL_LOGIN_ACCOUNT, subject=body.cnic)

    if not config.STAFF_PASSWORD_HASH:
        # Fail closed. An unconfigured password must never mean "no password".
        log.error("staff login attempted but STAFF_PASSWORD_HASH is not set")
        raise HTTPException(
            status_code=503,
            detail="Staff sign-in is not configured on this server.")

    cnic = body.cnic          # already digits-only via the schema validator
    password = body.password
    user = DEV_CNICS.get(cnic)

    # An account may carry its own password_hash; otherwise it authenticates with
    # the shared STAFF_PASSWORD_HASH. We always run exactly one verification —
    # including when the CNIC is unknown (against the shared hash) — so the paths
    # take the same time and cannot be distinguished by response latency.
    expected_hash = (user or {}).get("password_hash") or config.STAFF_PASSWORD_HASH
    ok = security.verify_password(password, expected_hash)
    if not user or not ok:
        audit("staff_login_failed", request,
                 cnic_suffix=cnic[-4:] if cnic else None,
                 reason="unknown_cnic" if not user else "bad_password")
        raise HTTPException(status_code=401, detail="Invalid credentials")

    claims = {"role": user["role"], "sub": cnic}
    if user["tenant_id"]:
        claims["tenant_id"] = user["tenant_id"]
    audit("staff_login_ok", request, role=user["role"],
             cnic_suffix=cnic[-4:])
    # Was minutes=480. Now the configured 60, so a stolen token has a much
    # shorter useful life.
    return {**auth.issue_session(request, response, claims), "role": user["role"]}


_CODE_SENT = ("If this email belongs to a line manager or HOD, a 6-digit sign-in code "
              "has been sent to it. Enter the code to continue.")


@router.post("/auth/manager-login")
def manager_login(body: schemas.ManagerLogin, request: Request, response: Response):
    """
    Line manager / HOD sign-in with a work email and an emailed one-time code.

    The email is looked up in the Entra directory: a "Head of …" title makes an
    HOD, anyone else with direct reports is a line manager, anyone else is
    refused (see integrations/org_directory.py).

    Two steps (OWASP A07): {email} sends a code to that mailbox; {email, code}
    signs in. The first step answers the same way for every address, so it
    can't be used to list who the managers are. With MANAGER_LOGIN_OTP off the
    email alone signs in, which production refuses to start with.
    """
    rate_limit(request, "manager-login", config.RL_CANDIDATE_LOGIN)
    rate_limit(request, "manager-login-global", config.RL_LOGIN_GLOBAL, subject="all")
    if not config.MANAGER_EMAIL_LOGIN_OPEN:
        raise HTTPException(status_code=403,
                            detail="Manager email sign-in is not enabled on this server.")
    from app.core import otp
    from app.modules.integrations import org_directory as org

    email = body.email
    if not org.EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Enter a valid work email.")
    # Reject a non-company address up front — the code step never opens for an
    # outsider. (A company address that isn't a manager stays anti-enumeration.)
    if email.strip().lower().split("@")[-1] not in config.COMPANY_EMAIL_DOMAINS:
        raise HTTPException(status_code=400,
                            detail="Use your company email address (e.g. name@jazz.com.pk).")

    # UAT/VAPT allow-list: a listed email is treated as a line manager without an
    # Entra directory entry, so a tester can exercise the full flow. The one-time
    # code is still EMAILED to that address and never returned in the response
    # (VAPT-001) — so only someone who controls the mailbox can sign in. The list
    # is config-gated and empty in production.
    is_test = email.strip().lower() in config.MANAGER_TEST_EMAILS

    def directory_profile():
        if is_test:
            local = email.split("@")[0].replace(".", " ").replace("_", " ").title()
            return {"role": "line_manager", "email": email,
                    "name": local or "Test Manager", "job_title": "Line Manager (UAT)"}
        try:
            return org.profile(email)
        except org.DirectoryUnavailable as exc:
            log.error("manager login: directory unavailable: %s", exc)
            raise HTTPException(status_code=503,
                                detail="The company directory is unavailable. Try again shortly.")

    if config.MANAGER_LOGIN_OTP and not body.code:
        rate_limit(request, "otp-send", config.RL_OTP_SEND, subject=email)
        prof = directory_profile()
        if prof:
            code = otp.issue("manager-login", email)
            # Off-thread: a slow/flaky relay must never hold up the response.
            otp.send_code_async(email, code)
            audit("manager_otp_sent", request, domain=email.split("@")[-1])
        else:
            audit("manager_login_failed", request, reason="not_a_manager",
                  domain=email.split("@")[-1])
        # The one-time code is delivered ONLY to the mailbox — never returned in
        # the response (VAPT-001). The reply is identical whether or not the email
        # is a manager, so it also can't be used to enumerate managers.
        return {"otp_required": True, "detail": _CODE_SENT}

    if config.MANAGER_LOGIN_OTP:
        rate_limit(request, "manager-login-account", config.RL_LOGIN_ACCOUNT, subject=email)
        if not otp.verify("manager-login", email, body.code or ""):
            audit("manager_login_failed", request, reason="bad_code", domain=email.split("@")[-1])
            raise HTTPException(status_code=401, detail="That code is wrong or has expired.")

    prof = directory_profile()
    if not prof:
        audit("manager_login_failed", request, reason="not_a_manager",
              domain=email.split("@")[-1])
        raise HTTPException(status_code=403,
                            detail="This email isn't a line manager or HOD in the company directory.")

    # Scope (an HOD's department) is resolved server-side per request — a
    # department can be hundreds of people, too many for a token.
    claims = {"role": prof["role"], "sub": prof["email"], "email": prof["email"],
              "name": prof["name"], "title": prof["job_title"], "tenant_id": DEV_TENANT}
    audit("manager_login_ok", request, role=prof["role"], domain=email.split("@")[-1])
    return {**auth.issue_session(request, response, claims), "role": prof["role"],
            "name": prof["name"], "email": prof["email"]}


# ═══ Email + one-time-code sign-in: Employee, HR, Admin ════════════════════════
# Three tabs beside the manager flow, all the same two-step email+OTP contract:
#   {email} → a 6-digit code is EMAILED (never returned) → {email, code} signs in.
# The reply to step 1 is identical whatever the email, so it can't enumerate who
# is allowed. Each tab has its own gate (domain / allow-list) and mints its own
# role. (Mirrors manager_login; VAPT-001 anti-enumeration preserved.)
_CODE_SENT_GENERIC = ("If this email is allowed to sign in, a 6-digit code has been "
                      "sent to it. Enter the code to continue.")


def _db_user_role(email: str):
    """The role an Admin has granted this email via a T_USERS row (manage-HR),
    or None. Lets the HR/Admin allow-lists be extended at runtime without a
    redeploy. Disabled rows don't count."""
    try:
        for u in tenants_mod.list_users(DEV_TENANT):
            if (u.get("email") or "").strip().lower() == email \
                    and (u.get("status") or "active") != "disabled":
                return (u.get("role") or "").strip().lower()
    except Exception as exc:  # noqa: BLE001
        log.warning("manage-HR lookup failed: %s", exc)
    return None


def _employee_allowed(email: str) -> bool:
    return email.split("@")[-1] in config.EMPLOYEE_LOGIN_DOMAINS


def _hr_allowed(email: str) -> bool:
    if email in config.HR_LOGIN_EMAILS or email in config.ADMIN_LOGIN_EMAILS:
        return True
    return _db_user_role(email) in ("hr", "admin")


def _hrbp_allowed(email: str) -> bool:
    """A hardcoded HRBP (config.HRBP_BY_DIVISION), scoped to their division(s)."""
    return email in config.HRBP_EMAILS


def _ta_allowed(email: str) -> bool:
    """A hardcoded TA / recruiter (config.TA_BY_DIVISION), scoped to their division(s)."""
    return email in config.TA_EMAILS


def _admin_allowed(email: str) -> bool:
    if email in config.ADMIN_LOGIN_EMAILS:
        return True
    return _db_user_role(email) == "admin"


def _email_otp_login(request: Request, response: Response, *, email: str, code: str | None,
                     open_flag: bool, method: str, purpose: str, is_allowed, role: str):
    """Shared two-step email+OTP sign-in. See block comment above."""
    from app.core import otp
    from app.modules.integrations import org_directory as org

    rate_limit(request, f"{method}-login", config.RL_CANDIDATE_LOGIN)
    rate_limit(request, f"{method}-login-global", config.RL_LOGIN_GLOBAL, subject="all")
    if not open_flag:
        raise HTTPException(status_code=403, detail="This sign-in is not enabled on this server.")

    email = (email or "").strip().lower()
    if not org.EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Enter a valid work email.")
    domain = email.split("@")[-1]
    # Reject a non-company address up front — the code step never opens for an
    # outsider. (Inside the company the per-person check stays anti-enumeration.)
    if domain not in config.COMPANY_EMAIL_DOMAINS:
        raise HTTPException(status_code=400,
                            detail="Use your company email address (e.g. name@jazz.com.pk).")

    # Step 1 — send a code. Answer identically whether or not the email is allowed.
    if not code:
        rate_limit(request, "otp-send", config.RL_OTP_SEND, subject=email)
        if is_allowed(email):
            c = otp.issue(purpose, email)
            # Off-thread: a slow/flaky relay must never hold up the response.
            otp.send_code_async(email, c)
            login_audit.record(DEV_TENANT, email=email, role=role, event="otp_sent",
                               method=method, request=request)
            audit(f"{method}_otp_sent", request, domain=domain)
        else:
            audit(f"{method}_login_failed", request, reason="not_allowed", domain=domain)
        return {"otp_required": True, "detail": _CODE_SENT_GENERIC}

    # Step 2 — verify the code, then re-check eligibility.
    rate_limit(request, f"{method}-login-account", config.RL_LOGIN_ACCOUNT, subject=email)
    if not otp.verify(purpose, email, code):
        login_audit.record(DEV_TENANT, email=email, role=role, event="login_failed",
                           method=method, request=request, detail="bad_code")
        audit(f"{method}_login_failed", request, reason="bad_code", domain=domain)
        raise HTTPException(status_code=401, detail="That code is wrong or has expired.")
    if not is_allowed(email):
        login_audit.record(DEV_TENANT, email=email, role=role, event="login_failed",
                           method=method, request=request, detail="not_allowed")
        audit(f"{method}_login_failed", request, reason="not_allowed", domain=domain)
        raise HTTPException(status_code=403, detail="This email isn't allowed to sign in here.")

    display = email.split("@")[0].replace(".", " ").replace("_", " ").title()
    claims = {"role": role, "sub": email, "email": email, "name": display,
              "tenant_id": DEV_TENANT}
    login_audit.record(DEV_TENANT, email=email, role=role, event="login_ok",
                       method=method, request=request)
    audit(f"{method}_login_ok", request, role=role, domain=domain)
    return {**auth.issue_session(request, response, claims),
            "role": role, "name": display, "email": email}


@router.post("/auth/employee-login")
def employee_login(body: schemas.ManagerLogin, request: Request, response: Response):
    """Any company-domain email + emailed code → an Employee session (Marketplace,
    Referral, Resignation)."""
    return _email_otp_login(request, response, email=body.email, code=body.code,
                            open_flag=config.EMPLOYEE_EMAIL_LOGIN_OPEN, method="employee",
                            purpose="employee-login", is_allowed=_employee_allowed, role="employee")


@router.post("/auth/hr-login")
def hr_login(body: schemas.ManagerLogin, request: Request, response: Response):
    """An allow-listed HR mailbox + emailed code → the full HR view."""
    return _email_otp_login(request, response, email=body.email, code=body.code,
                            open_flag=config.HR_EMAIL_LOGIN_OPEN, method="hr",
                            purpose="hr-login", is_allowed=_hr_allowed, role="hr")


@router.post("/auth/admin-login")
def admin_login(body: schemas.ManagerLogin, request: Request, response: Response):
    """An allow-listed admin mailbox + emailed code → everything HR sees plus the
    Admin console (login/audit history + manage-HR-access)."""
    return _email_otp_login(request, response, email=body.email, code=body.code,
                            open_flag=config.ADMIN_EMAIL_LOGIN_OPEN, method="admin",
                            purpose="admin-login", is_allowed=_admin_allowed, role="admin")


def _resolve_login_role(email: str) -> tuple[str, str, str | None] | None:
    """(role, display name, job title) for the single sign-in, or None when this
    address may not sign in at all. Highest role wins. Each role is granted only
    while its own sign-in is switched on (the *_EMAIL_LOGIN_OPEN settings), so
    those switches keep working as off switches, and the employee role only
    covers EMPLOYEE_LOGIN_DOMAINS (guest.jazz.com.pk is a company domain but not
    an employee one)."""
    name = _display_name(email)
    if config.ADMIN_EMAIL_LOGIN_OPEN and _admin_allowed(email):
        return "admin", name, None
    # HRBP and TA are specific people on a per-division roster, so they win over the
    # generic HR allow-list and sign in with their own division-scoped role.
    if config.HR_EMAIL_LOGIN_OPEN and _hrbp_allowed(email):
        return "hrbp", name, None
    if config.HR_EMAIL_LOGIN_OPEN and _ta_allowed(email):
        return "ta", name, None
    if config.HR_EMAIL_LOGIN_OPEN and _hr_allowed(email):
        return "hr", name, None
    if config.MANAGER_EMAIL_LOGIN_OPEN:
        # Line manager / HOD: the UAT test list, else the company directory. If
        # the directory is unavailable, fall through to employee rather than
        # block sign-in: everyone can at least reach their Employee Lifecycle.
        found = _directory_role(email)
        if found:
            return found
    if config.EMPLOYEE_EMAIL_LOGIN_OPEN and _employee_allowed(email):
        return "employee", name, None
    return None


def _display_name(email: str) -> str:
    return email.split("@")[0].replace(".", " ").replace("_", " ").title()


# The directory answer for sign-in, shared by both API pods. Asking Microsoft
# Graph who a person is takes seconds (user, reports, the manager chain), and the
# in-process cache is per pod, so step 2 often landed on the other pod and paid
# again. Step 1 now looks it up in the background and stores it here; step 2
# reads it. Kept as long as the directory cache (same staleness), in the hidden
# auth-codes table.
def _role_key(email: str) -> dict:
    return {"pk": f"login-role#{email}"}


def _directory_role(email: str) -> tuple[str, str, str | None] | None:
    """(role, name, title) when the directory (or the UAT list) says line
    manager / HOD, else None. A directory outage is not stored, so the next
    sign-in asks again."""
    from app.modules.integrations import org_directory as org

    name = _display_name(email)
    if email in config.MANAGER_TEST_EMAILS:
        return "line_manager", name, "Line Manager (UAT)"
    try:
        row = db.get(config.T_AUTH_CODES, _role_key(email))
        if row and int(row.get("exp") or 0) > time.time():
            return (row["role"], row.get("name") or name, row.get("title")) if row.get("role") else None
    except Exception as exc:  # noqa: BLE001 — a missing hint only costs a lookup
        log.warning("sign-in role hint unreadable for %s: %s", email, exc)
    try:
        # lookup(), not profile(): sign-in needs the role, not an HOD's whole
        # department, which is what made a head of department wait ~6 s.
        p = org.lookup(email)
    except org.DirectoryUnavailable as exc:
        log.warning("unified login: directory unavailable for %s: %s", email, exc)
        return None
    found = (p["role"], p.get("name") or name, p.get("job_title")) if p and p.get("role") else None
    try:
        db.put(config.T_AUTH_CODES, {**_role_key(email),
                                     "role": found[0] if found else None,
                                     "name": found[1] if found else None,
                                     "title": found[2] if found else None,
                                     "exp": int(time.time()) + config.ORG_DIRECTORY_CACHE_SECONDS})
    except Exception as exc:  # noqa: BLE001
        log.warning("sign-in role hint not stored for %s: %s", email, exc)
    return found


def _allowed_without_directory(email: str) -> bool:
    """Would this address get a role without asking the directory? Admin and HR
    lists, the UAT manager list, and any employee domain. Only the rest (e.g.
    a guest-domain manager) needs Graph before a code may be sent."""
    return bool((config.ADMIN_EMAIL_LOGIN_OPEN and _admin_allowed(email))
                or (config.HR_EMAIL_LOGIN_OPEN and _hr_allowed(email))
                or (config.MANAGER_EMAIL_LOGIN_OPEN and email in config.MANAGER_TEST_EMAILS)
                or (config.EMPLOYEE_EMAIL_LOGIN_OPEN and _employee_allowed(email)))


_login_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="login-role")


def _background(fn, *args) -> None:
    """Run off the request thread; if the pool can't take it, run it here."""
    try:
        _login_pool.submit(fn, *args)
    except RuntimeError as exc:  # pool shutting down
        log.warning("sign-in background work not scheduled: %s", exc)
        fn(*args)


def _send_login_code(email: str, request: Request, domain: str) -> None:
    from app.core import otp
    c = otp.issue("login", email)
    otp.send_code_async(email, c)
    login_audit.record(DEV_TENANT, email=email, role="pending", event="otp_sent",
                       method="login", request=request)
    audit("login_otp_sent", request, domain=domain)


def _code_after_directory_check(email: str, request: Request, domain: str) -> None:
    """Background: send a code only if the directory gives this address a role."""
    try:
        if _resolve_login_role(email):
            _send_login_code(email, request, domain)
        else:
            audit("login_failed", request, reason="not_allowed", domain=domain)
    except Exception as exc:  # noqa: BLE001
        log.warning("sign-in code check failed for %s: %s", email, exc)


def _warm_directory_role(email: str) -> None:
    try:
        _directory_role(email)
    except Exception as exc:  # noqa: BLE001
        log.warning("sign-in role warm-up failed for %s: %s", email, exc)


@router.post("/auth/login")
def unified_login(body: schemas.ManagerLogin, request: Request, response: Response):
    """Single sign-in for everyone — one work email + an emailed one-time code.

    The role is resolved server-side, never chosen by the user:
      admin   → on the admin allow-list
      hr      → on the HR allow-list (admins count as HR too)
      manager → a line manager / HOD in the company directory (or the test list)
      employee→ any other address on an employee domain
    Highest wins, and a higher role is a superset of the ones below it (HR sees
    every manager tab; admin sees everything), so one primary role is enough to
    drive the whole portal. See _resolve_login_role for the switches and
    domains. Two steps, anti-enumeration preserved (VAPT-001): {email} answers
    the same whether or not a code was sent; {email, code} signs in."""
    from app.core import otp
    from app.modules.integrations import org_directory as org

    rate_limit(request, "login", config.RL_CANDIDATE_LOGIN)
    rate_limit(request, "login-global", config.RL_LOGIN_GLOBAL, subject="all")

    email = (body.email or "").strip().lower()
    if not org.EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Enter a valid work email.")
    domain = email.split("@")[-1]
    if domain not in config.COMPANY_EMAIL_DOMAINS:
        raise HTTPException(status_code=400,
                            detail="Use your company email address (e.g. name@jazz.com.pk).")

    # Step 1 — email a code to anyone who would get a role. The reply is
    # identical either way, so it says nothing about who may sign in. The code
    # goes out FIRST: the directory lookup (seconds, for managers and HODs) runs
    # in the background and is stored for step 2, instead of holding up the code.
    if not body.code:
        rate_limit(request, "otp-send", config.RL_OTP_SEND, subject=email)
        if _allowed_without_directory(email):
            _send_login_code(email, request, domain)
            if config.MANAGER_EMAIL_LOGIN_OPEN:
                _background(_warm_directory_role, email)
        elif config.MANAGER_EMAIL_LOGIN_OPEN:
            _background(_code_after_directory_check, email, request, domain)
        else:
            audit("login_failed", request, reason="not_allowed", domain=domain)
        return {"otp_required": True, "detail": _CODE_SENT_GENERIC}

    # Step 2 — verify the code, then resolve the highest role (again: a switch
    # or an allow-list may have changed since the code was sent).
    rate_limit(request, "login-account", config.RL_LOGIN_ACCOUNT, subject=email)
    if not otp.verify("login", email, body.code or ""):
        login_audit.record(DEV_TENANT, email=email, role="pending", event="login_failed",
                           method="login", request=request, detail="bad_code")
        audit("login_failed", request, reason="bad_code", domain=domain)
        raise HTTPException(status_code=401, detail="That code is wrong or has expired.")
    resolved = _resolve_login_role(email)
    if not resolved:
        login_audit.record(DEV_TENANT, email=email, role="pending", event="login_failed",
                           method="login", request=request, detail="not_allowed")
        audit("login_failed", request, reason="not_allowed", domain=domain)
        raise HTTPException(status_code=403, detail="This email isn't allowed to sign in here.")
    role, name, title = resolved

    claims = {"role": role, "sub": email, "email": email, "name": name,
              "title": title, "tenant_id": DEV_TENANT}
    login_audit.record(DEV_TENANT, email=email, role=role, event="login_ok",
                       method="login", request=request)
    audit("login_ok", request, role=role, domain=email.split("@")[-1])
    return {**auth.issue_session(request, response, claims),
            "role": role, "name": name, "email": email}


@router.post("/auth/dev-login")
def dev_login_removed():
    """Gone. Kept as an explicit 410 so any caller still using it fails loudly."""
    raise HTTPException(
        status_code=410,
        detail="Removed. Use POST /auth/staff-login with cnic and password.")


@router.post("/auth/candidate-login")
def candidate_login(body: schemas.CandidateLogin, request: Request, response: Response):
    """
    CNIC-only entry. The person must already exist — applications arrive from
    LinkedIn / the careers site (seeded as dummy data for now). Returns every
    role this CNIC applied to; the candidate then picks one.
    """
    rate_limit(request, "candidate-login", config.RL_CANDIDATE_LOGIN)
    # A CNIC is an identifier, not a secret: this route signs in anyone who
    # knows one and returns that person's details. Nothing in the app calls it
    # any more, so it does not exist unless a deployment turns it back on.
    if not config.CANDIDATE_CNIC_LOGIN_ENABLED:
        raise HTTPException(status_code=404, detail="Not Found")
    tenant_id = body.tenant_id or DEV_TENANT
    if tenant_id not in config.PUBLIC_TENANTS:
        raise HTTPException(status_code=404, detail="Not Found")
    cnic = body.cnic

    rows = [from_dynamo(c) for c in db.query_index(
        config.T_CANDIDATES, "cnic-index", "cnic", cnic)
        if c.get("tenant_id") == tenant_id]
    if not rows:
        raise HTTPException(
            status_code=404,
            detail="No application found for this CNIC. Please apply through our careers site first.")

    person = rows[0]
    applications = []
    for r in rows:
        job = jobs_mod.get_job(tenant_id, r.get("job_id")) or {}
        intvs = [from_dynamo(i) for i in db.query_index(
            config.T_INTERVIEWS, "candidate-index", "candidate_id", r["candidate_id"])]
        state = "NOT_STARTED"
        if any(i.get("status") in ("EVALUATING", "COMPLETED") for i in intvs):
            state = "COMPLETED"
        elif any(i.get("status") == "IN_PROGRESS" for i in intvs):
            state = "IN_PROGRESS"
        applications.append({
            "candidate_id": r["candidate_id"], "job_id": r.get("job_id"),
            "job_title": job.get("title"), "technical_domain": job.get("technical_domain"),
            "experience_level": job.get("experience_level"),
            "applied_at": (r.get("created_at") or "")[:10],
            "source": r.get("source"), "state": state,
        })

    # token identifies the PERSON; the role is chosen next
    session = auth.issue_session(request, response, {
        "role": "candidate", "tenant_id": tenant_id, "cnic": cnic, "sub": cnic})
    return {
        **session,
        "person": {"name": person.get("name"), "cnic": cnic, "email": person.get("email"),
                   "headline": person.get("headline"), "location": person.get("location"),
                   "current_company": person.get("current_company")},
        "applications": applications,
    }


@router.post("/auth/select-role")
def select_role(body: dict, request: Request, response: Response):
    """Scope the candidate's token to ONE of the roles they applied to."""
    payload = auth.decode_token(auth.request_token(request))
    if payload.get("role") != "candidate" or not payload.get("cnic"):
        raise HTTPException(status_code=403, detail="Candidate token required")
    tenant_id, cnic = payload["tenant_id"], payload["cnic"]
    candidate_id = str((body or {}).get("candidate_id") or "")
    if not candidate_id:
        raise HTTPException(status_code=400, detail="candidate_id is required")

    rows = [from_dynamo(c) for c in db.query_index(
        config.T_CANDIDATES, "cnic-index", "cnic", cnic)
        if c.get("tenant_id") == tenant_id and c.get("candidate_id") == candidate_id]
    if not rows:
        raise HTTPException(status_code=403, detail="That application isn't yours")
    app_row = rows[0]

    session = auth.issue_session(request, response, {
        "role": "candidate", "tenant_id": tenant_id, "cnic": cnic,
        "candidate_id": candidate_id, "job_id": app_row["job_id"], "sub": candidate_id})
    job = jobs_mod.get_job(tenant_id, app_row["job_id"]) or {}
    return {**session, "candidate_id": candidate_id,
            "job_id": app_row["job_id"], "job_title": job.get("title"),
            "total_questions": job.get("total_questions", config.DEFAULT_TOTAL_QUESTIONS)}


# ═══ Candidate auth (invite link, no OTP) ══════════════════════════════════
@router.post("/auth/logout")
def logout(request: Request, response: Response, scope: str = "session"):
    """End this session on the server: the token stops working now, not when it
    expires, and the browser's cookie is cleared. scope=careers ends the careers
    site session instead. Always succeeds, so a stale or missing token is not
    an error."""
    kind = "careers" if scope == "careers" else "session"
    auth.clear_session(response, kind)
    try:
        claims = auth.decode_token(auth.request_token(request, kind) or "")
    except HTTPException:
        return {"ok": True}
    auth.revoke(claims)
    audit("logout", request, role=claims.get("role"))
    return {"ok": True}


@router.post("/auth/redeem-invite")
def redeem_invite(body: dict, request: Request, response: Response):
    rate_limit(request, "redeem-invite", config.RL_CANDIDATE_LOGIN)
    payload = auth.decode_token(str((body or {}).get("invite_token") or ""), purpose="invite")
    tenant_id, job_id, email = payload["tenant_id"], payload["job_id"], payload["email"]

    # find or create the candidate row for this email+job
    matches = [from_dynamo(c) for c in db.query_index(
        config.T_CANDIDATES, "email-index", "email", email)
        if c.get("tenant_id") == tenant_id and c.get("job_id") == job_id]
    if matches:
        candidate_id = matches[0]["candidate_id"]
    else:
        candidate_id = new_id("cand")
        db.put(config.T_CANDIDATES, to_dynamo({
            "tenant_id": tenant_id, "candidate_id": candidate_id, "email": email,
            "job_id": job_id, "stage": "AI_INTERVIEW", "status": "STARTED",
            "created_at": now_iso()}))

    session = auth.issue_session(request, response, {
        "role": "candidate", "tenant_id": tenant_id,
        "job_id": job_id, "candidate_id": candidate_id, "sub": candidate_id})
    tenant = from_dynamo(db.get(config.T_TENANTS, {"tenant_id": tenant_id})) or {}
    return {**session, "candidate_id": candidate_id,
            "branding": tenant.get("branding", {})}
