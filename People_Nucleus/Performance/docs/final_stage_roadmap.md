# Roadmap: Final Stage (Shadow, then live)

This page plans the work that needs the whole system deployed. It starts when releases 1, 2 and 3 are complete, because nothing is deployed before then (A-30, owner, 9 Oct 2026). It matches the fourth step of the BRD's plan, "Shadow, then live" (section 15), with the deployment work the release roadmaps handed on to it.

Status: **draft, 9 Oct 2026.** Nothing has started. Its timing is open: U-07 (what closes a release, and where the pilot goes), U-08 (a build-team environment earlier), U-09 (the go-live date and 2027 goal-setting) and U-10 (where the shadow run fits under the 31 December 2026 deadline).

Naming: plans are FS-1A and so on. Items marked `*` come only from the Developer BRD. IDs such as T-10 are rows in `open_items.md`. The release roadmaps are `release_1_roadmap.md`, `release_2_roadmap.md` and `release_3_roadmap.md`; each ends with a list of what it hands to this stage.

## The BRD's gate for this stage

Pay comes from the system only after a full cycle has been computed beside Excel with zero unexplained differences, and the fairness test is passed (section 15).

## Phase overview

```mermaid
flowchart LR
    R(["Releases 1, 2, 3<br/>complete"])
    P1["Phase FS-1<br/>Environments"]
    P2["Phase FS-2<br/>Whole-system<br/>tests"]
    P3["Phase FS-3<br/>Data and<br/>cycle set-up"]
    P4["Phase FS-4<br/>UAT, pilot,<br/>go-live"]
    P5["Phase FS-5<br/>Shadow run, then<br/>pay from the system"]

    R --> P1
    P1 --> P2 --> P4
    P1 --> P3 --> P4
    P4 --> P5
```

| Phase | Name | Main objective | Depends on | Open questions |
|---|---|---|---|---|
| FS-1 | Environments | Dev, test, UAT and production on Jazz's infrastructure | All three releases; T-10 | T-10; U-08 can bring it forward |
| FS-2 | Whole-system tests | Security, access, speed, recovery, agents and fairness on the deployed system | FS-1 | — |
| FS-3 | Data and cycle set-up | Real people data, history, plan-year rules and the cycle calendar in production | FS-1 | I-4, I-12 |
| FS-4 | UAT, pilot, go-live | People use the system, then everyone does | FS-2, FS-3 | U-07, U-09 |
| FS-5 | Shadow run, then pay from the system | The pay cycle beside Excel until nothing is unexplained | FS-4 | U-10 |

## Phase FS-1 — Environments

**Plan FS-1A — Environments and deployment**

- *Scope.* The web app, backend and worker on OpenShift; the database on its dedicated PostgreSQL server (`database.md`); dev, test, UAT and production; UAT on anonymised data shaped like production, with no real people or pay data outside production `*`; migrations as a separate deployment step; the network openings (inbound from Microsoft for Teams, outbound to the AI API, the read-only people source, the feeds of release 2, payroll files of release 3).
- *Waits for.* T-10 (deployment detail, secrets, file storage). U-08 is "yes" (2 Nov 2026): the test environment already runs on OpenShift with the made-up organisation, deployed by CI/CD (A-213 to A-215, `deploy/openshift/`); this plan adds UAT and production, the dedicated database server, real sign-in and real secrets handling.

**Plan FS-1B — Secrets, recovery and monitoring**

- *Scope.* Secrets kept as T-10 settles; backups with point-in-time restore, at most 15 minutes of data lost and back within 4 hours, a locked calculation restorable and replayable exactly `*`; monitoring and traces across workflow steps, rule runs, solver runs and agent calls `*`; per-agent figures (calls, speed, acceptance, citation failures, refusals, cost) `*`.
- *Waits for.* T-10.

## Phase FS-2 — Whole-system tests

**Plan FS-2A — Security and access**

- *Scope.* Penetration test (the Developer BRD asks for one before release 1 and release 3 `*`; with one deployment, it runs once on everything). Access tests for every role and every row of section 12 on the real data, each role failing to read what it should not `*`. Every sensitive read in the audit log.

**Plan FS-2B — Speed, scale and recovery**

- *Scope.* Screens under 2 seconds, agent drafts under 10 seconds, a full bonus or salary-review recalculation under 5 minutes, one person under 2 seconds `*`; about 3,000 people, designed for 10,000 `*`; 99.5% availability a month, 99.9% in cycle windows `*`; a restore rehearsed against the recovery targets; the four peak weeks (goal-setting deadline, calibration, pay review, letters) `*`.

**Plan FS-2C — Agents and fairness before go-live**

- *Scope.* Any agent test the releases could not run without production data, such as the Feedback Agent's (U-13): section 11 lets no agent go live without passing its test on JazzWorld's own data. The four-fifths fairness test before go-live (section 13).

## Phase FS-3 — Data and cycle set-up

**Plan FS-3A — Production data**

- *Scope.* The real people source and the daily access map; three years of ENABLE goals, ratings and calibration history, reconciled `*`; the approved plan-year rules (R-03), benchmark data, the sales-commission population, the VEON framework and Group scorecard; the scorecard feeds switched on.
- *Waits for.* X-04, X-05, I-12 and the release 3 data items, if not already in.

**Plan FS-3B — Cycle set-up**

- *Scope.* The cycle calendar (I-4: goal-setting window, mid-year, calibration dates, salary-review effective date, payout date) and the other run-time settings, set by the CPO; the CEO and CXOs enter their scorecards before goal-setting opens, because no KPI can be submitted without a parent; Microsoft permissions and the Teams app on the production tenant.

## Phase FS-4 — UAT, pilot, go-live

**Plan FS-4A — UAT**

- *Scope.* HRBPs, Rewards, Finance and a group of managers (the Developer BRD suggests 20 managers across 3 units `*`) on anonymised data; consented practice check-ins if U-13 settles that way.

**Plan FS-4B — Pilot**

- *Scope.* A pilot with P&O and one unit, the BRD's gate for release 1 (section 15), moved here because nothing is deployed earlier (U-07).

**Plan FS-4C — Go-live**

- *Scope.* Go-live on the date U-09 sets. If 2027 goals were set in ENABLE, they are loaded in the first quarter (section 15). ENABLE runs alongside until it is retired `*`.

## Phase FS-5 — Shadow run, then pay from the system

- *Scope.* A pay cycle computed by the system beside Excel; every per-person difference explained and signed off by Rewards `*`; the fairness test; then pay from the system. The BRD defines this as the 2027 cycle, paid in early 2028 (section 15); the owner's deadline of 7 Oct 2026 puts the shadow run before 31 December 2026. Which cycle is run, and when, is U-10.
- *Gate.* Zero unexplained differences; fairness test passed.

## Requests to make now

These take time and do not depend on any release finishing: the OpenShift project and access; the database server and its network path; the Microsoft app registration with sign-in, calendar, meeting, transcript and Teams permissions; inbound access from Microsoft; outbound access to the AI API; the read-only people source (X-04, X-05); the ENABLE export (I-12).

## Sources

Plain English BRD v2.0 (sections 4, 11, 12, 13, 15, including the section 15 figure of releases and gates); Developer BRD v1.3 (sections 9, 11, 12, 13), marked `*`; `open_items.md`; `database.md`; the three release roadmaps; CLAUDE.md (project owner's decisions of 5 Oct, 7 Oct and 9 Oct 2026).
