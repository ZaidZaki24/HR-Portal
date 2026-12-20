# Build "Alex" in this system, connected to Nucleus

You are working in my system (this repository). I want an assistant called **Alex** inside it that behaves exactly like the Alex that already exists in **Nucleus**, JazzWorld's AI talent-acquisition portal. This system is connected to Nucleus. Alex must be able to do real work in Nucleus on my instructions, by voice or by typing: open roles, move candidates between hiring stages, run shortlisting, count and summarise pipelines, raise requisitions, approve requisitions, and answer questions about the hiring process.

Do not re-implement Nucleus. Nucleus is the system of record. Alex here is a front end that understands what I say and turns it into Nucleus API calls.

Before writing code, inspect this repository: its framework, how it authenticates users, how it calls other services, and where a global UI component belongs. Then follow the stack and conventions you find. If something below doesn't fit this stack, adapt it and tell me what you changed and why.

---

## 1. How Alex works (copy this design)

Every command goes through five steps:

1. **Hear.** Voice through the browser's `SpeechRecognition` (Chrome), or a text box. Voice is optional; the text box must do everything voice does.
2. **Understand.** Turn the words into exactly **one** structured action: `{"tool": "...", "args": {...}, "say": "..."}`. Simple navigation is parsed instantly on the client with rules. Anything else goes to the Alex brain (an LLM call).
3. **Confirm.** If the action **changes data** (moving candidates, shortlisting, approving), Alex says a short question naming exactly what will happen, for example "Move Sara Khan to Shortlist for Data Analyst?", and waits for yes or no. Read-only actions (navigate, open, count, answer) run immediately.
4. **Do.** Execute the action with Nucleus's REST API.
5. **Tell.** Show and speak a one-sentence summary of what **actually** happened, built from the API result, never from the model's guess.

Alex keeps the last few turns of history, so follow-ups work. "Yes", "haan", "ji", "theek hai" or "kar do" means do what Alex just offered. "No", "nahi" or "rehne do" means don't. A bare name answers "which one?".

---

## 2. Connecting to Nucleus

**Base URL (production API):** `https://nucleus-api-people-org.apps.ocpv2.jazz.com.pk`
It is reachable only inside the Jazz network or VPN. Put it in config as `NUCLEUS_API_BASE`, never hard-coded.

**Authentication.** Nucleus uses JWT bearer tokens that last 8 hours.
- Call Nucleus **from this system's backend**, never from the browser. Nucleus's CORS policy only allows its own front end, and tokens must not reach the browser.
- Machine login: `POST /auth/staff-login` with `{"cnic": "...", "password": "..."}`. Do **not** send the `X-Requested-With: nucleus` header. Without that header Nucleus returns `{"access_token": "..."}` instead of setting a browser cookie.
- Send `Authorization: Bearer <token>` on every call. Cache the token. On a `401`, log in once again and retry once. Never log the token or the password.
- Read the credentials from environment variables or secrets (`NUCLEUS_CNIC`, `NUCLEUS_PASSWORD`). Never commit them.
- Ask me which Nucleus account to use. The manager, HR, employee and admin logins are emailed one-time-code logins, which a machine cannot complete, so a dedicated staff service account is the right choice.
- Every Alex action runs as that account in Nucleus. Use this system's own login to decide who may use Alex at all, and record which of *our* users asked for each action in our own audit log.
- Optional header: `X-Tenant-Id`, only if Nucleus has more than one tenant. Leave it out by default.

**Rate limits.** Nucleus rate-limits logins and AI calls (`429` with a `Retry-After` header). Cache the token rather than logging in per request. On a 429, tell the user "Nucleus is busy, try again in a moment" and don't retry in a loop.

**Errors.** Nucleus returns `{"detail": "..."}`. Show the detail in plain words, never a stack trace or a raw JSON dump.

---

## 3. Nucleus endpoints Alex uses

| Purpose | Method and path | Body / result |
|---|---|---|
| The Alex brain: words to one action | `POST /copilot/alex` | body `{"transcript": "...", "context": {...}}` (see section 4); returns `{"tool", "args", "say"}` |
| Alex's voice (ElevenLabs MP3) | `POST /copilot/tts` | body `{"text": "..."}`; returns `audio/mpeg`, or `204` if not configured (then use the browser's `speechSynthesis`) |
| Questions over candidate results | `POST /copilot/query` | body `{"question": "..."}`; returns `{"answer", "candidate_ids"}` |
| Live roles | `GET /ta/postings` | `{"postings": [{"job_id", "job_title", ...}]}` |
| A role's pipeline board | `GET /ta/jobs/{job_id}/pipeline` | `{"columns": [{"key": "<STAGE>", "candidates": [{"candidate_id", "name", "screening_score", ...}]}], "total"}` |
| Move a candidate | `POST /ta/candidates/{candidate_id}/pipeline-stage` | body `{"stage": "<STAGE>"}` |
| Run the shortlisting agent | `POST /ta/jobs/{job_id}/shortlist/run` | returns `{"shortlisted", "pool", "top_percent"}` |
| Undo the shortlist | `POST /ta/jobs/{job_id}/shortlist/undo` | returns `{"reverted"}` |
| Requisition conversation | `POST /ta/requisition-chat` | body `{"messages": [{"role": "user" or "assistant", "content"}], "slots": {...}}`; returns `{"say", "slots", "ready", "ask", "pulled", "past_jd"}` |
| List or get requisitions | `GET /ta/requisitions`, `GET /ta/requisitions/{id}` | |
| Approve a requisition and its JD | `POST /ta/requisitions/{id}/approve` | |
| Edit a requisition's JD | `POST /ta/requisitions/{id}/jd/edit` | body `{"instruction": "..."}` |

**Stage keys** (always send these exact values):

| Key | What people call it |
|---|---|
| `APPLIED` | applied, new |
| `LONGLIST` | longlist |
| `SHORTLIST` | shortlist |
| `CULTURE_QUOTIENT` | culture quotient, CQ, culture fit |
| `INTERVIEW_1` | AI interview, Moxiv, first interview, interview round 1 |
| `INTERVIEW_2` | panel, final interview, interview round 2 |
| `REJECTED` | reject, not selected, disqualify |

Moving a candidate into `INTERVIEW_1` or `CULTURE_QUOTIENT` makes Nucleus start that assessment automatically: the Moxiv AI interview or MS Teams interview, or the CQ invite. So "send X the CQ link" means a move to `CULTURE_QUOTIENT`. Treat these moves as consequential and always confirm them.

Before writing the client, open a few of these endpoints with the service account and check the real response shapes. Code against what Nucleus actually returns, not only this table.

---

## 4. The brain: use Nucleus's own Alex

Don't write a second prompt. Call `POST /copilot/alex`, so both Alexes behave the same and improve together. Build `context` on every call:

```json
{
  "path": "<the Nucleus page this maps to, e.g. /pipeline or /talent-acquisition/new>",
  "role": "admin | hr | line_manager | hod",
  "jobs": ["<live role titles from /ta/postings>"],
  "currentJob": "<role title the user is looking at, if any>",
  "currentBoard": {"role": "<that role's title>", "total": 42, "stages": {"SHORTLIST": 6, "...": 0}},
  "history": [{"u": "<what the user said>", "a": "<what Alex said>"}]
}
```

Keep `history` to the last 6 turns. Cache the jobs list for about a minute so every command doesn't refetch it.

Tools the brain returns, and what you must do for each:

| Tool | Args | What to do |
|---|---|---|
| `navigate` | `to` | Map to a page in **this** system if one exists. Otherwise open the matching Nucleus page in a new tab (`https://nucleus-people-org.apps.ocpv2.jazz.com.pk/<page>`). |
| `open_pipeline` | `job` | Resolve the role; show its board (our UI or a Nucleus deep link `/pipeline?job=<job_id>`). |
| `run_shortlisting` / `undo_shortlisting` | `job` | Resolve the role (empty means the current one), confirm, call the endpoint, report the numbers. |
| `move_top_percent` | `job`, `percent`, `to_stage` | Take every candidate not already in `to_stage` and not `REJECTED`, with a `screening_score`, sorted high to low; move the top `ceil(n × percent / 100)`, at least 1. Confirm first. |
| `move_candidate` / `move_candidates` | `job`, `candidate_name(s)`, `to_stage` | Match names (section 5), confirm with the **real** full names, move, report who moved and who wasn't found. |
| `open_candidate` | `candidate_name` | Search every live role's board; open `https://nucleus-people-org.apps.ocpv2.jazz.com.pk/candidates/<candidate_id>` or our own view. |
| `count_stage` | `job`, `stage` | Count from the board; empty `stage` means the total. |
| `pipeline_summary` | `job` | Total plus the count in each non-empty stage. |
| `create_requisition` | `job_title`, `location`, `grade`, `replacing` | Start a fresh requisition conversation: send the user's **own words** to `/ta/requisition-chat` and speak its `say`. Keep forwarding replies until it reports `ready`. On the final "approve" or "submit", confirm, then finish as Nucleus does. |
| `requisition_chat` | (none) | Forward the user's words to the conversation already in progress. |
| `approve_requisition` | (none) | Needs a requisition id in context. Confirm, then `POST /ta/requisitions/{id}/approve`. |
| `answer` | (none) | Just say the `say` text. |

If the brain returns anything else, or the call fails, say "Sorry, I didn't catch that, could you say it another way?". Never read raw JSON aloud.

**Role resolution.** An empty `job` means the role currently open, or the only live role if there's just one. Otherwise match the role title: exact first, then contains, then any shared word of 3 or more letters. If nothing matches, ask "Which role should I use?".

---

## 5. Rules that matter (learned the hard way in Nucleus)

- **Never guess between two people.** Speech-to-text mangles names, so match leniently:
  1. An exact match wins.
  2. Next, a candidate where every heard word is close to a word of their name (allow 1 typo for words of 4 letters or more).
  3. Last, the candidate sharing the most long words with what was heard.

  If two different people match, don't act. Say "I found 2 people who match: Ali Raza and Ali Hassan. Say the full name of the one you mean."
- **A first and last name together is one person.** "Osman Tariq" is one candidate. Only "and" or commas separate people.
- **Office noise.** The mic hears other people, often mixing Urdu and English. Act only on what was said to Alex. A yes or no counts only if said on its own (5 words or fewer), so a nearby "okay, no problem" never confirms a move.
- **Wake word.** "Hey Alex" (also "alexa", "hi alex", and common mishearings such as "hey alice"), matched as a whole word so "Alexander" and "flexible" don't trigger it. Keep anything said after the wake word in the same breath as the command.
- **One recogniser.** Create ONE `SpeechRecognition` and keep it running, switching modes (idle, command, confirm). Creating a new one per command makes Chrome stop hearing after a few uses. Restart it automatically when Chrome ends it.
- **Don't listen to yourself.** Ignore the mic while Alex is speaking.
- **End a command.** Use about 1.5 s of silence after the last words, plus a hard cap of about 12 s, because in a noisy room the silence may never come.
- **Voice failures.** If Chrome speech is blocked on the network, or the browser isn't Chrome, say so once and keep the text box working. Never request mic access without a user click.
- **Speech output.** Strip emoji and em or en dashes before speaking. Keep `say` to one sentence.
- **Report reality.** The summary comes from the API response ("Moved 3 of 4; couldn't find Bilal"), never from the model's `say`.
- **Permissions.** Line managers and HODs only have Dashboard, Requisitions, Pipeline and Logs in Nucleus. If our user is one of those, refuse other pages politely.

---

## 6. The UI

- A floating Alex button (an animated star or mascot) that opens a chat panel. User messages appear on the right, Alex's on the left, with a typing indicator while thinking.
- A text box with a send button, and a mic indicator showing listening, thinking, or a voice problem.
- **Movable.** Drag the button anywhere, keep it fully on screen at every window size, and remember its position per user in `localStorage`. Wrap every `localStorage` call in try/catch.
- A confirm state with Yes and No buttons, which voice can also answer.
- Works in light and dark mode, usable on a phone, keyboard accessible (Enter to send, Esc to close), and the panel never covers the page's main actions.

---

## 7. Security (this system will also be security-tested)

- Nucleus credentials and tokens stay on the server. The browser talks only to our backend, which talks to Nucleus.
- Our Alex endpoints require our own logged-in user, check CSRF the way the rest of this app does, and rate-limit per user, for example 30 commands per minute.
- Validate everything the model returns before acting on it:
  - `tool` must be in the list in section 4.
  - `to_stage` must be one of the stage keys.
  - `percent` is clamped to 1–100.
  - Names and titles are plain strings capped at 120 characters.
- Never pass model output into a URL path without checking it. Use ids that came from Nucleus's own responses.
- Log each action (who, what, which candidate or role, result) to our audit log. Don't log transcripts beyond what's needed, and never log tokens.
- Use timeouts on every Nucleus call: 30 s, or 90 s for requisition chat.

---

## 8. What to deliver

1. A server-side Nucleus client (login, token cache, the endpoints above) with timeouts and clear errors.
2. Our backend's Alex endpoints:
   - `POST /alex/command`: transcript and context in, the action out, after validation.
   - `POST /alex/execute`: runs a confirmed action and returns the real summary.
   - `POST /alex/tts`: passes through to Nucleus TTS.
3. The Alex UI component, mounted once globally, with voice, text, confirm, a movable button and history.
4. Tests:
   - Name matching, including the ambiguous, one-person-full-name and misheard cases.
   - Stage words to stage keys.
   - The yes/no rule.
   - Validation that rejects unknown tools and stages.
   - The executor against a mocked Nucleus.
5. A short README section: the environment variables, how to run, and what each command does.

Ask me before you assume:
- which Nucleus account Alex should use
- which pages of this system map to Nucleus pages
- whether this system has its own candidate or role views or should link to Nucleus

Never commit secrets. Show me the test results before saying it's done.

### Commands that must work end to end
- "Hey Alex, open the pipeline for Data Analyst"
- "How many people are in shortlist for Data Analyst?"
- "Move Sara Khan and Ahmed Ali to culture quotient" (confirm, then move)
- "Shortlist the top 20 percent for Data Analyst" (moves the top 20% to Shortlist)
- "Run shortlisting" while a role is open, then "undo that"
- "Move Ali to panel" when there are two Alis (Alex must ask which one)
- "Raise a replacement for <employee name>" (a multi-turn requisition conversation until it's approved)
- "What happens after the shortlist?" (spoken answer, no action)
