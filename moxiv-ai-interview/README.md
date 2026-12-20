# AI Interview

A standalone AI interviewing product. Candidates open one page, pick the role,
and take a spoken interview with an AI interviewer. Every result comes back as
a full, evidence-backed report.

- **Candidate page** (`/`): upload a CV, check camera and mic, scan the room, then take the interview.
- **Admin API** (`/api/admin/*`): roles, scheduling and results. There is no admin panel: hiring runs in **Nucleus**, which calls this API with its key (see *Scheduled interviews* below).

## How it works

1. **Candidate** uploads their CV (PDF/DOCX/TXT). That's the only input: name, email and phone are read from the CV. The role comes from the link, or is the single open role.
2. **Device check**: camera, microphone and speech-to-text, plus a sample of the interviewer's voice.
3. **Environment verification**: four short spoken camera moves from where the candidate sits, shown on screen too: *move the camera to your right* → *to your left* → *upward* → *downward*. A photo is taken automatically at the end of each move.
   - A move only counts once the camera has actually turned about 25° to the side, or tilted about 12° up or down, measured from where it started. Coming back to the middle between moves is fine.
   - The candidate's first real move sets which side is "right"; "left" must then be the other side. The camera faces them, so "right" otherwise means opposite things to different people.
   - A live dot shows where the camera is pointing. Moving the wrong way gets one "That's the wrong direction" prompt. Standing still gets "No camera movement detected…". Either way the instruction is repeated until the move is made.
   - Every step goes into the **screening log** with a server timestamp: button click, each instruction, movement, wrong-direction and no-movement events, each photo, restarts and the final status. Admins see it on the report's *Environment* tab.
   - **AI photo check:** as soon as the routine passes, every photo is shown to a vision model (Groq `qwen/qwen3.8-27b`, or Claude on Bedrock), which reports other people, phones or tablets, extra screens, written notes and earphones. The verdict is *No cheating signs found*, *Needs a look* or *Possible cheating*. It appears in the report with per-photo findings and raises integrity flags, so it counts in the result. It flags; HR decides.
   - The interview can't start until the routine passes. After 3 restarted attempts the candidate may continue, but the status is recorded as FAILED and the interview gets an integrity flag.
4. **Interview room**, in full screen and recorded:
   - The AI interviewer asks one question at a time and speaks it aloud.
   - The candidate answers out loud. The answer is transcribed live and can be edited or typed. **Repeat question** replays the whole question as often as needed; only the first replay puts the timer back to full, so replaying can't stall the clock.
   - Questions adapt to the role, the CV and the candidate's previous answers.
   - Two practical exercises are woven in when the role suits it (debugging, system design, ranking, and so on).
   - Leaving the tab, switching windows, exiting full screen and copy/paste are recorded as integrity flags.
   - Reloading the page resumes at the same question.
5. **Evaluation** runs in the background as soon as the interview ends and usually takes a minute or two. It produces:
   - a final score and a recommendation (Strong hire / Shortlist / Review / Weak fit / Reject)
   - six dimension scores, per-skill scores and answer-by-answer analysis
   - a CV check and a behaviour assessment
   - strengths and weaknesses, each backed by a quote from the candidate
   - the integrity timeline, the transcript and the recording
6. **Nucleus** shows the results: it polls the admin API (or takes the webhook) and displays every interview and its report.
   - `POST /api/admin/interviews` takes a CV and returns a private interview link to send that person; `POST /api/admin/interviews/{id}/again` creates a fresh interview from the CV already on file.

## Quick start (local)

You need Python 3.11+, Node 20+, Google Chrome, and a free Groq API key from https://console.groq.com/keys.

```bash
# 1. API
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # set ANTHROPIC_API_KEY (and API_KEYS to call the admin API)
uvicorn app.main:app --port 8000

# 2. Website (second terminal)
cd frontend
npm install
cp .env.example .env.local    # NEXT_PUBLIC_API_BASE=http://localhost:8000
npm run dev
```

- Candidate page: http://localhost:3000
- Admin API: http://localhost:8000/api/admin/… with the header `X-Moxiv-Api-Key: <a key from API_KEYS>`

The first start creates an example **General interview** role, so you can try the candidate page right away. Change or delete it through `/api/admin/roles`.

## Quick start (Docker)

```bash
cp backend/.env.example backend/.env    # set ANTHROPIC_API_KEY
docker compose up --build
```

This serves the same URLs as above. Data is kept in the `interview-data` volume. If ports 3000 or 8000 are taken, set `WEB_PORT` or `API_PORT`.

## Configuration (`backend/.env`)

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | none (required) | Claude, the model that asks the questions and evaluates the answers. Key from console.anthropic.com |
| `GROQ_API_KEY` | none | Only for `LLM_PROVIDER=groq` |
| `CORS_ORIGINS` | `http://localhost:3000` | The website address(es) allowed to call the API |
| `COMPANY_NAME` | `Jazz` | Used in the interviewer's greeting and the reports |
| `COMPANY_CONTEXT` | telecom context | One paragraph used to frame interview scenarios. Set it empty for industry-neutral interviews |
| `DATA_DIR` | `backend/data` | Where the database, CVs and recordings are kept. Back this folder up |
| `DEFAULT_TOTAL_QUESTIONS`, `ANSWER_SECONDS`, `TASK_SECONDS` | `12`, `90`, `300` | Interview defaults: 12 questions, 1 min 30 per answer. Each role sets its own question count |
| `INTERACTIVE_TASKS_ENABLED` | `true` | Turn the practical exercises off for pure question-and-answer interviews |
| `ENV_VERIFICATION_REQUIRED` | `true` | Require the guided environment verification before each interview |
| `ENV_PHOTO_REVIEW_ENABLED`, `GROQ_MODEL_VISION` | `true`, `qwen/qwen3.8-27b` | AI check of the room photos, and the image model that does it |
| `LLM_PROVIDER` | `anthropic` | Claude through the Anthropic API (set `ANTHROPIC_API_KEY`). `groq` uses Groq instead (its free tier's 8,000 tokens a minute is too few to score a full interview); `bedrock` uses Claude on Amazon Bedrock (needs `pip install boto3` and AWS credentials) |
| `ANTHROPIC_MODEL_SMALL`, `ANTHROPIC_MODEL_LARGE` | `claude-haiku-5-5`, `claude-sonnet-5-5` | The fast model writes questions and parses CVs; the strong one scores the interview and reviews the room photos. `ANTHROPIC_MODEL_QUESTION`, `_FOLLOWUP`, `_CV_PARSE`, `_EVALUATION`, `_VISION` override one task each |
| `TTS_PROVIDER` | `browser` | `polly` uses Amazon Polly for a better voice with avatar lip-sync (needs boto3 and AWS) |
| `PUBLIC_REGISTRATION` | `true` | `false` turns off CV upload on the public page. Interviews are then booked by the hiring team or Nucleus, and candidates enter with their invitation link plus CNIC |
| `CNIC_ONLY_ENTRY` | `true` | Scheduled candidates can start from the home page with their CNIC. `false` requires the invitation link |
| `OTP_ENTRY` | `true` | CNIC entry is two steps: the CNIC emails a 6-digit code (10 min, single use) to the address the interview was booked under, and CNIC + code opens it. `false` is an emergency fallback where the CNIC alone opens it |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | none, `587`, `starttls` | The mail server for sign-in codes. `SMTP_SECURITY` is `starttls`, `ssl` or `none`. Without a host and sender, CNIC entry tells candidates to use their invitation link |
| `API_KEYS` | none | The only way into the admin API: keys other systems (Nucleus) send as `X-Moxiv-Api-Key`. `name:key` pairs, comma-separated, keys of 32+ characters |
| `ADMIN_API_INTERNAL_ONLY` | `true` | `/api/admin/*` answers only calls from inside the cluster; through the public route it returns 404. Set `false` only if a caller must come in from outside |
| `SESSION_COOKIE_SECURE` | `true` | The candidate session is an HttpOnly, HTTPS-only cookie. `false` only for plain-http testing |
| `RETENTION_DAYS` | `0` (keep) | Days after an interview's last activity before its recording, CV file, room photos and audio are deleted automatically (checked daily). Scores and the report are kept. Set it on the running deployment: `oc set env deployment/ai-interview-api RETENTION_DAYS=180` |
| `INTERVIEW_MAX_STORAGE_BYTES` / `MAX_RECORDING_SEGMENTS` | 1.5 GB / `50` | Ceilings per interview for the recording and room photos, so one session can't fill the volume |
| `WEBHOOK_URL`, `WEBHOOK_SECRET` | none | Optional: called (HMAC-signed) when an evaluation finishes |

The frontend has one setting, `NEXT_PUBLIC_API_BASE`: the API's address as the browser sees it. It is baked in at build time. Set it to `/` when one hostname serves both (the OpenShift setup below) — then the browser never makes a cross-origin request.

## Scheduled interviews (Nucleus)

Another system can book interviews in advance instead of candidates uploading a CV:

1. `POST /api/admin/interviews/scheduled` (JSON: `role_id`, `cnic`, `name`, `email`, `phone`, `profile`, `cv_text`, `external_ref`) books the interview.
2. `POST /api/admin/interviews/{id}/invite` returns a fresh invitation link (`/interview/begin?ref=…`), valid for `INVITE_TOKEN_HOURS`.
3. The candidate enters their CNIC on the home page (`POST /api/interview/begin {cnic}`), which emails a one-time code to the address the interview was booked under and answers only `{"otp_required": true}`, the same for any CNIC. Then `{cnic, otp}` opens the interview. Or they open the invitation link and enter their CNIC there (`{ref, cnic}`). Attempts are rate-limited per IP, per CNIC and globally; every failure gets the same answer; each entry is logged with its IP in the report (`entries`).
4. Results: poll `GET /api/admin/interviews?status=COMPLETED,EVAL_FAILED&evaluated_since=<ISO time>`, or set a webhook.

On OpenShift, the API keys and webhook settings live in the Secret `ai-interview-integrations` (keys `API_KEYS`, `WEBHOOK_URL`, `WEBHOOK_SECRET`). Deploys never touch it. Nucleus's key is also in `moxiv-api-key-nucleus` (key `MOXIV_API_KEY`), so the Nucleus deployment can reference it directly.

## Deploying to a server

- **Use HTTPS.** Browsers only allow camera and microphone on `https://` (or `localhost`). Put both services behind a reverse proxy with TLS (Caddy, nginx or a cloud load balancer).
- Build the frontend with `NEXT_PUBLIC_API_BASE=https://api.your-domain` (with Docker: `PUBLIC_API_URL=https://api.your-domain docker compose up --build`).
- Set `CORS_ORIGINS=https://your-domain` in `backend/.env`.
- Run the API as **one process**. Don't add `--workers`: rate limiting, interview locks and the evaluation queue live in memory.
- Back up `DATA_DIR`. It holds everything: the SQLite database, CVs and recordings.

## Deploying to OpenShift

`deploy/openshift/` holds everything needed: a template (two Deployments, two Services, a volume, a Secret and one hostname) and a script that builds the images in the cluster and applies it.

You need `oc`, Docker running, and internet on **this** machine — the cluster's own build nodes usually have none, so the script collects the Python and npm packages here and sends them along with the build.

```bash
oc login --server=https://api.ocpv2.jazz.com.pk:6443
oc project people-org

ANTHROPIC_API_KEY='sk-ant-…' ./deploy/openshift/deploy.sh
```

On macOS `oc login` may refuse the cluster certificate with *"not standards compliant"* — Apple's verifier rejects certificates valid for more than 825 days, which internal clusters routinely issue. Adding the cluster CA does not help, because the certificate itself is what's rejected. Either have the API certificate reissued with a shorter validity, or pass `--insecure-skip-tls-verify=true`, accepting that `oc` then can't confirm it's talking to the real API server.

It prints the candidate page's URL when the pods are up: `https://ai-interview-people-org.apps.ocpv2.jazz.com.pk`. Nucleus reaches the API inside the cluster at `http://ai-interview-api:8000`.

Re-run the same command to ship a change: it rebuilds the images, OpenShift replaces the pods, and the data volume and signing key are left alone so existing interview links keep working.

`SKIP_VENDOR=1` reuses the packages already collected, which saves several minutes when only the code changed.

To pick the hostname yourself, set `HOST=interview.apps.ocpv2.jazz.com.pk`. Other knobs: `STORAGE_SIZE` (default `10Gi`), `STORAGE_CLASS`, `FSGROUP`, `COMPANY_NAME`, and `NAMESPACE` if you aren't already in the right project.

What the setup does, and why:

- **One hostname, two paths.** `/api` goes to the API pod, everything else to the web pod. Same origin means no CORS, and the route's HTTPS is what lets the browser open the camera and microphone.
- **One API pod, replaced not duplicated** (`strategy: Recreate`). The database is a file on the volume, and rate limiting, interview locks and the evaluation queue live in that process's memory — a second replica would disagree with the first.
- **Storage.** A 10Gi `ReadWriteOnce` volume mounted at `/data`. Back it up; it holds the database, CVs, recordings and room photos.
- **Secrets** (Groq key, admin hash, signing key) are in a Secret named `ai-interview`, never in the image.
- The images run as an arbitrary UID in group 0, as OpenShift requires — no `anyuid` permission needed.

### Deploying from GitHub

Every push to `main` deploys itself: the last job of `.github/workflows/ci.yml` runs once the backend tests and the web build pass, rebuilds the API and web images on OpenShift, waits for the new pods and smoke-tests them. *Actions → ci → Run workflow* on `main` redeploys by hand.

It only rebuilds the images. It does **not** re-apply the template, so a push never touches the secrets, settings (`PUBLIC_REGISTRATION`, API keys, SMTP) or storage. Change those with `deploy.sh` by hand.

The cluster API is on the corporate network, out of reach of GitHub's hosted runners, so the job runs on a **self-hosted runner inside the cluster**: the `ai-interview-runner` pod (`deploy/openshift/runner.yaml`, label `openshift`). It only makes outbound connections to GitHub. It signs in to OpenShift as its own service account, `ai-interview-deployer`, which may only start this app's two builds and watch its rollouts. There are no OpenShift credentials in GitHub.

One-time setup, by a project admin:

```bash
oc tag people-org/github-runner:latest people-org/ai-interview-runner:latest   # reuse Nucleus's runner image
oc apply -f deploy/openshift/runner.yaml
# GitHub → repo Settings → Actions → Runners → New self-hosted runner → Linux:
# copy the token from the "./config.sh --url … --token XXXX" line (valid for an hour).
oc create secret generic ai-interview-runner --from-literal=RUNNER_TOKEN=XXXX
oc rollout restart deployment/ai-interview-runner
oc logs -f deployment/ai-interview-runner      # "Listening for Jobs"
```

The token is only used on first boot; the registration lives on the runner's volume. The runner is pinned to `worker1`, the only node that can reach GitHub's job servers.

### Building where the cluster has no internet

Corporate clusters often block Docker Hub, PyPI and the npm registry, and a build that reaches for any of them dies with `connection reset by peer`. The setup avoids all three:

- **Base images** come from `registry.access.redhat.com` (UBI), which such clusters do allow — see `Dockerfile.offline` in `backend/` and `frontend/`, which the deploy script selects. The plain `Dockerfile` in each still uses the Docker Hub images for everywhere else.
- **Python packages** are downloaded here as linux-x86-64 wheels into `backend/wheels/`.
- **npm packages** are installed into `frontend/vendor/node_modules` by running `npm ci` **inside a linux/amd64 container**. npm's own `--os`/`--cpu` flags are not enough: some packages pick their native binary in a postinstall script that reads the real platform, so on a Mac you end up with macOS binaries the cluster can't run.
- **Fonts ship with the app** (`src/fonts/`, loaded via `next/font/local`). `next/font/google` downloads them during the build, which fails the same way.

Both vendored directories are gitignored and regenerated on each deploy.

### Storage that the app can actually write to

OpenShift runs the container as an arbitrary user id, so a volume is only writable if the platform hands it over with the pod's group. That needs two things, both handled by the template:

- `fsGroup` on the pod, taken from the range the project allows.
- A storage class that **formats a filesystem** — one declaring an `fsType`. A class without it yields a volume still owned by `root`, and the API pod crash-loops with `Permission denied: '/data/files'`. The deploy script prefers a class that declares an `fsType` over the cluster default, which may well not be one. Override with `STORAGE_CLASS=<name>`.

Useful afterwards:

```bash
oc logs -f deployment/ai-interview-api      # what the interviews are doing
oc rsh deployment/ai-interview-api ls /data # what's on the volume
oc get route ai-interview-web               # the hostname in use
```

### If the page loads but says it can't reach the server

The API address is compiled into the web bundle, so this is a build-time setting, not something a running pod can be told. Check what it was built with:

```bash
oc get bc ai-interview-web -o jsonpath='{.spec.strategy.dockerStrategy.buildArgs}'
```

It must read `NEXT_PUBLIC_API_BASE` = `/`. Note that `oc start-build --build-arg=…` is **quietly ignored** — the value has to be on the build config, which is where `deploy.sh` puts it. If it's wrong, fix it and rebuild the web image; `curl` against the API will look perfectly healthy throughout, because the API was never the problem.

## Project layout

```
backend/                 FastAPI
  app/main.py            app, middleware, startup (example role, resume unfinished evaluations)
  app/routes/            candidate.py (public + interview), admin.py, media.py (signed file links)
  app/interview/         engine.py (question flow), evaluation.py, scoring.py,
                         tasks.py (exercises), integrity.py, environment.py (room scan +
                         screening log), cv.py, tts.py
  app/llm/               provider switch (Groq / Bedrock), prompts, prompt-injection guard
  app/db.py              SQLite document store
  app/storage.py         local files + signed links
  tests/                 end-to-end tests with a stubbed model
frontend/                Next.js
  src/app/page.tsx       candidate page
  src/app/interview/     device check, environment verification, interview room, done
```

## Scoring, briefly

The final score measures ability and is made of three weighted parts:

- **Role skills** (20%): the skills listed on the role
- **Six dimensions** (45%): technical depth, correctness, reasoning, communication, confidence and problem solving
- **CV authenticity** (35%): whether the answers prove the CV is real. Without a CV, this part is dropped and its weight is shared across the other two.

Integrity is scored separately and never changes the score. It only limits the recommendation: a high-risk interview is capped at *Review*. Exercises are reported beside the score, not folded into it. Every report shows exactly which rules changed the recommendation.

## Tests

```bash
cd backend && python -m pytest tests -q
```

## Known limits

- Live speech-to-text uses the browser's built-in recognition, so it needs **Chrome or Edge**. In other browsers the candidate types their answers.
- The built-in browser voice varies by device. `TTS_PROVIDER=polly` gives a consistent voice with lip-sync.
- Urdu interviews write the questions in Urdu, but most browser and Polly voices can't speak Urdu.
