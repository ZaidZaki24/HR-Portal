# Backend structure — modular monolith

One deployable, clear internal boundaries. A module can be understood, tested,
and eventually extracted without unpicking the rest.

```
app/
├── main.py              Composition root. Builds the FastAPI app, attaches
│                        cross-cutting concerns, mounts one router per module.
│                        No business logic, no route handlers.
│
├── core/                Cross-cutting. Depends on nothing in modules/.
│   ├── config.py        All settings, env-driven
│   ├── auth.py          Token issue/verify, FastAPI dependencies
│   ├── access.py        Object-level authorisation (ownership checks)
│   ├── security.py      Password hashing, rate limiter
│   ├── deps.py          Request helpers shared by routers
│   ├── middleware.py    Body size ceiling, response security headers
│   ├── exceptions.py    Handlers — errors never leak internals
│   ├── preflight.py     Refuses to boot on unsafe configuration
│   ├── schemas.py       Request models for the trust boundaries
│   └── utils.py
│
├── db/                  Persistence
│   ├── facade.py        Backend-agnostic interface (DB_BACKEND)
│   ├── sql.py           SQL Server implementation
│   └── sqlserver.py     Connection pool, driver specifics
│
├── infra/               Outbound adapters. Each swappable by config.
│   ├── llm/             provider (dispatch) · groq · bedrock · guard · prompts
│   ├── storage/         media (dispatch) · blobstore (Postgres)
│   ├── ocr/             local (pypdf + Tesseract)
│   └── email/           notifications
│
└── modules/             Domain. Each: router.py (HTTP) + service.py (logic)
    auth · jobs · candidates · interviews · evaluation · integrity
    agents · workable · analytics · copilot · tenants · integrations
    health · storage
```

## Rules

1. **`modules/` may depend on `core/` and `infra/`, never on another module's
   internals.** Cross-module work goes through that module's service, or is
   composed in `main.py`.
2. **`core/` and `infra/` never import from `modules/`.** If they need to, the
   dependency is pointing the wrong way.
3. **Routers are thin.** HTTP concerns — parsing, status codes, auth
   dependencies — live in `router.py`; decisions live in `service.py`.
4. **Adapters hide their provider.** Callers ask `infra.llm.provider` for a
   completion and never learn whether it came from Groq or Bedrock. That is what
   made switching providers a config change rather than a refactor.

## Entrypoints

| Purpose | Command |
|---|---|
| API | `uvicorn app.main:app` |
| Evaluation worker | `python -m app.worker` |
| Agent runtime | `python -m app.modules.agents.runtime` |
| Nightly Workable sync | `python -m app.modules.workable.daily` |
| Security tests | `python tests/test_security.py` |

`scripts/` holds one-off tooling (seeds, CLI, migrations) and is never imported
by the application.
