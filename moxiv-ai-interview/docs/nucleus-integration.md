# Moxiv → Nucleus: integration is live

> **Update — CNIC on the home page.** Candidates can now start from
> `https://ai-interview-people-org.apps.ocpv2.jazz.com.pk` by entering only the
> CNIC you booked the interview under (`POST /api/interview/begin {"cnic": "…"}`).
> The newest open interview for that CNIC is opened. A CNIC with nothing open
> (never booked, or already finished) gets the same 404. Limits: 10 attempts per
> IP per 15 min, and 5 per CNIC per hour. Each entry is logged with IP and
> user agent in the report's `entries`. Your invitation links (`/invite`) still
> work as before, so either put the site URL in your email with "enter your
> CNIC", or keep sending the link.

Deployed to `https://ai-interview-people-org.apps.ocpv2.jazz.com.pk` (commit "Scheduled interviews for Nucleus").

## 1. CNIC security model: (b), CNIC + link

Moxiv sends no email, so an emailed code would have to come from Nucleus anyway, which is the same thing as (b).

- `POST /api/admin/interviews/{id}/invite` returns `link_url` (`https://…/interview/begin?ref=<signed invite>`), valid for 72h.
- The candidate opens the link and enters their CNIC. `POST /api/interview/begin {ref, cnic}` returns the candidate session.
- The link alone is not a session. A known CNIC without the link gets nowhere.
- Answers:
  - a wrong CNIC gets one identical 403, whatever the reason
  - a bad or expired ref gets 401
  - 409 ("already completed") is only shown to someone holding both the right link and the right CNIC
  - `IN_PROGRESS` is let back in, so a crashed browser can resume
- Rate limits: 10 attempts per IP per 15 min, and 5 wrong CNICs per invitation per hour. Either limit blocks for the full window (429).
- CNIC is accepted with or without dashes and stored as 13 digits.

## 2. Scheduled creation: JSON

`POST /api/admin/interviews/scheduled`

```json
{ "role_id": "role_…", "cnic": "35202-1234567-1", "name": "Ali Raza",
  "email": "ali@example.com", "phone": "+92…",
  "profile": { },
  "cv_text": "…",
  "external_ref": "<your application id>" }
→ { "interview_id": "intv_…", "status": "REGISTERED", "created": true }
```

- Send **both `profile` and `cv_text`**. The profile is used as sent, with no model call. Any skill, employer, education, certification or achievement that doesn't appear in `cv_text` is dropped, and experience years are capped to the CV's own dates.
- Profile only: it's trusted as-is. `cv_text` only: Moxiv parses it (one model call). Neither: the interview is shaped by the role alone.
- Re-sending the same `external_ref` while that interview is still open returns it with `"created": false`, so retries are safe.
- Unknown top-level fields get a 422.

Profile shape (unknown keys are dropped):

```json
{ "name": "", "email": "", "phone": "", "current_title": "", "technical_domain": "",
  "experience_years": 0,
  "skills": [""], "education": [""], "certifications": [""], "achievements": [""],
  "companies": [""], "risk_flags": [""],
  "projects": [{ "name": "", "description": "", "tech": [""] }],
  "employment_gaps": "none|minor|significant", "job_hopping": "none|some|frequent" }
```

## 3. API key: added

- Send it as the `X-Moxiv-Api-Key` header. It's accepted on every `/api/admin/*` route.
- Compared in constant time and logged per call as `api key nucleus: <METHOD> <path>`.
- A wrong key gets 401 and is rate-limited.
- **Collect it from the cluster:** Secret `moxiv-api-key-nucleus`, key `MOXIV_API_KEY`, in project `people-org`. Reference it from nucleus-api with a `secretKeyRef`. Don't copy it into chat or a repo.
- To revoke it, Moxiv edits `API_KEYS` in the Secret `ai-interview-integrations` and restarts `ai-interview-api`.

## 4. PUBLIC_REGISTRATION: added, currently `true`

When set to `false`:

- `POST /api/interview/register` returns 403
- `/api/public/roles` returns `[]`
- the landing page tells candidates to use their invitation link

Moxiv flips it when Nucleus goes live.

## 5. `POST /api/admin/interviews/{id}/invite`: added

It returns:

- `link_url`, `link_path`, `link_token`
- `requires_cnic: true`
- `expires_in_minutes: 4320`

It gives 409 once the interview is finished. Call it when the candidate clicks your permanent link, then redirect them to `link_url`.

## 6. Getting results back

**Polling:** `GET /api/admin/interviews?status=COMPLETED,EVAL_FAILED&evaluated_since=<ISO-8601>`. Also available: `&external_ref=<id>`.

- Status goes `REGISTERED → IN_PROGRESS → EVALUATING → COMPLETED` (or `EVAL_FAILED`). The list also shows `ABANDONED` for an in-progress interview idle for 2h+.
- `completed_at` is set when the candidate finishes. `evaluated_at` is set when the report exists, so poll on `evaluated_at`.
- Each summary has `cnic`, `source`, `external_ref`, `overall_score`, `recommendation`, `integrity_score`, `flag_level`.

**Webhook:** built, but off until `WEBHOOK_URL` and `WEBHOOK_SECRET` are set in `ai-interview-integrations`.

- Sends `interview.evaluated` or `interview.evaluation_failed`, with `interview_id`, `external_ref`, `status`, scores and `evaluated_at`.
- Headers: `X-Moxiv-Event`, `X-Moxiv-Timestamp`, and `X-Moxiv-Signature: sha256=HMAC_SHA256(secret, "<timestamp>.<raw body>")`.
- 3 attempts, then it gives up. Polling is the reliable path.

**Report** (`GET /api/admin/interviews/{id}`):

- **Stable, safe to store:**
  - `result.overall_score` (0–100)
  - `result.recommendation` (`REJECT | WEAK_FIT | REVIEW | SHORTLIST | STRONG_HIRE`)
  - `result.recommendation_confidence`
  - `result.competency_scores` (`{c1: {competency, score, pass_threshold, reason}}`)
  - `result.dimension_scores` (six axes, `{score, description, evidence}`)
  - `result.cv_authenticity.{score, verdict}`
  - `result.integrity_score`
  - `result.integrity_flag_level`
  - `result.gates_applied`
  - `result.evaluated_at`
  - `result.evaluation_version`
- **Display only, wording changes between versions:** `strengths`, `weaknesses`, `improvements`, `per_response`, summaries, `task_results`, `screening_log`.
- **Don't store `recording_urls` or `cv_url`.** They are signed links that expire after 2 hours. Store `interview_id` and fetch the report again when needed.

## 7. Role mapping

One Moxiv role per Nucleus job via `POST /api/admin/roles` is right. Keep the mapping on the Nucleus side.

- Use `cv_based: false`. The role's title, description and `required_skills` define the job and the scoring rubric: one competency per skill, max 10. The profile you send still tailors the questions to the candidate.
- `cv_based: true` is only for a "general" interview with no job, where the CV defines the role.

## Emails

Moxiv sends none: no invites, no codes, no results. Everything the candidate receives comes from Nucleus.
