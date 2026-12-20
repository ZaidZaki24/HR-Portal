# Jazzmin on JazzWorld's OpenShift

Jazzmin runs in project **`people-org`** on `ocpv2`. This folder holds
everything that defines it, plus the deploy tooling.

## How it fits together

```
 Employee's browser
        │  https://jazzmin-people-org.apps.ocpv2.jazz.com.pk      ← Route "jazzmin" (the only public entry)
        ▼
 POD 1  jazzmin-web   nginx: serves the website; forwards /api/… to the backend
        │  http://jazzmin-api:8080                               ← Service name = internal address
        ▼
 POD 2  jazzmin-api   Node backend ──(firewall)──▶ api.anthropic.com (Claude), api.groq.com (Whisper)
        │  postgresql://…@jazzmin-db:5432/jazzmin                ← Service name again
        ▼
 POD 3  jazzmin-db    PostgreSQL 15 on a 5 GB disk (storage class kasten-sc)

 jazzmin-image-sync   checks GitHub's registry every minute and rolls out new images
```

- **Only the website is public.** The backend and database are reachable only from inside `people-org`.
- **Pods find each other by Service name**, which keeps working through restarts.
- **Network:** pods reach the internet directly through the firewall. It allows `api.groq.com`, GitHub and `ghcr.io`, but **blocks `api.anam.ai`** (the avatar), npm and Prisma's download site. Until the network team allows `api.anam.ai`, the interview runs with browser voice instead of the video avatar.

| Word | Meaning |
| --- | --- |
| Pod | A running copy of a program |
| Deployment | Keeps a pod running; swaps in each new image |
| Service | A pod's fixed internal name and address |
| Route | A public web address |
| ImageStream | Where a pod's images are kept; a new image there = automatic rollout |
| BuildConfig | Builds an image from code uploaded from a laptop |
| Secret / ConfigMap | Passwords and keys / ordinary settings |
| PVC | A permanent disk that survives restarts |

## How code gets deployed

**Automatically, from the People_Nucleus monorepo.** A push to `main` that changes
`Offboarding_Buddy/` and passes CI runs `.github/workflows/ob-deploy.yml`. It runs
`deploy-from-ghcr.sh` for the image CI just published, on the in-cluster runner,
signed in as the `jazzmin-deployer` service account (`6-deployer.yaml`). The job
creates a pull secret with its own short-lived GitHub token and deletes it at the
end. Use **Actions → Deploy Offboarding Buddy → Run workflow** to redeploy a commit,
or enter `rollback`. Set up once:
`oc apply -f Offboarding_Buddy/openshift/6-deployer.yaml`, then copy the token into the
`ob-prod` environment's secret `JAZZMIN_OPENSHIFT_TOKEN` (see the top of that file).
While this is in use, a laptop deploy is replaced by the next push to `main`.

**By hand, from a laptop** with `oc` logged in:

```bash
bash openshift/deploy-from-laptop.sh               # or: ... api / ... web
```

The script installs packages and builds the site on the laptop (the cluster
can't reach npm), uploads them, and OpenShift builds the images into its own
registry. A finished image rolls out on its own; the API applies database
migrations first.

**From a GitHub-built image**, when the cluster's own registry can't take an
upload (it refused every push on 4 Nov 2026). Every push to `main` or a `feat/**`
branch of AI-HR-JAZZWORLD/Jazzmin runs CI, which builds both images, smoke-tests
them together and publishes `ghcr.io/ai-hr-jazzworld/jazzmin-api` and
`jazzmin-web` as `:sha-<commit>`. Nothing changes on the cluster until you point
it at them:

```bash
# once: an image pull secret for GHCR (console: Secrets -> Create -> Image pull secret,
# name ghcr-pull, server ghcr.io, a GitHub username and a classic token with
# read:packages, SSO-authorised for AI-HR-JAZZWORLD), then let pods use it
oc secrets link default ghcr-pull --for=pull

# go live: the pods pull straight from GHCR (reference-policy source), so the
# cluster registry isn't used; the API migrates the database first, as usual
SHA=sha-abc1234   # the commit CI published, from the Actions run
oc tag ghcr.io/ai-hr-jazzworld/jazzmin-api:$SHA jazzmin-api:latest --source=docker --reference-policy=source
oc tag ghcr.io/ai-hr-jazzworld/jazzmin-web:$SHA jazzmin-web:latest --source=docker --reference-policy=source

# roll back: point latest at the previous image (oc get istag jazzmin-api:latest -o yaml
# before switching shows it; old images stay cached on the nodes)
oc tag jazzmin-api@sha256:<previous digest> jazzmin-api:latest
```

Or all of it in one go, API first, recording the images it replaces on the image
streams so the rollback works from any laptop:

```bash
bash openshift/deploy-from-ghcr.sh sha-abc1234   # go live (DRY_RUN=1 to only print)
bash openshift/deploy-from-ghcr.sh rollback      # back to the images before it
```

Checked on 4 Nov 2026: the cluster imports from ghcr.io and its nodes pull from it.
The next `deploy-from-laptop.sh` replaces a GitHub image as usual.
`5-continuous-deployment.yaml` would automate the GitHub route by following
`:latest` on `main`; it isn't installed.

## Files

| File | Creates |
| --- | --- |
| `1-database.yaml` | Database pod, its disk, its Service |
| `2-backend.yaml` | Backend image build, pod (runs migrations on start), Service, settings |
| `3-frontend.yaml` | Website image build, pod, Service, and the public **Route** |
| `4-backup.yaml` | Nightly database backup (02:00 PKT), kept 14 days |
| `5-continuous-deployment.yaml` | `jazzmin-image-sync` and its minimal permissions |
| `deploy-from-laptop.sh` | Deploy from a laptop (builds the images in the cluster) |
| `deploy-from-ghcr.sh` | Put a GitHub-built image live, or roll it back |

Apply with `oc apply -f <file>`, or in the console: **+** (Import YAML), paste, **Create**.

## Secrets (created in the cluster, never in Git)

| Secret | Keys |
| --- | --- |
| `jazzmin-db` | `database-user`, `database-password`, `database-name` |
| `jazzmin-api` | `ANTHROPIC_API_KEY` (Claude runs the interview when set; optional `ANTHROPIC_MODEL`), `GROQ_API_KEY` (speech-to-text fallback and backup AI), `ANAM_API_KEY`, `ANAM_AVATAR_ID`, `ANAM_VOICE_ID`, `ANAM_PERSONA_NAME`, `ADMIN_TOKEN_SECRET`, `DATABASE_URL`, `DIRECT_URL`, and `SMTP_PASS` if the mail relay needs a login |
| `ghcr-pull` | Image pull secret for `ghcr.io`: a GitHub token with `read:packages`, SSO-authorised for AI-HR-JAZZWORLD |

**Admin sign-in:** HR admins sign in at `/admin` with a one-time code emailed to
them. Admins add and remove each other in the console's **Admins** tab (official
`@jazz.com.pk` addresses only). The built-in admins are `ADMIN_EMAILS` in the
`jazzmin-api-config` ConfigMap; to change them, edit it and restart the rollout
(`oc set data configmap/jazzmin-api-config ADMIN_EMAILS=a@jazz.com.pk,b@jazz.com.pk`,
then `oc rollout restart deploy/jazzmin-api`). The codes go out through Jazz's
internal relay `smtp.jazz.com.pk` (10.50.81.143) on TCP 25, which the worker nodes
must be able to reach and the relay must accept mail from.

**Employee sign-in:** employees sign in with Microsoft before their interview.
`ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID` are in the ConfigMap (not secret). In
Entra, the app's Single-page application redirect URIs must include
`https://jazzmin-people-org.apps.ocpv2.jazz.com.pk/`, and Enterprise applications →
"Jazzmin – Exit Interviews" → Properties → **Assignment required?** must be **No**,
so every Jazz account can sign in. The backend fetches Microsoft's signing keys
from `login.microsoftonline.com` (TCP 443). Each person can complete one interview;
one that ended early or timed out can be done again.

**Interview languages:** `INTERVIEW_LANGUAGES` in the `jazzmin-api-config`
ConfigMap, `en` by default. Set it to `en,ur` (or `en,ur,tr`) once the native
reviewers have signed off that language, then restart the rollout. Employees then
choose their language on the welcome screen; HR still reads every report in English.

**To change a value:** edit the secret, then **Topology** → `jazzmin-api` →
**Actions → Restart rollout**.

## Everyday checks

| Want to… | Where |
| --- | --- |
| See if it's up | Topology: dark-blue rings. Or `https://<route>/api/health` → `{"ok":true}` |
| Read backend logs | Topology → `jazzmin-api` → Resources → pod → **Logs** (container `api`; `migrate` for database setup) |
| Run a backup now | Search → CronJob → `jazzmin-db-backup` → **Actions → Start Job** |
| Roll back | Change `:latest` to a previous `sha-xxxxxxx` image, or redeploy an older commit |

## When something goes wrong

| You see | Meaning | Fix |
| --- | --- | --- |
| `jazzmin-image-sync` logs `import failed: … unauthorized` | No access to ghcr.io | The `ghcr-pull` secret: token with `read:packages`, SSO-authorised |
| Pushed, but nothing rolls out | No new image published | GitHub **Actions** tab: did the run pass and publish? |
| Pod **CrashLoopBackOff** | Starts, then crashes | Pod → Logs. `ADMIN_EMAILS must list…`, `Employees sign in with Microsoft: set ENTRA_TENANT_ID…`, `ADMIN_TOKEN_SECRET must be set` or `MAIL_FROM must be set` means a missing secret key or ConfigMap value |
| `migrate` logs show `P1001` | The backend can't reach the database | Is `jazzmin-db` running? Is the password in `DATABASE_URL` right? |
| Interview says "Unable to reach Jazzmin" | The backend can't reach Groq | `jazzmin-api` logs; the firewall must allow `api.groq.com` |
| No avatar video, voice only | The firewall blocks `api.anam.ai` | Ask the network team to allow `api.anam.ai` (and Anam's WebRTC media for laptops) |
| Browser says **Not secure** | The laptop doesn't trust the Jazz Root CA | IT installs the Jazz Root CA on laptops, or issues a certificate browsers trust |
| Laptop deploy: build fails at `npm` | Expected: the cluster can't reach npm | Use `deploy-from-laptop.sh`, which installs packages on the laptop |
