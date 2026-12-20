# Our Database: Where It Runs and How It Is Set Up

This page is for developers and for the team that runs Jazz's PostgreSQL servers. It says what this system needs from its database server, how the database is set up, and how the application connects to it.

Status: **draft, 5 Oct 2026.** Owner decision (5 Oct 2026, T-10): in OpenShift environments, this system's database runs on a **dedicated PostgreSQL server outside OpenShift**, which the OpenShift containers reach over the network. In development, a local PostgreSQL container stands in for it. Items marked "Proposed" are this design's suggestions; `*` marks Developer BRD items.

This page covers **our own database** only. People data comes from a separate, read-only source (A-1, X-04); nothing on this page applies to it.

## Two data stores

Project decision (owner, 6 Oct 2026): the system uses two data stores with separate jobs.

| | Oracle HCM | Our PostgreSQL |
|---|---|---|
| Job | Source of people data | Everything this system does |
| Holds | Person, position, grade, manager (the reporting line), entity, unit; for pay, salary, FTE, segments and unpaid leave (plan R3-1B, A-175; fields still X-05) | Goals, KPIs and their parents, team KPIs, scorecards, check-ins, pay holds and release dates, ratings and their stages (plan R3-2A), the bonus's eligibility snapshots, runs and results (plan R3-3A), ENABLE's past goals, reviews and final ratings (I-12, migration 0026); later the salary review. The audit log, background jobs, settings, and the access map. Never a salary |
| Access | Read-only. We never write to it and never recreate it | Ours to run: owner login for migrations, limited app login for the running system |
| Reached | Not yet known: database, REST API or extract files (X-04). Until access arrives, the made-up JazzWorld organisation stands in for it behind the same interface (`backend/app/platform/people.py`) | Local PostgreSQL in Docker now; the dedicated server later (below) |

- **The one copy.** The daily refresh copies only what access checks need (position, reporting line, grade, entity, unit) into the access map (Proposal A, T-01). No other table stores organisation data; our tables refer to people by `person_ref` only.
- **Organisational links** (who reports to whom, who sits in which unit) come from Oracle HCM. **Performance links** (which KPI rolls up to which scorecard line or team KPI, who agreed what) are created in this system and live only in our PostgreSQL.
- **Moving to the dedicated server** is a change of connection settings plus running `setup_database.sql` on the server. The code does not change.
- **Pay data** (plan R3-1B): salaries are read from the people source when a screen, an export or Alex asks, through `PeopleDirectory.pay_record`, and are never stored here; only who looked, when and why is (the audit log).
- **Ratings** (plan R3-2A): ratings, their versions, assessments, disputes, hand-over notes and long leave are ours and refer to people by `person_ref`; who is rated and who acts in each step is worked out from the access map at the time, never copied.
- **Bonus** (plan R3-3A, migration 0025): eligibility snapshots keep each person's segments, days, grade and tier as the rules saw them that day, never a salary; a run reads the monthly base from the people source at the time, and only its engine calculation keeps it, as an input to be replayed (A-163). Every bonus table refuses UPDATE and TRUNCATE.
- **Committee packs** (plan R3-5C, migration 0038; A-301): a pack keeps its figures as they stood when it was made, with their SHA-256, so the workbook built on each download is the pack the committee was sent. That includes pay: sums by entity and grade band, and in the People Committee's and VEON RemCo's packs each ELT member's annual base before and after the review and their bonus (A-299, A-304). This is the second place pay is kept, after an engine calculation's inputs (Project decision, A-301). `committee_pack` refuses UPDATE and TRUNCATE; DELETE stays only for removing a test plan year.
- **ENABLE history** (migration 0026; A-218 to A-221): ENABLE's goals, team goals, reviews, competencies and final ratings of 2024 to 2026, for today's P&O demo people only, loaded by `load-enable-history` from the export (the reports stay on the demo machine and are git-ignored). No names, emails, regions, cities or employee numbers are stored: each employee number becomes the demo's person ref and a row is kept only if that ref is in the access map. Two tables keep what ENABLE recorded about a person that year (`enable_person_year`: grade, division, department, designation, manager; `enable_review.manager_ref`: the manager at the time): history to read, never a copy of today's organisation and never read for access (Project decision, A-222). Every ENABLE table refuses UPDATE and TRUNCATE; a reload deletes the year's earlier load in the same transaction. Kept in its own tables, apart from the system's own, as ordinary rows with no embeddings (Project decision, A-225).
- These boundaries are checked by `backend/tests/test_data_boundaries.py`: organisation columns only in the access map, no copy of the people source's tables, performance links as foreign keys in our database, a read-only people interface (`pay_record` included), an app login that cannot change the schema, connection details only in settings, and the ENABLE history never read by pay code or by access (its two past-year tables are the one listed exception to "organisation columns only in the access map").

## Where it runs

| Where | Server | Set up by |
|---|---|---|
| A developer's machine | PostgreSQL 17 container (`compose.yaml`) | `docker compose up`, which runs `backend/db/setup_database.sql` twice: `perf` for the app, `perf_test` for automated tests |
| CI | PostgreSQL 17 service container | The CI workflow, with the same script (`perf` and `perf_test`) |
| The test environment on OpenShift, until the dedicated server exists (A-213, A-215) | A temporary PostgreSQL 16 pod inside OpenShift, made-up data only, no backups (`deploy/openshift/db/`) | `deploy/openshift/deploy.sh`, with the same script (job `perf-db-setup`) |
| Dev, test, UAT, production on OpenShift | The dedicated PostgreSQL server | The database team, with the same script |

Every environment uses the same script and the same two logins, so a permission problem shows up on a developer's machine, not in production. Only the server address, the passwords and TLS differ.

## Two logins

| Login | Used by | Can |
|---|---|---|
| Owner (`perf_owner`) | Alembic migrations only, run as a separate deployment step | Create, change and drop tables, functions and triggers |
| Application (`perf_app`) | The backend and the worker | Read and write rows, use sequences, run functions. Cannot create, alter or drop anything |

The split matters most for the audit log (section 13: tamper-evident). A database trigger refuses any change or deletion of audit entries, and only the owner can switch a trigger off. The running application never has the owner's password, so even a compromised application cannot rewrite the log. This was tested: as the application login, updating an audit entry, disabling its trigger, creating a table and dropping a table are all refused.

The login names above are the defaults; the script takes any names.

## What the server must provide

| Need | Value | Why |
|---|---|---|
| PostgreSQL version | 15 or later; 17 suggested (development and CI use 17) | The schema uses `UNIQUE NULLS NOT DISTINCT` (15+) and `gen_random_uuid()` (13+) |
| Extensions | None beyond PL/pgSQL, which is built in | The job queue (Procrastinate) and the audit triggers are PL/pgSQL |
| Network | OpenShift pods for the backend, the worker and the migration step can reach the server's PostgreSQL port | The server is outside OpenShift |
| Encryption in transit | TLS, with the server's CA certificate given to the application | Proposed; the connection string takes `sslmode=verify-full&sslrootcert=...` |
| Connections | At least (number of backend and worker pods) × 10, plus headroom for migrations and the DBA | Each process keeps up to 10 connections (pool 5 + overflow 5, both settings) |
| Separate databases per environment | One database per environment; no real people data outside production | NFR-06 `*` |
| Backups and recovery | At most 15 minutes of data lost; service back within 4 hours | NFR-04 `*`: needs continuous archiving (point-in-time recovery), not only nightly dumps |
| Retention | Audit log, goals and decisions kept 7 years (proposed, P-06) | Affects backup retention and storage sizing |

## Setting up a new environment

The script is safe to run again: it creates the roles and the database only if they are missing, so running it with another `db_name` adds a second database for the same roles.

1. The database team runs the script once, as an administrator, choosing the passwords:
   ```sh
   psql -h <server> -U <admin> -d postgres \
     -v db_name=perf -v owner_role=perf_owner -v app_role=perf_app \
     -v owner_password='...' -v app_password='...' \
     -f backend/db/setup_database.sql
   ```
2. The two connection strings are stored as OpenShift secrets (how secrets are kept is T-10).
3. Each deployment runs migrations first, as a separate step with the owner's connection string: `alembic upgrade head`. The backend never runs migrations when it starts.
4. Then the backend and worker start with the application's connection string only.

## Connection settings

Read from environment variables by the backend, the worker and Alembic (`backend/app/config.py`; example in `backend/.env.example`).

| Variable | Given to | Example |
|---|---|---|
| `PERF_DATABASE_URL` | Backend and worker pods | `postgresql+psycopg://perf_app:<password>@<server>:5432/perf?sslmode=verify-full&sslrootcert=/etc/perf/db-ca.crt` |
| `PERF_MIGRATION_DATABASE_URL` | The migration step only | The same, with `perf_owner` |
| `PERF_DB_POOL_SIZE`, `PERF_DB_MAX_OVERFLOW` | Backend and worker | 5 and 5 |
| `PERF_DB_CONNECT_TIMEOUT_S` | Backend and worker | 5 |

## Health checks for OpenShift

| Endpoint | Probe | Behaviour |
|---|---|---|
| `GET /api/v1/health/live` | Liveness | Answers 200 while the process runs. Never touches the database, so a database outage does not make OpenShift restart every pod |
| `GET /api/v1/health/ready` | Readiness | 200 when the database answers; 503 when it does not, so OpenShift stops sending requests to the pod until the database is back. Recovery needs no restart (tested) |

## Questions for the infrastructure team

| Question | Suggested answer |
|---|---|
| Which PostgreSQL version runs on the dedicated server? | 17 |
| Is it one server for all environments, or one per environment? | One per environment for production; dev, test and UAT may share a server with separate databases |
| Is the server highly available (a standby that takes over)? | Yes for production, to meet 99.5% a month (NFR-03 `*`) |
| How are TLS certificates issued, and where does the application get the CA certificate? | From the server team, mounted into the pods as a file |
| Who holds the administrator login, and who runs the setup script? | The database team |
| How are backups taken and tested, and can they restore to a point in time? | Continuous archiving, restore tested before go-live |
