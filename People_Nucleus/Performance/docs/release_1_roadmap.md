# Development Roadmap: Release 1 (Goals)

This page divides the release 1 build into phases, and each phase into up to three plans that different people can work on at the same time. It is meant for the build team to split the coding work. It does not go into implementation detail.

Status: **revised 9 Oct 2026** (first drafted 5 Oct 2026 as `roadmap.md`). Phases 0 to 3 are complete (plan 3C merged to `main` on 9 Oct 2026). Phases 4 and 5 have not started.

Scope: release 1 only. This is the first of three release roadmaps. The final deliverable, due by 31 December 2026, includes all three releases, and nothing is deployed until releases 1, 2 and 3 are all complete (project decisions of 7 and 9 Oct 2026; A-30 in `open_items.md`). Release 1 therefore ends built, tested and ready to deploy, not piloted or live. How it fits with the other two releases is under [How the three release roadmaps fit together](#how-the-three-release-roadmaps-fit-together).

Items marked `*` come only from the Developer BRD. IDs such as T-01 or U-05 are rows in `open_items.md`.

## How the phases are ordered

1. **Nothing waits for an answer that has not come.** Phases 0 to 3 use only what is decided (the one exception, U-06 for plan 3B, was answered on 7 Oct 2026). Where a real outside system is missing, the work is built against a stand-in (made-up test people, a stand-in AI, a dev sign-in) behind one interface, as CLAUDE.md already plans.
2. **Work that needs an answer is gathered in phase 4**, in three plans that each start on their own as soon as their answers arrive. None of them waits for the others, and none waits for phase 3 to finish.
3. **Values marked "proposed" do not block anything.** They are built as settings with the BRD value (P-01 weights 5–40%, P-02 nudge after 5 and 10 working days, P-06 audit kept 7 years, I-4 goal-setting window).
4. **Nothing in this roadmap is deployed.** Environments, the penetration test, UAT, the pilot, data loads into production and go-live happen once, for the whole system, in the final stage after release 3 (see [Moved to the final stage](#moved-to-the-final-stage)).

## What release 1 must deliver

| # | Feature | Basis | Waits for |
|---|---|---|---|
| F1 | CEO enters the company scorecard; each CXO enters their SBU scorecard, on screen, no AI; threshold / target / stretch optional | R-04, A-3 | Results upload: U-05 |
| F2 | Team KPI given to many people at once: line manager for own line, unit CXO for the whole unit | Section 5, R-01 | — |
| F3 | Individual KPI: four types, parent required, weights total 100% (5–40% each, proposed) | Section 5, P-01 | — |
| F4 | Submit; the manager agrees, edits or asks for a change with a note | Section 5 | — |
| F5 | Mid-year target change with manager approval; old and new values both kept | Section 5 | — |
| F6 | Monthly progress: actual, confidence colour, optional evidence link | Section 5 | — |
| F7 | KPI tree: a KPI's parent and children, within the viewer's scope | Section 5, section 12 | — |
| F8 | Stretch heat map for managers and the CPO | Section 5 | — |
| F9 | Goal Agent: plain words to a KPI draft, three suggested parents, checks (specific, measurable, weights, not easier than last year) | Sections 5, 11 | AI provider and key (T-04); ENABLE history (I-12); parent progress figure (U-05) |
| F10 | Agent rules: sources shown, every accept / edit / reject logged, monthly acceptance report (R-09), off switch per entity for the CPO (R-07), the test on JazzWorld's own data that the agent must pass before go-live | Section 11 | The test: T-04, I-12 |
| F11 | Spoken goals | Section 5 | T-05 |
| F12 | Teams: type a goal, agree a KPI, answer a nudge without leaving Teams | Section 5; UX-03 `*` | T-09 |
| F13 | Nudge the manager after 5 working days, escalate to the skip-level after 10; monthly progress reminder | P-02 `*` | — |
| F14 | Access worked out daily from the HR record (scopes Own, Line, Unit, All); acting manager's access expires by itself | Section 12 | T-01, X-04, X-05 |
| F15 | Sign-in with the person's Microsoft account | INT-05 `*`; architecture Proposal B | Proposal B |
| F16 | Break-glass: HRBP or Compliance requests, CPO approves, time-limited, logged | Section 12, R-08 | — |
| F17 | Tamper-evident audit log of every create, change, approval, override and export, kept 7 years (proposed) | Section 13, P-06 | — |
| F18 | Joiners, movers and leavers: goals move with the person and are re-agreed with a new manager; a leaver's goals close | Section 4; GOL-14 `*` | X-05 (which fields and events exist) |
| F19 | One-off ENABLE load: last year's goals for the Goal Agent's check and its test before go-live. Built and tested in release 1; run against production in the final stage. No fallback load of 2027 goals: 2027 goal setting runs on the system (A-226) | Sections 8, 15 | I-12 |
| F20 | Runs on OpenShift inside Jazz's infrastructure. Release 1 keeps the system ready for it (containers, health checks, settings from the environment, migrations as a separate step); the deployment itself is in the final stage | T-10 | Deployment after release 3 (A-30); T-10 detail, secrets |

## Open questions that affect release 1

| ID | Open question | What waits for it | Needed by |
|---|---|---|---|
| T-07 | Test frameworks | Automated tests in every plan from phase 1 on | **Answered 6 Oct 2026**: pytest for the backend; Vitest and Playwright for the web app |
| T-01 (Proposal A) | Daily copy of position, reporting line, grade and entity into an access map in our database | Where real access data is kept and refreshed (plan 4A) | **Answered 6 Oct 2026**: accepted; built in plan 1B |
| Proposal B | Microsoft sign-in; browser calls FastAPI; FastAPI checks the token on every call | Real sign-in (4A); matching a Teams user to a person (4B) | Start of 4A |
| X-04, X-05 | What sits behind the user records database, and which fields it holds | Real people data, role mapping, acting managers, joiners / movers / leavers (4A) | Start of 4A |
| T-09 | Teams bot software | Teams channel (4B) | Start of 4B |
| T-05 | Speech-to-text | Spoken goals (4B) | Start of 4B |
| T-04 | AI provider and API key (provider is a setting; stand-in until a key exists) | Real Goal Agent and its test before go-live (4C) | Start of 4C |
| I-12 | ENABLE export and history | "Not easier than last year" check, the test before go-live (4C) | Start of 4C |
| U-05 | Excel upload of scorecard results in release 1 | Upload screen, the progress figure on suggested parents, the file-storage choice (4C) | Start of 4C. The only phase 4 item that can be added late without rework, because the scorecard line leaves room for results |
| U-06 | Which holiday calendar counts for working days, and who keeps it | Nudges and escalations (3B) | **Answered (owner, 7 Oct 2026)**: Monday to Friday minus a holiday list, both run-time settings; built in 1A |
| X-21 | Which positions identify HRBP, Rewards, Finance, CXO, CEO, CPO, People Committee, Compliance, and who keeps that mapping | Real role mapping (4A); access tests on real data (5A). 1B uses a made-up mapping table meanwhile | Start of 4A. Answerable once X-05 is |
| T-12 | How the Goal Agent ranks candidate parents (Developer BRD suggests embeddings `*`) | Real parent ranking (4C). 2C ranks with the stand-in meanwhile | Start of 4C. If it needs new technology (e.g. a vector store), that is added by a later migration; the owner decides then (A-227) |
| U-08 | May a non-production environment inside Jazz's infrastructure, used only by the build team, be set up before release 3 is complete? | Trying real sign-in, Oracle HCM, Teams and the AI API end to end (4A–4C); the Goal Agent's test on JazzWorld's own data (4C) | Start of phase 4. Suggestion: yes; a test environment with no users is not a deployment |
| U-07 | What closes release 1, now that the BRD's gate (a pilot with P&O and one unit in December 2026) cannot run before the final stage | Release 1 close (5B) | Start of phase 5. Suggestion: the owner's review of the release 1 features with their tests passing; the pilot moves to the final stage |
| U-09 | When is the single go-live, and is 2027 goal-setting run on the system or in ENABLE with a Q1 load? | The goal-setting window (I-4). Answered in part (A-226): 2027 goal-setting runs on the system, so no ENABLE fallback | Start of 4C. Section 15 needs release 1 live by 15 Jan 2027 for 2027 goal-setting on the system; the go-live date is still open |
| T-10 | Deployment detail, file storage, secrets | File storage in 4C, only if U-05 is "yes"; everything else is the final stage | Start of 4C for file storage, if needed. The rest is not needed in release 1 |

The events decision (T-03) and the matrix solver are not needed by anything in this roadmap.

U-06, X-21 and T-12 were found while planning this roadmap and added to the register on 5 Oct 2026; U-07 to U-10 were added on 9 Oct 2026 with the change of scope.

## Phase overview

```mermaid
flowchart LR
    P0["Phase 0<br/>Shared<br/>groundwork"]
    P1["Phase 1<br/>Platform<br/>foundations"]
    P2["Phase 2<br/>Goals core"]
    P3["Phase 3<br/>Views, reminders,<br/>oversight"]
    P4["Phase 4<br/>Work that waits<br/>for answers"]
    P5["Phase 5<br/>Release 1<br/>tests and close"]
    ANS(["Answers to<br/>open questions"])
    NEXT(["Releases 2 and 3,<br/>then the final stage"])

    P0 --> P1 --> P2 --> P3 --> P5
    P1 --> P4 --> P5
    ANS -.-> P4
    P5 -.-> NEXT

    classDef done fill:#bbf7d0,stroke:#15803d,color:#000000
    classDef wait fill:#fde68a,stroke:#b45309,color:#000000
    classDef later fill:#e5e7eb,stroke:#6b7280,color:#000000,stroke-dasharray:4 3
    class P0,P1,P2,P3 done
    class P4,ANS wait
    class NEXT later
```

Green is complete, yellow waits for answers. The grey box is outside this roadmap. Phase 4 can run alongside phase 3.

| Phase | Name | Main objective | Depends on | Blocked by an open question? | Status |
|---|---|---|---|---|---|
| 0 | Shared groundwork | Repository, conventions, release 1 domain model and API contract | Nothing | No | Complete |
| 1 | Platform foundations | Workflow, audit, settings and jobs; people and access behind interfaces; web app shell | Phase 0 | No | Complete |
| 2 | Goals core | Scorecards and team KPIs; the individual KPI lifecycle; the Goal Agent on a stand-in AI | Phase 1 | No | Complete |
| 3 | Views, reminders, oversight | KPI tree, team list, heat map; nudges; break-glass and acceptance report | The phase 2 plan each one builds on | No | Complete |
| 4 | Work that waits for answers | Real sign-in and people data; Teams and voice; real AI, ENABLE import, results upload | Phase 1, parts of phase 2, and each plan's own answers | **Yes.** Each plan waits only for its own answers | Not started |
| 5 | Release 1 tests and close | Release 1's own tests; release 1 closed and handed on to releases 2 and 3 | Phases 3 and 4 | U-07 for the close | Not started |

## Phase 0 — Shared groundwork

- **Objective.** Give every later plan the same starting point, so three people can work in parallel without stepping on each other.
- **What will be completed.** A working repository for the web app and the backend, and the agreed release 1 domain model and API contract.
- **Dependencies.** None.
- **Open questions.** T-07 (test frameworks), answered 6 Oct 2026. The domain model leaves room for results on a scorecard line (U-05) and for an access map (T-01).
- **Status.** Complete (merged to `main`, PR #1).

**Plan 0A — Repository and tooling**

- *Scope.* One repository holding the Next.js web app and the FastAPI backend; local PostgreSQL; Alembic set up for our own database only; Procrastinate wired in; a typed API client for the web app generated from the backend's API description; linting and formatting; continuous integration that runs on every change.
- *Deliverables.* "Hello world" running end to end on a developer's machine: web app → backend → database. Short contributor notes.
- *Dependencies.* None.

**Plan 0B — Domain model and API contract**

- *Scope.* The release 1 entities (person and position as references to the user records database, scorecard, scorecard line, team KPI, KPI and its versions, monthly progress, approvals and their reasons, agent suggestions and outcomes, audit entry, run-time settings); the Goal state machine (drafted → submitted → agreed → active → closed); one access interface every module calls to ask "may this person see or change this?"; the list of API resources and their request and response shapes.
- *Deliverables.* Domain model and API contract in `docs/`, agreed by the owner; the first Alembic migration.
- *Dependencies.* None. Runs alongside 0A; hands its migration to 0A's repository at the end.

## Phase 1 — Platform foundations

- **Objective.** Build the pieces every feature uses, against stand-ins where outside systems are missing.
- **What will be completed.** The backend's foundation modules, a people-and-access component running on made-up test people, and the web app's shell.
- **Dependencies.** Phase 0.
- **Open questions.** None block this phase. T-01 was answered during it (6 Oct 2026); Proposal B is still open (see the open questions table).
- **Status.** Complete: 1B and 1C merged to `main` by PRs #2 and #3, 1A merged on 7 Oct 2026.

**Plan 1A — Backend platform**

- *Scope.* Workflow engine (states, transitions, named approver, reason, who and when); audit log (append-only, hash-chained `*`, every create, change, approval, override and export); run-time settings (goal-setting window, weight limits, nudge days, retention, agent switches per entity); background worker with scheduled and queued jobs; working-day counting; notifications with an in-app channel and a slot for a Teams channel later.
- *Deliverables.* These modules, with tests, usable by any capability module through the backend.
- *Dependencies.* Phase 0.

**Plan 1B — People and access, behind interfaces**

- *Scope.* A people-data interface with a made-up JazzWorld organisation (people, positions, reporting lines, grades, entities). The access rules from section 12 for goals and scorecards: scopes Own, Line, Unit and All, and roles worked out from position through a mapping table. A dev sign-in stand-in that lets a developer act as any made-up person. Tests showing each role can read what section 12 allows and cannot read anything else `*`.
- *Not in this plan.* Real people data, where it is stored and refreshed (T-01, X-04, X-05), real sign-in (Proposal B), acting managers (X-05). These are plan 4A.
- *Deliverables.* The access interface from 0B, working on the made-up organisation; the role-by-role access tests.
- *Dependencies.* Phase 0. Writes its sensitive actions to 1A's audit log once that is ready; until then through the agreed interface.

**Plan 1C — Web app shell**

- *Scope.* Layout and navigation that change by role; the "dense and quiet" patterns from section 3 (one list per screen, rows not cards, details folded away); a base list on TanStack Table; form and validation patterns; phone layout; the generated API client; a person switcher for the dev sign-in.
- *Deliverables.* A shell into which the phase 2 screens drop, working on desktop and phone.
- *Dependencies.* Phase 0. Uses mocked responses built from the API contract until 1A and 1B are ready.

## Phase 2 — Goals core

- **Objective.** Deliver the KPI cascade end to end on stand-ins: scorecard lines at the top, KPIs linked to them, agreed by managers, with the Goal Agent drafting.
- **What will be completed.** Features F1 to F6, and F9 and F10 on a stand-in AI.
- **Dependencies.** Phase 1. A KPI cannot be submitted without a parent (section 5), so the three plans agree in phase 0 on what a "parent" looks like, and 2B and 2C use seeded scorecard lines until 2A is done.
- **Open questions.** None block the phase. U-05 is kept out of 2A; the parent progress figure in 2C is left empty until 4C.
- **Status.** Complete: 2A merged to `main` on 8 Oct 2026; 2B and 2C merged by PR #4 on 9 Oct 2026.

**Plan 2A — Scorecards and team KPIs (top of the cascade)**

- *Scope.* Scorecard entry screens: the CEO for the company scorecard, each CXO for their SBU scorecard (R-04); lines with categories and weights totalling 100% `*`; threshold, target and stretch optional (A-3); no AI. Scorecard views by scope (section 12, scorecards row). Team KPIs given to many people in one action: line manager for their own line, unit CXO for the whole unit (R-01).
- *Not in this plan.* Entering or uploading results (U-05).
- *Deliverables.* Scorecard lines and team KPIs available as parents.
- *Dependencies.* Phase 1. Giving a team KPI to many people creates KPIs through 2B's service, agreed in the phase 0 contract.

**Plan 2B — Individual KPI lifecycle**

- *Scope.* The employee's KPI list `*`; add and edit a KPI by hand (four types; measure, unit, baseline, threshold, target, stretch, due date, evidence source); parent required; weight with the unallocated share always shown and the 5–40% limits; submit. The manager agrees, edits, or asks for a change with a note. The Goal state machine. Mid-year change with manager approval, old and new values both kept. Monthly progress.
- *Deliverables.* F3 to F6 working for employees and managers. This plan owns the "add a KPI" screen.
- *Dependencies.* Phase 1. Parents come from 2A; seeded lines until then.

**Plan 2C — Goal Agent on a stand-in AI**

- *Scope.* Model gateway: the only part that calls the AI API; the provider is a setting; a stand-in provider for now. Goal Agent: plain words to a KPI draft; three suggested parents chosen only from what the employee may see; specific-and-measurable check; weights check done by rules, not the model. Every suggestion shows its sources in one tap; every accept, edit and reject is logged; off switch per entity for the CPO (R-07); protected characteristics never sent.
- *Not in this plan.* The real provider, the "not easier than last year" check and the parent progress figure: their places are built and left empty for 4C.
- *Deliverables.* The agent's API and the inline draft that sits in 2B's "add a KPI" screen.
- *Dependencies.* Phase 1; the KPI draft shape from phase 0; 2B's screen for the inline draft (one meeting point, agreed up front).

## Phase 3 — Views, reminders, oversight

- **Objective.** Complete the decided release 1 features that sit on top of the goals core.
- **What will be completed.** F7, F8, F13 (in-app), F16, and the monthly acceptance report in F10.
- **Dependencies.** Each plan can start as soon as the phase 2 plan it builds on is done, so phase 3 overlaps the end of phase 2.
- **Open questions.** None. U-06 (holiday calendar) was answered on 7 Oct 2026.
- **Status.** Complete: 3A, 3B (PR #5) and 3C merged to `main` on 9 Oct 2026.

**Plan 3A — Cascade and manager views**

- *Scope.* KPI tree: parent and children within the viewer's scope. Manager's team list: one row per person with KPI status, overdue first `*`. Stretch heat map for managers and the CPO. Measuring how long it takes to enter or accept a KPI, for the 3-minute target `*`.
- *Deliverables.* F7, F8, and the 3-minute measure. **Built and merged 9 Oct 2026** (A-11 to A-14).
- *Dependencies.* 2A and 2B.

**Plan 3B — Reminders and nudges**

- *Scope.* Nudge to the line manager 5 working days after a KPI is submitted; escalation to the skip-level after 10 (P-02, settings); monthly progress reminder. Delivered in the app; Teams delivery is added in 4B.
- *Deliverables.* F13 in the app. **Built 9 Oct 2026 and merged by PR #5** (A-15 to A-18), with the weights reminder DM-07 left for this plan.
- *Dependencies.* 2B's state machine; 1A's jobs and notifications. U-06 (holiday calendar), answered 7 Oct 2026.

**Plan 3C — Oversight**

- *Scope.* Break-glass: HRBP or Compliance requests, the CPO approves, access is time-limited and logged (R-08). Monthly AI acceptance report: a summary for the People Committee, per-manager figures for the CPO and HRBPs (R-09). A scheduled check that the audit log's chain is unbroken.
- *Deliverables.* F16 and the report in F10. **Built and merged to `main` on 9 Oct 2026** (owner's answers A-19 to A-29): migration 0008, break-glass requests and grants with every look logged, the acceptance report screen with a monthly notice, the daily audit-chain check at 04:00 with its results for the CPO, and an Oversight destination for the roles that use them. Break-glass covers goals and progress only, because ratings and pay arrive in release 3, which extends the same grant to them (A-19).
- *Dependencies.* 1A, 1B; 2C's logged outcomes.

## Phase 4 — Work that waits for answers

- **Objective.** Swap each stand-in for the real thing as soon as the answer it needs arrives.
- **What will be completed.** F9 and F10 with the real provider, F11, F12, F14, F15, F18, F19 (built and tested, not yet run against production), and possibly the results upload.
- **Dependencies.** Phase 1 for all three plans; 2C for 4C; 3B for Teams nudges in 4B. **Each plan starts when its own answers arrive**, and can run alongside phase 3.
- **Open questions.** Listed per plan. All are needed before release 1 can close in phase 5. Without X-04 and X-05, release 1 cannot be tested on real people, which is the biggest risk to the 31 December date. Trying the real systems end to end needs an environment inside Jazz's infrastructure (U-08).

**Plan 4A — Real sign-in and people data**

- *Waits for.* Proposal B; X-04, X-05 and X-21 (T-01 was answered on 6 Oct 2026).
- *Scope.* Microsoft sign-in with the token checked on every call. The real people-data connector over the second, read-only connection, replacing the made-up organisation. Daily refresh of the access map from the real source. Role mapping from the real fields. Acting managers' access expiring by itself. Joiners, movers and leavers: goals move with the person, are re-agreed with a new manager, and close when the person leaves.
- *Deliverables.* F14, F15, F18. The 1B access tests passing on the real data.
- *Dependencies.* 1B. Proposal B can start before the X items.

**Plan 4B — Teams and voice**

- *Waits for.* T-09 and inbound access from Microsoft to the backend (infrastructure request); Proposal B, to match a Teams user to a person. Voice waits separately for T-05.
- *Scope.* Teams bot: type a goal and get the Goal Agent's draft; agree a KPI on a card; answer a nudge; Teams delivery for 3B's nudges. Spoken goals in the web app and in Teams.
- *Deliverables.* F11, F12, and F13 in Teams.
- *Dependencies.* 2C, 3B. Teams and voice are separate pieces, so either can go first. Release 2's feedback and check-ins also use Teams, so the bot is built as a shared channel, not a goals-only one.

**Plan 4C — Goal Agent on the real provider, and the ENABLE import**

- *Waits for.* T-04 (provider and key) and outbound access to the AI API; I-12; U-05; T-12 (parent ranking).
- *Scope.* The real provider set in the gateway. Urdu input checked with that provider `*`. ENABLE import of past goals, used for the "not easier than last year" check and the test before go-live; no fallback load, as 2027 goal-setting runs on the system (A-226). The test on JazzWorld's own data that the agent must pass before go-live: at least 60% of drafts accepted with little or no editing (section 11) and the right parent in the top three at least 85% of the time `*`. **If U-05 is "yes":** the checked Excel upload of results and the progress figure on suggested parents, with its scope set at that time. If "no", nothing further.
- *Deliverables.* F9 and F10 complete with a passed test; F19 built and tested on a copy of the export. Running the import against production is in the final stage.
- *Built in part (2 Nov 2026, A-218 to A-221):* the ENABLE import for the P&O pilot (2024 to 2026: goals, team goals, reviews, competencies and final ratings; migration 0026), the Goal Agent's last-year context from it, the read-only Past years screens and Alex's `past_years`. Still to come: the real provider, the go-live test, everyone beyond P&O (4A's employee numbers), and 2026 loaded again once ENABLE has its year-end reviews and final ratings (A-219, A-226).
- *Dependencies.* 2C. The provider, the ENABLE import and U-05 are three separate pieces that can each start on their own.

## Phase 5 — Release 1 tests and close

- **Objective.** Prove release 1 works on its own, then close it and hand it on to releases 2 and 3. Nothing is deployed in this phase.
- **What will be completed.** Release 1's own test results, the close agreed with the owner, and what releases 2, 3 and the final stage need from release 1, written down.
- **Dependencies.** Phase 3; phase 4 for the parts that use real systems.
- **Open questions.** U-07 (what closes release 1).

**Plan 5A — Release 1 tests**

- *Scope.* Access tests for every role against section 12 for goals and scorecards, on the made-up organisation and on the real data once 4A has it; audit log completeness (every create, change, approval, override and export); speed on the development setup: screens under 2 seconds and agent drafts under 10 seconds `*`; WCAG 2.1 AA `*`; latest Edge, Chrome, Safari and Teams `*`. The same tests stay in continuous integration, so a later release that breaks a release 1 feature fails the build.
- *Not in this plan.* The penetration test and the targets that need the real environments (speed at full scale, availability, recovery); they are in the final stage.
- *Deliverables.* Test results and fixes.
- *Dependencies.* Phase 3; 4A for real access data.

**Plan 5B — Close release 1 and hand it on**

- *Scope.* The owner reviews the release 1 features against this roadmap; release 1 closes on whatever U-07 settles. The documents (`architecture.md`, `domain_model.md`, `api_contract.md`, `open_items.md`) are brought up to date. A written list of what the final stage will need from release 1: settings and secrets, scheduled jobs and their times, network openings, the migration order, and the steps of the ENABLE load.
- *Deliverables.* Release 1 closed; the list for the final stage.
- *Dependencies.* 5A.

## Moved to the final stage

These were in this roadmap until 9 Oct 2026. They need the system deployed, so they now happen once, for the whole system, after release 3 (A-30). The final stage matches the BRD's fourth step, "Shadow, then live" (section 15), and is planned in `final_stage_roadmap.md`.

| Work | Was in | Why it waits |
|---|---|---|
| OpenShift environments: dev, test, UAT and production, with no real people data outside production `*`; secrets; backups and recovery `*`; monitoring `*` | 5A | Deployment. A build-team environment before then is U-08 |
| Penetration test (the Developer BRD says "before release 1" `*`) | 5B | Needs the deployed system; run on all three releases together |
| Access tests on the deployed system for every role and every class of data, including ratings and pay; speed at full scale, availability and recovery targets `*` | 5B | Ratings and pay arrive in release 3; the targets need the real environments |
| UAT with HRBPs and a group of managers (the Developer BRD suggests 20 managers across 3 units `*`) | 5C | Run on the whole system |
| Pilot with P&O and one unit (the BRD's gate for release 1, December 2026) | 5C | Nothing is deployed until releases 1 to 3 are complete. What closes release 1 instead is U-07 |
| The CEO and CXOs enter their scorecards before the goal-setting window opens; the window is set (I-4) | 5C | Done on production, before go-live |
| Running the ENABLE import against production, with 2026 complete (A-226) | 4C, 5C | Before go-live; the date is still open (U-09) |
| Go-live | 5C | After release 3 and the final stage's tests (U-09) |

## How the three release roadmaps fit together

| Roadmap | Covers (plain BRD section 15) | State |
|---|---|---|
| Release 1, Goals (this page) | KPI cascade, Goal Agent, scorecards, Teams, access, audit | Being built |
| Release 2, Talk and track (`release_2_roadmap.md`) | Check-ins, feedback, automatic scorecard feed, Forecast Agent | Draft, 9 Oct 2026; not started |
| Release 3, Decide (`release_3_roadmap.md`) | Calibration room, bonus and salary engine, matrix builder, payroll file | Draft, 9 Oct 2026; not started |
| Final stage, Shadow then live (`final_stage_roadmap.md`) | Everything that needs the whole system deployed (see [Moved to the final stage](#moved-to-the-final-stage)) | Draft, 9 Oct 2026; starts after release 3 |

- **Order.** Releases 1, 2 and 3 are built in the BRD's order, each on the one before. All three, and the shadow run, are due by 31 December 2026 (project decision, 7 Oct 2026); no dates per release yet. Release 2's foundations (R2-1) start once plan 3C is done, alongside release 1's phase 4; release 3's foundations (R3-1) start once release 2's are done. Each release roadmap says what it takes from the earlier ones.
- **What releases 2 and 3 build on.** Phase 1's platform: workflow engine, audit log, run-time settings, jobs, notifications, the access map and access policy, the web app shell. Later releases add their own state machines (Check-in; Rating; Pay cycle) and the pay class of access, which is separate from performance and hidden until the CPO's release date (CLAUDE.md sections 3 and 6). The model gateway and the agent rules of F10 (sources, logged outcomes, off switch, acceptance report) serve every later agent. The Teams bot from 4B is reused by release 2, where feedback is given from Teams and check-ins are arranged there. Break-glass extends to ratings and pay (A-19).
- **Data that flows forward.** KPIs and their progress feed the "what" score of ratings (release 3). Scorecard lines leave room for results (U-05), which release 2's automatic feed fills and release 3 locks at year end. The ENABLE import (F19) covers past goals; the three years of ratings history are needed by release 3's ratings.
- **Integration and testing.** Each release closes on its own tests, run on stand-ins and the development setup. Every release's tests stay in continuous integration, so later work cannot silently break earlier features. Tests that need the whole system deployed run once, in the final stage.
- **Deployment.** Once, in the final stage, after release 3. The open questions it raises are U-08 (a build-team environment before then), U-09 (go-live date and 2027 goal-setting) and U-10 (where the shadow run fits).

## Recommended overall sequence

**Requests to make now, because they take time**

- OpenShift project and access (for the final stage, and earlier if U-08 is "yes"); Microsoft app registration for sign-in and Teams; inbound access from Microsoft to the backend; outbound access to the AI API; the read-only connection to Oracle HCM (X-04, X-05); the ENABLE export (I-12); an AI provider account and key (T-04).
- Questions for the owner now: Proposal B (already written in `architecture.md`, only a yes or no is needed); U-07, U-08 and U-09.

**Can run at the same time**

| Phases | How they overlap |
|---|---|
| 0 → 1 → 2 | One after the other; inside each, all plans run in parallel (done) |
| 2 and 3 | Each phase 3 plan starts as soon as the phase 2 plan it builds on is done |
| 4 alongside 3 | Each phase 4 plan starts when its answers arrive and its phase 1 or 2 input exists |
| 5 | After phases 3 and 4 |

**Plans that run in parallel inside each phase**

| Phase | Parallel plans | Meeting points to agree up front |
|---|---|---|
| 0 | 0A, 0B | 0B hands its first migration to 0A |
| 1 | 1A, 1B, 1C | 1C mocks the API from the contract; 1B writes to 1A's audit log |
| 2 | 2A, 2B, 2C | What a "parent" looks like; 2A creates team KPIs through 2B; 2C's draft sits in 2B's screen |
| 3 | 3A, 3B, 3C | None between them |
| 4 | 4A, 4B, 4C | 4B needs Proposal B, which is also 4A's |
| 5 | 5A, then 5B | 5B uses 5A's results |

**Must wait for answers**

| Work | Waits for |
|---|---|
| Real sign-in, real people data, access refresh, role mapping, acting managers, joiners / movers / leavers (4A) | Proposal B, X-04, X-05, X-21 |
| Teams bot and Teams nudges (4B) | T-09, inbound network access, Proposal B |
| Spoken goals (4B) | T-05 |
| Real Goal Agent and its test before go-live (4C) | T-04 provider and key, outbound access, I-12, T-12 |
| Results upload and parent progress figure (4C) | U-05 |
| Trying the real systems end to end inside Jazz's infrastructure (4A–4C) | U-08 |
| Closing release 1 (5B) | U-07 |

**One way to keep three people busy throughout**

| Stream | Phase 0 | Phase 1 | Phase 2 | Phase 3 | Phase 4, when answers land | Phase 5 |
|---|---|---|---|---|---|---|
| 1. Platform and integrations | 0A | 1A | 2A | 3B | 4B | 5B |
| 2. Goals and access | 0B | 1B | 2B | 3A | 4A | 5A (access, audit) |
| 3. Web app and AI | (helps 0A) | 1C | 2C | 3C | 4C | 5A (speed, accessibility, browsers) |

If a phase 4 plan's answers come early, the stream that would take it can pause its phase 3 work, since phase 3 has no deadline of its own inside release 1.

## Sources

Plain English BRD v2.0 (sections 3, 4, 5, 8, 11, 12, 13, 15, including the section 15 figure of releases and gates); Developer BRD v1.3 (sections 5, 7, 8, 9, 10, 11, 12, 14), marked `*`; `open_items.md`; `architecture.md`; CLAUDE.md (project owner's decisions of 30 Sep, 5 Oct, 7 Oct and 9 Oct 2026).
