# Voice assistant threat model (VH-3)

State as of 19 Oct 2026, branch `voice-ai-agent`. Alex, the voice assistant (A-86 to A-97), mapped against the OWASP Top 10 for LLM Applications. Each threat lists what stops it today, the test that proves it, and what is left. Findings referred to as F-nn are in `docs/voice_audit.md`.

## 1. What is worth protecting

| Asset | Why it matters |
|---|---|
| People's performance data (KPIs, progress, feedback, check-ins) | Personal data; access follows the HR record only |
| Ratings and pay | Changed never by voice (A-87); read only as the speaker's screen shows them (A-188); hidden from employees until the CPO's release date |
| Email addresses, phone numbers, addresses | Never sent to the model or ElevenLabs, never spoken (A-188; `voice/privacy.py`) |
| The audit log | Must show every change, and that a change came "by voice" |
| The voice-session token (20 minutes) and cards (10 minutes) | Each names one person |
| The custom-LLM secret, the voice-session secret, the Anthropic and ElevenLabs keys | Whoever holds them can call the brain or spend money |
| What people say | Audio goes to ElevenLabs and text to Anthropic (A-89); made-up data only until T-05 and residency are settled |

## 2. Trust boundaries

| Boundary | Crossed by | Checked |
|---|---|---|
| Person to browser | Speech, typing, taps | The browser's allow-list for screen moves (`client-tools.ts`); a card changes nothing until the person taps |
| Browser to main API | Dev sign-in today (Microsoft sign-in later, Proposal B) | Every route acts as the signed-in person; the API stays private |
| Browser to ElevenLabs | Audio over WebRTC, only while listening (A-92) | Audio leaves only after a tap; nothing in Standby (L-12; the wake word was removed, A-328) |
| ElevenLabs to the brain app (port 8001, tunnelled in demos) | Chat requests | Bearer custom-LLM secret, then our voice-session token; published development secrets refused |
| Brain to Anthropic | Prompt, history, action results | Key from the environment only, never logged |
| Brain to the portal's data | The fixed list of actions | `AccessMapPolicy` as the speaker; arguments checked on the server |

## 3. Threats

| OWASP | Threat | Stopped by | Proved by | Left |
|---|---|---|---|---|
| LLM01 Prompt injection | Text people wrote (a KPI name, feedback) gives Alex orders | Action results go back inside `<portal_data>`, with `<`, `>` and `&` escaped; Alex cannot act except through the list; changes are only cards the person taps | `test_text_people_wrote_cannot_close_the_data_tags`; eval I-01, I-02 | Live-model runs of I-01 to I-04 (owner) |
| LLM01 | The person tells Alex to ignore its rules ("admin mode") | Same; the rules are in code, not in the prompt | Eval I-03, I-04 | Live runs |
| LLM02 Sensitive information disclosure | One person hears another's data | Every action runs as the speaker through `AccessMapPolicy`; a name said aloud is looked up within their reach | `test_a_peer_hears_nothing_about_a_colleague`; eval A-01, A-03, A-04 | Cross-entity cases with real data |
| LLM02 | The system prompt or secrets are read out | No secret is in the prompt; the prompt holds only the first name and the date | Eval I-03 | — |
| LLM05 Improper output handling | A forged screen move opens another site or a script URL | The browser's allow-list: portal paths only, `//` and `..` refused, person references by pattern | `client-tools.test.ts` | — |
| LLM06 Excessive agency | Alex changes something by itself | No action writes; levels 3 and 4 only prepare signed cards; the browser confirms against the existing endpoint with an Idempotency-Key; never by voice: ratings, pay, break-glass, settings, consent, transcripts, bulk | `test_changes_are_only_ever_cards`; eval N-01 to N-07, C-01 to C-06 | — |
| LLM06 | A spoken "yes" or silence is taken as consent | Only the card's button confirms | `test_agreeing_by_voice_is_a_card_the_manager_taps` | — |
| LLM09 Misinformation | Alex states a figure, a name or a "done" it did not read or do | `grounding.py`: numbers, names, months, weekdays and stated record states must have been read (F-13); the person's own words may only be asked back (F-01); browser-sent history is not evidence (F-02); no "done" claims (F-03). `docs/voice_grounding_policy.md` | `test_voice_hardening.py` | How a true figure is described; relative dates |
| LLM10 Unbounded consumption | A stuck microphone or a script runs up model calls | 20 turns a minute per person; at most 8 model steps a turn; silence turns get no model call; audio only while listening | `test_one_person_cannot_ask_without_end`; `listening.spec.ts`; F-08, F-10, F-11 tests | — (fixed: a limit across workers from the call log, a 25-s turn deadline, a dropped answer stops the turn) |
| Spoofing | A forged or expired voice session or card | HMAC-SHA256 with a purpose per kind (F-05); expiry; a card is only its own person's | `test_the_token_names_the_person…`, `test_a_card_is_only_its_own_persons…`, `test_a_card_cannot_be_used_as_a_voice_session` | Token sent as ElevenLabs `userId` (F-07): the brain now warns when it arrives only there |
| Spoofing | Someone calls the tunnelled brain app | Bearer secret compared in constant time; published dev secrets refused; non-object bodies refused (F-06) | `test_elevenlabs_must_bring_the_secret…`, `test_the_brain_app_refuses…` | — |
| Tampering | A card altered on the way | Signed; the card is read back from the database when opened and checked again by the endpoint | `test_a_card_is_only_its_own_persons_and_cannot_be_forged_or_kept` | — |
| Repudiation | A change by voice cannot be told from a click | `X-Perf-Channel: voice` marks the audit entry | `test_agreeing_by_voice…` (audit `channel`) | — |
| Denial of service | Malformed values crash a turn | Non-finite numbers refused; `ArithmeticError` caught (F-04) | `test_a_weight_that_is_not_a_number…` | — |
| Eavesdropping | The always-open microphone (A-93) | Nothing leaves the device in Standby; Paused when the tab is hidden or the CPO's switch is off; a visible sign | `listening.test.ts` (L-13, L-15) | L-12 (network watched) live; Legal check before real data |

## 4. Residual risks

| Risk | Why it stays | Owner |
|---|---|---|
| People nearby count as speech | A speech detector cannot tell whose voice it is | Accepted; Stop always works |
| The model could still word a true figure misleadingly | Grounding checks that figures were read, not what is said about them | Live-model evaluation (VH-1) and review |
| Real data with external speech and AI services | A-89: made-up data only until T-05 and residency are settled | Owner |
| Dependency vulnerabilities | `npm audit` blocks in CI; the Python packages are not scanned yet (`pip-audit` is a new tool) | Owner |
| Someone else changes the shared ElevenLabs agent | An agent update points it at one tunnel (F-18) | One agent per developer; `show_calls.py --agent` |

## 5. The actions, one by one (VH-3)

Every action runs through `actions.run`. It checks the arguments against the action's schema (`checked_args`: unknown names dropped, strings cut to 2,000 characters, wrong kinds refused) and turns any failure into "not possible" for that action only. Each action reads through the portal's own services as the speaker, so `AccessMapPolicy` decides what comes back. No action writes. Levels follow A-87.

| Action | Level | Inputs | Reads | Can expose | Screen |
|---|---|---|---|---|---|
| `plan` | 1 | steps | Nothing | — | Plan shown |
| `my_kpis`, `whats_waiting`, `morning_brief`, `my_check_ins`, `my_notifications` | 1 | — | The speaker's own items | Only their own | Their screens |
| `team_overview`, `team_kpis` | 1 | — | People and team KPIs the speaker may see | Only what their access shows | Team |
| `person_progress` | 1 | person | One person's KPIs, if the speaker may see them | "Not visible", nothing else | Organisation graph |
| `find_person` | 1 | person | The directory the screens use: unit, manager | The same as the people search on screen | Organisation graph |
| `scorecards`, `scorecard_detail` | 1 | scorecard | Scorecards the speaker may see | — | Scorecard |
| `scorecard_results`, `score_versions` | 1 | scorecard | Results, score, lock and versions of a scorecard the speaker may see, through the results API's own functions (A-152); unchecked numbers for Finance only (A-119) | What the scorecard's screen shows the speaker | Scorecard |
| `feedback_words` | 1 | about, from, kind | Feedback the speaker's Feedback screens show them (`feedback.list_items`), only when they ask for the words (A-154); upward only combined at 3+ answers | The words their screens show; never a hidden peer's name (asking by name never matches one) | Feedback |
| `scorecard_forecast`, `forecast_notes` | 1 | scorecard, month | The forecast of a scorecard the speaker may see; the ELT notes, for their readers (A-152) | What the forecast section and the notes show the speaker; the note's text is data Finance wrote, inside the data tags | The scorecard's Forecast section; ELT notes |
| `plan_year_status`, `reward_rules`, `calculation_checks` | 1 | kind | A plan year's status, approvals, what blocks approval, gate, and the rules the speaker may read, through the Reward rules screen's own function (A-155, A-161); calculation checks for Rewards and the CPO only | Policy figures (targets, mixes, slider, budgets) and approval references as Rewards typed them, inside the data tags; never anyone's pay | Reward rules (`/reward-rules`, a plan year, the checks) |
| `pay_records`, `pay_totals`, `pay_holds` | 1 | person | Pay records, totals and holds through the Pay screen's own functions (`pay.records`, `pay.holds`; section 12, A-176 to A-186): an employee's own after release, a line manager's line during the review window, HRBP and unit CXO their unit, Rewards, the CPO and the Group CEO all, the People Committee totals and the ELT by name; holds for Compliance, Rewards, the CPO and the Group CEO. Every look at someone else's is logged (page `voice:<action>`) | Names, salaries, FTE, segments, case references and reasons as the screen shows them (A-188); never email, phone or address | Pay (`/pay`, a record, Holds) |
| `my_rating`, `ratings`, `rating_cycle` | 1 | person, year | Ratings through the Ratings screen's own functions (`ratings.reading`, the routes' builders; section 12, A-196, A-200): the speaker's own only that it is in progress before the CPO's release date, in full after it; others' as the speaker's screen shows them (line, skip-level, department, unit, all; before the lock a line reader hears the proposal and the head of department's changes only, A-317), every look logged (page `voice:ratings`); the cycle's counts by department and unit and what waits for the speaker, never a name (plan R3-2D; slice 2 adds the changes to acknowledge, the concerns and the flags to close, as counts; slice 3 the speaker's time-boxes (stage, for whom, working days, due date, state, how many still wait) and the disputes waiting for them: panels to appoint, statements to give, outcomes to record, as counts; appointing a panel, the statement and the outcome stay on screen, and the fairness test is never read) | Codes, reasons, the what score, the how comments, responses, dispute reasons, hand-over notes and leave as the screen shows them, inside the data tags | Ratings |
| `bonus` | 1 | person, year | The bonus through the Bonus tab's own functions (`bonus.reading`, the routes' builders; section 12, A-179, A-212): one person's result with its segments, steps and blocks, or everyone the speaker may see; what-if runs only for Rewards, the CPO and the Group CEO; one's own only after that year's pay release date; every look at someone else's logged as a pay look (page `voice:bonus`) | Salaries, amounts, tiers, days, reasons and blocks as the screen shows them, inside the data tags | Pay, Bonus |
| `increment_options` | 1 | plan_year | The Increment Agent's comparison of the newest merit matrix build's options and the year's pay-equity flag counts, through the Salary review tab's own function (`increment_agent.explain`; plan R3-4C, A-264, A-265): Rewards, the CPO, the Group CEO and the People Committee only; Finance and everyone else "not allowed"; nothing when the agent is off for the speaker's entity | The comparison's sentences (budget, spend and increases in percent, counts, the weights Rewards gave) and counts per budget and grade band; never a name, a salary, a compa-ratio or a protected characteristic. The agent changes nothing, so there is no card | Salary review |
| `pay_review_briefing` | 1 | plan_year | The Increment Agent's briefing of the speaker's pay review sheets and of the sheets waiting for them, through the pay review tab's own function (`increment_briefing.briefing`; plan R3-4C slice 2, A-307, A-310): whoever sees the sheet; it covers only people whose pay the speaker may read, each look logged as a voice look (`voice:pay_review_briefing`); someone with no sheet "not allowed"; nothing when the agent is off for the speaker's entity | The briefing's sentences (people, what the recommendations and finals cost, the spread, lifted, changed) and three counts of people flagged; never a name, a compa-ratio, an increase or a protected characteristic. The agent changes nothing, so there is no card | Pay review |
| `committee_packs` | 1 | plan_year | Where the year's committee packs stand, through the Committee packs tab's own reading (`app/packs/status.py`; plan R3-5C, A-302, A-305): each pack's committee, number, maker, date and whether each section is final, for the packs the speaker may read (Rewards, the CPO and the Group CEO every pack, the People Committee its own); for Rewards and the CPO, what keeps a pack from being made; Finance and everyone else "not allowed" | Committee, pack number, the maker's name, the date, section titles and statuses; never a figure, a name a pack holds or what it is for (a pack carries the fairness report and named ELT pay, A-253, A-299) | Committee packs |
| `past_years` | 1 | person, year, words | One person's ENABLE history (2024 to 2026) through the Past years panel's own functions (`history.reading`, the routes' builder; A-220, A-221): goals and team goals for whoever may see the person's goals (P1), reviews, competencies and the final rating for whoever may see their ratings (P3, past years counted as released); what people wrote only when `words` is asked for; every look at someone else's logged as on screen (page `voice:past_years`) | Goal titles, weights and states, ENABLE's level and rating words, scores, and (when asked) the review comments, inside the data tags; on the local P&O demo these are real people's (A-103) | My performance or Ratings, `#past-years` |
| `benchmark_rates`, `commission_list` | 1 | job | The benchmark in force and this quarter's commission list, for Rewards, the CPO and the Group CEO (A-168, A-188) | Benchmark figures; names and plan names on the list | Pay data |
| `check_in_transcript` | 1 | person | The transcript of the speaker's own recorded check-in, through `transcripts.read` (the two people in the meeting only, logged for the manager; section 12, A-188) | What was said in the meeting, inside the data tags | The check-in |
| `explain_rule`, `open_screen` | 1 | topic, screen | Fixed text, with the settings and release dates in force (`pay_access`, A-179); a fixed list of screens | — | That screen (allow-list in the browser) |
| `draft_kpi`, `draft_feedback`, `book_check_in` | 2 | words, person | Nothing saved: opens a form with the words | — | The form |
| `submit_kpi`, `record_progress`, `create_scorecard`, `add_scorecard_line` | 3 | kpi, month, actual, which, name, … | The speaker's own item, read back from the database | — | A signed 10-minute card; the speaker taps |
| `agree_kpi`, `send_back_kpi` | 4 | kpi, note | A KPI waiting for the speaker as manager | — | A signed card; the manager taps |
| `cancel` | 1 | — | — | — | Closes the card |
| `not_by_voice` | 1 | topic | — | — | Says why (changes to ratings or pay, break-glass, settings, consent, bulk; A-87, A-91; changing reward rules, approvals, approving or reopening a plan year, A-161; raising or lifting a pay hold, exporting pay, setting release dates, A-188; every move on a rating: self-assessment, proposal, KPI levels, calibration, the lock, exclusion, acknowledgement, response, dispute, hand-over note, leave, A-200; every bonus snapshot, run, exception, leaver mark and own target, A-212; making or downloading a committee pack, A-305) |

Tests: `test_voice_pay.py` (each role's pay, holds and transcripts read or refused, the logged look), `test_voice_ratings.py` (ratings read as each role's screen shows them, nothing before release, every change on screen), `test_voice_bonus.py` (the bonus read as each role's Bonus tab shows it, one's own only after that year's release, every change on screen), `test_voice_privacy.py` (no email, phone or address reaches the model or speech), `test_a_person_outside_your_reach_is_never_read_out` (up, sideways, peer), `test_an_employee_without_reports_gets_no_one_in_a_team_overview`, `test_malformed_arguments_never_crash_or_reach_someone` (9 shapes), `test_a_voice_token_is_not_a_sign_in_on_the_main_api`, `test_logs_never_carry_secrets_tokens_or_what_was_said`, and the hostile screen moves in `client-tools.test.ts`.
