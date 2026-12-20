# The test environment on OpenShift

The build team's test environment (A-213): the whole system on Jazz's OpenShift cluster, over the **made-up organisation only**. Anyone who can open it picks a person to act as, as on a developer's machine. Alex works with real voices.

Production, UAT and the pilot are not this. They wait for the final stage (A-30).

| Piece | What runs | Reached from |
|---|---|---|
| `perf-web` | The web app (Next.js) | Inside Jazz, `https://$WEB_HOST` |
| `perf-api` | The backend API | The web app only |
| `perf-worker` | Background jobs and daily schedules | Nothing |
| `perf-voice-brain` | Alex's brain, which ElevenLabs calls | The internet, `https://$BRAIN_HOST` (A-89) |
| `perf-db` | PostgreSQL 16, temporary (A-215) | The four above and the deploy jobs |

## How a deploy works

Every push to `main` runs CI (`.github/workflows/ci.yml`). When the backend tests, the web checks and the smoke browser tests pass, the **Deploy** workflow (`.github/workflows/deploy.yml`) runs two jobs:

1. **`images`, on GitHub's machines.** It builds `perf-backend` and `perf-web` from the commit and pushes them to `ghcr.io`, tagged with the first 12 characters of the commit. The cluster cannot download packages (PyPI, npm and GitHub's artifact storage are blocked from it), but GitHub's container registry is open.
2. **`deploy`, on the runner inside the project** (label `jazz-openshift`, [`runner/`](runner/)). It signs in to the cluster as the runner's own service account (no cluster token is stored in GitHub), then calls [`deploy.sh`](deploy.sh), which does six things in order:
   1. **Checks the upload.** It refuses if `backend/` or `web/` hold anything that is not in the commit, such as a `.env` file or `backend/local/`.
   2. **Imports the images** from `ghcr.io` into the project's registry, using the job's own short-lived token as a pull secret that exists only for the run. A commit that was already imported is not imported again.
   3. **Starts the database** (`db/`) and runs `backend/db/setup_database.sql` (job `perf-db-setup`). It creates only what is missing.
   4. **Runs the migrations** as `perf_owner`, then loads the made-up organisation as `perf_app` (job `perf-migrate`). If this fails, the deploy stops and the running version stays.
   5. **Applies the app** (`app/`) with both images pinned by digest, and waits for every rollout.
   6. **Smoke check.** The API reaches its database, and the web app's `/status` shows the backend and database as ok.

To run a deploy by hand: Actions → **Deploy** → Run workflow on `main`. Leave the SHA empty for the latest commit.

From a machine with Docker, `oc` and internet, signed in to the cluster, in a clean checkout of the commit, without GitHub (no runner needed):

```bash
bash deploy/openshift/prebuild.sh /tmp/perf-prebuilt
PREBUILT_DIR=/tmp/perf-prebuilt bash deploy/openshift/deploy.sh "$(git rev-parse HEAD)"
```

## One-time setup (the owner)

Run the commands from a machine signed in to the cluster with your own account. Do not paste secrets or tokens into chats, tickets or commits; if one was, change it.

### 1. The project

Use a project you may deploy to. It may be shared with other applications (the first deploy went into `people-org`): everything here is named `perf-*`, and every network policy selects only `perf-*` pods, so nothing else in the project is touched.

### 2. The secrets

```bash
bash deploy/openshift/create-secrets.sh
```

This makes `perf-db` (the three database passwords) and `perf-app` (the transcript encryption key and the two voice secrets) with fresh random values. It never replaces a secret that exists, so running it again is safe, and it prints no values. The backend refuses to start with the published development values, so never copy the ones in `.env.example`.

To switch Alex's voice on, add the keys, restart what reads them, and deploy again so its brain switches from written rules to Claude:

```bash
ANTHROPIC_API_KEY=... ELEVENLABS_API_KEY=... ELEVENLABS_AGENT_ID=...   bash deploy/openshift/create-secrets.sh
```

Without the Anthropic key, `deploy.sh` keeps Alex and the Goal Agent on written rules (`PERF_VOICE_PROVIDER` and `PERF_AI_PROVIDER` set to `stand_in`), so typed questions and KPI drafts still work.

### 3. The runner inside the project

The cluster is not reachable from GitHub's machines, so a runner inside it deploys. [`runner/`](runner/) holds everything for it: a service account `perf-runner` with a narrow role `perf-deployer` (it may manage this system's own resources, read only the two secrets `perf-db` and `perf-app`, and nothing else in a shared project), a 10 Gi volume, and the runner itself.

1. **Build the runner's image**: `bash deploy/openshift/runner/build-image.sh`. It starts from the project's existing `github-runner` image (it has `oc`, `git`, `curl`, `jq`) and replaces the runner program in it, because that image's copy is too old: GitHub refuses to register a runner older than 2.329.0. The script runs on your machine, because the cluster cannot download the runner (GitHub's release storage, `release-assets.githubusercontent.com`, is blocked from it): it downloads the newest runner, checks its SHA-256 against GitHub's, and uploads it with the build.
2. Get a registration token: GitHub → this repository → Settings → Actions → Runners → **New self-hosted runner**, and copy the token from the `./config.sh --url ... --token ...` command shown (it lasts an hour).
3. `RUNNER_TOKEN=<that token> bash deploy/openshift/runner/install.sh`

The script creates the account, role and volume, starts the runner with the label `jazz-openshift`, waits until it listens for jobs, and deletes the token secret. The runner keeps its login on its volume, so a restart needs no new token. Keep the repository private: a self-hosted runner must never run code from forks.

**Keeping the runner current.** GitHub stops sending jobs to a runner that is more than 30 days behind its newest release. This runner cannot update itself (it would need the same blocked download), so self-update is off (`--disableupdate`) and the version comes from the image. Run `build-image.sh` again at least once a month: it restarts the runner, replaces the program on the volume and keeps the login. To know when, watch https://github.com/actions/runner (Watch → Custom → Releases). If Jazz's infrastructure team opens `release-assets.githubusercontent.com:443` (section 6), remove `--disableupdate` from `runner/image/entrypoint.sh`, rebuild, and the runner will keep itself current.

### 4. GitHub settings

Nothing is required: the Deploy workflow creates the `test` environment on first use, and signs in to the cluster as the runner's own service account, so no cluster token is stored in GitHub. Optional: in Settings → Environments → `test`, limit deployment branches to `main`, and set the variables `WEB_HOST` and `BRAIN_HOST` to name the two routes (left empty, they are the routes' own addresses).

### 5. Alex's ElevenLabs agent

Create a separate ElevenLabs agent for this environment. One agent per environment: an update points it at one address.

1. From `backend/` on your machine, with your ElevenLabs key and this environment's `PERF_VOICE_LLM_SECRET` (read it from the `perf-app` secret) in the environment, run `python scripts/voice/create_agent.py --brain-url https://$BRAIN_HOST --name "JazzWorld Performance voice assistant (OpenShift test)" --secret-name jazzworld-voice-brain-openshift-test`. Without `--agent-id` it makes a new agent and a new workspace secret, so another environment's agent is not touched. See `docs/voice_runbook.md`.
2. Put the agent ID it prints into `PERF_ELEVENLABS_AGENT_ID` (step 2).

### 6. Ask Jazz's infrastructure team for

- **Outbound already open, nothing to ask**: `github.com`, `api.github.com`, `ghcr.io`, `pkg-containers.githubusercontent.com` and `registry.access.redhat.com`. (Closed, and not needed: `pypi.org`, `registry.npmjs.org` and GitHub's artifact storage `*.blob.core.windows.net`.) Optional, so the runner can update itself: `release-assets.githubusercontent.com` (GitHub's release downloads; closed today, which is why `build-image.sh` runs on your machine).
- **Outbound for the API and the brain**: `api.anthropic.com` and `api.elevenlabs.io`.
- **Inbound from the internet**: https to `$BRAIN_HOST` only, routed to the `perf-voice-brain` Route. If the public router is a separate shard, add its label to that Route.
- **Images**: pulling `registry.redhat.io/rhel9/postgresql-16` (the cluster's pull secret normally covers it). Otherwise use `quay.io/sclorg/postgresql-16-c9s` in `db/postgres.yaml` and `jobs/db-setup.yaml`.
- **Builds and storage**: Docker-strategy builds allowed in the project (they are in `people-org`), and room for the builds. The 10 Gi database volume uses the storage class `kasten-sc` (`db/postgres.yaml` says why); on another cluster, name a class there that sets a filesystem type.

## Day to day

| Task | How |
|---|---|
| See what runs | `oc get pods`, `oc get routes` |
| Read logs | `oc logs deployment/perf-api` (or `perf-worker`, `perf-voice-brain`, `perf-web`); a deploy's jobs: `oc logs job/perf-migrate-<commit>-<time>` |
| Roll back | Actions → Deploy → Run workflow on `main` with the earlier commit's full SHA. Its images are reused. This works only back to a commit with the same migrations; otherwise fix forward. |
| Load sample years | `oc exec deployment/perf-api -- python -m app.platform.stand_in load-plan-year 2027` (also `try-pay`, `try-bonus`, `load-results`; allowed only because this is the test environment) |
| Start the data again | `oc scale statefulset/perf-db --replicas=0`, `oc delete pvc data-perf-db-0`, then run the Deploy workflow. Everything is made up, so nothing is lost. |
| Remove old image tags | `oc tag -d perf-backend:<tag>` (and `perf-web`) |

## Safety rules built in

- `PERF_ENVIRONMENT=test` lets dev sign-in work here, but the backend refuses to start if any setting brings real names in (`PERF_STAND_IN_ORG_FILE`, `PERF_DEMO_TOUR_FILE`, `PERF_ORG_UNIT_NAMES_FILE`). Never point this environment at real data: it is open to everyone (A-213).
- Every other start-up check still applies: no published development secrets, voice secrets of 32+ characters, no `*` CORS origin (`backend/app/config.py`, `deployment_problems`).
- Only the web app and the voice brain have Routes. The API and the database accept connections only from the pods that need them (`app/network-policies.yaml`); the policies select `perf-*` pods only, so other applications in a shared project are not affected.
