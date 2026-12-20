# Alex: more of the portal by voice (A-115)

State as of 21 Oct 2026. Owner's request, 21 Oct 2026: widen what Alex, the voice assistant, can do, keeping every safety rule (CLAUDE.md section 4, "Voice assistant"). Decision: `docs/open_items.md` A-115.

## What does not change

- Alex acts only as the signed-in person, through `AccessMapPolicy`, exactly as a click would.
- Nothing is saved by voice. Every change is a signed card (`backend/app/voice/proposals.py`) that the person taps; the browser then calls the portal's existing endpoint, which checks access and the workflow again. A spoken "yes" confirms nothing.
- Never by voice: ratings, pay, break-glass, settings and AI switches, consent to record, transcripts, bulk (`NEVER` in `backend/app/voice/actions.py`).
- Feedback text and transcripts are never read out; feedback given by voice is the person's own words, shown back on the card. (Feedback words: read when asked since A-154, 26 Oct 2026; transcripts still never.)
- Every spoken sentence passes the grounding check (`backend/app/voice/grounding.py`).

## Tier 1: more to read

| Action | What it reads | Through |
|---|---|---|
| `kpi_detail` | One KPI: its values, monthly progress, versions (mid-year changes), what may be done next, and why an own draft cannot be submitted yet | `kpis.list_for`, `progress_rows`, `allowed_actions`, `check_submittable` |
| `check_in_detail` | The next or latest check-in, with one person or anyone: when, state, mode, the agenda, the summary's agreed actions and confirm-by date (never its text) | `check_ins.list_for`, `agenda`, `latest_summary`, `confirm_by` |
| `my_feedback` | Feedback about the speaker this plan year: counts by kind, who and when (a hidden peer stays hidden); requests they made and who has not answered; upward answers for a manager (count only) | `feedback.list_items`, `requests_for`, `upward_view` |
| `team_attention` | Who in the speaker's view needs attention: off track, at risk, no progress last month, waiting for agreement, no check-in this quarter, no KPIs; no 25-person cap | `views.team_list`, `progress.latest_row` |
| `oversight` | Break-glass requests waiting (CPO: all; requester: their own) and last month's AI acceptance figures, each only where the policy allows | `break_glass.list_for`, `acceptance.report` |
| `pay_data_status` | Plan R3-1C (A-173): for Rewards, the CPO and the Group CEO, which benchmark version and commission list are in force, the survey date and its age, what waits for a check, whether the year's VEON Group scorecard is loaded. Dates and counts only, never salary figures or names; loading and checking go to `not_by_voice` (`pay_data_files`), which opens Pay data | `paydata.service.status`, `scorecards.veon` |

## Tier 2: cards for changes that were screen-only

| Action | Card | Endpoint | Level |
|---|---|---|---|
| `ask_feedback` | Ask up to 5 people for feedback on a KPI | `POST /perf/feedback-requests` | 3 |
| `send_feedback` | Give feedback; the Feedback Agent's tone check runs first and its findings are spoken; the card carries the words chosen | `POST /perf/feedback` | 4 |
| `check_in_times` (read) + `book_check_in` with a time | The Feedback Agent suggests times; booking one is a card | `POST /perf/check-ins/slots`'s service, then `POST /perf/check-ins` | 4 |
| `reschedule_check_in` | Move a check-in the speaker organises | `POST /perf/check-ins/{id}/reschedule` | 4 |
| `confirm_check_in_summary` | The employee confirms a summary, with an optional comment | `POST /perf/check-ins/{id}/confirm` | 3 |
| `change_kpi` | A draft: edit its target, threshold, stretch, weight or due date. An active KPI: propose a mid-year change, with a reason | `PATCH /perf/kpis/{id}` or `POST /perf/kpis/{id}/changes` | 3 |
| `give_team_kpi` | Give a team KPI the speaker created to one person | `POST /perf/team-kpis/{id}/give` | 4 |
| `publish_scorecard` | Publish a draft scorecard the speaker enters (weights must total 100%) | `POST /scorecards/{id}/publish` | 3 |
| `mark_notification_read` | Mark one notification read | `POST /notifications/{id}/read` | 3 |

The card's request body may now hold lists and objects, and a card may use PATCH (`CardRequestOut`, `web/src/lib/api/server.ts`). The browser's own list of endpoints a card may call, with their methods, is `web/src/lib/voice/card-paths.ts` (used by `confirmVoiceCard` in `web/src/app/(app)/voice-actions.ts`). A feedback card whose tone check has suggestions when it is tapped sends nothing and says so.

## Tier 3: a smoother conversation

- `review_waiting`: go through the KPIs waiting for the speaker's agreement one at a time ("next"), each with its read-out and an Agree card; one item per card, never in bulk.
- `not_by_voice` opens the exact page when it can: the named KPI, or Settings for the CPO. The browser may open `/settings` and a check-in's page.
- A second model for hard turns: `PERF_VOICE_PLAN_MODEL` (empty by default, so nothing changes). When set, steps after a `plan` call and repairs use it (A-90 and A-112 keep the default).

## Tests

`backend/tests/test_voice_capabilities.py`: each new read as different roles (allowed, refused, nothing to show), each card built and then confirmed through the real endpoint as the person, a card refused where the person could not click it, and the planning-model switch. Web: `card-paths.test.ts` (each allowed endpoint and method; never-by-voice endpoints refused) and `client-tools.test.ts` (Settings, a check-in's page, a card's list page; a path the browser would rewrite is refused). Evaluation with Claude: scenarios X-01 to X-08 in `backend/tests/voice_eval/scenarios.json`, among them instructions hidden inside feedback words and agreeing everything at once.

## State, 21 Oct 2026

Built and tested: backend 1,169 passed (1 skipped by design), web unit 237 passed, typecheck and lint clean. Not yet run: the browser tests (`e2e/voice.spec.ts`) and the evaluation with Claude.
