# Voice assistant audit (VH-0)

State as of 19 Oct 2026, branch `voice-ai-agent` at commit e787876 plus the working changes of the hardening plan (`docs/voice_hardening_plan.md`). Read-only audit of Alex, the voice assistant (A-86 to A-97). Every confirmed finding has a test in `backend/tests/test_voice_hardening.py` that failed before its fix and passes now.

How to read the severities:

| Severity | Meaning here |
|---|---|
| High | Alex could tell a person something false that sounds checked, or act outside the rules |
| Medium | A wrong or broken turn, a weaker check than intended, or a gap that matters at scale |
| Low | Defence in depth; no harm found on its own |

---

## 1. Baseline test run (19 Oct 2026, before any change)

| Suite | Result |
|---|---|
| Backend (`pytest`) | 948 passed |
| Web unit (`vitest`) | 210 passed |
| Web build | Passed |
| Browser (`playwright`, desktop and phone) | See section 7 |

After the fixes in section 4: backend 976 passed (948 + 28 new); `ruff check` and `ruff format --check` clean.

After all the work in section 5 (19 Oct 2026, evening; example settings only, no real keys): backend **1,051 passed**, 1 skipped (the live evaluation); web unit **222 passed**; lint, types, format and build clean; browser (desktop and phone) **173 passed, 10 skipped by design, 1 failed**: `scorecards.spec.ts` "the weight limits in force are the backend's" timed out waiting for a checkbox, the timeout already recorded in CLAUDE.md, and passed on the re-run (6 of 6).

---

## 2. How a spoken question travels

| Step | Where | What happens | Trust |
|---|---|---|---|
| 1 | Browser, `voice-panel.tsx` | The mic is muted until Talk; the ElevenLabs SDK (`@elevenlabs/react` 1.16.0) streams audio over WebRTC | The person's own device |
| 2 | ElevenLabs Agents | Speech to text, end of turn, interruptions, Guardrails (focus, prompt injection, content) | Outside service (A-89) |
| 3 | `backend/app/voice/llm_app.py` (port 8001, the only tunnelled app) | Checks the custom-LLM Bearer secret and our voice-session token; refuses silence turns; rate limit | Boundary: the internet |
| 4 | `brain.py` | CPO off switch; up to 8 model steps; actions run as the person; every sentence checked before it is spoken; the turn logged in `agent_call` | Our backend |
| 5 | `agents/voice_providers.py` | Claude Haiku 5.5 through the Messages API, or the written-rules stand-in | Outside service (Anthropic) |
| 6 | `actions.py`, `proposals.py` | The fixed list of actions through `AccessMapPolicy`; changes only as signed 10-minute cards | Our backend |
| 7 | `grounding.py` | Numbers and names must have been read; no "done" claims | Our backend |
| 8 | ElevenLabs | Speaks the checked text (Flash v2, A-99) | Outside service |
| 9 | Browser, `client-tools.ts`, `confirm-card.tsx` | Screen moves through the browser's allow-list; a card re-read from the API and confirmed with an Idempotency-Key | The person's own device |

The text path (`POST /api/v1/voice/turn`) skips steps 2, 3 and 8. The browser sends the history itself.

---

## 3. Inventory

| Piece | Version or value | Source |
|---|---|---|
| ElevenLabs web SDK | `@elevenlabs/react` 1.16.0 | `web/package.json` |
| Anthropic SDK | `anthropic==1.11.*` | `backend/pyproject.toml` |
| Brain model | `claude-haiku-5-5`, thinking off, effort low, `max_tokens` 600 | `config.voice_model`, `voice_providers.py` |
| Voice model | `eleven_flash_v2` (A-99) | `scripts/voice/create_agent.py` |
| Model timeout and retries | 20 s, 1 retry, per step | `config.voice_timeout_s`, `voice_providers.py` |
| Steps per turn, turns kept, characters per message | 8, 24, 2,000 | `brain.py` |
| Rate limit | 20 turns a minute per person, per process | `limits.py` |
| Voice-session token | HMAC-SHA256, 20 minutes | `session.py` |
| Card | HMAC-SHA256, 10 minutes | `proposals.py` |
| ElevenLabs turn timeout | 30 s | `create_agent.py` |
| Settings | `PERF_VOICE_PROVIDER`, `PERF_VOICE_MODEL`, `PERF_VOICE_TIMEOUT_S`, `PERF_VOICE_SESSION_SECRET`, `PERF_VOICE_LLM_SECRET`, `PERF_ELEVENLABS_API_KEY`, `PERF_ELEVENLABS_AGENT_ID`, `ANTHROPIC_API_KEY` | `config.py` |
| Endpoints | `POST /voice/sessions`, `/voice/turn`, `/voice/proposals/open`; brain app `POST /*/chat/completions` | `routes.py`, `llm_app.py` |

---

## 4. Confirmed findings, fixed

| ID | Severity | Finding | Evidence before the fix | Fix | Test |
|---|---|---|---|---|---|
| F-01 | **High** | What the person said counted as evidence. "Is my KPI at 90%?" could come back as "Yes, your KPI is at 90% of target", and "Is Hamza Iqbal behind?" as "Hamza Iqbal is behind", with no action read | `brain.converse` added every message to `Grounds`; the scripted answer was spoken with `result="answered"` | `Grounds.heard()` keeps the person's words apart: their numbers and names may be asked back in a question ("Did you say 315?"), never stated | `test_a_number_the_person_said_is_not_stated_back_as_fact`, `…_may_be_asked_back`, `test_a_name_the_person_said_…`, `test_a_figure_read_this_turn_…` |
| F-02 | **High** (text path) | Earlier "assistant" lines from the browser counted as read. A typed request could carry a made-up assistant line ("Your bonus is 4,800,000 PKR") that Alex then repeated as checked | `POST /voice/turn` with a forged history spoke it | `converse(trusted_history=…)`: only the ElevenLabs path, behind the custom-LLM secret, vouches for earlier lines; the browser's are the person's words | `test_a_forged_assistant_line_in_the_text_path_is_not_evidence`, `test_earlier_lines_from_elevenlabs_count_as_read` |
| F-03 | **High** | Nothing stopped "I have submitted it for you", "That's recorded" or "The scorecard has been created", though Alex never makes a change (cards only) | Five of six such sentences were spoken | `grounding.claims_done()`: a sentence claiming a change is withheld. If a card is on screen, Alex says "The card is ready for you to confirm; nothing changes until you tap it" instead, and the card still shows | `test_it_never_says_a_change_is_done` (6 cases), `test_saying_what_a_card_does_…` (4 cases), `test_a_card_called_done_is_corrected_…` |
| F-04 | Medium | "NaN", "Infinity" and "sNaN" parse as decimals. A weight of "NaN" crashed the turn (`decimal.InvalidOperation` escaped `actions.run`: a 500 on the text path, "something went wrong" by voice); progress of "NaN" reached a card that read "NaN merchants" (the save endpoint itself refuses it: 422 `finite_number`) | Tests showed the crash and the card | Non-finite values refused on cards; `actions.run` also catches `ArithmeticError` | `test_a_weight_that_is_not_a_number_…`, `test_progress_that_is_not_a_number_…` (4 cases) |
| F-05 | Low | Cards and voice sessions were signed the same way with the same secret, so a card (which carries `p` and `e`) passed as a 10-minute voice session for the same person | `verify(card)` returned the speaker | Each signature carries its purpose (`voice-session.` / `voice-card.`) | `test_a_card_cannot_be_used_as_a_voice_session`, `test_a_voice_session_cannot_be_used_as_a_card` |
| F-06 | Low | The brain app answered 500 to a body that was not a JSON object (behind the Bearer secret) | `[]`, `"text"`, broken JSON and `null` gave 500 | 400 "Not a chat request" | `test_the_brain_app_refuses_a_body_that_is_not_a_request` (4 cases) |

Effect of F-02's fix on the text path: Alex no longer repeats an earlier figure without reading it again. It calls the action again, which is the intended behaviour.

---

## 5. Fixed later the same day, and found in the live run

The rest of the plan's code work (VH-3 to VH-8) and the owner's first live run (19 Oct 2026) on their own keys. Tests in `test_voice_hardening.py` unless named.

| ID | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| F-08 | Medium (at scale) | The rate limit counted per process | Also counts the person's voice turns in `agent_call`, which every worker writes (`limits.py`) | `test_the_limit_counts_turns_logged_by_every_worker` |
| F-09 | Medium | Screen moves of an old answer still played after an interruption | A turn counter drops stale moves (`voice-panel.tsx`) | Browser, `voice.spec.ts` |
| F-10 | Medium | The brain worked on after ElevenLabs dropped a request | The stream watches for the hang-up and tells the turn to stop: no more model calls, actions, words or screen moves | `test_a_dropped_answer_tells_the_brain_to_stop` (`test_voice.py`), `test_an_interrupted_turn_stops_and_moves_no_screen` |
| F-11 | Medium | No overall time limit per turn | 25 s per turn (`PERF_VOICE_TURN_DEADLINE_S`); past it Alex says so and stops | `test_a_turn_past_its_deadline_says_so_and_stops` |
| F-12 | Medium | Only total time and tokens were logged per turn | `agent_call.detail` (migration 0015): time to first words, model steps, action names, withheld reason, interrupted, too slow, an opaque session id; never what was said. Report: `scripts/voice/turn_report.py` | `test_the_log_row_says_how_the_turn_went_and_not_what_was_said` |
| F-13 | Medium | Dates and states were not checked | Months, weekdays and stated record states must have been read (`docs/voice_grounding_policy.md`) | `test_a_date_or_state_it_did_not_read_is_not_spoken` (5 cases) and 6 cases that must still pass |
| F-15 | High (live) | ElevenLabs refuses Flash v2.5 for an English agent, so every agent update failed and the agent kept an old tunnel | Flash v2 by default (A-99) | Live run |
| F-16 | Medium (live) | After a silence ElevenLabs sends "..." as the person's turn; Alex answered it ("I'm still here") again and again | A turn without words gets silence and no model call | `test_a_turn_without_words_is_silence_too` (4 cases, `test_voice.py`) |
| F-17 | Low (live) | Alex said it had no name | The brain's prompt names it | `test_alex_knows_its_name` (`test_voice.py`) |
| F-18 | High (live, process) | Two developers updated the same ElevenLabs agent; each update pointed it at one person's tunnel, so the other's calls failed against a brain with other secrets | One agent per developer (`CONTRIBUTING.md`); `show_calls.py --agent` shows where an agent points | Live run |
| F-19 | Medium | A card confirm that timed out said "Nothing changed", which could be false, and hid the button | An unsure answer keeps the button and says a second tap is safe (the Idempotency-Key) | Code review; no browser test yet |
| — | — | One action failing in an unexpected way failed the whole turn | Any non-database error in an action is "not possible" for that action only | `test_one_failing_action_is_not_a_failed_turn` |

Still open:

| ID | Severity | Finding | Next |
|---|---|---|---|
| F-07 | Low | The voice-session token is also sent as ElevenLabs' `userId`, which ElevenLabs keeps | The brain now logs a warning whenever the token arrives only in `user_id`. When live calls show none, the browser sends an opaque id instead |
| F-14 | — | No test with real recorded speech, accents or the real model in CI | Owner's live checks (`docs/voice_test_plan.md`); recorded audio after D-9 |
| F-20 | Medium (live) | The microphone hears Alex through laptop speakers, and ElevenLabs takes it as the person's words | Headphones for now; depends on the browser's echo cancellation and D-5 (cutting in by voice) |

---

## 6. Checked and found sound

- **Acting as the person:** every action runs through `AccessMapPolicy` as the speaker; a peer hears nothing about a colleague (existing test).
- **Server-side argument checks:** `actions.checked_args` drops unknown arguments and choices not offered, cuts text to 2,000 characters, and refuses values of the wrong kind.
- **Untrusted text:** tool results go back inside `<portal_data>`, and `inert()` escapes `<`, `>` and `&`, so text people wrote cannot close the tags (existing test).
- **Cards:**
  - read back from the database, never the model's words;
  - re-checked on open (`/voice/proposals/open`);
  - confirmed by the browser against the portal's own endpoint, with an Idempotency-Key derived from the card, so a double tap changes nothing twice;
  - the endpoint checks access and the workflow again.
- **Browser allow-list** (`client-tools.ts`):
  - only portal paths are allowed;
  - `//`, `..` and other origins are refused;
  - person references are matched against a pattern;
  - at most 6 moves are taken.
- **Secrets:** `check_safe_to_start` refuses published development secrets outside a developer's machine; the brain app refuses them on every request; error logs carry only the error type, never the person's words.
- **Silence turns** get silence and no model call; the plan year from outside is bounded to 2020–2100.

---

## 7. Browser suite

Run on 19 Oct 2026 on desktop and phone with the local database: **160 passed, 7 failed, 3 skipped** (skipped by design). The failures, none from the voice hardening changes:

| Test | Projects | Cause | Fix | After |
|---|---|---|---|---|
| `voice.spec.ts`: agreeing a KPI by voice; starting a scorecard by voice | desktop, phone | The card had two live status regions (an announcement and the visible "done" line), so a screen reader heard "done" twice and the test could not tell them apart | One live region per card carries every announcement; the visible lines are not announced again (`confirm-card.tsx`) | Pass |
| `kpis.spec.ts`: a KPI from draft to active | desktop, phone | "Sent back" matched both the state badge and the phone-only "Sent back · 20%" line added by the UI overhaul | The test asks for the exact text | Pass |
| `scorecards.spec.ts`: weight limits | desktop | The click timeout already recorded in CLAUDE.md | None | Passed on the re-run |

Re-run of `voice`, `kpis` and `scorecards` specs after the fixes: 36 passed (desktop and phone).

---

## 8. What this audit could not check

| Unknown | Why | Who |
|---|---|---|
| Whether `customLlmExtraBody` and the `portal_ui` client tool reach the brain in a live call | Needs the owner's ElevenLabs and Anthropic keys (CLAUDE.md section 10) | Owner, live run |
| ElevenLabs' turn-taking settings and how it bills an idle connected call | Their documentation and account | VH-2 spike |
| What `@elevenlabs/react` 1.16.0 allows: a custom input stream, buffered audio, tentative transcripts | To read in `node_modules` | VH-2 spike |
| Real latency (end of speech to first audio) and cost per session | Live only | Owner, VH-9 |
| Speech recognition of Pakistani English names and numbers | Needs recorded audio (D-9) | VH-5 |
| Dependency vulnerabilities | `npm audit` / `pip-audit` send the package list to an outside service; to run in CI | VH-3, VH-10 |
