# Nucleus: security controls for VAPT

What the application does to defend itself, mapped to the OWASP Top 10, with
the known residual risks. Each control has an automated regression test.

- Backend: FastAPI (`backend/app`), 213 HTTP endpoints.
- Frontend: Next.js 15 (`frontend/src`).
- Deployment: OpenShift namespace `people-org`. TLS is terminated at the route, and plain HTTP is redirected to HTTPS.

## Endpoint inventory

- **Authenticated:** 181 endpoints, by role:
  - **Staff:** HR admin, line manager, HOD.
  - **Candidate:** an interview session.
  - **Applicant:** a careers-site account.
  - **Platform admin.**
- **Line managers and HODs:** limited by a deny-by-default route gate, plus object-level checks on each requisition, job and candidate. The gate is in `talent_acquisition/scope.py`.
- **Unauthenticated:** 32 endpoints. Each is public by design or protected another way:

| Endpoint(s) | Why there is no session | Protection |
|---|---|---|
| `/health`, `/ready` | Liveness probes | Return a status only |
| `/health/llm`, `/health/sql`, `/health/storage` | Monitoring | Anonymous callers get `{"ok": true}` with no live check run. Detail requires a staff token and is rate limited. |
| `/auth/staff-login`, `/auth/manager-login`, `/careers/login`, `/careers/signup` | Sign-in | Rate limited per IP and per account. Manager sign-in needs an emailed one-time code. |
| `/auth/candidate-login` | Legacy sign-in by CNIC alone | Disabled: returns 404 |
| `/auth/dev-login` | Removed | Returns 410 |
| `/auth/select-role`, `/auth/redeem-invite`, `/auth/logout` | Token-bearing | The token is verified for its purpose |
| `/blob/put/{t}`, `/blob/get/{t}` | Pre-signed file links | HMAC-signed for one key, one operation and an expiry (at most 1 hour) |
| `/ta/approve/{t}`, `/ta/reject/{t}`, `/ta/jd/*/{t}`, `/ta/resignations/route/{t}` | Email decision links | HMAC-signed per approver. Opening a link (GET) only shows a page; the decision is a POST. |
| `/interviews/scheduling/{id}` (and its book/reschedule routes), `/public/interview/go/{t}` | Candidate links | Signed and typed JWT, bound to the interview |
| `/public/jobs`, `/public/jobs/{id}`, `/public/apply`, `/public/feeds/linkedin.xml`, `/public/jobs/linkedin` | Careers site and job feeds | Limited to `PUBLIC_TENANTS`. Apply is rate limited and length-checked. The LinkedIn API accepts Basic auth or a token. |
| `/public/culture-quotient/callback`, `/webhooks/requisition` | Machine-to-machine | Shared secret, compared in constant time; rate limited |

The API schema endpoints (`/docs`, `/redoc`, `/openapi.json`) return 404 in production.

## OWASP Top 10 mapping

### A01 Broken Access Control
- **Tenant isolation:** the tenant comes from the verified token, and a mismatched `X-Tenant-Id` is refused.
- **Object ownership (IDOR):** candidates can act only on their own interviews (`core/access.py`). Storage keys must sit under the caller's own tenant and object prefix, and traversal sequences are rejected.
- **Line managers and HODs:**
  - Any route not on the gate's allowlist is refused (403).
  - An object outside their scope returns 404.
- **Public endpoints:** these act only for tenants listed in `PUBLIC_TENANTS`; any other tenant returns 404.
- **Careers accounts:**
  - An account sees only applications made from that account.
  - A CV key must be one of the account's own uploads.
  - `/public/apply` ignores any file key it is sent.
- **Email approval links:** GET renders a confirmation page and POST makes the decision. Mail scanners such as Safe Links open every link, so a GET that acted would decide on the approver's behalf.
- **Webhooks:** registration is staff-only.

### A02 Cryptographic Failures
- **Transport:** TLS at the OpenShift route, HTTP redirected to HTTPS, and HSTS (`max-age=31536000; includeSubDomains`).
- **Passwords:** PBKDF2-HMAC-SHA256 with 600,000 iterations, a per-password salt, and constant-time comparison.
- **Sign-in codes:** stored only as an HMAC.
- **Session tokens:** HS256 signed with a secret of at least 32 characters (enforced at startup), and must carry `exp` and `iat`.
- **Signed links:** each kind is separated by type (`typ`) or a message prefix, so one kind can't be used as another.
- **Secrets:** held in OpenShift secrets, never in the repo. Gitleaks scans the full history in CI.

### A03 Injection (incl. XSS)
- **Database:** parameterised queries; table names come from code only.
- **HTML pages (XSS):**
  - The API's few HTML pages escape every value and carry `script-src` none.
  - The frontend uses a per-request nonce policy (`script-src 'nonce-…' 'strict-dynamic'`), with no `unsafe-inline` or `unsafe-eval` for scripts.
- **Uploaded files:**
  - The served type comes from the extension of the key the server issued, never from the uploader's `Content-Type`.
  - Only images, audio, video and PDF are shown inline; everything else downloads.
  - `nosniff` is set on every response.
- **AI prompts:** CV text is fenced and checked for injection. Any profile claim the CV doesn't support is dropped (`infra/llm/guard.py`).

### A04 Insecure Design / Unrestricted Resource Consumption
- **Rate limits:**
  - Sign-in: per IP and per account, with a penalty period.
  - Code requests: per email address.
  - AI-backed endpoints: per user.
  - Public apply and webhooks.
- **Shared counters:** rate-limit counters live in Postgres, shared by every API pod. Each check is one atomic upsert timed by the database clock, so a limit holds across the whole deployment, not once per pod. If the database can't be reached, limiting falls back to in-process counters; it never switches off.
- **Health checks:** anonymous callers can't trigger model calls or database probes.
- **Request size:**
  - Request bodies are capped at 1 MB.
  - Uploads are capped as they stream, including chunked uploads that declare no size.
- **AI agents:** screening actions are queued for human approval by default (`SCREENING_REQUIRE_APPROVAL`).

### A05 Security Misconfiguration
- **Startup checks:** production refuses to start with:
  - a default or short JWT secret
  - no staff password
  - API docs enabled
  - wildcard CORS
  - rate limiting off
  - dev login on
  - manager email sign-in without the code step
- **API response headers:**
  - `Content-Security-Policy: default-src 'none'`
  - `X-Frame-Options: DENY`
  - `nosniff`
  - `Referrer-Policy: no-referrer`
  - `Cache-Control: no-store`
  - `Permissions-Policy`
  - COOP
  - HSTS
- **Frontend response headers:**
  - the nonce policy (above)
  - `X-Frame-Options: SAMEORIGIN`
  - `Permissions-Policy` (camera and microphone allowed only for the app itself)
  - HSTS
- **Disclosure:**
  - No `Server` or `X-Powered-By` header.
  - No source maps shipped.
  - Debug console logging stripped from the production bundle.
- **CORS:** explicit origin allowlist with credentials.
- **Containers:**
  - Run as non-root.
  - Pod `securityContext`: no privilege escalation, all capabilities dropped, default seccomp profile.

### A06 Vulnerable and Outdated Components
- CI fails on `npm audit` high or critical findings and on `pip-audit` findings, on every push and weekly. The one documented exception is unreachable.
- Next.js is pinned at 15.5.25.

### A07 Identification and Authentication Failures
- **HR admin:** CNIC plus password, with lockout per account and per IP.
- **Line managers and HODs:**
  - The work email is checked against the Entra directory, and a 6-digit one-time code is emailed to that mailbox.
  - The code is valid for 10 minutes, allows 5 attempts and works once.
  - The response is the same for every address, so it can't be used to list managers.
- **Candidates:** CNIC-only sign-in is disabled.
- **Careers accounts:**
  - Passwords need 10 to 128 characters, with letters and digits.
  - Sign-in takes the same time whether or not the account exists.
- **Sessions:**
  - Short-lived JWTs, delivered to browsers only as cookies. The cookie is `HttpOnly`, `Secure`, `SameSite=Strict` and named with the `__Host-` prefix, which locks it to the API host, HTTPS and path `/`.
  - Page script can't read the token, so cross-site scripting can't steal a session. The browser keeps only a non-secret display marker (role, name, expiry).
  - A cookie is accepted only together with the `X-Requested-With: nucleus` header (CSRF defence). A page on another origin can't add that header without a CORS preflight, which the origin allowlist refuses.
  - Staff and careers sessions use separate cookies.
  - Non-browser clients use `Authorization: Bearer`.
  - Sign-out revokes the token on the server and clears the cookie (`/auth/logout`).
  - `TOKEN_EPOCH` signs everyone out in an incident.
  - Token errors give a generic message.

### A08 Software and Data Integrity Failures
- **Lockfiles:** builds use `npm ci` and pinned requirements; the offline image is built from vetted wheels.
- **Outbound webhooks:** each one gets its own signing secret, and the payload is signed with HMAC-SHA256 (`X-Nucleus-Signature`).
- **AI output:** strict JSON schemas, and scores are clamped to their valid range.

### A09 Security Logging and Monitoring Failures
- Security events go to a dedicated logger (`moxiv.security.audit`) as JSON:
  - failed and successful sign-ins
  - code sends
  - rate-limit hits
  - authorisation denials
  - rejected webhook keys
  - sign-outs
- **Never logged:** credentials, tokens or request bodies.
- **Errors:** unhandled errors return only a reference ID; the full detail is logged against it.
- **Activity log:** every hiring action is recorded with its actor.

### A10 Server-Side Request Forgery
- **Webhook URLs** must:
  - be HTTPS
  - carry no credentials
  - use the default port
  - resolve only to globally routable addresses (no private, loopback, link-local or metadata addresses)
- **Checks:** run at registration and again before every delivery. Redirects are not followed, and an optional host allowlist is available (`WEBHOOK_ALLOWED_HOSTS`).
- **Upstream proxies:** calls to Moxiv and Culture Quotient refuse paths that would leave the intended endpoint (`..`, encoded characters, injected query strings).

## Verifying

```bash
cd backend
python tests/test_vapt_controls.py   # 33 controls, over real HTTP
python tests/test_security.py        # 16 confirmed-vulnerability regressions
DATABASE_URL=postgresql://… python tests/test_shared_rate_limit.py   # one limit across 6 processes
```

All three run in CI (`.github/workflows/security.yml`), alongside dependency audits and secret scanning. CI runs the shared-limit suite against a Postgres service container.

## Residual risks (accepted or planned)

| Risk | Current mitigation | Recommended next step |
|---|---|---|
| HR admin sign-in uses a configured password, not single sign-on | Rate limits per account and per IP; strong hashing | Microsoft Entra ID single sign-on with MFA for all staff |
| Session cookies rely on the frontend and API sharing a site (both under `jazz.com.pk`) | `SameSite=Strict`, host-locked cookie, CSRF header | Keep both hosts under the same registrable domain |
| A manager code request takes longer when a code is actually sent | Same response body; per-address limit | Send the code in the background |
| Email decision links don't expire | Each approver can decide once; the token is HMAC-signed and bound to the approver | Add an expiry to newly issued links |
| Webhook DNS is checked before connecting, leaving a small rebinding window | Re-checked on every delivery; no redirects followed | Pin the resolved address for the connection |
| Some staff endpoints accept free-form JSON bodies | Services pick allowed fields only; 1 MB cap; staff authentication required | Strict request schemas |
| Database traffic inside the namespace is not encrypted (`sslmode=disable`) | The database isn't exposed outside the namespace | Enable TLS on the Postgres service |
| Pod `securityContext` changes are in the manifests but the pipeline applies routes only | Under the restricted-v2 SCC, OpenShift already runs pods as non-root | Run `oc apply -f deploy/openshift/0{5,6,7}-*.yaml` once |

## Production configuration

- **Manager sign-in needs a working mail route:** either `SMTP_RELAY_HOST`, or Microsoft Graph via `CQ_GRAPH_*`. If mail can't be sent, the code request returns 503 and managers can't sign in.
- **Defaults are safe:**
  - `MANAGER_LOGIN_OTP=true`
  - `CANDIDATE_CNIC_LOGIN_ENABLED=false`
  - `PUBLIC_TENANTS=tenant_demo`
  - `WEBHOOK_ALLOW_HTTP=false`
- **Token lifetime:** keep `ACCESS_TOKEN_EXPIRE_MINUTES` at 60 or less.
