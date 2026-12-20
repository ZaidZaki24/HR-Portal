"""
Startup security preflight — refuse to boot in an unsafe configuration.

Every control in this codebase is switchable by environment variable, which is
what makes them reversible and testable. It is also how they get lost: one
`ENABLE_API_DOCS=true` copied from a dev `.env`, or a `STAFF_PASSWORD_HASH` left
blank, and a hardened build serves an unauthenticated admin surface again.

So the dangerous combinations are checked at import time. In production a
violation raises and the process does not start — a service that refuses to
boot is a visible, fixable outage; a service that boots insecurely is an
incident nobody notices. Outside production the same checks warn loudly.

This is deliberately about CONFIGURATION, not code. It cannot tell you the code
is correct. It tells you the code you wrote is not being run with its
protections turned off.
"""
import logging
import os

from app.core import config

log = logging.getLogger("moxiv.preflight")


class InsecureConfiguration(RuntimeError):
    """Refused to start: a production-unsafe setting was detected."""


def _is_prod() -> bool:
    return config.APP_ENV not in ("dev", "development", "local", "test")


def collect_findings() -> list[tuple[str, str]]:
    """Return [(severity, message)]. severity is 'fatal' or 'warn'."""
    f: list[tuple[str, str]] = []

    # ── Secrets that must never be defaults ────────────────────────────────
    if not config.SECRET_KEY or config.SECRET_KEY.startswith("CHANGE_ME"):
        f.append(("fatal", "JWT_SECRET_KEY is unset or still the placeholder — "
                           "every token would be forgeable."))
    elif len(config.SECRET_KEY) < 32:
        f.append(("fatal", f"JWT_SECRET_KEY is only {len(config.SECRET_KEY)} chars; "
                           "use at least 32 for HS256."))

    # ── Authentication ────────────────────────────────────────────────────
    if not config.STAFF_PASSWORD_HASH and not getattr(config, "STAFF_USERS", None):
        f.append(("fatal", "No staff credentials configured (STAFF_PASSWORD_HASH "
                           "empty). Staff sign-in would be impossible or open."))
    if getattr(config, "ENABLE_DEV_LOGIN", False):
        f.append(("fatal", "ENABLE_DEV_LOGIN is true — that is the passwordless "
                           "login path and must never be on."))
    if config.MANAGER_EMAIL_LOGIN_OPEN and not config.MANAGER_LOGIN_OTP:
        f.append(("fatal", "MANAGER_EMAIL_LOGIN_OPEN is on with MANAGER_LOGIN_OTP off — "
                           "anyone who knows a manager's email could sign in as them."))
    if config.CANDIDATE_CNIC_LOGIN_ENABLED:
        f.append(("warn", "CANDIDATE_CNIC_LOGIN_ENABLED is on: /auth/candidate-login signs "
                          "in anyone who knows a CNIC, which is not a secret."))
    if config.WEBHOOK_ALLOW_HTTP:
        f.append(("warn", "WEBHOOK_ALLOW_HTTP is on: webhook payloads may travel unencrypted."))

    # ── Surface disclosure ────────────────────────────────────────────────
    if config.ENABLE_API_DOCS:
        f.append(("fatal", "ENABLE_API_DOCS is true — /openapi.json would publish "
                           "every route and schema to anonymous callers."))

    # ── CORS ──────────────────────────────────────────────────────────────
    if "*" in config.CORS_ORIGINS:
        f.append(("fatal", "CORS_ORIGINS contains '*' with credentials enabled."))
    for o in config.CORS_ORIGINS:
        if o.startswith("http://") and "localhost" not in o and "127.0.0.1" not in o:
            f.append(("warn", f"CORS origin {o} is plaintext http."))

    # ── Rate limiting and agent gating ────────────────────────────────────
    if not config.RATE_LIMIT_ENABLED:
        f.append(("fatal", "RATE_LIMIT_ENABLED is false — auth endpoints would "
                           "accept unlimited attempts."))
    if not config.SCREENING_REQUIRE_APPROVAL:
        f.append(("warn", "SCREENING_REQUIRE_APPROVAL is false: the agent will "
                          "email candidates and change stages with no human "
                          "review, driven by a score derived from an "
                          "attacker-influencable CV. Document this decision."))

    # ── Token lifetime ────────────────────────────────────────────────────
    if config.ACCESS_TOKEN_EXPIRE_MINUTES > 240:
        f.append(("warn", f"Access tokens live {config.ACCESS_TOKEN_EXPIRE_MINUTES} "
                          "minutes; a stolen one stays useful that long."))

    # ── Secret hygiene on disk ────────────────────────────────────────────
    env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if os.path.exists(env_path):
        mode = os.stat(env_path).st_mode & 0o777
        if mode & 0o077:
            f.append(("warn", f".env is mode {mode:03o}; should be 600 so only the "
                              "service account can read it."))

    # ── Third-party data processing ───────────────────────────────────────
    if config.LLM_PROVIDER == "groq" and _is_prod():
        f.append(("warn", "LLM_PROVIDER=groq sends candidate CVs and transcripts "
                          "to a third party. Confirm a data-processing agreement "
                          "and no-retain terms are in place."))

    return f


def run(strict: bool | None = None) -> list[tuple[str, str]]:
    """
    Execute the preflight. Raises InsecureConfiguration on a fatal finding when
    running in production (or when `strict` is forced True).
    """
    findings = collect_findings()
    strict = _is_prod() if strict is None else strict

    fatal = [m for sev, m in findings if sev == "fatal"]
    warn = [m for sev, m in findings if sev == "warn"]

    for m in warn:
        log.warning("PREFLIGHT: %s", m)
    for m in fatal:
        log.error("PREFLIGHT: %s", m)

    if fatal and strict:
        raise InsecureConfiguration(
            "Refusing to start — insecure configuration:\n  - "
            + "\n  - ".join(fatal)
            + f"\n\n(APP_ENV={config.APP_ENV}. Fix these, or set APP_ENV=development "
              "for local work.)")
    if not findings:
        log.info("PREFLIGHT: all configuration checks passed")
    return findings
