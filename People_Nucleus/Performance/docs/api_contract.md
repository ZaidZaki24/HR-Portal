# API Contract: Releases 1 to 3

This page lists the backend's REST resources for release 1 and the shape of each request and response, and the resources release 2 will add ("Release 2 resources", written by plan R2-1A of `release_2_roadmap.md`, not built yet). Release 1's part is plan 0B of `release_1_roadmap.md`: the meeting point between the backend plans (1A, 1B, 2A–2C) and the web app (1C mocks these responses until the backend is ready). The data behind it is in `domain_model.md`.

Status: **draft for the project owner's agreement, 5 Oct 2026.** "Proposed" marks this design's suggestions; `*` marks Developer BRD items. Once a resource is built, the backend's OpenAPI description (`/api/v1/openapi.json`, committed as `web/openapi.json`) is the exact contract and this page is the summary.

## Conventions

| Topic | Rule | Basis |
|---|---|---|
| Base path | `/api/v1`. Built so far: the two health endpoints, `GET /me`, `GET /dev/people`, `GET /dev/access`, `POST /dev/form-check` (plans 1B, 1C); the settings and notifications resources and `POST /dev/notifications` (plan 1A); scorecards, parents and team KPIs (plan 2A); individual KPIs, weights and monthly progress (plan 2B); the Goal Agent (plan 2C); the views (plan 3A); break-glass, the AI acceptance report, the audit-chain checks and `POST /dev/audit-check` (plan 3C); `GET /agents` (plan R2-1B); feedback (R2-2A), check-ins (R2-2B), the Feedback Agent (R2-2C); scorecard results and the summary (plan R2-3A); the lock, restatements, the underpin and score versions (plan R2-3B); the Scorecard Forecast Agent and the ELT notes (plan R2-3C); plan years, their rules and approvals, the pay gate and the calculation checks (plan R3-1A) | Proposed |
| Format | JSON; field names in `snake_case` | Proposed |
| Sign-in | Each call carries a Microsoft token, checked by the backend on every call. Until then, a dev sign-in: the header `X-Dev-Person: <person_ref>` acts as any made-up person, accepted only when `PERF_DEV_SIGN_IN=true` (off by default); otherwise 401 | Proposal B (awaiting the owner); `architecture.md` stand-ins |
| Who may do what | Decided by the access policy on every call (`domain_model.md`). A list returns only what the caller may see. A single record the caller may not see returns 404, not 403, so its existence is not revealed | Section 12; 404 rule proposed |
| Numbers | Decimals travel as strings (`"0.150000"`, `"95.5"`) so no value is changed by floating point. The browser formats them; it never calculates with them | CLAUDE.md section 11 (no maths in the browser); strings proposed |
| Dates and times | Dates `YYYY-MM-DD`; times ISO 8601 in UTC (`2026-10-05T09:30:00Z`) | NFR-12 `*` |
| Writes | Every `POST`, `PUT`, `PATCH` and `DELETE` takes an `Idempotency-Key` header (at most 128 characters); a repeat with the same key and the same request returns the first answer and changes nothing. No key: `400 idempotency_key_required`. The same key for a different request: `422 idempotency_key_reused`. Keys belong to the person sending them; a failed write keeps no key; keys are forgotten after the `idempotency_key_hours` setting (24 to start). Built in plan 1A (`app/platform/idempotency.py`) | Developer BRD section 8 `*`; T-14 (owner, 7 Oct 2026) |
| Edits to the same record | Responses carry an `ETag`; edits send `If-Match`, and a stale edit gets `412 stale_version`, so two people cannot overwrite each other. An edit without `If-Match` gets `428 if_match_required`. Built for settings in plan 1A | Proposed |
| What can I do next | Every KPI and scorecard response includes `allowed_actions` (for example `["submit", "edit"]`), worked out by the backend, so the browser never decides access | CLAUDE.md section 11 |
| Lists | `?limit=` (default 50, at most 200) and `?cursor=`; response `{ "items": [...], "next_cursor": "..." \| null }` | Proposed |
| Errors | `application/problem+json` (RFC 9457): `{ type, title, status, detail, code, errors: [{ field, code, message }] }`. `code` is stable and is what clients act on, e.g. `parent_required`, `weight_out_of_range`, `agent_off`; `title`, `detail` and `message` are plain English for people. `errors` lists problems with single fields by their path in the request body (`content.target`), so a form shows each beside its field. Missing or malformed fields come back as `422` `validation_failed`; rule errors use the same shape with their own code. A server error reveals nothing (`internal_error`) | Project decision (7 Oct 2026); built in plan 1C |
| Reasons | Actions that need a note (ask for a change, decline a change, settings) take `"reason"` in the body; it is stored with the transition and the audit entry | Section 5; section 13 |
| Audit | Every write, and every read the BRD names as sensitive, is logged by the backend; nothing to send | Section 13 |

The Developer BRD says every write "carries a case_id" `*`. In release 1 the case is the KPI itself ("every KPI is a case" `*`), so the KPI id in the path is the case.

## Shapes used below

```text
KpiContent      = { kpi_type: "quant_up" | "quant_down" | "milestone" | "qualitative",
                    name, unit?, baseline?, threshold?, target?, stretch?   (decimal strings),
                    due_date?, evidence_source?, weight? (fraction string),
                    parent: { type: "scorecard_line" | "team_kpi", id } | null }

Kpi             = { id, plan_year, owner: PersonSummary, status: "drafted" | "submitted" | "agreed" | "active" | "closed",
                    in_force: KpiVersion | null,     // latest agreed version
                    pending:  KpiVersion | null,     // draft, submitted or proposed change
                    from_team_kpi_id?, latest_progress: Progress | null, allowed_actions: string[] }

KpiVersion      = KpiContent + { version_no, created_by: PersonSummary, created_at, agreed_by?, agreed_at?, agent_suggestion_id? }

Progress        = { period: "YYYY-MM-01", actual?, confidence: "on_track" | "at_risk" | "off_track", evidence_url?, entered_by, entered_at }

ParentOption    = { type: "scorecard_line" | "team_kpi", id, name, path: string[],   // e.g. ["JazzWorld 2027", "JazzCash 2027", "Merchant growth"]
                    progress: null }                                                // filled only if U-05 is "yes"

PersonSummary   = { person_ref, display_name }

WeightSummary   = { allocated, unallocated, min_each, max_each }                    // fraction strings, computed by the backend
```

## Resources

### Session and people

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /me` | Anyone signed in | — | `{ person_ref, display_name, roles[], entity_ref, unit_ref, unit_name, manager_ref, reporting_line[] }` (built). `unit_name` comes from the people source, e.g. "JazzCash"; it falls back to `unit_ref`. `reporting_line` is `{ person_ref, display_name, unit_name }` for the manager, their manager and so on to the top, nearest first, read from the access map (A-81; the organisation graph's line of sight, UI overhaul); empty at the top. Also `leads_units[]`; `sees_scorecards` (a scorecard is in the person's scope, A-239: the Scorecards page opens) and `has_scorecards` (one they may see exists in any plan year, A-240: Scorecards is in the navigation) |
| `GET /dev/people` | Development only; 404 when dev sign-in is off | — | `[{ person_ref, display_name, unit_ref, unit_name, roles[] }]`, for the person switcher (plan 1C) (built) |
| `GET /dev/access` | Development only; 404 when dev sign-in is off | — | What the access policy lets the caller see: `{ goals_everyone, goals_people[{ person_ref, display_name, unit_ref, unit_name }], scorecards_everyone, scorecard_units[{ unit_ref, unit_name }] }`. For checking the section 12 rules by hand in the web app; not a product resource (built) |
| `POST /dev/form-check` | Development only; 404 when dev sign-in is off | `{ name, kpi_type, target?, weight_percent, due_date?, reason }` | The same, checked and trimmed; nothing is stored. A sample form for the web app's form pattern: its rules are examples (weight 5–40%, error `weight_out_of_range`), not the KPI rules, which come with plan 2B (built) |
| `GET /people/{person_ref}` | Anyone who may see that person's goals | — | `PersonSummary` + position, unit, manager |

### Scorecards (plan 2A, built)

Weights and the threshold / target / stretch levels are percentages in this API (`"25"` is 25%); they are stored as fractions. Every write needs an `Idempotency-Key`. Every answer carries `allowed_actions` for the scorecard (`rename`, `add_line`, `publish`) and for each line (`edit`, `delete`). Without `plan_year`, lists open on the year goal setting is for: the year the goal-setting window closes in, or next calendar year until the CPO sets the window (proposed).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /scorecards` | Per section 12, scorecards row; drafts only for whoever enters them | `?plan_year=&type=` | `{ plan_year, scorecards: [{ id, plan_year, type, owner_unit_ref, unit_name, name, status, line_count, weight_total_percent, created_by, published_by, published_at, score_percent, scored_lines, waiting_count, allowed_actions }], can_create: [{ type, owner_unit_ref, unit_name }] }`. `can_create` lists the scorecards the caller may still start. From plan R2-3A: `score_percent` once every line is scored (A-121), else `null`; `scored_lines`; `waiting_count`, the numbers waiting for a check, for Finance only (`null` for anyone else, A-119). From plan R2-3B: `locked_at`, `locked_by`; once locked, `allowed_actions` has no `add_line` (A-130) |
| `POST /scorecards` | Group CEO (JW); a unit's CXO for its SBU or function (R-04, DM-02) | `{ plan_year, type, owner_unit_ref?, name }` | 201, the scorecard with `lines[]`, `draft`. `409 scorecard_exists`; `422 type_not_entered` (VEON_HQ), `type_does_not_match_unit`, `unit_not_allowed` |
| `GET /scorecards/{id}` | As above | — | The scorecard with `lines[]`; each line has `in_use` (KPIs, team KPIs or unit lines link to it, or it has results) and `better` (`higher` \| `lower`, A-69). Once the results are locked, no line has `edit` or `delete` (A-130) |
| `PATCH /scorecards/{id}` | Whoever enters it (the access rule, not only its creator, so a new CXO can carry on) | `{ name }` | The scorecard |
| `POST /scorecards/{id}/lines` | As above; also after publishing (DM-03) | `{ kpi_name, weight_percent, category?, category_weight_percent?, unit?, target_value?, threshold_percent?, target_percent?, stretch_percent?, source_system?, supports_line_id?, better?, year_counted? }` (`better` defaults to `higher`, A-69; `year_counted`, `sum` or `average` of the months, defaults to `sum`, A-139) | 201, the scorecard. `422 threshold_above_target`, `stretch_below_target` |
| `PATCH /scorecards/{id}/lines/{line_id}` | As above | Any of the line fields; `null` clears an optional one | The scorecard |
| `DELETE /scorecards/{id}/lines/{line_id}` | As above | — | The scorecard (not 204, so the screen shows the new total). `409 line_in_use` if a KPI or team KPI links to it (DM-03), or it has results (plan R2-3A) |
| `POST /scorecards/{id}/publish` | As above | — | The scorecard, `published`. `422 no_lines`, `422 weights_not_100` ("Line weights total 95%; they must total 100% to publish."), `409 invalid_transition` if already published |

### Parents and weights (plans 2A, 2B)

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /perf/parents` | Anyone | `?plan_year=&q=` | `{ plan_year, parents: ParentOption[] }`: lines of published scorecards and team KPIs the caller may see (DM-03, DM-05). `ParentOption` also carries `scorecard_type` and `unit_name`. `q` matches any part of the path (built, plan 2A) |
| `GET /perf/weights` | The owner and those who may see their goals; otherwise `404` | `?owner=&plan_year=` | `Weights` (below): submitted and agreed KPIs count as allocated, drafts are shown apart (built, plan 2B) |

### Team KPIs (plan 2A, built)

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /perf/team-kpis` | Anyone; lists those the caller may see: their creator's goals are in the caller's section 12 scope, or the team KPI applies to the caller (their line above them, or their unit) | `?plan_year=` | `{ plan_year, team_kpis: [{ id, owner, assign_scope, unit_ref, unit_name, parent_line_id, parent_path, content: KpiContent, given_count, created_at, allowed_actions }], can_create: [{ assign_scope, unit_ref, unit_name }] }` |
| `GET /perf/team-kpis/{id}` | As above | — | The team KPI with `given: [{ kpi_id, person, status, weight_percent }]` |
| `GET /perf/team-kpis/{id}/candidates` | Its creator (others get an empty list) | — | `[{ person_ref, display_name, unit_name, manager, already_given }]`: the creator's line, or the unit |
| `POST /perf/team-kpis` | A line manager (scope `line`); a unit CXO for a unit they lead (scope `unit`, `unit_ref` optional if they lead one) (R-01) | `{ plan_year, assign_scope, unit_ref?, parent_line_id, content: KpiContent }` | 201, the team KPI. `422 parent_not_available` unless the parent is a line of a published scorecard of that year the caller may see. Content rules (proposed): measured KPIs need a target; threshold, target and stretch in order for the direction; a milestone needs a due date |
| `POST /perf/team-kpis/{id}/give` | Its creator | `{ person_refs[], weight_percent }` | `{ created: [{ kpi_id, person, status, weight_percent }], refused: [{ person, code, message }] }`. One KPI per person, `submitted`, parent the team KPI (DM-04). `refused` codes: `not_in_scope`, `already_given`. `422 weight_out_of_range` with the limits in force (P-01). At most 500 people per call |

### KPIs (plan 2B, built)

Weights are percentages (`"20"` is 20%). Every write needs an `Idempotency-Key`. A KPI's content travels as `KpiBody`: `KpiContent` plus `weight_percent?` and `parent?: { type: "scorecard_line" | "team_kpi", id }`; a draft may leave both empty. Problems name fields by their path (`content.weight_percent`, `content.parent`, `reason`).

```text
Kpi        = { id, plan_year, owner: PersonSummary, status,
               current: Version,            // what to show: pending if there is one, else in force
               in_force: Version | null,    // latest agreed version
               pending:  Version | null,    // draft, submitted, or proposed change
               from_team_kpi_id?, latest_progress: Progress | null,
               progress_percent: string | null,  // latest actual against the target (A-84)
               last_move: Move | null, closed_reason?, allowed_actions: string[] }
Version    = { version_no, state: "in_force" | "superseded" | "pending" | "not_agreed",
               content: KpiContent, weight_percent?, parent?: { type, id, name, path[] },
               created_by, created_at, agreed_by?, agreed_at? }
Move       = { from_state, to_state, actor: PersonSummary | null, acted_at, reason }
Progress   = { period, actual?, confidence, evidence_url?, entered_by, entered_at, can_correct }
KpiDetail  = Kpi + { versions: Version[], history: Move[], progress: Progress[] }
Weights    = { allocated_percent, unallocated_percent, drafted_percent, min_each_percent, max_each_percent }
```

`allowed_actions` holds what the caller may do next: `edit`, `submit`, `discard` (the owner, on a draft); `agree`, `request_change` (the line manager, on a first submission); `agree_change`, `decline_change` (on a proposed change); `propose_change` (owner or line manager, while active); `record_progress` (the owner, once a version is in force).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /perf/kpis` | Per section 12, goals row; `404` if the caller may not see that person's goals | `?owner=` (default: the caller) `&plan_year=&status=` | `{ plan_year, owner, is_self, kpis: Kpi[], weights: Weights, allowed_actions: ["create"] \| [] }`, oldest first. Closed KPIs only with `status=closed` |
| `GET /perf/kpis/to-agree` | Anyone | - | `{ kpis: Kpi[] }`: submitted KPIs and proposed changes of the caller's direct reports, any plan year, oldest first |
| `POST /perf/kpis` | The employee, for themselves | `{ plan_year, content: KpiBody, submit?: false }` | 201, `KpiDetail`, `drafted`. With `submit: true`, drafted and submitted in one step, or nothing created (the submit errors below). `422 parent_not_available` if a parent is named that the owner may not link to |
| `GET /perf/kpis/{id}` | Per section 12; otherwise `404` | - | `KpiDetail` |
| `PATCH /perf/kpis/{id}` | The owner, while drafted (also after being sent back) | `{ content: KpiBody, submit?: false }`: replaces the draft's content | `KpiDetail`. `409 invalid_transition` if not drafted |
| `POST /perf/kpis/{id}/submit` | The owner | - | `KpiDetail`, `submitted`; the line manager is notified. `422` `parent_required`, `parent_not_available`, `weight_required`, `weight_out_of_range` (P-01), `weight_total_exceeded` (DM-07: the submit would take the person above 100%), and the content rules (`target_required` ...) |
| `POST /perf/kpis/{id}/discard` | The owner | - | `KpiDetail`, `closed`, `closed_reason: "discarded"`. `409 not_discardable` if it was ever submitted or was given from a team KPI; `409 invalid_transition` if not drafted |
| `POST /perf/kpis/{id}/agree` | The owner's line manager; others who may see it `403` | `{ content?: KpiBody }` (an edit before agreeing, kept as a new version; same rules as a submit) | `KpiDetail`, `active`; `agreed` is recorded on the way (DM-08). Also agrees a proposed change. `409 invalid_transition` from the wrong state |
| `POST /perf/kpis/{id}/request-change` | Line manager | `{ reason }` | `KpiDetail`, back to `drafted`; for a proposed change, the change is declined and the version in force stays. `422 reason_required` |
| `POST /perf/kpis/{id}/changes` | Owner or line manager, while active | `{ content: KpiBody, reason }` | `KpiDetail`, `submitted`, with the change as `pending` and the agreed version still `in_force`. `422 reason_required`, `nothing_changed`, and the submit errors |
| `GET /perf/kpis/{id}/versions` | Per section 12 | - | `Version[]`, oldest first |
| `GET /perf/kpis/{id}/history` | Per section 12 | - | `Move[]`, oldest first |
| `GET /perf/kpis/{id}/progress` | Per section 12 | - | `Progress[]`, oldest first |
| `PUT /perf/kpis/{id}/progress/{period}` | The owner, once a version is in force | `{ actual?, confidence, evidence_url? }`; `period` is the first day of a month of the plan year | `KpiDetail`. Sending a month again corrects it until a later month is recorded (`409 progress_closed`, DM-06). `409 not_active`; `422 period_outside_plan_year`, `evidence_url_not_a_link` |

`POST /perf/kpis` also takes `agent_suggestion_id` (plan 2C, "Goal Agent" below); a `Version` carries `from_agent`. Not built yet: `If-Match` on KPI edits.

`GET /perf/kpis` and `GET /perf/kpis/{id}` also answer `via_break_glass` (plan 3C): true when the caller sees this person's goals only through an active break-glass grant, so the screen can say every view is logged.

`POST /perf/kpis`, `PATCH /perf/kpis/{id}` and `POST /perf/kpis/{id}/agree` also take `elapsed_seconds` (1 to 86,400; plan 3A): how long the page was open before the submit or agree, timed in the browser, for the 3-minute measure. It is stored only when the KPI is submitted or agreed, with nobody's name, and never needed.

### Views (plan 3A, built)

Read-only. Weights and shares are percentages worked out in the backend (`"40.0"` is 40%). Owner's answers of 9 Oct 2026 (A-11 to A-14 in `open_items.md`); progress and alignment, 15 Oct 2026 (A-84, A-85).

A KPI's `progress_percent` (A-84) is the latest monthly actual against the version's target: higher is better, actual ÷ target; lower is better, target ÷ actual (an actual of 0 is 150%); a milestone, 0% until the actual reaches the target, then 100%; qualitative, none. Between 0% and 150%, one decimal. It is shown on cards and in the graph; it is not a score.

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /perf/team` | Anyone; lists everyone whose goals the caller may see (section 12), not the caller | `?plan_year=` | `{ plan_year, nudge_after_working_days, people: [{ person, manager, unit_name, drafted, submitted, active, allocated_percent, overdue: [{ code, kpi_id, kpi_name, since, text }] }] }`, overdue people first. `code`: `waiting_agreement` (submitted longer than the nudge days in force, P-02, in working days) or `progress_missing` (an active KPI, in force before this month, with no progress for last month) |
| `GET /perf/heat-map` | Line managers (their team and those below), the CPO and the Group CEO (every team); others get an empty list | `?plan_year=` | `{ plan_year, teams: [{ manager, unit_name, people_count, people_with_stretch, share_percent, people: [{ person, weight_percent, on_stretch_percent, share_percent }] }] }`. A team is a line manager's direct reports; "on stretch" is weight on KPIs with a stretch level set; submitted and agreed KPIs count, drafts do not. `share_percent` is null when nothing counts yet |
| `GET /perf/tree/{node_type}/{node_id}` | Whoever may see the node | `node_type`: `scorecard`, `scorecard_line`, `team_kpi`, `kpi` | `{ path: Node[], node: Node, children: Node[] }`, `Node = { type, id, name, owner, status, weight_percent, children_count, progress_percent }` (`progress_percent` on KPIs only, A-84). Children are lines (of a scorecard), team KPIs and KPIs linking to a line, or KPIs given from a team KPI; only what the caller may see. A KPI's parent the caller may not see leaves the path empty. 404 otherwise |
| `GET /perf/people/{person_ref}/alignment` | Whoever may read the person's goals (section 12); 404 otherwise | `?plan_year=` | `{ person, plan_year, linked_weight_percent, allocated_percent, yours: Goal[], theirs: [{ id, name, kpi_type, status, unit, target, weight_percent, progress_percent, latest_actual, latest_period, path: string[], feeds: Goal[] }] }`, `Goal = { type: "kpi" \| "team_kpi", id, name, status, weight_percent, progress_percent }`. The organisation graph's alignment view (A-85, owner, 15 Oct 2026): `yours` are the caller's open KPIs and the team KPIs they gave; each of the person's open KPIs names the caller's goals it sits under (`feeds`): a team KPI the caller gave, or the caller's own KPIs on the same scorecard line. `linked_weight_percent` is the share of the person's counted weight (submitted and agreed, as in the team list) with at least one such goal; `allocated_percent` all their counted weight. `path` is the scorecard and line above, if the caller may see them |
| `GET /perf/entry-times` | The CPO only (404 for anyone else) | `?months=` (1 to 24, default 6) | `{ target_seconds: 180, months: [{ month, enter, agree }] }`, each `{ count, median_seconds, within_target_percent }` or null. Months in Pakistan time, newest first; nobody's name |

### Agents (plan R2-1B, built)

Every AI agent is registered once (`domain_model.md`, "The agent registry"). Each has two off switches, both the CPO's: one per entity (R-07) and one for every entity (A-45); it works for an entity only when both are on. Agents not built yet are listed already (A-41).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /agents` | Anyone signed in | - | `[{ agent: "goal" \| "feedback" \| "forecast", label, live, enabled, provider, message }]`, in registry order, for the caller's own entity only. `live` is false until the agent's plan builds it; `enabled` is false when either switch is off or the agent is not built; `message` then says which ("Not built yet." or the agent's switched-off message) |

Shared by every agent (A-38 to A-40, A-44):

- **Sources and confidence**: every output shows its sources and a `confidence: { level: "high" \| "medium" \| "low", reason }`, worked out by the backend's written rules over what held up, never the model's own view. A source may name the `rule_version` of a versioned rule it came from (AGT-11 `*`; null until a versioned rule exists).
- **Cite or stay silent**: an answer with nothing to point to, or whose free text has a number that is not in its sources, is not shown at all: `502 agent_unavailable`, and the call is logged as a citation failure. A number in a structured field from nowhere drops that field alone.
- **What goes out**: only the task's registered request type; a request type with a protected characteristic cannot be registered (A-40).
- **Every call is logged** (`agent_call`), including one switched off (`409 agent_off`) or unable to answer (`502 agent_unavailable`), although the request fails.

### Goal Agent (plan 2C, built)

The agent drafts; the person decides. Every answer names the provider that produced it (`stand-in` is written rules, not a model) and carries its sources. The provider is a deployment setting (A-9, A-10).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /agents/goal` | Anyone signed in | - | `{ enabled, provider, message }`. `enabled` is false when the CPO has switched the agent off for the caller's entity (R-07); `message` then says so |
| `POST /agents/goal/drafts` | The employee, for themselves | `{ plan_year, text }` (English or Urdu, at most 2,000 characters) | 201, `{ suggestion_id, draft: KpiContent, parents: [ParentOption + { reason, sources[], progress: ParentProgress \| null }] (up to 3), checks: [{ name: "specific" \| "measurable" \| "weights" \| "not_easier_than_last_year", result: "pass" \| "flag" \| "not_available", detail }], sources: [{ part, source, rule_version: null }], confidence: { level, reason }, provider, model }`. `409 agent_off` (either switch off); `502 agent_unavailable` when the provider cannot answer or its answer cannot be shown (nothing about the fault is shown) |
| `POST /agents/goal/drafts/{id}/reject` | The person the draft was for; anyone else `404` | - | `{ suggestion_id, outcome: "rejected" }` (200, not 204, so a repeat can be answered from the idempotency key). Again changes nothing; `409 outcome_recorded` if a KPI was already made from it |

- **What goes out to a provider**: the person's words and the plan year, nothing else. Nothing about the person is sent, and candidate parents are not sent: they are ranked inside the backend by the words they share with the goal (T-12 is open).
- **What is kept of the answer**: each field is read on its own and dropped if malformed. A number is kept only if it stands in the person's own words, so the agent never shows a figure it made up.
- **Parents** come only from `GET /perf/parents` for the caller. `progress` (section 5: "how the parent is doing right now"; plan R2-3A) is for a scorecard line with a number that counts: `{ value, unit, tier, period_end, reached_percent, reached_as_of }`, the newest counting number and the share of the year's target its newest year-to-date number reached (A-70); `null` otherwise.
- **Checks**: `specific` and `measurable` come from the provider; `weights` comes from the rules (the person's weights and the limits in force), never the model (section 11); `not_easier_than_last_year` is `not_available`: ENABLE's goals (loaded for the P&O pilot, I-12) carry no figures to compare.
- **Outcome**: `POST /perf/kpis` takes `agent_suggestion_id`. The backend records `accepted` if every drafted field was kept as it was, `edited` otherwise (AGT-12 `*`); the weight and the parent are the person's own choices and do not count. A draft is used once (`422 outcome_recorded`). A draft neither used nor rejected has no outcome.
- **Confidence** (A-38): high when every drafted part held up and the draft is specific and measurable; low when the kind or the name had to be filled in from the person's words, or both checks flagged; medium otherwise.
- **Record**: every draft is kept in `agent_suggestion` and audited as the agent acting for the person; the outcome is audited as the person's; the call is in `agent_call`.

### Voice assistant (UI overhaul prototype, built 16 Oct 2026)

Owner's answers A-86 to A-89. ElevenLabs is the speech layer; the brain is ours. It acts only as the signed-in person, through a fixed list of actions (`app/voice/actions.py`), and saves nothing itself: level 1 reads and navigates, level 2 opens a form with the person's words, levels 3 and 4 only prepare a card the person taps; anything else (save, submit, approve, send, ratings, pay, break-glass, settings, consent, transcripts, bulk) is refused with its reason and, where there is one, the right screen. Every sentence is checked before it is spoken: a number or a person's name not in what it read in this conversation is withheld ("Let me show you that on screen instead"). Each turn is an `agent_call` row (agent `voice`, task `voice.turn`); the CPO's switches `agent_enabled.voice` and `agent_enabled_everywhere.voice` turn it off (R-07, A-45). The provider is the deployment setting `PERF_VOICE_PROVIDER` (`stand_in`, written rules, the default; `anthropic`, Claude).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /voice/status` | Anyone signed in | — | `{ enabled, speech }`. `enabled`: the voice assistant is on for the person's entity (both CPO switches, R-07). `speech`: ElevenLabs is configured. The shell opens Alex's stage with a spoken greeting on every page load and offers Tap to talk only when both are true (A-98, A-328). Mints nothing and calls nothing outside the backend |
| `POST /voice/sessions` | Anyone signed in; `409 agent_off` when switched off for their entity; `503 voice_not_configured` without `PERF_VOICE_SESSION_SECRET` | — | `{ voice_token, expires_at, conversation_token, mode: "voice" \| "text", first_name, first_message, plan_year }`. `first_message`: "Hi {first name}, I'm Alex. What would you like to know?". `voice_token`: names the person for 20 minutes (HMAC). `conversation_token`: ElevenLabs WebRTC token, null without `PERF_ELEVENLABS_API_KEY` and `PERF_ELEVENLABS_AGENT_ID` (then `mode` is `text`) |
| `POST /voice/turn` | Anyone signed in | `{ messages: [{ role: "user" \| "assistant", content }] (1 to 24, each up to 2000 characters), plan_year? }` | `{ reply, ui: { kind, target, words } \| null, uis: [{ kind, target, words }], plan: string[], sources: string[], actions: string[], result }`. One request may ask for several things ("start the scorecard and show me the organisation"): the model calls `plan` first (the steps, shown to the person as a checklist), then runs every action, together or one after another (up to 8 model calls a turn). `uis` is every screen move in the order the actions ran, which the browser plays one after another; `ui` is the last of them. When several parts only read, the screen follows the last one, not each in turn (`brain.screen_moves`). `kind`: `open` (a path), `focus_person` (a person reference), `draft_kpi` (Add a KPI with `words`), `give_feedback`, `book_check_in`. `result`: `answered`, `provider_failed`, `citation_failure`, `switched_off`. `kind` may also be `show_card` and `dismiss` (below). The text mode of the dock, and the browser tests |

**Confirmation cards (levels 3 and 4).** The assistant may *prepare* four changes: `agree_kpi` and `send_back_kpi` (level 4: someone else's KPI waiting for the caller, one at a time), `submit_kpi` and `record_progress` (level 3: the caller's own). The turn's `ui` is then `{ kind: "show_card", target: <signed proposal>, words: "/kpis/{id}" }`; nothing is saved. A proposal is signed (HMAC with `PERF_VOICE_SESSION_SECRET`), names the caller, and lasts 10 minutes. `cancel` gives `{ kind: "dismiss" }`.

| Method and path | Who | Request | Response |
|---|---|---|---|
| `POST /voice/proposals/open` | The person the card was made for; 404 if it is someone else's, forged or expired; 409 when the move is no longer possible (agreed meanwhile, say); 422 for a bad value | `{ proposal }` | `{ kind, level, title, facts: [{ label, value }], note, confirm_label, page, expires_at, request: { method, path, body } }`, read from the database now, never from the model. The card's button calls `request` (the portal's existing endpoint, under `/api/v1`) as the person, with an Idempotency-Key and the header `X-Perf-Channel: voice`; that endpoint checks access and the workflow itself |

**Audit: `X-Perf-Channel: voice`.** On any write, this header adds `"channel": "voice"` to the audit entry's `detail` (A-87). It widens nothing.

**The brain for ElevenLabs** is a separate small application, `app.voice.llm_app` (`uvicorn app.voice.llm_app:app --port 8001`), the only thing a demo tunnel exposes. `POST …/chat/completions` in the OpenAI chat-completions format, streamed as server-sent events. It needs the Bearer key `PERF_VOICE_LLM_SECRET` and our `voice_token` in `elevenlabs_extra_body.voice_token` (or `user_id`); 401 otherwise. Messages other than `user` and `assistant` are ignored (ElevenLabs' own system prompt included). When the agent offers the client tool `portal_ui`, the turn ends with one call to it: `{ kind, target, words, sources, queue, plan }` (sources and plan steps joined with " | "; `queue` is every screen move of the turn as JSON, `kind`/`target`/`words` the first), which the browser checks against its own allow-list (`web/src/lib/voice/client-tools.ts`).

### Settings (plan 1A, built)

Run-time settings (`domain_model.md`, "setting"). Everyone signed in reads them; only the CPO changes them (DM-09, R-07), with a reason; a change takes effect at once (A-6).

```text
SettingRow = { key, scope_ref (entity, per-entity settings only) | null, scope_name | null, label, description,
               group: "general" | "ai_agents", note | null ("Not built yet" on an agent's switches before it is built),
               basis (where the starting value comes from), input: "date_range" | "percent" | "number" | "weekdays" | "dates" | "on_off",
               unit | null ("%", "working days"), value (as the change form takes it), display ("40%"), is_default,
               valid_from | null, changed_by: { person_ref, display_name } | null, reason | null, etag, allowed_actions: ["change"] | [] }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /settings` | Anyone signed in | — | `SettingRow[]`, in registry order; a per-entity setting (`agent_enabled.goal` …) has one row per entity, by entity name; the agents' switches have `group: "ai_agents"` |
| `GET /settings/{key}/history` | Anyone signed in | `?scope_ref=` | `[{ value, display, valid_from, changed_by, reason }]`, newest first; empty while the starting value applies |
| `PUT /settings/{key}` | The CPO (DM-09, R-07); others `403 forbidden` | Headers `Idempotency-Key`, `If-Match` (the row's `etag`). Body `{ value, scope_ref?, reason }` | The new `SettingRow`, with an `ETag` header. Problems on `value`, `value.opens`, `value.closes`, `scope_ref`, `reason`; rule codes `window_closes_before_opens`, `weight_min_not_below_max`, `weight_max_not_above_min`, `nudge_not_before_escalation`, `escalation_not_after_nudge`, `no_working_days`, `unknown_entity`, `not_per_entity`; `412 stale_version` |

Values by key: `goal_setting_window` `{ opens, closes }` (dates) or `null`; `kpi_weight_min`, `kpi_weight_max` percentages as strings (`"40"` is 40%; stored as fractions like every weight); `kpi_nudge_after_working_days`, `kpi_escalate_after_working_days`, `audit_retention_years`, `idempotency_key_hours`, `forecast_first_month` (1 to 11, plan R2-3C) whole numbers; `working_week_weekend_days` a list of `"mon"` … `"sun"`; `holidays` a list of dates; `agent_enabled.goal`, `agent_enabled.feedback`, `agent_enabled.forecast` true or false, per entity; `agent_enabled_everywhere.goal`, `.feedback`, `.forecast` true or false, for every entity (A-45). A list entry that is wrong is reported on `value` as "Line 2: …".

### Notifications (plan 1A, built)

A person's in-app notifications (`domain_model.md`, "notification"). Only one's own: anyone else's answers 404.

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /notifications` | Anyone signed in, own only | `?unread=&limit=` (default 50, at most 200) `&cursor=` | `{ items: [{ id, kind, title, body, link_path, created_at, read_at }], next_cursor, unread_count }`, newest first. A bad cursor: `400 bad_cursor` |
| `POST /notifications/{id}/read` | The recipient | Header `Idempotency-Key` | The notification; marking it again keeps the first time |
| `POST /dev/notifications` | Development only; 404 when dev sign-in is off | Header `Idempotency-Key`; body `{ title, body }` | 201 and a `dev_sample` notification to the caller, for trying the screens before plan 3B sends reminders |

### Break-glass (plan 3C, built)

Section 12: "Investigations can be granted break-glass access, approved by the CPO, time-limited and logged." Owner's answers R-08 and A-19 to A-22 (`open_items.md`). Every write needs an `Idempotency-Key`; a grant the caller may not see answers 404.

```text
Grant       = { id, requester: PersonSummary, subject: PersonSummary, subject_unit_name, reason, requested_until,
                state: "requested" | "active" | "expired" | "declined" | "ended",
                opens: ("goals" | "ratings" | "pay")[],    // A-185
                decided_by?, decided_at?, decision_reason?, ends_on? (approved last day, Pakistan time),
                ended_by?, ended_at?, end_reason?, created_at, allowed_actions: string[] }
GrantDetail = Grant + { reads: [{ at, by: PersonSummary, page }] | null }    // the CPO only
```

`allowed_actions`: `approve`, `decline` (the CPO, while requested); `end` (the requester or the CPO, while active); `open_goals`, `open_pay` (the requester, while active, when the grant opens goals or pay).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /break-glass` | Anyone; lists the caller's own requests, every request for the CPO (A-22) | - | `{ grants: Grant[], can_request }`, requests waiting for an answer first, then newest first. `can_request` is true for HRBPs and Compliance |
| `GET /break-glass/candidates` | HRBP or Compliance (others get an empty list) | `?q=` (name or reference, at most 100 characters) | `[{ person_ref, display_name, unit_name }]`, at most 20, never the caller; empty for a blank search |
| `POST /break-glass` | HRBP or Compliance (R-08); others `403` | `{ subject_person_ref, opens?, ends_on, reason }` (`opens`: one to three of `goals`, `ratings`, `pay`; default `["goals"]`; A-185) | 201, `GrantDetail`, `requested`. Every CPO gets a `break_glass_requested` notification; the person is not told (A-21). `422 subject_not_allowed` (oneself, or someone not in the organisation), `ends_in_past`, `ends_too_late` (beyond the `break_glass_max_days` setting, 7 to start; A-20), `reason_required`; `409 grant_open` (the caller already has a request or active grant for this person) |
| `GET /break-glass/{id}` | Its requester and the CPO | - | `GrantDetail`; for the CPO, `reads` lists every look made under it, from the audit log |
| `POST /break-glass/{id}/approve` | The CPO, never on their own request | `{ ends_on?, reason? }` (default: the day asked for) | `GrantDetail`, `active`. `422 ends_after_requested`, `ends_in_past`, `ends_too_late`; `409 invalid_transition` if already answered. The requester gets `break_glass_decided` |
| `POST /break-glass/{id}/decline` | The CPO | `{ reason }` | `GrantDetail`, `declined`; the requester gets `break_glass_decided` with the reason |
| `POST /break-glass/{id}/end` | The requester or the CPO | `{ reason? }` | `GrantDetail`, `ended`. `409 invalid_transition` if not active (an expired grant has nothing to end) |

- **What a grant opens** (A-19, A-185): what `opens` names, and only that. For goals: while active, the requester may read that one person's goals and progress (`GET /perf/kpis?owner=`, `GET /perf/kpis/{id}` and its versions, history and progress, `GET /perf/weights`, the KPI tree), nothing more: no edits or agreements, and the person is not added to any list (team list, heat map). For pay: `GET /pay/people/{person_ref}` (plan R3-1B); ratings come with R3-2. A grant's page names each look ("Their pay record").
- **Logging** (A-22): each look is an audit entry (`read`, subject the grant, the grant's reason, the person and the request path), once per grant and path per request, committed with the read.
- **Expiry**: access stops at the end of the approved day in Pakistan time, by itself; no job runs.

### AI acceptance report (plan 3C, built)

Section 11: "Acceptance rates are reported monthly per agent and per manager"; R-09; owner's answers A-23 to A-26. Read-only; every figure is worked out by the backend.

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /agents/acceptance` | People Committee, CPO, Group CEO and HRBPs; anyone else `404` (A-26) | `?months=` (1 to 24, default 6) | `{ scope: "summary" \| "all_managers" \| "unit_managers", months: Counts[], entities: (Counts + { entity_ref, entity_name })[], managers: (Counts + { manager: PersonSummary, unit_name })[] \| null }` |

`Counts = { month, agent: "goal" \| "feedback" \| "forecast", agent_label, drafts, accepted, edited, rejected, no_outcome, accepted_percent, edited_percent, rejected_percent, acceptance_percent, could_not_answer }`. `months` has every month in the window for each built agent (plan R2-1B), newest first, by when each draft was made (Pakistan time; A-25). Shares are of the drafts with an outcome, to one decimal, `null` when none has one; `acceptance_percent` is accepted + edited (A-23). Only outputs a person acts on are counted (A-43). A draft counts under the person its output kind names (A-42): for the Goal Agent, the drafter's current line manager (A-24); drafts with no one to count under are in the totals only. `could_not_answer` counts the agent's calls whose provider failed or whose answer could not be shown (A-44), apart from the drafts. `managers` is every manager for the CPO and the Group CEO, the managers in their covered units for an HRBP, and `null` for the People Committee.

### Audit log (plan 3C, built)

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /audit/checks` | The CPO only (A-28); anyone else `404` | `?limit=` (1 to 200, default 30) | `{ latest: Check \| null, runs: Check[] }`, newest first. `Check = { id, started_at, finished_at, entries_checked, ok, broken_entry_id, problem: "prev_hash_mismatch" \| "entry_hash_mismatch" \| null }` |
| `POST /dev/audit-check` | Development only; 404 when dev sign-in is off | Header `Idempotency-Key` | `Check`: runs the daily check now |

The worker runs the check every day at 04:00 Pakistan time (A-27).

### Health

| Method and path | Who | Response |
|---|---|---|
| `GET /health/live` | OpenShift liveness probe, no sign-in | `{ status: "ok" }`; never touches the database (built) |
| `GET /health/ready` | OpenShift readiness probe, no sign-in | `{ status: "ok" \| "degraded", database: "ok" \| "unreachable", schema_revision }`; 503 when the database is unreachable (built). See `database.md` |

## Release 2 resources (contract from plan R2-1A; feedback built in plan R2-2A, check-ins in R2-2B)

The meeting point for plans R2-2A (feedback), R2-2B (check-ins) and R2-3A (scorecard results), agreed before they start (`release_2_roadmap.md`). The records are in `domain_model.md`, "Release 2"; who may do what is its access table. The conventions above all apply: `Idempotency-Key` on every write, `allowed_actions` on every check-in and request, problems as `application/problem+json`, 404 for anything the caller may not see. Shapes may be refined by the plan that builds each resource; a change is made here first.

### Check-ins (plan R2-2B, built)

Built on 11 Oct 2026 (`app/checkins/check_ins.py`, `check_in_routes.py`). Who may do what is the access policy's (`domain_model.md`, "Access (release 2)"); owner's answers R-02, A-32, A-33 and A-61 to A-64.

```text
CheckIn     = { id, employee: PersonSummary, manager: PersonSummary,
                status: "proposed" | "scheduled" | "held" | "summarised" | "confirmed",
                starts_at, ends_at, mode: "notes_only" | "record" | null, join_url | null,
                recording: { allowed, consent: { employee: bool, manager: bool }, on: bool },
                agenda: { kpis_at_risk: [{ id, name, confidence }], feedback_since_last: number,
                          open_actions: [{ text, owner: PersonSummary, due_date }] },   // by written rules (A-61)
                summary: Summary | null, earlier_summaries: Summary[],
                has_transcript,                      // true only for the two people, while one exists
                confirm_by | null,                   // the day the employee is asked to answer by (P-04)
                unconfirmed_at_year_end: bool, allowed_actions: string[] }
Summary     = { version_no, went_well, to_improve,
                actions: [{ text, owner: PersonSummary, due_date }],
                disagreements: [{ person: PersonSummary, words }],
                kpis: [{ id, name }], from_agent: bool, sent_by, sent_at,
                responses: [{ kind: "confirm" | "comment", comment?, at }] }
```

`allowed_actions`: `schedule`, `reschedule`, `set_mode`, `hold`, `send_summary` (the organiser; `send_summary` again only after the employee's comment, A-32); `consent` or `withdraw_consent` (each of the two, for themselves, while scheduled and set to record); `confirm`, `comment` (the employee, until they have answered the latest version); `read_transcript` (the two, while one exists).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /perf/check-ins` | Anyone; check-ins the caller may see (C-01, C-08), plus those they took part in | `?person=&plan_year=` (by start date) | `{ check_ins: CheckIn[] }`, newest first |
| `GET /perf/check-ins/busy` | The employee's line manager; anyone else `404` | `?employee=&day=` | `[{ person, available, blocks: [{ start, end }] }]`: both people's busy times that day from Microsoft 365 (A-61). `502 calendar_unavailable` |
| `POST /perf/check-ins` | The employee's line manager (R-02) | `{ employee_ref, starts_at, ends_at }` (times with their zone) | 201, `CheckIn`, `proposed`. `422 not_your_report`, `ends_before_starts` |
| `GET /perf/check-ins/{id}` | The two people, the manager's manager, the HRBP (C-01, C-08); anyone else `404` | - | `CheckIn` |
| `POST /perf/check-ins/{id}/schedule` | The organiser | - | `CheckIn`, `scheduled`, with `join_url`; the Teams invite goes out with the agenda (R2-1C); the employee is told. `502 teams_unavailable` |
| `POST /perf/check-ins/{id}/reschedule` | The organiser | `{ starts_at, ends_at }` | `CheckIn`, still `scheduled`; the invite moves; the employee is told |
| `POST /perf/check-ins/{id}/mode` | The organiser, while scheduled | `{ mode: "notes_only" \| "record" }` | `CheckIn`. `409 recording_off` if `checkin_recording_allowed` is off (D-J) or Teams' controls do not allow it (`detail` says why) |
| `POST /perf/check-ins/{id}/consent` | Each of the two, for themselves, while scheduled | `{ give: true \| false }` | `CheckIn`; recording runs only while the mode is record and both have given it, and stops when either withdraws (section 6) |
| `POST /perf/check-ins/{id}/held` | The organiser | - | `CheckIn`, `held`; a consented recording's transcript is fetched once and stored encrypted (A-64) |
| `PUT /perf/check-ins/{id}/summary` | The organiser, once held; again after a comment (A-32) | `{ went_well, to_improve, actions[] (text, owner_person_ref, due_date?), disagreements[] (person_ref, words), kpi_ids[], agent_suggestion_id? }` | `CheckIn`, `summarised`, with the new version; the employee is told and asked to answer by `confirm_by` (`summary_confirm_working_days`, P-04). `422 owner_not_in_check_in`, `person_not_in_check_in`, `kpi_not_theirs`; `409 invalid_transition` when sent again with no comment |
| `POST /perf/check-ins/{id}/confirm` | The employee | `{ comment? }` | `CheckIn`, `confirmed`; the transcript is deleted and Microsoft asked to delete its copy (P-05, A-52); the manager is told |
| `POST /perf/check-ins/{id}/comment` | The employee | `{ reason }` (the comment) | `CheckIn`, still `summarised`; the manager is told. `422 reason_required` |
| `GET /perf/check-ins/{id}/transcript` | The two people only, while it exists (section 12) | - | `{ text, language, received_at }`. Every read by anyone but the employee is an audit entry. `404` once deleted |

- **KPIs** (`GET /perf/kpis/{id}`) gain `check_ins: [{ check_in_id, held_at, confirmed_at, manager, went_well, to_improve }]`: the confirmed summaries that name the KPI, for people who may read them (F29).
- **Team list** (`GET /perf/team`): each row gains `last_check_in` (the latest held check-in the viewer may see) and `can_book_check_in` (the viewer is the person's line manager).
- **Notifications**: `check_in_booked`, `check_in_moved`, `summary_sent`, `summary_reminder` and `summary_overdue` (A-62), `summary_commented`, `summary_confirmed`, `check_in_nudge` (A-63).
- `hold_by_system` (Microsoft reporting the meeting ended) comes with plan R2-4A.

### Feedback Agent (plan R2-2C, built)

The Feedback Agent suggests; a person decides (sections 6 and 11). Every task is answered by the written rules inside the backend, whatever provider is configured, until U-12 is answered (A-65). If it is switched off or cannot answer, booking, scheduling and giving feedback carry on without it (A-74); only the summary draft says so.

| Method and path | Who | Request | Response |
|---|---|---|---|
| `POST /perf/check-ins/slots` | The employee's line manager; anyone else `404` | `{ employee_ref, from_day }` | `{ available, message, slots: [{ starts_at, ends_at }], sources[], confidence, provider, suggestion_id }`: up to `checkin_slot_suggestions` times of `checkin_slot_minutes` when both are free in working hours, at most one a day, within `checkin_slot_window_working_days` from `from_day` (A-73). `available: false` with a `message` when the agent is off, could not answer or a calendar could not be read |
| `POST /perf/check-ins/{id}/summary-draft` | The organiser, while a summary may be sent and a transcript exists (A-75) | - | 201, `{ suggestion_id, went_well, to_improve, actions[] (text, owner, due_date), disagreements[] (person, words), sources[], left_out[], confidence, provider }`. Nothing is sent. `409 no_transcript`, `agent_off`, `invalid_transition`; `502 agent_unavailable`. The transcript read is logged (section 12) |
| `POST /perf/check-ins/{id}/summary-draft/{suggestion_id}/reject` | The organiser who got the draft | - | `{ suggestion_id, outcome: "rejected" }`. `422 not_your_suggestion`; `409 outcome_recorded` |

- **Check-ins**: `allowed_actions` gains `draft_summary` for the organiser when a summary may be sent, a transcript exists and the agent is on for their entity. `POST …/schedule` sends the agenda in the agent's wording when it answers, and the rules' own text otherwise (A-61, A-74).
- **`PUT /perf/check-ins/{id}/summary`** with `agent_suggestion_id`: the draft must be the sender's own, made for this check-in and not yet used (`422 not_your_suggestion`, `outcome_recorded`). Its outcome is recorded: `accepted` when what went well, what to improve, the actions and the disagreements are as drafted, `edited` otherwise (A-67). The linked KPIs do not count.
- **`POST /perf/feedback`** (F32; A-66, A-72): peer, manager and upward feedback is checked for tone and specificity on the first send. With something to suggest, the answer is `200` with `{ needs_review: true, suggestion_id, findings[] (about: "tone" | "specificity", detail), rewrite, sources[], confidence, provider }` and nothing is saved. Sending again with `tone_suggestion_id` saves the feedback as it stands (`201`) and records the outcome: `accepted` if the text is the rewrite, `rejected` if it is the giver's original, `edited` otherwise. `422 not_your_suggestion`, `outcome_recorded`. Self-reflection is never checked.
- **Answers a draft must give up** (A-68; "never invent a quote"): a disagreement whose words are not word for word in what that person said is dropped; an action's date that was not said is dropped; a number that was not said withholds the whole draft (`502 agent_unavailable`, logged as a citation failure). `left_out` says why in words.
- **Acceptance report** (`GET /agents/acceptance`): the Feedback Agent has its own rows. Counted: the summary draft, under the manager who sent it, and the tone rewrite, under the giver's line manager. Slot suggestions and the agenda's wording are kept and logged, not counted (A-67).
- **`GET /agents`**: `feedback` is `live`; its `provider` is `stand-in` whatever is configured (A-65).
- **Settings**: `checkin_slot_minutes` (15 to 120, in steps of 15; 30), `checkin_slot_suggestions` (1 to 5; 3), `checkin_slot_window_working_days` (1 to 30; 10).

### Feedback (plan R2-2A, built)

Built on 11 Oct 2026 (`app/checkins/feedback.py`, `feedback_routes.py`). Who may give and see what is the access policy's (`domain_model.md`, "Access (release 2)"); owner's answers A-31, A-34, A-36, A-46 to A-50, A-58 to A-60.

```text
FeedbackItem = { id, kind: "self_reflection" | "manager" | "peer" | "upward",
                 about: PersonSummary,
                 giver: PersonSummary | null,      // null for the person it is about when a peer unticked their name (A-48)
                 show_name,                        // the peer's own choice; false for other kinds
                 kpi: { id, name } | null, text, created_at, request_id | null,
                 upward_round | null, given_by_me }
UpwardView   = { manager: PersonSummary, round | null, answers, min_answers: 3,
                 texts: string[] | null,           // no names or dates, shuffled; null below three answers (A-47, C-02)
                 rounds: string[], open_round: { id, opens, closes } | null }
GiveOptions  = { about: PersonSummary, kinds: Kind[],   // what the caller may give this person now
                 kpis: [{ id, name }],              // the person's KPIs the caller may see, for the optional tag (A-60)
                 open_round | null, answered_round,
                 asks: [{ request_id, requester, kpi, message }] }   // the caller's unanswered asks about this person
Request      = { id, requester: PersonSummary, about: PersonSummary, kpi: { id, name }, message | null,
                 asked: [{ person: PersonSummary, answered }],   // only one's own ask for a person asked
                 created_at, allowed_actions: ["answer"] | [] }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /perf/feedback` | Anyone; only items they may see by kind (section 6), plus what they gave (A-31) | `?about=&kind=&kpi_id=` | `{ items: FeedbackItem[] }`, newest first. A single upward answer appears to its giver only |
| `POST /perf/feedback` | By kind: oneself (self-reflection), the line manager (manager), anyone but the person (peer), a direct report while a round is open (upward) | `{ kind, about, text (1 to 4,000), kpi_id?, show_name? (peer; left out: shown, A-48), request_id? }` | 201, `FeedbackItem`. `422 not_yours_to_give`, `show_name_peer_only`, `kpi_not_theirs`, `no_open_round`, `not_asked`; `409 already_answered` (a request, or this round). Answering a request tags it to the request's KPI (A-60). Never edited afterwards (A-31); no `PUT` or `DELETE` |
| `GET /perf/feedback/options` | Anyone signed in | `?about=` | `GiveOptions`; `404` for someone not in the organisation |
| `GET /perf/feedback/people` | Anyone signed in | `?q=` | `[{ person_ref, display_name, unit_name }]`: colleagues by name, not the caller, at most 20; empty for a blank search |
| `GET /perf/feedback/upward/{manager_ref}` | That manager only; anyone else `404` | `?round=` (default: the open round, else the newest with answers) | `UpwardView` |
| `GET /perf/feedback-requests` | Anyone | - | `{ made: Request[], about_me: Request[], about_my_team: Request[], asked_of_me: [{ request_id, requester, about, kpi, message, answered, created_at }] }`. `about_my_team`: requests about the caller's direct reports made by someone else |
| `POST /perf/feedback-requests` | The KPI's owner or their line manager (A-34); `403 forbidden` for anyone else who can see the KPI | `{ kpi_id, person_refs[] (1 to 20), message? }` | 201, `Request`. Each person asked is told; reminders follow after 5 and 10 working days (A-36). `422 kpi_not_found` (unknown or not visible), `not_in_organisation`, `asked_oneself` (the KPI's owner or the caller) |
| `GET /perf/feedback-requests/{id}` | The requester, the KPI's owner, their manager; a person asked sees their own ask | - | `Request`; `404` for anyone else |

- **KPIs** (`GET /perf/kpis/{id}`): `allowed_actions` gains `ask_feedback` for the KPI's owner and their line manager (A-34), unless the KPI is closed.
- **Team list** (`GET /perf/team`): each row gains `feedback_count`, the feedback about that person the viewer may read, given in the plan year (A-58).
- **Settings**: `self_reflection_prompt_working_day` (a whole number, 1 to 15), `upward_pulse_h1` and `upward_pulse_h2` (`{ opens, closes }` or `null`; rule codes `window_closes_before_opens`, `round_opens_in_other_half`).
- **Notifications**: `feedback_received`, `feedback_requested`, `feedback_request_reminder`, `self_reflection_prompt`, `upward_round_open`, `upward_round_ready` (A-49, A-50).

The tone and specificity check (section 6) is built in plan R2-2C: see "Feedback Agent" above.

### Scorecard results (plan R2-3A, built)

Built on 23 Oct 2026 (`app/scorecards/results.py`, `scoring.py`, `template.py`, `results_routes.py`); owner's answers A-69, A-70, A-118 to A-127. Values travel as decimal strings in the line's unit; achievement, credit and the score as percentages (`"80"` is 80%), worked out at full precision and rounded to two places for showing. Every result shows its kind, its source and when it arrived (section 7). A number waiting for its check, or rejected, is shown to Finance only (A-119): everyone else who may see the scorecard sees only numbers that count (approved ones, and the data warehouse's provisional ones).

```text
Result = { id, line_id, period_start, period_end, basis: "period" | "ytd", value,
           tier: "provisional" | "closed" | "locked" | "restated",
           source: "data_warehouse" | "finance" | "manual_template", source_ref, arrived_at,
           maker: PersonSummary | null, check_state: "not_needed" | "waiting" | "approved" | "rejected",
           checker: PersonSummary | null, checked_at, check_reason,
           allowed_actions: ["approve", "reject"] | [] }
LineResults = { line_id, status: "scored" | "levels_missing" | "no_full_year" | "no_result",
                year_result: Result | null,      // the number the line is scored from (A-118)
                latest: Result | null,           // the newest counting number
                reached_percent, reached_as_of,  // share of the year's target so far (A-70)
                achievement_percent, credit_percent,
                history: Result[] }              // newest first
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /scorecards/summary` | Anyone signed in | `?plan_year=` | `{ plan_year, jazzworld, own_unit }`, each `{ scorecard_id, name, unit_name, score_percent, scored_lines, line_count, latest_arrived_at } \| null`: the published JazzWorld scorecard and the caller's own unit's (A-122; SCR-07 `*`) |
| `GET /scorecards/{id}/results` | As the scorecard (section 12) | - | `{ scorecard_id, plan_year, score: { score_percent, scored_lines, line_count, rule_version }, waiting_count, latest_arrived_at, allowed_actions: ["enter", "upload"] \| [], lines: LineResults[] }`. `score_percent` only once every line is scored (A-121); `rule_version` is the payout curve used (A-126); `waiting_count` for Finance only |
| `POST /scorecards/{id}/lines/{line_id}/results` | Finance (A-127) | `{ period_start, period_end, basis, value, tier: "provisional" \| "closed" }` | 201, `Result`, source `finance`, `waiting`. `403 forbidden`; `422 scorecard_not_published`, `period_outside_year`, `period_reversed`, `ytd_starts_jan_1` |
| `GET /scorecards/{id}/results/template` | Finance | - | The .xlsx template with the scorecard's lines (T-16, A-120). `422 scorecard_not_published` |
| `POST /scorecards/{id}/results/upload` | Finance | The filled-in .xlsx as the request body (`Content-Type` of .xlsx), its name URL-encoded in `X-File-Name` (A-124) | 201, `{ upload: { id, file_name, row_count, uploaded_at }, results: Result[] }`, every one `waiting`. One wrong row refuses the whole file: `422 template_invalid` (or the one code all its errors share) with `errors[]` naming each row and column (`rows[3].value`, "Row 3, Value: enter a number."); `422 template_unreadable`, `template_empty`, `too_many_rows` (over 1,000), `not_xlsx`; `413 file_too_large` (over 1 MB); `409 already_loaded` (the same file for this scorecard) |
| `POST /scorecards/{id}/results/approve` | Finance, never the maker | `{ result_ids[] }` (1 to 200, of this scorecard) | `Result[]`, all `approved`, or none: one refusal fails them all |
| `POST /scorecards/results/{id}/approve` | Finance, never the maker | - | `Result`, `approved`. `403 own_entry` for the maker, `403 forbidden` for anyone else outside Finance; `409 already_checked` |
| `POST /scorecards/results/{id}/reject` | Finance, never the maker | `{ reason }` (1 to 1,000 characters) | `Result`, `rejected`; the maker gets a `result_rejected` notice with the reason |

- **Who is told** (A-123): every other Finance person gets one `results_waiting` notice per entry, upload or feed load that leaves numbers waiting.
- **The feeds** load results through jobs, not through this API (A-71): until plan R2-4B only the stand-in, from the development command `python -m app.platform.stand_in load-results PLAN_YEAR [YYYY-MM]`. The data warehouse's provisional numbers count at once; Finance's closed ones wait for any one Finance person (A-125).

### Lock, restatement and underpin (plan R2-3B, built)

Built on 26 Oct 2026 (`app/scorecards/locks.py`, routes in `results_routes.py`, migration 0019); owner's answers A-128 to A-136. Percentages as in "Scorecard results" (`"20"` is 20%).

```text
Result       += { based_on_id,            // a locked number: the closed one it locks; a restated one: what it replaces
                  restatement_reason }
LineResults  += { allowed_actions: ["restate"] | [] }   // Finance, once the scorecard is locked
Score        += { underpin_percent,       // the underpin in force, or null
                  final_percent }         // the score after it (A-134); the score itself without one
ScorecardResults += { lock: { locked_at, locked_by, version_no } | null,
                      lock_blockers: { lines_without_closed_year, lines_without_levels, waiting } | null,  // the Group CFO only, before the lock
                      underpin: Underpin | null, underpin_history: Underpin[],                            // newest first
                      allowed_actions: + "lock", "record_underpin" }
Underpin     = { id, penalty_percent, reason, approved_by, approval_reference, entered_by: PersonSummary, entered_at }
ScoreVersion = { version_no, kind: "lock" | "restatement" | "underpin", score_percent, underpin_percent,
                 final_percent, previous_final_percent, rule_version, reason, created_by, created_at,
                 lines: [{ line_id, kpi_name, value, achievement_percent, credit_percent,
                           previous_value, previous_credit_percent, changed }] }
SummaryCard  += { final_percent, locked_at }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `POST /scorecards/{id}/lock` | The Group CFO, every scorecard (A-128) | - | `ScorecardResults`, locked: each line's closed year result copied as a `locked` number, and score version 1. `403 forbidden`; `409 already_locked`; `422 scorecard_not_published`; `422 lock_not_ready` with `errors[]`: `lines[i]` `no_closed_year_result` (no approved closed number for the whole year, A-129), `lines[i]` `levels_missing` (A-136), `results` `waiting_results` |
| `POST /scorecards/{id}/lines/{line_id}/restatements` | Finance (A-131) | `{ value, reason }` (reason 1 to 1,000 characters) | 201, `Result`: tier `restated`, the whole year, `waiting`, `based_on_id` the line's current year result. `403 forbidden`; `409 scorecard_not_locked`; `409 restatement_waiting` (one already waits on the line) |
| `POST /scorecards/results/{id}/approve`, `.../reject`, `POST /scorecards/{id}/results/approve` | For a restatement: the Group CFO; when the Group CFO made it, another Finance person; never the maker (A-131) | As for other results | As for other results. An approved restatement becomes the line's year result (A-118: locked and restated rank level, the latest wins) and makes the next score version; a rejected one tells its maker (`restatement_rejected`) |
| `POST /scorecards/{id}/underpin` | Nobody until I-19 is answered (`403 underpin_not_assigned`; A-132) | `{ penalty_percent, reason, approved_by, approval_reference }` | 201, `Underpin`, in force from now; 0 removes it. `422 underpin_jazzworld_only`, `underpin_out_of_range` (0 to 100). After the lock it makes the next score version |
| `GET /scorecards/{id}/score-versions` | As the scorecard (section 12) | - | `ScoreVersion[]`, newest first; version 1 is the lock; each line beside the same line in the version before |

- **What the lock freezes** (A-130): entering a number, the template download and upload answer `409 scorecard_locked`; the feeds skip the scorecard; adding, editing or removing a line answers `409 scorecard_locked`. Renaming still works. There is no unlock.
- **Who is told** (A-135): a waiting restatement, whoever may approve it (`restatement_waiting`); a lock (`scorecard_locked`) or an approved restatement (`scorecard_restated`), Finance, whoever enters the scorecard (the Group CEO or the unit CXO), Rewards and the CPO; never the person who did it.

### Scorecard Forecast Agent (plan R2-3C, built)

Built on 26 Oct 2026 (`app/agents/forecast_method.py`, `forecast_agent.py`, `forecast_task.py`, `stand_in_forecast.py`, `forecast_routes.py`; migration 0020); owner's answers A-138 to A-149. Section 7: "from month three onwards it projects where JazzWorld and each unit will land at year-end ... with a likely value and a range", "the monthly run-rate needed", "flags measures at risk", "writes a one-page note to the ELT after each month-end close", "publishes its own track record"; "its projections are never used in any pay calculation; Finance's official forecast remains the reference number". Values in the line's unit and percentages as in "Scorecard results", worked out at full precision in code (never by a model) and rounded to two places for showing.

```text
LineForecast = { line_id, kpi_name, unit, better, year_counted: "sum" | "average",
                 months_used, pattern: "last_year" | "even", pattern_from,      // last year's scorecard name (A-140)
                 likely, low, high,                                             // the year's value and range (A-141)
                 likely_achievement_percent, likely_credit_percent,
                 band: "on_track" | "at_risk" | "off_track" | null,            // A-142; null without levels
                 needed: { threshold, target, stretch } | null,                 // each month left, on average; at most, when lower is better
                 sources: [{ part, source, rule_version }], confidence }        // A-148
Forecast     = { scorecard_id, plan_year, available, message,                   // available false: off (A-146) or not started (A-138)
                 as_of_month, first_month, method_version, rule_version,
                 projected_score: { likely_percent, low_percent, high_percent } | null,   // A-147
                 lines_forecast, line_count, lines: LineForecast[],
                 track_record: [{ as_of_month, made_at, method_version, likely_percent, low_percent, high_percent,
                                  final_percent, error_points, in_range }],     // A-145; shown even when off
                 note_sent_id, allowed_actions: ["draft_note", "send_note"] }
Note         = { id, scorecard_id, scorecard_name, plan_year, as_of_month, text, from_draft, sent_by: PersonSummary, sent_at }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /scorecards/{id}/forecast` | As the scorecard (section 12) | - | `Forecast`. `422 scorecard_not_published` |
| `POST /scorecards/{id}/forecast/note-draft` | Finance, JazzWorld scorecard only (A-143) | - | 201, `{ suggestion_id, as_of_month, text, sources[], confidence, provider }`. Nothing is sent. `403 forbidden`; `422 forecast_note_jazzworld_only`; `409 forecast_not_ready`, `note_already_sent`, `agent_off`; `502 agent_unavailable` |
| `POST /scorecards/{id}/forecast/note-draft/{suggestion_id}/reject` | The Finance person the draft was for | - | `{ suggestion_id, outcome: "rejected" }`. `422 not_your_suggestion`; `409 outcome_recorded` |
| `POST /scorecards/{id}/forecast/notes` | Finance, JazzWorld only | `{ as_of_month, text, agent_suggestion_id? }` (text 1 to 4,000 characters) | 201, `Note`; the ELT (unit CXOs), the Group CEO and the CPO get `forecast_note_sent`, never the sender. `409 note_already_sent` (one note per month); `422 month_not_closed` (`as_of_month`), `not_your_suggestion`, `outcome_recorded` |
| `GET /forecast/notes` | The ELT, the Group CEO, the CPO and Finance (A-143); anyone else `404` | `?plan_year=` | `{ plan_year, notes: Note[] }`, newest month first |
| `GET /forecast/notes/{id}` | As above | - | `Note` |

- **What it reads** (A-138): each line's approved closed numbers for one calendar month alone. The scorecard's month is the last month every line has closed from January on; the forecast starts at the `forecast_first_month` setting (3, March). Waiting, rejected and provisional numbers are not read.
- **The method** (`forecast_method.py`, version 1): last year's months for the same measure as a seasonal index (A-140: the same kind of scorecard for the same unit, the same measure name and unit, all twelve months closed and none zero or below), or even months; the likely pace is the months so far over their share of the pattern; the range runs from the weakest month's pace to the strongest's (A-141); a line counted as an average is projected on its monthly figures (A-139). The projected score uses the payout curve in force.
- **Off switch** (A-146): off for the caller's entity, `available` is false with the agent's message, no lines and no draft; the track record stays (section 11: "hide how accurate it has been" is never done), and a note may still be written by hand.
- **The note** (A-144): local-only, answered by the stand-in's written rules whatever `PERF_AI_PROVIDER` says. A note with a number that is not in the forecast it was given is withheld (`502 agent_unavailable`, a citation failure). Sent as drafted: `accepted`; changed: `edited`; discarded: `rejected` (counted in `GET /agents/acceptance` under the sender, A-42, A-43).
- **Snapshots** (A-145, A-149): kept by the daily job (05:00 Pakistan time), not through this API; to run it now, `python -m app.platform.stand_in record-forecasts`. A new JazzWorld month tells every Finance person (`forecast_note_ready`).
- **`GET /agents`**: `forecast` is `live`; its `provider` is `stand-in` (A-144).

## Release 3 resources

### Reward rules (plan R3-1A, built)

Built on 26 Oct 2026 (`app/reward/routes.py`, migration 0021); owner's answers R-03 and A-155 to A-164. Rule content follows its kind's schema (`domain_model.md`, "Release 3"): percentages as written (`"80"` is 80%), money as integer minor units, decimals as strings. Who sees what is A-155: Finance gets the budgets only, and `approvals` and `blockers` are `null` for anyone who may not read approvals.

```text
PlanYearSummary = { plan_year, status: "draft" | "approved" | "closed", approvals_done, approvals_needed,
                    gate_ready, approved_by: PersonSummary | null, approved_at }
Rule      = { kind, label, version_no | null, content | null, reason, created_by, created_at,
              missing: Issue[],                  // what blocks the year's approval in this kind
              target_salaries: string[] | null,  // sti_tiers: each row's target in monthly salaries
              etag, allowed_actions: ["change"] | [] }
Approval  = { item: "bonus_framework" | "scorecards" | "salary_review_budget", label,
              state: "recorded" | "out_of_date" | "missing", body: "people_committee" | "cpo" | "cfo" | null,
              reference, approved_on, recorded_by, recorded_at, out_of_date: kind[] }
Gate      = { ready, checks: [{ name: "plan_year" | "scorecards" | "ratings", passed, reason, message }] }
PlanYear  = { plan_year, status, approval_round, approved_by, approved_at, created_by, created_at,
              rules: Rule[], approvals: Approval[] | null, blockers: Issue[] | null, gate: Gate,
              allowed_actions: ["record_approval", "approve", "reopen"] }
Issue     = { field, code, message }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /reward/plan-years` | Rewards, CPO, Group CEO, People Committee, Finance | - | `{ items: PlanYearSummary[], allowed_actions: ["create"] \| [] }`, newest first |
| `POST /reward/plan-years` | Rewards | `{ plan_year, copy_from? }` | 201, `PlanYear` in draft; `copy_from` copies the rules in force as version 1 of each kind, never the approvals. `409 plan_year_exists`; `422 unknown_plan_year` on `copy_from` |
| `GET /reward/plan-years/{year}` | As the list | - | `PlanYear`; `404` for anyone else or a year not set up |
| `GET /reward/plan-years/{year}/rules/{kind}/versions` | Whoever reads the kind | - | `[{ version_no, content, reason, created_by, created_at }]`, newest first |
| `POST /reward/plan-years/{year}/rules/{kind}` | Rewards, draft years only (A-156) | `{ content, reason }` with `If-Match` (the kind's etag; `"none"` before its first version) | 201, `Rule` and its `ETag`. `428 if_match_required`; `412 stale_version`; `409 plan_year_approved`, `plan_year_closed`; `422 rule_invalid` with each error at its path (`content.rows.2.weight_percent`) |
| `POST /reward/plan-years/{year}/approvals` | Rewards, draft years only | `{ item, body, reference, approved_on }` | 201, `PlanYear`. The CPO is told once all three are recorded and up to date |
| `POST /reward/plan-years/{year}/approve` | The CPO (R-03) | - | `PlanYear`, approved: its rules frozen; Rewards is told. `422 plan_year_not_ready` with `errors[]` per kind not set, value missing (`rules.matrix_design.content.cr_reference`), approval missing or out of date |
| `POST /reward/plan-years/{year}/reopen` | Rewards | `{ reason }` | `PlanYear`, back in draft with a new round of approvals; the CPO is told. `409 invalid_transition` unless approved |
| `GET /reward/plan-years/{year}/gate` | As the plan year | - | `Gate` (F57, A-160): the ratings check fails until plan R3-2B |
| `GET /reward/calculation-checks` | Rewards, CPO | - | `{ calculations, runs: [{ id, trigger, started_at, finished_at, sampled, matched, differed[], skipped[], run_by }] }`, newest first |
| `GET /reward/calculations/{id}` | Rewards, CPO | - | `{ id, kind, calculator_version, plan_year, mode, subject_type, subject_id, rule_versions, inputs, input_hash, steps, output, output_hash, created_by, created_at }` |

- **The nightly replay** (A-162) is a job, not an endpoint: 03:00 Pakistan time, `calc_replay_sample_size` records; to run it now, `python -m app.platform.stand_in replay-calculations`.
- **A pay calculation** refused by the gate answers `409 pay_gate_closed` with one error per closed check. No pay endpoint exists yet: release 3's later plans add them.

### Reference files for pay (plan R3-1C, built)

Built on 26 Oct 2026 (`app/paydata/`, migration 0022); owner's answers A-165 to A-173. The market benchmark (section 10; INT-04 `*`) and the sales-commission population (section 9; INT-07 `*`), each a checked Excel file. A file is the request body (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), its name URL-encoded in `X-File-Name`, as for scorecard results; it is read in memory and not kept (T-10). One wrong row refuses the whole file; each error names `rows[n].<field>` and is worded "Row n, Column: …". Amounts are integers in minor units of the row's currency (paisa, cents): annual base salary. ENABLE history: "ENABLE history", below (2 Nov 2026).

```text
PayDataUploadOut = { id, kind: "benchmark" | "commission_population", file_name, row_count,
                     plan_year, quarter,                       // commission lists only
                     version_no, survey_name, survey_date,     // benchmarks only
                     age_months, older_than_limit,             // benchmarks: whole months since the survey; past the limit in force (section 15, A-333)
                     uploaded_at, maker: PersonSummary,
                     check_state: "waiting" | "approved" | "rejected", checker: PersonSummary | null,
                     checked_at, check_reason, in_force, allowed_actions: ["approve", "reject"] | [] }
RateOut   = { job_code, job_title, grade, currency: "PKR" | "USD", p25, p50, p75, range_min, range_mid, range_max }
MemberOut = { person: PersonSummary, unit_name, plan_name }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay-data/benchmarks` | Rewards, the CPO, the Group CEO (A-168); others `403` | - | `{ max_age_months, max_age_plan_year, can_load, versions: PayDataUploadOut[] }`, newest version first; the limit is the newest plan year's `matrix_design.benchmark_max_age_months`, or 18 with `max_age_plan_year: null` where no year sets it (A-333) |
| `GET /pay-data/benchmarks/{id}` | As above | - | `{ upload, rates: RateOut[] }` |
| `GET /pay-data/benchmarks/template` | Rewards | - | The blank file (sheet `Benchmark`: Job code, Job title, Grade, Currency, P25, P50, P75, Range minimum, Range midpoint, Range maximum) |
| `POST /pay-data/benchmarks/upload` | Rewards (A-167) | The file; `X-Survey-Name`, `X-Survey-Date` (YYYY-MM-DD), URL-encoded | 201, `PayDataUploadOut`: the next `version_no`, `waiting`. `422` with `survey_name` `missing` / `too_long`, `survey_date` `invalid_date` / `future_date`, `file` `not_xlsx`; rows: `missing`, `too_long`, `unknown_grade` (not a grade in the people record), `invalid_choice` (currency), `invalid_amount` (above 0, at most two decimal places), `out_of_order` (P25 ≤ P50 ≤ P75; range minimum ≤ midpoint ≤ maximum), `range_incomplete`, `duplicate_row` (the same job and grade); `409 already_loaded` (the same file) |
| `GET /pay-data/commission?plan_year=` | Rewards, the CPO, the Group CEO | - | `{ plan_year, can_load, lists: PayDataUploadOut[] }`, by quarter, newest first in each |
| `GET /pay-data/commission/{id}` | As above | - | `{ upload, members: MemberOut[] }` |
| `GET /pay-data/commission/template?plan_year=&quarter=` | Rewards | - | The blank file (sheet `Commission`: Employee number, Name, Commission plan) |
| `POST /pay-data/commission/upload?plan_year=&quarter=` | Rewards | The file (the quarter's full list, A-171) | 201, `PayDataUploadOut`, `waiting`. Rows: `unknown_person` (not in the people record), `name_mismatch`, `missing` (plan), `duplicate_row`; `409 already_loaded` |
| `POST /pay-data/uploads/{id}/approve` | Rewards, never the maker (A-167) | - | `PayDataUploadOut`, `approved`. `403 own_upload`; `409 already_checked` |
| `POST /pay-data/uploads/{id}/reject` | As above | `{ reason }` (1 to 1,000 characters) | `PayDataUploadOut`, `rejected`; its maker is told |

- **In force**: among approved files, the newest loaded: for the benchmark the highest `version_no`; for the commission population, per plan year and quarter. Older files are kept. Release 3 reads them through `paydata.service.benchmark_in_force` and `commission_in_force`.
- **Who is told** (proposed wording): a waiting file, every other Rewards person (`pay_data_waiting`); a rejected one, its maker, with the reason (`pay_data_rejected`).
- **Not here**: nothing downloads what was loaded (only blank templates); pay exports are plan R3-1B's (`POST /pay/exports`, below).

### Pay access, exports, holds and release dates (plan R3-1B, built)

Built on 28 Oct 2026 (`app/pay/`, migration 0023); owner's answers A-174 to A-188. Section 12's ratings and pay rows, on the made-up organisation (A-174). Amounts are integers in minor units of their currency (paisa, cents): monthly base salary. Every look at someone else's pay record or a hold is logged by the service (A-180, A-184). Every write needs an `Idempotency-Key`.

```text
PayOverview  = { sees_people, sees_totals, sees_holds, sees_bonus, bonus_year, can_raise_holds, can_export,
                 review_window: { opens, closes } | null, review_window_open, own_pay_released }
                 // sees_bonus, bonus_year: the Bonus tab and the plan year it opens on (plan R3-3A)
PayPersonOut = { person: PersonSummary, unit_name, grade, currency: "PKR" | "USD", monthly_base, fte, segments,
                 seen_as }                                   // the rule that allowed it, in words (A-180)
PayRecordOut = PayPersonOut + { segment_list: [{ starts_on, ends_on, entity_name, unit_name, grade }],
                                unpaid_leave: [{ starts_on, ends_on }] }
TotalOut     = { unit_name, currency, people, monthly_base }   // never a name (A-186)
HoldOut      = { id, person: PersonSummary, unit_name, hold_type: "compliance" | "disciplinary" | "other",
                 applies_to: "bonus" | "increment" | "both", case_reference, reason, status: "raised" | "lifted",
                 raised_by, raised_at, lifted_by, lifted_at, lift_reason, allowed_actions: ["lift"] | [] }
ReleaseDates = { plan_year, ratings: ReleaseDateOut | null, pay: ReleaseDateOut | null, ratings_released,
                 pay_released, history: ReleaseDateOut[], can_set }
ReleaseDateOut = { kind: "ratings" | "pay", release_on, reason, set_by: PersonSummary, set_at }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay` | Anyone signed in | - | `PayOverview`: which tabs the caller may open, and the window and release state |
| `GET /pay/people` | Anyone; lists only whose pay the caller may see (section 12; A-176 to A-179, A-186) | - | `{ people: PayPersonOut[] }`, by name; break-glass never adds anyone |
| `GET /pay/people/{person_ref}` | As above, plus a requester whose active grant opens pay (A-185) | - | `PayRecordOut`; `404` otherwise, or when the person has no pay record |
| `GET /pay/totals` | The People Committee, Rewards, the CPO, the Group CEO (every unit); HRBPs and unit CXOs (their units) | - | `{ totals: TotalOut[] }`; empty for others |
| `POST /pay/exports` | Rewards, the CPO, the Group CEO (R-06, A-181); others `403` | `{ reason }` (1 to 1,000 characters) | 201, `{ id, at, rows, file_name }`. Writes an `export` audit entry with the reason, row count and the people in it. `422 reason_required` |
| `GET /pay/exports/{id}/file` | The export's maker, within 10 minutes | - | The Excel file, headed "Exported by <name> on <time> — <reason>" (text a spreadsheet would run as a formula is kept as text); `Cache-Control: no-store`. `404` for anyone else; `410 export_expired` |
| `GET /pay/holds` | Compliance, Rewards, the CPO, the Group CEO (A-184); others `403` | - | `{ holds: HoldOut[], can_raise }`, open first, newest first |
| `GET /pay/holds/candidates` | Compliance (others get an empty list) | `?q=` | `[{ person_ref, display_name, unit_name }]`, at most 20, never the caller |
| `GET /pay/holds/{id}` | As `GET /pay/holds` | - | `HoldOut` |
| `POST /pay/holds` | Compliance (A-182) | `{ person_ref, hold_type, applies_to, case_reference, reason }` | 201, `HoldOut`, `raised`. Rewards and the CPO get `pay_hold_raised`; the person is not told. `422 person_not_allowed` (oneself, someone not in the organisation), `choice`, `required`, `reason_required` |
| `POST /pay/holds/{id}/lift` | Compliance (A-183) | `{ reason }` | `HoldOut`, `lifted`; Rewards and the CPO get `pay_hold_lifted`. `409 invalid_transition` if already lifted |
| `GET /pay/release-dates/{plan_year}` | Anyone signed in | - | `ReleaseDates`; `404` if the plan year is not set up |
| `POST /pay/release-dates/{plan_year}` | The CPO (A-179) | `{ kind, release_on, reason }` | `ReleaseDates`. A new row each time; the newest of each kind is in force. `422 reason_required` |

- **Release**: a pay calculation's release step asks `pay.holds.is_held(person, "bonus" | "increment")` (TST-20 `*`); a held number is calculated but not released or put in the payroll file.
- **The review window** is the run-time setting `salary_review_window` (`GET /settings`; the CPO changes it).
- **Not yet**: the salary review (R3-4) uses these rules; the bonus (plan R3-3A, below) does already. Ratings change through plan R3-2A's routes (below).

### Ratings (plan R3-2A, built)

Built on 29 Oct 2026 (`app/ratings/`, migration 0024); owner's answers A-189 to A-200; plain BRD sections 4, 8 and 12. Changed by plan R3-2D, slice 1 (12 Nov 2026, local branch `phase-r3-2d`, migration 0040; P&O's Calibration Authority Matrix, A-312 to A-318): the stages are S1 proposal (the direct manager), S2 department (the person's head of department, A-315), S3 division (the unit CXO), S4 the leadership table (the Group CEO changes and signs off; the CPO proposes changes), S5 lock (the CPO); the skip-level, the HRBP and the CPO change no rating directly (A-313). Who may read and change what is `AccessMapPolicy`'s (`docs/domain_model.md`, "Release 3: ratings"); the stage, the rating window and the lock are checked in `ratings/`. Every look at someone else's rating is logged with the rule in words (`seen_as`), once per viewer, person and page per request, also on the answers to writes. Every write takes an `Idempotency-Key`. Codes are EE, ME, NI, U, never expanded.

```text
RatingsOverview = { plan_year, years, set_up, window: { opens, closes } | null, window_open, criteria_set,
                    slider_set, locked, released, release_on, dispute_days,
                    comment_min_chars /* a hint; the backend checks it (A-316) */, rated, sees_people, sees_cycle,
                    sees_disputes, sees_calibration, sees_fairness, handovers_to_write: HandoverOut[],
                    waiting: { consultations, sent_back, adjustments_to_answer, adjustments_to_rule,
                    acknowledgements, concerns_to_close, flags_to_close, panels_to_appoint,
                    statements_to_give, outcomes_to_record } /* counts (slices 2 and 3) */ }
RatingVersionOut = { version_no, code, reason, reason_code | null, reason_code_words | null,
                     step: "proposal" | "skip_level" | "department" | "unit" | "elt" | "adjust" | "dispute"
                     | "escalation", step_words, changed_by, changed_at, what_score }       // newest first
                     // reason_code: EVID-KPI, EVID-HOW, EVID-NEW, CONSIST, DIST, SCOPE, PROTECT, SENDBACK (A-316);
                     // null on versions before 0040. "skip_level" only on versions before 0040
WhatOut       = { score, weight_total, curve_version, kpis: KpiScoreOut[], note }   // score null until every KPI is scored
KpiScoreOut   = { kpi_id, name, kpi_type, weight, status: "scored" | "no_actual" | "levels_missing" | "level_missing",
                  credit, basis, level, level_reason, can_level }
AssessmentOut = { kind: "self" | "manager", author, saved_at, criteria_version,
                  answers: [{ criterion, criterion_name, level, level_name, comment }] }
RatingDetailOut = { plan_year, person, unit_name, manager, department_head | null, stage, stage_words,
                    sits: "proposal" | "department" | "unit" | "leadership" | "signed_off" | "locked" | null,
                    sits_words, code, versions, what, criteria, self_assessment, manager_assessment, exclusion,
                    acknowledgement, dispute: DisputeOut | null, handovers: HandoverOut[], leave: RatingLeaveOut[],
                    send_backs: SendBackOut[], back_with_manager: SendBackOut | null,
                    consultation: ConsultationOut | null, adjustments: AdjustmentOut[], seen_as, change_step,
                    allowed_actions: ("give" | "propose_change" | "send_back" | "answer_consultation" | "assess"
                                      | "exclude" | "include" | "record_leave")[] }
                    // before the lock a reader who sees the rating only as in their line gets the proposal's and
                    // the head of department's versions, and "In calibration" past S2 (A-317)
SendBackOut   = { to_stage: "proposal" | "department" | "unit", comment, sent_by, sent_at }
ConsultationOut = { manager, code /* the HOD's change it is about */, asked_at, answer: "agree" | "disagree" | null,
                    comment, answered_at }
AdjustmentOut = { id, person, status: "open" | "referred" | "agreed" | "upheld" | "declined" | "withdrawn",
                  status_words, code, from_code, reason_code, reason_code_words, comment, proposed_by, proposed_at,
                  unit_cxo, unit_cxo_comment, unit_cxo_answered_at, ruled_by, ruling_comment, ruled_at,
                  allowed_actions: ("agree" | "disagree" | "uphold" | "decline" | "withdraw")[] }
MyRatingOut   = { plan_year, stage: "not_rated" | "in_progress" | "released" | "acknowledged", criteria,
                  self_assessment, code, versions, what_score, manager_assessment, handovers, leave,
                  acknowledgement, dispute, dispute_by,
                  allowed_actions: ("self_assess" | "acknowledge" | "dispute")[] }
                  // before release: stage, criteria and the self-assessment only (A-194)
DisputeOut    = { person, status: "raised" | "panel" | "closed" | "decided" | "escalated" /* the last two
                  A-197's, on cases from before */, status_words /* "With the Group CEO" for a head of
                  department or above */, is_open, statement_only /* the manager's view: no reason, no panel */,
                  reason | null, raised_at, outcome_by /* S8's time-box (A-319) */, decided_by_group_ceo,
                  panel_hrbp, panel_leader, panel_appointed_by, panel_appointed_at, statement, statement_by,
                  statement_at, decided_by, skip_level, outcome, decision_reason, decided_at, escalation_reason,
                  escalated_at /* A-197's, kept */, final_by, final_outcome: "stands" | "changed" | null,
                  final_reason, final_at,
                  allowed_actions: ("appoint_panel" | "give_statement" | "decide")[] }
HandoverOut   = { id, plan_year, person, writer, new_manager, asked_at, note, written_at, can_write }
RatingLeaveOut = { id, kind: "maternity" | "paternity" | "medical" | "other", kind_words, starts_on, ends_on, note,
                   recorded_by, recorded_at, withdrawn, withdraw_reason, can_withdraw }
RatingCycle   = { plan_year,
                  departments: [{ head, rated, waiting, at_department, approved, consultations_waiting,
                  last_marked_at, can_mark }] /* the caller's own, as a head of department */,
                  units: [{ unit_ref, unit_name, rated /* ELT members only at the leadership table */,
                  waiting /* with the manager or the HOD */, proposed /* at S3 */, calibrated, last_marked_at,
                  last_marked_by, can_mark }], totals: [{ unit_name, ee, me, ni, u, none }],
                  elt_marks /* the Group CEO's sign-offs */, locked, can_mark_elt, elt_waiting, adjustments_waiting,
                  can_lock, lock_waiting, time_boxes: TimeBoxOut[] /* slice 3 */ }   // counts, never a name
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /ratings?year=` | Anyone signed in | - | `RatingsOverview`: which tabs the caller may open and where the year stands; the year defaults to the newest plan year (A-192) |
| `GET /ratings/{plan_year}/mine` | Anyone signed in | - | `MyRatingOut` |
| `PUT /ratings/{plan_year}/mine/self-assessment` | The person, rated, window open, not locked (A-191, A-192) | `{ answers: [{ criterion, level, comment }] }` (every criterion once; comment up to 2,000 characters) | `MyRatingOut`. `409 rating_window_closed`, `ratings_locked`, `not_rated`, `criteria_missing`; `422 answers_invalid` |
| `POST /ratings/{plan_year}/mine/acknowledge` | The person, once released (A-196) | `{ response? }` (up to 2,000 characters) | `MyRatingOut`, `acknowledged`. `409 not_released`, `acknowledged_already` |
| `POST /ratings/{plan_year}/mine/dispute` | The person, within `rating_dispute_working_days` of the release date (A-197, A-321) | `{ reason }` (which evidence they think was missed) | `MyRatingOut`; the CPO gets `rating_dispute_raised` (the Group CEO for a head of department or above), the manager `rating_dispute_statement`. `409 not_released`, `disputed_already`, `dispute_too_late` |
| `GET /ratings/{plan_year}/people` | Anyone; lists only whose rating the caller may see (section 12) | - | `{ plan_year, people: [{ person, unit_name, manager, stage, stage_words, code, what_score, open_dispute, seen_as }] }` |
| `GET /ratings/{plan_year}/people/{person_ref}` | As above, plus a requester whose active grant opens ratings (A-185) | - | `RatingDetailOut`; `404` otherwise |
| `POST /ratings/{plan_year}/people/{person_ref}/versions` | Whoever acts in the rating's step now (`change_step`: the manager at S1, the head of department at S2, the unit CXO at S3, the Group CEO at S4; A-313) | `{ code, reason_code, reason }` (a proposal: EVID-KPI, EVID-HOW, EVID-NEW or SCOPE; a change also CONSIST or DIST; `reason` at least `rating_comment_min_chars`, A-316) | 201, `RatingDetailOut`: a new version with the "what" score recorded; a head of department's change asks the manager (`rating_consultation`). `403 forbidden` (may read, may not change), `404` (may not read); `409 rating_propose_change` (the CPO at S4: propose instead), `rating_not_changeable` (window closed, not at the caller's stage, locked, not rated, open dispute: said in words); `422 code_unchanged`, `reason_required`, `comment_too_short`, `reason_code_unknown` |
| `POST /ratings/{plan_year}/people/{person_ref}/send-back` | The owner of the rating's stage (the HOD, the unit CXO, the Group CEO) | `{ comment }` | 201, `RatingDetailOut`: the rating goes back to the stage below (a version with reason code SENDBACK); the one below gets `rating_sent_back`. A rating sent back to the manager is open to them whatever the window says. `409 rating_not_returnable` |
| `POST /ratings/{plan_year}/people/{person_ref}/consultation` | The person's manager, while the head of department's newest change waits for them | `{ agree, comment? }` (`comment` needed when not agreeing) | `RatingDetailOut`; the head of department gets `rating_consultation_answered`; the rating stays as the head of department set it. `409 nothing_to_answer` |
| `POST /ratings/{plan_year}/people/{person_ref}/adjustments` | The CPO, at the leadership table (A-314) | `{ code, reason_code, comment }` | 201, `AdjustmentOut`; the unit CXO gets `rating_adjustment_proposed` (where the unit has none, it goes straight to the Group CEO as `rating_adjustment_referred`). `409 rating_not_at_leadership_table`, `adjustment_waiting` |
| `GET /ratings/{plan_year}/adjustments` | The CPO and the Group CEO all; a unit CXO their unit's | - | `{ plan_year, adjustments: AdjustmentOut[] }`, newest first |
| `POST /ratings/{plan_year}/adjustments/{adjustment_id}/answer` | The unit CXO of the person's unit | `{ agree, comment? }` (`comment` needed when not agreeing) | `AdjustmentOut`: agreed writes the version (step `adjust`) and the CPO gets `rating_adjustment_decided`; not agreed refers it to the Group CEO (`rating_adjustment_referred`). `409 adjustment_answered`, `adjustment_out_of_date` |
| `POST /ratings/{plan_year}/adjustments/{adjustment_id}/ruling` | The Group CEO, on a referred change; final | `{ uphold, comment }` | `AdjustmentOut`; upheld writes the version; the CPO and the unit CXO get `rating_adjustment_decided`. `409 adjustment_not_referred` |
| `POST /ratings/{plan_year}/adjustments/{adjustment_id}/withdraw` | The CPO, while it waits | - | `AdjustmentOut`. `409 adjustment_answered` |
| `PUT /ratings/{plan_year}/people/{person_ref}/manager-assessment` | The direct manager, window open (A-191) | As the self-assessment | `RatingDetailOut` |
| `PUT /ratings/{plan_year}/people/{person_ref}/kpi-levels/{kpi_id}` | The direct manager, not locked (A-190) | `{ level, reason }` | `RatingDetailOut`. `409 not_qualitative` |
| `POST /ratings/{plan_year}/people/{person_ref}/exclusion` | The HRBP covering the person (the CPO where none does), not locked (A-193) | `{ excluded, reason }` | `RatingDetailOut`. `409 no_change` |
| `GET /ratings/{plan_year}/cycle` | Heads of department (their department), unit CXOs, HRBPs (their units), Rewards, the Group CEO, the CPO, the People Committee | - | `RatingCycle` |
| `POST /ratings/{plan_year}/department/calibrate` | A head of department, for their own department (S2, A-313) | - | `RatingCycle`; every rating waiting for them moves to `dept_calibrated`; the unit CXO gets `rating_department_calibrated`. `409 not_ready` (someone in the department has no proposal), `consultation_waiting` (a manager has not answered), `nothing_to_mark` |
| `POST /ratings/{plan_year}/units/{unit_ref}/calibrate` | The unit CXO (the CPO for a unit no unit CXO covers) | - | `RatingCycle`; every rating at S3 moves to `unit_calibrated` (the division's approval); the CPO gets `rating_unit_calibrated`. `409 not_ready` (someone waits with the manager or the head of department), `nothing_to_mark` |
| `POST /ratings/{plan_year}/elt-calibrate` | The Group CEO: the sign-off (S4, A-314) | - | `RatingCycle`. `409 not_ready` (a unit not approved), `adjustments_waiting` (a proposed change not answered) |
| `POST /ratings/{plan_year}/lock` | The CPO, once the Group CEO has signed off; once a year, no unlock | - | `RatingCycle`; each "what" score recorded again; Rewards get `ratings_locked`. `409 not_ready`, `ratings_locked` |
| `GET /ratings/{plan_year}/disputes` | The CPO; the Group CEO for a head of department or above; the panel; the head of department and unit CXO above the person; the manager (statement only); not the HRBP covering the person (A-321, A-322) | - | `{ plan_year, disputes: DisputeOut[] /* newest first */, summary: { raised, waiting_for_panel, with_panel, upheld, amended, by_group_ceo } | null /* the People Committee, the CPO, the Group CEO; never a name */ }` |
| `GET /ratings/{plan_year}/people/{person_ref}/dispute/panel-candidates` | The CPO, while the dispute waits for a panel | - | `{ hrbps: PersonName[], leaders: PersonName[] }` (A-322). `403` for another reader of the case, `404` for anyone else; `409 invalid_transition` (a panel sits already) |
| `POST /ratings/{plan_year}/people/{person_ref}/dispute/panel` | The CPO (A-321) | `{ hrbp_ref, leader_ref }` | `DisputeOut`, status `panel`; both members and the person get `rating_dispute_panel`. `409 group_ceo_decides` (a head of department or above), `invalid_transition`; `422 hrbp_not_eligible`, `leader_not_eligible` |
| `POST /ratings/{plan_year}/people/{person_ref}/dispute/statement` | The person's manager, once | `{ statement }` (1 to 4,000 characters) | `DisputeOut`. `409 statement_given`, `dispute_closed` |
| `POST /ratings/{plan_year}/people/{person_ref}/dispute/decide` | The panel's HRBP, naming the senior leader; the Group CEO alone for a head of department or above; final, no escalation (A-321) | `{ outcome, code?, reason }` (`code` when `changed`) | `DisputeOut`, status `closed`; the person, the manager, the panel's senior leader and the CPO get `rating_dispute_closed`. `403` for another reader of the case; `409 invalid_transition` (no panel yet, or closed); `422 outcome_unknown`, `reason_required`, `code_unknown`, `code_unchanged` |
| `PUT /ratings/handovers/{handover_id}` | Its writer, the old manager, until the lock (A-198) | `{ note }` (up to 4,000 characters) | `HandoverOut`. `422 note_invalid` |
| `POST /ratings/leave` | The HRBP covering the person (the CPO where none does; A-199) | `{ person_ref, kind, starts_on, ends_on, note? }` | 201, `RatingLeaveOut`. `422 leave_invalid` |
| `POST /ratings/leave/{leave_id}/withdraw` | As above | `{ reason }` | `RatingLeaveOut`. `409 withdrawn_already` |

- **Release**: no call. A locked rating shows to its person once the CPO's ratings release date (`POST /pay/release-dates/{plan_year}`, kind `ratings`) has passed; `rating_released` reaches them at 08:00 Pakistan time, on the lock, or when the CPO sets a date already past.
- **The rating window** is the run-time setting `rating_window`; the dispute days `rating_dispute_working_days` (10); the comment's shortest length `rating_comment_min_chars` (50, A-316); `long_leave_protection` is a switch with nothing behind it until D-G (`GET /settings`; the CPO changes them).
- **Who sees what before the lock** (A-317): nobody their own rating, through any role; a reader who sees the rating only as in their line gets the proposal's and the head of department's versions; the ratings of the CXOs and the CPO are closed to all but the sees-all readers (to confirm: Rewards is one of them under section 12, where the matrix names only the Group CEO and the CPO).
- **For R3-3 and R3-4**: the pay gate passes its ratings check once the year is locked (`GET /reward-rules/plan-years/{year}/gate`); `ratings.disputes.is_open(session, year, person)` says whether that person's pay waits for a dispute.
- **The Manifesto criteria** are a plan-year rule kind, `manifesto_criteria` (`POST /reward-rules/plan-years/{year}/rules/manifesto_criteria`, as every kind).

### Ratings: the calibration room (plan R3-2B, built)

Built on 5 Nov 2026 (`app/ratings/calibration.py`, `calibration_routes.py`; no migration); A-246, from the owner's sketch. A group is `"all"` (the Group CEO and the CPO) or a unit the caller calibrates (its unit CXO and its HRBPs, `AccessMapPolicy.calibration_units`), optionally one department of it: the people whose head of department is the same (the nearest L5 or `hod` above them, A-315; plan R3-2D). A head of department's room is their own department only. Percentages are of the people with a rating, to one decimal, half up; `target` is the rating scale's `curve_percent` as written; `difference` is percent less target in points, to one decimal. A `flag` (`on`, `above`, `below`, more than `curve_tolerance_points` away) is given only once `with_rating` reaches `curve_min_people`. `RatingsOverview.sees_calibration` says whether the tab shows.

```text
CalibrationRoom   = { plan_year, groups: [{ key, name, people, departments: [{ hod_ref, head, people }] }],
                      group, department | null, rating: "EE" | "ME" | "NI" | "U" | "none" | "all" | null,
                      curve: { rating_scale_version, set, tolerance_points, min_people } | null,
                      distribution: Distribution | null, people: CalibrationRow[], can_change,
                      pool_unit_ref | null /* the unit to ask the pool's cost for; null: everyone */,
                      pool_department | null /* the department to ask it for (a head of department's room) */ }
Distribution      = { rated, with_rating, not_proposed, curve_set, applies, within, tolerance_points, min_people,
                      shares: [{ code, count, percent | null, target | null, difference | null,
                      flag: "on" | "above" | "below" | null, flag_words | null }] /* highest first */ }
CalibrationRow    = { person, grade, manager, department_head, requested /* the manager's or skip-level's newest */,
                      code, stage, stage_words, what_score, change_step | null, last_reason, last_by, last_at }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /ratings/{plan_year}/calibration?group=&department=&rating=` | Whoever calibrates | - | `CalibrationRoom` for the group (the first by default). `people` only when `rating` is given (`all` for everyone, `none` for those waiting for a proposal), never the caller, each look logged as on the People tab. `404` for a group or department the caller does not calibrate |
| `POST /ratings/{plan_year}/calibration/preview` | As above | `{ group, department?, changes: { person_ref: code } }` (up to 500) | `Distribution` with the changes; nothing kept, no Idempotency-Key. `422 calibration_invalid` (`changes.{person_ref}`: not in the group, not the caller's to change now, or an unknown code); `409 no_rating_scale` |
| `POST /ratings/{plan_year}/calibration/changes` | As above; each change in the step the caller acts in (A-313) | `{ group, department?, changes: [{ person_ref, code, reason_code, reason }] }` (1 to 500, each person once) | 201, `{ plan_year, saved, proposed, distribution }`: every change through `POST .../versions`'s rules, or none; the CPO's at the leadership table are saved as proposals (`proposed` counts them, A-314). `422 calibration_refused` with the refused change's `changes.{i}` field; `calibration_invalid` |

- **The bell curve** is data in the year's `rating_scale` rule: each row's `curve_percent` (all four or none, adding up to 100), `curve_tolerance_points` (5) and `curve_min_people` (10), approved with the year (A-156). The 2025 development rules hold EE 20, ME 70, NI 10, U 0, the owner's sketch.
- **The curve only advises** (D-A, A-318): the run-time setting `rating_curve_hard_rule` was removed in plan R3-2D; no step is blocked by the distribution.
- **The bonus's cost** of changes not yet saved is `POST /pay/bonus/{plan_year}/pool/cost` (R3-3B) with the room's `pool_unit_ref` and `pool_department`; a head of department may ask for their own department only.
- **Alex** (voice section, A-151): `rating_cycle` also gives, to whoever calibrates, each group they calibrate against the curve (its counts, shares, the curve's shares, points from it and its position; never a name), and opens the Calibration tab. No change becomes a card: moving a rating, the marks and the lock stay on screen, as every change to a rating (A-200). What reaches Anthropic and ElevenLabs is unit names and counts, made-up except on the local P&O demo (A-103).

### Bonus (plan R3-3A, built)

Built on 30 Oct 2026 (`app/bonus/`, migration 0025); owner's answers A-201 to A-212; plain BRD sections 9 and 12. Who may read and change what is `AccessMapPolicy`'s (`docs/domain_model.md`, "Release 3: the bonus"). Money is an integer in minor units of its currency; salaries and percentages are the engine's, to two places for showing (the calculation record keeps every digit). Every look at someone else's bonus is logged as a look at their pay record, with the rule in words (`seen_as`). Every write takes an `Idempotency-Key`. The year's rules come from the plan year: `rating_scale`, `sti_tiers`, `sti_mix`, `sti_eligibility` (new: the joiner cut-off, the leaver treatment and NI's amount per tier, A-205) and `rounding`.

```text
BonusOverview   = { plan_year, years, sees_runs, can_run, gate: [{ name, passed, message }] | null,
                    snapshot: BonusSnapshotOut | null,     // for those who see runs, the newest
                    runs: BonusRunOut[], shown: BonusRunOut | null, people: BonusRowOut[] }
BonusSnapshotOut = { snapshot_no, taken_at, taken_by, people, eligible, waiting,
                     changes: [{ person, before, after }] }   // since the snapshot before; runs' readers only
BonusRunOut     = { run_no, mode: "final" | "what_if", run_at, run_by, snapshot_no, people, calculated, stopped }
BonusRowOut     = { person, unit_name, seen_as, status: "eligible" | "not_eligible" | "waiting" | "calculated"
                    | "stopped", reasons: [{ code, words }], tier_code, rating, salaries, payout_minor, currency,
                    blocks: [{ code, words }] }            // pay_hold, rating_dispute; runs' readers only
BonusPersonOut  = { plan_year, person, unit_name, seen_as, eligibility: BonusEligibilityOut | null,
                    result: BonusResultOut | null, blocks, own_target_percent, history: BonusChangeOut[],
                    can_set_exception, can_mark_leaver, can_set_target }
BonusEligibilityOut = { snapshot_no, status, reasons, joined_on, left_on, fte, leaver_kind, exception_effect,
                        segments: [{ starts_on, ends_on, days, unpaid_leave_days, commission_days, entity_name,
                        unit_name, unit_kind, grade, tier_code, target_tier_code }] }
BonusResultOut  = { run_no, mode, status, reasons, rating, salaries, payout_minor, currency, monthly_base_minor,
                    calculation_id, steps: BonusStepOut[] }
BonusStepOut    = { starts_on, ends_on, tier_code, basis: "mix" | "ni_flat" | "u_nothing", days, days_in_year, fte,
                    target_salaries, target_from: "tier" | "person" | null, parts: [{ component, weight, score }],
                    achievement, ni_salaries, salaries }
BonusChangeOut  = { what: "exception" | "leaver" | "target", value, reason, set_by, set_at }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/bonus/{plan_year}?run=` | Anyone signed in | - | `BonusOverview`. Rewards, the CPO and the Group CEO see every run (the newest by default) and the gate; anyone else the newest final run, or the snapshot before one, for the people whose pay they may see (section 12; one's own after that year's pay release date, A-179). `?run=` of a what-if run, or of any run for others: `404` |
| `GET /pay/bonus/{plan_year}/people/{person_ref}?run=` | As above | - | `BonusPersonOut`; `404` unless the caller may see the person's pay. `own_target_percent` and `history` only for runs' readers and those who change them |
| `POST /pay/bonus/{plan_year}/snapshots` | Rewards (A-201) | - | 201, `BonusSnapshotOut`. The HRBP covering each new waiting leaver (the CPO where none does) gets `bonus_leaver_waiting`. `409 bonus_rules_missing` (the kinds missing, in words); `403` (sees pay, not Rewards), `404` |
| `POST /pay/bonus/{plan_year}/runs` | Rewards (A-211) | `{ mode: "final" \| "what_if" }` | 201, `BonusRunOut`: one calculation per person calculated (`sti_payout` v1, subject `sti_result`). `409 no_snapshot`, `pay_gate_closed` (final only; the checks not passed), `bonus_rules_missing`; `422 bonus_run_invalid` |
| `POST /pay/bonus/{plan_year}/people/{person_ref}/exception` | The HRBP covering the person (the CPO where none does), never for oneself (A-208) | `{ effect: "include" \| "exclude" \| "none", reason }` | 201, `BonusChangeOut`; counts from the next snapshot. `409 no_change`; `403`, `404` |
| `POST /pay/bonus/{plan_year}/people/{person_ref}/leaver` | As above, for a leaver (A-206) | `{ kind: "good_leaver" \| "resigned", reason }` | 201, `BonusChangeOut`; counts from the next snapshot. `409 not_a_leaver`, `no_change` |
| `POST /pay/bonus/{plan_year}/people/{person_ref}/target` | Rewards, never for oneself (A-201) | `{ target_percent: number (0 to 1,000] \| null, reason }` (percent of annual base, as the tiers; null: the tier's again) | 201, `BonusChangeOut`; the next run uses it. `409 no_change`; `422` |

- **Release**: no call yet. A result whose person has a bonus hold, or an open rating dispute, is calculated and listed with its `blocks` (A-211, TST-20 `*`); the letter, the People Committee's approval and the payroll file are plan R3-3C's.
- **Replay**: every calculated result is a `calculation` (`GET /reward/calculations/{id}`, Rewards and the CPO) and is in the nightly sample (A-162).
- **Local trial**: `python -m app.platform.stand_in try-bonus PLAN_YEAR` opens the pay gate of an unused year on the made-up organisation (development only).

### Bonus pool (plan R3-3B, built)

Built on 3 Nov 2026 (`app/bonus/pool_routes.py`, migration 0027); owner's answers A-228 to A-232. Money is an integer in minor units of its currency; PKR and USD are separate pools. Who reads what is `AccessMapPolicy`'s (`docs/domain_model.md`, "Release 3: the bonus pool").

```text
PoolOut         = { plan_year, years, run: BonusRunOut | null, pools: PoolCurrencyOut[], decisions: PoolDecisionOut[],
                    can_decide, can_see_projection, can_accrue }
PoolCurrencyOut = { currency, people, without_target, calculated, pool_at_target_minor, jw_score_percent | null,
                    funded_minor | null, utilised_minor, remaining_minor | null /* negative: overspent */,
                    calculation_id, decision: PoolDecisionOut | null }
PoolDecisionOut = { run_no, currency, remaining_minor, decision, reason, decided_by, decided_at }
ProjectionOut   = { plan_year, snapshot_no | null, scorecard_name | null, basis: "forecast" | "locked" | null,
                    as_of_month, as_of_label, likely, low, high, message | null,
                    pools: [{ currency, people, without_target, pool_at_target_minor, likely_minor, low_minor, high_minor }] }
AccrualsOut     = { plan_year, accruals: AccrualOut[] /* the standing one of each quarter */, can_accrue,
                    forecast_likely | null, forecast_label | null }
AccrualOut      = { quarter, version_no, source: "forecast" | "estimate", score_percent, forecast_month_label | null,
                    reason | null, elapsed_days, snapshot_no, made_by, made_at,
                    amounts: [{ currency, people, without_target, pool_at_target_minor, projected_minor,
                                accrued_ytd_minor, booked_before_minor, charge_minor, calculation_id,
                                movement: [{ driver: "time" | "headcount" | "salary" | "score", words, minor }] | null }] }
CostOut         = { plan_year, rows: [{ currency, as_it_stands_minor, with_changes_minor, difference_minor, people,
                    changed, unavailable }], outside_the_bonus, note }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/bonus/{plan_year}/pool?run=` | Rewards, the Group CEO, the CPO (any run); the People Committee, Finance (the newest final run) | - | `PoolOut`; `404` for anyone else |
| `POST /pay/bonus/{plan_year}/pool/decisions` | The CPO (A-231) | `{ currency, decision, reason }` | 201, `PoolDecisionOut` about the newest final run. `409 no_final_run`, `pool_not_funded`, `nothing_remains`; `422` (no pool in that currency, text missing); `403` for a reader who may not decide |
| `GET /pay/bonus/{plan_year}/pool/projection` | Finance, the Group CFO, unit CXOs, the Group CEO, the CPO (A-230) | - | `ProjectionOut`: the newest snapshot's pool at target at the Forecast Agent's latest likely score and range, or the locked final score; nothing is stored. `404` for anyone else (Rewards too) |
| `GET /pay/bonus/{plan_year}/pool/accruals` | As the projection | - | `AccrualsOut` |
| `POST /pay/bonus/{plan_year}/pool/accruals` | Finance, the Group CFO (A-230) | `{ quarter: 1 to 4, source: "forecast" \| "estimate", estimate_percent: 0 to 150 \| null, reason \| null }` | 201, `AccrualOut`: one `sti_accrual` calculation per currency, a new version if the quarter exists. `409 no_snapshot`, `no_forecast`; `422` (an estimate needs `estimate_percent` and `reason`); `403` for a reader who may not book |
| `POST /pay/bonus/{plan_year}/pool/cost` | Rewards, the CPO, the Group CEO (everyone); a unit's CXO or HRBP (`unit_ref` of their unit) | `{ ratings: { person_ref: "EE" \| "ME" \| "NI" \| "U" }, unit_ref \| null }` | `CostOut`: the bonus with the ratings as they stand and with those changes, on what-if scores. A read with a body, so no Idempotency-Key; nothing is kept. `409 no_snapshot` |

- **Replay**: the pool and each currency of an accrual are `calculation`s (`sti_pool`, `sti_accrual`), in the nightly sample (A-162).
- **Alex** reads the pool of the runs (`bonus_pool`); the projection and the accrual stay on screen (A-232).

### Bonus: approval, restatement and letters (plan R3-3C, built)

Built on 6 Nov 2026 (`app/bonus/approval.py`, `letters.py`, `approval_routes.py`, migration 0029); owner's answers A-247 to A-249. Runs gain a third mode, `restatement` (`POST /pay/bonus/{plan_year}/runs` with `mode: "restatement"`, Rewards): it recalculates everyone against the run in force with its snapshot and rule versions and each person's base, currency and own target, and stores each result with `previous_minor` and `difference_minor`. `BonusRunOut` gains `restates_run_no`, `state` (`approved`, `rejected`, `awaiting`, `replaced`, or null for a what-if run) and `state_words`. Once a final run is approved, another final run answers `409 bonus_approved`; a restatement with no approved run answers `409 nothing_to_restate`. Others see a person's final result only from the run in force.

```text
BonusApprovalOut = { plan_year, in_force: BonusRunOut | null, in_force_totals: BonusTotalsOut[],
                     awaiting: BonusRunOut | null, awaiting_totals: BonusTotalsOut[],
                     decisions: BonusDecisionOut[] /* newest first */, can_decide, can_restate,
                     letters: { released, letters, shown, kept_back, acknowledged } | null /* who reads runs */,
                     overpaid: BonusOverpaidOut[] | null /* Rewards, the CPO, the Group CEO */ }
BonusTotalsOut   = { currency, people, payout_minor, difference_minor | null, up, down }
BonusDecisionOut = { run_no, mode: "final" | "restatement", decision: "approved" | "rejected", reason, decided_by, decided_at }
BonusOverpaidOut = { run_no, person, currency, overpaid_minor, recovery: { decision: "recover" | "waive", reason,
                     decided_by, decided_at } | null, can_decide }
BonusLetterOut   = { plan_year, person, kind: "letter" | "restatement", run_no, approved_at, rating | null,
                     salaries | null, payout_minor | null, currency | null, previous_minor | null,
                     difference_minor | null, result: BonusResultOut /* with steps */, acknowledged_at | null,
                     response | null, can_acknowledge }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/bonus/{plan_year}/approval` | Rewards, the CPO, the Group CEO, the People Committee | - | `BonusApprovalOut`; `404` for anyone else |
| `POST /pay/bonus/{plan_year}/runs/{run_no}/decision` | A People Committee member (A-247) | `{ decision: "approved" \| "rejected", reason }` (reason or minute reference) | 201, `BonusDecisionOut`. `409 not_approvable` (a what-if run), `decided_already`, `replaced` (not the newest waiting run), `pay_gate_closed` (on approval); `422 bonus_decision_invalid`; `403` for a reader who may not decide |
| `POST /pay/bonus/{plan_year}/runs/{run_no}/people/{person_ref}/recovery` | The CPO (A-249, D-I), never about their own bonus | `{ decision: "recover" \| "waive", reason }` | 201, the recovery. A record only: nothing is paid or taken back. The newest decision counts, each kept. `409 not_approved` (the restatement is not approved); `404` if the person was not overpaid in that run; `403` for one's own or a reader who may not decide |
| `GET /pay/bonus/{plan_year}/letter` | The person (A-248) | - | `BonusLetterOut` from the newest approved run that worked out or changed their bonus; `404` until the year's pay release date has passed, while a hold or an open dispute keeps it back (not said why), or when there is none |
| `POST /pay/bonus/{plan_year}/letter/acknowledgement` | The person | `{ response \| null }` (up to 1,000 characters) | 201, `{ acknowledged_at, response }`; once per letter. `409 not_released`, `acknowledged_already`; `422 acknowledgement_invalid` |

- **Notices**: `bonus_awaiting_approval` (People Committee members, when a final run or restatement is made), `bonus_decided` (Rewards and the CPO; the reason when rejected), `bonus_letter_released` (the person, once per result: on approval, on setting the pay release date and daily at 08:00 Pakistan time, job `bonus_letter_notices`).
- **Audit**: a decision is `approve`, a recovery `create`, an acknowledgement `create` with a fingerprint of the response, never its text.
- **Never changed**: runs, results, decisions, recoveries and acknowledgements are append-only.
- **Voice (A-151)**: Alex reads where the approval stands (the run in force, who approved it and when, what waits), a restatement's differences (counts up and down, one person's difference for those who read runs) and the speaker's own letter as the screen shows it; approving, rejecting, restating, deciding about an overpaid amount and acknowledging a letter are never by voice (`not_by_voice`). What reaches Anthropic and ElevenLabs: the run numbers, totals, dates, the approver's name and the speaker's own letter figures, on made-up data only (A-103).

### Ratings: the Calibration Agent and the fairness test (plan R3-2C, built)

Built on 6 Nov 2026 (`app/agents/calibration_evidence.py`, `calibration_task.py`, `calibration_routes.py`; `app/fairness/`; migration 0030); owner's answers A-250 to A-253. The Calibration Agent sits beside the ratings, never inside them: nothing in `app/ratings` imports it (`tests/test_data_boundaries.py`). Its flags are worked out by the year's `calibration_flags` rules (a new rule kind, needed for the year's approval like `manifesto_criteria`, covered by no approval item); its questions come from the written rules only (`local_only`), never name a rating to give, and are neither kept nor counted. `RatingsOverview` gains `sees_fairness`.

```text
EvidencePackOut  = { plan_year, person, enabled, off_message | null, rating | null, requested | null,
                     what: WhatOut | null /* the KPI results */, what_score | null /* one decimal */,
                     feedback_count, feedback: EvidenceFeedbackOut[] /* the items the caller may read */,
                     check_in_count, check_ins: EvidenceCheckInOut[] /* the summaries the caller may read */,
                     history: EvidencePastOut[] /* newest first, the years the caller may read */,
                     rules_version | null, flags: EvidenceFlagOut[], prompts: EvidencePromptOut[], prompts_note | null }
EvidenceFlagOut  = { kind: "above_evidence" | "below_evidence" | "repeat" | "override" | "thin_evidence",
                     kind_words, words, sources: string[] }
EvidencePromptOut = { flag, text /* a question */, source /* "Flag: ..." */ }
EvidencePastOut  = { plan_year, code, label | null /* ENABLE's words */, source: "system" | "enable", source_words }
CalibrationSkew  = { plan_year, group, department | null, flags_on, off_message | null, rules_version | null,
                     curve_set, skew: { by: "manager" | "unit" | "grade" | "service", by_words, label, people,
                     shares: CalibrationShare[] /* the ratings off the curve */ }[] }
FairnessOut      = { plan_year, can_run, locked, reports: FairnessReportOut[] /* newest first */ }
FairnessReportOut = { id, plan_year, basis: "locked" | "as_it_stands", basis_words, trigger: "lock" | "manual",
                     top_code /* EE */, min_group /* 5 */, threshold_percent /* 80.00 */, people, failed,
                     dimensions: { dimension: "gender" | "age_band" | "entity" | "location", dimension_words,
                     not_recorded, highest | null, failed, groups: { key, label, people, top, rate, ratio | null,
                     status: "pass" | "fail" | "too_few", status_words }[] }[], run_by, run_at }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /ratings/{plan_year}/people/{person_ref}/evidence` | Whoever has a step in the person's rating and may read it (manager, skip-level, HRBP, unit CXO, Group CEO, CPO), never the person, never through break-glass (A-250) | - | `EvidencePackOut`, the look logged as a look at the rating (and at ENABLE's years when read); with the agent off for the caller's entity `enabled: false` and nothing else; `404` for anyone else |
| `GET /ratings/{plan_year}/calibration/skew` | Whoever uses the calibration room for that group | `group`, `department` as the room | `CalibrationSkew`, counts only; `404` for a group the caller does not calibrate |
| `GET /ratings/{plan_year}/fairness` | The People Committee, the CPO, the Group CEO, Rewards (A-253) | - | `FairnessOut`; `404` for anyone else |
| `POST /ratings/{plan_year}/fairness` | Rewards, the CPO | - | 201, `FairnessReportOut` on the ratings as they stand (`as_it_stands` until the lock); `403` for a reader who may not run it, `404` for anyone else |

- **At the lock**: `POST /ratings/{plan_year}/lock` runs the test on the locked ratings (`trigger: "lock"`).
- **Notices**: `fairness_test_failed` to every People Committee member when the test on the locked ratings fails; a run before the lock tells no one.
- **Audit**: a report is `create` (basis, trigger, people, failed); each pack look is a `read` of the rating with its rule; each call for questions is an `agent_call` (agent `calibration`, task `calibration.prompts`).
- **Never changed**: reports are append-only.
- **Protected characteristics**: gender, birth date and location are read only by `app/fairness`, through `PeopleDirectory.characteristics`; never by an agent or Alex (AGT-13 `*`; a boundary test). The made-up organisation's are in `stand_in/characteristics.json` (A-252); the real ones wait for 4A (X-05).
- **Voice (A-151)**: Alex reads a person's flags as the pack shows them (action `rating_flags`: each flag with its sources, the counts of confirmed feedback and check-ins, the what score and the past years), for whoever may see the pack, the look logged with page `voice:rating_flags`; the feedback words stay with `feedback_words`, the questions on screen. It never reads the fairness report, and changes nothing. What reaches Anthropic and ElevenLabs: the person's name, rating, what score, flag words and counts, on made-up data only (A-103).

### Ratings: the matrix's guardrails (plan R3-2D slice 2, built)

Built on 13 Nov 2026 on the local branch `phase-r3-2d` (`app/ratings/guardrails.py`, `app/agents/calibration_flag_records.py`; migration 0041); owner's answers A-312 to A-318, from P&O's Calibration Authority Matrix v2. Nothing in `app/ratings` imports the Calibration Agent: the agent registers the flags' refresher with `guardrails.register_flag_refresher` when its routes load.

```text
ScrutinyOut       = { id, version_no, code, reasons: ("two_points" | "to_or_from_u" | "dist" | "against_evidence"
                      | "long_leave")[], reasons_words, raised_at, acknowledged_by | null, acknowledged_at | null,
                      comment | null, may_acknowledge }
ConcernOut        = { id, raised_by, raised_at, raised_at_stage: "proposal" | "department" | "unit" | "leadership",
                      for_stage: "department" | "unit" | "leadership" | "lock", for_stage_words, concern,
                      closed_by | null, closed_at | null, close_note | null, may_close }
EvidenceFlagRecordOut = { id, kind, kind_words, words, sources, status: "open" | "acted_on" | "dismissed" | "cleared",
                      status_words, raised_at, closed_by | null, closed_at | null, note | null }
GuardrailsWaiting = { plan_year, flags: { id, person, kind, kind_words, words, raised_at }[],
                      acknowledgements: { id, person, version_no, code, reasons, reasons_words, raised_at }[],
                      concerns: { id, person, raised_by, raised_at, for_stage, for_stage_words, concern }[] }
GuardrailReport   = { plan_year, locked, closers: { person, acted_on, dismissed, dismissed_percent }[],
                      dist_by_unit: { unit_ref, unit_name | null, dist, changes }[] /* once locked */ }
```

`RatingDetailOut` gains `scrutiny: ScrutinyOut[]` and `concerns: ConcernOut[]` (newest first) and `evidence_opened` (the caller opened the pack this year); its `allowed_actions` gain `open_evidence`, `raise_concern` and `close_flags`. `EvidencePackOut` gains `flag_records: EvidenceFlagRecordOut[]` (newest first, once a rating is given) and `may_close_flags`. The overview's `waiting` gains `acknowledgements`, `concerns_to_close` and `flags_to_close` (counts).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `POST /ratings/{plan_year}/people/{person_ref}/evidence/opened` | Whoever may give the person's rating now (P1) | - | 201, `RatingDetailOut` (`evidence_opened`); the flags are brought up to date. `404` for the person and for anyone without a step |
| `POST /ratings/{plan_year}/people/{person_ref}/versions` | As before | As before | Also `409 evidence_not_opened` until the proposer has opened the pack |
| `POST /ratings/{plan_year}/scrutiny/{scrutiny_id}/acknowledge` | The HRBP covering the person (the CPO where no HRBP covers the unit; 8c) | `{ comment? }` (up to 2,000 characters) | `RatingDetailOut`. `409 acknowledged_already`, `ratings_locked`; `403` for another reader of the rating, `404` for anyone else |
| `POST /ratings/{plan_year}/people/{person_ref}/concerns` | The HRBP covering the person (the CPO where none does; 8d) | `{ concern }` (1 to 2,000 characters) | 201, `RatingDetailOut`; it is for the stage after the one holding the rating, whose owner is told. `409 no_rating`, `ratings_locked` |
| `POST /ratings/{plan_year}/concerns/{concern_id}/close` | The owner of the concern's stage (the head of department, the unit CXO, the Group CEO; the CPO for `lock`) | `{ note }` (1 to 2,000 characters) | `RatingDetailOut`. `409 concern_closed` |
| `POST /ratings/{plan_year}/flags/{flag_id}/close` | Whoever holds the rating's stage (`change_step`: the manager, the head of department, the unit CXO, the Group CEO) | `{ outcome: "acted_on" \| "dismissed", note }` (one line, up to 300 characters) | `RatingDetailOut`. `409 flag_closed`; `422 outcome_unknown`, `one_line` |
| `GET /ratings/{plan_year}/guardrails/waiting` | Anyone signed in | - | `GuardrailsWaiting`: what waits for the caller before a stage closes, oldest first |
| `GET /ratings/{plan_year}/guardrails/report` | The CPO (the matrix's 7 and 9) | - | `GuardrailReport`, counts only; `404` for anyone else |
| `GET /ratings/{plan_year}/mine/evidence` | The person, from the ratings release date | - | `EvidencePackOut` with no flags and no questions, as their own rules let them read it; `404` before release |

- **Scrutiny** is raised when a version is saved: two or more points from the version before, to or from U, reason code DIST, further from the what score than the proposal, or long leave recorded in the year. The HRBP cannot refuse a change, only acknowledge it; they never change a rating.
- **Flags** are raised by the year's `calibration_flags` rules (never a model), brought up to date on every change, when a pack is opened and before a stage closes. A closed flag opens again only when its facts change (a fingerprint of its kind and words); one whose facts no longer hold is `cleared`. With the agent off for the person's entity nothing waits for a flag.
- **Gates**: `POST .../department/calibrate`, `.../units/{unit_ref}/calibrate`, `.../elt-calibrate` and `.../lock` also refuse with `409 flags_open`, `acknowledgements_waiting` or `concerns_open` (a concern counts only for the stage being closed or one before it). The skew stays advisory.
- **Notices** (added to the kinds' check): `rating_scrutiny` to the HRBP, `rating_concern` to the owner of the concern's stage.
- **Audit**: opening a pack is `create`; an acknowledgement `approve`; a concern `create`, its close `change`; a flag's close `change` with its outcome.
- **Never changed**: `rating_pack_opened` refuses UPDATE and TRUNCATE; `rating_scrutiny`, `rating_concern` and `rating_flag` are each closed once and refuse TRUNCATE; one open flag per rating and kind.
- **Voice (A-151)**: `rating_cycle` gives what waits for the speaker (changes to acknowledge, concerns to close, flags to close: counts) and `rating_flags` the closed flags on a person's rating, who closed each and the line written; opening the pack, acknowledging, recording or closing a concern and closing a flag stay on screen (`not_by_voice`). Eval set 23 (Q-58 to Q-61). What reaches Anthropic and ElevenLabs: the counts, flag words, the closer's name and their line, on made-up data only (A-103).

### Ratings: time-boxes, fairness and dispute panels (plan R3-2D slice 3, built)

Built on 13 Nov 2026 on the local branch `phase-r3-2d` (`app/ratings/timeboxes.py`, `app/ratings/disputes.py`, `app/fairness/`; migration 0042); owner's answers A-319 to A-322. Dispute endpoints and `DisputeOut` are in the ratings section above.

```text
TimeBoxOut      = { stage: "S1" | "S2" | "S3" | "S4" | "S5" | "S8", stage_words, scope_words, owners: PersonName[],
                    next_level: PersonName[], working_days, started_on, due_on, escalate_on,
                    waiting /* ratings still at the stage; 1 for a dispute */, state: "on_time" | "overdue" | "escalated" }
FairnessLiveOut = { plan_year, scope: { unit_ref | null /* everyone */, unit_name }, scopes: { unit_ref | null, unit_name }[],
                    people, top_code /* EE */, min_group /* fairness_min_group, 30 */, threshold_percent /* 80.00 */,
                    bottom_limit_percent /* 125.00 */, failed, dimensions: FairnessDimensionOut[] }
FairnessDimensionOut = { dimension: "gender" | "age_band" | "entity" | "location" | "grade" | "service" | "division"
                    | "manager", dimension_words, not_recorded, highest | null, failed /* either test */,
                    lowest_bottom | null, bottom_failed | null /* null: increments, or a report from before A-320 */,
                    groups: { key, label, people, top | null, rate | null, ratio | null, status, status_words,
                    bottom | null, bottom_rate | null, bottom_ratio | null, bottom_status | null,
                    bottom_status_words | null }[] /* top and rate null for a ratings group too small to conclude */ }
```

`FairnessReportOut` gains `bottom_limit_percent` (125.00 on ratings reports from A-320, null before and on increments); a ratings report's `min_group` is `fairness_min_group` (30), the increments test keeps 5 (A-259); a ratings report has eight dimensions (seven with a unit's scope: no "by division").

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /ratings/{plan_year}/cycle` | As before | - | `RatingCycle.time_boxes`: the CPO and the Group CEO every running clock; anyone else those they own or are the next level for; a dispute's clock only to who may read its file, never to the person |
| `GET /ratings/{plan_year}/fairness/live?unit=` | The CPO and the Group CEO (everyone, then each unit); a unit CXO and the HRBP covering a unit (that unit). Not Rewards, not the People Committee (A-320) | `unit` optional: the first scope the caller may see without it | `FairnessLiveOut` on the ratings as they stand, worked out now and never kept; `404` for a scope the caller may not see, and for anyone with none |

- **Time-boxes (A-319)**: six run-time settings, `rating_stage_s1_working_days` to `rating_stage_s5_working_days` (5, 3, 3, 2, 1) and `rating_stage_s8_working_days` (15), the matrix's placeholders until O6. A clock starts when its scope is ready: S1 per manager when `rating_window` opens (or a rating goes back to them); S2 per head of department when the department's last proposal is in; S3 per unit when its last department is approved (its last proposal where no head of department); S4 when the last division is approved; S5 at the sign-off; S8 when a dispute is filed. Days are counted from the day after the start. A time-box never blocks.
- **Notices**: the daily job `rating_time_boxes` (08:00 Pakistan time) sends `rating_stage_overdue` to the owner on the first working day past the deadline, once, and `rating_stage_escalated` to the next level and the CPO two working days past it, once (manager to head of department, the unit CXO where none; head of department to unit CXO; unit CXO to Group CEO; the sign-off to the CPO; the lock to the Group CEO; a dispute's panel to the CPO). It covers the years with a rating and the year the Ratings screen opens on.
- **Fairness (A-320)**: beside the EE rate (a group fails below 80% of the highest group's), the NI and U rate: a group fails above 125% of the lowest group's, as written, so where the lowest group has none every group with any NI or U fails ("look closer", not proof). Groups under `fairness_min_group` (30) are shown with their size only, "too small to conclude", never compared. Cuts: gender, age band, entity, location, grade, length of service, division, manager. Run formally at the lock as before.
- **Disputes (A-321, A-322)**: the CPO appoints a panel for each dispute, an HRBP (not one covering the person's unit, none who acknowledged a change or raised a concern on the rating) and a senior leader (grade ELT or a head of department, not above the person, with no version of the rating). The panel reads the evidence pack and the change log; the manager gives a statement and sees only the case's state and their own statement. The panel's HRBP records the outcome, upheld or amended (a new version, step `dispute`), with a reason; it is final. For heads of department and above the Group CEO decides alone. The rating and its pay stay frozen until the outcome (O4 parked). Cases from before A-321: `decided` is final; `escalated` waits for a panel.
- **Packs**: the cycle figures count disputes decided (`decided`, `closed`) and open (`raised`, `panel`, `escalated`).
- **Audit**: the dispute's moves go through its workflow machine: raising it `create`, appointing a panel `change`, the outcome `approve` (with the new version a `change` of the rating); the statement is a `change` of the dispute. A time-box notice is a notification only. A live fairness look writes nothing.
- **Never changed**: a dispute's panel is appointed once and its statement given once (check constraints `ck_rating_dispute_panel`, `ck_rating_dispute_statement`); a closed dispute has its outcome (`ck_rating_dispute_closed`).
- **Voice (A-151)**: `rating_cycle` gives the speaker's time-boxes (stage, for, working days, due by, state, still waiting) and what waits for them in disputes (panels to appoint, statements to give, outcomes to record: counts). Appointing a panel, the manager's statement and the outcome stay on screen; Alex never reads the fairness test (eval set 24, Q-62 to Q-65).

### Salary review: the merit matrix (plan R3-4A, built)

Built on 5 Nov 2026 (`app/salary_review/`, migration 0028); owner's answers A-233 and A-241 to A-245. Money is an integer in minor units of its currency. `percent` is the engine's cell (six decimals); `percent_shown` and the spread are the same to one decimal, half up, for showing. A cell counts people and their cost, never who they are. Who reads what is `AccessMapPolicy`'s (`docs/domain_model.md`, "Release 3: the merit matrix").

```text
SalaryReviewOut   = { plan_year, years, full /* false: Finance's totals only */, can_build, can_approve,
                      rules_ready, rules_problems: string[], gate: [{ name, passed, message }],
                      default_options: [{ option, rating_weights, cr_weights }], builds: BuildSummary[],
                      approved: [{ entity_ref, entity_name, currency, option, build_no, budget_minor, spend_minor,
                                   people, approved_by, approved_at, reason | null /* null for Finance */ }] }
BuildSummary      = { id, build_no, mode: "final" | "what_if", built_by, built_at, people, in_matrix,
                      left_out: [{ reason, words, people }], newest_final }
BuildOut          = BuildSummary + { plan_year, rule_versions, benchmark: { upload_id, version_no, survey_name,
                      survey_date }, zero_cells, budget_percent | null, matrices: MatrixOut[] }
MatrixOut         = { id, entity_ref, entity_name, currency, option: "A" | "B" | "C", budget_minor, spend_minor,
                      difference_minor /* spend less budget */, within_tolerance, people, lifted_by_floor,
                      rating_order, cr_order, spread: { min, max, average } | null, rating_weights, cr_weights,
                      ratings, cr_bands, bands: [{ grade_band, share_percent, budget_minor, spend_minor, people,
                      lifted_by_floor, problem | null, problem_words | null }],
                      cells: [{ grade_band, rating, cr_band, percent | null, percent_shown | null, zero, people,
                      cost_minor }], problems, calculation_id, in_force, can_approve }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/salary-review/{plan_year}` | Rewards, the CPO, the Group CEO, the People Committee (everything); Finance (the approved totals) | - | `SalaryReviewOut`; `404` for anyone else or a year not set up |
| `GET /pay/salary-review/{plan_year}/builds/{build_id}` | Rewards, the CPO, the Group CEO, the People Committee | - | `BuildOut`; `404` for anyone else |
| `POST /pay/salary-review/{plan_year}/builds` | Rewards (A-244) | `{ mode, options: [{ option, rating_weights: { rating: weight }, cr_weights: { cr_band: weight } }] (1 to 3; none: the defaults), zero_cells: [{ grade_band, rating, cr_band }], budget_percent \| null, band_split: [{ grade_band, share_percent }] \| null }` | 201, `BuildOut`. `409 salary_review_rules_missing` (field errors name each rule), `pay_gate_closed` (final), `no_benchmark`, `benchmark_too_old`; `422 salary_review_build_invalid` (`mode`, `what_if_only` for a budget or split on a final build, `options.{i}`: `weights_missing`, `weights_not_positive`, `rating_weights_out_of_order`, `cr_weights_out_of_order`; `band_split`; `zero_cells`); `403` for a reader who may not build |
| `POST /pay/salary-review/{plan_year}/matrices/{matrix_id}/approve` | The CPO (A-244) | `{ reason \| null }` | 201, the approval. `409 what_if_not_approved`, `build_superseded` (not the newest final build), `build_out_of_date` (the year's rules changed or it was reopened), `matrix_off_budget` (not within 0.1%, a band problem or an order check failed); `403` for a reader who may not approve |

- **Notices**: `salary_review_options_ready` to the CPO after a final build; `salary_review_matrix_approved` to Rewards.
- **Replay**: each option is a `calculation` (`merit_matrix` v1) with its inputs, rule versions and steps (A-163).
- **Alex** reads the approved options and, for those who read every build, the newest build's options (`salary_review`); building and approving stay on screen (A-244).

### Salary review: the pay review desk (plan R3-4B, built)

Built on 6 Nov 2026 (`app/salary_review/desk.py`, `desk_routes.py`, `promotions.py`, `letters.py`, migration 0031); owner's answers A-254 to A-259. Money is an integer in minor units of its currency; every percentage is the engine's, to one decimal. Each person's row is read under the pay record's own rule (section 12, A-178): a manager reads their line's pay only while `salary_review_window` is open; every look at someone else's pay is logged with the page. Who acts at each step is read from the access map on every call.

```text
PayReviewOut      = { plan_year, years, window_open, desk: DeskOut | null, sees_all, can_open, open_problems: string[],
                      my_sheets: SheetSummary[], waiting_for_me: SheetSummary[], other_sheets: SheetSummary[],
                      units: UnitOut[], bands: BandBar[], totals: Bar[] /* the last three: Rewards, the CPO, the Group CEO */,
                      sign_offs: [{ scope: "year" | "elt", signed_by, signed_at, reason | null }], needs_elt, signed_off,
                      can_sign_off_year, can_sign_off_elt, promotions: Promotion[] /* Rewards, the CPO, the Group CEO */,
                      can_record_promotions, letter_counts: { released, letters, shown, kept_back, acknowledged } | null,
                      my_letter: Letter | null }
DeskOut           = { desk_no, build_no, opened_by, opened_at, people, sheets, left_out: [{ reason, words, people }],
                      adjustment_points }
Bar               = { currency, budget_minor /* the recommendations' cost */, spend_minor /* the finals' cost */, people,
                      over, used_percent | null }
BandBar           = Bar + { entity_ref, entity_name, grade_band }   /* budget: the approved matrix's band share */
SheetSummary      = { id, manager, unit_ref, unit_name, people, next: "manager" | "skip_level" | "unit" | "rewards" | "done",
                      next_words, waiting_for: PersonName[], sent_back_reason | null, bars: Bar[] /* only when every row
                      is readable */, can_approve, can_send_back }
SheetOut          = SheetSummary + { plan_year, adjustment_points, window_open, rows: Person[], hidden /* rows not
                      readable now */, steps: [{ step, step_words, by, reason | null, at }], can_edit, can_submit }
Person            = { person, grade /* after any promotion */, grade_band, rating, promotion_percent | null, cr, cr_band,
                      cell_percent | null, floor_percent | null, recommended_percent, low_percent, high_percent,
                      final_percent, changed, reason | null, changed_by | null, changed_at | null, currency,
                      monthly_base_minor, new_monthly_base_minor, calculation_id }
UnitOut           = { unit_ref | null, unit_name, sheets, waiting, ready, checked, bars: Bar[],
                      flags: [{ lower, higher, why: "rating" | "compa_ratio", words }], can_check }
Promotion         = { person, new_grade, increase_percent, reason, recorded_by, recorded_at, in_newest_build }
Letter            = { plan_year, person, currency, monthly_base_minor, promotion_grade | null, promotion_percent | null,
                      promotion_minor, merit_percent, merit_minor, new_monthly_base_minor, effective_on | null,
                      panel: { rating, cr, cr_band, cell_percent | null, floor_percent | null, recommended_percent,
                      changed, change_reason | null, final_percent, calculation_id }, acknowledged_at | null, response | null }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/salary-review/{plan_year}/desk` | Anyone signed in (each part as above) | - | `PayReviewOut`; `404` for a year not set up |
| `GET /pay/salary-review/{plan_year}/desk/sheets/{sheet_id}` | The sheet's manager, the skip-level, the unit's approver, CXO and HRBP; Rewards, the CPO, the Group CEO | - | `SheetOut`, each readable row's look logged; `404` for anyone else |
| `POST /pay/salary-review/{plan_year}/desk` | Rewards (ASR-05 `*`) | - | 201, `PayReviewOut`. `409 options_not_approved` (field errors name each budget), `no_final_build`, `build_out_of_date`, `review_signed_off`; `403` for a reader who may not open it. Opening again makes a new desk and restarts every sheet |
| `PUT /pay/salary-review/{plan_year}/desk/people/{person_ref}/increase` | The person's manager on the sheet, window open (A-254) | `{ percent, reason }` | 200, `SheetOut`. `422 outside_limit` ("Between X% and Y%", one decimal), `reason_invalid`; `409 sheet_submitted`, `review_window_closed`, `review_signed_off`; `404` for anyone else |
| `POST /pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/submit` | The sheet's manager, window open | - | 200, `SheetOut`. `409 sheet_submitted`, `review_window_closed` |
| `POST /pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/approve` | The skip-level (window open), then the unit CXO or the CPO standing in (A-255) | `{ reason \| null }` | 200, `SheetOut`. `409 not_waiting_for_you`, `review_window_closed`; `403` holding one's own increase |
| `POST /pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/send-back` | Whoever's step it is; Rewards once the unit has approved it, until the sign-off | `{ reason }` | 200, `SheetOut`; the manager is told |
| `POST /pay/salary-review/{plan_year}/desk/check` | Rewards | `{ unit_ref \| null }` | 200, `PayReviewOut`. `409 unit_not_ready` (sheets not yet approved) |
| `POST /pay/salary-review/{plan_year}/desk/sign-off` | The CPO (`year`), the Group CEO (`elt`) | `{ scope, reason \| null }` | 201, `PayReviewOut`. `409 not_every_unit_checked`, `signed_off_already`, `no_elt_in_review`; `403` holding one's own increase or not one's scope |
| `POST /pay/salary-review/{plan_year}/promotions` | Rewards, not for themselves (A-257) | `{ person_ref, new_grade, increase_percent, reason }` | 201, `PayReviewOut`. `422 promotion_invalid` (`same_grade`, the percent above 0 and at most 100, one decimal); `409 review_signed_off`. Counts from the next final build |
| `POST /pay/salary-review/{plan_year}/promotions/{person_ref}/withdraw` | Rewards | `{ reason }` | 200, `PayReviewOut` |
| `POST /pay/salary-review/{plan_year}/letter/acknowledge` | The person, once their letter shows (A-258) | `{ response \| null }` | 201, `Letter`. `409 not_released` (also while kept back, unsaid), `acknowledged_already` |

- **Notices**: `salary_sheet_waiting` (the managers when the desk opens; whoever's step is next), `salary_sheet_sent_back` (the manager), `salary_review_ready` (Rewards when a unit is approved; the CPO, and the Group CEO when an ELT member is in it, when every unit is checked), `salary_review_signed_off` (Rewards), `salary_letter_released` (the person, daily at 08:00 Pakistan time, at the sign-off and when a past pay release date is set).
- **Replay**: each recommendation and each change is a `calculation` (`asr_increment` v1).
- **Fairness**: `POST /ratings/{plan_year}/fairness?kind=increments` (Rewards or the CPO, once the desk is open; `409 no_pay_review` before) runs the four-fifths test on the share at or above the median final increase (A-259); reports carry `kind`, `median_percent` and a null `top_code`; the sign-off runs it too (`trigger` `sign_off`, `basis` `signed_off`). `GET /ratings/{plan_year}/fairness` adds `pay_review_open`.
- **Alex** reads the speaker's own sheet, the sheets waiting for them, where each unit stands and their own letter (`pay_review`, looks logged on page `voice:pay_review`); every move on the desk stays on screen.

### Salary review: the Increment Agent (plan R3-4C, slice 1, built)

Built on 6 Nov 2026 (`app/agents/increment_agent.py`, `increment_routes.py`, migration 0035); owner's answers A-262 to A-268. A read only: nothing is written, so no Idempotency-Key. Every figure in a sentence is copied from the build's `merit_matrix` calculations (cite or stay silent, A-39); the flags are counts, never a name.

```text
ExplanationOut = { plan_year, build_id, build_no, mode: "final" | "what_if",
                   enabled /* false: the agent is off for the caller's entity */, off_message | null,
                   budgets: [{ entity_ref, entity_name, currency,
                               sentences: [{ option: "A" | "B" | "C", kind: "facts" | "difference" | "approved",
                                             text, source }],
                               note | null /* the agent could not compare just now */,
                               flags: [{ grade_band, cr_gap_groups, cr_gap_people, low_cr_people }] }],
                   flag_rules: { version_no, cr_gap_points, min_group, low_cr_line, low_cr_ratings } | null,
                   flags_basis: "locked" | "as_it_stands" | null /* as_it_stands: not final */,
                   flags_note | null /* why there are no flags */ }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/salary-review/{plan_year}/builds/{build_id}/explanation` | Rewards, the CPO, the Group CEO, the People Committee (A-264) | - | `ExplanationOut`; `404` for anyone else (Finance included), or a build of another year |

- **Rule kind** `increment_flags` joins `GET /reward/plan-years/{year}` and its rule routes like every kind; each rule now says `needed_for_approval` (false only for `increment_flags`, A-263).
- **Call log**: one `agent_call` (`increment.options`, local-only) per budget; nothing kept or counted (A-264).
- **Alex** reads the comparison and the flag counts (`increment_options`) and what the agent does (`explain_rule`, topic `increment_agent`); nothing to change (A-265).

### Salary review: the Increment Agent's briefing of a sheet (plan R3-4C, slice 2, built)

Built on 11 Nov 2026 (`app/agents/increment_briefing.py`, `increment_routes.py`, migration 0039); owner's answers A-307 to A-311. A read only: nothing is written, so no Idempotency-Key. The sheet in plain words from the desk's own calculations, and the people flagged, named only where the caller may read their pay. The words are the local-only task `increment.briefing` (written rules, nothing leaves the backend); the flags are worked out by rules in code and never by the agent, and it describes and never says what to set.

```text
PayReviewBriefingOut = { plan_year, sheet_id,
                         enabled /* false: the agent is off for the caller's entity */, off_message | null,
                         final /* the desk is signed off: nothing changes now */,
                         sentences: [{ kind: "facts" | "flags", text, source }],
                         note | null /* why there are no sentences */,
                         flags: [{ person: { person_ref, display_name },
                                   kind: "far_apart" | "under_the_line" | "gets_less" | "gets_more",
                                   words /* read after the name */, cr | null /* their own, one decimal */,
                                   others: [PersonName] /* the other side of an odd award, only those the caller may read */,
                                   others_total /* all of them; never their figures */ }],
                         not_covered /* on the sheet, pay the caller may not read: left out of everything */,
                         flag_rules: { version_no, cr_gap_points, min_group, low_cr_line, low_cr_ratings } | null }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/briefing` | Whoever sees the sheet (A-307): its manager, the skip-level, the unit approver, the unit's HRBP and leader, Rewards, the CPO, the Group CEO | - | `PayReviewBriefingOut`; `404` for anyone else, or a sheet of another year or desk |

- **Who is covered**: only people on the sheet whose pay the caller may read today (the pay record's own rule; a manager's only while the salary-review window is open, A-178). Each look is logged on the page `pay_review_briefing` (`voice:pay_review_briefing` by voice). With no one readable the answer has no sentences and a `note`, and no `agent_call` is made.
- **Far from peers** and **under the line** (A-308): slice 1's rules (`increment_flags`, A-263, A-267) on the desk's own people: the rating, the grade after any promotion and the compa-ratio from each recommendation's `asr_increment` calculation, the job code from the pay record. The words give the person's own compa-ratio and how many people share their job, grade and rating, never another's compa-ratio or name.
- **Odd awards** (A-309): R3-4B's ordering check on the finals (`desk.ordering_flags`, not worked out again), on either side of a pair. The other person is named only to a caller who may read their pay (Rewards, the CPO, the Group CEO), else "someone" in the counts; never a figure for them. It warns and never blocks a submission.
- **Call log**: one `agent_call` (`increment.briefing`, local-only) per look; nothing kept or counted. The CPO's off switch per entity applies (R-07).
- **Alex** reads the briefing's sentences and how many people are flagged of each kind, never who (`pay_review_briefing`, A-310).

### Pay: the payroll file (plan R3-5A, built)

Built on 6 Nov 2026 (`app/payroll/`, migration 0032); owner's answers A-270 to A-281. Money is an integer in minor units of its currency. The format is made up until X-01 to X-03 give KPMG's. Rewards, the CPO and the Group CEO read each person's line, every look at someone else's pay logged with the page; Finance reads each file's control totals only (A-276).

```text
PayrollOut        = { plan_year, years, status: "draft" | "approved" | "closed", closed_by | null, closed_at | null,
                      sees_lines, elements: Element[] /* not for Finance */, files: File[],
                      blockers: [{ code, message }] /* what keeps the year open; not for Finance */, can_close }
Element           = { element: "bonus" | "merit" | "promotion", blocked: "bonus_not_approved" | "increases_not_signed_off"
                      | null, blocked_words | null, approvals: string[], owed: [{ currency, people, total_minor }],
                      waiting: [{ person, currency, amount_minor, reasons: ("pay_hold" | "rating_dispute"
                      | "recovery_undecided")[], words: string[] }], not_calculated, can_make }
File              = { id, plan_year, element, currency, file_no, kind: "main" | "supplementary" | "restatement",
                      headcount, total_minor, lines_sha256, approvals: string[], made_by, made_at,
                      state: "waiting" | "approved" | "rejected", checked_by | null, checked_at | null,
                      check_reason | null, returns, breaks /* in the newest return */, unexplained, reconciled,
                      can_check, can_download, can_upload_return }
FileDetail        = { file: File, lines: [{ person, basis: "payment" | "top_up" | "recovery", amount_minor,
                      effective_on | null, old_base_minor | null, new_base_minor | null }],
                      newest_return: { return_no, file_name, rows, matched, paid_minor, uploaded_by, uploaded_at,
                      breaks: [{ id, person, kind: "missing" | "extra" | "amount_differs", expected_minor | null,
                      paid_minor | null, paid_on | null, explanation | null, explained_by | null,
                      explained_at | null }] } | null, can_explain }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/payroll/{plan_year}` | Rewards, the CPO, the Group CEO; Finance (control totals) | - | `PayrollOut`, each waiting person's look logged; `404` for anyone else or a year not set up |
| `GET /pay/payroll/{plan_year}/files/{file_id}` | Rewards, the CPO, the Group CEO | - | `FileDetail`, each line's look logged; `403` for Finance |
| `GET /pay/payroll/{plan_year}/files/{file_id}/download` | Rewards, an approved file (A-276) | - | The `.xlsx` (sheets `Control` and `Lines`, A-275), logged as an export with its people; `409 not_approved` |
| `GET /pay/payroll/return-template` | Rewards | - | The blank return (`.xlsx`, sheet `Return`: Employee reference, Amount paid, Currency, Paid on) |
| `POST /pay/payroll/{plan_year}/files` | Rewards, any time after the approval (A-279) | `{ element }` | 201, `{ files: File[] }`: one file per currency of what is owed now, a restatement's differences in their own file (A-270); the other Rewards people are told. `409 bonus_not_approved`, `increases_not_signed_off`, `file_waiting` (one of the element waits for its check), `nothing_owed`, `plan_year_not_approved`, `plan_year_closed` |
| `POST /pay/payroll/{plan_year}/files/{file_id}/check` | A Rewards person other than the maker (A-271, A-278) | `{ decision: "approved" \| "rejected", reason \| null }` | 200, `File`; the maker is told. `422 reason_required` (rejecting); `409 checked_already`, `control_totals_differ` (the lines no longer give the headcount, total or hash); `403` for the maker. A rejected file counts for nothing |
| `POST /pay/payroll/{plan_year}/files/{file_id}/returns` | Rewards, an approved file, the year open (A-280) | The `.xlsx` as the body, `X-File-Name` | 201, `FileDetail`: each person matched exactly in minor units; breaks `missing`, `extra`, `amount_differs`. `422` with each wrong row (duplicate, `currency_differs`, `amount_invalid`, `date_invalid`): the whole file refused. A corrected return may be loaded again; the newest counts |
| `POST /pay/payroll/{plan_year}/breaks/{break_id}/explain` | Rewards (A-273) | `{ reason }` | 200, `FileDetail`. `409 not_newest_return`, `explained_already` |
| `POST /pay/payroll/{plan_year}/close` | The CPO, once everyone is settled (A-281) | `{ reason \| null }` | 200, `PayrollOut`: the plan year `closed`, Rewards told. `422 plan_year_not_settled` (field errors name each blocker: `bonus_not_approved`, `increases_not_signed_off`, `not_calculated`, `people_owed`, `people_waiting`, `file_waiting`, `no_return`, `break_unexplained`). No reopening |

- **Who waits** (A-272): an open pay hold on the element (bonus, or increment for merit and promotion) or an open rating dispute; a recovery the CPO has not decided. They join a later supplementary file; each person is paid once per element and year.
- **Restatements** (A-274): a raised bonus is a top-up line; a lowered one a negative recovery line only where the CPO decided "recover", capped by it; waived amounts are left out.
- **Notices**: `payroll_file_waiting` (the other Rewards people), `payroll_file_checked` (the maker), `plan_year_ready_to_close` (the CPO, when the last break is settled), `plan_year_closed` (Rewards).
- **`GET /pay`** gains `sees_payroll`.
- **Alex** reads the files' totals, their checks and reconciliation, and for Rewards, the CPO and the Group CEO who waits and why and what keeps the year open (`payroll`, looks logged on page `voice:payroll`); never a person's line; every move stays on screen.

### Pay: the Pay Explainer (plan R3-5B, first half, built)

Built on 10 Nov 2026 (`app/payexplain/`, migration 0034); owner's answers A-282 to A-286. Pay disputes (F70) are the second half. Asking is a write: it is logged, so it needs an `Idempotency-Key` (T-14).

```text
ExplainIn  = { question: string /* 3 to 500 characters */,
               about: person_ref | null /* a line manager asking about someone in their line */ }
ExplainOut = { id, plan_year, question, kind: "answered" | "plain" | "refused", answer,
               sources: [{ key, label, value }] /* the facts the answer used, as the letter writes them */,
               confidence: { level: "high" | "medium" | "low", reason } | null,
               worded_by: "written_rules" | "ai_model" | "none", asked_at }
History    = { plan_year, questions: ExplainOut[] }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `POST /pay/explain/{plan_year}` | A person about their own released letters; a line manager about someone in their line (A-284) | `ExplainIn` | `201 ExplainOut`. `404` when there is no letter the caller may ask about (before the CPO's pay release date, held back, not theirs, or a manager outside the salary-review window); `409 agent_off` when the CPO switched the agent off; `422 question_length`; `429 too_many_questions` after 30 a day |
| `GET /pay/explain/{plan_year}/mine` | The caller | - | `History`: their own questions about their own letters, newest first (a manager's questions about someone else are logged, not listed) |

- **The facts** are read from the same objects as the letters' "how this was calculated" panels (the bonus result's steps; the salary letter's panel), plus four fixed sentences saying what a compa-ratio, the matrix, a minimum increase and a bonus are. They hold no name, no person reference, no one else's figure, no reason a manager wrote and no protected characteristic. Money is written as the letter writes it (`PKR 1,234,567.00`).
- **The number check (A-285, AGT-10 `*`).** An answer may use no number that is not written in a fact (or the plan year); one that does is withheld whole and the person gets the letter's plain steps instead (`kind: plain`), from the same facts. An answer must also name the facts it used, each one of those it was given, or it points to nothing and is not shown.
- **Refused before any model is asked:** a question about someone else's pay or a comparison with others, about future pay, about whether a figure is fair, or that tries to change the agent's instructions (`kind: refused`, with where to go: a dispute or Rewards). A model may also refuse (`refusal_code: model`); the words are always the backend's.
- **Wording.** `worded_by`: the written rules inside the backend (the default and the stand-in), a model (when the deployment's AI provider is Claude), or `none` for a refusal. With a model, the only things sent are the question and the facts.
- **Kept.** Every question and the words shown are kept in `pay_query`, never changed; the audit log holds a fingerprint of the question, not its words, and every look at someone else's pay is logged with why (A-180).

### Pay: disputes (plan R3-5B, second half, built)

Built on 11 Nov 2026 (`app/paydispute/`, migrations 0036 and 0037); owner's answers A-282, A-283, A-288 to A-297; plain BRD section 13; F70. Every move is a write with a reason and an `Idempotency-Key` (T-14).

```text
PayDisputeOut  = { id, plan_year, person, element: "bonus" | "merit" | "promotion",
                   status: "raised" | "checked" | "decided" | "escalated" | "closed",
                   is_open /* keeps the element's line out of the payroll file (A-283) */,
                   final: "stands" | "recalculated" | null /* the outcome that stands */,
                   reason, raised_at, checked_by, check_note, checked_at,
                   decided_by, outcome, decision_reason, decided_at, escalate_by,
                   escalation_reason, escalated_at, final_by, final_outcome, final_reason, final_at,
                   allowed_actions: ("check" | "decide" | "decide_escalation" | "escalate")[] }
PayDisputeMine = { plan_year, dispute_days, dispute_by: date | null,
                   can_dispute: element[] /* released letters not yet disputed */,
                   disputes: PayDisputeOut[] }
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/disputes/{plan_year}/mine` | The caller | - | `PayDisputeMine` |
| `POST /pay/disputes/{plan_year}/mine` | The person, about a letter that shows to them, within `pay_dispute_working_days` (10) of the pay release date (A-290) | `{ element, reason }` | `201 PayDisputeMine`; `409 no_letter`, `disputed_already` or `dispute_too_late` |
| `POST /pay/disputes/{plan_year}/mine/{element}/escalate` | The person, within the same working days of the HRBP's decision | `{ reason }` | `PayDisputeMine`; `409 escalation_too_late` |
| `GET /pay/disputes/{plan_year}` | Rewards, the CPO, the HRBP covering the person | - | `{ plan_year, disputes: PayDisputeOut[] }`, newest first, never the caller's own |
| `POST /pay/disputes/{plan_year}/people/{person_ref}/{element}/check` | Rewards, never on their own pay | `{ note }` | `PayDisputeOut` |
| `POST /pay/disputes/{plan_year}/people/{person_ref}/{element}/decide` | The HRBP covering the person (the CPO where none does), after the check (A-291) | `{ outcome: "stands" \| "recalculated", reason }` | `PayDisputeOut`; `409 not_checked` |
| `POST /pay/disputes/{plan_year}/people/{person_ref}/{element}/decide-escalation` | The CPO | `{ outcome, reason }` | `PayDisputeOut` |

| `POST /pay/disputes/{plan_year}/people/{person_ref}/bonus/settle` | Rewards, once the recalculated decision is final | `{ run_no, note }`: a bonus restatement the People Committee approved after the decision | `PayDisputeOut`; `422 no_restatement`, `409 not_recalculated` or `settled_already` |
| `POST /pay/disputes/{plan_year}/people/{person_ref}/{merit\|promotion}/correction` | Rewards, once the recalculated decision is final | `{ reason, promotion_grade?, promotion_percent? }` (the corrected promotion line for a promotion) | `201 PayDisputeOut`; `409 correction_waiting`, `not_in_matrix`, `not_recalculated` |
| `POST /pay/disputes/{plan_year}/people/{person_ref}/{merit\|promotion}/correction/decide` | The CPO | `{ decision: "approved" \| "rejected", reason, overpaid?: "recover" \| "waive" }` (`overpaid` needed when the figure is lower) | `PayDisputeOut`; `422 overpaid_required`, `409 no_correction_waiting` |

- **What it holds.** No figure of its own: the letters show the figures, and a pay dispute keeps no letter back (A-283). A correction's figures (`merit_was_minor`, `merit_minor`, `promotion_was_minor`, `promotion_minor`) go to the person, Rewards and the CPO only; others get `null`.
- **Corrections (A-288, A-293 to A-295).** The engine re-reads the person from the records against the signed-off desk's approved matrix (`asr_increment`, subject `pay_correction`); the manager's change in points carries over within the new limits; nothing is typed. An approved correction is the person's increase from then on: the salary letter shows it with `panel.corrected_on`, the Pay Explainer reads it, and the payroll file pays the difference (a top-up, or a recovery line only on `overpaid: recover`). The signed-off desk never changes. One correction waits at a time; a rejected one leaves the dispute open for another.
- **`PayDisputeOut`** gains `settled_by`, `settled_at`, `settlement_note`, `settled_run_no`, `corrections` and the actions `settle_bonus`, `correct`, `decide_correction`.
- **Open** (`is_open`): raised, checked, escalated, decided with days left to escalate, or recalculated and not yet corrected (A-288). While open, only that element's line waits for a supplementary file (wait reason `pay_dispute`), and the plan year cannot close (`pay_disputes_open` among `/pay/payroll/{plan_year}` blockers), even when the line was filed before the dispute.
- **Notices**: raised (Rewards and the HRBP), checked (the HRBP), decided (the person; Rewards too when recalculated), escalated (the CPO), closed (the person, the HRBP; Rewards when recalculated).
- **`GET /pay`** gains `sees_disputes`.
- **Alex** reads the speaker's own disputes, what they may still dispute, and the disputes they handle, by name (`pay_disputes`); never a figure; every move stays on screen. It also asks the Pay Explainer the speaker's own question (`ask_pay_explainer`, A-296): kept in `pay_query` like a typed one, `channel: voice` in the audit log, counted toward the 30 a day.

### Pay: committee packs (plan R3-5C, built)

Built on 11 Nov 2026 (`app/packs/`, migration 0038); owner's answers A-298 to A-306. Money is an integer in minor units of its currency; percentages are text to one decimal, as the screens show them. The workbook's layout is made up until X-11's templates arrive. A pack's figures are kept as they stood when it was made (A-301): reading or downloading it never works them out again.

```text
PacksOut     = { plan_year, years /* every plan year for a maker, else years with a pack this person reads */,
                 can_make, committees: Committee[] /* whose packs this person reads */,
                 not_ready: [{ check: "scorecards" | "ratings", message }] /* for a maker only */,
                 packs: PackSummary[] /* newest first */ }
Committee    = "board" | "people_committee" | "veon_remco"
PackSummary  = { id, plan_year, committee, committee_words, pack_no, purpose, named /* ELT by name */,
                 made_by, made_at, figures_sha256,
                 statuses: { bonus_pool, ratings, merit_matrix, fairness, cycle, total_compensation:
                             "final" | "not_final" | "missing" } }
PackDetail   = PackSummary & { intact /* the figures still match their SHA-256 */, figures: PackFigures }
PackFigures  = { bonus_pool, ratings, merit_matrix, fairness, cycle, total_compensation }
               /* each { status, words, ... }: the run and pools; the distribution overall and by unit against the
                  curve and ELT ratings (named packs); each budget's approved option and cells, or the options
                  waiting; the four-fifths reports; the cycle's counts (A-303); total compensation by entity and
                  grade band, ELT members by name in named packs (A-304). Field by field: the OpenAPI schema */
```

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /pay/packs/{plan_year}` | Rewards, the CPO, the Group CEO; the People Committee (its own packs) | - | `PacksOut`; `404` for anyone else (Finance included, A-302) |
| `GET /pay/packs/{plan_year}/{pack_id}` | Whoever reads that committee's packs | - | `PackDetail`; a look at a named pack logged once per viewer, pack and page; `404` otherwise |
| `POST /pay/packs/{plan_year}` | Rewards, the CPO (A-302) | `{ committee, purpose /* 1 to 200 characters */ }` | 201, `PackSummary` (no figure is kept with the idempotency key; read the pack for them). The People Committee is told of its packs (`committee_pack_made`). `409 pack_not_ready` once the year's ratings or a published scorecard are not locked (field errors `scorecards`, `ratings`, A-300); `422 purpose_required`, `purpose_too_long`; `404` for a plan year not set up |
| `POST /pay/packs/{plan_year}/{pack_id}/downloads` | Whoever reads that pack | `{ reason /* 1 to 1,000 characters */ }` | 201, `{ download_id, at, file_name }`, logged as an `export` with its pack and reason (section 12); `409 figures_changed` when the figures no longer match their SHA-256 (nothing is downloaded) |
| `GET /pay/packs/downloads/{download_id}` | The person who recorded the download, within 10 minutes | - | The `.xlsx` (`Cover` sheet: committee, plan year, number, who made it and why, the SHA-256, who downloads it, when and why; then one sheet per section), `Cache-Control: no-store`; `410 download_expired`; `409 figures_changed`; `404` for anyone else |

- **Sections and their status.** Each section is taken from the newest final record and says where it stands (`final`; `not_final`, such as a final run waiting for the People Committee; `missing`, such as no final build yet), so a pack may be made before every step is done (A-300).
- **Total compensation** is the pure calculator `total_compensation` v1, stored as a `calculation` with `subject_type` `committee_pack`; it is not pay, so the pay gate does not stop it (A-304). Its `pay_review` says whether the year had a pay review when the pack was made: without one nobody has a grade band yet, and the screen and the workbook read "No pay review yet" rather than "Not in the salary review".
- **`GET /pay`** gains `sees_packs`.
- **Alex** reads where the year's packs stand (`committee_packs`: committee, number, maker, date and each section's status), for the packs the speaker may read; never a figure, a name a pack holds or what it is for; making and downloading stay on screen (A-305).

### VEON Group scorecard (plan R3-1C, built)

Finance loads the year's `VEON_HQ` scorecard from VEON's file (A-169); from then on it is read, checked, locked and restated through the scorecard and result routes above, like any scorecard. It has no JazzWorld unit (`owner_unit_ref` null). Read by the roles that see every scorecard and the Group CFO (A-168); not in the summary; nobody's goals link to it; nobody types it in (`POST /scorecards/{id}/lines` and the rename answer `403`).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /scorecards/veon?plan_year=` | Anyone signed in | - | `{ plan_year, scorecard_id, loads_it, can_load, has_results }`: `scorecard_id` and `has_results` only for those who may read it; `loads_it` for Finance; `can_load` while it has no results and is not locked |
| `GET /scorecards/veon/template?plan_year=` | Finance | - | The blank file (sheet `VEON Group scorecard`: Line, Category, Measure, Unit, Weight %, Better when, Target value, Threshold %, Target %, Stretch %, Year result) |
| `POST /scorecards/veon/upload?plan_year=` | Finance | The file | 201, `{ scorecard_id, name, line_count, results_waiting, replaced }`: the scorecard, published, with its lines; each year result given is a `closed` number for the whole year, waiting for a second Finance person (`results_waiting` notices). A second file replaces the lines while there are no results. `422 weights_not_100`; rows: `invalid_number`, `missing`, `too_long`, `invalid_choice` (better when), `out_of_order` (threshold ≤ target ≤ stretch), `duplicate_row` (line number); `409 veon_has_results`; `409 scorecard_locked` |

### ENABLE history (I-12, built for the P&O pilot)

Built on 2 Nov 2026 (`app/history/`, migration 0026); owner's answers A-218 to A-221. ENABLE's goals, team goals, mid-year and year-end reviews and final ratings of 2024 to 2026, before this system. Read only: there is no write route; the history is loaded by `load-enable-history` on a developer's machine (`docs/domain_model.md`, "ENABLE history"). Words, weights and labels are ENABLE's, as written; EE, ME, NI and U are not expanded (ENABLE's own label is `rating.label`).

| Method and path | Who | Request | Response |
|---|---|---|---|
| `GET /history/me` | Anyone signed in | - | `HistoryPersonOut` for the caller; not logged |
| `GET /history/people/{person_ref}` | Whoever may see the person's goals (P1) or ratings (P3) | - | `HistoryPersonOut` with the sections the caller may see; `404` if neither. Logged once per viewer, person and page (`subject_type` `enable_history`) |

```
HistoryPersonOut = { person, sees_goals, sees_reviews, years: HistoryYearOut[] }   // newest first
HistoryYearOut   = { plan_year, loaded_at, grade, division, department, designation, manager,   // as ENABLE had them
                     goals: HistoryGoalOut[] | null, links_received, links_given: HistoryLinkOut[] | null,   // null: not P1
                     reviews: HistoryReviewOut[] | null, rating: { code, label } | null }                   // null: not P3
HistoryGoalOut   = { id, title, description, excellence, weight /* percent, unchecked */,
                     status: "approved" | "submitted" | "saved" | "rejected" | null,
                     created_on, submitted_on, manager_action_on, manager_comment, due_date, milestones, cascade }
HistoryLinkOut   = { id, title, description, leader, member, member_weight, member_kpi, target_date, added_on, status }
HistoryReviewOut = { id, half: "H1" | "H2", status: "closed" | "submitted_by_employee" | "saved_by_employee" | null,
                     manager, submitted_on, manager_action_on, employee_values_feedback,
                     manager_values_level: "embodies" | "demonstrates" | "compromises" | null, manager_values_label,
                     manager_values_feedback, goals: { title, description, employee_feedback, manager_feedback,
                     manager_level: "over" | "performing" | "somewhat" | "under" | "not_initiated" | null,
                     manager_level_label, goal_id }[], competencies: { competency_set, competency,
                     employee_score, manager_score /* 0 to 8 */ }[] }
```

- **Screens**: "Past years" under the KPIs on My performance (one's own, or `?owner=`) and under a person's rating on Ratings (People); the section's anchor is `#past-years`.
- **Goal Agent**: with no agreed KPIs in the year before, a draft's context is the person's approved ENABLE goals of that year (A-220); the sources then list "Last year's goals".
- **Alex**: the level-1 action `past_years` (A-220, A-221); see `docs/voice_threat_model.md`.
- **Local trial**: `python -m app.platform.stand_in try-enable-history` loads made-up reports for 2025 on the made-up organisation (development only).

## Not in release 1

Events (`kpi.agreed`, `kpi.changed` … `*`) wait for the events decision (T-03). The Teams bot's endpoint is plan 4B (T-09). Scorecard results upload in release 1 is plan 4C, only if U-05 is "yes"; release 2 has it (plan R2-3A, above).

## Sources

Plain English BRD v2.0 (sections 5, 6, 7, 11, 12, 13); Developer BRD v1.3 (sections 4, 5.1, 7, 8, 9, 14.2, 14.4), marked `*`; `domain_model.md`; `architecture.md`; `release_1_roadmap.md`; CLAUDE.md (owner decisions and section 11).
