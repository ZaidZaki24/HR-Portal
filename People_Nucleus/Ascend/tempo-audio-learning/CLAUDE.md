# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

"Tempo by JazzWorld" — a demo prototype of a screen-free corporate audio learning platform, built to pitch to a CPO (see `docs/extracted_pitch.txt` for the pitch the features map to). Earlier names "TunedIn" and "Riff" still appear in code (e.g. `tunedin_note` fields, `tunedin.db`); they are legacy aliases, not separate features. Windows dev environment; not a git repo.

## Tech Stack

- Frontend: React 19 (plain JSX), Vite 8, Tailwind CSS v4, `lucide-react` icons, `canvas-confetti`, oxlint.
- Backend: Python FastAPI + Uvicorn, SQLModel over SQLite, scikit-learn (recommendations), `google-genai` (optional Gemini quizzes).

## Commands

Start both servers concurrently (opens two PowerShell windows: backend on 8000, frontend on 5173): `.\run.ps1` or `run.bat` from the repo root.

Backend (from `backend/`, uses the checked-in `venv`):
- Run: `.\venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload` (Swagger at `/docs`)
- Install deps: `.\venv\Scripts\pip.exe install -r requirements.txt`
- Integration test (needs backend running; uses `requests`, which is not in requirements.txt): `.\venv\Scripts\python.exe test_integration.py`. It is a single script of sequential asserts against the live API, not pytest — it mutates DB state (logs hours, passes checkpoint for user 1/track 1).
- Regenerate seed TTS audio into `frontend/public/audio`: `python generate_audio.py` (requires `edge_tts`, not in requirements.txt).

Frontend (from `frontend/`):
- `npm run dev` (port 5173), `npm run build`, `npm run lint` (oxlint, config in `.oxlintrc.json`), `npm run preview`.

Database (no Alembic/migrations; the schema comes from SQLModel `create_all` on startup):
- Apply a model change: stop the backend, delete `backend/tempo.db`, restart. The schema is recreated and re-seeded.
- Reset data without a restart: `POST http://127.0.0.1:8000/api/reset-demo`, which drops all tables, recreates them from the current models and re-seeds.
- Inspect: `.\venv\Scripts\python.exe -c "import sqlite3; print(sqlite3.connect('tempo.db').execute('select name from sqlite_master').fetchall())"` from `backend/`.

## Architecture

**Request flow:** the frontend calls relative `/api/...` URLs; `vite.config.js` proxies `/api` to `127.0.0.1:8000`. The backend also mounts `frontend/public` (and its `audio/`, `covers/`, `avatars/` subdirs) as static routes, so media lives in the frontend tree and is written there by upload endpoints (`/api/admin/upload-track`, `/api/user/upload-avatar`), which also copy into `frontend/dist` if it exists. Note the admin upload path hardcodes `E:\Tempo\frontend\public\...`.

**Backend (`backend/`):**
- `main.py` — all FastAPI routes in one file. Several routes have duplicate aliases (e.g. `/api/checkpoints/...` and `/api/checkpoint/...`, `PUT /api/user/profile` and `POST /api/user/update-profile`) — keep both when editing, the frontend may use either.
- `models.py` — SQLModel tables (`User`, `AudioTrack`, `LeaderEndorsement`, `ListeningSession`, `UserTrackProgress`, `TelemetryLog`) plus request schemas. JSON-array fields (`skill_tags`, `key_takeaways`, `recommended_for_roles`) are stored as JSON strings.
- `database.py` — SQLite at `backend/tempo.db` (`tunedin.db` is stale). There are no real migrations: `create_all` won't alter existing tables. For a new nullable column, add it to `ADDED_COLUMNS` and it gets `ALTER TABLE`d in on startup. For anything bigger, delete `tempo.db` or call `POST /api/reset-demo` (which drops all tables and re-seeds).
- `seed_data.py` — seeds 3 demo users (L1, L2, Executive; user id 1 is the default), catalogue, leader endorsements and sample progress on startup, but only if the track table is empty.
- `gemini_service.py` — checkpoint quiz generation via `google-genai` (`gemini-2.5-flash`) when `GEMINI_API_KEY` is set (loaded via `python-dotenv`); otherwise falls back to the `CURATED_CHECKPOINTS` bank keyed by track category.
- Roles: only `org_level == "Executive"` users can upload (`/api/admin/upload-track` needs `user_id` and returns 403 otherwise). Uploads record `AudioTrack.uploaded_by_user_id`, and `/api/executive/{user_id}/content-insights` reports listeners, minutes, completions and checkpoint results for that executive's uploads, excluding the author's own listening. The frontend shows Upload and "My content" only to executives. A leader who is also a user always shows their profile avatar (`leader_avatar_map`).
- Recommendations (`/api/recommendations/{user_id}`) use scikit-learn TF-IDF + cosine similarity over `skill_tags`, filtered by the user's `org_level` against each track's `target_level_min/max` (`LEVEL_HIERARCHY` L1 < L2 < L3 < L4 < Executive), with a 15% boost for leader-endorsed tracks.

**Pitch "crediting rules" (core domain logic, spans frontend and backend):**
- Only active playback counts: `AudioContext.jsx` sends `POST /api/telemetry/heartbeat` with real `active_seconds` and a `speed_multiplier` (dev time-warp toggle); the backend credits `active_seconds * speed_multiplier` simulated seconds.
- 30-minute auto-pause: enforced client-side in `AudioContext.jsx` (1800 simulated seconds of unverified playback → pause + `AutoPauseModal`).
- Checkpoint: 3-question quiz + reflection note + "Try Monday" action; passing awards the verified-listened badge.
- 50% audio cap: `User.annual_hours_cap` = `annual_target_hours` (40) × `max_audio_cap_pct` (0.5) = 20h; the heartbeat clamps `audio_hours_logged` at the cap and returns `cap_reached`.

**Frontend (`frontend/src/`):**
- `context/AudioContext.jsx` is the central store (`useAudio()`): current user/profile switching, the `<audio>` element and playback state, dev speed, telemetry/heartbeat loops, auto-pause, and profile refetches. Most cross-component state lives here; `App.jsx` holds page-level UI state (nav, category filter, search, which modal is open) and fetches `/api/tracks`.
- `components/` are mostly presentational modals/panels driven by those two.
- Sign-in: `App.jsx` renders `LoginPage` until `useAudio().isAuthenticated`. `signIn(userId, remember)` stores the persona id as `tempo_session` in `localStorage` ("keep me signed in") or `sessionStorage`. `signOut()` (account menu in `TopBar`) stops playback and clears it. Personas come from `/api/users`; this is demo identity, not real authentication, and the backend still trusts the `user_id` it is sent.
- Plain JSX (no TypeScript). Tailwind v4 via `@tailwindcss/vite`; brand theme tokens are defined in `@theme` in `src/index.css` (`brand-cyan`, `brand-black`, etc.) — `tailwind.config.js` is not the source of truth.

## Coding Guidelines

- **React:** one component per file in `components/`; keep components presentational and take data/callbacks via props or `useAudio()`. Put shared or cross-page state in `AudioContext.jsx`, not in ad-hoc module globals. Don't grow `App.jsx` further: extract new pages and panels into their own components. Use function components and hooks only.
- **Styling:** Tailwind utility classes only, with tokens from `@theme` in `src/index.css`. The look is "Signal": near-black navy ground, teal `accent` for actions and data (`text-on-accent` on accent fills), Geist for UI and Geist Mono for small labels. `AmbientBackdrop` paints the grid, concentric signal rings and canvas rain behind everything, and panels sit on it as frosted glass: use `glass` (sidebar, main, player bar, login card) or `glass-strong` (menus, drawers, sticky bars), with `bg-raised`/`bg-hover` for cards inside. Text uses `text-fg`, `text-fg-muted` and `text-fg-subtle`. Other utilities: `eyebrow` (wide-tracked mono uppercase label, used sparingly), `text-glow` (wordmark and hero moments only) and `glow-accent` (the primary CTA). The teal-to-sky gradient (`bg-brand-gradient`, `text-brand-gradient`, `btn-brand`) is for progress bars, the main Play buttons and brand moments. The `brand-orange`/`brand-magenta`/`brand-purple` names are legacy aliases of the same teal stops. The logo is `components/TempoLogo.jsx`: an inline SVG (play, pulse, level bars, T) stroked with the theme gradient. Use it, not an image, so it follows the theme and can draw itself in (`draw` prop, used by the intro). `public/brand/tempo-logo.svg` is the favicon copy, and the old JW `tempo-mark.png` is no longer used. `slate-*`/`zinc-*` are remapped onto one cool-neutral ramp. Don't add other gradients, glows or glass treatments. `SplashIntro` plays the "Press play. Level up." intro once per load. Light mode: `data-theme="light"` on `<html>` (toggle in `TopBar` via `components/useTheme.js`, saved in `localStorage` as `tempo_theme`, applied before first paint by a script in `index.html`) overrides the tokens in `index.css`. In light mode Tailwind's `white` becomes the dark ink, so `text-white` and `bg-white/10`-style tints flip automatically, but `black` stays black. Use `text-on-media` for text or icons over cover art or scrims, never `black` as a surface colour, the `light:` variant for light-only tweaks, and the `theme-dark` class to keep a surface dark (intro, login, drive mode, full-screen player). For motion, use the `press` (0.97 press scale), `rise` (staggered entrance; set `--i`) and `animate-in fade-in zoom-in-95` utilities with `--ease-out`/`--ease-drawer`, and animate only transform and opacity. Ambient loops (rain, ring ripple, card sheen) stop under reduced motion and pause in hidden tabs. Reduced motion is handled globally.
- **Python backend:** routes in `main.py` stay thin. Put domain logic in dedicated modules (as `gemini_service.py` does) and table/schema definitions in `models.py`. Use type hints, SQLModel request schemas for bodies, `Depends(get_session)` for DB access, and `HTTPException` for errors. Keep crediting rules enforced server-side, never only in the client.
- **API contract:** the frontend uses relative `/api/...` paths. When renaming a route, keep the old path as an alias.
- Run `npm run lint` after frontend changes. Run `test_integration.py` against a running backend after backend changes.
