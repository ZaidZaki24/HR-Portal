# Moxiv Enterprise

Multi-tenant AI interviewing platform. Reuses the v1 AWS architecture
(WAF → ALB → ECS app+worker → SQS → Bedrock → Polly + S3 + DynamoDB) and adds
Transcribe, Rekognition, Textract, KVS WebRTC, Cognito, SES where required.
See [MOXIV_ENTERPRISE_TECHNICAL_DESIGN.md](MOXIV_ENTERPRISE_TECHNICAL_DESIGN.md).

## Layout
```
backend/     FastAPI app (app.py) + SQS worker (worker.py) + domain modules
frontend/    Next.js — candidate flow, tenant admin, super-admin console
```

## Backend — run locally
```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # fill in JWT_SECRET_KEY, SQS_QUEUE_URL, buckets
export ENABLE_DEV_LOGIN=true  # lets the admin consoles sign in without Cognito
uvicorn app:app --reload --port 8080     # API
python worker.py                          # evaluation worker (separate shell)
python agent_runtime.py                   # autonomous agents (separate shell)
```
`agent_runtime.py` runs the autonomous AI agents on a loop; watch them live in the
**Agent Monitoring** tab. `create_resources.py` provisions the `MoxivAgents` +
`MoxivAgentActivity` tables they use. Agents:
- **Screening & Ranking Agent** — owns the pre-interview funnel: parse/score new
  applicants, advance strong fits into the AI interview + invite, flag the rest.
- **Interview Agent** — owns the interview pipeline: candidate verification,
  evaluating completed AI interviews into stored/ranked reports (shared with the
  SQS worker via `interview_pipeline.py`, claim-guarded so nothing is evaluated
  twice), plus the Microsoft Teams companion for human interviews.

Teams runs in **simulation** mode locally (no Azure needed). For real meetings set
`MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_ORGANIZER_USER_ID` (Entra
app with Graph `OnlineMeetings.ReadWrite.All` + `OnlineMeetingTranscript.Read.All`,
admin-consented).
AWS calls (Bedrock, Polly, Transcribe, Rekognition, Textract, S3, DynamoDB, SQS)
use your default AWS credentials/role. Create the DynamoDB tables, S3 buckets,
and SQS queue named in `config.py` first (or via `infra/`).

## Frontend — run locally
```bash
cd frontend
npm install
echo "NEXT_PUBLIC_API_BASE=http://localhost:8080" > .env.local
npm run dev        # http://localhost:3000
```

## Cost model
~$0.50 per candidate (~$2,618/mo at 200/day × 6 days/week). Levers baked in:
Haiku for question generation + Sonnet for evaluation (`config.py` model routing),
Bedrock prompt caching, VAD-gated Transcribe, 30s face-frame sampling.

## Deploy — ECS (v1 flow)
```bash
cd backend && ACCOUNT_ID=<id> REGION=ap-southeast-2 ./deploy.sh
```
Builds both images, pushes to ECR (`moxiv-app`, `moxiv-worker-repo`), and rolls
the ECS services — the same flow as v1.

## Deploy — EC2 dev box (CI/CD)
Target: **AK-Moxiv-Dev**, `i-0f57b2fb0037ba7fa` @ `52.63.65.140` (ap-southeast-2).

| | URL | systemd units |
|---|---|---|
| API | http://52.63.65.140:8001 | `moxiv-api` |
| Web | http://52.63.65.140:3000 | `moxiv-web` |
| Background | — | `moxiv-worker`, `moxiv-agents` |

Ports match the instance security group (`launch-wizard-38`: 22, 3000, 5173,
8000, 8001, 8888). nginx on `:80` already reverse-proxies to `:8001`.

**The instance has no outbound internet** — it is network-contained, so `dnf`,
`pip`, `npm`, and `git` cannot reach anything from the box. The pipeline is
built around that: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)
builds the Next.js bundle, `node_modules`, and the Python wheels on the GitHub
runner, rsyncs them in over SSH, then runs
[`deploy/ec2-release.sh`](deploy/ec2-release.sh), which installs the wheels with
`--no-index` and restarts the four services. Nothing is fetched on the far side.

Runs on every push to `main`, or manually via **Actions → Deploy to EC2 → Run
workflow**.

Repo config it depends on (already set):
- Secrets — `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY` (the CI deploy key)
- Variables — `NEXT_PUBLIC_API_BASE`, `NEXT_PUBLIC_ADMIN_CNIC`

One-time box setup is [`deploy/ec2-provision.sh`](deploy/ec2-provision.sh)
(systemd units + sudoers); `backend/.env` is copied up by hand and is never in
git or CI.

## Roles
- **Candidate** — invite link, face-match only (no OTP / gov ID)
- **Recruiter / Tenant Admin** — `/admin` (tenant-scoped)
- **Super Admin** — `/superadmin` (cross-tenant god-mode + monitoring + audit)
```
