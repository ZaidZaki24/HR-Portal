<div align="center">

<img src="https://img.shields.io/badge/HR--Portal-Enterprise%20People%20Platform-blueviolet?style=for-the-badge&logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCAyNCAyNCcgZmlsbD0nd2hpdGUnPjxwYXRoIGQ9J00xMiAxMmM0LjQgMCA4LTMuNiA4LThzLTMuNi04LTgtOC04IDMuNi04IDggMy42IDggOCA4em0wIDNjLTUuMyAwLTE2IDIuNy0xNiA4djVoMzJ2LTVjMC01LjMtMTAuNy04LTE2LThaJy8+PC9zdmc+" alt="HR-Portal"/>

# 🧠 HR-Portal

### *An AI-native, end-to-end People Operations platform*

> **Hire. Grow. Measure. Exit.** &nbsp;·&nbsp; One platform, five portals, one assistant.

<p align="center">
  <img src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white"/>
  <img src="https://img.shields.io/badge/Next.js-000000?style=flat-square&logo=nextdotjs&logoColor=white"/>
  <img src="https://img.shields.io/badge/React-61DAFB?style=flat-square&logo=react&logoColor=black"/>
  <img src="https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white"/>
  <img src="https://img.shields.io/badge/PostgreSQL-316192?style=flat-square&logo=postgresql&logoColor=white"/>
  <img src="https://img.shields.io/badge/Prisma-2D3748?style=flat-square&logo=prisma&logoColor=white"/>
  <img src="https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white"/>
  <img src="https://img.shields.io/badge/OpenShift-EE0000?style=flat-square&logo=redhatopenshift&logoColor=white"/>
  <img src="https://img.shields.io/badge/AWS%20Bedrock-FF9900?style=flat-square&logo=amazonaws&logoColor=white"/>
  <img src="https://img.shields.io/badge/Anthropic%20Claude-D97757?style=flat-square&logo=anthropic&logoColor=white"/>
  <img src="https://img.shields.io/badge/Groq-F55036?style=flat-square&logo=groq&logoColor=white"/>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white"/>
  <img src="https://img.shields.io/badge/TailwindCSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white"/>
</p>

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList=12,14,20,24&height=180&section=header&text=The%20entire%20employee%20lifecycle&fontSize=32&fontColor=ffffff&animation=fadeIn&fontAlignY=38&desc=Powered%20by%20AI%20Agents,%20Voice%20Avatars,%20and%20Human%20Judgment&descAlignY=60&descSize=16" width="100%"/>

</div>

---

## 📖 Table of Contents

1. [What is HR-Portal?](#-what-is-hr-portal)
2. [The Five Portals at a Glance](#-the-five-portals-at-a-glance)
3. [Platform Architecture](#%EF%B8%8F-platform-architecture)
4. [Employee Lifecycle Flow](#-end-to-end-employee-lifecycle-flow)
5. [Portal 1 — TalentFlow](#-portal-1--talentflow-hiring-pipeline)
6. [Portal 2 — InterviewAI](#-portal-2--interviewai-spoken-ai-interviewer)
7. [Portal 3 — ExitVoice](#-portal-3--exitvoice-voice-first-exit-interviews)
8. [Portal 4 — PerformanceLens](#-portal-4--performancelens-goals-reviews--reward)
9. [Portal 5 — LearnPath](#-portal-5--learnpath-personalised-learning)
10. [Repository Layout](#-repository-layout)
11. [Local Development — Quick Start](#-local-development--quick-start)
12. [CI/CD and Deployment](#-cicd-and-deployment)
13. [Security & Secrets Policy](#-security--secrets-policy)
14. [Documentation](#-documentation-index)

---

## ✨ What is HR-Portal?

**HR-Portal** is an AI-native people operations platform that owns the **entire employee journey** — from the moment a candidate's CV lands in the inbox, to their first day, their growth journey, their performance reviews, and finally their exit interview on their last working day.

Where most HR systems are **forms wrapped around databases**, HR-Portal is built differently:

- 🎙️ **Voice-first interactions** — Candidates and leaving employees *talk* to AI avatars instead of filling forms
- 🤖 **Autonomous agents** — Screen, rank, invite, evaluate, nudge, and escalate without human babysitting
- 🧭 **One assistant, five portals** — A shared conversational layer unifies every sub-module
- 📈 **Evidence-backed decisions** — Every score, recommendation, and flag is traceable to a specific candidate utterance or data point
- 🔐 **Enterprise-grade** — Microsoft Entra SSO, OpenShift hosting, PgBouncer-fronted Patroni Postgres, secret-scanned CI

Think of it as **the operating system for an HR org**, not a tool bolted onto one.

---

## 🧩 The Five Portals at a Glance

<div align="center">

| 🎯 Portal | What it does | Stack | Who uses it |
|:---:|:---|:---|:---|
| **🎯 TalentFlow** | Sourcing, parsing, ranking, scheduling, hiring pipeline | FastAPI + Next.js | Recruiters, HRBPs, hiring managers |
| **🎥 InterviewAI** | Spoken AI interviews with cheating detection + scored reports | FastAPI + Next.js (+ AWS Bedrock) | Candidates, TA team |
| **📊 PerformanceLens** | Goals, 1:1s, reviews, calibration, reward recommendations | FastAPI + Next.js | Managers, employees, HRBPs |
| **👋 ExitVoice** | Voice-avatar exit interviews + HR insights dashboard | Node/Express + Prisma + React | Leaving employees, HR |
| **🎓 LearnPath** | Personalised, AI-authored learning journeys | Next.js + Postgres + pgvector | Employees, L&D admins |

</div>

---

## 🏗️ Platform Architecture

```mermaid
flowchart TB
    subgraph Users["👥 Users"]
        Candidate["🧑‍💼 Candidate"]
        Employee["👩‍💻 Employee"]
        HR["🧑‍🏫 HR / HRBP"]
        Manager["👔 Manager"]
    end

    subgraph Portals["🌐 HR-Portal Portals (Next.js / React)"]
        TFUI["🎯 TalentFlow"]
        IAIUI["🎥 InterviewAI"]
        PLUI["📊 PerformanceLens"]
        EVUI["👋 ExitVoice"]
        LPUI["🎓 LearnPath"]
    end

    subgraph APIs["⚙️ APIs (FastAPI / Express)"]
        TFAPI["talentflow-api"]
        IAIAPI["interviewai-api<br/>+ worker<br/>+ agents"]
        PLAPI["performancelens-api"]
        EVAPI["exitvoice-api"]
        LPAPI["learnpath-api"]
    end

    subgraph AI["🧠 AI / External Services"]
        Claude["Anthropic<br/>Claude"]
        Bedrock["AWS Bedrock<br/>(Haiku + Sonnet)"]
        Groq["Groq Whisper<br/>+ Vision"]
        Anam["Anam<br/>Avatar"]
        Entra["Microsoft<br/>Entra ID"]
    end

    subgraph Data["🗄️ Data Layer (PgBouncer → Patroni)"]
        PG[("PostgreSQL<br/>hr_portal")]
        PGVector[("pgvector<br/>LearnPath")]
        S3[("S3 / MinIO<br/>recordings, CVs")]
        DDB[("DynamoDB<br/>InterviewAI runtime")]
        Redis[("Redis<br/>sessions")]
    end

    Candidate --> TFUI & IAIUI
    Employee --> PLUI & EVUI & LPUI
    HR --> TFUI & PLUI & EVUI
    Manager --> PLUI & LPUI

    TFUI --> TFAPI
    IAIUI --> IAIAPI
    PLUI --> PLAPI
    EVUI --> EVAPI
    LPUI --> LPAPI

    TFAPI --> Claude & Bedrock
    IAIAPI --> Bedrock & Groq
    EVAPI --> Claude & Groq & Anam
    LPAPI --> Bedrock & PGVector
    PLAPI --> Claude

    TFAPI & PLAPI & EVAPI --> PG
    IAIAPI --> DDB & S3
    LPAPI --> PGVector & Redis
    EVAPI --> S3
    Portals --> Entra

    style Portals fill:#1e293b,stroke:#6366f1,color:#f1f5f9
    style APIs fill:#0f172a,stroke:#06b6d4,color:#f1f5f9
    style AI fill:#111827,stroke:#f59e0b,color:#f1f5f9
    style Data fill:#1f2937,stroke:#10b981,color:#f1f5f9
```

**Design principles**

- **Portals are independent products.** Each has its own backend, database schema, deploy pipeline, and OpenShift namespace — but they share one user identity and one assistant layer.
- **Databases are external and managed.** Production runs on a 3-node Patroni Postgres cluster (`10.205.164.229-231`) fronted by **PgBouncer on :6432** — no in-cluster database pods.
- **AI is pluggable.** Anthropic Claude is the default LLM, with AWS Bedrock (Haiku for cheap steps, Sonnet for evaluation) and Groq (Whisper + vision) layered in per workload.
- **Deploys are gated.** Every PR is secret-scanned (gitleaks), module-aware (only changed modules deploy), and verified against a required `CI passed` check before merging to `main`.

---

## 🔄 End-to-end Employee Lifecycle Flow

```mermaid
sequenceDiagram
    autonumber
    participant C as 🧑‍💼 Candidate
    participant TF as 🎯 TalentFlow
    participant IAI as 🎥 InterviewAI
    participant HR as 🧑‍🏫 HR
    participant Emp as 👩‍💻 New Hire
    participant LP as 🎓 LearnPath
    participant PL as 📊 PerformanceLens
    participant EV as 👋 ExitVoice

    C->>TF: Apply (or get sourced)
    TF->>TF: Parse CV + rank automatically
    TF->>IAI: Create interview link
    IAI->>C: Spoken AI interview + cheating check
    IAI->>TF: Scored report + recommendation
    TF->>HR: Human review + offer
    HR->>Emp: Hire 🎉
    Emp->>LP: Onboarding journey (AI-authored)
    LP-->>Emp: Weekly learning cadence
    Emp->>PL: Goals, 1:1s, reviews
    PL-->>Emp: Feedback + reward
    Note over Emp: ... years of growth ...
    Emp->>EV: Resign (last working day)
    EV->>Emp: 10-min voice exit interview
    EV->>HR: Structured insights + alerts
```

> **Every stage is instrumented.** Every candidate flagged, every interview recording, every goal missed, every exit theme — flows into the HR data lake for pattern mining and executive dashboards.

---

## 🎯 Portal 1 — TalentFlow (Hiring Pipeline)

> **Folder:** [`People_Nucleus/Talent_Acquisition/`](./People_Nucleus/Talent_Acquisition/)

<div align="center">

<img src="https://img.shields.io/badge/stack-FastAPI%20%2B%20Next.js%2015-informational?style=flat-square"/>
<img src="https://img.shields.io/badge/db-Postgres%20(hr__portal)-blue?style=flat-square"/>
<img src="https://img.shields.io/badge/auth-Microsoft%20Entra-5E5E5E?style=flat-square"/>
<img src="https://img.shields.io/badge/deploys-OpenShift%20in--cluster%20build-red?style=flat-square"/>

</div>

### What it does

The **sourcing → hire** pipeline for the organisation. It:

- **Pulls candidates** from Workable, LinkedIn feeds, email inbox, and manual uploads
- **Parses every CV** with LLM-backed extraction into a canonical `candidate` schema (skills, experience, education, salary signals)
- **Ranks candidates per role** using a hybrid scorer (semantic match + rule weights the HRBP tunes)
- **Schedules InterviewAI sessions** automatically for strong fits; drops the rest into a "manual review" bucket
- **Tracks the hiring funnel** stage-by-stage with configurable SLAs and nudges
- **Owns the employee master record** post-hire (feeds every other portal)

### Key sub-modules

| Module | File area | Does |
|---|---|---|
| `candidates/` | Backend router | CV parsing, dedup, enrichment |
| `roles/` | Backend router | Role lifecycle, JD templates, approvals |
| `pipeline/` | Backend router | Funnel stages, SLA tracking, bulk actions |
| `interview-bridge/` | Backend service | Calls InterviewAI admin API, stores results |
| `offer/` | Backend router | Offer letters, approvals, acceptance |
| `app/(dashboard)/` | Frontend | Recruiter dashboard, kanban pipeline, candidate drawers |

### ▶️ How to run locally

```bash
cd People_Nucleus/Talent_Acquisition

# Backend
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # fill in Anthropic + DB + Entra values
alembic upgrade head
uvicorn app.main:app --reload --port 8100

# Frontend (new terminal)
cd ../frontend
npm install
cp .env.example .env.local
npm run dev                     # http://localhost:3100
```

Or from the repo root with one command:

```bash
cd People_Nucleus
docker compose --profile ta up
```

---

## 🎥 Portal 2 — InterviewAI (Spoken AI Interviewer)

> **Folder:** [`moxiv-ai-interview/`](./moxiv-ai-interview/) &nbsp;·&nbsp; design doc: [`Talent-System/MOXIV_ENTERPRISE_TECHNICAL_DESIGN.md`](./Talent-System/MOXIV_ENTERPRISE_TECHNICAL_DESIGN.md)

<div align="center">

<img src="https://img.shields.io/badge/stack-FastAPI%20%2B%20Next.js-informational?style=flat-square"/>
<img src="https://img.shields.io/badge/ai-Bedrock%20(Haiku%20%2B%20Sonnet)-FF9900?style=flat-square"/>
<img src="https://img.shields.io/badge/vision-Groq%20qwen3.8--27b-F55036?style=flat-square"/>
<img src="https://img.shields.io/badge/cost-%240.50%20%2F%20candidate-success?style=flat-square"/>

</div>

### What it does

**InterviewAI** is the AI interviewer. A candidate opens a private link, uploads their CV, does a camera/mic/environment check, then speaks with an AI interviewer for 20–30 minutes. Behind the scenes:

1. **Device check** — camera, microphone, speech-to-text sanity, voice sample
2. **Environment verification** — four camera-move challenges (right / left / up / down) measured in degrees, with photos sent to a vision model to detect phones, extra monitors, written notes, or extra people
3. **Full-screen recorded interview** — one question at a time, aloud; tab-switches and copy/paste are logged as integrity flags
4. **Adaptive questioning** — questions adapt to role + CV + previous answers; practical exercises (debugging, system design, ranking) woven in where the role fits
5. **Evaluation** — the recording + transcript go to Sonnet for scoring: 6 dimensions, per-skill scores, answer-level analysis, strengths/weaknesses backed by candidate quotes
6. **Delivery** — results appear in **TalentFlow** via `GET /api/admin/interviews/*`

### The autonomous agents

InterviewAI runs two long-lived agents via `agent_runtime.py`:

- 🧐 **Screening & Ranking Agent** — watches new applicants, scores them, advances strong fits to AI interview + invite
- 🎙️ **Interview Agent** — owns the candidate verification → stored report pipeline, claim-guarded so no interview is evaluated twice

Both agents log to `AgentActivity` in DynamoDB; watch them live in the **Agent Monitoring** tab of the admin console.

### Architecture

```mermaid
flowchart LR
  C[🧑‍💼 Candidate] -->|HTTPS| FE[Next.js Frontend]
  FE -->|/api| BE[FastAPI app.py]
  BE --> SQS[(SQS<br/>evaluation queue)]
  SQS --> W[worker.py]
  W --> Bedrock[AWS Bedrock<br/>Sonnet]
  BE --> Groq[Groq Whisper<br/>+ Vision]
  BE --> DDB[(DynamoDB<br/>Agents)]
  BE --> S3[(S3<br/>recordings)]
  BE --> Agents[agent_runtime.py<br/>Screening + Interview]
  Agents --> Bedrock
  TF[🎯 TalentFlow] -->|API key| BE
```

### ▶️ How to run locally

```bash
cd moxiv-ai-interview

# Backend
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
export ENABLE_DEV_LOGIN=true
uvicorn app:app --reload --port 8080           # API
python worker.py                                # evaluation worker (2nd shell)
python agent_runtime.py                         # autonomous agents (3rd shell)

# Frontend
cd ../frontend
npm install
echo "NEXT_PUBLIC_API_BASE=http://localhost:8080" > .env.local
npm run dev                                     # http://localhost:3000
```

### Deploy

```bash
cd moxiv-ai-interview/backend
ACCOUNT_ID=<id> REGION=ap-southeast-2 ./deploy.sh
```

Builds `interviewai-app` and `interviewai-worker` ECR images, rolls ECS services.

---

## 👋 Portal 3 — ExitVoice (Voice-first Exit Interviews)

> **Folder:** [`People_Nucleus/Offboarding_Buddy/`](./People_Nucleus/Offboarding_Buddy/)

<div align="center">

<img src="https://img.shields.io/badge/stack-Express%20%2B%20Prisma%20%2B%20React-informational?style=flat-square"/>
<img src="https://img.shields.io/badge/avatar-Anam%20WebRTC-blueviolet?style=flat-square"/>
<img src="https://img.shields.io/badge/transcription-Web%20Speech%20%2B%20Groq%20Whisper-F55036?style=flat-square"/>

</div>

### What it does

Instead of asking a leaving employee to fill a long static exit form, **ExitVoice** has them *talk* to a video avatar for about ten minutes. The avatar asks combined, follow-up-driven questions covering every section of the original exit form. At the end, the conversation is mapped back onto the form's structured fields — and HR reviews the results in a live admin console.

### Key features

- 🎙️ **Voice-first conversation** — the avatar speaks; the employee answers
- 🧠 **Topic coverage** — 14 topics across 5 phases (Why, The work, People, Growth, What's next) defined in [`backend/src/topics.js`](./People_Nucleus/Offboarding_Buddy/backend/src/topics.js)
- 🎯 **Fewer questions, every topic** — follow-ups are generated dynamically; no topic is skipped
- 🔊 **Dual transcription** — browser Web Speech API live, falls back to backend Groq Whisper if silent
- 🛡️ **Microsoft sign-in** — employees sign in with their corporate Microsoft account
- 📊 **HR admin console** at `/admin` — insights, trends, red-flag alerts, one-time email code sign-in
- 🤖 **AI-generated insights** — reasons for leaving, risk themes, eNPS trends, action suggestions

### Architecture

```
OpenShift (people-org)                                           Outside services
Route ─▶ exitvoice-web (nginx) ──/api──▶ exitvoice-api (Express) ──▶ Anthropic Claude   (interview logic, assistant)
         React + Vite + Tailwind          · state machine           Groq Whisper      (speech-to-text fallback)
          · Anam avatar (WebRTC)          · all AI calls            Anam              (avatar session tokens)
          · speech transcription          · console + insights      Microsoft Entra   (employee sign-in)
                                                 │
                                                 ▼
                                           exitvoice-db (PostgreSQL)
```

### ▶️ How to run locally

```bash
cd People_Nucleus/Offboarding_Buddy

# Backend
cd backend
npm install
cp .env.example .env            # fill ANTHROPIC_API_KEY, DATABASE_URL, ANAM_API_KEY
npx prisma migrate dev
EMPLOYEE_SIGN_IN=off npm run dev       # API on :4000

# Frontend (2nd shell)
cd ../frontend
npm install
cp .env.example .env
npm run dev                             # http://localhost:5173
```

The compose profile at the repo root is quicker:

```bash
cd People_Nucleus
docker compose --profile ob up
```

- **Employee flow** → `http://localhost:5173/`
- **HR admin console** → `http://localhost:5173/admin`

---

## 📊 Portal 4 — PerformanceLens (Goals, Reviews & Reward)

> **Folder:** [`People_Nucleus/Performance/`](./People_Nucleus/Performance/) &nbsp;·&nbsp; contributing: [`Performance/CONTRIBUTING.md`](./People_Nucleus/Performance/CONTRIBUTING.md)

<div align="center">

<img src="https://img.shields.io/badge/stack-FastAPI%20%2B%20Next.js%20%2B%20Postgres-informational?style=flat-square"/>
<img src="https://img.shields.io/badge/voice-demo%20profile-blueviolet?style=flat-square"/>
<img src="https://img.shields.io/badge/tests-Playwright%20e2e-45BA4B?style=flat-square"/>

</div>

### What it does

The performance management loop for the organisation — **goals → feedback → review → calibration → reward**.

- 🎯 **Goals & OKRs** — quarterly cadence, line-of-sight to org goals
- 🗣️ **1:1s & continuous feedback** — manager/employee-driven prompts, anytime notes
- 📝 **Review cycles** — self + peer + manager reviews with configurable templates
- ⚖️ **Calibration** — nine-box, forced distributions, HRBP overrides with audit trail
- 💰 **Reward recommendations** — merit, bonus, and promotion signals surfaced to HRBPs
- 🎧 **Voice demo** — an experimental voice-driven review-prep assistant (`docker compose --profile voice up`)

### ▶️ How to run locally

```bash
cd People_Nucleus/Performance

# Database
docker compose up -d --wait            # Postgres on 127.0.0.1:5432

# Backend
cd backend
source .venv/bin/activate
cp .env.example .env
alembic upgrade head
uvicorn app.main:app --reload          # http://localhost:8000/api/v1/docs

# Frontend (2nd shell)
cd ../web
cp .env.example .env.local
npm run dev                            # http://localhost:3000
```

Open `/status` to verify everything is up. Press `Ctrl+K` and pick **Act as** to switch personas.

---

## 🎓 Portal 5 — LearnPath (Personalised Learning)

> **Folder:** [`People_Nucleus/Ascend/`](./People_Nucleus/Ascend/) &nbsp;·&nbsp; ops guide: [`Ascend/SETUP.md`](./People_Nucleus/Ascend/SETUP.md)

<div align="center">

<img src="https://img.shields.io/badge/stack-Next.js%2014%20(App%20Router)-000000?style=flat-square"/>
<img src="https://img.shields.io/badge/db-Postgres%20%2B%20pgvector-316192?style=flat-square"/>
<img src="https://img.shields.io/badge/multitenant-SaaS--ready-blueviolet?style=flat-square"/>
<img src="https://img.shields.io/badge/scorm-native-orange?style=flat-square"/>

</div>

### What it does

A multi-tenant **enterprise Learning Experience Platform** (LXP). For each employee, LearnPath:

1. **Measures capability** against the org's functional competency framework
2. **Authors a learning journey** — an AI coach builds a personalised week-by-week plan from the measurement
3. **Delivers content** natively (including SCORM) from the tenant's own learning sources (Coursera, Udemy, Pluralsight, LinkedIn Learning)
4. **Adapts** the journey as evidence arrives (completions, quiz scores, manager feedback)

### Design notes

- **Vendor keys vs tenant keys** — the platform's AWS/Bedrock keys belong to the vendor (one set); the tenant's learning-provider keys (Udemy et al) are per-tenant and encrypted at rest with `SECRETS_KEY`
- **Two database URLs** — pooled (PgBouncer) for app traffic, direct for migrations
- **Vector search** — pgvector powers semantic matching of content to capability gaps
- **Object storage** — MinIO locally, S3 in prod, for SCORM packages and uploaded content

### ▶️ How to run locally

```bash
cd People_Nucleus/Ascend

npm install
cp .env.example .env.local
docker compose up -d           # Postgres+pgvector, Redis, MinIO
npm run db:migrate
npm run dev                    # http://localhost:3100
```

Then sign in at `/login` with a seeded account (see `SETUP.md`).

---

## 📁 Repository Layout

> Folder paths keep their original names (so existing links, scripts, and deploy manifests still work). The display names in this README are the product names the portals go by.

```
HR-Portal/
├── People_Nucleus/                      🏛️  Unified portal mono-repo
│   ├── Talent_Acquisition/              🎯  TalentFlow         (FastAPI + Next.js)
│   │   ├── backend/                     ·  FastAPI, Alembic, Postgres schema
│   │   ├── frontend/                    ·  Next.js 15 app router
│   │   ├── deploy/                      ·  OpenShift manifests
│   │   └── docs/
│   ├── Offboarding_Buddy/               👋  ExitVoice          (Express + Prisma + React)
│   │   ├── backend/                     ·  Express, Prisma, topics engine
│   │   ├── frontend/                    ·  Vite + React + Tailwind + Anam avatar
│   │   └── openshift/                   ·  Deploy manifests
│   ├── Performance/                     📊  PerformanceLens    (FastAPI + Next.js)
│   │   ├── backend/                     ·  FastAPI, Alembic
│   │   ├── web/                         ·  Next.js app
│   │   ├── deploy/                      ·  OpenShift manifests
│   │   └── docs/
│   ├── Ascend/                          🎓  LearnPath          (Next.js + pgvector)
│   │   ├── src/                         ·  App router + API routes
│   │   ├── db/                          ·  Drizzle migrations
│   │   └── public/
│   ├── docs/                            📚  Platform architecture, decisions, assistant
│   ├── compose.yaml                     🐳  Docker Compose: databases + per-portal profiles
│   └── deploy/                          🛠️  Shared OpenShift tooling
│
├── Talent-System/                       📦  Earlier standalone TalentFlow (kept for reference)
│   ├── backend/                         ·  FastAPI (pre-merge version)
│   ├── frontend/                        ·  Next.js (pre-merge version)
│   └── MOXIV_ENTERPRISE_TECHNICAL_DESIGN.md
│
├── moxiv-ai-interview/                  🎥  InterviewAI (standalone product)
│   ├── backend/                         ·  FastAPI + worker + agent_runtime
│   ├── frontend/                        ·  Next.js candidate flow
│   ├── deploy/                          ·  ECS task defs + deploy.sh
│   └── docker-compose.yml
│
├── NUCLEUS_OPS_NOTES.md                 📝  Running ops log (every change, decision, credential)
├── Nucleus_Database_Schema.pdf          📄  Full ERD
├── Nucleus_ISG_System_Overview.pdf      📄  Security review deck
├── Nucleus_Moxiv_CQ_Schema.pdf          📄  InterviewAI + Culture Quotient data model
├── ALEX_BUILD_PROMPT.md                 🤖  Assistant layer spec
└── README.md                            👋  You are here
```

---

## 🚀 Local Development — Quick Start

The fastest path to a running platform on one laptop:

```bash
# 1. Clone
git clone https://github.com/ZaidZaki24/HR-Portal.git
cd HR-Portal/People_Nucleus

# 2. Bring up the databases
docker compose up -d

# 3. Start the modules you care about (pick any combination)
docker compose --profile ta up       # TalentFlow         → :3100 web, :8100 api
docker compose --profile ob up       # ExitVoice          → :5173 web, :4000 api
docker compose --profile voice up    # PerformanceLens voice demo
```

| Portal database | Address | User / password |
|---|---|---|
| PerformanceLens | `127.0.0.1:5432` | from `Performance/backend/db/` |
| TalentFlow | `127.0.0.1:5433`, db `nucleus` | `nucleus` / `nucleus-local` |
| ExitVoice | `127.0.0.1:5434`, db `jazzmin` | `jazzmin` / `jazzmin-local` |

Secrets for outside services (Anthropic, Anam, Groq, AWS) belong in each portal's `backend/.env` (git-ignored). The API containers mount them when present.

---

## 🛠️ CI/CD and Deployment

All workflows live in [`People_Nucleus/.github/workflows/`](./People_Nucleus/.github/workflows/).

```
PR / push ──► ci.yml
               ├─ changes        which portals the commit touches
               ├─ secret-scan    gitleaks over the new commits
               ├─ lint-workflows actionlint
               ├─ ta-ci    ─┐  (TalentFlow)
               ├─ ob-ci    ─┤  (ExitVoice)       only for the portals that changed
               ├─ perf-ci  ─┘  (PerformanceLens)
               ├─ CI passed      ◄── the one required check on main
               └─ on main push → per changed portal whose checks pass:
                   ta-deploy    in-cluster OpenShift build
                   ob-deploy    ghcr.io image → deploy-from-ghcr.sh
                   perf-deploy  ghcr.io image → deploy.sh
```

**Key principles**

- 🔀 **Portals deploy independently** — each has its own concurrency group and GitHub Environment (`ta-prod`, `ob-prod`, `perf-test`)
- 🏃 **Self-hosted runners** — the cluster API is private, so deploy jobs run on runners inside `people-org`; PR jobs never do
- 🔒 **Secret scanning** — gitleaks on every push; reviewed false positives go into `.gitleaks.toml` / `.gitleaksignore`
- 📦 **Dependabot** — covers every portal (`.github/dependabot.yml`)
- 📊 **SonarQube** — full-repo scan on every push to main, via a scan-only self-hosted runner

---

## 🔐 Security & Secrets Policy

> **This repository contains NO secrets.** Everything sensitive is `.gitignore`-d and injected at deploy time via OpenShift secrets or GitHub Environments.

What is **always** excluded:

- `.env`, `.env.local`, `.env.bak-*` and every environment file with real values
- `*.pem`, `*.key`, `*accessKeys*.csv` and any credential export
- `jazzmin_deleted_*.json` — exit-interview backups containing personal data
- `node_modules/`, `.venv/`, `.next/`, `__pycache__/` and other build artifacts

What's safe to commit (and present here):

- `.env.example` — **empty template** showing the required variables, no real values
- OpenShift manifests — the SealedSecret / templated secret references, not the sealed cipher
- Database schema SQL and Alembic migrations — structure, not data

If you find something that looks like a leaked secret in this repo, **do not open a public issue** — email the maintainer directly.

---

## 📚 Documentation Index

- 📄 [`Nucleus_Database_Schema.pdf`](./Nucleus_Database_Schema.pdf) — full ERD across every portal
- 🛡️ [`Nucleus_ISG_System_Overview.pdf`](./Nucleus_ISG_System_Overview.pdf) — security & ISG review deck
- 🎯 [`Nucleus_Moxiv_CQ_Schema.pdf`](./Nucleus_Moxiv_CQ_Schema.pdf) — InterviewAI + Culture Quotient data model
- ✅ [`Nucleus_Requirements_Implementation_Status.pdf`](./Nucleus_Requirements_Implementation_Status.pdf) — delivery scorecard
- 🤖 [`ALEX_BUILD_PROMPT.md`](./ALEX_BUILD_PROMPT.md) — unified assistant layer spec
- 📝 [`NUCLEUS_OPS_NOTES.md`](./NUCLEUS_OPS_NOTES.md) — running ops log of every change, decision & credential rotation
- 🧭 [`People_Nucleus/docs/nucleus-architecture.md`](./People_Nucleus/docs/nucleus-architecture.md) — how the hub and portals fit together
- 🪩 [`People_Nucleus/docs/alex.md`](./People_Nucleus/docs/alex.md) — the assistant's name, voice, and rules
- 📐 [`Talent-System/MOXIV_ENTERPRISE_TECHNICAL_DESIGN.md`](./Talent-System/MOXIV_ENTERPRISE_TECHNICAL_DESIGN.md) — InterviewAI enterprise design

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList=12,14,20,24&height=120&section=footer" width="100%"/>

### Built with ❤️ for People Operations

<sub>HR-Portal unifies TalentFlow, InterviewAI, PerformanceLens, ExitVoice and LearnPath into one platform — because hiring, learning, performance and offboarding shouldn't live in five disconnected tools.</sub>

<br/>

<img src="https://img.shields.io/badge/maintained-yes-brightgreen?style=flat-square"/>
<img src="https://img.shields.io/badge/status-active%20development-blue?style=flat-square"/>
<img src="https://img.shields.io/badge/license-proprietary-lightgrey?style=flat-square"/>

</div>
