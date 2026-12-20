"""
Composition root.

This is the only place that knows the application as a whole. It creates the
FastAPI instance, attaches cross-cutting concerns, and mounts one router per
domain module. It contains no business logic and no route handlers — if you are
tempted to add an endpoint here, it belongs in a module.

Structure (modular monolith):

    app/core/        configuration, auth, authorisation, rate limiting, audit
    app/db/          persistence, with a SQL Server / DynamoDB switch
    app/infra/       outbound adapters — LLM, storage, OCR, email
    app/modules/<x>/ one domain: router.py (HTTP) + service.py (logic)

Modules depend on `core` and `infra`, never on each other's internals. That
boundary is what keeps this a monolith you can reason about rather than a large
file, and it is why any one module could later be lifted out without unpicking
the rest.

Run with:  uvicorn app.main:app
"""
import logging

from dotenv import load_dotenv

load_dotenv()

from app.core import config  # noqa: E402  — must follow load_dotenv
from app.core import middleware as core_middleware  # noqa: E402
from app.core import exceptions as core_exceptions  # noqa: E402
from app.core import preflight  # noqa: E402

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s | %(message)s",
)
log = logging.getLogger("moxiv.api")

# Refuse to start in an unsafe configuration. Deliberately before the app is
# built: a misconfigured production deploy should fail loudly, not serve.
preflight.run()

from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

# Interactive docs and the OpenAPI schema are off unless explicitly enabled.
# At FastAPI's defaults they are anonymous endpoints publishing every route and
# schema — free reconnaissance for anyone probing the service.
_DOCS = config.ENABLE_API_DOCS

app = FastAPI(
    title="IntelligentHr API",
    version="2.0",
    docs_url="/docs" if _DOCS else None,
    redoc_url="/redoc" if _DOCS else None,
    openapi_url="/openapi.json" if _DOCS else None,
)

# ── Cross-cutting concerns ────────────────────────────────────────────────
# Line manager / HOD route gate + activity log first, so it ends up inside CORS
# (see its docstring).
core_middleware.register_scope_gate(app)
# An explicit origin allowlist. This was allow_origins=["*"] with credentials
# enabled, which lets any site on the internet issue authenticated requests on
# a signed-in user's behalf.
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Tenant-Id", "X-Api-Key", "X-Requested-With"],
    max_age=600,
)
core_middleware.register(app)
core_exceptions.register(app)

# ── Domain routers ────────────────────────────────────────────────────────
from app.modules.health.router import router as health_router  # noqa: E402
from app.modules.storage.router import router as storage_router  # noqa: E402
from app.modules.auth.router import router as auth_router  # noqa: E402
from app.modules.jobs.router import router as jobs_router  # noqa: E402
from app.modules.candidates.router import router as candidates_router  # noqa: E402
from app.modules.interviews.router import router as interviews_router  # noqa: E402
from app.modules.agents.router import router as agents_router  # noqa: E402
from app.modules.talent_acquisition.router import router as ta_router  # noqa: E402
from app.modules.marketplace.router import router as marketplace_router  # noqa: E402
from app.modules.workable.router import router as workable_router  # noqa: E402
from app.modules.analytics.router import router as analytics_router  # noqa: E402
from app.modules.copilot.router import router as copilot_router  # noqa: E402
from app.modules.tenants.router import router as tenants_router  # noqa: E402
from app.modules.integrations.router import router as integrations_router  # noqa: E402
from app.modules.activity.router import router as activity_router  # noqa: E402
from app.modules.referrals.router import router as referrals_router  # noqa: E402
from app.modules.hr_sync.router import router as hr_sync_router  # noqa: E402
from app.modules.db_admin.router import router as db_admin_router  # noqa: E402
from app.modules.people.router import router as people_router  # noqa: E402
from app.modules.alumni.router import router as alumni_router  # noqa: E402

# Tags drive the grouping in the generated schema. Paths are unchanged from the
# single-file version — this refactor moves code, not URLs, so no client breaks.
for router, tag in (
    (health_router, "health"),
    (storage_router, "storage"),
    (auth_router, "auth"),
    (jobs_router, "jobs"),
    (candidates_router, "candidates"),
    (interviews_router, "interviews"),
    (agents_router, "agents"),
    (ta_router, "talent-acquisition"),
    (marketplace_router, "marketplace"),
    (workable_router, "workable"),
    (analytics_router, "analytics"),
    (copilot_router, "copilot"),
    (tenants_router, "tenants"),
    (integrations_router, "integrations"),
    (activity_router, "activity"),
    (referrals_router, "referrals"),
    (hr_sync_router, "hr-sync"),
    (db_admin_router, "db-admin"),
    (people_router, "people"),
    (alumni_router, "alumni"),
):
    app.include_router(router, tags=[tag])


@app.on_event("startup")
def _warm_sql():
    """
    Pay the database's one-time costs before the first user request.

    The CREATE-TABLE-IF-NOT-EXISTS check for every table is several DDL round
    trips each, ~200ms apiece across the VPN, and the initial TDS login is a
    couple of seconds more. Left lazy, all of it lands on whoever loads the
    first page after a deploy.

    Runs on a background thread so a slow or unreachable database delays
    nothing — the lazy path still works, this only front-runs it.
    """
    import threading
    import time

    from app.db import sqlserver

    if not (config.DB_BACKEND == "sql" and sqlserver.available()):
        return

    def warm():
        from app.db import sql as db_sql

        started = time.time()
        for name in db_sql.TABLES:
            try:
                db_sql.ensure(name)
            except Exception as exc:  # noqa: BLE001 — never block startup
                log.warning("warmup: %s not ready: %s", name, str(exc)[:120])
        log.info("SQL warmup finished in %.1fs", time.time() - started)

    threading.Thread(target=warm, name="sql-warmup", daemon=True).start()
