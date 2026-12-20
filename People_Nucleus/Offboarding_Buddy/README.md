# Jazzmin: JazzWorld AI Exit Interview

Jazzmin is a voice-first exit interview. Instead of filling in a static form, a
leaving employee talks with Jazzmin, a video avatar, for about ten minutes. She
asks combined, follow-up-driven questions that cover every section of the
original JazzWorld exit form. At the end, the conversation is mapped back onto
the form's structured fields, and HR reviews the results in a live admin console.

- **Employee flow:** `/`. Employees sign in with their Jazz Microsoft account first.
- **HR admin console:** `/admin`. HR admins sign in with a one-time code emailed to them.

## Architecture

```
JazzWorld OpenShift (project people-org)                              Outside services
Route ──▶ jazzmin-web (nginx) ──/api──▶ jazzmin-api (Express) ──▶ Anthropic Claude (interview, coding, assistant)
          React + Vite + Tailwind        · interview state machine   Groq (Whisper speech-to-text, backup model)
           · Anam avatar video (WebRTC)  · all AI calls              Anam (avatar session tokens)
           · speech transcription        · console, insights, alerts Microsoft Entra (employee sign-in)
                                                 │
                                                 ▼
                                         jazzmin-db (PostgreSQL)
```

- **`frontend/`:** Vite + React 18, Tailwind CSS, framer-motion, lucide-react.
  - The Anam avatar speaks every line, and the browser's speech synthesis takes
    over if the avatar can't connect.
  - Answers are transcribed live with the Web Speech API. If that returns
    nothing, the recorded audio is sent to the API for Groq Whisper instead.
- **`backend/`:** Express + Prisma on Postgres.
  - It owns the interview topics and the turn logic, and makes every AI call.
  - API keys never reach the browser. The avatar is configured without its own
    language model, so the backend decides every word Jazzmin says.

## How the interview works

- **Topics.** There are 14 topics in 5 phases (Why, The work, People, Growth,
  What's next), defined in [`backend/src/topics.js`](backend/src/topics.js).
  Each topic maps to fields on the original exit form.
- **Fewer questions, every topic.**
  - The opening question is fixed text, so the first screen never waits on the AI.
  - After that, each question must open at least two still-open topics,
    woven into one natural question.
  - Topics the employee covers without being asked count as covered too.
  - The AI is told how many questions are left, and on the last one it folds in
    every remaining topic.
  - A typical interview finishes in about 8 answers. The hard cap is 10.
- **Follow-ups.** Questions build on what the employee just said. Repeats and
  word-for-word script readings are caught in code and re-asked.
- **Off-topic answers.**
  - Nonsense is caught without an AI call; anything else is judged by the AI.
  - Either way, Jazzmin re-asks the question without using up a turn.
  - After 5 off-topic answers in a row, she wraps up.
- **Incidents.**
  - The AI checks every answer for harassment, misconduct, discrimination,
    retaliation, threats and safety issues.
  - A flagged interview gets up to 16 questions and stays open until the
    incident is documented: what happened, who was involved, when, and how it
    was handled.
  - If the AI is unavailable, a narrow keyword list is used instead.
- **Idle timeout.** The session ends after 2 minutes without an answer. A
  warning appears 30 seconds before.
- **Wrap-up.** One final AI pass reads the whole transcript and fills in the
  structured exit-form fields. It also writes a short farewell note for the
  employee.

### Interview status

| Status | Meaning |
| --- | --- |
| `in_progress` | Conversation under way |
| `finalizing` | `/complete` is running (only one call can claim it) |
| `completed` | Jazzmin reached her closing line |
| `ended_early` | Employee left early, or was wrapped up after repeated off-topic answers. Answers are kept but excluded from the completed-only analytics |
| `timed_out` | No answer for 2 minutes |

The server decides the status from the transcript; the browser can't set it.
Each answer and Jazzmin's reply are saved together in one database transaction.
The browser sends the id of the question it is answering (`replyTo`), so a
retried or duplicate answer is never stored twice.

## Local development

Requirements: Node.js 22 (20 or newer works), and a Postgres database.

> Use a **separate development database**. Never point a local `.env` at
> production.

```bash
# backend
cd backend
cp .env.example .env        # fill in the values below
npm install                 # also runs `prisma generate`
npm run migrate:deploy      # create or update tables (prisma/migrations)
npm run dev                 # http://localhost:4000

# frontend (second terminal)
cd frontend
npm install
npm run dev                 # http://localhost:5173 (proxies /api to :4000)
```

Locally, leave `VITE_API_BASE_URL` unset so the Vite proxy is used.

### Backend environment (`backend/.env`)

The annotated template is [`backend/.env.example`](backend/.env.example); values
marked `SECRET` there belong in the OpenShift Secret `jazzmin-api`, the rest in
the ConfigMap `jazzmin-api-config` (see [`openshift/README.md`](openshift/README.md)).

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres URL |
| `DIRECT_URL` | Postgres URL used by Prisma migrations (same as `DATABASE_URL` unless a pooler sits in between) |
| `ANTHROPIC_API_KEY` | Claude runs the interview when this is set (production) |
| `ANTHROPIC_MODEL` | Optional; default `claude-opus-5-5` (e.g. `claude-sonnet-5-5`, `claude-haiku-5-5`) |
| `GROQ_API_KEY` | Whisper speech-to-text fallback; also the interviewer when no Anthropic key is set, and the backup if a Claude call fails |
| `GROQ_MODEL`, `GROQ_FALLBACK_MODEL` | Optional; default `openai/gpt-oss-120b`, falling back to `openai/gpt-oss-20b` when rate-limited |
| `ANAM_API_KEY` | Mints short-lived avatar session tokens |
| `ANAM_AVATAR_ID`, `ANAM_VOICE_ID` | Jazzmin's face and voice |
| `ANAM_PERSONA_NAME` | Display name (defaults to `Jazzmin`) |
| `ANAM_ASSISTANT_VOICE_ID` | Optional; a different voice for the console assistant (default `ANAM_VOICE_ID`) |
| `DISCLOSURE_ACCESS` | Who reads disclosures: `er` (Employee Relations only, default) or `console` (interim: every console user within their scope) |
| `INTERVIEW_LANGUAGES` | Languages employees can pick, e.g. `en,ur,tr`. Default `en`: no language picker, exactly the English interview |
| `ANAM_VOICE_ID_UR`, `ANAM_VOICE_ID_TR` | Optional; Jazzmin's Urdu and Turkish voices (defaults: Nisha and Layla, both Cartesia sonic-3.6) |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` | Sign in with Microsoft for employees, from the Entra app registration. Not secret. The server refuses to start without them |
| `ENTRA_API_URI` | Optional; default `api://<client id>` |
| `EMPLOYEE_SIGN_IN` | `off` runs anonymous interviews (employees type their name). Local development and CI only, never production |
| `ADMIN_EMAILS` | Comma-separated work emails of the HR admins who are always admins (only changed here, by IT). Required |
| `ADMIN_EMAIL_DOMAINS` | Domains that may be given access in the console's Access tab; default `jazz.com.pk` |
| `ER_EMAILS` | Employee Relations addresses emailed the same day a disclosure is made (plus console users with the ER role) |
| `ENTITIES` | JazzWorld's entities as `CODE:Name,...`; default JazzCash, Jazz Mobile, Enterprise, Teknosys, JLV, JazzSure |
| `CONSOLE_URL` | The console's address for links in alert emails sent by the nightly run (default: taken from the request) |
| `ADMIN_TOKEN_SECRET` | Signs admin sessions (8 hours) and interview sessions (3 hours). Required, at least 32 random characters |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | The mail server that sends admin sign-in codes (port default 587; `SMTP_SECURE=true` for 465; leave user and password out for a relay without login). Without `SMTP_HOST`, a local run prints codes to the backend log |
| `PORT` | API port (4000 locally) |
| `SKIP_SENTIMENT_MODEL` | `true` disables the local sentiment classifier |
| `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` | Send outbound calls (Groq, Anam) through a corporate proxy. Leave unset to connect directly |

Prisma also reads `backend/.env` by itself whenever the database client loads,
so values there apply even to scripts that don't load `.env` themselves.

### Frontend environment

Template: [`frontend/.env.example`](frontend/.env.example).

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | Optional. Leave unset: in production nginx forwards `/api` to the API, and locally Vite proxies it to `:4000`. Set it only to reach an API on another address |

## Deployment

### Production: JazzWorld OpenShift

Jazzmin runs on JazzWorld's OpenShift (project `people-org`) as three pods:
`jazzmin-web` (nginx, the only public Route), `jazzmin-api` (Node) and
`jazzmin-db` (PostgreSQL).

**CI/CD:**

1. A push to `main` on `AI-HR-JAZZWORLD/Jazzmin` runs GitHub Actions.
2. Actions tests the code, builds the images from
   [`backend/Dockerfile`](backend/Dockerfile) and
   [`frontend/Dockerfile`](frontend/Dockerfile), smoke-tests them together, and
   publishes them to `ghcr.io`.
3. Inside the cluster, `jazzmin-image-sync` picks up new images within about a
   minute and rolls them out. Database migrations run first.

GitHub never needs access to the cluster. A laptop deploy without GitHub is
also possible.

**Details and runbook: [`openshift/README.md`](openshift/README.md).**

### Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push and
pull request: it runs the backend tests against a Postgres service, builds the
frontend, builds both images and smoke-tests the three containers together
(nginx → API → Postgres, migrations, admin login). Images are published to
`ghcr.io`; only a merge to `main` is rolled out to the cluster.

### Database changes

Schema changes are versioned in `backend/prisma/migrations`. After changing
`schema.prisma`, create a migration against a development database with
`npx prisma migrate dev --name <change>` and commit it. On OpenShift, every
rollout applies pending migrations before the API starts.

## Admin console

Sign in at `/admin` with your work email. If you are an admin, Jazzmin emails a
6-digit code. The code works once, for 10 minutes, and stops after 5
wrong tries; a new one can be asked for after a minute, up to 5 an hour. The
server gives the same answer for any address, so the admin list can't be probed.
A session lasts 8 hours or until the tab is closed, and ends at once if the
person stops being an admin. Every console request is logged with the admin's
email. There is no shared password.

What each person sees depends on their role (`backend/src/access.js`):

| Role | Sees |
| --- | --- |
| **Group P&O** | Every interview, and the **Access** tab. The addresses in `ADMIN_EMAILS` are built-in Group P&O; only IT can change them |
| **HRBP** | Interviews of their entities only (an interview gets its entity when it is matched to HR data; until then only Group P&O sees it). Can add other HRBPs for their own entities |
| **Employee Relations** | Only **Incidents**: disclosures (harassment, misconduct, discrimination, threats, safety, ethics) made during interviews |

Disclosures never appear in the HR record. Their messages are stored as
`er_only`, kept out of the record fields and the farewell note, and the record
shows only "A disclosure was routed to Employee Relations". ER is emailed the
same day (`ER_EMAILS`, plus every console user with the ER role), with no
interview text in the email. People are added in the **Access** tab with an
official `@jazz.com.pk` address and are emailed how to sign in; nobody can change
their own access.

**Consent gate:** every interview ends with two fixed questions, "Is there
anything you want your manager to hear directly?" and "Anything for
leadership?". On the last screen the employee sees each line exactly as it would
be passed on and chooses **Share as written** or **Don't share**. Only shared
lines may ever leave HR. The console's other views:

- **Home:** four headline numbers for the quarter (exits interviewed,
  regrettable, main reason, need a conversation), what to look at first (open
  alerts and disclosures) and the latest finished exits.
- **Interviews:** every interview, with its insight headline. A finished one opens on
  its **exit record** (Tazeen's "Exit — one leaver" design): the written headline,
  four KPI tiles, how it happened (HR dates and interview events on one line, the
  window we could have acted in in amber), why in their words and ours (ranked
  reasons with push/pull, controllability, confidence and quotes that open the
  transcript at that minute), what would have kept them, the pattern, the line for
  the manager (consented only), and what's folded away (the restricted manager
  signal, opened with an audit entry; all quotes and the destination; candour and
  red flags). HR can confirm or correct the coding; that version is never
  overwritten. The full interview report (exit-form record, transcript, CSV) is
  one click away.
- **Insights:** the quarterly report in the order of Tazeen's sample: coverage,
  drivers among regrettable vs other exits, trigger timing against the pay review,
  "would have stayed if" levers, the manager heatmap (3+ coded exits in 12 months,
  pseudonymous codes), pay uplift by grade, destinations, alumni. Groups under 3
  show "<3" (and so does the next smallest), and under 10 a share reads "4 of 6".
- **Alerts:** Tazeen's rules (single regrettable manager exit, team repeat, manager
  threshold, team spike, pay review cluster, destination cluster), recomputed
  nightly and after every coding or HR upload. Each says why it fired, which exits
  count, who it goes to, whether the manager is told and what clears it. New ones
  email the entity's HRBPs (the rule and a link, nothing from the interview).
- **HR data:** download the Excel template, upload it, see every problem before
  anything is saved, commit, and roll back the latest upload. Interviews match
  their HR record by work email. Nucleus will fill the same tables later
  (`backend/src/hr/`).
- **Jazzmin, the console assistant** (the orb in the corner): talk or type.
  She answers questions with real numbers ("exit interviews in P&O from 1 Jan to
  1 Aug 2026") and about a single record or the report, citing the transcript
  minute; opens the right screen with the filters applied; guides people
  through the console's processes; and proposes actions (acknowledge an alert,
  send a record to the HRBP, share the consented line, re-run the analysis, give
  access) that only happen when the user presses Confirm. She only sees what the
  user's role may see; every number comes from a lookup in code
  (`backend/src/assistant/`). Her voice is Anam's (`ANAM_ASSISTANT_VOICE_ID`, default
  the English interview voice) with the face hidden; speech-to-text is Groq
  Whisper. The voice session runs only while her panel is open.

**How an exit is coded** (`backend/src/insights/`): after an interview finishes, in
the background, (1) the AI reads the HR-visible transcript in English with the name
removed and codes the reasons, events, levers, manager signal, destination and
candour, with exact quotes; every quote is checked against the message it cites and
dropped if it isn't there; (2) code joins in the HR facts (months since promotion,
internal moves declined, trigger to resignation, pay review timing, counter-offer);
(3) the AI writes the headline from those facts, and any number not in a fact sends
it back (a fixed template after two misses). Numbers on every page are computed by
code, never by the model.

The demo data (20 fictional leavers across six entities, with HR records, built
from `backend/demo/`) loads into a local database with
`node scripts/demo-seed.js` and comes out with `--remove`.

## API

| Method & path | Purpose |
| --- | --- |
| `GET /api/interview/languages` | Languages the welcome screen offers |
| `GET /api/interview/auth-config` | Microsoft sign-in settings for the welcome screen (`null` when sign-in is off) |
| `GET /api/interview/me` | The signed-in employee, and whether they have already completed an interview |
| `POST /api/interview/start` | Create a session (`language`, fixed for the session) and return the opening question (`questionId`) and the session's `interviewToken`. Needs the employee's Microsoft token; refused (409) if they already completed one |
| `POST /api/interview/:id/message` | Submit an answer (`answerText`, `replyTo`) and get the next question |
| `POST /api/interview/transcribe` | Raw audio body → Groq Whisper text (`?lang=ur` or `tr` for another language) |
| `POST /api/interview/:id/complete` | Finalise: consolidation, ranked reasons, farewell note (`endReason: "timeout"` for idle) |
| `POST /api/avatar/session-token` | Short-lived Anam session token |
| `POST /api/admin/code` | Email a sign-in code to an admin address (`email`) |
| `POST /api/admin/verify` | Exchange the code (`email`, `code`) for an admin session token (8 hours) |
| `GET /api/admin/access` | Who can open the console, with role and entities |
| `POST /api/admin/access` | Give access (`email`, `role`: group_po, hrbp or er, `entityCodes` for an HRBP) |
| `PATCH /api/admin/access/:email` / `DELETE` | Change or remove someone's access |
| `GET /api/admin/incidents`, `GET`/`PATCH /api/admin/incidents/:id` | Employee Relations only: disclosures, their messages, status and notes |
| `GET /api/admin/exits/:id` | The exit record, built and redacted on the server |
| `POST /api/admin/exits/:id/reveal` | The restricted manager signal (each read is audited) |
| `PATCH /api/admin/exits/:id/coding` | HR confirms or corrects the coding (a "human" version) |
| `POST /api/admin/exits/:id/ask` · `/send` · `/share-consent` · `/recode` | Ask about the record; send to the entity's HRBPs; email the consented line to the manager; re-run the coding |
| `GET /api/admin/insights?quarter=2026-Q3&entity=&department=` · `POST /api/admin/insights/ask` | The quarterly report; ask about it |
| `GET /api/admin/alerts` · `POST /api/admin/alerts/recheck` · `PATCH /api/admin/alerts/:id` | Alerts, a re-run of the rules, and status changes |
| `GET /api/admin/hr/template` · `POST /api/admin/hr/upload` · `POST /api/admin/hr/batches/:id/commit` · `/rollback` · `/discard` · `GET /api/admin/hr/status` | The HR Excel upload (Group P&O uploads) |
| `GET`/`POST /api/interview/:id/consent` | The consent lines on the last screen, and the employee's share/decline choice |
| `GET /api/admin/trends` | Dashboard aggregates |
| `GET /api/admin/interviews` | Interview list |
| `GET /api/admin/interviews/:id` | Full report for one interview |
| `GET /api/health` | Health check |

Every `/api/interview/:id/...` call must carry that interview's `interviewToken`
(`Authorization: Bearer …`). Speech-to-text and the avatar token accept the
employee's Microsoft token or an interview token. Admin calls carry the admin
session token.

## Code map

- [`backend/src/routes/interview.js`](backend/src/routes/interview.js): turn
  handling, wrap-up rules, incident flagging, `/complete`.
- [`backend/src/services/interviewAI.js`](backend/src/services/interviewAI.js):
  every prompt (next turn, consolidation, farewell), plus the repeat and
  script-reading guards and the fallback questions.
- [`backend/src/services/groq.js`](backend/src/services/groq.js): Groq client,
  rate-limit backoff, JSON retry, Whisper.
- [`backend/src/taxonomy.js`](backend/src/taxonomy.js): exit-form answer lists
  (primary reasons, deep-dive factors, etc.).
- [`backend/src/offTopic.js`](backend/src/offTopic.js): nonsense detection and
  re-ask lines.
- [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma): data model.
  JSON-shaped fields are stored as text and converted by `jsonField.js`.
- [`frontend/src/components/ChatStage.jsx`](frontend/src/components/ChatStage.jsx):
  the voice loop (mic, pause detection, transcription, speaking, idle timeout).
- [`frontend/src/anamAvatar.js`](frontend/src/anamAvatar.js): the avatar
  connection.
- [`frontend/src/components/admin/`](frontend/src/components/admin/): admin
  views and their shared helpers.

## Known limitations

- **Sentiment is neutral in production.** The local sentiment classifier is
  disabled in the OpenShift image (`SKIP_SENTIMENT_MODEL=true`, and the package
  isn't installed there): it needs extra memory and downloads its model from the
  internet. Mood labels are therefore always "neutral".
- **Tests cover the console, not the conversation.** `npm test` in `backend/`
  (Node's test runner, needs a Postgres test database in `DATABASE_URL`) covers
  access scoping, redaction, HR import, insights, alerts and the assistant. The
  interview's AI turns have no automated tests.
- **Third-party processing.** Interview transcripts and audio are processed by
  Groq and Anam.
