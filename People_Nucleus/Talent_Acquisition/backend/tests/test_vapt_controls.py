"""
VAPT hardening regression tests, run against the real HTTP stack.

The API is started with uvicorn on a free local port (SQLite in a temp dir,
local file storage) and called with `requests`, so middleware, headers, routing
and error handling are all in the path, the way a penetration tester sees them.
Outbound effects (directory lookups, email, model calls) are stubbed.

Each test names the OWASP Top 10 (2021/2025) area it guards.

Run:  python tests/test_vapt_controls.py
"""
import json
import os
import socket
import sys
import tempfile
import threading
import time

_TMP = tempfile.mkdtemp()
os.environ.update({
    "APP_ENV": "development",
    "DB_BACKEND": "local",
    "SQLITE_PATH": os.path.join(_TMP, "vapt.db"),
    "STORAGE_BACKEND": "local",
    "LOCAL_BLOB_DIR": os.path.join(_TMP, "blobs"),
    "JWT_SECRET_KEY": "vapt-test-secret-value-that-is-long-enough-123",
    "MANAGER_EMAIL_LOGIN_OPEN": "true",
    "MANAGER_LOGIN_OTP": "true",
    "RATE_LIMIT_ENABLED": "true",
    "LLM_USAGE_ENABLED": "false",
    "ENABLE_API_DOCS": "false",
    "REQUISITION_WEBHOOK_KEY": "the-real-webhook-key-0123456789",
    "CORS_ORIGINS": "http://localhost:3000",
})
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import security  # noqa: E402

os.environ["STAFF_PASSWORD_HASH"] = security.hash_password("Correct-horse-9", iterations=1000)

import requests  # noqa: E402
import uvicorn  # noqa: E402

from app.core import auth, config, netguard, otp  # noqa: E402

# Loaded config before the env var above was set (security imports config).
config.STAFF_PASSWORD_HASH = os.environ["STAFF_PASSWORD_HASH"]
from app.core.utils import to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.infra.storage import media  # noqa: E402
from app.main import app  # noqa: E402
from app.modules.integrations import org_directory as org  # noqa: E402
from app.modules.interviews import scheduling  # noqa: E402
from app.modules.talent_acquisition import careers  # noqa: E402
from app.modules.talent_acquisition import service as ta  # noqa: E402

TENANT = "tenant_demo"
MANAGER = "lm@jazz.com.pk"
ADMIN_CNIC = "6110136307989"

# ── stubs: the directory knows one line manager; email is captured ───────────
org.profile = lambda email: ({"role": "line_manager", "email": MANAGER, "name": "Line Manager",
                              "job_title": "Stream Lead"} if email == MANAGER else None)
org.lookup = org.profile          # the single sign-in asks lookup() (no HOD department walk)
SENT: list[tuple[str, str]] = []
otp.send_code = lambda to, code, **_: SENT.append((to, code))


# ── the server ───────────────────────────────────────────────────────────────
# Meets the careers password policy (VAPT-011: 12+ chars, mixed case, digit, symbol).
STRONG_PASSWORD = "Applicant#2026x"

def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


PORT = _free_port()
BASE = f"http://127.0.0.1:{PORT}"
_server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning",
                                        server_header=False))
threading.Thread(target=_server.run, daemon=True).start()
for _ in range(100):
    try:
        requests.get(BASE + "/health", timeout=1)
        break
    except requests.ConnectionError:
        time.sleep(0.1)


def fresh_limits():
    """Each test starts with empty rate-limit counters."""
    security.limiter = security.RateLimiter()


def staff_token(role="admin", **extra) -> str:
    return auth.create_access_token({"role": role, "tenant_id": TENANT, "sub": "staff-1", **extra})


def local(url: str) -> str:
    """A presigned link, pointed at the test server instead of PUBLIC_API_BASE_URL."""
    return BASE + url[url.index("/blob/"):]


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def code_sent_to(email: str, wait: float = 3.0) -> str | None:
    """The code emailed to `email`, waiting for the send thread (send_code_async)."""
    end = time.time() + wait
    while time.time() < end:
        got = [c for to, c in SENT if to == email]
        if got:
            return got[-1]
        time.sleep(0.05)
    return None


# ── A07: authentication ──────────────────────────────────────────────────────
def test_manager_sign_in_needs_the_emailed_code():
    fresh_limits()
    SENT.clear()
    r = requests.post(BASE + "/auth/manager-login", json={"email": MANAGER})
    assert r.status_code == 200 and r.json().get("otp_required") and "access_token" not in r.json(), r.text
    code = code_sent_to(MANAGER)
    assert code and len(SENT) == 1 and SENT[0][0] == MANAGER, SENT
    wrong = "000000" if code != "000000" else "111111"
    assert requests.post(BASE + "/auth/manager-login", json={"email": MANAGER, "code": wrong}).status_code == 401
    ok = requests.post(BASE + "/auth/manager-login", json={"email": MANAGER, "code": code})
    assert ok.status_code == 200 and ok.json()["access_token"] and ok.json()["role"] == "line_manager"
    again = requests.post(BASE + "/auth/manager-login", json={"email": MANAGER, "code": code})
    assert again.status_code == 401, "a code must work only once"


def test_code_request_reveals_nothing_about_the_address():
    fresh_limits()
    SENT.clear()
    a = requests.post(BASE + "/auth/manager-login", json={"email": MANAGER}).json()
    b = requests.post(BASE + "/auth/manager-login", json={"email": "nobody@jazz.com.pk"}).json()
    assert a == b, (a, b)
    assert code_sent_to(MANAGER)
    assert [to for to, _ in SENT] == [MANAGER], "no code goes to an address that isn't a manager"


def test_code_guessing_is_capped():
    fresh_limits()
    SENT.clear()
    requests.post(BASE + "/auth/manager-login", json={"email": MANAGER})
    code = code_sent_to(MANAGER)
    assert code, "no code was sent"
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(config.OTP_MAX_ATTEMPTS):
        requests.post(BASE + "/auth/manager-login", json={"email": MANAGER, "code": wrong})
    fresh_limits()   # rule out the rate limiter: the code itself must be dead
    r = requests.post(BASE + "/auth/manager-login", json={"email": MANAGER, "code": code})
    assert r.status_code == 401


def test_code_requests_are_rate_limited_per_address():
    fresh_limits()
    codes = [requests.post(BASE + "/auth/manager-login", json={"email": MANAGER}).status_code
             for _ in range(config.RL_OTP_SEND[0] + 1)]
    assert codes[-1] == 429, codes


# ── the single sign-in (/auth/login): one form, the role decided by the server ─
EMPLOYEE = "plain.employee@jazz.com.pk"
GUEST = "contractor@guest.jazz.com.pk"


def unified(email: str, code: str | None = None):
    body = {"email": email} if code is None else {"email": email, "code": code}
    return requests.post(BASE + "/auth/login", json=body)


def unified_sign_in(email: str):
    SENT.clear()
    assert unified(email).json().get("otp_required")
    code = code_sent_to(email)
    assert code, f"no code was sent to {email}"
    return unified(email, code)


def test_single_sign_in_resolves_the_role_on_the_server():
    fresh_limits()
    for email, role in [(MANAGER, "line_manager"), (EMPLOYEE, "employee")]:
        ok = unified_sign_in(email)
        assert ok.status_code == 200 and ok.json()["role"] == role, (email, ok.text)
    saved = config.ADMIN_LOGIN_EMAILS
    config.ADMIN_LOGIN_EMAILS = [*saved, "boss@jazz.com.pk"]
    try:
        ok = unified_sign_in("boss@jazz.com.pk")
        assert ok.status_code == 200 and ok.json()["role"] == "admin", ok.text
    finally:
        config.ADMIN_LOGIN_EMAILS = saved


def test_single_sign_in_keeps_guests_and_switched_off_roles_out():
    fresh_limits()
    SENT.clear()
    # guest.jazz.com.pk is a company domain but not an employee one: no code is
    # sent, and the reply is word for word the one an employee gets.
    assert unified(GUEST).json() == unified(EMPLOYEE).json()
    code = code_sent_to(EMPLOYEE)
    assert code and [to for to, _ in SENT] == [EMPLOYEE], SENT
    assert unified(GUEST, "123456").status_code == 401

    # A code sent while sign-in was open stops working once the switch is off.
    saved = config.EMPLOYEE_EMAIL_LOGIN_OPEN, config.MANAGER_EMAIL_LOGIN_OPEN
    config.EMPLOYEE_EMAIL_LOGIN_OPEN = config.MANAGER_EMAIL_LOGIN_OPEN = False
    try:
        assert unified(EMPLOYEE, code).status_code == 403
        SENT.clear()
        unified(MANAGER)
        assert code_sent_to(MANAGER, wait=0.5) is None, "no code while manager and employee sign-in are off"
    finally:
        config.EMPLOYEE_EMAIL_LOGIN_OPEN, config.MANAGER_EMAIL_LOGIN_OPEN = saved


def test_code_goes_out_before_the_slow_directory_lookup():
    """A slow directory (Graph takes seconds for a manager or HOD) must not hold
    up the code: step 1 answers and emails at once, the role is looked up in the
    background and stored, and step 2 reads it instead of asking again."""
    fresh_limits()
    SENT.clear()
    slow_manager = "slow.hod@jazz.com.pk"
    guest_manager = "slow.lm@guest.jazz.com.pk"
    calls: list[str] = []
    saved = org.lookup

    def slow_lookup(email):
        calls.append(email)
        time.sleep(2)
        return {"role": "hod", "email": email, "name": "Slow Hod", "job_title": "Head of Testing"} \
            if email in (slow_manager, guest_manager) else None

    org.lookup = slow_lookup
    try:
        t = time.time()
        r = unified(slow_manager)
        assert r.status_code == 200 and r.json().get("otp_required"), r.text
        assert time.time() - t < 1.0, f"step 1 waited on the directory: {time.time() - t:.1f}s"
        code = code_sent_to(slow_manager, wait=1.0)
        assert code, "the code must go out without waiting for the directory"
        time.sleep(2.5)                                  # background lookup finishes and is stored
        t = time.time()
        ok = unified(slow_manager, code)
        assert ok.status_code == 200 and ok.json()["role"] == "hod", ok.text
        assert time.time() - t < 1.0, "step 2 asked the directory again instead of using the stored role"
        assert calls.count(slow_manager) == 1, calls

        # Not on an employee domain: only the directory can allow it, so that
        # check runs in the background and the reply is still immediate.
        SENT.clear()
        t = time.time()
        assert unified(guest_manager).json() == unified("someone.else@guest.jazz.com.pk").json()
        assert time.time() - t < 1.5
        assert code_sent_to(guest_manager, wait=4.0), "a directory manager still gets a code"
        time.sleep(2.5)
        assert [to for to, _ in SENT] == [guest_manager], SENT
    finally:
        org.lookup = saved


def test_cnic_only_candidate_sign_in_is_gone():
    fresh_limits()
    r = requests.post(BASE + "/auth/candidate-login", json={"cnic": "3520212345671"})
    assert r.status_code == 404


def test_staff_sign_in_locks_one_account_whatever_the_ip():
    fresh_limits()
    statuses = []
    for i in range(config.RL_LOGIN_ACCOUNT[0] + 1):
        # A fresh "IP" each time (last X-Forwarded-For hop), same account.
        r = requests.post(BASE + "/auth/staff-login", json={"cnic": ADMIN_CNIC, "password": "wrong-password"},
                          headers={"X-Forwarded-For": f"203.0.113.{i}"})
        statuses.append(r.status_code)
    assert statuses[-1] == 429, statuses


def test_sign_out_ends_the_session_on_the_server():
    fresh_limits()
    r = requests.post(BASE + "/auth/staff-login", json={"cnic": ADMIN_CNIC, "password": "Correct-horse-9"})
    token = r.json()["access_token"]
    assert requests.get(BASE + "/tenant/settings", headers=bearer(token)).status_code == 200
    assert requests.post(BASE + "/auth/logout", headers=bearer(token)).status_code == 200
    assert requests.get(BASE + "/tenant/settings", headers=bearer(token)).status_code == 401


def test_link_tokens_are_not_sessions():
    fresh_limits()
    sched = scheduling.schedule_token(TENANT, "intv_1", "cand_1")
    invite = auth.create_invite_token(TENANT, "job_1", "a@b.com")
    for tok in (sched, invite):
        assert requests.get(BASE + "/tenant/settings", headers=bearer(tok)).status_code == 401
    r = requests.post(BASE + "/auth/redeem-invite", json={"invite_token": staff_token()})
    assert r.status_code == 401, "a session token is not an invite"


def test_token_errors_do_not_explain_themselves():
    bad = staff_token()[:-4] + "AAAA"
    r = requests.get(BASE + "/tenant/settings", headers=bearer(bad))
    assert r.status_code == 401 and r.json()["detail"] == "Invalid or expired token"


# ── A01: access control ──────────────────────────────────────────────────────
def test_email_links_do_not_act_when_opened():
    """Mail scanners open links; the GET must only show a button (and escape)."""
    fresh_limits()
    rid, email = "rq_vapt", "approver@jazz.com.pk"
    db.put(config.T_REQUISITIONS, to_dynamo({
        "tenant_id": TENANT, "requisition_id": rid, "status": "PENDING_APPROVAL",
        "job_title": "<script>alert(1)</script>",
        "approvers": [{"email": email, "status": "PENDING"}]}))
    token = ta.make_approval_token(TENANT, rid, email)
    page = requests.get(f"{BASE}/ta/reject/{token}")
    assert page.status_code == 200 and "<form" in page.text
    assert "<script>" not in page.text and "&lt;script&gt;" in page.text
    assert "script-src" not in page.headers["Content-Security-Policy"]
    assert ta.get_requisition(TENANT, rid)["status"] == "PENDING_APPROVAL", "opening the link changed it"
    done = requests.post(f"{BASE}/ta/reject/{token}")
    assert done.status_code == 200 and ta.get_requisition(TENANT, rid)["status"] == ta.REJECTED


def test_public_routes_cannot_name_another_tenant():
    fresh_limits()
    assert requests.get(BASE + "/public/jobs", params={"tenant_id": "tenant_other"}).status_code == 404
    r = requests.post(BASE + "/public/apply", json={"tenant_id": "tenant_other", "job_id": "j",
                                                    "name": "x", "email": "x@y.com"})
    assert r.status_code == 404
    r = requests.post(BASE + "/careers/signup", json={"tenant_id": "tenant_other", "email": "x@y.com",
                                                      "password": STRONG_PASSWORD, "name": "x"})
    assert r.status_code == 404


def test_public_apply_ignores_a_file_key():
    fresh_limits()
    db.put(config.T_JOBS, to_dynamo({"tenant_id": TENANT, "job_id": "job_pub", "title": "Analyst",
                                     "status": "OPEN"}))
    r = requests.post(BASE + "/public/apply", json={
        "job_id": "job_pub", "name": "Eve", "email": "eve@example.com",
        "resume_key": "tenants/tenant_other/interviews/cand_x/cv/resume.pdf"})
    assert r.status_code == 200, r.text
    from app.core.utils import from_dynamo
    cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, TENANT, "candidate_id", r.json()["candidate_id"]))
    assert cand["resume_key"] == ""


def test_careers_accounts_only_see_their_own_files_and_applications():
    fresh_limits()
    me = "applicant@example.com"
    careers.create_account(TENANT, me, STRONG_PASSWORD, "Applicant")
    db.put(config.T_JOBS, to_dynamo({"tenant_id": TENANT, "job_id": "job_c", "title": "Dev", "status": "OPEN"}))
    # Someone else's application with this email address, made elsewhere.
    db.put(config.T_CANDIDATES, to_dynamo({"tenant_id": TENANT, "candidate_id": "cand_other",
                                           "job_id": "job_c", "email": me, "status": "APPLIED"}))
    assert careers.my_applications(TENANT, me) == [], "applications not made from this account leaked"
    out = careers.apply(TENANT, me, "job_c", {"cnic": "3520212345671", "consent": True,
                                              "resume_key": "tenants/tenant_other/x/secret.pdf"})
    from app.core.utils import from_dynamo
    cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, TENANT, "candidate_id", out["candidate_id"]))
    assert cand["resume_key"] == ""
    own = careers.resume_prefix(TENANT, me) + "cv_1.pdf"
    careers.update_profile(TENANT, me, {"resume_key": own})
    assert careers.get_account(TENANT, me)["resume_key"] == own


def test_careers_password_policy():
    assert careers.password_problem("short1")                 # too short
    assert careers.password_problem("onlyletters")            # too short, no digit
    assert careers.password_problem("x1" * 70)                # too long
    assert careers.password_problem("letters123ok!")          # no uppercase
    assert careers.password_problem("Letters123okay")         # no symbol
    assert careers.password_problem("Password@123")           # on the common list
    assert careers.password_problem("Aaaa1111!!xyz")          # four of a kind in a row
    assert careers.password_problem(STRONG_PASSWORD) is None


# ── A10 / SSRF ───────────────────────────────────────────────────────────────
def test_webhooks_cannot_target_internal_addresses():
    fresh_limits()
    for url in ("http://example.com/hook", "https://127.0.0.1/x", "https://169.254.169.254/latest",
                "https://10.0.0.5/x", "https://localhost/x", "https://user:pw@example.com/x",
                "https://example.com:8443/x", "file:///etc/passwd", "gopher://example.com"):
        r = requests.post(BASE + "/integrations/webhooks", json={"url": url, "events": ["*"]},
                          headers=bearer(staff_token()))
        assert r.status_code == 400, (url, r.status_code, r.text)


def test_public_webhook_addresses_pass_and_secrets_are_not_listed():
    real = socket.getaddrinfo
    socket.getaddrinfo = lambda host, *a, **k: (
        [(2, 1, 6, "", ("93.184.215.14", 443))] if host == "hooks.example.com" else real(host, *a, **k))
    try:
        assert netguard.check_url("https://hooks.example.com/x") == "https://hooks.example.com/x"
        r = requests.post(BASE + "/integrations/webhooks", json={"url": "https://hooks.example.com/x",
                                                                "events": ["interview.completed"]},
                          headers=bearer(staff_token()))
        assert r.status_code == 200 and r.json()["secret"], r.text
        listed = requests.get(BASE + "/integrations/webhooks", headers=bearer(staff_token())).json()
        assert listed and all("secret" not in h for h in listed)
    finally:
        socket.getaddrinfo = real


def test_dns_names_for_internal_addresses_are_refused():
    real = socket.getaddrinfo
    socket.getaddrinfo = lambda host, *a, **k: (
        [(2, 1, 6, "", ("10.1.2.3", 443))] if host == "looks-public.example.com" else real(host, *a, **k))
    try:
        try:
            netguard.check_url("https://looks-public.example.com/x")
            raise AssertionError("a name resolving to 10.x was allowed")
        except netguard.BlockedUrl:
            pass
    finally:
        socket.getaddrinfo = real


def test_upstream_paths_cannot_climb():
    for bad in ("/api/admin/interviews/..", "/api/x/../admin", "/api/x%2F..", "/api/x?admin=1", "api/x"):
        try:
            netguard.check_path(bad)
            raise AssertionError(bad)
        except netguard.BlockedUrl:
            pass
    assert netguard.check_path("/api/admin/interviews/int_123") == "/api/admin/interviews/int_123"


def test_inbound_webhook_key_is_required():
    fresh_limits()
    r = requests.post(BASE + "/webhooks/requisition", json={}, headers={"X-Api-Key": "the-real-webhook-key-012345678X"})
    assert r.status_code == 401


# ── A03 / A05: uploads served safely ─────────────────────────────────────────
def test_uploads_cannot_choose_how_they_are_served():
    fresh_limits()
    key = f"tenants/{TENANT}/careers/x/cv_1.pdf"
    put = local(media.blob_backend().presign_put(key, "application/pdf"))
    # A page smuggled in as a PDF is refused outright: its bytes are not a PDF.
    r = requests.put(put, data=b"<html><script>alert(1)</script></html>",
                     headers={"Content-Type": "text/html"})
    assert r.status_code == 415, r.text
    # A real PDF sent claiming to be HTML is kept, and served as the key's type.
    r = requests.put(put, data=b"%PDF-1.4\n%plain cv\n%%EOF\n",
                     headers={"Content-Type": "text/html"})
    assert r.status_code == 200, r.text
    got = requests.get(local(media.blob_backend().presign_get(key)))
    assert got.headers["Content-Type"].startswith("application/pdf")
    assert got.headers["X-Content-Type-Options"] == "nosniff"
    key2 = f"tenants/{TENANT}/careers/x/data.json"
    requests.put(local(media.blob_backend().presign_put(key2, "application/json")), data=b"{}")
    got2 = requests.get(local(media.blob_backend().presign_get(key2)))
    assert got2.headers["Content-Disposition"].startswith("attachment")


def test_upload_size_is_enforced_without_a_declared_length():
    fresh_limits()
    key = f"tenants/{TENANT}/careers/x/big.pdf"
    url = local(media.blob_backend().presign_put(key, "application/pdf"))
    limit = config.BLOB_MAX_BYTES

    def chunks():   # chunked transfer: no Content-Length for the middleware to see
        sent = 0
        while sent <= limit:
            yield b"x" * 1_048_576
            sent += 1_048_576
    r = requests.put(url, data=chunks())
    assert r.status_code == 413


# ── A04: resource use ────────────────────────────────────────────────────────
def test_anonymous_health_checks_run_no_probes():
    from app.infra.llm import provider
    from app.db import sqlserver
    calls = []
    real = (provider.status, sqlserver.status, media.storage_status)
    provider.status = lambda: calls.append("llm") or {"reachable": True}
    sqlserver.status = lambda: calls.append("sql") or {"reachable": True}
    media.storage_status = lambda: calls.append("storage") or {}
    try:
        for p in ("/health/llm", "/health/sql", "/health/storage"):
            r = requests.get(BASE + p)
            assert r.status_code == 200 and r.json() == {"ok": True}
        assert calls == [], calls
        requests.get(BASE + "/health/llm", headers=bearer(staff_token()))
        assert calls == ["llm"]
    finally:
        provider.status, sqlserver.status, media.storage_status = real


def test_ai_endpoints_are_limited_per_user():
    fresh_limits()
    saved = config.RL_AI_USER
    config.RL_AI_USER = (0, 60, 0)   # the next AI call by this user is over the limit
    try:
        r = requests.post(BASE + "/copilot/alex", json={"transcript": "hi"}, headers=bearer(staff_token()))
        assert r.status_code == 429
    finally:
        config.RL_AI_USER = saved


# ── A05: response headers ────────────────────────────────────────────────────
def test_api_responses_are_hardened():
    r = requests.get(BASE + "/tenant/settings", headers=bearer(staff_token()))
    h = r.headers
    assert h["Cache-Control"] == "no-store"
    assert h["X-Content-Type-Options"] == "nosniff" and h["X-Frame-Options"] == "DENY"
    assert "default-src 'none'" in h["Content-Security-Policy"]
    assert "server" not in {k.lower() for k in h}, "the server header names the software"
    for path in ("/docs", "/openapi.json", "/redoc"):
        assert requests.get(BASE + path).status_code == 404


def test_unhandled_errors_do_not_leak_internals():
    r = requests.post(BASE + "/auth/select-role", json={},
                      headers=bearer(auth.create_access_token({"role": "candidate", "tenant_id": TENANT,
                                                               "cnic": "1234567890123"})))
    assert r.status_code == 400 and "Traceback" not in r.text



def test_production_refuses_email_only_manager_sign_in():
    from app.core import preflight
    saved = (config.MANAGER_EMAIL_LOGIN_OPEN, config.MANAGER_LOGIN_OTP)
    config.MANAGER_EMAIL_LOGIN_OPEN, config.MANAGER_LOGIN_OTP = True, False
    try:
        fatal = [m for sev, m in preflight.collect_findings() if sev == "fatal"]
        assert any("MANAGER_LOGIN_OTP" in m for m in fatal), fatal
    finally:
        config.MANAGER_EMAIL_LOGIN_OPEN, config.MANAGER_LOGIN_OTP = saved


# ── A07: browser sessions are HttpOnly cookies, not readable tokens ──────────
BROWSER = {"X-Requested-With": "nucleus"}


def test_browser_sign_in_sets_an_httponly_cookie_and_returns_no_token():
    fresh_limits()
    r = requests.post(BASE + "/auth/staff-login", headers=BROWSER,
                      json={"cnic": ADMIN_CNIC, "password": "Correct-horse-9"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert "access_token" not in body and body["session"]["role"] == "admin"
    cookie = r.headers["set-cookie"]
    assert cookie.startswith(auth.cookie_name("session") + "=")
    low = cookie.lower()
    assert "httponly" in low and "samesite=strict" in low and "path=/" in low


def test_cookie_works_only_with_the_browser_header():
    """Without X-Requested-With a cross-site page could ride the cookie (CSRF)."""
    fresh_limits()
    s = requests.Session()
    s.post(BASE + "/auth/staff-login", headers=BROWSER, json={"cnic": ADMIN_CNIC, "password": "Correct-horse-9"})
    assert s.get(BASE + "/tenant/settings", headers=BROWSER).status_code == 200
    assert s.get(BASE + "/tenant/settings").status_code == 403
    assert s.post(BASE + "/integrations/webhooks", json={"url": "https://x.example/h"}).status_code == 403


def test_sign_out_clears_the_cookie_and_kills_the_token():
    fresh_limits()
    s = requests.Session()
    s.post(BASE + "/auth/staff-login", headers=BROWSER, json={"cnic": ADMIN_CNIC, "password": "Correct-horse-9"})
    stolen = s.cookies.get(auth.cookie_name("session"))
    out = s.post(BASE + "/auth/logout", headers=BROWSER)
    assert out.status_code == 200 and auth.cookie_name("session") not in s.cookies
    replay = requests.get(BASE + "/tenant/settings", headers=BROWSER,
                          cookies={auth.cookie_name("session"): stolen})
    assert replay.status_code == 401, "a copied cookie must stop working at sign-out"


def test_manager_gate_applies_to_cookie_sessions():
    tok = auth.create_access_token({"role": "line_manager", "tenant_id": TENANT, "sub": MANAGER,
                                    "email": MANAGER})
    r = requests.get(BASE + "/tenant/settings", headers=BROWSER, cookies={auth.cookie_name("session"): tok})
    assert r.status_code == 403 and "role" in r.json()["detail"]


def test_careers_and_staff_sessions_are_separate():
    fresh_limits()
    s = requests.Session()
    s.post(BASE + "/careers/signup", headers=BROWSER, json={"email": "cookie@example.com",
                                                            "password": STRONG_PASSWORD, "name": "C"})
    assert s.get(BASE + "/careers/me", headers=BROWSER).status_code == 200
    assert s.get(BASE + "/tenant/settings", headers=BROWSER).status_code in (401, 403)
    s.post(BASE + "/auth/logout?scope=careers", headers=BROWSER)
    assert s.get(BASE + "/careers/me", headers=BROWSER).status_code == 401


def test_production_cookies_are_host_locked_and_secure():
    saved = config.SESSION_COOKIE_SECURE
    config.SESSION_COOKIE_SECURE = True
    try:
        assert auth.cookie_name("session") == "__Host-nucleus_session"
        assert auth.cookie_name("careers") == "__Host-nucleus_careers"
    finally:
        config.SESSION_COOKIE_SECURE = saved


def test_cors_allows_the_browser_header_for_the_app_origin_only():
    pre = {"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET",
           "Access-Control-Request-Headers": "x-requested-with"}
    ok = requests.options(BASE + "/tenant/settings", headers=pre)
    assert ok.status_code == 200 and ok.headers.get("access-control-allow-origin") == "http://localhost:3000"
    evil = requests.options(BASE + "/tenant/settings", headers={**pre, "Origin": "https://evil.example"})
    assert evil.headers.get("access-control-allow-origin") is None

if __name__ == "__main__":
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    _server.should_exit = True
    sys.exit(1 if failed else 0)
