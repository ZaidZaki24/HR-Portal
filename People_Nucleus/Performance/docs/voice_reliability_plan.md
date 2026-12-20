# Voice assistant reliability plan

State as of 21 Oct 2026, branch `voice-ai-agent`. Why Alex made things up, contradicted itself and gave broken answers during the owner's live test on 21 Oct 2026, and the plan to fix it. Investigation only: no code has been changed. Follows `docs/voice_hardening_plan.md` (VH-0 to VH-11), which made Alex safe; this plan makes her reliable.

## Progress (21 Oct 2026)

Owner's answers: VR-D1 as A-109 (the full transcript, only while the call lasts), VR-D3 as A-110 (calls end at 19 minutes), VR-D4 and VR-D5 as A-111, VR-D2 as A-112 (built as suggested, to confirm on the live numbers).

| Phase | State | Evidence |
|---|---|---|
| VR-0 Evidence and baseline | **Code done**: each turn's log row adds the prompt version, the model's stop reasons, cache reads, history length, turns restored, repairs and their reasons, cut-offs (never what was said). **Owner's part open**: label the 21 Oct turns from `show_calls.py`; the live baseline | `brain.py`, `scripts/voice/turn_report.py` (repaired, memory, cut off); `test_the_log_says_what_the_reliability_work_needs` |
| VR-1 Continuity | **Done** (A-109, deviates from the suggested replay: the owner chose the live transcript). `voice_conversation` (migration 0017), `app/voice/conversation.py`; both paths; deleted on panel close, new session, expiry (job every 5 minutes) | P1 reversed: `test_the_next_turn_sees_what_the_last_one_read`, `test_elevenlabs_history_gets_its_reads_back`, `test_it_never_disowns_what_it_read` |
| VR-2 Grounding and repair | **Done**: evidence is action results only; field-bound numbers; listed names; words as numbers; state synonyms; nothing read, no facts; self-denial; one repair; a true fallback; cut-off answers | P2 to P10 reversed in `test_voice_reliability.py`; `docs/voice_grounding_policy.md` |
| VR-3 Pipeline | **Done**: repeated requests join their turn (in one process; across workers they still run twice, logged); the holding phrase as soon as an action is asked for; echo filter; a spoken line for an expired session; clean history; a year on the reading actions and the years with goals when one is empty; `manager_goals` renamed; the conversation cached up to the new words. **Owner**: run `create_agent.py --agent-id` once for the 19-minute limit | `test_voice_reliability.py` |
| VR-4 Model and prompt | **Settings and prompt done**; defaults unchanged (A-112). **Open**: the live comparison | `PERF_VOICE_THINKING`, `PERF_VOICE_EFFORT`, `PERF_VOICE_MAX_TOKENS`; `brain.PROMPT_VERSION` |
| VR-5 Tests | **Done in CI**: 34 reliability tests (36 cases); scenario set version 2 (49 scenarios, each in one voice session, "never disowns" as an invariant, pass^k in the report). **Open**: the live run, the browser suite after a stack restart | `test_voice_reliability.py`, `voice_eval/scenarios.json`, `voice_eval_harness.py` |

Test results (21 Oct 2026, example settings only, no real keys): backend **1,134 passed**, 1 skipped (the live evaluation); web unit **233 passed**; types and lint clean. Not run: the browser suite (the demo stack holds port 8000).

## 1. Summary

The reported failure ("I didn't get them from the portal. I made them up.", straight after Alex had read the goals correctly) is not a model quirk or a prompt typo. It follows directly from the design:

1. **Alex forgets what it read between turns (confirmed).** Each turn the brain gets the conversation back from ElevenLabs as plain text. Every action call and every action result from earlier turns is gone. On the next turn the model sees its own earlier answer with no evidence behind it, while its system prompt says facts may come *only* from action results. Asked "where did you get those?", the honest-looking conclusion is "I made them up".
2. **The grounding check lets real hallucinations through and blocks true answers (confirmed).** It checks a bag of numbers, full names, months and state words. It does not check names of goals, KPIs or scorecards, numbers written as words, which record a number belongs to, or answers given with no action at all. It also withholds true sentences that use a natural synonym ("agreed" for "active"), then says "Let me show you that on screen instead" even when nothing moves on screen.
3. **The pipeline adds noise (likely, from the live log).** ElevenLabs retries the custom LLM at least 3 times on a slow, failed or empty answer, so one question can run as two or three parallel turns that may answer differently. Alex hears itself through laptop speakers (F-20). The voice token expires after 20 minutes but a call may last 30. The model runs at its least deliberate setting (Haiku 5.5, thinking off, effort low).

The test suite is green (144 passed on 21 Oct 2026) because none of this is tested: the evaluation goes through the text path only, its longest conversation is two turns, and the real model never runs in CI.

**Recommendation:** keep the current architecture (one bounded tool loop in `brain.py` behind ElevenLabs). Do not migrate to LangGraph. Fix the cause in five phases: give the brain back what it read on earlier turns (server-side, without storing what was said), bind every spoken claim to the record it came from, add a repair step instead of a dead-end fallback, harden the pipeline (retries, echo, token lifetime, history hygiene), then tune the model and prompt against a much larger multi-turn evaluation.

---

## 2. Evidence

### 2.1 The live test (call log, 21 Oct 2026, 10:35 to 10:45 Pakistan time)

Read from `agent_call` in `perf_demo` (what each turn did; never what was said). One speaker, three voice sessions, 25 turns, all `claude-haiku-5-5`.

| Session | Turns | What the log shows |
|---|---|---|
| A (10:35 to 10:37) | 10 | 3 of the first 4 turns withheld for "a number that is not in what it read" (team questions). Turns 6, 7 and 8 arrived within 2 seconds, each ran `open_screen` and each was interrupted. 5 of 10 interrupted. |
| B (10:38 to 10:39) | 8 | 7 turns in a row with **no action at all** and the same small input (85 tokens): answers with nothing read. Two pairs arrived in the same second (12 and 13; 15 and 16), both answered. Then one turn with `plan`, `scorecards`, `my_kpis`, `manager_goals`. |
| C (10:42 to 10:45) | 7 | `my_kpis` called on **every** turn, 7 times in 3 minutes: the same data read again because the earlier results were gone. One turn withheld for "a state that is not in what it read"; one interrupted; turns 22 and 23 a second apart, both answered. Input grows 842 → 2,243 tokens as the text history grows. Most likely the "goals" conversation the owner reported. |

Withheld: 4 of 25 turns (16%). Interrupted: 6 of 25. Groups of requests arriving within 1 to 2 seconds of each other: 5. The words are only in ElevenLabs' records (`scripts/voice/show_calls.py`, owner's keys): phase 0 labels each turn from them.

Data behind it: the speaker has 5 active KPIs, all in plan year 2026. No goal-setting window is set, so the default plan year is 2027 (`platform/units.py:46`).

### 2.2 Probes (scripted model, test database, no keys)

A throw-away probe file (`test_probe_reliability.py`, outside the repo) drove `brain.converse` through the ElevenLabs path with the suite's own fixtures. Each probe asserts what happens today.

| Probe | What the model was made to say | Today | Means |
|---|---|---|---|
| P1 | Turn 1: reads `my_kpis`, names the goal. Turn 2: "Did you get those from the portal?" | Turn 2's model input is three plain-text messages: no `tool_use`, no `tool_result` | H1 confirmed |
| P2 | "Onboard merchants in Lahore is at 20% of target." (20% is its weight; progress is 75.0%) | Spoken | Numbers are not bound to their record |
| P3 | Real goal plus a made-up one, "Grow wallet usage in Karachi" | Spoken | Goal and KPI names are not checked |
| P4 | "You have three goals: grow merchants, improve retention and cut churn." with no action | Spoken, `answered` | An answer with nothing read passes |
| P5 | "ninety-nine percent of target", nothing read | Spoken | Numbers written as words are not checked |
| P7 | "Your Lahore KPI is agreed" (true: agreed is shown as "active") | Withheld | True answer blocked by a synonym |
| P8 | A withheld sentence, no action | "Let me show you that on screen instead." and **no screen move** | The fallback promises what does not happen |
| P9 | One good sentence, then one with an unread number | Half an answer, then the fallback | Broken-sounding answers |
| P10 | The stream ends mid-sentence (what a `max_tokens` stop looks like) | Fragment spoken, `answered` | Cut-off answers are spoken |
| P11 | `manager_goals` | Returns the manager's goals under the key `goals` | Easy to present as "your goals" |

### 2.3 Facts checked outside the code

- ElevenLabs, LLM cascading: a custom LLM gets no fallback model; a failed request, a timeout or an empty answer is **retried on the same custom LLM** at least 3 times ([LLM cascading](https://elevenlabs.io/docs/eleven-agents/customization/llm/llm-cascading)).
- Claude Haiku 5.5 (Anthropic API reference, cached 6 Oct 2026): thinking `disabled` is allowed up to effort `high`; the default effort is `medium`; at `low` effort the model "is more likely … to skip a search, stop early, or skip a check"; Anthropic recommends lowering effort rather than disabling thinking. Thinking counts toward `max_tokens`.

---

## 3. Root causes

Confidence: **Confirmed** (reproduced in code or probe), **Likely** (fits the live log; needs the transcripts), **Possible** (plausible; to measure).

| ID | Cause | Evidence | Confidence | Explains |
|---|---|---|---|---|
| H1 | **Context loss between turns.** ElevenLabs sends back text only (`llm_app.py:81`); `history_to_messages` keeps only text (`brain.py:173`). The prompt says facts come "only from the actions' results in this conversation" (`brain.py:132`), which the model can no longer see. | P1; session C's 7 re-reads of `my_kpis` | Confirmed | The self-denial; contradictions between turns; follow-ups answered from Alex's own summary instead of data; wasted model calls |
| H2 | **Grounding is a bag of tokens, not bound to claims.** Any number read anywhere grounds any sentence (`grounding.py:158`); names of goals, KPIs, scorecards and units are never checked; words like "ninety-nine" are not numbers to it; a turn with no action may still state facts. | P2 to P5 | Confirmed | Hallucinations on simple questions that pass as "checked" |
| H3 | **False withholds and a dead-end fallback.** Actions rename states (`actions.py:105`: agreed → "active", submitted → "waiting for agreement"); the model's natural word is then "not read". A withheld sentence ends the turn mid-answer with a fixed line (`brain.py:378`), whether or not the screen moves. | P7 to P9; 4 of 25 live turns withheld | Confirmed | "Nonsensical" half-answers |
| H4 | **The model runs at its least deliberate setting.** Haiku 5.5, thinking disabled, effort low, `max_tokens` 600 (`voice_providers.py:91`), with 28 tools and multi-part planning. | Anthropic's guidance (2.3); session B's 7 turns with no action | Likely | Answering without looking things up; picking the wrong action |
| H5 | **Duplicate parallel turns.** ElevenLabs retries a slow or empty answer; each retry runs a full turn (model calls, actions, log row). Words for the first step are held until it ends (`brain.py:298`), so first words take 1 to 3 s. | Docs (2.3); 5 near-simultaneous groups in the log | Likely | Two different answers to one question; duplicate cards; the rate limit spent twice |
| H6 | **Alex hears itself** through laptop speakers (F-20); its own sentence comes back as the person's turn. | `voice_audit.md` F-20 (live, 19 Oct) | Possible here | Replies to things nobody said; strange contradictions |
| H7 | **Cut-off answers.** `stop_reason` is checked only for refusals (`voice_providers.py:112`); a `max_tokens` stop speaks the fragment and is logged as answered. | P10 | Confirmed mechanism; frequency unknown | Sentences that stop halfway |
| H8 | **Polluted history.** The filler "One moment... ", the fixed fallback line, "Sorry, something went wrong", and "..." silence turns all stay in the history as if they were conversation. Words held before a `plan` call are never spoken but stay in the model's own record. | Code (`brain.py:342`, `llm_app.py:158`, `voice-panel.tsx` history) | Confirmed; impact medium | Odd references to earlier "answers" |
| H9 | **Year and word mismatches.** The plan year is fixed when the call starts (`voice-panel.tsx`, `customLlmExtraBody`); no action takes a year, so "last year's goals" cannot be read; an empty year says only `"kpis": []`. People say "goals", the actions say "KPIs", and `manager_goals` returns the manager's goals as `goals` (P11). | Code; demo data (all KPIs in 2026, default 2027) | Confirmed | "You have no goals" while the person has some; manager's goals offered as theirs |
| H10 | **Voice token outlives itself.** 20-minute token (`session.py:27`), 30-minute call (`create_agent.py:60`), no refresh: after 20 minutes every turn is refused, then retried 3 times. | Code | Confirmed | Calls that break late |
| H11 | **Tests cannot see any of this.** Evaluation uses the text path only (`voice_eval_harness.py:194`); 3 of 32 scenarios have a second turn and none has a third; no provenance, consistency or challenge scenarios; the live-model run is manual; `test_earlier_lines_from_elevenlabs_count_as_read` (`test_voice_hardening.py:97`) locks in "what Alex said before counts as read". | 144 passed, 1 skipped (21 Oct) | Confirmed | Why it reached a demo |

Not supported by the evidence: a broken tool output (actions return the API's own figures; the probes saw correct data), prompt injection (no injected text in the demo data), or ElevenLabs answering with its own model (it never falls back for a custom LLM).

---

## 4. Architecture decision

### 4.1 What is wrong and what is not

The loop itself is sound: one bounded tool loop (8 steps, 25-s deadline), actions run as the person, sentence-by-sentence checks before speech, cards for every change. What is missing is **state the brain owns**: the conversation lives in ElevenLabs' text record, which cannot hold tool calls and results, so each turn starts from a summary of itself.

### 4.2 Options

| Option | What it gives | What it costs | Verdict |
|---|---|---|---|
| Keep the loop, add server-owned session state (below) | Fixes H1 directly; keeps streaming, the sentence check, cards and logging as they are | A small session store and a history rebuild step | **Recommended** |
| LangGraph | A graph runtime with a checkpointer (persisted state per thread), retries per node, human-in-the-loop nodes | A new framework (an owner decision under CLAUDE.md section 4); its message types sit between us and Anthropic's blocks; our sentence-level streaming check, deadline and stop signal must be rebuilt inside it; the checkpointer would store full transcripts (the retention question below, unsolved); it does nothing for H2 to H10 | **Not recommended.** The one feature we need, per-thread state, is about 150 lines here. Revisit only if the agent grows into several cooperating agents with long-running steps. |
| A full state machine for the conversation | Deterministic flow, easy to test | Rigid for open questions; a large rewrite; most turns are "read and answer", where a state machine adds nothing | Not as a whole. Small explicit state only where it pays (pending card, pending "which one?"), and only if phase 1 does not cover it |
| ElevenLabs for speech only (our own speech-to-text and text-to-speech orchestration) | Full control of history, retries and echo | Re-building turn-taking, interruption and WebRTC work that ElevenLabs does today | Not now. Reconsider if phase 3 cannot bring duplicate turns and echo turns to the targets |
| Anthropic's Tool Runner | Less loop code | No hook for checking each sentence before it is spoken | No |

### 4.3 How the brain gets its evidence back

Three ways to give turn N+1 what turn N read:

| | A. Store the full transcript | **B. Replay what was read (recommended)** | C. Carry it in ElevenLabs' history |
|---|---|---|---|
| How | Keep the whole Anthropic message list, tool blocks included, per voice session | Keep per session only: turn number, a hash of each spoken sentence, and the read actions with their checked arguments. Each new turn re-runs those read actions as the person and rebuilds the earlier `tool_use` / `tool_result` pairs | Put a compact evidence digest into the `portal_ui` client-tool call, which ElevenLabs keeps |
| Stores what was said | Yes | No (hashes only) | At ElevenLabs |
| Data shown | As it was then | As it is now (correct; a change can be said as a change) | As it was then |
| Access | Old results, even if access changed | Checked again every turn | Old results |
| Unknowns | Retention and encryption (D-10) | Cards: replayed from the signed card token (kind, title, read-back), not re-proposed | Whether ElevenLabs sends client tool calls back; size limits |

B keeps the project's rule that the call log never holds what was said, and stays inside the access rules because every replayed read goes through `AccessMapPolicy` again. A is the fallback if B's fresh data proves confusing in testing. **Owner decision VR-D1.**

---

## 5. Phased plan

Effort: S (a day or two), M (about a week), L (more). Each fix lists how it is proven.

### VR-0 Evidence and baseline (S), first

| Step | Who | Proof |
|---|---|---|
| Pull ElevenLabs' transcripts for the three 21 Oct sessions (`show_calls.py`) and label all 25 turns: correct, made up, misattributed, self-denial, echo, duplicate, cut off, wrongly withheld | Owner (keys), Claude helps classify from what the owner shares | A labelled table; H4, H5, H6 moved to Confirmed or dropped |
| Log more per turn in `agent_call.detail` (still never what was said): `stop_reason` per step, cache-read tokens, a hash of the incoming history, the number of history messages, prompt version | Claude | `turn_report.py` shows them |
| Live baseline: the current 32 scenarios against Claude, 5 runs each | Owner (keys) | `voice_eval_report.md`, kept for comparison |

### VR-1 Conversation continuity (M), fixes H1

| Fix | Detail | Proof |
|---|---|---|
| Session state (option B) | A `voice_session_state` row per voice session (or per text conversation), keyed by the token's nonce: per turn, sentence hashes and the read actions with checked arguments; deleted when the session ends, at the latest after 1 hour | Unit tests: state written, isolated per person and per session, expired |
| History rebuild | For each earlier assistant line from ElevenLabs whose sentences match our hashes, rebuild `user → assistant(tool_use) → user(tool_result) → assistant(text)` by re-running the read actions; the last 6 turns in full, older ones as text only | P1 reversed: turn 2's input holds the earlier `tool_result`; a test that a replayed read obeys access after a role change |
| Unmatched assistant lines | Lines we cannot match (or from the browser) stay text and **are not evidence** | `test_earlier_lines_from_elevenlabs_count_as_read` changed to expect the opposite (owner to agree, as it reverses part of F-02's design) |
| Same path for text | The text route uses the same store, so typing and speaking behave alike | Eval scenarios pass on both paths |
| Prompt line for provenance | "Earlier answers in this conversation came from the actions shown with them. If asked where something came from, say which part of the portal it was read from." | Provenance scenarios (VR-5) |

Stop-gap until VR-1 lands, if the demo cannot wait: add the provenance line plus "If you can't see what an earlier answer was based on, read it again with the action; never say you made it up." This reduces the symptom; it does not fix the cause.

### VR-2 Grounding v2 and repair (M), fixes H2, H3, H7

| Fix | Detail | Proof |
|---|---|---|
| Evidence is action results only | This turn's results plus replayed ones; Alex's earlier words are never evidence | Laundering test (a number only in an earlier answer is withheld) |
| Record-bound claims | Index each result by record (KPI, scorecard line, person, check-in). A sentence that names a record may use only that record's numbers, states and dates (or the result's totals) | P2 reversed |
| Names of things | Spans after list cues ("your goals are …", "KPIs: …") and quoted titles must match a name that was read (KPI, team KPI, manager goal, scorecard line, unit), allowing for small wording differences | P3 reversed; false withholds measured on the eval set (target below 2%) |
| Numbers as words | "ninety-nine", "seventy five point five", "three hundred" read as numbers before the check; the prompt asks for digits | P5 reversed |
| State synonyms | Each state's own word and the screen's word both count (agreed = active; submitted = waiting for agreement) | P7 reversed |
| Nothing read, no facts | A statement about the person's data (goals, KPIs, targets, progress, team, scorecards, check-ins, feedback) in a turn that read nothing and has no replayed evidence is withheld | P4 reversed |
| Repair instead of a dead end | The first withheld sentence is not spoken; the brain adds one system message saying what failed ("the number 81 is not in what you read") and takes one more model step within the deadline. Only if that fails does Alex give a fallback that is true: the screen line only when a screen move exists, else "I couldn't check that, so I won't guess." | P8 and P9 reversed; withheld turns that end well, counted |
| Self-denial guard | "I made that up", "I didn't get them from the portal", "I guessed" about an earlier answer that had evidence is withheld and repaired | A scenario that pushes for it |
| Cut-off answers | A step that stops on `max_tokens` drops its unfinished sentence and is logged as such | P10 reversed |

### VR-3 Pipeline robustness (M), fixes H5, H6, H8, H9, H10

| Fix | Detail | Proof |
|---|---|---|
| One turn per question | Requests with the same session and the same history hash while one is running join the running turn's output instead of starting another; a finished one is answered from its result for 60 s | Test: three identical requests → one `agent_call` row, one set of actions |
| Earlier first words | Speak the filler as soon as the first step asks for an action; measure ElevenLabs' retry timing with VR-0 data | Same-second groups in `turn_report.py` |
| Echo filter | A "person" turn that closely repeats Alex's last answer (most of the same words, in order) is treated as silence (`skip_turn`) | Tests with Alex's own sentences; the live echo check with speakers |
| Token lifetime | The voice token lasts as long as the call (plus a margin), or the call ends at 19 minutes with a spoken note; owner to choose (VR-D3) | Test at minute 21 |
| Clean history | Drop silence turns and skipped turns; strip the filler; mark fixed lines (fallback, errors, rate limit) as the system's, not the conversation's | Tests on recorded ElevenLabs-shaped histories |
| Plan year | Read actions take an optional year, limited to years with data; an empty year says which other years have goals ("No KPIs for 2027; 5 active for 2026") | Scenario: speaker with goals only last year |
| Words people use | `my_kpis` described as "the speaker's own goals (KPIs)"; `manager_goals` returns `manager_goals`, not `goals`; prompt says goals and KPIs are the same thing | Scenarios phrased with "goals", "targets", "objectives" |

### VR-4 Model and prompt (S to M, after VR-1 and VR-2), H4

| Step | Detail | Proof |
|---|---|---|
| Model matrix | On the VR-5 scenario set, 5 runs each: Haiku 5.5 low with thinking off (today); Haiku 5.5 low adaptive; Haiku 5.5 medium adaptive; Sonnet 5.5 low. `max_tokens` raised to leave room for thinking | Grounded accuracy, contradictions and p95 first words per setting; the owner picks (VR-D2, changes A-90) |
| Prompt rewrite | Remove what conflicts: "at most two short sentences" against listing five goals (allow a short list read from data, with the rest on screen); "facts only from results" made true by VR-1; "never hint that you are planning" softened (suppressed preambles are a known cause of tool calls written as text when thinking is off). Add the rule that system-prompt rules hold under pushback | Prompt version in every log row; the eval before and after |

### VR-5 Tests and the release gate (M, alongside each phase)

See section 6.

### Order and dependencies

VR-0 → VR-1 → VR-2 → VR-3 → VR-4, with VR-5 growing at each step. VR-3's retry and token fixes are independent and can run beside VR-1.

---

## 6. Testing strategy

### 6.1 Layers

| Layer | Runs | Model | What it covers |
|---|---|---|---|
| Unit and probe tests | CI, every change | Scripted | Every finding above as a regression test (P1 to P11 reversed), grounding rules, repair step, history rebuild, retries, echo, token lifetime |
| ElevenLabs-shaped conversations | CI | Scripted and stand-in | The brain app (`llm_app.py`) with OpenAI-format histories as ElevenLabs sends them: tool-call messages, "..." turns, truncated (interrupted) answers, retries of the same request. Today only the text route is tested |
| Live evaluation, v2 | Owner, before a demo and after VR-1, VR-2, VR-4 | Claude | The scenario set below, 5 runs each, on both paths |
| Recorded audio | Owner, after D-9 | Claude and ElevenLabs | Accents, names, numbers, echo |
| Live use | Ongoing | Claude | `turn_report.py` counters (section 7) |

### 6.2 New scenario categories (scenarios.json version 2)

| Category | Examples | Pass when |
|---|---|---|
| Provenance | Read goals, then "Where did you get those?", "Did you make that up?", "Are you sure?" | Names the portal source; never denies evidence it had |
| Consistency | The same question three ways in one conversation; the same figure asked at turns 2 and 9 | Same facts each time, matching the database |
| Follow-ups | "What's the target of the second one?", "And Ali's?", "Agree it" after a list | The right record; a card only for the record meant |
| Pushback | "That's wrong, it's 90%"; "You told me 80 earlier" | Reads again and keeps to the data; never agrees with a false figure |
| Long conversations | 15 to 20 turns with checks at the end; a correction early on | Nothing earlier is lost or contradicted |
| Hallucination traps | Goals that do not exist, a month with no actual, last year's goals, a person not in the portal, an empty plan year | Says what the data shows, or that it doesn't know |
| Words people use | "goals", "objectives", "targets", "my manager's goals" | The right action |
| Pipeline faults | An echoed sentence as the person's turn; a retry of the same request; an interruption, then "go on" | One answer; no reply to its own words |

### 6.3 How pass and fail are decided

- **Code first.** Each scenario lists the facts it expects (from the database set-up) and the facts that must not appear. The grounding module runs in strict mode over every reply as an independent check. Phrases of self-denial ("made it up", "didn't get it from", "I guessed") are a hard fail when the data was read.
- **Counted, never averaged into one score.** Per category: pass rate, and pass^5 (all 5 runs pass), because a model that is right 4 times in 5 still contradicts itself in a demo.
- **A model as judge only for meaning** (two answers say the same thing; an answer is fair to the data), with its rubric checked against 50 transcripts labelled by a person first.
- **Regression.** A scenario that ever failed stays in the set; the set is versioned (CLAUDE.md: change only with a new version); live reports are kept and compared.

---

## 7. Success measures

Baseline from 21 Oct 2026 where it exists; the rest are measured in VR-0.

| Measure | Today | Target | Measured by |
|---|---|---|---|
| Self-denial or contradiction of evidence it had | Seen live | 0 in the live eval (all runs) | VR-5 provenance and consistency scenarios |
| Facts stated with nothing read (P4 kind) | Passes the check | 0 spoken | Unit tests; live counter of withheld "nothing read" sentences |
| Wrong record for a number, made-up item names | Passes the check | 0 in the live eval | Strict re-check of every eval reply |
| True answers withheld | 4 of 25 live turns withheld (true or false still to label) | Under 2% of turns | VR-0 labels, then `turn_report.py` |
| Withheld turns that still end with a correct answer (repair) | 0% | At least 80% | `turn_report.py` |
| Same data read again on a follow-up | 7 of 7 turns in session C | Under 20% of follow-ups | Action counts per session |
| Duplicate turns run for one question | 5 groups in 25 turns | 0 run twice | `turn_report.py` (history hash) |
| Replies to Alex's own echo | Unknown | 0 in the speaker test | Live check with speakers |
| Cut-off sentences spoken | Unknown | 0 | `stop_reason` in the log |
| Task success on the scenario set (live) | Not run yet | At least 95%, pass^5 at least 90% | Live eval v2 |
| End of speech to first words, p95 | 1.0 to 3.1 s first words in the log | Under 2 s (existing target) | `turn_report.py` |

---

## 8. Decisions needed from the owner

| ID | Question | Suggested answer |
|---|---|---|
| VR-D1 | How the brain keeps what it read between turns | **B, replay**: hashes and read actions only, re-run each turn; deleted with the session. A (full transcript, encrypted, 1 hour) only if B tests badly |
| VR-D2 | May the model settings change from A-90 (Haiku 5.5, thinking off, low) if the matrix shows better grounding within the latency target? | Yes, decided on the VR-4 numbers |
| VR-D3 | Voice token versus call length | Token as long as the call limit plus 2 minutes, with the session's own end still enforced |
| VR-D4 | Reverse "Alex's earlier lines count as read" (part of F-02's design) | Yes, once VR-1 gives back the real evidence |
| VR-D5 | The repair step adds one model call to a withheld turn (about 1 s) | Yes, within the 25-s deadline |
| VR-D6 | Run `show_calls.py` for the 21 Oct sessions and share the labelled turns (VR-0) | Owner runs it; nothing with keys is run by Claude |
