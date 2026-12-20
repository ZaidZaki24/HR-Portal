# Nucleus: run AI interviews entirely from Nucleus

**Goal:** HR never opens Moxiv. Scheduling, invitations, status and results all live in Nucleus. Moxiv is only the place candidates go to take the interview.

- Candidate site: `https://ai-interview-people-org.apps.ocpv2.jazz.com.pk` (CNIC box only; public CV upload is off; no admin link)
- API, in-cluster: `http://ai-interview-api:8000`, header `X-Moxiv-Api-Key` (Secret `moxiv-api-key-nucleus`). The admin API is **only** reachable this way: through the public address `/api/admin/*` returns 404
- API reference: `docs/nucleus-integration.md` in the Moxiv repo

**Keep the API key server-side only.** Every Moxiv call goes through nucleus-api. The key must never reach the browser bundle.

## 1. Roles: sync from Nucleus jobs

- Job opened → `POST /api/admin/roles`:
  ```json
  { "title": "", "department": "", "experience_level": "", "description": "<the JD>",
    "required_skills": ["max 10"], "total_questions": 10, "language": "en-US",
    "cv_based": false, "is_active": true }
  ```
- Job edited → `PUT /api/admin/roles/{role_id}` (same body).
- Job closed → `PUT` with `is_active: false`. Don't delete the role: past reports keep their own copy either way, but keeping it preserves the mapping.
- Store `role_id` on the job.
- `required_skills` becomes the scoring rubric: one competency per skill. Pick the 3–10 skills that matter most.
- `language` is `en-US` or `ur-PK`.

## 2. Scheduling: a button on the candidate

Add **"Schedule AI interview"** on shortlisted candidates. It calls `POST /api/admin/interviews/scheduled` with:

- `role_id` (from the job)
- `cnic`, `name`, `email`, `phone`
- `profile` and `cv_text` (both)
- `external_ref` = your application id

Store `interview_id` on the application. Re-clicking with the same `external_ref` is safe: you get the same interview back.

## 3. Invitation email: sent by Nucleus

Moxiv sends nothing. The email should say:

- Go to https://ai-interview-people-org.apps.ocpv2.jazz.com.pk and enter your CNIC.
- Use Chrome on a laptop with camera and microphone, in a quiet room. The interview takes about 30–40 minutes and is recorded.
- Deadline, if you set one.

Optionally also include your permanent link, which mints `POST /interviews/{id}/invite` at click time and redirects to `link_url`.

**During testing, only schedule staff CNICs and emails.**

## 4. Status on the application

Poll `GET /api/admin/interviews` every ~3 minutes. Filter with `external_ref=…` for one application, or read the whole list, which is small. Map `summary.status` to Nucleus labels:

| Moxiv status | Show in Nucleus |
|---|---|
| `REGISTERED` | Invited |
| `IN_PROGRESS` | In interview |
| `ABANDONED` | Left mid-interview (2h+ idle) |
| `EVALUATING` | Scoring |
| `COMPLETED` | Result ready |
| `EVAL_FAILED` | Scoring failed (use Re-score) |

Useful summary fields for lists:

- `overall_score`, `recommendation`, `integrity_score`, `flag_level`
- `progress` (answered / total questions)
- `environment_status`, `room_review`
- `started_at`, `completed_at`, `evaluated_at`

## 5. Result page in Nucleus

Fetch `GET /api/admin/interviews/{id}` **fresh every time HR opens it**. Don't cache the media links in it: they expire after 2 hours.

Show, top to bottom:

1. **Verdict**
   - `result.overall_score` (0–100)
   - `result.recommendation`: STRONG_HIRE / SHORTLIST / REVIEW / WEAK_FIT / REJECT
   - `result.recommendation_confidence`
   - `result.gates_applied`: why a recommendation was lowered
2. **Score breakdown**: `result.score_breakdown` (competencies, dimensions and CV authenticity, each with weight and contribution).
3. **Skills**: `result.competency_scores` (per required skill: `competency`, `score`, `pass_threshold`, `reason`).
4. **Six dimensions**: `result.dimension_scores`, covering technical_depth, correctness, reasoning, communication, confidence and problem_solving (`score`, `description`, `evidence`).
5. **CV check**: `result.cv_authenticity` (`score`, `verdict`, verified / unverified / contradicted claims).
6. **Strengths / weaknesses / improvements**: `result.strengths`, `result.weaknesses`, `result.improvements`, each with a quoted piece of evidence.
7. **Answer by answer**: `result.per_response` (question, score, verdict, analysis, quote), plus the full Q&A in `history`.
8. **Integrity**
   - `result.integrity_score` and `result.integrity_flag_level`
   - `integrity.events`: tab switches, leaving full screen, copy/paste, with times
   - `result.environment_review`: the AI check of the room photos
9. **Room scan**: `screening_log.environment.status` and `screening_log.captures[].url` (photos, with per-photo findings).
10. **Recording**: `recording_urls[]` (video, playable in a `<video>` tag; seeking works).
11. **Exercises**: `task_results` and `result.task_score`.
12. **Entries**: `entries[]` records how and from which IP the candidate got in. Show it to HR, since a CNIC alone opened it.

### Media links

`recording_urls`, `cv_url` and `screening_log.captures[].url` come back as paths (`/api/media/<signed token>`).

- Prefix them with `https://ai-interview-people-org.apps.ocpv2.jazz.com.pk` so the recruiter's browser can load them. Your in-cluster Service URL isn't reachable from a browser.
- Allow that host in Nucleus's CSP: `media-src` and `img-src`.

## 6. Actions for HR (buttons on the result page)

| Button | Call |
|---|---|
| Re-send / fresh link | `POST /api/admin/interviews/{id}/invite` |
| Re-score | `POST /api/admin/interviews/{id}/evaluate`. Also closes out an ABANDONED interview, scored as incomplete |
| Re-check room photos | `POST /api/admin/interviews/{id}/environment-review` |
| Interview again | `POST /api/admin/interviews/{id}/again`. Returns a **new** `interview_id` with the same CNIC and `external_ref`; store it as the current interview |
| Delete | `DELETE /api/admin/interviews/{id}`. Removes the recording, photos and report permanently; put a confirm step in front of it |

## 7. Access in Nucleus

Only HR / hiring roles should see AI interview results and recordings. Every recording view is fetched through nucleus-api, which checks the user's role before returning the report.

## No Moxiv admin panel

Moxiv has no admin pages and no password sign-in. Everything above goes through the API with Nucleus's key, so Nucleus is the only place HR manages interviews.
