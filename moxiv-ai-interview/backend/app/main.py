"""
The AI Interview API.

    /api/public/*     open roles, for the candidate landing page
    /api/interview/*  the live interview (candidate session)
    /api/admin/*      roles and results, for Nucleus (X-Moxiv-Api-Key)
    /api/media/*      recordings, CVs and audio, via signed links

Run with:  uvicorn app.main:app --port 8000
"""
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import config, db, retention, security
from app.interview import engine, environment, evaluation
from app.routes import admin, candidate, media
from app.utils import new_id, now_iso

logging.basicConfig(level=logging.INFO,
                    format="%(asctime)s [%(levelname)s] %(name)s | %(message)s")
log = logging.getLogger("interview.api")

# ── Startup ────────────────────────────────────────────────────────────────
_SAMPLE_ROLE = {
    # Interviews each candidate for the role their own CV describes.
    "title": "General interview",
    "department": "",
    "experience_level": "",
    "description": "",
    "required_skills": [],
    "total_questions": 12,
    "language": config.INTERVIEW_LANGUAGE,
    "is_active": True,
    "cv_based": True,
}


def startup():
    # A first run gets one general, CV-tailored role so the candidate page
    # works straight away. Only once — deleting it through the API doesn't bring it back.
    marker = os.path.join(config.DATA_DIR, ".seeded")
    if not os.path.exists(marker):
        if not db.list_all("roles"):
            role_id = new_id("role")
            db.put("roles", role_id, {"role_id": role_id, **_SAMPLE_ROLE,
                                      "created_at": now_iso(), "updated_at": now_iso()})
            log.info("created the default role 'General interview'")
        open(marker, "w").close()

    if config.LLM_PROVIDER == "anthropic" and not config.ANTHROPIC_API_KEY:
        log.warning("ANTHROPIC_API_KEY is not set — interviews will fall back to generic "
                    "questions and evaluations will fail. Add it to backend/.env.")
    if config.LLM_PROVIDER == "groq" and not config.GROQ_API_KEY:
        log.warning("GROQ_API_KEY is not set — interviews will fall back to generic "
                    "questions and evaluations will fail. Add it to backend/.env.")
    if not config.API_KEYS:
        log.warning("No API_KEYS set — Nucleus cannot schedule interviews or read results.")

    evaluation.resume_pending()
    retention.start()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    startup()
    yield


app = FastAPI(
    title="AI Interview API",
    version="1.0",
    # Off by default: an anonymous route map is free reconnaissance.
    docs_url="/api/docs" if config.ENABLE_API_DOCS else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if config.ENABLE_API_DOCS else None,
    lifespan=lifespan,
)

# Deployed, the site and the API share one origin and CORS never applies. In
# local development (website :3000, API :8000) it lets the session cookie through.
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", security.CLIENT_HEADER],
    max_age=600,
)

# Form fields and multipart framing around an uploaded file.
_FORM_OVERHEAD = 64 * 1024


def _body_limit(path: str) -> int:
    """The most a request to `path` may send. Uploads get their own ceilings."""
    if path in ("/api/interview/register", "/api/admin/interviews"):
        return config.MAX_CV_BYTES + _FORM_OVERHEAD
    if path == "/api/interview/environment/capture":
        return config.MAX_ENV_IMAGE_BYTES + _FORM_OVERHEAD
    if path.startswith("/api/interview/recording/"):
        return config.MAX_RECORDING_CHUNK_BYTES
    return config.MAX_JSON_BYTES


class BodyLimit:
    """
    Caps every request body as it streams in. Checking Content-Length alone is
    not enough: a chunked request doesn't send one, and its body would be read
    in full — into memory, or onto disk for a form — before any handler looked.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit = _body_limit(scope["path"])
        declared = dict(scope["headers"]).get(b"content-length")
        if declared is not None and (not declared.isdigit() or int(declared) > limit):
            await JSONResponse({"detail": "Request too large"}, status_code=413)(scope, receive, send)
            return
        seen = 0

        async def capped():
            nonlocal seen
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > limit:
                    # Raised inside the handler's body read, so FastAPI answers 413.
                    raise HTTPException(status_code=413, detail="Request too large")
            return message

        await self.app(scope, capped, send)


app.add_middleware(BodyLimit)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    if (config.ADMIN_API_INTERNAL_ONLY and request.url.path.startswith("/api/admin")
            and security.via_public_route(request.headers)):
        # Nucleus calls from inside the cluster; from the internet this API doesn't exist.
        response = JSONResponse({"detail": "Not Found"}, status_code=404)
    else:
        response = await call_next(request)
    h = response.headers
    h.setdefault("X-Content-Type-Options", "nosniff")
    h.setdefault("Referrer-Policy", "no-referrer")
    h.setdefault("X-Frame-Options", "DENY")
    h.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    # Stored files set their own policy and caching (routes/media.py). Everything
    # else is JSON: never a page, never framed, and — holding candidates'
    # personal data — never cached.
    if not request.url.path.startswith("/api/media/"):
        h.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        h.setdefault("Cache-Control", "no-store")
    return response


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, exc: RequestValidationError):
    # FastAPI's default answer echoes the submitted values back and links the
    # validation library's docs (naming it and its version). Where and what only.
    return JSONResponse(status_code=422, content={"detail": [
        {"loc": list(e.get("loc", ())), "msg": e.get("msg", "Invalid value")}
        for e in exc.errors()]})


@app.exception_handler(engine.InterviewError)
@app.exception_handler(environment.EnvironmentError)
async def interview_error(_request: Request, exc: ValueError):
    return JSONResponse({"detail": str(exc)}, status_code=409)


@app.exception_handler(engine.ServiceUnavailable)
async def service_unavailable(_request: Request, exc: engine.ServiceUnavailable):
    return JSONResponse({"detail": str(exc)}, status_code=503)


app.include_router(candidate.router)
app.include_router(admin.router)
app.include_router(media.router)


@app.get("/api/health")
def health():
    # Public and unauthenticated (the platform's probes call it), so it says
    # only that the API is up — nothing about the model or how it's configured.
    return {"ok": True}
