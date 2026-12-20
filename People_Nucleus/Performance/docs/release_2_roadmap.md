# Development Roadmap: Release 2 (Talk and track)

This page divides the release 2 build into phases, and each phase into up to three plans that different people can work on at the same time. It is meant for the build team to split the coding work. It does not go into implementation detail.

Status: **draft, 9 Oct 2026; progress updated 26 Oct 2026.** Plans R2-1A to R2-3B are merged to `main` (R2-3A by PR #9, R2-3B by PR #10, 26 Oct 2026); plan R2-3C (Scorecard Forecast Agent on stand-in numbers) is built on branch `phase-r2-3c` (26 Oct 2026, owner's answers A-138 to A-149). R2-4 and R2-5 have not started.

Scope: release 2 only, the second of three release roadmaps (plain BRD section 15: check-ins, feedback, automatic scorecard feed, Forecast Agent). The final deliverable, due by 31 December 2026, includes all three releases, and nothing is deployed until all three are complete (A-30). Release 2 therefore ends built, tested and ready to deploy. Deployment, UAT, the pilot and go-live are in `final_stage_roadmap.md`; release 1 is `release_1_roadmap.md`; release 3 is `release_3_roadmap.md`.

Naming: plans carry the release in front (R2-1A, R2-2B …) so they never clash with release 1's plan names (1A to 5B), which code comments already use. Features continue release 1's numbering (F21 onwards). Items marked `*` come only from the Developer BRD. IDs such as D-J or U-01 are rows in `open_items.md`.

## How the phases are ordered

1. **Release 1's platform is reused, not rebuilt.** Workflow, audit, settings, jobs, notifications, working days, the access map, the model gateway and the web app shell already exist (release 1, phases 1 to 3). Release 2 adds to them.
2. **Nothing waits for an answer that has not come.** Microsoft 365 (calendars, meetings, transcripts), the data warehouse and Finance's systems are each built against a stand-in behind one interface, as release 1 did for people data and the AI. Work that needs an answer is gathered in phase R2-4.
3. **Open decisions are built as switches with the BRD's default**: recording opt-in and transcripts kept at most 30 days (D-J, P-05), one check-in a quarter with a nudge at day 80 (P-03), 5 working days to confirm a summary (P-04).
4. **Nothing in this roadmap is deployed.** Tests that need the deployed system are in the final stage.

## What release 2 must deliver

| # | Feature | Basis | Waits for |
|---|---|---|---|
| F21 | Four kinds of feedback (self-reflection, manager, peer or stakeholder, upward), each with the giver and viewers of section 6; a peer chooses whether the employee sees their name | Section 6 | Who sees what: C-01, C-02 |
| F22 | Feedback in three taps or fewer from the web, the phone or Teams; voice-to-text | Section 6; FBK-01 `*` | Teams: T-09; voice: T-05 |
| F23 | Ask named people for feedback on a KPI; they are reminded after 5 and 10 days | Section 6 | — |
| F24 | Upward feedback as a twice-yearly pulse; the manager sees a combined view only at three or more answers | Section 6 | — |
| F25 | Monthly self-reflection prompt in Teams or the app; one text box, voice allowed | Section 6 | Teams: T-09 |
| F26 | Check-in scheduling: the Feedback Agent proposes a slot from both calendars; one Teams invite with the agenda (KPIs at risk, feedback since last time, open actions); one-click reschedule `*` | Section 6; FBK-04 `*` | Microsoft 365 access (X-19, Proposal B) |
| F27 | The organiser chooses notes only or record and transcribe; recording needs both people's consent and either can stop it; Teams' own per-meeting controls are respected; the transcript is read through Microsoft's interface | Section 6; R-02 | D-J, I-16 (Legal); X-19 (meeting-AI policy) |
| F28 | Summary: the Feedback Agent drafts what went well, what to improve, actions with owners and dates, and any disagreement in each person's own words; the manager edits and sends; the employee confirms or comments within 5 working days; an unconfirmed summary is marked as such at year-end | Section 6; P-04 | U-01 (own system or Copilot) |
| F29 | Confirmed summaries attach to the KPIs they relate to, as evidence for the rating | Section 6 | — |
| F30 | At least one check-in per quarter; the manager is nudged at day 80 | Section 6; P-03 | — |
| F31 | The transcript is used only for the summary and deleted when the summary is confirmed, or after 30 days at most; the deletion is logged; summaries are kept for the cycle plus two years | Sections 6, 13; P-05, P-06; SEC-08 `*` | D-J, I-16 (Legal) |
| F32 | Feedback Agent tone and specificity check with a suggested rewrite, which the giver can ignore; nudges when things are overdue | Sections 6, 11 | — |
| F33 | Access for feedback, check-in summaries, recordings and transcripts as section 12 sets it; every look at a transcript by anyone other than the person is logged | Section 12 | C-01, C-02 |
| F34 | Scorecard results by kind: provisional (data warehouse, daily), closed (Finance, monthly, after month-end close), locked (year-end, Group CFO); where no feed exists, a checked Excel template stands in as the source, its number keeping the kind it stands in for; a second Finance person approves closed and manual numbers; every number shows its kind, source and arrival time | Section 7; SCR-03, SCR-04, SCR-06 `*` | X-20 |
| F35 | Scorecard score: the slider per measure (0% below threshold, 60% at threshold, 100% at target, 150% cap at stretch, straight line between), weighted sum, as a versioned rule | Section 7; TST-01 to TST-04 `*` | — |
| F36 | Scorecard view by scope, with each line's result, its kind, achievement and payout level; all employees see the JazzWorld and own-unit summary | Section 12; UX-07, SCR-07 `*` | — |
| F37 | Year-end lock by the Group CFO; after it, a change only by a formal restatement, kept as a new version with the original | Section 7; SCR-05 `*` | — |
| F38 | Underpin penalty (up to 100%) recorded on a scorecard with its reason and approver | Section 7; SCR-11 `*` | Who sets it: I-19 |
| F39 | Scorecard Forecast Agent: from month three, the likely year-end value and a range; the monthly run-rate needed for threshold, target and stretch; measures at risk; a one-page ELT note after each month-end close; its own published track record; never used for pay | Sections 7, 11 | Real numbers: X-20; its test: T-04 |
| F40 | The agent rules of release 1 (F10) applied to the Feedback and Forecast Agents: sources in one tap, every accept / edit / reject logged, acceptance report per agent, off switch per agent and per entity, a test before go-live | Section 11 | Tests: T-04, U-13 |
| F41 | My performance shows feedback and check-ins as rows in the same list, filtered by chips; the team list shows last check-in and feedback count | UX-01, UX-04 `*` | — |
| F42 | Teams: give feedback, confirm a summary and answer a nudge without leaving Teams | Section 6; UX-03 `*` | T-09 |

Not in release 2: the projected STI pool (section 7) needs the STI targets and eligible population, which arrive with release 3, so it is built there (R3-3B). Recalculating pay after a restatement is release 3 too.

## What release 2 takes from release 1

| From release 1 | Used for |
|---|---|
| Workflow engine (1A) | The Check-in machine: proposed → scheduled → held → summarised → confirmed |
| Audit log (1A) | Consent, transcript reads and deletions, maker-checker approvals, lock and restatement |
| Run-time settings, working days, jobs, notifications (1A, 3B) | Feedback reminders, the day-80 nudge, the 5-day confirmation, the monthly prompt, transcript deletion |
| Access map and access policy (1B, 4A) | The feedback, summary and transcript rows of section 12 |
| KPIs and progress (2B) | Feedback tagged to a KPI; KPIs at risk on the agenda; summaries attached to KPIs |
| Scorecards and lines (2A) | Results, scores and the lock hang off the lines release 1 created; the line already leaves room for results (U-05) |
| Model gateway and agent rules (2C, 3C) | The Feedback and Forecast Agents; the acceptance report gains a row per agent |
| Teams bot and Microsoft sign-in (4B, 4A) | Feedback and summary confirmation in Teams; matching a Microsoft user to a person |

## Open questions that affect release 2

| ID | Open question | What waits for it | Needed by |
|---|---|---|---|
| D-J, I-16, P-05 | Recording consent model and transcript retention (Legal) | Recording (F27) and deletion (F31); the BRD's gate for release 2 is "Legal approves the consent model" | Built with the default (opt-in; 30 days) from R2-2B. Legal's approval closes release 2 (R2-5B) |
| U-01 | Is the summary drafted by this system from the transcript, or by Microsoft Copilot's recap? | The summary draft (R2-2C) | Start of R2-2C. Built as our own draft until answered, since section 11 gives that job to the Feedback Agent |
| U-12 | Do the external AI APIs (D-K) also receive check-in transcripts and feedback text? | The real Feedback Agent (R2-4C) | Start of R2-4C. Suggestion: put it to Legal with D-J |
| X-19 | Are JazzSure and MMBL on the JazzWorld Microsoft 365 tenant? What is the tenant's Teams meeting-AI policy? | Real calendars, meetings and transcripts (R2-4A) | Start of R2-4A |
| X-20 | Finance systems, month-end close day, which scorecard lines are in the data warehouse, and whether Finance's forecast can be shared | Real feeds (R2-4B); the Forecast Agent's real numbers and back-test (R2-4C) | Start of R2-4B |
| U-11 | The owner said on 5 Oct 2026 that who enters scorecard targets and results is not this project's concern (R-04). Does release 2 still build the feeds and Finance's maker-checker of section 7? | F34 | **Answered 9 Oct 2026: yes**, as suggested; the statement was about release 1's screens |
| U-13 | What JazzWorld data does the Feedback Agent's test before go-live use? Section 11 asks every agent to pass one, and there are no past transcripts | The Feedback Agent's test (R2-4C) | Start of R2-4C. Suggestion: consented practice check-ins in the final stage's UAT |
| C-01, C-02 | Who sees manager feedback, summaries, self-reflections and peer feedback (sections 6 and 12 disagree) | F21, F33 | Built with what both sections agree on until the BRD author rules |
| P-03, P-04, P-06 | Proposed: one check-in a quarter and a nudge at day 80; 5 working days to confirm; summaries kept for the cycle plus 2 years | F28, F30, F31 | Not blocking: run-time settings with these values |
| T-04, T-05, T-09, Proposal B | AI provider and key; speech-to-text; Teams bot software; Microsoft sign-in (all release 1 items) | Real agents (R2-4C), voice (R2-4A), Teams (R2-4A) | As for release 1 |
| I-19 | Who sets the underpin penalty, on what scale, for one unit alone? | Who may record the penalty (F38) | Start of R2-3B. Until then, no role may record it; the field and its history are built |

U-11 to U-13 were added on 9 Oct 2026 while planning this roadmap.

## Phase overview

```mermaid
flowchart LR
    R1(["Release 1<br/>platform"])
    P1["Phase R2-1<br/>Foundations"]
    P2["Phase R2-2<br/>Feedback and<br/>check-ins"]
    P3["Phase R2-3<br/>Scorecard results<br/>and forecast"]
    P4["Phase R2-4<br/>Work that waits<br/>for answers"]
    P5["Phase R2-5<br/>Release 2<br/>tests and close"]
    ANS(["Answers to<br/>open questions"])

    R1 -.-> P1
    P1 --> P2 --> P5
    P1 --> P3 --> P5
    P1 --> P4 --> P5
    ANS -.-> P4

    classDef wait fill:#fde68a,stroke:#b45309,color:#000000
    classDef later fill:#e5e7eb,stroke:#6b7280,color:#000000,stroke-dasharray:4 3
    class P4,ANS wait
    class R1 later
```

Yellow waits for answers. Phases R2-2 and R2-3 run side by side; R2-4 runs alongside both.

| Phase | Name | Main objective | Depends on | Blocked by an open question? |
|---|---|---|---|---|
| R2-1 | Foundations | Data, contract and access for release 2; agents beyond the Goal Agent; Microsoft 365 behind an interface | Release 1 phases 1 to 3 | No |
| R2-2 | Feedback and check-ins | F21 to F33 and F41 on stand-ins | R2-1 | No; built with defaults |
| R2-3 | Scorecard results and forecast | F34 to F39 on stand-in feeds | R2-1 | U-11 before R2-3A starts |
| R2-4 | Work that waits for answers | Real Microsoft 365 and Teams; real feeds; real agents and their tests | R2-1; the R2-2 or R2-3 plan each builds on; release 1 phase 4 | **Yes.** Each plan waits only for its own answers |
| R2-5 | Release 2 tests and close | Release 2's own tests; Legal's approval; hand on to release 3 | R2-2, R2-3, R2-4 | D-J for the close |

## Phase R2-1 — Foundations

- **Objective.** Give the release 2 plans the same starting point, so they can run in parallel.
- **What will be completed.** The release 2 data model and API contract, access rules for the new kinds of data, an agent platform that serves more than one agent, and a Microsoft 365 interface with a stand-in.
- **Dependencies.** Release 1 phases 1 to 3. Can start once plan 3C is done, alongside release 1's phase 4.
- **Open questions.** None block this phase.

**Plan R2-1A — Data model, API contract and access**

- *Scope.* New entities: check-in, consent, summary, feedback item, feedback request, scorecard result (`scorecard_actual` `*`) with its kind, source, maker and checker; the Check-in state machine. Their API resources, added to `domain_model.md` and `api_contract.md`. Access rules for feedback and summaries, recordings and transcripts (section 12; C-01 and C-02 as built until ruled), and a logged read of every transcript by anyone other than the person.
- *Deliverables.* The documents agreed by the owner; the migrations; the role-by-role access tests extended to the new rows.
- *Dependencies.* None inside release 2.
- *Status.* Built 9 Oct 2026 on branch `phase-r2-1a` and merged to `main` the same day: migration 0009, `CHECKIN_MACHINE`, the P2 and P5 access rules, the encrypted transcript store, the release 2 run-time settings; `domain_model.md` and `api_contract.md` ("Release 2"). Owner's answers: C-08, C-02 (upward), R-02, U-11, A-31 to A-37, T-15. Routes and screens come with R2-2 and R2-3, as planned.

**Plan R2-1B — Agents beyond the Goal Agent**

- *Scope.* Generalise release 1's agent pieces so each agent is registered once: structured answers with sources `*` (AGT-10, AGT-11), the off switch per agent and per entity (R-07), outcomes logged per agent, and the monthly acceptance report (R-09) with a row per agent. Protected characteristics never reach any agent.
- *Deliverables.* The Goal Agent running on the general pieces unchanged; places for the Feedback and Forecast Agents.
- *Dependencies.* Release 1's 2C and 3C.

**Plan R2-1C — Microsoft 365 behind an interface**

- *Scope.* One interface for what release 2 needs from Microsoft 365: free and busy times, creating a Teams meeting with an invite, the meeting's recording and transcription controls, reading a consented transcript. A stand-in that returns made-up calendars and transcripts, so R2-2 runs without Microsoft access.
- *Deliverables.* The interface and the stand-in, with tests. **Built 9 Oct 2026** (branch `phase-r2-1c`; A-51 to A-57; `domain_model.md`, "Microsoft 365 interface"). It also moves and cancels a meeting and deletes a transcript, and holds the consent rule at the interface.
- *Dependencies.* None inside release 2.

## Phase R2-2 — Feedback and check-ins

- **Objective.** Deliver feedback and check-ins end to end on stand-ins.
- **What will be completed.** F21, F23 to F33 and F41; F22 and F25 in the app (Teams and voice in R2-4A).
- **Dependencies.** R2-1. The three plans agree up front on what a summary and a feedback item look like.
- **Open questions.** None block the phase: consent and retention are built with their defaults (D-J, P-05), the summary is drafted by our own agent until U-01 is answered.

**Plan R2-2A — Feedback**

- *Scope.* The four kinds of feedback with their givers and viewers; the peer's choice to show or hide their name; giving feedback in three taps, tagged to a KPI or not; asking named people for feedback on a KPI, with reminders after 5 and 10 days; the twice-yearly upward pulse, shown to the manager only at three or more answers; the monthly self-reflection prompt. Feedback rows in My performance and the feedback count on the team list.
- *Deliverables.* F21, F23, F24, F41 (feedback part); F22 and F25 in the app.
- *Dependencies.* R2-1A.

**Plan R2-2B — Check-ins**

- *Scope.* The Check-in machine. A proposed slot from both calendars (from R2-2C), one invite with the agenda, one-click reschedule `*`. At the start, notes only or record: both people consent, either can stop. The manager edits and sends the summary; the employee confirms or comments within 5 working days; an unconfirmed summary is marked at year-end. Confirmed summaries attach to KPIs. At least one check-in a quarter, nudge at day 80. Transcript deleted on confirmation or after 30 days, the deletion logged; summaries kept for the cycle plus two years.
- *Deliverables.* F26 to F31 on the stand-in; check-in rows in My performance and last check-in on the team list (F41).
- *Dependencies.* R2-1A, R2-1C; release 1's reminders job (3B) for the nudges.

**Plan R2-2C — Feedback Agent on a stand-in AI**

- *Scope.* Slot proposal; the agenda (KPIs at risk, feedback since last time, open actions); the summary draft from a consented transcript (what went well, what to improve, actions with owners and dates, disagreements in each person's words); the tone and specificity check with a suggested rewrite. It never records without both consents, never shows a transcript to anyone else and never invents a quote (section 11).
- *Deliverables.* F32 and the agent parts of F26 and F28, on the stand-in provider.
- *Dependencies.* R2-1B; R2-2B's screens (one meeting point, agreed up front).

## Phase R2-3 — Scorecard results and forecast

- **Objective.** Bring scorecard results into the system and show where JazzWorld and each unit stand and will land.
- **What will be completed.** F34 to F39 on stand-in feeds.
- **Dependencies.** R2-1. Runs alongside R2-2.
- **Open questions.** U-11 before R2-3A starts; I-19 for who records the underpin.

**Plan R2-3A — Results by kind**

- *Scope.* An interface per source (data warehouse, Finance's systems) with stand-ins that send made-up numbers; the checked Excel template for lines with no feed; maker-checker on closed and manual numbers; each number's kind, source and arrival time. The scorecard score by the slider, as a versioned rule that release 3's engine reuses. The scorecard view by scope (section 12), and the JazzWorld and own-unit summary for everyone. Once results exist, the Goal Agent's suggested parents can show how the parent is doing (section 5; U-05 asked only about release 1).
- *Deliverables.* F34, F35, F36.
- *Dependencies.* R2-1A; release 1's 2A lines.

**Plan R2-3B — Lock, restatement and underpin**

- *Scope.* The Group CFO's year-end lock of each scorecard. After it, a change only by a restatement with a reason, kept as a new version with the original. The underpin penalty recorded with reason and approver. Release 3 applies the penalty and recalculates pay; this plan only records them.
- *Deliverables.* F37, F38.
- *Dependencies.* R2-3A.

**Plan R2-3C — Scorecard Forecast Agent on stand-in numbers**

- *Scope.* From month three: likely year-end value and a range, worked out in code from the year-to-date run-rate adjusted for last year's monthly pattern (section 7); the monthly run-rate needed for threshold, target and stretch; measures at risk; a one-page ELT note after each month-end close, drafted by the model from the computed figures; the agent's own track record. Its figures never reach a pay calculation; Finance's forecast stays the reference number.
- *Not in this plan.* The projected STI pool: release 3 (R3-3B).
- *Deliverables.* F39 on stand-in numbers.
- *Dependencies.* R2-1B, R2-3A.

## Phase R2-4 — Work that waits for answers

- **Objective.** Swap each stand-in for the real thing as soon as the answer it needs arrives.
- **What will be completed.** F22, F25 and F42 in Teams; F26 to F28 on real Microsoft 365; F34 on real feeds; F39 and F40 with the real provider and their tests.
- **Dependencies.** R2-1; the R2-2 or R2-3 plan each builds on; release 1's 4A (sign-in, people) and 4B (Teams bot). Each plan starts when its own answers arrive. Trying the real systems needs an environment inside Jazz's infrastructure (U-08).
- **Open questions.** Listed per plan.

**Plan R2-4A — Real Microsoft 365, Teams and voice**

- *Waits for.* X-19; Proposal B and the Microsoft app registration with calendar, meeting and transcript permissions; T-09; T-05 for voice.
- *Scope.* The real Microsoft 365 connector behind R2-1C's interface. Teams: give feedback, answer the self-reflection prompt, confirm a summary and answer a nudge from Teams (on release 1's bot). Voice-to-text for feedback.
- *Deliverables.* F22, F25 and F42 in Teams; F26 and F27 on real calendars and meetings.
- *Dependencies.* R2-2A, R2-2B; release 1's 4A and 4B.

**Plan R2-4B — Real scorecard feeds**

- *Waits for.* X-20.
- *Scope.* The data-warehouse feed (daily, provisional) and the Finance feed (monthly, closed) behind R2-3A's interfaces, with the close day as a setting.
- *Deliverables.* F34 on real feeds.
- *Dependencies.* R2-3A.

**Plan R2-4C — Real provider and agent tests**

- *Waits for.* T-04 (release 1); U-01, U-12, U-13 for the Feedback Agent; X-20 and two earlier years of results for the Forecast Agent's back-test `*`.
- *Scope.* The Feedback and Forecast Agents on the real provider. Urdu input checked `*`. Their tests before go-live: Feedback Agent summary accuracy at least 95% and no unsupported claim in a 200-summary audit `*`; Forecast Agent back-test error at month nine within ±5 points of the final score over two earlier years `*`. If U-01 is "Copilot", the summary comes from the Copilot recap instead and this plan's scope is reset then.
- *Deliverables.* F39 and F40 complete with tests passed, or the tests ready to run in the final stage where they need real check-ins (U-13).
- *Dependencies.* R2-2C, R2-3C.

## Phase R2-5 — Release 2 tests and close

- **Objective.** Prove release 2 works on its own, then close it and hand it on. Nothing is deployed.
- **What will be completed.** Release 2's own test results; Legal's approval of the consent model; what release 3 and the final stage need from release 2, written down.
- **Dependencies.** R2-2, R2-3; R2-4 for the parts that use real systems.
- **Open questions.** D-J (Legal's approval). How a release is closed follows the owner's answer to U-07.

**Plan R2-5A — Release 2 tests**

- *Scope.* Access tests for every role against the feedback, summary, transcript and scorecard rows of section 12; consent, transcript deletion and its log; maker-checker and lock; WCAG 2.1 AA `*`; the screens on Edge, Chrome, Safari and Teams `*`. Release 1's tests keep passing. All of them stay in continuous integration.
- *Deliverables.* Test results and fixes.
- *Dependencies.* R2-2, R2-3.

**Plan R2-5B — Close release 2 and hand it on**

- *Scope.* Legal approves the consent model, the BRD's gate for release 2 (section 15). The owner reviews the release 2 features; the documents are brought up to date; the list for the final stage gains release 2's settings, jobs, Microsoft permissions and feeds.
- *Deliverables.* Release 2 closed; the list for the final stage updated.
- *Dependencies.* R2-5A.

## Handed to the final stage

| Work | Why it waits |
|---|---|
| Microsoft 365 permissions, meeting-AI settings and Teams app set up on production | Deployment (A-30) |
| Feeds switched on against the production data warehouse and Finance's systems | Deployment |
| The Feedback Agent's test, if it needs real consented check-ins (U-13) | Needs the deployed system |
| Access tests on real data for the feedback, summary and transcript rows; UAT of check-ins with HRBPs and managers | Run on the whole system |

## What release 3 takes from release 2

Confirmed feedback and check-in summaries are the evidence the Calibration Agent's pack is built from (section 8). Locked scorecard scores, the underpin and restatements feed the bonus (sections 7 and 9). The Forecast Agent's likely value can feed Finance's quarterly accrual if Finance selects it `*`, and release 3 adds its pool projection. The general agent pieces (R2-1B) serve the Calibration and Increment Agents and the Pay Explainer.

## Recommended overall sequence

**Can run at the same time**

| Phases | How they overlap |
|---|---|
| Release 1 phase 4 and R2-1 | R2-1 starts once release 1's plan 3C is done |
| R2-2 and R2-3 | Side by side, after R2-1 |
| R2-4 alongside R2-2 and R2-3 | Each plan starts when its answers arrive and the plan it builds on exists |
| R2-5 | After R2-2 and R2-3; R2-4 where it is done |

**Plans that run in parallel inside each phase**

| Phase | Parallel plans | Meeting points to agree up front |
|---|---|---|
| R2-1 | R2-1A, R2-1B, R2-1C | 1A defines the check-in and transcript records 1C fills |
| R2-2 | R2-2A, R2-2B, R2-2C | What a summary and a feedback item look like; 2C's draft sits in 2B's screen |
| R2-3 | R2-3A, R2-3B, R2-3C | 3A's result record is what 3B locks and 3C reads |
| R2-4 | R2-4A, R2-4B, R2-4C | None between them |
| R2-5 | R2-5A, then R2-5B | 5B uses 5A's results |

**Must wait for answers**

| Work | Waits for |
|---|---|
| Real calendars, meetings and transcripts (R2-4A) | X-19, Proposal B, Microsoft permissions |
| Teams feedback and confirmation (R2-4A) | T-09 |
| Voice feedback (R2-4A) | T-05 |
| Real scorecard feeds (R2-4B) | X-20 |
| Real Feedback and Forecast Agents and their tests (R2-4C) | T-04, U-01, U-12, U-13, X-20 |
| Results and maker-checker as section 7 describes them (R2-3A) | U-11 |
| Closing release 2 (R2-5B) | D-J (Legal) |

**One way to keep three people busy throughout**

| Stream | R2-1 | R2-2 | R2-3 | R2-4, when answers land | R2-5 |
|---|---|---|---|---|---|
| 1. Platform and integrations | R2-1C | R2-2B | R2-3B | R2-4A | R2-5B |
| 2. Data and access | R2-1A | R2-2A | R2-3A | R2-4B | R2-5A (access) |
| 3. Web app and AI | R2-1B | R2-2C | R2-3C | R2-4C | R2-5A (screens) |

## Sources

Plain English BRD v2.0 (sections 3, 6, 7, 11, 12, 13, 15, including the section 15 figure of releases and gates); Developer BRD v1.3 (sections 3, 4, 5, 7, 8, 9, 10, 11, 12, 14.2, 14.4), marked `*`; `open_items.md`; `release_1_roadmap.md`; CLAUDE.md (project owner's decisions of 30 Sep, 5 Oct, 7 Oct and 9 Oct 2026).
