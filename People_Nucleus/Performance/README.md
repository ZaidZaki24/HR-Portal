# JazzWorld Performance & Reward System

FastAPI backend (`backend/`), Next.js web app (`web/`) and PostgreSQL in Docker.
This page covers running it locally. Everything else is in [CONTRIBUTING.md](CONTRIBUTING.md).

You need Python 3.12 or later, Node 22 or later, and Docker.

## Every day

You need three things running: the database, the backend and the web app.
Use two terminals, both starting from the repository root.

**Terminal 1: database and backend**

```sh
docker compose up -d --wait        # PostgreSQL on 127.0.0.1:5432
cd backend
source .venv/bin/activate
alembic upgrade head               # only does something after a pull with new migrations
uvicorn app.main:app --reload      # API on http://localhost:8000/api/v1/docs
```

**Terminal 2: web app**

```sh
cd web
npm run dev                        # http://localhost:3000
```

Open http://localhost:3000. The `/status` page shows whether the backend and database are up.
To switch who you are signed in as, press `Ctrl+K` and pick "Act as", or open `/dev/access`.

To stop: `Ctrl+C` in both terminals, then `docker compose stop`.

## First time only

```sh
cp backend/.env.example backend/.env
cp web/.env.example web/.env.local

docker compose up -d --wait

cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
alembic upgrade head
python -m app.platform.stand_in load   # the made-up organisation and who can see what

cd ../web
npm ci
```

Then follow "Every day" above.

## After a `git pull`

| What changed                        | Run                                                      |
| ----------------------------------- | -------------------------------------------------------- |
| `backend/pyproject.toml`            | `pip install -e ".[dev]"` (in `backend/`, venv active)   |
| `backend/migrations/`               | `alembic upgrade head`                                   |
| `web/package.json` or the lock file | `npm ci` (in `web/`)                                     |
| `backend/.env.example`              | copy any new lines into your own `backend/.env`          |

## When it doesn't work

| Problem                                         | Fix                                                                                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `address already in use` on port 8000           | The voice demo's `api` container is probably still running: `docker compose --profile voice stop`. Otherwise find what holds it with `ss -ltnp \| grep 8000`. |
| `address already in use` on port 5432           | Another PostgreSQL is running (a system one, or another project's container). Stop it, or `docker ps` to find it.                                           |
| `ModuleNotFoundError` or `command not found: uvicorn` | The venv isn't active. `source backend/.venv/bin/activate`.                                                                                         |
| Web app says the backend is unreachable         | The backend isn't running, or `web/.env.local` doesn't say `API_BASE_URL=http://localhost:8000`.                                                            |
| No people, or every page says you have no access | The made-up organisation isn't loaded: `python -m app.platform.stand_in load` in `backend/`. Safe to run again.                                           |
| Can't switch person / 401 errors                | `PERF_DEV_SIGN_IN=true` must be in `backend/.env`. Restart the backend after changing it.                                                                   |
| `permission denied` from the database           | Don't grant more rights. Make sure you ran `alembic upgrade head`; if it still fails, it's a bug in a migration.                                            |
| Database is in a strange state                  | Start it from scratch (deletes all local data): `docker compose down -v && docker compose up -d --wait`, then `alembic upgrade head` and `python -m app.platform.stand_in load`. |

## Optional

- **Background worker** (reminders, scheduled jobs), in a third terminal from `backend/` with the venv active: `procrastinate --app=app.jobs.app worker`. The app runs without it; jobs just wait.
- **Voice assistant demo** with real AI and voice: see "Voice demo" below. Without keys it already works in text: press the JazzWorld button bottom right.
- **Tests**: `pytest` in `backend/`; `npm run test:unit` in `web/`.

## Voice demo

ElevenLabs reaches the voice brain (port 8001) through an ngrok tunnel on your own
free static domain, so the address never changes. Only port 8001 is ever tunnelled.

**Once:**

1. Your keys in `backend/.env` (see "The voice assistant (demo)" in [CONTRIBUTING.md](CONTRIBUTING.md)).
2. In the ngrok dashboard, copy your authtoken and claim your free static domain. Then, in the repository root:
   `cp .env.example .env` and fill in `NGROK_AUTHTOKEN` and `NGROK_URL` (this file is for the tunnel only).
3. Start everything (below), then point your ElevenLabs agent at the domain:
   `docker compose exec api python scripts/voice/create_agent.py --brain-url https://<your-name>.ngrok-free.app --agent-id <your agent id>`
   (leave out `--agent-id` to make a new agent, then put the printed id in `backend/.env`).

**Every time:**

```sh
docker compose --profile voice up -d     # database, API :8000, voice brain :8001, tunnel
cd web && npm run build && npm run start # http://localhost:3000
```

If you have a `compose.override.yaml` (the real P&O demo, A-103), the voice profile uses the
`perf_demo` database with its own people and data: don't run `seed_demo.py` (it knows only the
made-up people and answers "Unknown person"), and open http://localhost:3000 without `?year=`.
The voice profile runs the API in Docker, so don't also run `uvicorn` on port 8000.
The API and the brain install their packages each time they start: give them a minute or two
(`docker compose logs -f voice-brain` until "Uvicorn running") before calling Alex.
After sleep or a Wi-Fi change the tunnel reconnects or restarts by itself, on the same address.

**When calls fail:**

```sh
docker compose logs tunnel                                            # why the tunnel stopped
curl -X POST https://<your-name>.ngrok-free.app/v1/chat/completions   # a 401 = tunnel and brain are fine
```

More fixes: [docs/voice_runbook.md](docs/voice_runbook.md), section 6.
