# People Nucleus — Operations & Infrastructure Notes

> **Written for:** Zaid (and future teammates) as a durable reference of everything worked
> out in this working session, in case the chat is lost.
> **Last updated:** 2026-12-14.
> **Secrets rule:** This file never contains passwords, API tokens, or anyone's CNIC.
> Those live only in OpenShift Secrets or the person's own password manager. Where a
> credential matters, this file names the **secret** that holds it, not the value.

---

## 1. How to reach everything (home / VPN)

- Work from home over **VPN** (interface was `utun4` during testing). Hotspot + VPN works.
- With the VPN up you can reach: all the apps, OpenShift (web + `oc` CLI), the databases,
  and GitHub. Confirmed working on 2026-12-14.
- **DNS:** internal names resolve via Jazz DNS `10.173.0.24` and `10.50.12.12`.
  (`10.127.254.101` timed out.) If a name won't resolve, that's the fix. There's an
  existing resolver file `/etc/resolver/culture-quotient.jazzworld.com.pk`.
- **Blocked:** SMTP port 25 (`10.50.81.143`) over the VPN — raise with ISG if email sending
  from a dev machine is ever needed.

### Live app URLs
| App | URL |
|---|---|
| Nucleus (hub) | https://nucleus-people-org.apps.ocpv2.jazz.com.pk/ |
| Talent Acquisition | opens inside Nucleus (`/dashboard`) |
| Offboarding Buddy (Jazzmin) | https://jazzmin-people-org.apps.ocpv2.jazz.com.pk/ |
| Ascend Learning | https://ascend-people-org.apps.ocpv2.jazz.com.pk/ |
| Culture Quotient (external) | https://culture-quotient.jazzworld.com.pk |
| JazzWorld Connect (alumni) | https://jazzworld-connect-people-org.apps.ocpv2.jazz.com.pk/ |

> Users open the Nucleus `apps.ocpv2` URL — **not** `people-nucleus.jazz.com.pk`.

---

## 2. OpenShift (cluster `ocpv2`, namespace `people-org`)

- Cluster is physically in **Islamabad**. Pods have outbound internet. Your `oc` access is
  **namespace-only** (`people-org`, plus `openshift-virtualization-os-images`).
- `oc` binary on the Mac: **`/opt/homebrew/bin/oc`** (not on PATH by default).
- **Routes:** apps `*.apps.ocpv2.jazz.com.pk` → `10.205.186.52:443/80`; API
  `api.ocpv2.jazz.com.pk` → `10.205.186.51:6443`.
- **Login:** `oc login --web` fails with an x509 "certificate is not standards compliant"
  error. Instead get a token from
  **https://oauth-openshift.apps.ocpv2.jazz.com.pk/oauth/token/request**, then run the
  `oc login --token=… --server=https://api.ocpv2.jazz.com.pk:6443` line it shows.
  Tokens expire; when `oc` says "You must be logged in to the server", get a new one.
- **Always `oc logout` when done** — the token is as good as a password. Never paste tokens
  into chat/docs; rotate any that leak.
- Worker note: `worker31` was broken; builds pinned to `worker24` historically.

---

## 3. Databases

### 3a. External HR Postgres — Patroni cluster (the main one)
Runs as **VMs** inside `people-org` (OpenShift Virtualization):

| VM | IP | Role (can change on failover) |
|---|---|---|
| hr-postgres-db01 | 10.205.164.229 | replica |
| hr-postgres-db02 | **10.205.164.230** | **primary** (as of this session) |
| hr-postgres-db03 | 10.205.164.231 | replica |

- **Connect through PgBouncer on port `6432`** (not 5432). Database name: **`people_nucleus`**.
- Ports 5432 (direct Postgres) and 8008 (Patroni API) are closed from outside.
- **`.231` refuses `6432`** even from inside the cluster — PgBouncer isn't running there.
  That's a DBA issue, not a VPN one. Use `.230` (primary) or `.229`.
- Since 2026-11-20, Talent Acquisition uses this cluster via PgBouncer; the old in-cluster
  `nucleus-db` was deleted. App DB login is secret **`nucleus-hrpg`** (user `nucleus_app`,
  which **owns** the `hrsrc_*` tables but is **not** a superuser and cannot create roles).
- **DB admin** = PostgreSQL superuser **`postgres`** (only role that can create users).
  Its password is held by whoever built the VMs; it is **not** in OpenShift and not known
  to Zaid's accounts. `sysmon` is the VMs' Linux login (also not ours).

### 3b. Getting onto a DB VM (how the alumni read-only user was created)
- Access the VM via **PAM** to `10.205.164.230` → lands as **`root@hr-postgres-db02`**.
  (OpenShift VM Console also exists: Virtualization → VirtualMachines → hr-postgres-db02 →
  Console, but it needs the VM's own `sysmon` Linux password, which we don't have.)
- As root on the VM, run psql as the postgres OS user:
  ```bash
  sudo -u postgres psql -d people_nucleus
  ```

### 3c. Other app databases (in-cluster)
| App | Database / secret | Notes |
|---|---|---|
| Ascend | `ascend-postgres` PVC (10Gi, `kasten-sc`) | in cluster |
| Offboarding (Jazzmin) | `jazzmin-db` (secret `jazzmin-db`) | in cluster |
| Performance | `perf-db` service + `DB_HOST 10.205.164.229` | |
| Moxiv | SQLite file `interviews.db` in its pod | |
| aiawards | `aiawards-db` (`aiawards-pgdata` 20Gi) | |
| JazzWorld Connect | `jazzworld-connect-db` (secret `jazzworld-connect-db`) | see §5 |

### 3d. HR source SQL Server
- `10.173.3.53:1433` (host `JPHUB-PD-DB1`). Databases: iHRMS, leave, onboarding, opd-claim,
  PMS, PMS-media, pts, Query-HR, trips.
- A **daily sync at 2 AM PKT** copies selected tables into Postgres `hrsrc_*` tables
  (215 tables). Each row stores its JSON in a `data` column; other columns:
  `row_key, row_hash, first_seen, last_seen, removed_at`. The sync **never drops/recreates**
  the tables (grants survive).
- Config `HR_SYNC_SOURCES` default:
  `iHRMS:dbo.EmpBase;opd-claim:dbo.org_employee,dbo.opd_dpendents;onboarding:dbo.VMVIEW_Candidate_Academic_Detail,dbo.EmploymentHst;PMS:*;PMS-Media:*`

---

## 4. HR employee data — `hrsrc_ihrms__dbo__empbase`

- The nightly mirror of iHRMS `dbo.EmpBase`, in `people_nucleus`. ~13,995 live rows
  (`removed_at IS NULL`). Owner: `nucleus_app`.
- **Fields (JSON keys):** City, CNIC, Company, Contact #, Date of Birth, Department,
  Division, DOJ, Em2ploy Category, Email ID, Emp #, emp_id, Employee Name, Gender, Grade,
  HOD emp #, HOD Name, HR Status, Job title, LM emp #, PersonTypeName, Region, Sub
  Department, TerminationDate, User Name.
- **Which number is the employee ID:** **`Emp #`** (plain digits, 3–6 long, e.g. `165215`).
  `emp_id` is an internal record key; `LM emp #` (line manager) always references an `Emp #`.
- **CNIC:** stored as `#####-#######-#` or 13 bare digits. "Last 4 of CNIC" = last 4 of the
  digit string. Filled for ~99% of rows.
- **HR Status counts (live):** Resigned 10,053 · Regular 3,417 · Probation 269 ·
  Contractual 229 · Terminated 5 (+ a few Vendor/Consultant/Expatriate/Intern/etc.).
- **"Has left Jazz" is best decided by `HR Status ∈ {Resigned, Terminated}`**, NOT by
  TerminationDate alone: of 10,053 Resigned, only 6,459 have a real date — 2,232 are empty
  and 1,362 are a `1900-…` placeholder. (The alumni app already uses status: see
  `LEFT_STATUSES` in §5.)
- There is **no** resignation-submitted date / reason / notice period / approvals in this
  table. `mv_resignations` has 0 rows.
- Read-only peek script (runs inside the pod, app's own connection, no password):
  `empbase_peek.py` — `oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python - [limit] [days]' < empbase_peek.py`

---

## 5. JazzWorld Connect — the alumni sign-up app

Lets **former** employees create an account, verified against the HR table.

### Components (namespace `people-org`)
| Object | Purpose |
|---|---|
| `deploy/jazzworld-connect` | frontend (route `/`) |
| `deploy/jazzworld-connect-api` | API (route `/api`), health `/healthz` → `ok`, port 8080 |
| `deploy/jazzworld-connect-db` + PVC `jazzworld-connect-db` (10Gi) | app's own DB `jazzworld_connect` (user `jwconnect`) |
| Route host | `jazzworld-connect-people-org.apps.ocpv2.jazz.com.pk` |

App DB tables: `accounts`, `audit_log`, `refresh_tokens`, `signup_failures`.

### How the API is wired (env on `jazzworld-connect-api`)
- `APP_DB_HOST=jazzworld-connect-db`, `APP_DB_PORT=5432`, creds from secret `jazzworld-connect-db`.
- `HR_DB_HOSTS=10.205.164.229:6432,10.205.164.230:6432`
- `HR_TABLE=hrsrc_ihrms__dbo__empbase`
- `LEFT_STATUSES=resigned,terminated`  ← leaver check by status (good).
- HR DB name/user/password from secret **`jazzworld-hrdb`**.
- Sign-up identity check = **Emp # + last 4 of CNIC** (CNIC itself is never stored).

### The read-only HR login (created this session)
A dedicated least-privilege Postgres login so the app can read **only** the one HR table.

Created on the primary VM (`root@hr-postgres-db02`, via `sudo -u postgres psql -d people_nucleus`):
```sql
CREATE ROLE jazzworld_connect_ro LOGIN PASSWORD '<strong-password>';
ALTER ROLE jazzworld_connect_ro SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE people_nucleus TO jazzworld_connect_ro;
GRANT USAGE ON SCHEMA public TO jazzworld_connect_ro;
GRANT SELECT ON public.hrsrc_ihrms__dbo__empbase TO jazzworld_connect_ro;
```
To (re)set its password later, on the VM:
```sql
ALTER ROLE jazzworld_connect_ro PASSWORD '<new-strong-password>';
```

Store the password in OpenShift (from the Mac, replace the value — don't echo it):
```bash
oc create secret generic jazzworld-hrdb -n people-org \
  --from-literal=database-name=people_nucleus \
  --from-literal=database-user=jazzworld_connect_ro \
  --from-literal=database-password='<the-password>' \
  --dry-run=client -o yaml | oc apply -f -
```
Then **restart the API** so it loads the new value (env is read at pod start):
```bash
oc rollout restart deploy/jazzworld-connect-api -n people-org
```

### Verified working (2026-12-14)
Tested the login over PgBouncer `10.205.164.230:6432`:
- ✅ reads `hrsrc_ihrms__dbo__empbase` (count returns)
- ✅ **denied** on any other table (`permission denied`)
- ✅ **read-only** (`cannot execute … in a read-only transaction`)
- PgBouncer accepts the user on `:6432` — no extra userlist step was needed.

Quick re-test from the Mac (pulls password from the secret, doesn't print it):
```bash
PGPASSWORD=$(oc get secret jazzworld-hrdb -n people-org -o jsonpath='{.data.database-password}' | base64 -d) \
psql -h 10.205.164.230 -p 6432 -U jazzworld_connect_ro -d people_nucleus \
  -tAc "select count(*) from hrsrc_ihrms__dbo__empbase;"
```

### Testing a sign-up
Use a **real former employee's** Emp # + last-4 CNIC that you legitimately have (don't pull a
stranger's details out of the table — that pair is the impersonation credential the CNIC
check exists to stop). Or insert a clearly-fake "Test Alumni User" row and delete it after.

---

## 6. Deployment & git workflow (People_Nucleus monorepo)

- Repo: **AI-HR-JAZZWORLD/People_Nucleus**. Local checkout:
  `/Users/zaid/Documents/Jazz/TA-Nucleus /People_Nucleus` (default branch `main`).
- **Merging to `main` auto-deploys** via the CI workflow "Deploy Talent Acquisition" on the
  self-hosted runner `ocpv2-people-org`. Deploy steps: checkout → sign in to cluster → apply
  route config → vendor backend wheels → vendor frontend node_modules → build API image →
  build web image → restart worker → wait for rollouts → smoke test → sign out.
- **Branch protection is on:** PRs can't merge until TA checks pass (lint, npm-audit,
  python-audit, security-regression, shared-rate-limit, gitleaks secret scan). Auto-merge is
  **disabled** for the repo — watch checks, then merge.
- **Never merge/deploy without an explicit "deploy it"/"merge" from Zaid** for that change.
- The remote `origin` uses SSH and there's no key on the Mac → **push over HTTPS** with a gh
  token:
  ```bash
  H='!f() { echo username=x-access-token; echo "password=$(/opt/homebrew/bin/gh auth token -u zaidzaki)"; }; f'
  git -c credential.helper= -c "credential.helper=$H" \
    push https://github.com/AI-HR-JAZZWORLD/People_Nucleus.git <branch>
  # gh CLI:
  GH_TOKEN=$(/opt/homebrew/bin/gh auth token -u zaidzaki) gh <command>
  ```
- Rollout check: `oc rollout status deploy/nucleus-web -n people-org` (frontend) /
  `deploy/nucleus-api` (backend).
- Moxiv CI stays queued (no runner). Sonar sometimes fails on merges — it's a quality gate,
  not the deploy.

---

## 7. What was changed this session (PRs)

| PR | What | Status |
|---|---|---|
| #255 | Culture Quotient: show candidate **status** ("waiting to be scored", etc.) instead of a red "404 Report not found" for unscored candidates. | merged `d801c8f`, deployed |
| #260 | **Hub landing redesign:** modules as a **vertical list** (left rail on wide screens, stacked under the greeting on mobile); greeting + Ask Alex **centered**; Alex mascot pinned **bottom-right** (tap to talk); larger "People Nucleus / by JazzWorld" wordmark. File: `Talent_Acquisition/frontend/src/app/(hub)/hub/page.tsx`. | merged `7a3fff1`; **deployed & live 2026-12-14** (CI run 49256845121, nucleus-web rolled out) |
| #261 | **Hub nav + cross-app sign-out.** Bigger hub cards + bigger "Sign out". **Home button → `/hub`** added to Talent Acquisition/Employee Lifecycle (shared top bar), **Ascend** (AppShell header), **Offboarding Buddy** (admin console header). **Sign out → Nucleus sign-in page** (`/login?signedout=1`, which now clears the Nucleus session) from Ascend + Offboarding. **Fixed Offboarding sign-out bug:** `logout()` cleared `token` before navigating → re-render tripped the no-session guard that re-opened the console via `?open=offboarding`, bouncing the user back in; now navigates to sign-in and returns before clearing state. Touches 3 deployables (Nucleus/TA, Ascend, Offboarding). | merged `bf6c895`; **deployed & live 2026-12-14** (CI run 49262436715 — all three apps rolled out) |

| #262 | **Label renames (display text only).** Hub tiles: "Talent Acquisition" → **Hiring**, "Performance Management" → **Reward Performance**. Hiring sidebar: "Requisition" → **Jobs to be done**, "Candidate Pipeline" → **Active Candidate Pipeline**. "Talent Acquisition" back-links/breadcrumbs in hiring pages → **Hiring**. Routes/nav keys unchanged. (Left: the "→ Talent Acquisition" vs "Talent Management" routing label.) Nucleus/TA only. | merged `9030194`; **deployed & live 2026-12-14** (CI run 49266625993) |

| #266 | **Jazzmin (Offboarding) admin analytics — clickable theme drill-downs + caption cleanup.** On the Home dashboard "Why they leave" tab, each **theme is now clickable** → a drill-down over the dashboard shows the coded interviews that raised it (leaver's verbatim quote, push/pull, controllability, what might have kept them), the push/pull split, top departments, recurring levers; every row opens that leaver's **full exit record** (existing Exits tab). Removed helper captions: "From invited to a usable, consented insight." / "Interview language chosen by the leaver." / "Share of coded interviews that mention each theme." + the "Live data from finished interviews…" footer. New backend route **`GET /admin/analytics/theme/:code`** (HR-roles, scoped, same quarter/entity as the dashboard so counts agree). Files: `Offboarding_Buddy/backend/src/routes/insights.js`, `frontend/src/api.js`, `frontend/src/components/home/HomePage.jsx`. Theme categories themselves unchanged (already proper categories). | **PR open, awaiting go-ahead to merge** |

> **Local repo was stale (2026-12-15):** working checkout was on `ta-jd-grade` @ `fb6ac56`, **22 commits behind `origin/main`** — including PR #265 (`ob-admin-analytics`, the Home dashboard redesign) which is why local code didn't match production. Re-synced: origin switched to **HTTPS** (`gh auth setup-git` + `git remote set-url origin https://…`; SSH has no key here), fetched, branched `ob-admin-analytics-tweaks` off fresh `origin/main`. **Always `git fetch origin main` and branch off `origin/main` before new work.**
>
> **JD grade "not showing" is cached data, not a bug:** a JD is drafted **once** and stored on the requisition (`service.py` `_draft_jd`; `if not req.get("jd")`), never re-drafted on view. The grade fix (live) only runs on a fresh draft, so **old JDs keep their grade-less copy** → click **Regenerate JD** on the requisition (and the requisition must actually have a grade set).

| #267 | **Jazzmin admin: removed the Insights nav tab.** Top nav now Home · Exits · Alerts (was Home · Exits · Insights · Alerts). The full quarterly report stays reachable from the Home dashboard's "See the full report →" / "Leadership brief" links (`insights` kept in `pagesFor`, dropped from `HR_TABS`). File: `Offboarding_Buddy/frontend/src/components/AdminApp.jsx`. | merged (fast-forward); **deployed & live 2026-12-15** (jazzmin-web rolled out) |

| #268 | **Jazzmin interview: pencil icon for the typing toggle.** Candidate-side dock button that opens the text field was a paperclip (attachment) icon → now a `Pencil` (lucide). Also updated the "use paperclip to type" hints (English + Urdu → پنسل) to match. Files: `Offboarding_Buddy/frontend/src/components/ChatStage.jsx`, `src/i18n.js`. | merged; **deployed & live 2026-12-15** (jazzmin-web rolled out) |

| #269 | **Jazzmin admin: 4 tweaks.** Removed "Leadership brief" button + "See the full report →" link (Home dashboard); removed "HR data" account-menu item + its page (`HrData`; HR data comes from Nucleus now); "How people talk to Jazzmin" language mix → **vertical bar chart** (`LangBars`, languages on x-axis). Files: `home/HomePage.jsx`, `AdminApp.jsx`. The quarterly report page still exists but is now unreachable from the UI (no Insights tab, no report links) — re-add a link if it's ever wanted again. | merged; **deployed & live 2026-12-15** (jazzmin-web rolled out) |

> **Cross-app auth model (as of PR #261):** Nucleus session = a **client-side token in localStorage** (not a cookie). The `/login` page shows the form without bouncing signed-in users, and clears the token when opened with `?signedout=1`. Ascend/Offboarding are separate subdomains with their own session cookie; their "Home" button links to the Nucleus hub literal URL, and their "Sign out" redirects to `…/login?signedout=1` so Nucleus is cleared too.

---

## 8. Open / pending items

- **Culture Quotient:** live-verify that all scored candidates' reports load (needs `oc` +
  the `cq_probe.py` loop). CQ is external; a scored candidate with no report is a CQ-side
  problem. Unscored counts seen: 224 candidates, 121 assessed.
- **Alex text limit:** request is "text model should have **no call restriction for
  everyone**." Current quota (`app/modules/copilot/quota.py`): employee 20 text/5 voice,
  manager 40/10, hr 100/30, admin unlimited. Two options — (1) raise the tenant
  `alex_limits` in Admin Console, or (2) code change to make text unlimited for all roles
  (recommended). **Awaiting Zaid's choice; not yet implemented.**
- **PgBouncer on `hr-postgres-db03` (.231):** not running — DBA task if that replica should
  serve 6432.
- **`hr-postgres-db01` (.229) replica "start failed" (seen 2026-12-15):** Patroni shows db01's
  Postgres not running (no local socket). Cluster still safe — **db02 (.230) = Leader**, db03
  (.231) = streaming replica, 0 lag — but only one healthy replica. DBA should investigate db01.
  Reminder: **`CREATE SCHEMA`/`ALTER ROLE`/write SQL must run on the Leader (db02 .230)**, not db01.
- **`jazzworld_connect` schema for the alumni app (optional, not done):** plan is to reuse the
  existing `jazzworld_connect_ro` login — `CREATE SCHEMA jazzworld_connect AUTHORIZATION
  jazzworld_connect_ro; ALTER ROLE … RESET default_transaction_read_only; ALTER ROLE … SET
  search_path = jazzworld_connect, public;` — run on db02 (.230) as `sudo -u postgres`. HR tables
  stay SELECT-only. Sign-up already works without this; it only moves the app's own tables into
  `people_nucleus`. Awaiting the SQL being run on the Leader.
- **SMTP :25 over VPN:** blocked — ISG task if needed.
- **PR #198 (Ascend sync):** stays unmerged until Zaid says so.
- **Jazzmin interview cleanup (2026-12-15):** Deleted **72 interviews** (DB `jazzmin-db`, via `oc exec jazzmin-api` + Prisma `deleteMany`): **all 12 of Alyan Naqvi's** (`alyan.naqvi@jazz.com.pk`, so he can retake — one completed interview per person is enforced) **+ 69 zero-answer garbage incompletes** (status≠completed with 0 employee messages; 9 Alyan rows overlap). Kept the 6 real completed + 25 partials with ≥1 real answer. Cascade (`onDelete: Cascade` on Message/ExitCoding/DeepdiveRating/RankedReason/FarewellNote/Incident/ConsentNote) cleaned children — 0 orphans. Interview count 103→31. **Full backup** of every deleted row (interviews+messages+codings) at `jazzmin_deleted_interviews_backup_2026-12-15.json` (project root, not in git). App dir inside the pod: `/opt/app-root/src`. **Then also removed 8 "Anonymous" interviews** (UI shows `employeeName || "Anonymous"`, so name null/empty — all test/dev accounts: abduhu.khan/zaid.zaki/mustafa.kamal/shameer.awais, incl. 1 completed w/ 12 answers) → count 31→23, 0 anonymous remaining. Backup: `jazzmin_deleted_anonymous_backup_2026-12-15.json`. **Then removed 6 more** — Muhammad Mustafa Kamal (`mustafa.kamal1@`, 4) + Muhammad Shahmeer Awais (`shameer.awais@`, 2, incl. 1 completed) → count 23→17. Backup: `jazzmin_deleted_mustafa_shahmeer_backup_2026-12-15.json`.
- **Housekeeping:** `exit` the root PAM session on `hr-postgres-db02` when DB work is done;
  `oc logout` at end of day; delete any token/credential that landed in a chat or file.

---

## 9. Handy one-liners

```bash
# Who am I / is the secret there
/opt/homebrew/bin/oc whoami
/opt/homebrew/bin/oc get secret jazzworld-hrdb -n people-org

# Pods / deploys in the namespace
/opt/homebrew/bin/oc get pods -n people-org
/opt/homebrew/bin/oc get deploy -n people-org

# Restart an app after a secret change
/opt/homebrew/bin/oc rollout restart deploy/jazzworld-connect-api -n people-org

# Peek at HR leavers (read-only, runs in the pod)
oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python - 50' < empbase_peek.py

# Check a port over the VPN
nc -vz -G 5 10.205.164.230 6432   # primary PgBouncer (should connect)
nc -vz -G 5 10.205.164.231 6432   # replica (refused — PgBouncer not running)
```

## 2026-12-15 — Jazzmin disclosures allowlist (PR #270)
Three Group P&O people (Zaid Zaki, Abduhu Khan, Alyan Naqvi) needed to see the
flagged-interview disclosure material (Employee Relations / Incidents) without the
global DISCLOSURE_ACCESS=console switch (security assessment flagged it) and without
the ER role (which hides the HR dashboard).
- New mechanism: a named allowlist env `DISCLOSURE_EMAILS` (jazzmin-api ConfigMap
  jazzmin-api-config). Empty by default; set to
  zaid.zaki@, abduhu.khan@, alyan.naqvi@jazz.com.pk.
- Listed users keep their HR tabs AND get a dedicated "Disclosures" tab; backend
  canSeeDisclosures/redactTranscript/flagLabel + requireDisclosures honour the list.
  DISCLOSURE_ACCESS stays "er" (secure default unchanged). Incident views are audited.
- Deploy: ConfigMap is version-controlled in openshift/2-backend.yaml BUT the
  deploy-from-ghcr.sh script only rolls the image — it does NOT apply the ConfigMap.
  So after merge, patch the live ConfigMap and restart the api:
    oc patch configmap jazzmin-api-config -n people-org --type merge \
      -p '{"data":{"DISCLOSURE_EMAILS":"zaid.zaki@jazz.com.pk,abduhu.khan@jazz.com.pk,alyan.naqvi@jazz.com.pk"}}'
    oc rollout restart deploy/jazzmin-api -n people-org
- Status: MERGED (PR #270) + DEPLOYED 2026-12-15. New pod jazzmin-api-66fc6488f5
  running new image; ConfigMap patched live; runtime check confirms only the 3
  (zaid/abduhu/alyan) canSeeDisclosures=true, Waleed/others false. DISCLOSURE_ACCESS
  stays "er".

## 2026-12-15 — "Anonymous" exit interviews = missing name, not missing identity (PR #271)
Alyan Naqvi's submitted interview showed as "Anonymous". Root cause: he took it via
the console's "Take the interview myself" button, whose employee token carries only
an email, no name (employeeToken(email, null) in routes/sso.js) -> employeeName=null
-> UI falls back to "Anonymous". Identity WAS captured (employeeEmail alyan.naqvi@,
oid sso:alyan.naqvi@jazz.com.pk); he correctly cannot retake (completed).
- Relabel (done live): interview 5d8f2de6-cbd4-4343-a012-4d4fcf0dd268 employeeName
  set to "Alyan Naqvi" (nameFromEmail). His 3 other nameless rows are abandoned
  in_progress attempts from the same session.
- Code fix (PR #271): interview.js derives employeeName from email when the token has
  no name; sso.js self-interview token now carries the derived name too.
- Status: MERGED (PR #271) + DEPLOYED 2026-12-15. New pod jazzmin-api-79dbbf5b55;
  both fixes confirmed in running image. DISCLOSURE_EMAILS env survived the rollout.

## 2026-12-15 — Deleted Abduhu Khan's first-row exit interview (on request)
Deleted interview d0c977d9-97e9-46c6-b239-235d60ef5eba (Abduhu Khan, completed,
education/"Further study", 15 Dec 18:46 PKT; 23 messages + 1 coding, 0 incidents,
not flagged). Cascade removed children. Backup:
jazzmin_deleted_abduhu_row1_backup_2026-12-15.json (project root). His two older
Nov-6 rows (timed_out + in_progress "Abduhu Khan/Teknosys/ISB") were left untouched.
Total interviews 22 -> 21.

## 2026-12-15 — Deleted Abduhu Khan's re-taken interview (on request)
He took it again; deleted the new top row: interview 11fda014-3272-40a9-9e61-52d801fc416c
(Abduhu Khan, in_progress, started 15 Dec 19:00 PKT; 5 messages, 1 incident). NOTE: it
carried a flagged incident, removed by cascade -> Disclosures count drops by one. Backup:
jazzmin_deleted_abduhu_row2_backup_2026-12-15.json. Nov-6 rows untouched. Total 21 (unchanged;
this row was created after the prior delete).

## 2026-12-15 — Deleted Abduhu Khan's re-taken interview again (on request)
Deleted new top row: interview dabbe919-cbd1-4b96-8fb1-436c2b084984 (Abduhu Khan,
completed, workissues, started 15 Dec 19:06 PKT; 31 messages, 1 incident). Carried a
flagged incident (removed by cascade). Backup: jazzmin_deleted_abduhu_row3_backup_2026-12-15.json.
Nov-6 rows untouched. (3rd Abduhu deletion today — he keeps retaking.)

## 2026-12-16 — JD-edit "something went wrong" = route 30s timeout on slow LLM call (PR #272)
Nucleus JD-creation chat: free-text tweak ("make it more senior") and sometimes
approve returned "Sorry, something went wrong there." Root cause: edit_jd runs
llm.large (full-JD rewrite, up to 2500 tokens) which can exceed HAProxy's 30s route
default -> bare 504 -> frontend errorDetail() returns null -> generic fallback.
nucleus-api / nucleus / nucleus-public routes had NO timeout annotation (fms-api had 120s).
Verified at function level that edit_jd works now (LLM returns a valid patch), so
yesterday's failures were the timeout, not a code bug.
- Fix: haproxy.router.openshift.io/timeout=120s on nucleus-api, nucleus, nucleus-public.
  Manifest: Talent_Acquisition/deploy/openshift/08-routes.yaml (PR #272, source of truth).
  LIVE applied 2026-12-16 (oc annotate, all 3 routes = 120s, verified) + PR #272 MERGED.
- The prompt-driven JD edit capability already EXISTS (POST /ta/requisitions/{id}/jd/edit
  via Alex chat review phase); the timeout was what made it fail intermittently.

## 2026-12-16 — JD was repeating the company intro (PR #273, deployed)
Drafted JD showed the approved company blurb ("JazzWorld is building Pakistan's next-
generation... Build. Scale. Learn. Repeat. ... certified Top Employer...") TWICE: at the
top (intro, pinned by company_intro.ensure_intro) AND again as the "Why JazzWorld"
section (why_jazz = company_intro.intro_for). By design but unwanted.
- Fix: keep the approved copy opening the JD (intro, required), and clear why_jazz=""
  on both _draft_jd (service.py) and edit_jd (chat.py) so it appears once.
- PR #273 merged + deployed 2026-12-16; new pods nucleus-api-77786988d7, fix verified
  in running image. Existing older drafts self-heal on next regenerate/edit.

## 2026-12-17 — Alumni App (JazzWorld Connect): Phase 1 — admin hub + app-admin management
Large feature set (confirmed Nucleus-centered: admin inside Nucleus; app reads
jobs/events from Nucleus, submits referrals/applications back). Phased:
  1. remove "Next up · in N days" app line + email-gated Alumni App Admin hub tile [THIS]
  2. admin manages app-admins (DB-stored, synced) [SHIPPED WITH PHASE 1]
  3. events/webinars created in admin -> app reads them
  4. in-app talent referral -> creates a TA pipeline candidate (source "Referral")
  5. in-app business referral -> new People Nucleus table -> shown in admin
  6. in-app job application -> same TA application form/flow

Phase 1 (shipped, awaiting go-ahead to merge/deploy):
- mobile-app PR #2 (remove-next-up-countdown): removed the "UP NEXT / YOU'RE GOING
  · Next up · in N days" Row and dead countdown() from home_screen.dart hero.
  CI "Analyze & test" PASS. (mobile-app has NO CLAUDE.md; attribution dropped anyway.)
- Nucleus PR #281 (alumni-admin-phase1): all CI checks PASS. NO attribution (CLAUDE.md rule).
  - Backend new module app.modules.alumni: is_app_admin() unifies seed
    (config.ALUMNI_APP_ADMIN_EMAILS = abduhu.khan, zaid.zaki, saqib.riaz1,
    osman.ahmed, quratulain.zareen) + runtime admins stored in new AlumniAdmins
    table (sql.py TABLES, tenant-scoped key email, auto-created).
  - Routes /alumni/me, GET/POST /alumni/admins, DELETE /alumni/admins/{email}
    (admin-only; each change -> activity log). /me/permissions now returns alumni_admin.
  - Frontend: email-gated "Alumni App Admin" pillar on hub (perms.alumni_admin);
    /alumni-admin console (add/remove admins synced via DB + roadmap preview).
- NOTE: repo has stray " 2"-suffixed backup files (e.g. permissions 2.py) in
  People_Nucleus working tree — NOT committed; unrelated pollution to clean up later.

## 2026-12-17 — Alumni App Phases 3-6 + app wiring (SHIPPED, merged)
All merged to main (deploying). NO Claude attribution anywhere.
- Nucleus PR #282 (Phase 3 Events): AlumniEvents table + events module + admin CRUD
  (/alumni/events) + app read (/alumni/app/events, +/{id}, +/{id}/rsvp). Admin console
  Events tab.
- Nucleus PR #283 (Phases 4-6): app.modules.alumni referrals.py/jobs.py/applications.py.
  * Talent referral -> T_REFERRALS + pipeline candidate (source "Referral", status APPLIED).
  * Business referral -> new AlumniBusinessReferrals table; admin "Business referrals" tab.
  * Jobs mapped to app Job wire; apply -> pipeline candidate (source "Alumni App", CNIC+consent).
  * App endpoints under /alumni/app/* (shared-secret, header X-Alumni-Secret).
- mobile-app PR #3 (Dart /v1 adapter): api/lib/src/alumni_v1.dart (NucleusClient + AlumniV1),
  mounted /api/v1/*; proxies to Nucleus /alumni/app/* with user identity. Built from env
  NUCLEUS_BASE_URL (default http://nucleus-api:8080) + ALUMNI_APP_SHARED_SECRET; 503 until set.
  deploy/openshift/api.yaml wires env (secret key alumni-shared-secret, optional).
- mobile-app PR #4 (Flutter flip): AppConfig.isLive(feature) via LIVE_FEATURES dart-define;
  events/referrals/jobs providers -> Api* when live. config/real.json: API_BASE_URL=.../api/v1,
  LIVE_FEATURES=events,referrals,jobs. Rest of app stays mock.

### REQUIRED OPS STEP to make app live features actually work (shared secret, both sides):
  1. Pick a value, e.g. SECRET=$(openssl rand -hex 32)
  2. mobile-app api: oc -n people-org set data secret/jazzworld-connect-api alumni-shared-secret="$SECRET"
     then: oc -n people-org rollout restart deploy/jazzworld-connect-api
  3. nucleus-api: set env ALUMNI_APP_SHARED_SECRET="$SECRET" (+ ALUMNI_APP_TENANT=tenant_demo if needed)
     on the nucleus-api deployment, then rollout restart.
  4. Verify NUCLEUS_BASE_URL reaches nucleus-api in-cluster (http://nucleus-api:8080) — adjust if the
     service name/port differ.
  Until done: the 3 live app screens show a retryable error; rest of app unaffected.
### NEEDS a real-device smoke test (Flutter runtime not verifiable here). To revert a feature:
  remove it from LIVE_FEATURES in config/real.json and redeploy.

## === mobile-app v2 session (2026-12-18) ===
Root causes found for "app wouldn't connect":
- Release APKs were built WITHOUT --dart-define-from-file=config/real.json (only web was) ->
  installed app ran fully mock. Fixed: both APK builds in .github/workflows/deploy.yml now pass
  config/real.json. (PR merged earlier.)
- Release manifest had NO android.permission.INTERNET (Flutter only adds it to debug/profile).
  Fixed: added to android/app/src/main/AndroidManifest.xml (PR #6).
- Internal OpenShift route (*.apps.ocpv2.jazz.com.pk) uses a cert chaining to private Jazz Root CA.
  App bundles jazz_root_ca.dart + trustJazzRootCa(); AUTH client trusted it, but the general
  apiClientProvider (events/referrals/jobs/news/benefits) used a plain Dio -> TLS fail = "No internet".
  Fixed: apiClientProvider now wraps dio: trustJazzRootCa(Dio()) (PR #7). Full verification kept;
  no cert bypass needed (the badCertificateCallback bypass was authorized by user but not used).

Mock seed emptied for clean testing: MockDatabase(seedDemoData:false) in app provider; tests still
  construct MockDatabase() (seeded) so the suite stays green (PR #5).

Phase 1 removals (PR #8, user chose full deletion): deleted Messaging, Rewards/points, Opportunities
  board, Alumni directory browsing. Bottom nav now 4 tabs: Home, Events, Community, Profile. KEPT
  (needed by retained features): alumniRepository + single-profile viewer /alumni/:id; Jobs & Referrals
  (reachable from Home _ReferAndApply). points ledger machinery retained.

Planned next (v2 Phases 2-5, not yet built): admin-managed Home feed / News / Benefits / Alumni card;
  Community rebuilt as social hub (member<->member<->admin msgs + comments + file sharing); HR services
  request->admin-notify->admin-upload->user-receive; admin console redesign + full activity/login logs.

Shared-secret ops step STILL PENDING (see prior entry). Safer patch form (don't recreate the secret,
  it holds DB creds): oc -n people-org patch secret jazzworld-connect-api --type merge
  -p '{"stringData":{"alumni-shared-secret":"<SECRET>"}}'; then rollout restart both deployments.

## === app sign-in timeout root cause + public-route fix (2026-12-18) ===
Symptom: app sign-in "request timed out" on phones. Backend proven healthy
  (POST https://jazzworld-connect-people-org.apps.ocpv2.jazz.com.pk/api/auth/login
  -> 200 in 3.3s from an on-LAN Mac). Root cause: jazzworld-connect had ONLY the
  internal *.apps.ocpv2 route (no public *.jazz.com.pk route like nucleus-public
  / aiawards-public). Phones on mobile data / guest WiFi use external DNS and
  can't resolve/reach the internal domain -> timeout.
FIX = mobile-app PR #9 (branch v2-public-route): adds public Routes
  jazzworld-connect-public (web, /) + jazzworld-connect-api-public (api, /api) on
  host jazzworld-connect.jazz.com.pk; repoints config/real.json to it.
  OPS PREREQ before merge: DNS jazzworld-connect.jazz.com.pk -> cluster public
  ingress + WAF allow (same ingress serving people-nucleus.jazz.com.pk). Then
  merge #9 -> deploy -> app connects from any network. (Change host in 2 route
  host: fields + config/real.json if ops prefers a different name.)

## === public careers apply endpoint (for WAF) ===
External candidates (LinkedIn -> career page) apply via nucleus-api:
  POST https://nucleus-api-people-org.apps.ocpv2.jazz.com.pk/public/apply
  body: {job_id, name, email, [phone, total_experience_years, skills, source...]}
  -> creates T_CANDIDATES status APPLIED (Screening Agent picks it up). Idempotent
  per email+job. "Expert Talent Acquisition" job_id=job_5befd59bf336435eb0a7db96.
Two application doors, both land in Nucleus pipeline:
  1. /public/apply (anonymous, no CV)  2. /careers/* (signup/login/me/resume-url/
  parse-resume/apply/applications - cookie auth, CV upload).
WAF: expose ONLY /public/* and /careers/* on nucleus-api; block the rest; forward
  cookies for /careers/*; add career-page origin to API CORS allowlist.
nucleus-api is internal-only too (no public jazz.com.pk route yet) - WAF/ops must
  publish a public host for /public/* + /careers/* -> nucleus-api service.

## === v2 alumni app builds status ===
DONE: removals (messaging, rewards/points, opportunities, alumni-directory) =
  mobile-app PR #8. Nav now 4 tabs. Foundation: internet permission (#6), Jazz CA
  trust on both clients (#7), empty mock seed (#5), real-config APKs.
STARTING: Phase 2 admin-managed content (Home feed, News, Benefits, Alumni card).
  Then Community social (member<->member<->admin + files), HR request/fulfill,
  notification logs, admin console redesign + login/activity logs.

## === v2 alumni Phase 2 SHIPPED (2026-12-18) — admin-managed content ===
Nucleus PR #286 (branch alumni-referrals-apps-phase456): new alumni backend
  modules news/benefits/card/home + 6 tables (AlumniNews/Spotlight/Benefits/
  Cards/Redemptions/HomeContent); admin CRUD + /alumni/app/* read endpoints;
  admin-console tabs News/Spotlight/Benefits/Card/Home. Membership card
  auto-issues per member, 60s rotating QR token; partner validate/redeem/stats.
mobile-app PR #10 (branch v2-phase2-content, off main, independent of #9):
  Dart proxy routes for news/spotlight/benefits/card/partner/home -> /alumni/app/*;
  news/benefits/card providers now gate per-feature via isLive(); new Home content
  repo (model+Mock+Api+provider) rendered additively on home, falls back to the
  old aggregation when unset. Promote live with LIVE_FEATURES=news,benefits,card,home.
Verified: py_compile clean, tsc --noEmit 0 errors, flutter analyze clean. NOT merged
  (awaiting go-ahead). Next: Phase 3 Community social, Phase 4 HR services, Phase 5
  notifications logs + admin console redesign.

## === v2 alumni Phase 3 SHIPPED (2026-12-18) — community social ===
Nucleus PR #286 (same alumni branch): community backend — post feed
  (posts/comments/reactions/shares/reports), communities/groups (membership,
  group posts, members, speaker invites), DIRECT MESSAGING (member<->member &
  member<->admin), file uploads (validated + blob-stored, 7-day presigned URLs).
  +9 tables (AlumniPosts/Comments/PostLikes/Reports/Communities/CommunityMembers/
  SpeakerInvites/Conversations/Messages). Admin console: Community (moderation) +
  Messages (reply) tabs.
mobile-app PR #10 (branch v2-phase2-content, now covers phases 2+3): proxy routes
  for community/communities/messages + REAL multipart uploads forwarded to Nucleus
  blob; new Direct Messaging feature (conversations list + chat w/ attachments) off
  the Community header; community/groups flipped to isLive gating.
  LIVE_FEATURES=news,benefits,card,home,community,communities,messaging.
INTEGRATION NOTE to verify at deploy: DM open-conversation body uses camelCase
  recipientId/toAdmin from the app; confirm the Nucleus router reads those keys.
  7-day presigned attachment/image URLs expire (S3 ceiling) — durable fix later.
Verified: py_compile + tsc clean; flutter analyze + dart analyze + flutter/dart
  test green. NOT merged (awaiting go-ahead). Remaining: Phase 4 HR services,
  Phase 5 notification logs + admin console redesign.

## === v2 alumni Phases 2+3 MERGED & DEPLOYING (2026-12-18) ===
MERGED to main (auto-deploy): People_Nucleus #286 (alumni backend phases 2+3),
  mobile-app #10 (app content phases 2+3). mobile-app #9 (public route) still OPEN
  on purpose — DO NOT merge until DNS/WAF for jazzworld-connect.jazz.com.pk is live
  (merging it repoints app at a non-resolving host = breaks app).
Still blocking real on-device use (ops): (1) DNS/WAF public host -> then merge #9;
  (2) shared secret oc step on nucleus-api + app; (3) flip LIVE_FEATURES to turn
  new features live (Claude will do once 1+2 ready, to avoid broken screens).

## === v2 alumni Phases 4+5 BUILT, PR'd (not merged) ===
Phase 4 HR services + Phase 5 notifications: People_Nucleus PR #287 (branch
  alumni-phase45), mobile-app PR #11 (branch v2-phase45). HR doc-request flow (SLA,
  admin queue, secure expiring links); notifications store + notify() mirrored to
  admin activity log (wired into comments/DMs/HR status; no fan-out); new admin
  /alumni/activity feed. LIVE_FEATURES adds hr,notifications. Tables auto-create on
  first use (sql.py ensure) but a deploy must RESTART to pick up new config consts.
Item 12 (admin console + logs/login view) building now on branch alumni-phase45.
Pre-existing Nucleus gaps noted (NOT changed, core/auth left alone): /auth/staff-login
  not written to browsable login_audit; login_audit uses hardcoded DEV_TENANT.

## === v2 alumni Phases 4+5 MERGED & DEPLOYING (2026-12-18) ===
MERGED to main (auto-deploy): People_Nucleus #287 (HR services, notifications+mirror,
  admin-console Alumni-activity tab), mobile-app #11 (HR+notifications wiring).
  Phases 2+3 deploys already succeeded. #9 (public route) STILL held for DNS/WAF.
ALL 8 original app items now built & merged. Remaining ops (unchanged): DNS/WAF for
  jazzworld-connect.jazz.com.pk -> merge #9; shared-secret oc step + restart; then
  flip LIVE_FEATURES.

## === PENDING follow-up (blocked by 5-hr usage limit, resets ~16:30 PKT 2026-12-18) ===
User wants, on the STANDALONE alumni-admin page (nucleus-people-org.../alumni-admin,
  the crimson bespoke page.tsx, NOT the shadcn admin-console): (1) move nav to a RIGHT
  sidebar; (2) clearer per-tab titles/labels/help copy; (3) a LOGS tab showing mobile
  app sign-ins ("who uses the app / who signs in"); (4) optional IMAGE UPLOAD on content
  forms (benefits logo, news/event/spotlight/home images) instead of pasting URLs.
Needs (not yet built - agents failed on usage limit before editing anything):
  - Nucleus: admin POST /alumni/uploads (UploadFile->store_upload->{url}); T_ALUMNI_LOGIN_AUDIT
    table + app POST /alumni/app/login-event (shared secret) + admin GET /alumni/login-audit;
    api.ts alumniApi.uploadImage(file)+loginAudit(). 
  - mobile-app Dart API: on successful login, fire-and-forget nucleus.postJson('/alumni/app/login-event',{email,name,platform}).
  - Nucleus frontend: redesign alumni-admin/page.tsx (right sidebar, copy, Logs tab, image-upload widget).
  Resume after usage reset.

## === alumni-admin redesign MERGED & DEPLOYING (2026-12-19) ===
MERGED: People_Nucleus #288 (alumni-admin page right-sidebar redesign, clearer copy,
  "App sign-ins" Logs tab, image-upload on news/spotlight/benefits/home forms;
  backend admin POST /alumni/uploads, mobile POST /alumni/app/login-event +
  admin GET /alumni/login-audit, AlumniLoginAudit table), mobile-app #12 (app fires
  login-event to Nucleus on /api/auth/login success, non-blocking).
ALL 12 table items + extra admin asks DONE & merged. Only #9 (public route) held for
  DNS/WAF. Ops still pending: DNS/WAF jazzworld-connect.jazz.com.pk -> merge #9;
  shared-secret oc step + restart nucleus-api; then flip LIVE_FEATURES.
