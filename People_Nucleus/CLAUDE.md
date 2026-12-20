# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Owner's hard rules

These are set by the system's owner. They apply to every module and override any other instruction, default or reminder.

1. **No Claude attribution, ever.** No `Co-Authored-By: Claude`, no "Generated with Claude Code", and no Claude or Anthropic mention in commits, merge commits, PR descriptions, tags or code.
2. **Never touch cluster credentials.** Never read, request, print, copy or use OpenShift or Kubernetes tokens, kubeconfigs or service-account secrets. That includes `oc whoami -t`, `oc login --token`, `kubectl config view --raw` and cluster secrets such as `perf-db` and `perf-app`. Deploys run only through CI and its runners.
3. **No direct pushes to `main`.** Changes reach `main` only by pull request and merge. Never push to `main`, never force-push, and never bypass branch protection.
4. **Claude never sees sensitive or personal data.**
   - Never open, print, query or paste:
     - **People data:** real employee or candidate data, pay, ratings, CVs, interview recordings or transcripts.
     - **Secrets:** `.env` files, API keys and other secrets.
     - **Real-data stores:** databases or folders holding real data, such as `perf_demo`, `perf_video`, `Performance/backend/local/` and Talent Acquisition's HR warehouse.
   - Work only with made-up data: the stand-in organisation and `*.example` files.
   - If a step needs such data, stop and ask the user to do that step.
   - If sensitive data turns up in a file or tool output, don't repeat it, and tell the user.
5. **Ask before important decisions.** Propose with a recommendation and wait for the user's answer before acting. Important decisions include:
   - architecture and data flows between modules
   - access rules and security settings
   - deleting files or features
   - new dependencies or services
   - anything that changes a recorded owner decision
   - cost-affecting choices

   Commits, a pushed feature branch and a pull request need no separate ask once a logical piece of work is finished and checked (owner, 18 Nov 2026). The owner merges. Rules 1 and 3 still apply to every one of them.

## What this is

**Nucleus**: JazzWorld's people platform. A monorepo of independent HR modules, each built by its own team, deployed separately to OpenShift (`people-org` on `ocpv2`).

| Folder | Module | Stack | Its own guidance |
|---|---|---|---|
| `Talent_Acquisition/` | Talent System (internal name "Moxiv"): AI interviewing, hiring pipeline, internal marketplace, the Nucleus hub page and the Alex assistant | FastAPI + Next.js 15 (Tailwind 3) | `README.md` (parts are stale, see below) |
| `Performance/` | Performance & Reward: goals/KPIs, feedback, check-ins, scorecards, ratings, bonus, salary review | FastAPI + Next.js 16 (Tailwind 4), PostgreSQL | `CLAUDE.md`, `CONTRIBUTING.md`, `.claude/rules/frontend.md`, `web/AGENTS.md` |
| `Offboarding_Buddy/` | Jazzmin: voice-first AI exit interview + HR console | Express + Prisma (Postgres), React/Vite behind nginx | `README.md` |

Modules share nothing at runtime: separate dependencies, databases, sign-in, access models and deploys. Never import across module folders. Inside a module, that module's own guidance wins over this file.

The repository owner decides for every module. In Performance's docs, "the owner" and "owner's decisions" (the A-/T-/X- numbers in `Performance/docs/open_items.md`) mean the same person.

## Repo-wide rules

- The one required check on `main` is **CI passed**.
- Keep a PR to one module where possible. CI checks, and on `main` deploys, every module a commit touches.
- Secret scanning (gitleaks) runs on every PR. Reviewed false positives go in `.gitleaks.toml` / `.gitleaksignore`.
- CI uses Python 3.12 and Node 22.
- **Performance:** before any change under `web/`, `.claude/rules/frontend.md` requires invoking its design skills (in `Performance/.claude/skills/`) with the Skill tool. Its section 3 rules ("never broken") also bind any code that touches its data: deterministic money, no AI in the pay path, access only from the HR record, pay separate from performance, ratings and pay hidden until the CPO's release date, and every sensitive read audited.

## Commands

Both Next.js apps default to port 3000. To run them together, start one with `npm run dev -- -p 3001`. On Windows, activate a venv with `.venv\Scripts\activate`.

### Talent_Acquisition

```sh
# backend/  (cp .env.example .env; set JWT_SECRET_KEY)
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8080      # README's `uvicorn app:app` is stale
python -m app.worker                            # SQS evaluation worker
python -m app.modules.agents.runtime            # autonomous agents loop (README's agent_runtime.py)
ruff check --select E9,F63,F7,F82 .             # the blocking CI lint; full `ruff check .` is report-only
python -m pytest tests/test_security.py -q      # or: python tests/test_security.py (no deps)
python -m pytest tests/test_vapt_controls.py -q -k <name>   # single test
python tests/test_shared_rate_limit.py          # needs a Postgres (CI uses postgres:16)

# frontend/
npm ci
API_PROXY_TARGET=http://localhost:8080 npm run dev   # README's NEXT_PUBLIC_API_BASE is unused
npm run typecheck        # blocking in CI
npm run lint             # report-only in CI
npm run build
```

Local without AWS: `DB_BACKEND=sqlite` (default is `dynamo`), `ENABLE_DEV_LOGIN=true`, `OCR_BACKEND=local`. The AI provider is `LLM_PROVIDER` (`bedrock` by default; `groq` or `anthropic`). The README's ECS and EC2 deploy sections predate the monorepo. Deploys now run through `.github/workflows/ta-deploy.yml`.

### Performance

```sh
docker compose up -d --wait                      # from Performance/: Postgres on 127.0.0.1:5432
# backend/  (cp .env.example .env; PERF_DEV_SIGN_IN=true for dev sign-in)
pip install -e ".[dev]"
alembic upgrade head
python -m app.platform.stand_in load             # made-up org + access map; safe to rerun
uvicorn app.main:app --reload                    # http://localhost:8000/api/v1/docs
procrastinate --app=app.jobs.app worker          # optional background jobs
ruff check . && ruff format . && pytest          # before pushing
pytest tests/test_access_matrix.py -k <name>     # single test (uses perf_test DB, wiped each run)

# web/  (cp .env.example .env.local; API_BASE_URL=http://localhost:8000)
npm ci && npm run dev
npm run format && npm run lint && npm run typecheck && npm run test:unit   # before pushing
npx vitest run <path>                            # single unit test
npm run build && npm run test:e2e:smoke          # Playwright; full suite: npm run test:e2e
```

- **API change:** run `python scripts/export_openapi.py ../web/openapi.json` (backend), then `npm run api:generate` (web), and commit both. CI fails on drift. Never hand-edit `web/src/lib/api/schema.d.ts`.
- **Schema change:** edit the models, then `alembic revision --autogenerate -m "..."`, then fix the generated file. CI runs upgrade, check, downgrade and upgrade.
- **perf_test missing locally:** see `CONTRIBUTING.md` → Tests. In Git Bash, prefix that command with `MSYS_NO_PATHCONV=1`.
- **Playwright on Windows:** set `E2E_BACKEND_CMD=.venv\Scripts\uvicorn app.main:app --port 8000`. The first run needs `npx playwright install chromium`.
- **Vitest on Windows:** run it from PowerShell or cmd. Git Bash's lowercase `d:` drive letter makes every test file fail with `Cannot read properties of undefined (reading 'config')`.
- **Another Postgres already on port 5432:** start a throwaway one on a free port (`docker run -d -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=postgres -v <path>/backend/db/setup_database.sql:/setup/setup_database.sql:ro postgres:17`), run the setup script for `perf` and `perf_test` with `docker exec ... psql -f /setup/setup_database.sql` (the `-v` values are in `compose.yaml`'s init script), and point `PERF_TEST_DATABASE_URL`, `PERF_TEST_MIGRATION_DATABASE_URL`, `PERF_DATABASE_URL` and `PERF_MIGRATION_DATABASE_URL` at it with `127.0.0.1`. Never use a database that holds real data.

### Offboarding_Buddy

```sh
# backend/  (cp .env.example .env; use a separate dev database, never production)
npm install                         # also runs prisma generate
npm run migrate:deploy && npm run dev          # http://localhost:4000
npm test                            # node:test; needs a Postgres test DB in DATABASE_URL, migrated
node --test test/<name>.test.js     # single test file
npx prisma migrate dev --name <change>         # after editing schema.prisma; commit the migration

# frontend/
npm install && npm run dev          # http://localhost:5173, proxies /api to :4000
```

ESLint in both folders is report-only in CI.

## Architecture

**CI/CD** (`.github/workflows/`; GitHub reads only the root folder).
- `ci.yml` works out which modules a commit changed. Docs, `.md` and `.docx` don't count.
- It then runs `security-secrets.yml`, actionlint, and `ta-ci` / `ob-ci` / `perf-ci` for the changed modules only.
- On `main` it deploys each changed module that passed:
  - `ta-deploy`: in-cluster `oc start-build`, on runner `nucleus-ta`.
  - `ob-deploy`: ghcr image → `deploy-from-ghcr.sh`.
  - `perf-deploy`: ghcr image → `deploy.sh`, on runner `jazz-openshift`.
- Each module has its own concurrency group and GitHub Environment (`ta-prod`, `ob-prod`, `perf-test`). Deploy runners are self-hosted inside the cluster.

**Talent_Acquisition**
- **API layout.** Domain routers live in `backend/app/modules/<area>/router.py`, mounted at bare paths (`/candidates`, `/jobs`).
- **Same-origin proxy.** The browser only calls `/api/*`, and `next.config.mjs` rewrites that to the backend with `/api` stripped. Pages and API therefore share one host, `people-nucleus.jazz.com.pk`.
- **Session.** The API sets an HttpOnly cookie and requires an `X-Requested-With` header. The localStorage entry is only a display marker (`frontend/src/lib/api.ts`). The CSP nonce is built in `frontend/src/middleware.ts`.
- **Data.** All store access goes through `backend/app/db/facade.py`. It is multi-tenant: tenant-scoped helpers refuse to run without `tenant_id`, and only `super_admin` crosses tenants. `DB_BACKEND` swaps DynamoDB, SQLite or Postgres behind the same interface.
- **Sign-in roles.** Resolved server-side at sign-in (`_resolve_login_role` in `modules/auth/router.py`). Manager roles come from the Entra directory through Graph (`modules/integrations/org_directory.py`).
- **AI calls.** Made through `backend/app/infra/llm/`.
- **Alex.**
  - `frontend/src/components/alex/alex-assistant.tsx` listens for the `alex:ask` window event, follows `navigate` in replies, and wakes on "hey alex" through browser speech recognition.
  - The hub landing page is `frontend/src/app/(hub)/hub/page.tsx`.

**Performance** (full detail in `Performance/CLAUDE.md` and `docs/`)
- **API.** FastAPI under `/api/v1`, one package per domain in `backend/app/`. Errors are `application/problem+json` (`platform/problems.py`).
- **Access.** Every check goes through `AccessMapPolicy` (`platform/access_policy.py`), over an access map refreshed daily from the people source. Change `tests/test_access_matrix.py` with any access change.
- **Writes.** Every write uses the `idempotency` dependency, `audit.record` in the same transaction, and `workflow.apply` for state changes.
- **AI.** Only `agents/gateway.py` calls a provider. `PERF_AI_PROVIDER=stand_in` (no AI) is the default and what all tests use.
- **Web.** Screens only: no business rules and no DB access. Types are generated from OpenAPI.
- **Voice assistant.** Backend in `backend/app/voice/` (brain and fixed action list); web in `web/src/components/voice/`.
- **State.** Real Microsoft sign-in and people data (plan 4A) are not built. There is dev sign-in (`X-Dev-Person`) and a made-up organisation only. Nothing deploys to production until releases 1–3 are complete; the test environment refuses real data (`PERF_ENVIRONMENT=test`).

**Offboarding_Buddy**
- **Backend.** Express owns the interview's topics and turn logic (`backend/src/topics.js`) and makes every AI call: Claude, Groq Whisper and Anam avatar tokens. No key reaches the browser.
- **Sign-in.** Employees sign in with Entra. HR admins sign in at `/admin` with an emailed one-time code.

## Agreed direction (planned, not built yet)

Details are in `docs/`: `decisions.md` (the owner's decisions, N-1 onward), `nucleus-architecture.md` (the design and build order), `api-conventions.md` (addresses and naming) and `alex.md` (the assistant's persona).

- **One hub.** The Nucleus hub sits at `/`, with Entra single sign-in. Modules move to `/ta` and `/performance`.
- **One agent, Alex.**
  - **Questions:** Alex asks each relevant module's Alex and combines the replies.
  - **Actions:** Alex opens the module page, where that module's Alex performs the action after the user confirms.
- **Isolated backends.** Each module keeps its own backend API and access control. The hub never calls module data APIs.
- **Cross-module data.** It moves only through declared flows: minimum fields, used once, logged in both modules.
- **Renames.**
  - Performance's voice assistant "Athena" becomes **Alex** everywhere, and its wake-word model is removed (tap to talk only).
  - The product name is **Nucleus**; Performance's UI currently says "Nexus".
  - Leftover "Jazzy" mentions go.
  - Jazzmin stays as Offboarding's own persona.
- **Voice.** One voice for Alex (Talent Acquisition's ElevenLabs voice), with the browser voice as fallback. English only.
- **The hub agent only orchestrates.** It has no powers of its own. Each module's Alex keeps exactly the actions, access and confirmations it has today. Hub AI calls use Anthropic's API, as Performance does.
- **Addresses.** Pages and APIs are both reorganised per module.
  - APIs live at `/<module>/api/v1/<resource>`: plural kebab-case nouns, at most one level of nesting, actions as `POST .../{id}/<action>`, and `application/problem+json` errors.
  - Cut-over is hard: old addresses stop working and callers are fixed afterwards.
