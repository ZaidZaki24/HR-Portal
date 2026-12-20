from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

# Every table, so relationships between modules resolve (KpiVersion -> agent_suggestion).
import app.models  # noqa: F401
from app import health
from app.agents import acceptance_routes, forecast_routes
from app.agents import calibration_routes as calibration_agent_routes
from app.agents import increment_routes as increment_agent_routes
from app.agents import routes as agent_routes
from app.bonus import approval_routes as bonus_approval_routes
from app.bonus import pool_routes as bonus_pool_routes
from app.bonus import routes as bonus_routes
from app.checkins import check_in_routes, feedback_routes
from app.config import check_safe_to_start, get_settings
from app.fairness import routes as fairness_routes
from app.goals import kpi_routes, view_routes
from app.goals import routes as goals_routes
from app.history import routes as history_routes
from app.packs import routes as packs_routes
from app.pay import routes as pay_routes
from app.paydata import routes as pay_data_routes
from app.paydispute import routes as pay_dispute_routes
from app.payexplain import routes as pay_explain_routes
from app.payroll import routes as payroll_routes
from app.platform import (
    audit,
    audit_routes,
    break_glass_routes,
    notification_routes,
    problems,
    settings_routes,
)
from app.platform import routes as platform_routes
from app.ratings import calibration_routes as rating_calibration_routes
from app.ratings import routes as rating_routes
from app.reward import routes as reward_routes
from app.salary_review import desk_routes as pay_review_routes
from app.salary_review import routes as salary_review_routes
from app.scorecards import results_routes, veon_routes
from app.scorecards import routes as scorecard_routes
from app.voice import routes as voice_routes

API_PREFIX = "/api/v1"

# Fail closed: an unsafe configuration where real data is stops the start-up.
check_safe_to_start()
# Interactive docs and the schema only on a developer's machine.
_public_docs = not get_settings().deployed

app = FastAPI(
    title="JazzWorld Performance & Reward API",
    version="0.1.0",
    openapi_url=f"{API_PREFIX}/openapi.json" if _public_docs else None,
    docs_url=f"{API_PREFIX}/docs" if _public_docs else None,
    redoc_url=None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

problems.install(app)


@app.middleware("http")
async def audit_channel(request: Request, call_next):
    """A change confirmed on a voice assistant's card is marked in the audit
    log (A-87). Only the one known value counts; it widens nothing."""
    token = audit.CHANNEL.set("voice" if request.headers.get("x-perf-channel") == "voice" else None)
    try:
        return await call_next(request)
    finally:
        audit.CHANNEL.reset(token)


# Every answer holds HR data: never cached, never framed, never sniffed.
_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    for name, value in _SECURITY_HEADERS.items():
        response.headers.setdefault(name, value)
    response.headers.setdefault("Cache-Control", "no-store")
    if not request.url.path.startswith(f"{API_PREFIX}/docs"):
        # JSON only; the dev-only Swagger page loads its own scripts.
        response.headers.setdefault(
            "Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'"
        )
    return response


# Every route documents its errors as problem details (docs/api_contract.md).
for router in (
    health.router,
    platform_routes.router,
    settings_routes.router,
    notification_routes.router,
    # Before the scorecards' own routes: /scorecards/summary and
    # /scorecards/veon/... are not ids.
    veon_routes.router,
    results_routes.router,
    scorecard_routes.router,
    goals_routes.router,
    kpi_routes.router,
    view_routes.router,
    feedback_routes.router,
    check_in_routes.router,
    agent_routes.agents_router,
    agent_routes.router,
    forecast_routes.router,
    acceptance_routes.router,
    break_glass_routes.router,
    audit_routes.router,
    reward_routes.router,
    voice_routes.router,
    pay_data_routes.router,
    bonus_routes.router,
    bonus_pool_routes.router,
    bonus_approval_routes.router,
    salary_review_routes.router,
    pay_review_routes.router,
    payroll_routes.router,
    packs_routes.router,
    increment_agent_routes.router,
    pay_explain_routes.router,
    pay_dispute_routes.router,
    pay_routes.router,
    rating_routes.router,
    rating_calibration_routes.router,
    calibration_agent_routes.router,
    fairness_routes.router,
    history_routes.router,
):
    app.include_router(router, prefix=API_PREFIX, responses=problems.PROBLEM_RESPONSES)
