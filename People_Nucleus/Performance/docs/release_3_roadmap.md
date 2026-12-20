# Development Roadmap: Release 3 (Decide)

This page divides the release 3 build into phases, and each phase into up to three plans that different people can work on at the same time. It is meant for the build team to split the coding work. It does not go into implementation detail.

Status: **draft, 9 Oct 2026.** Plan R3-1A (rules engine and plan-year configuration) built on 26 Oct 2026 with the owner's answers R-03 and A-155 to A-164. Plan R3-1C's reference uploads built on 26 Oct 2026 (A-165 to A-173); its ENABLE history (2024 to 2026: goals, reviews, competencies and final ratings) built for the P&O pilot on 2 Nov 2026 (A-218 to A-221). Plan R3-1B (pay data, access and holds) built on 28 Oct 2026 on the made-up organisation (A-174 to A-188). The rest has not started.

Scope: release 3 only, the third of three release roadmaps (plain BRD section 15: calibration room, bonus and salary engine, matrix builder, payroll file). The final deliverable, due by 31 December 2026, includes all three releases, and nothing is deployed until all three are complete (A-30). Release 3 therefore ends built, tested and ready to deploy; its gate, reproducing the 2025 and 2026 results (section 15), is a test and is part of this roadmap. Deployment, UAT, the pilot, go-live and the shadow run are in `final_stage_roadmap.md`; the earlier releases are `release_1_roadmap.md` and `release_2_roadmap.md`.

Naming: plans carry the release in front (R3-1A …), and features continue the numbering of releases 1 and 2 (F43 onwards). Items marked `*` come only from the Developer BRD. IDs such as D-A or I-7 are rows in `open_items.md`.

## How the phases are ordered

1. **The rules never break** (CLAUDE.md section 3). Every score, bonus, matrix cell and increment comes from a written, versioned rule; any past number can be replayed with its rule version; no AI model is in the pay path; every rating and pay number has a named approver; nothing about pay is calculated until the CPO has locked the ratings and the CFO the scorecard results.
2. **The engine comes first.** Phase R3-1 builds the rules engine, plan-year configuration and pay access that every later plan uses.
3. **Missing facts do not stop the build.** Section 14's decisions are built as switches with their stated defaults (D-A to D-I). Facts still needed (targets, budgets, the 2025 results, file formats) are configuration or files: the build uses made-up values with the right shape, and the real ones are loaded when they arrive. Where the BRD gives no default, nothing is guessed: the value stays a required input.
4. **Work that needs real data is gathered in phase R3-6**, including the replay of the 2025 and 2026 results that is the BRD's gate for release 3.
5. **Nothing in this roadmap is deployed.**

## What release 3 must deliver

| # | Feature | Basis | Waits for |
|---|---|---|---|
| F43 | Rating scale EE, ME, NI, U with its bonus and salary consequences held as data; the BRD's terms are not expanded | Section 8; RAT-01 `*` | Official wording: I-9 |
| F44 | The "what" score worked out from the person's KPIs with the same slider; the "how" self-assessment and manager assessment against the JazzWorld Manifesto | Section 8; 6.3 `*` | Manifesto criteria: I-9 |
| F45 | The manager proposes a rating with a written reason, after seeing the evidence pack | Section 8 | — |
| F46 | Calibration Agent: a one-page evidence pack per person (KPI results, confirmed feedback, check-in summaries, three years of ratings), every item traceable; flags for a rating out of line with the evidence, the same rating three years running, an override that contradicts the pack, and skewed distributions; it never suggests a rating and never sees salary | Sections 8, 11 | History: I-12 |
| F47 | Calibration room: unit (CXO and HRBP), then ELT (with the Group CEO and CPO); live distribution and live cost on the STI pool; every change needs a reason; the bell curve as guidance with flags or as a hard rule | Section 8; RAT-04, RAT-05 `*` | D-A (default: guidance with flags) |
| F48 | The CPO locks ratings; they are released on a set date; each employee acknowledges and can respond | Section 8 | U-02 (one release date or two) |
| F49 | Dispute within 10 working days (proposed): a grievance case with the skip-level and HRBP, the CPO on escalation; the rating and dependent pay stay frozen | Sections 4, 8; P-07 | D-D, C-05 |
| F50 | A manager change hands over a note that becomes evidence for the new manager; rating protection on long leave | Sections 4, 8; RAT-10, RAT-12 `*` | D-G (no default: "to be defined with Legal") |
| F51 | Three years of ratings and goals from ENABLE available to calibrators | Section 8; RAT-11, INT-09 `*` | I-12 |
| F52 | Four-fifths fairness test on ratings and increments by gender, age band, entity and location, before go-live and after every cycle, reported to the People Committee | Sections 8, 13 | — |
| F53 | Plan-year rules (targets, mixes, slider, matrix design, budgets) as versioned data; the year's bonus framework, scorecards and salary-review budget each need an approval record before the year is approved; the VEON framework and Group scorecard loaded | Sections 7, 9; SCR-02, 5.4 `*` | R-03, X-09, X-10 |
| F54 | STI eligibility: grade and entity map to a tier (the tier follows the role in the entity), not on a sales-commission plan, joined before the cut-off, not excluded by the leaver rule; checked each quarter with HRBPs settling exceptions; pro-rated by days for joiners, leavers, unpaid leave and moves | Section 9; STI-01 to STI-04 `*` | I-2, I-3, X-12 to X-14; D-E, D-F |
| F55 | STI payout: target × blend of scorecard and individual parts by level and unit; EE 150%, ME 100%, NI a flat 0.75–1.2 salaries, U nothing; the CFO's nested mix; the underpin applied first; × monthly base | Section 9; 6.5 `*`; TST-05 to TST-13, TST-21, TST-22 `*` | I-2, I-5, I-6, I-19, I-20; D-B, D-H |
| F56 | Pool: at target, funded at the JazzWorld score, used and remaining (the remainder is a CPO decision, never paid out automatically), PKR and USD kept apart; projected pool for the CFO, CPO and ELT; quarterly accrual for FP&A `*` | Sections 7, 9; 6.6 `*`; TST-10 `*` | C-03, C-04 |
| F57 | Pay gate: no pay calculation until the CPO has locked the ratings and the CFO the scorecard results | Section 4 | — |
| F58 | Pay hold: the numbers are calculated but not released or put in the payroll file until the hold is lifted | Sections 4, 9; TST-20 `*` | X-06 to X-08 |
| F59 | Restatement: everyone affected is recalculated as a new version showing each difference; the original is kept; recovering overpaid money is a CPO decision | Sections 4, 7, 13; 6.9 `*`; TST-19 `*` | D-I |
| F60 | The People Committee approves the STI result before the payroll file is made | Section 9 | — |
| F61 | Salary review eligibility and compa-ratio with its bands; MMBL excluded | Section 10; 6.7 `*` | X-18, U-03 |
| F62 | Matrix Builder: once ratings are locked, the cell percentages that spend exactly the budget under Rewards' rules (rating order, compa-ratio order, minimum increases, the 43 / 50 / 7 band split); two or three versions with cost, spread and people lifted by minimums; Rewards tunes; the CPO approves one (with the CFO if the budget moves); what-if cases before ratings are locked | Section 10; 6.8 `*`; TST-14 to TST-18 `*` | T-11, I-7; D-C, C-06, C-07 |
| F63 | Per-person recommendation (the cell, raised to the minimum if one applies); the manager adjusts within Rewards' limit with a reason; live budget bar per manager, unit and grade band; approval manager → skip-level → unit CXO → Rewards check → CPO, the Group CEO for ELT | Section 10; UX-06 `*` | — |
| F64 | Promotions in the same cycle as a separate line, the merit increase after it on the new grade | Section 10; ASR-08 `*` | X-17, I-17 |
| F65 | Bonus and salary letters released on a set date and acknowledged, each with a "how was this calculated" panel | Sections 9, 10; UX-10 `*` | U-02 |
| F66 | Increment Agent: explains the matrix versions in plain words, briefs each manager on their team, flags pay-equity gaps and odd awards; never changes a number or recommends outside the approved matrix | Section 11 | — |
| F67 | Pay Explainer: answers an employee's or manager's question after release, every factor traced; never reveals anyone else's data or speculates | Section 11 | — |
| F68 | Payroll file per pay element and currency with control totals and approval references; matching the payroll return per person; the cycle cannot close with unexplained differences | Section 9; 6.10, INT-06 `*` | X-01 to X-03 |
| F69 | Pay access: ratings and pay as separate classes from performance (section 12 rows), hidden from employees until the CPO's release date; every look at a rating or salary by anyone other than the person logged; a pay export carries the exporter's name and time and needs a reason; break-glass extended to ratings and pay | Section 12; A-19 | R-06 (who may export) |
| F70 | A formal dispute about a pay outcome | Section 13 | R-05 |
| F71 | Board, People Committee and VEON remuneration committee packs from locked data | Section 14 (item 18); UX-08 `*` | X-11 |
| F72 | Every calculation stores its inputs, rule versions and steps and can be replayed; a nightly replay of a sample alerts on any difference `*` | Section 13; 6, NFR-09 `*` | — |
| F73 | The BRD's gate for release 3: the system reproduces the 2025 and 2026 results (the 2025 bonus table; the 2026 salary-review matrix) | Section 15 (figure); section 12 testing `*` | I-1, I-2, I-7 |

Not built: the CXO and CPO discretionary pools and the tax-slab flag, which appear only in the salary-review prototype (U-04, default "not built").

## What release 3 takes from releases 1 and 2

| From | Used for |
|---|---|
| Release 1: workflow, audit, settings, jobs, notifications (1A) | The Rating and Pay cycle machines; every approval, override, lock, release and sensitive read logged |
| Release 1: access map and policy (1B, 4A), break-glass (3C) | The ratings and pay classes of section 12; break-glass extended to them (A-19) |
| Release 1: people data (4A) | Grade, entity, salary, FTE, joiner / mover / leaver dates and leave for eligibility and proration (X-05) |
| Release 1: KPIs and progress (2B), ENABLE import (4C) | The "what" score; the ENABLE import extended to ratings and calibration history |
| Release 2: confirmed feedback and summaries (R2-2) | The evidence pack |
| Release 2: scorecard scores, lock, restatement, underpin (R2-3) | The scorecard parts of the bonus; the pay gate; restatements that recalculate pay |
| Release 2: Forecast Agent (R2-3C) | Its likely value for the projected pool and the accrual |
| Releases 1 and 2: agent pieces (2C, 3C, R2-1B) | Calibration Agent, Increment Agent, Pay Explainer, with off switches and acceptance reports |

## Open questions that affect release 3

The BRD says most of section 14 must be settled before the pay engine is built. With all three releases due by 31 December 2026, these answers are the biggest risk to the date.

| ID | Open question | What waits for it | Needed by |
|---|---|---|---|
| D-A to D-I | Section 14's decisions (bell curve, Presidents' individual element, scorecard and salary budget, override rights and grievance, joiner cut-off, leaver rule, long-leave protection, bonus salary basis, clawback) | The switches in F47, F49, F50, F54, F55, F59, F62 | Not blocking: built with the stated defaults. D-G has no default, so long-leave protection waits for it |
| I-9 | Official wording of EE, ME, NI, U; the Manifesto criteria | The "how" form (R3-2A) | Start of R3-2A. Until then the form takes its criteria from configuration |
| I-2, I-3, I-5, I-6, I-20 | 2026 STI targets and grade-to-tier map; headcount and eligible population; how the NI amount is set; function and VEON Group scorecards; the 2023 rule | Real STI configuration (R3-6A) and the replay (R3-6B) | Start of R3-6. The engine is built on made-up values with the same shape |
| I-1, I-7 | The exact 2025 scorecard results; the 2026 salary-review budget, rating distribution, population, guideline matrix and Excel model | The release 3 gate: replaying 2025 and 2026 (R3-6B) | Start of R3-6B |
| T-11 | Matrix solver (the Developer BRD suggests a linear-programming library such as HiGHS or OR-Tools `*`) | Matrix Builder (R3-4A) | **Start of R3-4A.** A technology choice, so the owner decides |
| X-18, U-03 | Compa-ratio reference and benchmark data; which band an edge value falls in | CR (R3-4A) | Start of R3-4A. The reference type is stored per plan year so either works `*`; edge built lower-inclusive `*` until answered |
| C-06, C-07 | Who is exempt from the minimum increases; L5's blank matrix cells | Minimums and blank cells (R3-4A) | Built per the plain BRD and as data per plan year until ruled |
| X-17, I-17 | How promotions reach this system; STI policy wording and promotion policy | Promotions line (R3-4B); joiner, leaver and leave rules (R3-3A) | Start of R3-4B and R3-3A |
| X-06 to X-08 | Where pay holds come from, who raises and lifts them | Pay holds (R3-1B) | Built as a case entered in the system `*` (INT-10): Compliance raises and lifts (A-182, A-183) until answered |
| X-09, X-10, R-03 | Who receives and loads the VEON framework and Group scorecard; who approves the year's framework, scorecards and budget | Plan-year approval (R3-1A), the CFO's 30% (R3-3A) | Start of R3-1A for R-03 |
| X-12 to X-14 | The sales-commission population: source, owner, how often | Eligibility (R3-3A) | Start of R3-3A. Built as an upload `*` meanwhile |
| X-01 to X-03 | What DBSS is; how files reach KPMG payroll; file format and cut-offs | Payroll file and reconciliation (R3-5A) | Start of R3-6A. Built on a made-up format meanwhile |
| X-11 | Pack templates and who sends them to VEON | Packs (R3-5C) | Start of R3-5C |
| U-02 | Ratings and pay released on one date or two | Release (F48, F65) | Start of R3-2A. Built as two settings that can hold the same date |
| C-03, C-04 | Who sees the projected pool | F56 | Built for the Group CFO, CPO and ELT until ruled |
| C-05, P-07, R-05, R-06 | Skip-level adjustment of a rating; 10 working days to dispute; who handles a pay dispute; who may export pay data | F49, F69, F70 | P-07 is a setting. R-05 by the start of R3-5B. R-06 answered: Rewards, the CPO and the Group CEO (A-181) |
| I-12 | The ENABLE export and three years of history | History for calibrators (R3-1C), the Calibration Agent's test (R3-6C) | Start of R3-1C for the file layout |
| T-04 | AI provider and key (release 1) | The agents' tests (R3-6C) | Start of R3-6C |

## Phase overview

```mermaid
flowchart LR
    R2(["Releases<br/>1 and 2"])
    P1["Phase R3-1<br/>Engine and<br/>pay foundations"]
    P2["Phase R3-2<br/>Ratings and<br/>calibration"]
    P3["Phase R3-3<br/>Bonus (STI)"]
    P4["Phase R3-4<br/>Salary review<br/>(ASR)"]
    P5["Phase R3-5<br/>Pay out, explain,<br/>report"]
    P6["Phase R3-6<br/>Work that waits<br/>for answers and data"]
    P7["Phase R3-7<br/>Release 3<br/>tests and close"]

    R2 -.-> P1
    P1 --> P2 --> P5
    P1 --> P3 --> P5
    P1 --> P4 --> P5
    P5 --> P7
    P6 --> P7

    classDef wait fill:#fde68a,stroke:#b45309,color:#000000
    classDef later fill:#e5e7eb,stroke:#6b7280,color:#000000,stroke-dasharray:4 3
    class P6 wait
    class R2 later
```

Yellow waits for answers and real data, and runs alongside phases R3-2 to R3-5 as answers arrive. Phases R3-2, R3-3 and R3-4 run side by side on made-up data; they meet where locked ratings feed the bonus and the matrix.

| Phase | Name | Main objective | Depends on | Blocked by an open question? |
|---|---|---|---|---|
| R3-1 | Engine and pay foundations | Rules engine and plan-year configuration; pay data, access and holds; history and reference files | Releases 1 and 2 phase 1 | R-03 for plan-year approval |
| R3-2 | Ratings and calibration | F43 to F52 | R3-1; release 2's evidence | I-9 for the "how" form |
| R3-3 | Bonus (STI) | F53 to F60 | R3-1; release 2's scorecard scores and lock | No; made-up configuration until real values |
| R3-4 | Salary review (ASR) | F61 to F64, F66 | R3-1 | **T-11 before it starts** |
| R3-5 | Pay out, explain, report | F65, F67, F68, F70, F71 | R3-3, R3-4 | No; made-up file format until X-03 |
| R3-6 | Work that waits for answers and data | Real configuration and files; the replay of 2025 and 2026; the agents' tests | Each plan's own answers | **Yes.** Each plan waits only for its own |
| R3-7 | Release 3 tests and close | Release 3's own tests; hand on to the final stage | R3-5, R3-6 | — |

## Phase R3-1 — Engine and pay foundations

- **Objective.** Build what every pay feature stands on, so the later plans run in parallel.
- **What will be completed.** F53, F57, F58, F69, F72, and the data loads behind F51.
- **Dependencies.** Releases 1 and 2 phase 1. Can start as soon as the release 2 foundations are done.
- **Open questions.** R-03 (who approves the year's framework and budget) for R3-1A.

**Plan R3-1A — Rules engine and plan-year configuration**

- *Scope.* Plan years with their status and approval records (R-03); versioned rule tables per plan year (rating scale, tiers, mixes, slider, matrix design, budgets `*`), owned by Rewards and changed with a reason; money in integer minor units, rounding only at the end, the fixed order of operations (CLAUDE.md, calculation conventions); every calculation stores its inputs, rule versions and steps, can be replayed, and a nightly job replays a sample `*`. The pay gate: nothing runs until ratings and scorecard results are locked. The domain model and API contract for release 3, agreed by the owner.
- *Deliverables.* The engine harness with the golden tests TST-01 to TST-04 (from release 2's slider) passing; F53, F57, F72.
- *Dependencies.* Release 2's R2-3A slider.

**Plan R3-1B — Pay data, access and holds**

*Built on 28 Oct 2026 (A-174 to A-188), on the made-up organisation: plan 4A is not built (A-174). F58 and F69 as below; the read rules of the ratings class wait for ratings (R3-2), and the moves each role makes on ratings and pay come with R3-2A, R3-2B and R3-4B (A-176). Left for later: the real people data for pay (4A, X-05), the real source of holds (X-06 to X-08), acting managers' expiry (4A), whether ER raises holds (X-07), and U-02 (one release date or two; built as two that may match). Alex now reads anything the speaker may see on screen, never email, phone or address (A-188).*

- *Scope.* The ratings and pay classes of section 12 in the access policy, for every role in the table, hidden from employees until the CPO's release date; every look at a rating or salary by anyone other than the person logged with who, what, when and why; pay exports with name, time and a reason (R-06); break-glass extended to ratings and pay (A-19). People data needed for pay (salary, FTE, segments; X-05) behind release 1's people interface, on the made-up organisation. Pay holds as a case entered in the system (X-06 to X-08 until answered).
- *Deliverables.* F58 and F69; the role-by-role access tests extended to ratings and pay.
- *Dependencies.* Release 1's 1B and 4A.

**Plan R3-1C — History and reference files**

*Built in part (26 Oct 2026, A-165): the benchmark, commission-population and VEON Group scorecard uploads. The ENABLE history built for the P&O pilot on 2 Nov 2026 (A-218 to A-221): three years of goals, reviews, competencies and final ratings, read only, shown under a person's rating; ENABLE holds no calibration history beyond the final rating. Its use in the calibration room is R3-2B.*

- *Scope.* Release 1's ENABLE import extended to three years of ratings and calibration history `*`, reconciled; uploads with checks for the benchmark data (X-18), the sales-commission population (X-12 to X-14), and the VEON framework and Group scorecard (X-09, X-10). Each works on a made-up file of the expected shape until the real one arrives.
- *Deliverables.* The data behind F51 and the inputs of F54, F55 and F61.
- *Dependencies.* Release 1's 4C import.

## Phase R3-2 — Ratings and calibration

- **Objective.** Deliver the rating cycle from proposal to release, with the evidence and the calibration room.
- **What will be completed.** F43 to F52.
- **Dependencies.** R3-1; release 2's confirmed feedback and summaries (or a stand-in with the same shape). The calibration room's live pool cost comes from R3-3B (one meeting point, agreed up front).
- **Open questions.** I-9; D-A, D-D, D-G; U-02.

**Plan R3-2A — Rating lifecycle**

- *Scope.* The Rating machine: proposed → unit calibrated → ELT calibrated → locked → released → acknowledged, every change with a reason. The "what" score from KPIs; the "how" self-assessment and manager assessment against the Manifesto (form from configuration until I-9). The manager's proposal with a reason. Lock by the CPO; release on a set date; acknowledgement and response. Dispute within 10 working days as a grievance case, the rating and dependent pay frozen (D-D default). Manager hand-over note; long-leave protection switch (D-G).
- *Deliverables.* F43, F44, F45, F48, F49, F50.
- *Dependencies.* R3-1A, R3-1B.

*Built on 29 Oct 2026 (A-189 to A-200), on the made-up organisation. All of the Rating machine on plain screens (A-189): the direct manager proposes with a reason, the skip-level adjusts until the unit step, the unit CXO and the HRBP change ratings in the unit step and the unit CXO marks the unit calibrated, the Group CEO and the CPO change them in the ELT step, the CPO marks ELT calibration and locks the year (no unlock); the pay gate's ratings check is now real. The "what" score from the person's KPIs on the year's slider, stored as a calculation (A-190); the "how" against a new rule kind, `manifesto_criteria`, with placeholder criteria until I-9 (A-191); a `rating_window` setting (A-192); everyone with a manager is rated, the HRBP may leave a person out (A-193); release on the CPO's ratings date, acknowledgement and a response (A-196); disputes with the HRBP and the skip-level, escalation to the CPO, a "dispute open" flag for R3-3 and R3-4 (A-197); hand-over notes on a manager change (A-198); long leave recorded and shown, with the `long_leave_protection` switch off and nothing behind it (A-199). Alex reads ratings as the screen shows them and changes nothing (A-200). Left for R3-2B: the calibration room's grid, live distribution, live pool cost and bell-curve flags. Left for later: I-9 (official wording and the Manifesto criteria), D-G, U-02, C-05, the cycle calendar (IN-05) and the real organisation (4A).*

**Plan R3-2B — Calibration room**

- *Scope.* The room for R3-2A's unit step (CXO and HRBP) and ELT step (ELT, Group CEO, CPO), whose moves and marks R3-2A built on plain screens (A-189): a grid by person with the evidence pack on expand; live distribution; live cost on the STI pool as ratings move; a reason for every change; the bell curve as guidance with flags by default, or a hard rule (D-A); Rewards sees the pay effect of proposed ratings `*`.
- *Deliverables.* F47.
- *Dependencies.* R3-2A; R3-3B for the live pool cost.

*Built on 5 Nov 2026 (A-246), from the owner's calibration sketch, on the made-up organisation. A Calibration tab under Ratings for whoever calibrates (the unit CXO and the HRBP their unit, the Group CEO and the CPO everyone): the group's ratings drawn as a bell curve cut at each rating's share, the agreed curve as dashed lines, a tile per rating with its share and its distance from the curve in points, flagged above or below once the group is large enough; a part of the curve opens its people (each look logged), each with the manager's rating, the what score, the last change and its reason, and the rating on a slider; a moved rating is previewed (the distribution and the bonus pool's estimate from R3-3B, nothing kept) and saved with the others, each with its reason, all or none, in the step the person acts in (R3-2A's moves). The curve is part of the year's rating scale (`curve_percent`, `curve_tolerance_points`, `curve_min_people`), approved with the year; guidance with flags (D-A) unless the CPO switches `rating_curve_hard_rule` on, which stops the unit mark, the ELT mark and the lock while their group is off the curve. Departments inside a unit by head of department (A-105). Alex reads where each group stands against the curve, counts only, and changes nothing. Left for R3-2C: the evidence pack on expand and the Calibration Agent's comments. Not built: Rewards' view of the room (Rewards reads the pool's cost of ratings through the API, R3-3B), an export of the calibrated ratings, a designation column (no job title in the people data).*

**Plan R3-2C — Calibration Agent and the fairness test**

- *Scope.* The evidence pack, every item cited. The flags, worked out by rules, not by the model `*`: rating against evidence, the same rating three years running, an override against the pack, skew by manager, unit, grade and length of service. Skew by gender and other protected groups runs outside the agent, in the fairness test, because protected characteristics are never agent inputs (section 11). The four-fifths test on ratings and increments, reported to the People Committee. On the stand-in provider.
- *Deliverables.* F46, F51 (shown to calibrators), F52.
- *Dependencies.* R3-1C; release 2's R2-1B.

*Built on 6 Nov 2026 (A-250 to A-253), on the made-up organisation (migration 0030). The Calibration Agent (`app/agents`, beside the ratings, never inside them): a person's evidence pack under their rating on the People tab (and from each person in the calibration room), for whoever has a step in the rating and never the person, each look logged: the KPI results and what score, the counts of confirmed feedback and check-ins with the words and summaries the viewer may read today (C-01), the last three years' ratings (locked here, else ENABLE's), the flags and the agent's questions for the meeting (a draft, from the written rules, never naming a rating to give). The flags are worked out by the year's new rule kind `calibration_flags` (bands of the what score per rating, a margin, the fewest confirmed feedback items, years running, length-of-service bands), never by a model: a rating outside its band, an override against the evidence, the same rating years running, thin evidence; skew by manager, unit, grade and length of service against the agreed curve beside the calibration room. Off for an entity with the CPO's switch: nothing shows, the ratings work the same. The fairness test (`app/fairness`): the four-fifths rule on the rate of EE by gender, age band, entity and location, from made-up characteristics kept apart and read nowhere else (a boundary test); run by the CPO's lock and on request by Rewards or the CPO; a Fairness tab for the People Committee, the CPO, the Group CEO and Rewards, counts by group only; the People Committee told of a failure at the lock. Alex reads a person's flags as the pack shows them, never the fairness report. Increments joined the fairness test with R3-4B (A-259). Not built: the real characteristics (4A, X-05), a model for the questions (stand-in only).*

**Plan R3-2D — The Calibration Authority Matrix** (Project decision: P&O's matrix, A-312 to A-322)

- *Scope.* Who may see, propose, change, approve, lock and release a rating at each of the matrix's stages: S1 proposal (the direct manager), S2 department (the head of department), S3 division (the unit CXO), S4 leadership table (the Group CEO changes and signs off; the CPO proposes changes), S5 lock (the CPO). Reason codes and a comment of a set length on every change; the manager asked about the head of department's changes; send-back to the stage below; the curve only advises (D-A). Then the guardrails (the HRBP's acknowledgement of risky changes, concerns that travel to the next stage, flags closed by a named person, the evidence pack opened before a proposal), time-boxed stages, a wider fairness test and dispute panels. Not built, following the document's review comments: S6 (managers see the final ratings and the change log from the lock), declared relationships (no data source), the long-leave rule (O3).
- *Deliverables.* F45 to F49 and F52, as the matrix changes them.
- *Dependencies.* R3-2A, R3-2B, R3-2C, R3-3B (the pool's cost).

*Slice 1 built on 12 Nov 2026 on the local branch `phase-r3-2d` (A-312 to A-318), on the made-up organisation (migration 0040). The stages as above, with a new status `dept_calibrated` and a department step for each head of department (every L5, and L4s later through the role mapping `hod`; a person's head of department is the nearest above them, A-315); the skip-level, the HRBP and the CPO change no rating directly. The CPO's changes at the leadership table are proposals the unit CXO agrees with or not, the Group CEO ruling where not; the sign-off waits for them (A-314). A stage's owner sends one rating back to the stage below with a comment. Reason codes and the run-time setting `rating_comment_min_chars` (50) on every proposal and change; the head of department's changes ask the manager, and the department waits for the answer (A-316). Before the lock a manager sees the proposal and the head of department's changes only; the ratings of the CXOs and the CPO are a closed session for the Group CEO and the CPO, Rewards still reading them through section 12's see-all (A-317; confirmed by the owner, 12 Nov 2026). `rating_curve_hard_rule` removed (A-318); the head of department's room is their department, with its own pool cost. Alex reads the stages, the departments and what waits for the speaker, and changes nothing (eval set 22, Q-53 to Q-57). Left for slices 2 (migration 0041) and 3 (0042): the guardrails, the time-boxes, the fairness test's new cuts and the dispute panels.*

*Slice 2 built on 13 Nov 2026 on the same branch (migration 0041), the matrix's guardrails. Evidence before opinion (P1): a proposal is refused (`evidence_not_opened`) until the proposer has opened the person's evidence pack, which is kept as a record. The HRBP's acknowledgement (8c): a version that moves two or more points, goes to or from U, is coded DIST, goes further from the what score than the proposal, or is on someone with long leave recorded in the year waits for the HRBP covering the person (the CPO where none does), who is told and cannot refuse it. The HRBP's concern (8d): recorded on a rating, it travels to the stage after the one holding the rating (department, division, leadership table or lock), whose owner closes it with a note. The Calibration Agent's flags are kept as records (`rating_flag`), raised by the year's `calibration_flags` rules (never a model) and brought up to date on every change, when a pack is opened and before a stage closes; whoever holds the rating's stage closes each, acted on or dismissed, with one line; a closed flag opens again only when its facts change, and one whose facts no longer hold is cleared; with the agent off for the person's entity nothing waits for a flag. No stage closes (department, division, sign-off, lock) while a flag is open, an acknowledgement is missing or a concern for it waits (`flags_open`, `acknowledgements_waiting`, `concerns_open`); the skew stays advisory. The CPO's reports under Ratings > Cycle: flags closed per person with the dismissal rate, and DIST changes per unit once locked. A person reads their own evidence pack (no flags, no questions) from the release date. Alex reads what waits for the speaker (counts) and the closed flags on a person's rating, and changes nothing (eval set 23, Q-58 to Q-61). PIP and UPLIFT have no data source and are left out. Left for slice 3 (0042): the time-boxes, the fairness test's new cuts and the dispute panels.*

*Slice 3 built on 13 Nov 2026 on the same branch (migration 0042; A-319 to A-322). Time-boxes (matrix section 4, P10): each stage's working days are run-time settings (`rating_stage_s1_working_days` to `rating_stage_s5_working_days` and `rating_stage_s8_working_days`: S1 5, S2 3, S3 3, S4 2, S5 1, S8 15, placeholders until O6); a clock starts when its scope is ready (S1 when `rating_window` opens, S2 when a department's last proposal is in, S3 when a division's last department is approved, S4 when the last division is, S5 at the sign-off, S8 when a dispute is filed); a daily job at 08:00 Pakistan time tells the owner once on the first working day past the deadline (`rating_stage_overdue`) and, two working days later, once, the next level and the CPO (`rating_stage_escalated`); nothing is blocked. The Cycle tab lists the clocks each reader owns or answers for (the CPO and the Group CEO every one). Fairness (10a): beside the EE rate, the NI and U rate fails a group above 125% of the lowest group's, as written (A-320); the cuts add grade, length of service, division and manager; ratings groups under the run-time setting `fairness_min_group` (30) are shown with their size only, "too small to conclude" (the increments test keeps 5); the test is shown live, never kept, at S3 and S4 on the Fairness tab: the unit CXO their division, the HRBP their units, the CPO and the Group CEO everyone and each unit. Disputes (10c, S8; replacing A-197's deciders): the CPO appoints a panel, an HRBP not involved in the rating and a senior leader outside the person's reporting line (A-322); the manager gives a statement and sees only the case's state and that statement; the panel's HRBP records the outcome, upheld or amended, final with no escalation; for heads of department and above the Group CEO decides alone; the outcome is due in 15 working days (S8), the rating and its pay frozen meanwhile (O4 parked); the People Committee, the CPO and the Group CEO read the year's outcomes in total. Alex reads the speaker's time-boxes and the disputes waiting for them (counts), and changes nothing (eval set 24, Q-62 to Q-65). Not built: declared relationships (8d, no data source) and the manager briefing (S6, skipped).*

## Phase R3-3 — Bonus (STI)

- **Objective.** Calculate every person's bonus exactly as JazzWorld's method does, and the pool it is drawn from.
- **What will be completed.** F54 to F56, F59, F60, and the bonus letter in F65.
- **Dependencies.** R3-1; release 2's locked scorecard scores and underpin. Runs alongside R3-2 on made-up ratings.
- **Open questions.** Configuration values (I-2, I-3, I-5, I-6, I-20) arrive in R3-6A; switches D-B, D-E, D-F, D-H, D-I use their defaults.

**Plan R3-3A — Eligibility and payout**

- *Scope.* Eligibility frozen as a snapshot, with segments and quarterly HRBP exceptions; proration by days and FTE; tier from the role in the entity; the mix by level and unit, including the CFO's nested mix and the 2023 rule as an older plan-year version (I-20); the underpin applied before blending; NI flat, U nothing; salary basis per D-H; the pay hold stops release, not calculation.
- *Deliverables.* F54, F55; golden tests TST-05 to TST-13, TST-20 to TST-22 `*` on the made-up configuration.
- *Dependencies.* R3-1A, R3-1B, R3-1C.

*Built on 30 Oct 2026 (A-201 to A-212), on the made-up organisation. A new rule kind, `sti_eligibility` ("Who is in the bonus"), covered by the bonus framework approval, holds the joiner cut-off (D-E default, 30 September), the leaver treatment (D-F default) and NI's flat amount per tier (1.0 in development until I-5) (A-203, A-205). Rewards takes the eligibility snapshot: each person's segments by unit, grade and entity, their days net of unpaid leave and of quarters on an approved commission list (A-207), FTE, and their tier, position first and then grade (A-202); the Group CEO is not calculated (A-204). The HRBP covering a person brings them in or leaves them out with a reason, and marks each leaver good leaver or resigned, being told of every new leaver; until marked, a leaver waits (A-206, A-208). Each snapshot lists who changed since the one before. Rewards may set one person's own target with a reason (A-201). Rewards runs the bonus over the newest snapshot: what-if at any time on the current scores and ratings, final once the pay gate opens (A-211); each result is an engine calculation (`sti_payout` v1) with its inputs, rule versions and steps, and replays. Scores are the latest locked version, JazzWorld's after the underpin; a missing one stops only those who need it (A-209); the CFO's personal part is the CFO's rating (A-210). A pay hold or an open dispute marks a result not releasable, never uncalculated (TST-20). Final results follow the pay record rules, one's own after that year's pay release date; what-if runs only for Rewards, the CPO and the Group CEO. The Bonus tab under Pay; Alex reads the bonus as the screen shows it and changes nothing (A-212). Golden tests TST-05 to TST-09, TST-11 to TST-13 and TST-20 to TST-22 pass on the made-up configuration; TST-10 (the pool) is R3-3B's. The salary basis is the monthly base in the pay record (D-H default, year-end basic, while the record is the year-end one). Left for R3-3B: the pool; for R3-3C: restatement, the People Committee's approval and the letter. Left for later: I-2, I-3, I-5, I-6 and I-20's real values, X-12 to X-14 (the commission list's source) and the real organisation (4A).*

**Plan R3-3B — Pool, accrual and projection**

- *Scope.* Pool at target, funded pool, used and remaining, per currency; the remaining pool as a CPO decision. The projected pool for release 2's Forecast Agent, seen only by the CFO, CPO and ELT (C-03, C-04). The quarterly accrual for FP&A, explained by headcount, salary and score `*`. The live pool cost the calibration room shows.
- *Deliverables.* F56; TST-10 `*`.
- *Dependencies.* R3-3A; release 2's R2-3C.

**Plan R3-3C — Restatement, approval and the bonus letter**

- *Scope.* A restated scorecard or a changed rating recalculates everyone affected as a new version with each difference, the original kept; any recovery of overpaid money as a CPO decision (D-I); the difference paid only through its own approved file. People Committee approval of the STI result. Bonus letters in bulk, released on the payout date, acknowledged.
- *Deliverables.* F59, F60, the bonus part of F65; TST-19 `*`.
- *Dependencies.* R3-3A; release 2's R2-3B.

*Built on 6 Nov 2026 (A-247 to A-249), on the made-up organisation. A People Committee member approves or rejects the newest final run with a reason or minute reference (the members are told when one waits); approval re-checks the pay gate and makes that run the one in force, Rewards and the CPO are told, and from then on Rewards changes nothing by another final run, only by a restatement. A restatement (Rewards) recalculates everyone with the run in force's snapshot and rule versions and each person's base, currency and own target, on the scores and ratings as they now stand (a restated scorecard, a rating changed by a dispute), as a new run with each person's previous amount and difference; the original rows are never changed; it needs its own approval. Overpaid amounts are listed for the CPO, who records recover or not with a reason (D-I), never about their own bonus; nothing is paid or taken back by the system. The bonus letter (UX-10 *) is worked out from the run in force: the bonus, salaries, rating, fixed wording until Rewards supplies the official text, and "How this was calculated"; shown from the CPO's pay release date, kept back by a hold or an open dispute without saying why; a restated letter shows before, now and the difference; one acknowledgement with an optional response for each letter. Notices: a run waiting (People Committee), a decision (Rewards and the CPO), a letter showing (the person; daily at 08:00 Pakistan time, on approval and on setting a pay release date). Others see a person's final result only from the run in force, and one's own only when it shows. Alex reads where the approval stands, the differences and one's own letter, and changes nothing (approving, restating, deciding and acknowledging stay on screen). TST-19 passes on the made-up configuration. Left for R3-5A: the payroll file for the run in force and for a restatement's differences. Left for later: Rewards' official letter wording; whether the People Committee needs a quorum; the clawback policy (D-I).*

## Phase R3-4 — Salary review (ASR)

- **Objective.** Build the year's merit matrix to the budget and apply it person by person, with managers adjusting within limits.
- **What will be completed.** F61 to F64, F66, and the salary letter in F65.
- **Dependencies.** R3-1. Runs alongside R3-2 and R3-3 on made-up ratings.
- **Open questions.** **T-11 before R3-4A starts.** X-18, U-03, C-06, C-07, D-C, X-17, I-17.

**Plan R3-4A — Matrix Builder**

- *Scope.* Eligibility (active on the effective date, not MMBL, not U, past the cut-off); compa-ratio and its bands; once ratings are locked, cost per cell; the solver that spends exactly the budget under the rating and compa-ratio order, the minimum increases (with their exemptions, C-06), blank cells (C-07) and the band split; two or three versions with cost, spread and people lifted; Rewards tunes; the CPO approves one (the CFO too if the budget moves). What-if cases before ratings are locked `*`. The system flags awarded outcomes that break the ordering rules.
- *Deliverables.* F61, F62; golden tests TST-14 to TST-18 `*` on made-up data.
- *Dependencies.* R3-1A, R3-1C.

*Built on 5 Nov 2026 (A-233 to A-237, A-241 to A-245), on the made-up organisation. The first slice (4 Nov) is `reward/asr.py`: a person's compa-ratio, band, cell and minimum (TST-14 to TST-17). The second: a new rule kind, `asr_eligibility` ("Who is in the salary review"), holds the effective date (no default, IN-05: it blocks the year's approval until set), the joiner cut-off (D-E, 30 September), the entities with their own review (MMBL) and the window of joiners the minimums skip (C-06, proposed reading: the last quarter of the year before) (A-243). Rewards builds the matrix in `app/salary_review/`: one matrix per salary-review budget row, a person's entity's budget in their currency or else the group's (A-242); everyone with a pay record assessed, the reasons for leaving people out counted (ineligible, no rating, a grade outside the bands, no job code or no market rate for their job and grade, no budget); the compa-ratio against the benchmark in force by the job code on the pay record and the grade (A-245), refused when older than `matrix_design.benchmark_max_age_months`. Each cell is the grade band's scale x the rating's weight x the compa-ratio band's weight; per band the in-house solver finds the scale that spends exactly the band's share with the minimums counted person by person (A-233, A-241; TST-18 passes with 3,000 made-up people). Options A, B and C from Rewards' weights or the proposed defaults, with "no increase" cells (API only, no screen yet); what-if builds at any time (a budget as a % of pay, another split), final builds only through the pay gate. Each option is an engine calculation (`merit_matrix` v1) and replays. The CPO approves one option per budget, of the newest final build, while the year's rules stand and only when it spends within 0.1% and passes both order checks; the newest approval is in force (A-244). Readers: Rewards, the CPO, the Group CEO and the People Committee every build, cells with counts and cost, never a name; Finance the approved totals. The Salary review tab under Pay (UX-09 `*`: the options side by side, each budget's cells, who was left out, the approved options); Alex reads the approved and the newest build's options and changes nothing (evaluation set 12, Q-23 to Q-25). The CFO's approval when the budget moves does not arise: a final build always spends the year's own budget. Left for R3-4B: each person's recommendation from the approved matrix and the flags on awarded outcomes that break the ordering rules. Still open: X-18 (market median or range midpoint), U-03, C-06, C-07, D-C, X-17, I-17.*

**Plan R3-4B — Pay review desk and approvals**

- *Scope.* Per-person recommendation with every factor shown; the manager's adjustment within Rewards' limit, with a reason; the live budget bar per manager, unit and grade band; the approval chain manager → skip-level → unit CXO → Rewards check → CPO (Group CEO for ELT); promotions as a separate line (X-17, I-17); salary letters in bulk on the set date, acknowledged.
- *Deliverables.* F63, F64, the salary part of F65.
- *Dependencies.* R3-4A.

*Built on 6 Nov 2026 (A-254 to A-259), on the made-up organisation (migration 0031). Rewards opens the pay review desk (`app/salary_review/desk.py`) once the CPO has approved an option of the newest final build for every budget: each person in that build gets a recommendation, an engine calculation (`asr_increment` v1, which replays) of their compa-ratio, cell, minimum and recommended increase, the range the manager may set (the recommendation ± `matrix_design.adjustment_points`, proposed 2, never below the minimum where it applies or 0), the new monthly base rounded once at the end, and the cost (A-254). People sit on their manager's sheet; a person with no manager is left out, counted. The manager changes a number within the range with a reason (a new calculation each time) and submits the sheet while `salary_review_window` is open; the skip-level, then the unit CXO (the CPO where a unit has none), approve it or send it back with a reason; only the manager changes a number; a skip-level who also leads the unit approves once. Rewards checks each unit once every sheet in it is approved, may send a sheet back until the sign-off, and sees each unit's, band's and currency's budget bar and the ordering flags (a higher rating or a lower compa-ratio given less, within one budget and grade band). The CPO signs off the year once every unit is checked; the Group CEO signs off the ELT members' increases where one is in the review (with the 2025 rules the ELT have no grade band, so the step is not asked); nobody approves or signs off a step holding their own increase; from the first sign-off nothing changes (A-255). Budgets (A-256): a manager's is the cost of their people's recommendations, a unit's the sum of its managers', a band's the approved matrix's share; over budget is shown in words and colour and does not stop a submission. Promotions (A-257): Rewards records the new grade, the promotion increase and a reason before the final build (not their own); the build, the compa-ratio (salary after the promotion over the new grade's reference), the cell and the minimum use the new grade, merit after the promotion, the promotion its own line outside the merit budget. The salary letter (A-258), as the bonus letter: from the CPO's pay release date, kept back unsaid by a hold on the increment or an open dispute; old and new monthly base, the increase to one decimal, any promotion line, the start date, and how it was worked out; one acknowledgement with an optional response; a notice daily at 08:00 Pakistan time, at the sign-off and when a past release date is set. The fairness test on the increases (A-259): the share at or above the year's median final increase, by gender, age band, entity and location, at the sign-off (People Committee told of a failure) and on request once the desk is open. The Pay review tab under Pay (UX-06 and UX-10 `*`); Alex reads the speaker's own sheet, the sheets waiting for them, where each unit stands and their own letter, and changes nothing (evaluation set 16, Q-32 to Q-34). A promoted person is measured against the market rate for the job code on their pay record at the new grade; with none, they are left out (A-260). `try-bonus` splits the made-up trial year's budget like the made-up pay (A-261). Still open: X-17 and I-17 (the real source of promotions; made-up until then).*

**Plan R3-4C — Increment Agent on a stand-in AI**

- *Scope.* Plain-words comparison of the matrix versions; a briefing for each manager on their team; pay-equity flags and flags on odd awards. Every number is copied from the engine by reference; the agent changes nothing and recommends nothing outside the approved matrix.
- *Deliverables.* F66 on the stand-in provider.
- *Dependencies.* R3-4A; release 2's R2-1B.

*Slice 1 built on 6 Nov 2026 (A-262 to A-268), on the made-up organisation (migration 0035). Beside each build's options on the Salary review tab, for the matrix's readers (Rewards, the CPO, the Group CEO and the People Committee; never Finance, A-264): the options compared in plain words, each option's facts and how the others differ from the first, every figure copied from its `merit_matrix` calculation and checked (cite or stay silent), never which option to choose (A-268); written rules only, nothing to an outside model, every call logged, the text neither kept nor counted. The pay-equity flags as counts per budget and grade band, never a name (A-263, A-266, A-267): a new rule kind `increment_flags`, the only one a year may be approved without; the same job, grade and rating more than 20 compa-ratio points apart, and ME or EE under a compa-ratio of 80 (proposed values), worked out live on whom a build would place, not final before the CPO's lock. Never a protected characteristic: the four-fifths test on increments joins the fairness test with R3-4B (A-253). Alex reads the comparison and the flag counts, changes nothing (A-265). `try-salary-review` sets it up. Slice 2 (11 Nov 2026) is below.*

*Slice 2 built on 11 Nov 2026 (A-307 to A-311), on the made-up organisation (migration 0039). Above the people on every pay review sheet, the Increment Agent briefs the sheet in plain words from the desk's own calculations: how many people, what the recommendations and the finals cost, the spread of the finals, who was lifted to a minimum or changed, the promotions, where the sheet stands (local-only task `increment.briefing`, written rules, nothing leaves the backend; it describes and never says what to set). Beneath it, the people flagged, named (A-308, A-309): far from their peers in compa-ratio and rated well but under the line, both by slice 1's `increment_flags` rules on the desk's own people, and odd awards, R3-4B's ordering check on the finals, on either side of a pair. Who may read it (A-307): whoever sees the sheet; it covers and names only people whose pay the reader may read today (each look logged), and the other side of an odd award is named only to a reader who may read their pay, otherwise "someone" and a count, never a figure. Alex reads the sentences and how many people are flagged of each kind, never who (`pay_review_briefing`, A-310). Still open: Rewards' real flag values (A-267).*

## Phase R3-5 — Pay out, explain, report

- **Objective.** Get approved pay to payroll and reconciled, explain it to each person, and give the committees their packs.
- **What will be completed.** F67, F68, F70, F71, and the "how was this calculated" panel in F65.
- **Dependencies.** R3-3 and R3-4.
- **Open questions.** X-01 to X-03 (file format; made-up meanwhile), R-05, X-11.

**Plan R3-5A — Payroll file and reconciliation**

- *Scope.* One file per pay element and currency with control totals, a hash and approval references `*`; people on hold left out; the payroll return matched per person, differences flagged; the cycle cannot close with unexplained differences.
- *Deliverables.* F68 on a made-up format.
- *Dependencies.* R3-3C, R3-4B.

*Built on 6 Nov 2026 (A-270 to A-281), on the made-up organisation and a made-up file format (migration 0032; X-01 to X-03 still open). Three elements (A-270): the bonus from the run the People Committee approved, the merit increase and the promotion increase from the signed-off pay review desk, each in its own file per currency. Rewards makes an element's files at any time after its approval (A-279); a second Rewards person, never the maker, checks the control totals and approves, or rejects with a reason, before anyone downloads (A-271, A-278); a rejected file counts for nothing. A person with an open pay hold on the element or an open rating dispute waits, named with the reason, and joins a later supplementary file; each person is paid once per element and year (A-272). A restatement's differences go in their own file: a raised bonus a top-up, a lowered one a negative recovery line only where the CPO decided "recover", waived amounts left out, undecided ones waiting (A-274). The file (A-275) is an .xlsx with a Control sheet (plan year, element, currency, file number, headcount, total, the SHA-256 of the lines, the approvals, made by, checked by) and a Lines sheet (reference, name, amount, effective date, the monthly base before and after for increases); the lines are kept, the workbook built on download, and each download logged with its people (A-276). Rewards loads one payroll return per file (reference, amount paid, currency, date paid), matched exactly in minor units; breaks are missing, extra and amount differs; a corrected return may be loaded again and the newest counts (A-280); Rewards explains each break with a reason (A-273). The CPO closes the plan year only when nobody is owed, waiting or uncalculated, every file is checked, returned and every break explained (A-281); a closed year is never reopened and fails the pay gate. Readers: Rewards, the CPO and the Group CEO everything, each look at someone's pay logged; Finance each file's control totals (A-276). The Payroll tab under Pay; Alex reads the files, who waits and why, and what keeps the year open, never a person's line, and changes nothing (evaluation set 17, Q-40 to Q-42). Left for R3-6A: KPMG's real format and the route to payroll (X-01 to X-03).*

**Plan R3-5B — Pay Explainer and pay disputes**

- *Scope.* The Pay Explainer answers the person's own questions after release, each factor traced to the engine; it refuses anything outside the person's own data. The letter's "how was this calculated" panel. A formal dispute about a pay outcome (R-05), logged with its answer.
- *Deliverables.* F67, F70, the panel in F65; on the stand-in provider.
- *Dependencies.* R3-3C, R3-4B; release 2's R2-1B.

*First half built on 10 Nov 2026 (A-282 to A-286; migration 0034): the Pay Explainer (F67). A person asks about their own released bonus and salary letters, a line manager about someone in their line (as the pay record's read rule allows, A-178); the facts come from the letters' own "how this was calculated" panels, so the panel in F65 needed no new work. The model gets only those facts and the question (no name, no person reference, no manager's written reason); every number in its answer must be one of the facts or the answer is withheld and the letter's plain steps are shown instead; questions about anyone else's pay, future pay, fairness or the agent's instructions are refused before any model is asked. Chosen by the owner: free text answered by Claude (written rules when no provider is set), to be reviewed with T-05 and residency before go-live. Every question and answer is kept in `pay_query`. Still to build: pay disputes (F70; A-282, A-283), their hold on a payroll line and on closing the year, and Alex reading the explainer.*

*Second half built on 11 Nov 2026 (A-288 to A-297; migrations 0036 and 0037): pay disputes (F70). A person disputes one element of a released letter (the bonus, the merit or the promotion increase) within `pay_dispute_working_days` (10) of the pay release date; Rewards checks the inputs and writes what it found; only then does the HRBP covering the person decide (the figure stands or is recalculated); the person may take it to the CPO within the same days, whose decision is final. An open dispute keeps only that element's line out of the payroll file and keeps the year from closing; the letter stays visible. A recalculated figure is settled by its element's own path (A-288): Rewards names the approved bonus restatement; for an increase the engine recalculates the person from the records against the signed-off desk's matrix (A-293) and the CPO approves it, saying recover or waive on a lower figure (A-294); the letter shows the corrected figure (A-295) and the payroll file pays the difference (A-289). Disputes tab under Pay; Alex reads disputes (`pay_disputes`) and asks the Pay Explainer for the speaker (`ask_pay_explainer`, A-296), changing nothing. Voice evaluation set 19: Q-43 to Q-46.*

**Plan R3-5C — Committee packs**

- *Scope.* Board, People Committee and VEON remuneration committee packs from locked data: STI pool, rating distribution, matrix, the fairness test, cycle figures `*`; total-compensation views `*`.
- *Deliverables.* F71, in the templates of X-11 once known.
- *Dependencies.* R3-2C, R3-3B, R3-4A.

*Built on 11 Nov 2026 (A-298 to A-306), on the made-up organisation and a made-up workbook layout (migration 0038; X-11 still open for the templates and who sends a pack to VEON). Rewards or the CPO makes a pack for the Board, the People Committee or VEON RemCo, saying what it is for (A-306), once the CPO has locked the year's ratings and every published scorecard is locked (A-300). One shape for all three; the People Committee's and VEON RemCo's packs name ELT members, everyone else is in sums, and the Board's names nobody (A-299). Six sections, each from the newest final record with its status (final, not final or not yet) and words: the bonus pool, the rating distribution overall and by unit against the agreed curve and its tolerance, the merit matrix, the fairness test, the cycle figures (A-303) and total compensation (A-304, the pure calculator `total_compensation` v1, not pay). The pack is kept with its figures as they stood, the records they came from and their SHA-256; the workbook (a Cover sheet and one sheet per section) is built from them on each download, which asks a reason, is logged as an export and is refused if the figures no longer match (A-301). Readers: Rewards, the CPO and the Group CEO every pack, the People Committee its own; Finance and everyone else nothing (A-302); a look at a named pack is logged. The Committee packs tab under Pay; the People Committee is told when its pack is made. Alex reads where the packs stand, never a figure, and makes and downloads nothing (A-305; evaluation set 20, Q-50 to Q-52). `try-packs` sets up a year with the matrix approved and the bonus in force. Left: X-11's templates and who sends a pack to VEON.*

## Phase R3-6 — Work that waits for answers and data

- **Objective.** Replace made-up configuration and file formats with the real ones, prove the engine reproduces JazzWorld's results, and test the agents.
- **What will be completed.** F73 (the BRD's gate for release 3); the agents' tests.
- **Dependencies.** The plan each builds on; each plan starts when its own answers arrive.
- **Open questions.** Listed per plan.

**Plan R3-6A — Real configuration and files**

- *Waits for.* I-2, I-3, I-5, I-6, I-20; X-01 to X-03; X-09, X-10; X-12 to X-14; X-18; I-12.
- *Scope.* The 2026 targets, tier map, mixes and scorecards entered as plan-year data; the real formats for the payroll file and return, the commission population, the benchmark data and the VEON files; the real ENABLE history.
- *Deliverables.* Real configuration and formats in place, each with its checks.
- *Dependencies.* R3-1C, R3-3A, R3-5A.

**Plan R3-6B — Replay of 2025 and 2026**

- *Waits for.* I-1 (the exact 2025 scorecard results), I-7 (the 2026 budget, distribution, population, guideline matrix and Excel model); R3-6A.
- *Scope.* Replay the 2025 bonus table, all 30 cells across 5 units, 3 bands, EE and ME `*`; rebuild the 2026 matrix from its budget and population within 0.1% `*`; the 2026 bonus and salary review as a dry run `*`. Every difference is explained.
- *Deliverables.* F73: the release 3 gate passed, or each difference explained to Rewards.
- *Dependencies.* R3-3, R3-4, R3-6A.

**Plan R3-6C — Real provider and agent tests**

- *Waits for.* T-04; I-12 for past cycles.
- *Scope.* The Calibration Agent, Increment Agent and Pay Explainer on the real provider. Their tests before go-live (section 11): every pack claim traceable and flag precision at least 80% on past cycles `*`; numbers in the Increment Agent's and Pay Explainer's text equal to the engine's 100% of the time `*`; Pay Explainer refusal of out-of-scope questions at least 99% `*`.
- *Deliverables.* The three agents' tests passed, or ready to run in the final stage where they need data only production holds.
- *Dependencies.* R3-2C, R3-4C, R3-5B.

## Phase R3-7 — Release 3 tests and close

- **Objective.** Prove release 3 works on its own, then close it and hand everything on to the final stage. Nothing is deployed.
- **What will be completed.** Release 3's own test results; the list for the final stage complete for all three releases.
- **Dependencies.** R3-5, R3-6.
- **Open questions.** How a release is closed follows U-07.

**Plan R3-7A — Release 3 tests**

- *Scope.* All 22 golden tests `*`; property tests (EE never pays less than ME for the same person; spend equals budget for any valid population) `*`; access tests for every role against the ratings and pay rows of section 12, including that each role fails to read what it should not `*`; release before the release date never shows; a full recalculation on made-up data at about 3,000 people `*`; WCAG 2.1 AA and browsers `*`. Releases 1 and 2's tests keep passing.
- *Deliverables.* Test results and fixes.
- *Dependencies.* R3-5, R3-6B.

**Plan R3-7B — Close release 3 and hand it on**

- *Scope.* The owner and Rewards review the release 3 features and the replay results. The documents are brought up to date. The list for the final stage gains release 3's settings, jobs, files, approvals and the plan-year data to load.
- *Deliverables.* Release 3 closed; the list for the final stage complete.
- *Dependencies.* R3-7A.

## Handed to the final stage

| Work | Why it waits |
|---|---|
| Penetration test (the Developer BRD asks for one before release 3 `*`) | Needs the deployed system; run once on all three releases |
| Full STI or salary-review recalculation in under 5 minutes, one person in under 2 seconds `*`, on the production environment | Needs the real environments |
| Fairness test before go-live (section 13) on real ratings and increments | Needs real data |
| Loading the approved plan-year configuration, benchmark, commission population and ENABLE history into production | Deployment |
| The shadow run: the cycle computed beside Excel, every difference explained, then pay from the system (U-10) | Needs the system live |

## Recommended overall sequence

**Can run at the same time**

| Phases | How they overlap |
|---|---|
| R3-1 alongside release 2 | R3-1 starts once release 2's foundations (R2-1) are done; it needs only release 2's slider (R2-3A) from release 2's later phases |
| R3-2, R3-3, R3-4 | Side by side on made-up data, after R3-1 |
| R3-5 | After R3-3 and R3-4 |
| R3-6 alongside R3-2 to R3-5 | Each plan starts when its answers and data arrive |
| R3-7 | After R3-5 and R3-6 |

**Plans that run in parallel inside each phase**

| Phase | Parallel plans | Meeting points to agree up front |
|---|---|---|
| R3-1 | R3-1A, R3-1B, R3-1C | The shape of a plan year and of a calculation record |
| R3-2 | R3-2A, R3-2B, R3-2C, R3-2D | The evidence pack and the grid row; the live pool cost comes from R3-3B; R3-2D's stages over all three |
| R3-3 | R3-3A, R3-3B, R3-3C | One calculation record shared by payout, pool and restatement |
| R3-4 | R3-4A, R3-4B, R3-4C | The matrix version record the desk and the agent both read |
| R3-5 | R3-5A, R3-5B, R3-5C | None between them |
| R3-6 | R3-6A, then R3-6B; R3-6C on its own | 6B needs 6A's real configuration |
| R3-7 | R3-7A, then R3-7B | 7B uses 7A's results |

**Must wait for answers**

| Work | Waits for |
|---|---|
| Plan-year approval (R3-1A) | R-03 |
| Matrix Builder (R3-4A) | T-11 |
| The "how" form with real criteria (R3-2A) | I-9 |
| Long-leave rating protection (R3-2A) | D-G |
| Real configuration and file formats (R3-6A) | I-2, I-3, I-5, I-6, I-20, X-01 to X-03, X-09, X-10, X-12 to X-14, X-18, I-12 |
| The release 3 gate (R3-6B) | I-1, I-7 |
| Real agents and their tests (R3-6C) | T-04, I-12 |

**One way to keep three people busy throughout**

| Stream | R3-1 | R3-2 | R3-3 | R3-4 | R3-5 | R3-6, when answers land | R3-7 |
|---|---|---|---|---|---|---|---|
| 1. Engine | R3-1A | — | R3-3A, R3-3B | R3-4A | R3-5A | R3-6B | R3-7A (engine) |
| 2. Ratings, access and data | R3-1B, R3-1C | R3-2A, R3-2B | R3-3C | R3-4B | R3-5C | R3-6A | R3-7A (access) |
| 3. Web app and AI | (helps R3-1A) | R3-2C | — | R3-4C | R3-5B | R3-6C | R3-7B |

Release 3 is the largest of the three; three people at once leaves streams 1 and 2 carrying two plans in some phases.

## Sources

Plain English BRD v2.0 (sections 4, 7, 8, 9, 10, 11, 12, 13, 14, 15, including the section 15 figure of releases and gates); Developer BRD v1.3 (sections 1.1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14.3, 14.5, 14.6, 15), marked `*`; `open_items.md`; `release_1_roadmap.md`; `release_2_roadmap.md`; CLAUDE.md (project owner's decisions of 30 Sep, 5 Oct, 7 Oct and 9 Oct 2026).
