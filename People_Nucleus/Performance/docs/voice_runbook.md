# Voice assistant runbook

State as of 19 Oct 2026. What to do when Alex, the voice assistant, misbehaves, a secret may have leaked, or a change has to be undone. Only made-up data is used until T-05 and residency are settled (A-89).

## 1. Turn Alex off

| How fast | What | Who |
|---|---|---|
| At once, everywhere | The voice assistant's "every entity" run-time switch (`agent_enabled_everywhere.voice`) off, with a reason (R-07). Every turn then answers that it is switched off, at once. Pages opened after that do not open the stage or listen at all (not even for the wake word); a page already open keeps listening for the wake word until it is reloaded, but nothing it hears gets an answer | CPO |
| At once, one entity | The same switch for that entity | CPO |
| Within minutes | Unset `PERF_ELEVENLABS_API_KEY` or `PERF_ELEVENLABS_AGENT_ID` and restart the backend: the dock works in text only, with no speech | Owner or operations |
| Stop the outside path | Stop the tunnel (`compose.yaml` `voice` profile) or the brain app on port 8001: ElevenLabs can no longer reach the brain | Owner or operations |

Every switch change is in the audit log with its reason.

## 2. A secret may have leaked

| Secret | Do | Effect |
|---|---|---|
| `PERF_VOICE_LLM_SECRET` (ElevenLabs to the brain) | Set a new value, update the agent's workspace secret (`scripts/voice/create_agent.py --agent-id …`), restart the brain app | Old requests refused (401) |
| `PERF_VOICE_SESSION_SECRET` (voice sessions and cards) | Set a new value of 16 characters or more, restart API and brain | Every open voice session and card stops working; people open the dock again |
| `ANTHROPIC_API_KEY` | Revoke it in the Anthropic console, set a new one, restart | Turns fail as "provider unavailable" until the new key is in place |
| `PERF_ELEVENLABS_API_KEY` | Revoke it in ElevenLabs, set a new one, restart | No new voice sessions until then; text still works |

Never paste a secret into a ticket, chat or commit. If one was, change it (CLAUDE.md section 10).

## 3. Undo a change to the agent

- **The ElevenLabs agent:** it is defined in code (`scripts/voice/create_agent.py`). To go back, check out the previous version of the script and run it again with `--agent-id`.
- **The brain:**
  - prompts and the action list live in `backend/app/voice/`;
  - roll back the deployment to the previous build;
  - nothing in the database needs undoing, because the assistant writes only call-log rows and, through cards the person tapped, the portal's normal records.
- **A change made by voice:** it went through the portal's own endpoint as the person, so it is undone the same way as a click. The audit entry says `channel: voice`.

## 4. Something went wrong in a conversation

1. **Find the turn.** Each one is an `agent_call` row (`agent = 'voice'`, `task = 'voice.turn'`) with the person, result, latency and tokens.
2. **Read the result:**
   - `citation_failure`: a sentence was withheld by the grounding check;
   - `provider_failed`: the model did not answer;
   - `switched_off`: the CPO's switch was off.
3. **Reproduce it.** Add the conversation to `backend/tests/voice_eval/scenarios.json` with the expected behaviour and run `pytest tests/test_voice_eval.py`. Raise the set's `version`.
4. **Fix it.** Re-run the voice tests, then the live evaluation (`PERF_VOICE_EVAL=anthropic …`, owner).

## 5. Listening does not start

There is no wake word (A-328): listening starts only on Tap to talk.

- check that the microphone is allowed in the browser's address bar;
- check that the tab is on screen (the speech detector pauses when the tab is hidden);
- check that the CPO's voice switch is on for the person's entity;
- `/dev/listening` (development only) shows the speech detector and the 3-second rule live.

## 6. A call fails or hangs up

Found in the live run of 19 Oct 2026. Start with ElevenLabs' own record: `python scripts/voice/show_calls.py` (and `--agent`). Then `docker compose logs voice-brain`.

| Sign | Cause | Do |
|---|---|---|
| The greeting plays, then "Server error" and a hang-up; nothing in the brain's log | The tunnel is down, or the agent points at someone else's tunnel or an old `trycloudflare.com` address (`show_calls.py --agent` shows the address) | `docker compose logs tunnel`; if the address is wrong, run `create_agent.py --brain-url https://<your ngrok domain> --agent-id <your id>` once; one agent per developer |
| The tunnel stopped; its log says "Set NGROK_AUTHTOKEN and NGROK_URL" | The repository root has no `.env` with them (A-108) | `cp .env.example .env`, fill both in, `docker compose --profile voice up -d` |
| The tunnel's log says "failed to open private leg … connection refused" | The brain is still starting: the `voice` profile installs its packages on every start (about a minute) | Wait for "Uvicorn running" in `docker compose logs -f voice-brain`; if it never comes, read that log |
| The tunnel's log repeats "authentication failed" | Wrong or missing ngrok authtoken | Copy it again from the ngrok dashboard into the root `.env`, then `docker compose --profile voice up -d tunnel` |
| The tunnel's log says the endpoint is already online (ERR_NGROK_334) | Your static domain is already in use: ngrok running in another terminal or on another machine | Stop the other one; the free plan has the domain online in one place at a time |
| `curl -X POST https://<your ngrok domain>/v1/chat/completions` returns an HTML page, not a 401 from the brain | ngrok's browser warning page (free plan), or the tunnel is down | Only browsers get the warning page; ElevenLabs and curl do not. If curl gets it, check the tunnel's log |
| `custom_llm generation failed` | The brain could not be reached or refused the call | As above; a 401 in the brain's log means the agent has an old custom-LLM secret, so run the update again |
| `create_agent.py` answers 400 "English Agents must use turbo or flash v2" | The voice model | The default is now `eleven_flash_v2` (A-99) |
| Alex keeps saying "I'm still here" | ElevenLabs sent "..." after a silence | Fixed: the brain answers silence (no model call) |
| Alex answers its own words | The microphone hears the laptop speakers | Headphones; D-5 |
| A long wait, then "This is taking too long" | The turn passed 25 s (`PERF_VOICE_TURN_DEADLINE_S`) | `turn_report.py` shows how many; look at Anthropic's status |
| A card says "I couldn't tell whether that was saved" | The confirm timed out or the server failed | Tap it again: the Idempotency-Key stops a second save |
