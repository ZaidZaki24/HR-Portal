# Moxiv Enterprise — Complete Technical Design Document

**Version 2.0 · Multi-Tenant AI Interviewing Platform**

> This document is the engineering blueprint for **Moxiv Enterprise**, the multi-tenant
> evolution of the original single-tenant Moxiv AI Interview platform. It reuses the
> existing AWS architecture (WAF → ALB → ECS → FastAPI → SQS → Bedrock → Polly, plus S3
> and DynamoDB) and adds new AWS services **only where a feature is impossible without
> them**. Every addition is justified inline.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Complete Folder Structure](#2-complete-folder-structure)
3. [Every Backend Endpoint](#3-every-backend-endpoint)
4. [Complete AWS Architecture](#4-complete-aws-architecture)
5. [Complete Database Documentation](#5-complete-database-documentation)
6. [Authentication & Tenancy Flow](#6-authentication--tenancy-flow)
7. [Complete Interview Flow](#7-complete-interview-flow)
8. [AI Flow](#8-ai-flow)
9. [Worker Flow](#9-worker-flow)
10. [Deployment Documentation](#10-deployment-documentation)
11. [Security Documentation](#11-security-documentation)
12. [Load Testing](#12-load-testing)
13. [Costing](#13-costing)
14. [Project Timeline](#14-project-timeline)

---

## 1. Project Overview

### 1.1 Purpose

Moxiv Enterprise is an AI-driven technical interviewing platform delivered as **multi-tenant
SaaS**. A candidate uploads a CV; the platform parses it, matches it against an HR-authored
Job Description and competency framework, generates an adaptive technical interview delivered
by an AI avatar, monitors interview integrity throughout, and produces an evidence-based
hiring recommendation. Multiple client companies use the **same product** on isolated tenants.

### 1.2 What changes from the original Moxiv

| Aspect | Original Moxiv (v1) | Moxiv Enterprise (v2) |
|---|---|---|
| Tenancy | Single tenant (Jazz) | Multi-tenant, one isolated tenant per client org |
| Auth | CNIC + OTP (Pakistan-only) | Candidate: unique invite link (magic-link token) + face capture. No OTP, no gov ID. Staff: Cognito + SSO |
| Domains | Hardcoded Jazz verticals (`JAZZCASH`, `TEKNOSYS`…) | HR-authored Job Descriptions + competency frameworks per tenant |
| Questions | Domain-templated + fallbacks | Generated per candidate from CV + domain + JD |
| Interviewer | Text/voice | Voice + **visual AI avatar** (real-time) |
| Integrity | Minimal | Full identity/device/screen/environment/behavioral monitoring |
| Scoring | Fixed 3-area domain rubric | Per-competency, evidence-tagged, weighted per HR rubric |
| Ranking | Per-domain | Per-role relative ranking + percentiles + side-by-side |
| Output | Score + dashboard | Evidence report, CRM, analytics, copilot, talent intelligence |

### 1.3 Business Flow

```
CV upload → resume parsed → matched vs JD & competencies (HR-authored)
  → adaptive questions generated (CV + domain + JD)
  → AI avatar conducts interview
  → integrity monitoring runs throughout
  → responses evaluated vs JD & competencies
  → evidence-based report + relative ranking delivered to recruiter
```

### 1.4 User Roles

| Role | Scope | Auth |
|---|---|---|
| **Candidate** | One interview session in one tenant | Unique invite link (signed token) → face capture → short-lived JWT |
| **Recruiter** | Jobs, candidates, pipeline, reports within their tenant | Cognito (email/password or SSO) |
| **Hiring Manager** | Read + decision on assigned jobs | Cognito |
| **Tenant Admin** | Users, roles, branding, JD/competency config, integrations | Cognito |
| **Platform (Super) Admin** | Cross-tenant operations, provisioning, billing | Cognito + MFA, separate pool |

### 1.5 Feature Set (mapped to sections)

Core hiring flow (§7), candidate & job input (§2, §3, §5), adaptive interview engine (§7, §8),
evaluation mechanism (§8, §9), integrity & anti-cheating (§4, §7), hiring workflow & automation
(§3, §5), analytics & talent intelligence (§3, §4), platform/admin/trust (§4, §6, §11).

### 1.6 Tech Stack

- **Frontend:** React / Next.js, WebRTC client, avatar renderer (audio-driven lip-sync).
- **Backend:** FastAPI (Python) on ECS Fargate — `app.py` (API) + `worker.py` (SQS consumer).
- **AI:** Amazon Bedrock (Claude — question generation, evaluation, ranking, copilot).
- **Voice:** Amazon Polly (TTS), Amazon Transcribe (STT, streaming).
- **Media:** Amazon Kinesis Video Streams (WebRTC) for real-time avatar + frame capture.
- **Integrity vision:** Amazon Rekognition (face match, liveness, multi-face detection).
- **CV parsing:** Amazon Textract + Bedrock structuring.
- **Comms:** Amazon SES (email), Amazon Pinpoint (SMS/WhatsApp).
- **Data:** DynamoDB (operational), S3 (artifacts + data lake), Athena/Glue (analytics).
- **Identity:** Amazon Cognito (staff), custom email/OTP (candidates).
- **Edge/scale:** AWS WAF, ALB, ECS Auto Scaling (all reused from v1).

---

## 2. Complete Folder Structure

```
moxiv-enterprise/
├── frontend/                         # React / Next.js
│   ├── pages/
│   │   ├── index.jsx                 # tenant-branded landing (resolved by subdomain)
│   │   ├── login.jsx                 # candidate email entry
│   │   ├── otp.jsx                   # OTP verification
│   │   ├── consent.jsx               # privacy notice + consent capture
│   │   ├── identity-check.jsx        # ID upload + face + liveness (pre-interview)
│   │   ├── interview.jsx             # live avatar interview (WebRTC + camera/mic)
│   │   ├── interview-complete.jsx    # thank-you + status
│   │   └── admin/                    # staff console (Cognito-gated)
│   │       ├── dashboard.jsx         # executive dashboard
│   │       ├── jobs/                 # job list, create, competency builder
│   │       ├── pipeline.jsx          # drag-and-drop pipeline builder
│   │       ├── candidates.jsx        # candidate CRM
│   │       ├── candidate/[id].jsx    # evidence report, transcript, integrity report
│   │       ├── comparison.jsx        # side-by-side + rankings
│   │       ├── copilot.jsx           # AI recruiter copilot
│   │       ├── analytics.jsx         # funnel, drop-off, outcomes
│   │       └── settings/             # branding, users/roles, integrations, retention
│   ├── components/
│   │   ├── Avatar/                   # audio-driven avatar renderer + lip-sync
│   │   ├── InterviewRoom/            # WebRTC hooks, question player, answer capture
│   │   ├── IntegrityMonitor/         # camera/mic/tab/focus signal collectors
│   │   ├── CompetencyBuilder/        # weightage, thresholds, rubric editor
│   │   ├── PipelineBuilder/          # DnD stages
│   │   └── charts/                   # dashboard visualizations
│   ├── lib/
│   │   ├── api.js                    # fetch wrapper, injects JWT + tenant header
│   │   ├── auth.js                   # token store, refresh
│   │   ├── tenant.js                 # subdomain → tenant_id resolution
│   │   └── webrtc.js                 # KVS WebRTC signaling client
│   └── package.json
│
├── backend/
│   ├── app.py                        # FastAPI API service (endpoints)
│   ├── worker.py                     # SQS consumer: async evaluation + ranking
│   ├── prompts.py                    # all Bedrock prompt builders
│   ├── scoring.py                    # score normalization, weighting, recommendation gating
│   ├── ranking.py                    # per-role relative ranking + percentiles
│   ├── resume.py                     # Textract + Bedrock CV parsing → structured profile
│   ├── interview.py                  # adaptive question engine, session state machine
│   ├── integrity.py                  # Rekognition + signal aggregation → integrity score
│   ├── media.py                      # KVS WebRTC session setup, Polly, Transcribe
│   ├── auth.py                       # candidate email/OTP + JWT; Cognito verify for staff
│   ├── tenancy.py                    # tenant resolution + isolation guards (every query)
│   ├── jobs.py                       # job + competency framework CRUD
│   ├── pipeline.py                   # pipeline builder + automation rules engine
│   ├── crm.py                        # candidate records, notes, comms (SES/Pinpoint)
│   ├── analytics.py                  # Athena queries for dashboards
│   ├── copilot.py                    # NL → query → Bedrock summarization
│   ├── email_service.py             # SES transactional email (branded per tenant)
│   ├── notifications.py              # Pinpoint SMS/WhatsApp
│   ├── integrations.py               # ATS/HRMS webhooks, calendar, REST/webhook out
│   ├── db.py                         # DynamoDB resource, table accessors, to/from Dynamo
│   ├── s3_store.py                   # artifact upload/download, presigned URLs
│   ├── utils.py                      # decimals, iso time, json extraction, validators
│   ├── config.py                     # env, region, model ids, table names, versions
│   ├── requirements.txt
│   ├── Dockerfile                    # app image
│   ├── Dockerfile.worker             # worker image
│   └── tests/
│
├── infra/                            # IaC (Terraform or CDK)
│   ├── ecs.tf                        # cluster, services, task defs, autoscaling
│   ├── networking.tf                 # VPC, subnets, ALB, target groups
│   ├── waf.tf                        # Web ACL + rules
│   ├── dynamodb.tf                   # all tables + GSIs
│   ├── sqs.tf                        # queues + DLQs
│   ├── s3.tf                         # buckets + lifecycle
│   ├── iam.tf                        # task roles, least-privilege policies
│   ├── cognito.tf                    # staff user pools per environment
│   └── analytics.tf                  # Glue catalog, Athena workgroup
│
└── README.md
```

### 2.1 Backend file responsibilities

| File | Responsibility |
|---|---|
| `app.py` | FastAPI app, middleware (CORS, tenant resolver, auth), all HTTP endpoints. Thin — delegates to modules. |
| `worker.py` | Long-poll SQS, run heavy Bedrock evaluation, write results, trigger ranking recompute, publish webhooks. |
| `prompts.py` | Prompt builders: `build_question_prompt`, `build_followup_prompt`, `build_evaluation_prompt`, `build_copilot_prompt`, `build_resume_prompt`. |
| `scoring.py` | `normalize_score`, `compute_weighted_final`, `derive_recommendation`, gating rules, evidence tagging. |
| `ranking.py` | Recompute per-role rankings + percentiles on each completed interview. |
| `resume.py` | Textract extract → Bedrock structure → `CandidateProfiles` write; derive match/gaps/risk flags. |
| `interview.py` | Session state machine, next-question selection (adaptive), difficulty control, history. |
| `integrity.py` | Ingest client signals + Rekognition results; compute integrity score + event timeline. |
| `media.py` | KVS WebRTC signaling channel, Polly synth, Transcribe streaming session helpers. |
| `auth.py` | Candidate: generate/verify OTP, mint JWT, refresh. Staff: validate Cognito JWT + role claims. |
| `tenancy.py` | Resolve tenant from header/subdomain; assert every data access is tenant-scoped. |
| `jobs.py` | Job config CRUD, competency framework (weightage, thresholds, rubrics). |
| `pipeline.py` | Pipeline stage CRUD; automation rule evaluation (auto-shortlist/reject/notify). |
| `crm.py` | Candidate timeline, tags, notes, communication history. |
| `analytics.py` | Build + run Athena queries; return dashboard aggregates. |
| `copilot.py` | Parse NL request → structured query → fetch data → Bedrock summarize. |
| `db.py` | Single source of DynamoDB access; enforces `tenant_id` in keys. |
| `config.py` | All env-driven config + constants (model ids, table names, versions). |

---

## 3. Every Backend Endpoint

> All endpoints are prefixed with tenant context. The tenant is resolved from the
> `X-Tenant-Id` header (staff) or the request subdomain (candidates) via `tenancy.py`.
> Every data access is tenant-scoped — no query runs without a `tenant_id`.

### 3.1 Authentication (candidate) — invite link, no OTP

**`POST /auth/redeem-invite`**
- Purpose: Redeem the signed invite-link token the recruiter sent, issue a candidate JWT scoped to `tenant_id` + `job_id`. Replaces OTP entirely.
- Input: `{ "invite_token": "<signed>" }`
- Output: `{ "access_token": "...", "refresh_token": "...", "candidate_id": "..." }`

**`POST /auth/refresh`** — exchange refresh token for a new access token.
**`POST /auth/logout`** — revoke refresh token (delete from `Sessions`).

### 3.2 Consent & Identity (integrity §5.1) — face only, no gov ID

**`POST /consent`** — record consent (privacy notice, recording, data retention). Input: consent flags. Output: `{ "recorded": true, "consent_id": "..." }`
**`POST /identity/enroll`** — capture the candidate's reference selfie at the start. Rekognition liveness confirms a real person (not a photo/video/deepfake); the face is stored as the reference for continuous match. No government ID. Output: `{ "liveness": "PASS", "reference_face_id": "...", "status": "ENROLLED" }`

### 3.3 CV & Profile (§2)

**`POST /cv/upload`** — presigned S3 upload URL for the CV. Output: `{ "upload_url": "...", "cv_key": "..." }`
**`POST /cv/parse`** — trigger Textract + Bedrock parse for an uploaded CV. Output: structured profile (skills, experience, education, projects, gaps, risk flags).
**`GET /cv/profile/{candidate_id}`** — return parsed profile + JD match, skill gap, experience gap.

### 3.4 Interview (§7)

**`POST /interview/start`**
- Purpose: Create interview session, open KVS WebRTC channel, generate Q1 (from CV + domain + JD), synth avatar audio (Polly).
- Input: `{ "candidate_id": "...", "job_id": "..." }`
- Output: `{ "interview_id": "...", "webrtc": {...}, "first_question": {...}, "audio_url": "..." }`

**`POST /interview/answer`**
- Purpose: Submit a transcribed answer, get the next adaptive question (or end).
- Input: `{ "interview_id": "...", "question_id": "...", "transcript": "...", "audio_key": "..." }`
- Output: `{ "next_question": {...} | null, "audio_url": "...", "completed": false }`

**`POST /interview/signal`** — stream integrity signals from client (tab switch, focus, face-absence, multi-voice, etc.). Output: `{ "accepted": true }`
**`POST /interview/complete`** — finalize session, enqueue evaluation job to SQS. Output: `{ "queued": true }`
**`GET /interview/status/{interview_id}`** — polling status: `IN_PROGRESS | EVALUATING | COMPLETED`.

### 3.5 Jobs & Competency (§2.2, §6.1) — staff

**`POST /jobs`** — create job (title, domain, department, level, skills, work model).
**`PUT /jobs/{job_id}/competencies`** — set competency framework (competencies, sub-competencies, weightage, pass thresholds, rubrics).
**`GET /jobs/{job_id}`**, **`GET /jobs`**, **`PUT /jobs/{job_id}`**, **`DELETE /jobs/{job_id}`**.
**`PUT /jobs/{job_id}/interview-config`** — structure, avatar persona, adaptive settings.

### 3.6 Pipeline & Automation (§6.2, §6.3) — staff

**`GET /jobs/{job_id}/pipeline`**, **`PUT /jobs/{job_id}/pipeline`** — stage config.
**`PUT /jobs/{job_id}/automation`** — rules (thresholds → shortlist/reject/notify/onboard).
**`POST /candidates/{candidate_id}/advance`** — move candidate to next stage (also runs rules).

### 3.7 Results, Reports & Ranking (§4) — staff

**`GET /results/{interview_id}`** — full evaluation: per-competency scores, evidence tags, dimensions, recommendation, integrity report.
**`GET /jobs/{job_id}/rankings`** — ranked candidates + percentiles for that role.
**`GET /jobs/{job_id}/compare?ids=a,b,c`** — side-by-side comparison view.
**`GET /results/{interview_id}/transcript`** — full transcript + timeline.
**`GET /results/{interview_id}/integrity`** — consolidated integrity report.

### 3.8 CRM (§6.4) — staff

**`GET /candidates`**, **`GET /candidates/{id}`**, **`PUT /candidates/{id}`** (tags/notes/status).
**`POST /candidates/{id}/message`** — send email/SMS/WhatsApp (SES/Pinpoint); logs to timeline.
**`GET /candidates/{id}/timeline`** — full activity + communication history.

### 3.9 Analytics & Copilot (§7) — staff

**`GET /analytics/dashboard`** — executive KPIs.
**`GET /analytics/funnel`**, **`GET /analytics/dropoff`**, **`GET /analytics/sources`**, **`GET /analytics/outcomes`** (offer acceptance, time-to-hire, cost-per-hire, quality-of-hire, bias monitoring).
**`POST /copilot/query`** — NL request (e.g. "top five backend engineers"). Output: `{ "answer": "...", "data": [...] }`

### 3.10 Admin & Integrations (§8) — tenant admin

**`GET/PUT /tenant/settings`** — branding, languages, timezone, time limits, retention, consent forms.
**`GET/POST/PUT/DELETE /tenant/users`**, **`.../roles`** — RBAC (custom departments/roles).
**`POST /integrations/{provider}/connect`**, **`GET /integrations`**, **`POST /webhooks`** — ATS/HRMS/calendar + outbound webhooks.
**`GET /audit-logs`** — tenant audit trail.

### 3.11 Health

**`GET /health`** — liveness for ALB target group. **`GET /ready`** — dependency readiness.

---

## 4. Complete AWS Architecture

> **Reused from v1:** WAF, ALB, ECS (app + worker), ECR, SQS, Bedrock, Polly, S3, DynamoDB.
> **New — added only where required:** Cognito, Transcribe, Rekognition, KVS WebRTC,
> Textract, SES, Pinpoint, Athena/Glue. Each justified below.

### 4.1 Request path (edge → compute)

```
Candidates & Staff
   → Route 53 (tenant subdomains: {client}.moxiv.ai)
   → AWS WAF (Web ACL)
   → Application Load Balancer (HTTPS, ACM cert)
   → ECS Fargate: moxiv-service (FastAPI app.py)
   → [async] SQS → ECS Fargate: moxiv-worker-service (worker.py)
```

### 4.2 ECS (reused)

- **Cluster:** `moxiv-cluster`
- **Services:**
  - `moxiv-service` — API. Behind ALB target group. Auto Scaling on CPU + ALB request count.
  - `moxiv-worker-service` — SQS consumer. Auto Scaling on SQS `ApproximateNumberOfMessagesVisible`.
- **Task Definitions:** `moxiv-task` (app), `moxiv-worker-task` (worker). Fargate, task role scoped least-privilege.
- **Images:** `moxiv-app`, `moxiv-worker-repo`.
- **Auto Scaling:** app scales on live-interview concurrency; worker scales on queue depth (bursty evaluation load).

### 4.3 ECR (reused)

- **Repositories:** `moxiv-app`, `moxiv-worker-repo`. Image scanning on push enabled.

### 4.4 WAF (reused)

- **Web ACL:** `moxiv-web-acl` attached to ALB.
- **Rules:** AWS Managed Common Rule Set, Known Bad Inputs, rate-based rule (per-IP), optional IP allow-list per tenant (admin console), bot control on `/auth/*`.

### 4.5 SQS (reused)

- **Queue:** `moxiv-interview-queue` (+ `moxiv-interview-dlq` dead-letter).
- **Why:** decouple the fast live interview from the heavy multi-step Bedrock evaluation + ranking so the API stays responsive under load.
- **Who pushes:** `app.py` on `POST /interview/complete`.
- **Who consumes:** `moxiv-worker-service` (`worker.py`).
- **New queue:** `moxiv-comms-queue` for async CRM email/SMS/WhatsApp fan-out (optional but recommended for burst comms).

### 4.6 Bedrock (reused, expanded)

- **Model:** Claude (question generation, adaptive follow-ups, evaluation, ranking rationale, recruiter copilot, resume structuring). Use an **inference profile ID/ARN** (v1 code already handles the on-demand-vs-profile error).
- **Purposes:** Q generation from CV+domain+JD · adaptive follow-up · per-competency evaluation with evidence tags · comparative/ranking summaries · copilot NL answers · CV structuring.

### 4.7 Polly (reused)

- **Purpose:** TTS for the AI avatar's spoken questions. Multilingual voices for the multilingual requirement. Audio stored in S3, streamed to the avatar renderer.

### 4.8 S3 (reused, expanded)

- **Bucket:** `moxiv-artifacts` (partitioned by tenant).
- **Prefixes:** `tenants/{tenant_id}/interviews/{interview_id}/audio/`, `.../transcripts/`, `.../reports/`, `.../cv/`, `.../identity/`, `.../recordings/`.
- **Data lake bucket:** `moxiv-analytics` — evaluation + funnel events in Parquet for Athena.
- **Lifecycle:** transition to IA/Glacier per tenant retention policy; auto-expire per retention config.

### 4.9 DynamoDB (reused, expanded)

- See §5. Every table carries `tenant_id` in the partition key for hard isolation. GSIs for job/candidate/ranking access patterns.

### 4.10 New services (required additions)

| Service | Why it is required (feature it unlocks) |
|---|---|
| **Amazon Cognito** | Staff identity for multi-tenant RBAC + SSO/OIDC (recruiters, managers, admins). Candidates stay on email/OTP. |
| **Amazon Transcribe** (streaming) | Convert spoken answers → text in real time. Evaluation is impossible without accurate STT; v1 implicitly needed this. |
| **Amazon Rekognition** | Face-match, liveness, multiple-face and face-absence detection for identity + integrity (§5.1, §5.4). Cannot be done with existing stack. |
| **Amazon Kinesis Video Streams (WebRTC)** | Real-time low-latency avatar audio/video + periodic frame capture for continuous integrity checks. |
| **Amazon Textract** | Extract structured text from PDF/DOC CVs before Bedrock structuring (§2.1). |
| **Amazon SES** | Transactional + branded candidate email at SaaS scale, per-tenant sending identities (replaces the v1 Office365 SMTP hardcode). |
| **Amazon Pinpoint** | SMS + WhatsApp channels for CRM communication (§6.4). |
| **Amazon Athena + AWS Glue** | Analytics/talent-intelligence queries over the S3 data lake. DynamoDB cannot serve funnel/drop-off/outcome aggregates efficiently. |

### 4.11 Architecture diagram (logical)

```
                       ┌──────────── Bedrock (Claude) ───────────┐
                       │                                          │
Route53 → WAF → ALB → ECS(app) ── Polly ─┐                        │
   │                     │  ├─ Transcribe │  (question / eval)    │
   │                     │  ├─ Rekognition│                       │
   │                     │  ├─ KVS WebRTC │                       │
   │                     │  └─ Textract   │                       │
   │                     │                ▼                       │
   │                     ├──→ SQS ──→ ECS(worker) ────────────────┘
   │                     │                │
   │                     ▼                ▼
   │              DynamoDB           S3 (artifacts + data lake)
   │                                      │
   │                                      ▼
   │                              Glue → Athena → analytics endpoints
   │
   └── Cognito (staff) · SES/Pinpoint (comms)
```

---

## 5. Complete Database Documentation

> DynamoDB. **Isolation rule:** `tenant_id` is part of the partition key on every table.
> A query without a resolved `tenant_id` is rejected in `db.py`.

### 5.1 `Tenants`
- **PK:** `tenant_id` · **Purpose:** one client org per item. Branding, domain, settings, retention, enabled features.
- Columns: `tenant_id`, `name`, `subdomain`, `branding{logo,colors}`, `languages[]`, `timezone`, `interview_time_limit`, `retention_days`, `features{}`, `created_at`.
- Used by: tenant resolver, `GET/PUT /tenant/settings`.

### 5.2 `Users` (staff)
- **PK:** `tenant_id` · **SK:** `user_id` · GSI: `email-index`.
- Columns: `tenant_id`, `user_id`, `email`, `cognito_sub`, `role`, `department`, `permissions[]`, `status`.
- Used by: staff auth, `/tenant/users`, `/tenant/roles`.

### 5.3 `Candidates`
- **PK:** `tenant_id` · **SK:** `candidate_id` · GSI: `email-index`, `job-index` (`job_id`).
- Columns: `tenant_id`, `candidate_id`, `email`, `name`, `job_id`, `stage`, `tags[]`, `notes[]`, `status`, `created_at`.
- Used by: CRM endpoints, pipeline, auth.
- *(Replaces v1 `Candidates` keyed on raw CNIC — no CNIC; PII minimized.)*

### 5.4 `CandidateProfiles`
- **PK:** `tenant_id` · **SK:** `candidate_id`.
- Columns: `skills[]`, `experience`, `education`, `projects[]`, `certifications[]`, `employment_gaps`, `job_hopping`, `technical_domain`, `resume_match`, `job_match`, `skill_gap`, `experience_gap`, `risk_flags[]`, `cv_key`.
- Used by: `/cv/parse`, `/cv/profile`, question generation.

### 5.5 `Jobs`
- **PK:** `tenant_id` · **SK:** `job_id`.
- Columns: `title`, `department`, `hiring_manager`, `experience_level`, `salary`, `location`, `technical_domain`, `work_model`, `required_skills[]`, `preferred_skills[]`, `interview_config{}`, `avatar_persona`, `documents[]`, `offer_template`.
- Used by: `/jobs/*`, interview start, evaluation.

### 5.6 `Competencies`
- **PK:** `tenant_id` · **SK:** `job_id#competency_id`.
- Columns: `competency`, `sub_competencies[]`, `weightage`, `pass_threshold`, `rubric`.
- Used by: competency builder, evaluation weighting, gating.

### 5.7 `Pipelines`
- **PK:** `tenant_id` · **SK:** `job_id`.
- Columns: `stages[]` (ordered), `automation_rules[]`.
- Used by: pipeline builder, automation engine, `/candidates/{id}/advance`.

### 5.8 `Interviews`
- **PK:** `tenant_id` · **SK:** `interview_id` · GSI: `job-index`, `candidate-index`.
- Columns: `candidate_id`, `job_id`, `status`, `structure`, `history[]` (Q/A pairs, question_id, competency_id targeted), `webrtc_channel`, `started_at`, `completed_at`.
- Used by: interview flow, worker, results.

### 5.9 `InterviewResults`  *(evolves v1 `MoxivInterviewResults`)*
- **PK:** `tenant_id` · **SK:** `interview_id` · GSI: `job-index`.
- Columns: `candidate_id`, `job_id`, `competency_scores{comp_id:{score,evidence_ref,dimensions{}}}`, `overall_score`, `dimension_scores{technical_depth,correctness,reasoning,communication,confidence,problem_solving}`, `recommendation`, `recommendation_confidence`, `strengths[]`, `weaknesses[]`, `risk_flags[]`, `evaluator_summary`, `evaluation_version`, `rubric_version`, `prompt_version`.
- Used by: worker (write), `/results`, ranking, copilot, analytics export.

### 5.10 `Rankings`  *(evolves v1 `MoxivDomainRankings`)*
- **PK:** `tenant_id#job_id` · **SK:** `candidate_id`.
- Columns: `overall_score`, `overall_rank`, `percentile`, `competency_ranks{}`, `updated_at`.
- Used by: `/jobs/{job_id}/rankings`, `/compare`. Recomputed by `ranking.py` on each completed interview.

### 5.11 `IntegrityReports`
- **PK:** `tenant_id` · **SK:** `interview_id`.
- Columns: `identity_outcome`, `identity_confidence`, `liveness`, `events[]` (typed + timestamped), `device_summary`, `screen_summary`, `environment_summary`, `behavioral_summary`, `integrity_score`, `recruiter_notes`.
- Used by: `/interview/signal`, integrity module, `/results/.../integrity`.

### 5.12 `OTPStore`
- **PK:** `tenant_id#email` · TTL on `expires_at`.
- Columns: `otp_hash`, `attempts`, `expires_at`. Used by: `/auth/send-otp`, `/auth/verify-otp`.

### 5.13 `Sessions`
- **PK:** `tenant_id` · **SK:** `session_id`. Columns: `subject`, `refresh_token_hash`, `expires_at` (TTL). Used by: refresh/logout.

### 5.14 `LoginAttempts`  *(reused from v1)*
- **PK:** `tenant_id#email` · **SK:** `ts`. Columns: `ip`, `outcome`, `user_agent`. Used by: auth throttling, security audit.

### 5.15 `AuditLogs`
- **PK:** `tenant_id` · **SK:** `ts#event_id`. Columns: `actor`, `action`, `target`, `metadata`. Used by: `/audit-logs`, compliance.

### 5.16 `Communications`
- **PK:** `tenant_id#candidate_id` · **SK:** `ts`. Columns: `channel` (email/sms/whatsapp), `direction`, `body`, `status`. Used by: CRM timeline.

---

## 6. Authentication & Tenancy Flow

### 6.1 Candidate (invite link + face — no OTP)

```
Recruiter invites candidate → SES emails a unique signed invite link
  → candidate clicks {client}.moxiv.ai/i/<invite_token>   (tenant from subdomain)
  → POST /auth/redeem-invite   (verify token signature + expiry + single-use)
  → mint JWT { sub: candidate_id, tenant_id, job_id, role: candidate, exp }
  → Consent capture
  → POST /identity/enroll      (reference selfie + liveness — face only, no gov ID)
  → Interview  (frames continuously matched against the reference face)
  → POST /auth/refresh when access token nears expiry
  → POST /auth/logout          (revoke refresh in Sessions)
```

### 6.2 Staff (Cognito + RBAC)

```
Login → Cognito user pool (per environment) → OIDC/SSO optional
  → Cognito issues JWT with custom claims { tenant_id, role, permissions }
  → app.py validates signature against Cognito JWKS, asserts tenant match
  → RBAC enforced per endpoint (role + permissions)
```

### 6.3 Tenant isolation (enforced everywhere)

- Tenant resolved once per request in middleware (subdomain for candidates, `X-Tenant-Id` + token claim for staff; the two **must** agree).
- `db.py` refuses any table access without a `tenant_id`; the value always comes from the verified token, never from the request body.
- S3 keys, SQS message attributes, and Athena partitions all carry `tenant_id`.

---

## 7. Complete Interview Flow

```
Candidate login (email) → OTP → JWT
  → Consent capture
  → Identity verification (Rekognition face-match + liveness)
  → CV already uploaded + parsed (Textract + Bedrock) → CandidateProfiles
  → POST /interview/start
        · open KVS WebRTC channel
        · generate Q1 from CV + domain + JD (Bedrock)
        · synth avatar voice (Polly) → S3 → stream to avatar renderer
  → Loop:
        · candidate speaks → Transcribe (streaming) → transcript
        · POST /interview/answer with transcript
        · adaptive engine picks next question:
              strong answer → deeper probe
              weak answer   → clarify / simpler
              difficulty auto-adjusts to demonstrated depth
        · integrity signals streamed continuously (POST /interview/signal)
              + periodic Rekognition frame checks (face-match, multi-face, absence)
  → POST /interview/complete → enqueue evaluation job to SQS
  → Worker evaluates → per-competency scores + evidence + recommendation
  → ranking.py recomputes per-role rankings + percentiles
  → recruiter dashboard: evidence report + integrity report + comparison
```

Integrity monitoring **flags** risk; it never auto-disqualifies. All signals land in
`IntegrityReports` and surface in the recruiter's consolidated report.

---

## 8. AI Flow

```
Question generation:
  CV profile + technical domain + JD/competencies
    → build_question_prompt (prompts.py)
    → Bedrock (Claude)
    → JSON { question, competency_id_targeted, expected_answer_ref, rubric }
    → Polly TTS → avatar

Adaptive follow-up:
  previous Q/A + history + targeted competency
    → build_followup_prompt
    → Bedrock → next question (probe deeper / clarify) + difficulty signal

Evaluation (in worker):
  full transcript + history + JD competencies (weightage, thresholds, rubrics)
    → build_evaluation_prompt
    → Bedrock → STRICT JSON:
        per-competency { score, evidence_ref (transcript span), reason }
        dimensions { technical_depth, correctness, reasoning,
                     communication, confidence, problem_solving }
    → scoring.py:
        normalize (0–100), weight per HR framework → overall_score
        derive_recommendation with gating rules
        (voice-calibrated rubric — do not penalize spoken phrasing)
    → store InterviewResults (+ evidence tags)

Ranking:
  ranking.py recomputes overall + per-competency rank + percentile for the role

Copilot:
  NL query → build_copilot_prompt → structured intent → fetch data
    → Bedrock summarize → answer + supporting rows
```

Evaluation carries forward v1's proven guards: strict-JSON extraction with fallback,
voice-calibrated scoring rubric, recommendation gating, and a **manual-review guard**
if Bedrock is unavailable (scores are stored non-decisive, recommendation forced to `REVIEW`).

---

## 9. Worker Flow

```
SQS long-poll (moxiv-interview-queue)
  → receive message { tenant_id, interview_id }
  → load Interview + CandidateProfile + Job + Competencies (tenant-scoped)
  → build transcript
  → build_evaluation_prompt → Bedrock (retry w/ backoff on throttling)
  → sanitize + weight + gate (scoring.py)
  → write InterviewResults + upload report JSON to S3
  → write IntegrityReport summary
  → ranking.py: recompute Rankings for (tenant_id, job_id)
  → run automation rules (auto-shortlist/reject/notify) via pipeline.py
  → emit outbound webhook + notify recruiter (SES/Pinpoint)
  → delete SQS message  (failures → DLQ after max receives)
```

Worker service auto-scales on queue depth so evaluation bursts (e.g. load test or a
hiring drive) drain quickly without touching the live-interview API latency.

---

## 10. Deployment Documentation

```
# App image
docker build -t moxiv-app -f backend/Dockerfile backend/
docker tag moxiv-app <acct>.dkr.ecr.ap-southeast-2.amazonaws.com/moxiv-app:latest
docker push <acct>.dkr.ecr.ap-southeast-2.amazonaws.com/moxiv-app:latest

# Worker image
docker build -t moxiv-worker -f backend/Dockerfile.worker backend/
docker push <acct>.dkr.ecr.ap-southeast-2.amazonaws.com/moxiv-worker-repo:latest

# Register task definitions
aws ecs register-task-definition --cli-input-json file://infra/moxiv-task.json
aws ecs register-task-definition --cli-input-json file://infra/moxiv-worker-task.json

# Roll out
aws ecs update-service --cluster moxiv-cluster --service moxiv-service        --force-new-deployment
aws ecs update-service --cluster moxiv-cluster --service moxiv-worker-service --force-new-deployment
```

- **Strategy:** rolling deployment with ALB health checks (`/health`); optional blue/green via CodeDeploy.
- **Config:** env vars + Secrets Manager (SMTP/SES creds, JWT secret, model ids). No secrets in images.
- **IaC:** everything in `infra/` (Terraform or CDK); CI builds images, pushes to ECR, updates services.

---

## 11. Security Documentation

- **OTP:** 6-digit, hashed in `OTPStore`, 5-min TTL, attempt cap, rate-limited via WAF + `LoginAttempts`.
- **JWT:** HS256/short expiry for candidates (scoped to tenant+job); Cognito RS256 for staff. Refresh tokens hashed in `Sessions`, revocable.
- **IAM:** per-service task roles, least privilege (app cannot write results directly; worker cannot open WebRTC channels, etc.).
- **WAF:** managed rule sets, per-IP rate limiting, per-tenant IP allow-list, bot control on auth.
- **RBAC:** role + permission checks per endpoint; tenant claim must match resolved tenant.
- **Encryption:** TLS in transit (ACM); at rest — DynamoDB + S3 SSE-KMS, per-tenant key option.
- **Session mgmt:** refresh rotation, logout revocation, idle timeout aligned to tenant policy.
- **Tenant isolation:** `tenant_id` in every PK; enforced centrally in `db.py`; S3/SQS/Athena partitioned.
- **Compliance:** GDPR/SOC 2/ISO 27001 alignment — audit logs, consent management, data residency (region pinning), retention lifecycle, PII minimization (no raw CNIC; identity media auto-expired).

---

## 12. Load Testing

- **Architecture under test:** WAF → ALB → ECS(app) auto-scaling; SQS buffering; ECS(worker) scaling on queue depth. Bedrock throttling handled by worker backoff + DLQ.
- **Approach:** reuse v1's synthetic candidate pattern — a set of load-test accounts with a fixed OTP bypass (test-only, never in production tenants) drive concurrent interviews. Simulate N concurrent live sessions + a burst of completions to stress the queue.
- **Metrics:** ALB request count/latency (p50/p95/p99), ECS CPU + task count, SQS visible/age of oldest message, worker throughput, Bedrock throttle rate, DynamoDB consumed capacity + throttles, end-to-end evaluation latency.
- **Targets (illustrative):** API p95 < 400 ms (excluding model calls), queue drains within SLA under 3× normal burst, zero DLQ under sustained expected load, no DynamoDB throttling (on-demand or right-sized provisioned + autoscaling).
- **Meaning:** validates that live interviews stay smooth while heavy evaluation is absorbed asynchronously — the core reason the SQS + worker split exists.

---

## 13. Costing (per-service, monthly — reasoning, not exact figures)

| Service | Cost driver | Notes |
|---|---|---|
| ECS Fargate (app) | vCPU/GB-hours × running tasks | Scales with concurrent live interviews. |
| ECS Fargate (worker) | vCPU/GB-hours, bursty | Scales to zero-ish between hiring drives. |
| Bedrock (Claude) | input+output tokens per call | Largest variable cost: Q-gen + follow-ups + evaluation + copilot. Cache JD/competency context. |
| Transcribe | audio-minutes streamed | ~ interview minutes × candidates. |
| Polly | characters synthesized | Question text only — modest. |
| Rekognition | images analyzed | Identity + periodic frames × interviews. |
| KVS WebRTC | signaling + TURN minutes | Per interview-minute. |
| Textract | pages processed | Per CV. |
| DynamoDB | on-demand RU/WU + storage | Predominantly writes on completion + ranking recompute. |
| S3 | storage + requests | Recordings/transcripts/reports; lifecycle to Glacier cuts cost. |
| Athena/Glue | data scanned per query + crawler | Parquet + partition pruning keeps scans small. |
| SES/Pinpoint | messages sent | Per candidate communication. |
| Cognito | MAUs (staff) | Small — staff only. |
| WAF/ALB | requests + LCU + rules | Fixed-ish baseline. |

**Cost levers:** cache repeated Bedrock context, right-size Haiku vs larger models per task
(Haiku for follow-ups, larger for final evaluation), S3 lifecycle, worker scale-to-low,
DynamoDB on-demand for spiky tenants.

---

## 14. Project Timeline

```
Planning        → finalize multi-tenant data model, JD/competency schema, integrity signal set
   ↓
Development      → Phase 1: auth/tenancy + CV parse + job/competency + basic interview + evaluation
                   Phase 2: AI avatar (KVS/Polly/Transcribe) + adaptive engine + integrity monitoring
                   Phase 3: rankings + reports + CRM + pipeline/automation
                   Phase 4: analytics + copilot + talent intelligence + integrations + white-label
   ↓
Deployment       → IaC, ECR images, ECS services, WAF/ALB, per-tenant provisioning
   ↓
Testing          → functional + integrity accuracy + load testing + security review + pilot tenant
   ↓
Production       → onboard first client tenants, monitor, iterate
```

---

*End of Moxiv Enterprise Technical Design Document v2.0.*
