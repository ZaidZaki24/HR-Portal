# Ascend — AI-powered Learning Experience Platform

A multi-tenant enterprise LXP. It measures an employee's current capability
against their organisation's functional competency framework, has an AI coach
author a personalised week-by-week learning journey from that measurement,
delivers the learning (including SCORM, natively), and adapts the journey as
evidence comes in.

One deployment serves several client organisations; JazzWorld is one tenant
among them, and the seeded data below belongs to it.

```bash
npm install
cp .env.example .env.local
docker compose up -d           # Postgres+pgvector, Redis, MinIO
npm run db:migrate
npm run dev                    # http://localhost:3100
```

**[SETUP.md](SETUP.md) is the operational guide** — where your AWS keys go
(and why they are yours rather than each client's), the two secrets to
generate, why there are two database URLs, and how to check a deployment is
actually able to run.

Sign in at `/login`. Seeded accounts:

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@jazz.com.pk` | `zaid1234` |

Learners come from the Microsoft directory: **Admin → People → Sync from
Microsoft Teams** imports every active `@jazz.com.pk` employee (set
`MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`; the app registration needs
`User.Read.All`). With `LEARNER_EMAIL_SIGNIN=true`, learners sign in with their
work email alone — convenient for a pilot, but anyone who knows a colleague's
email can sign in as them, so switch it off before wider use. Administrators
always use a password. Set `AUTH_SECRET` before this is reachable by anyone else.

---

## Access model

Two roles, enforced in three places so no single omission opens a hole.

`src/middleware.ts` runs on every non-static request. An unauthenticated request
to any learner or admin screen is redirected to `/login?next=…`; `/admin*` is
refused to learners. API routes are never redirected — a caller expecting JSON
gets JSON — so `/api/*` passes through to handlers that gate themselves with
`apiUser()` / `apiAdmin()`, and `/api/admin/*` additionally carries a
middleware-level admin check.

Sessions are HMAC-SHA256-signed cookies (`src/lib/auth.ts`), built on
`crypto.subtle` alone so the identical code runs in Edge middleware and in Node
route handlers. Passwords are scrypt-hashed with a per-user salt and compared
with `timingSafeEqual`. An unknown email and a wrong password return the same
message, so the form cannot be used to enumerate accounts.

Every learner has their own record at `data/learners/<userId>.json`. Reads and
writes go through `getState(userId)` / `mutateState(userId, fn)`, and
`mutateState` serialises read-modify-write per learner — a SCORM course firing
initialise, commit and terminate near-simultaneously cannot lose a write.

## The competency model is role-based

A **job role** owns the competencies expected of it and the level each is
expected at (`data/roles.json`, edited at **Admin → Roles & competencies**).
Every learner assigned to that role inherits those expectations, which is what
turns a measured level into a gap:

- `/competencies` shows *Expected of a {role}* — measured level against expected
  level for each requirement, with critical ones flagged.
- `/journey` pre-selects the role requirements the learner has not yet reached,
  and defaults the plan's target to the level the role expects.
- Org analytics compute `gap_to_target` from these requirements. A learner with
  no job role still gets assessments and journeys; they simply have nothing to be
  measured *against*, and the admin overview says so.

Validation refuses a requirement pointing at a competency that does not exist, the
same competency listed twice, a target level off the 1–5 scale, or deleting a role
somebody still holds.

---

## The product principle

The platform is not a catalogue with a search box. Every screen answers *what
should I do next, and why*. That is enforced structurally:

**No journey is generated until capability has been measured.** `POST /api/plan`
returns `409` if the learner has no assessment on record, or if their latest
assessment did not cover a competency they are asking a journey for. There is no
route to a plan that starts from a self-rating.

## The journey

**1 · Choose** (`/journey`) — pick functional competencies from the framework.
Each card shows the current measured level if there is one. Self-rating is
captured alongside, never instead of measurement.

**2 · Assess** — four adaptive items per competency, interleaved so nobody
answers five questions on one topic in a row. Correct answers raise difficulty,
wrong answers lower it. Scoring is difficulty-weighted, so handling one level-5
scenario counts for more than three level-1 questions. Rationale is shown after
every answer — it is a learning experience, not an exam.

**3 · Diagnosis** — measured level, target, gap size, and a plain-language
explanation built only from what the run actually evidenced: strengths
demonstrated, development areas that came apart, and sub-skills the ladder never
probed (treated as unproven rather than assumed). Where a self-rating overshoots
the measurement by two levels or more, it is flagged and the journey re-checks
early.

**4 · Goals** — target level per competency, deadline in weeks, minutes per day,
study days per week, preferred formats, and the objective in the learner's own
words. A live feasibility panel shows the trade-off *before* they commit.

**5 · The journey** (`/plans/[id]`) — a week-by-week plan in three acts:
**Build the Foundation → Apply the Skill → Demonstrate the Skill**. Every week
has a milestone stated as observable behaviour and a checkpoint. Every activity
is sized to fit one sitting at the learner's stated daily minutes.

**6 · Learn** — `/learn/[id]` for hosted practice briefs and third-party content,
`/scorm/[id]` for tracked courses. Completion flows back into the journey.

**7 · Adapt** — the journey changes as evidence arrives (see below).

## What makes the AI trustworthy

The coach runs on Claude Opus 5 via Amazon Bedrock, with adaptive thinking and
structured output. Three constraints make its output dependable rather than
merely plausible:

- **It can only schedule from the approved catalogue, by resource id.** Any
  activity referencing an id that does not exist is dropped; if more than 40% of
  a plan is unresolvable the whole thing is rejected and the rule-based planner
  runs instead. It cannot invent a course, a provider or a URL.
- **The arithmetic is ours, not the model's.** Gap sizing and feasibility are
  recomputed server-side from the framework's benchmark hours. The agent
  contributes judgement and prose. Where its verdict is more cautious than ours,
  the cautious one wins.
- **It pushes back on impossible asks.** If the measured gap needs more hours
  than the calendar buys, the verdict is `not-feasible`, the journey is built to
  the highest-value part that fits, and three costed options are offered: narrow
  the scope, extend the timeline, or raise the daily commitment.

**"Why this plan?"** appears on every journey — a short, user-facing explanation
of what the assessment showed and how the learner's time shaped the structure.
It never exposes internal reasoning.

## The adaptation engine

`src/lib/adapt.ts` is deterministic and evidence-based. One pass makes at most
one change, and records what changed and why:

| Trigger | What happens |
|---|---|
| A newer assessment moves the baseline | Foundation content reduced where the level rose; practice added where it fell |
| Two or more activities ahead of pro-rata schedule | Earliest remaining foundation item removed, a harder activity added |
| Below 60% of expected progress | Heaviest low-value foundation item dropped so the essential path still fits |
| SCORM score below the package's mastery threshold | Practice added rather than moving on |
| Nothing warrants a change | Returns `{ adaptation: null, reason }` — the UI says "you're on track" rather than inventing activity |

## SCORM

A real implementation, not a viewer. Upload a `.zip` in Framework admin and the
platform unzips it, finds `imsmanifest.xml` at any depth (wrapped exports
included), detects SCORM 1.2 versus 2004 from `schemaversion`, walks the
organisation tree for the SCO list, honours `xml:base`, and rejects archive
entries that would escape the package directory.

`src/lib/scorm-runtime.ts` implements both run-time APIs. A SCO finds its LMS by
walking `window.parent` for `API` (1.2) or `API_1484_11` (2004); the player
publishes both **before** the iframe is created, so either generation binds with
no shim inside the course. The adapter covers the full data model, read-only
element rejection (error 403), `_children` and `_count` queries, session-time
roll-up into `total_time`, attempt counting, and resume through `entry`,
`lesson_location` and `suspend_data`.

When a course reports completion, the matching journey activity closes
automatically and the learner is offered the next activity without leaving the
platform.

## The framework is data

The competencies, level descriptors, benchmark hours per level and the content
catalogue are all editable JSON, exposed in `/admin`. The ten seeded
competencies are demo data matching the brief's examples — paste your official
framework in and every assessment, journey and SCORM mapping follows. No code
change.

## The admin console

`/admin`, admin-only, with its own shell.

| Screen | What it does |
| --- | --- |
| **Overview** | Computed org metrics, weakest competencies, gaps against role targets, a configuration audit that flags roles without requirements / competencies under five items / learners without a role, and the demonstration-data control. |
| **Analytics** | Prompt-based analytics plus four standing dashboards. |
| **People** | Create, edit, deactivate and delete accounts; set access level; assign job roles; reset an individual's learning progress. Guards prevent removing the last administrator or self-deletion. |
| **Roles & competencies** | Create and edit job roles and the competencies + target levels + critical flags each requires. |
| **Framework & content** | Edit the competency framework and the approved catalogue as validated JSON; inspect coverage. |
| **Content discovery** | Run an agentic web-search sweep for a competency and level band; approve or reject each candidate. |
| **Assessment bank** | Per-competency, per-difficulty coverage matrix; agent-authored new items with review before use; retire items. |
| **SCORM packages** | Upload, map to competencies, inspect tracking. |

### Prompt-based analytics

`POST /api/analytics` with a question. The agent's *only* job is to turn it into
a typed `AnalyticsSpec` — a metric, a grouping and filters. `src/lib/analytics.ts`
then executes that spec against every learner record. **The agent never produces
a number.** Any id it invents is discarded before execution, so a bad answer can
only ever be the wrong question, never invented arithmetic. Every result carries
the method used to derive it.

Metrics: learners, average measured level, competencies measured, journey
completion, learning minutes, items completed, assessments taken, gap to role
target. Dimensions: competency, job role, department, level, ISO week, overall.

### Agentic content discovery

`POST /api/content/discover` runs two steps: Claude searches the live web with
the `web_search_20260209` server tool, then a second structured-output pass
normalises what it found into catalogue candidates. The URLs the search actually
returned are stored on each candidate so an administrator can audit where a
recommendation came from. Nothing enters the catalogue until it is approved;
approved items are marked `discovered: true` and keep the agent's stated reason.

### Dynamic assessment authoring

`POST /api/assessment/generate` writes items against a competency's level
descriptors, is shown the existing bank so it does not repeat itself, and every
returned item is structurally validated before an administrator sees it — a
correct answer that is not among the options, a "select all" item with a single
answer, or a duplicate stem is discarded rather than shipped. Items reach the
live bank only on an explicit second call carrying the approved set.

### Demonstration data

The analytics screens have nothing to show until the platform has been used, so
**Admin → Overview** has an explicit *Generate demonstration data* action. It
writes synthetic assessment results and journeys for the seeded accounts through
the same scoring and the same planner a real learner goes through. It is labelled
as synthetic wherever it appears and can be cleared. The platform never
fabricates a learner record on its own.

---

## Running without AWS credentials

Usable with no AWS keys. A deterministic planner produces the journey, the
fixed dashboards compute locally, and assessments, SCORM tracking and every
admin screen work normally. What needs Bedrock is the part that writes:
plan authoring, the coach, dynamic assessment items, and free-text analytics.
Each of those says so in place rather than failing silently.

Content discovery additionally needs a web search provider — see
[SETUP.md](SETUP.md). Without one it reports that it is unconfigured rather
than inventing catalogue entries.

## Design system

Light by default with a fully designed dark mode — surfaces lift rather than
invert, the deep teal brand brightens to stay readable on dark, and every
semantic colour is re-chosen against a dark ground. The learner's choice (light / dark /
system) persists and is applied before first paint.

Tokens live in `src/app/globals.css`; components in `src/components/ui/`
(`primitives`, `forms`, `data`, `feedback`, `learning`). Base styles sit inside
`@layer base` so Tailwind utilities always win — an unlayered `button { color:
inherit }` silently defeats every text-colour utility on real buttons.

Accessibility: skip link, visible focus rings on everything, focus trapping in
modals and drawers, `aria-live` on assessment feedback, labelled icon buttons,
semantic tablists, and charts backed by text alternatives.

## Layout

```
data/                        editable framework + runtime store (JSON)
  competencies.json          the functional competency framework
  questions.json             the adaptive assessment item bank
  resources.json             the approved content catalogue
  users.json                 accounts (generated on first run)
  roles.json                 job roles and their competency requirements
  candidates.json            discovered content awaiting approval
  learners/<userId>.json     one learning record per person
public/scorm-packages/<id>/  extracted SCORM content (generated)
src/lib/
  types.ts                   domain model
  auth.ts                    Edge-compatible signed sessions
  passwords.ts               scrypt hashing
  people.ts                  users and job roles
  session.ts                 requireUser / requireAdmin / apiUser / apiAdmin
  assessment.ts              adaptive selection + difficulty-weighted scoring
  planner.ts                 gap analysis, feasibility, three-act rule-based planner
  agent.ts                   Claude: planning, coaching, analytics specs,
                             content discovery, assessment authoring
  analytics.ts               deterministic execution of an AnalyticsSpec
  adapt.ts                   the adaptation engine
  derive.ts                  next-best-step, notifications, achievements, views
  scorm.ts                   unzip, manifest parsing, extraction
  scorm-runtime.ts           SCORM 1.2 / 2004 run-time API
  store.ts                   per-learner file store, serialised read-modify-write
src/middleware.ts            route protection and the admin boundary
src/app/(learner)/           learner screens
src/app/admin/               admin console
src/app/api/                 route handlers
src/components/              UI (`ui/` is the design system, `admin/` the console)
```

## Notes for whoever picks this up

- **The store is JSON files on local disk.** Right for a pilot, wrong for a
  rollout: it does not survive a serverless filesystem, does not replicate, and
  serialises writes in one process only. `src/lib/store.ts` and
  `src/lib/people.ts` are the only modules that touch persistence, and
  `LearnerState` / `User` / `JobRole` are the schema you would build. Nothing
  above that layer knows where the data lives.
- **`AUTH_SECRET` has a development fallback.** Fine locally; anyone who knows
  the default can mint a session. Set it before the platform is reachable by
  other people.
- **Seeded passwords are in this README.** Delete or change those accounts before
  a pilot with real employees.
- **Catalogue URLs point at provider and publisher pages**, not deep links, so
  they do not rot. Replace them with your licensed deep links in `/admin`.
- **Third-party content is launched, not embedded.** The learning player says so
  explicitly rather than pretending to observe progress inside someone else's
  platform. Hosted practice briefs and SCORM are tracked for real.
- **Certifications are an empty state on purpose** — nothing awards them yet, and
  inventing them would be worse than showing the gap.
