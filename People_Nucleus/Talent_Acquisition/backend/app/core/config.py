"""
Central configuration for Moxiv Enterprise.

Everything env-driven. No secrets hardcoded — pull JWT secret, Bedrock config,
and SMTP/SES creds from environment / AWS Secrets Manager at deploy time.
"""
import os

# ── AWS regions ────────────────────────────────────────────────────────────
# This account's Claude/Bedrock access is in us-east-1 (confirmed from the v1
# task definition); DynamoDB + other services stay in ap-southeast-2.
AWS_REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
DYNAMODB_REGION = os.environ.get("DYNAMODB_REGION", AWS_REGION)
BEDROCK_REGION = os.environ.get("BEDROCK_REGION", "us-east-1")

# ── Bedrock — Claude model routing ─────────────────────────────────────────
# Verified available on this account (us-east-1 inference profiles).
# NOTE: v1's claude-3-5-haiku is END-OF-LIFE at AWS — do not use it.
# Cheap/fast Haiku for high-volume question generation; Sonnet for the hiring
# decision (the one call per interview that must be right).
MODEL_HAIKU = os.environ.get("BEDROCK_MODEL_HAIKU", "us.anthropic.claude-haiku-4-5-20251001-v1:0")
MODEL_SONNET = os.environ.get("BEDROCK_MODEL_SONNET", "us.anthropic.claude-sonnet-5")
MODEL_OPUS = os.environ.get("BEDROCK_MODEL_OPUS", "us.anthropic.claude-opus-4-8")

# Which model each task uses. Change here to re-balance cost vs quality.
MODEL_FOR_CV_PARSE = os.environ.get("MODEL_CV_PARSE", MODEL_HAIKU)
MODEL_FOR_QUESTION = os.environ.get("MODEL_QUESTION", MODEL_HAIKU)
MODEL_FOR_FOLLOWUP = os.environ.get("MODEL_FOLLOWUP", MODEL_HAIKU)
MODEL_FOR_EVALUATION = os.environ.get("MODEL_EVALUATION", MODEL_SONNET)
MODEL_FOR_COPILOT = os.environ.get("MODEL_COPILOT", MODEL_SONNET)

# Prompt caching: cache the stable JD/rubric/system prefix (~90% cheaper reads).
# Safe on the Haiku 4.5 / Sonnet 5 profiles above.
BEDROCK_PROMPT_CACHING = os.environ.get("BEDROCK_PROMPT_CACHING", "true").lower() == "true"


# ══ LLM provider ═══════════════════════════════════════════════════════════
# "groq" or "bedrock". A config switch rather than a code change, so a provider
# outage or a model regression is a restart away from being reverted — the same
# pattern as DB_BACKEND. See llm.py.
LLM_PROVIDER = os.environ.get("LLM_PROVIDER", "bedrock").strip().lower()

GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "")

# ── Anthropic (Claude) direct API — set LLM_PROVIDER=anthropic to use it ──────
# Small/fast tier (Alex, fit scoring, CV parse) defaults to Haiku for cost;
# strong tier (evaluation, copilot) defaults to Sonnet. Override per-task below.
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
# Org-level keys (not scoped to a workspace) must send a workspace id. Leave
# empty when using a workspace-scoped key.
ANTHROPIC_WORKSPACE_ID = os.environ.get("ANTHROPIC_WORKSPACE_ID", "")
ANTHROPIC_MODEL_SMALL = os.environ.get("ANTHROPIC_MODEL_SMALL", "claude-haiku-4-5-20251001")
ANTHROPIC_MODEL_LARGE = os.environ.get("ANTHROPIC_MODEL_LARGE", "claude-sonnet-5-5")
ANTHROPIC_MODEL_CV_PARSE = os.environ.get("ANTHROPIC_MODEL_CV_PARSE", ANTHROPIC_MODEL_SMALL)
ANTHROPIC_MODEL_QUESTION = os.environ.get("ANTHROPIC_MODEL_QUESTION", ANTHROPIC_MODEL_SMALL)
ANTHROPIC_MODEL_FOLLOWUP = os.environ.get("ANTHROPIC_MODEL_FOLLOWUP", ANTHROPIC_MODEL_SMALL)
ANTHROPIC_MODEL_EVALUATION = os.environ.get("ANTHROPIC_MODEL_EVALUATION", ANTHROPIC_MODEL_LARGE)
ANTHROPIC_MODEL_COPILOT = os.environ.get("ANTHROPIC_MODEL_COPILOT", ANTHROPIC_MODEL_LARGE)

# The Alex voice assistant (its command interpreter and the requisition chat) can
# run on its own provider. "auto" (default): Claude whenever ANTHROPIC_API_KEY is
# set, else LLM_PROVIDER. Alex was tuned and tested on Claude Haiku, and one Alex
# command is ~2.5k tokens, which a free-tier Groq key (8k tokens/min) runs out of
# after three commands. Set to "default" to keep Alex on LLM_PROVIDER.
ALEX_LLM_PROVIDER = os.environ.get("ALEX_LLM_PROVIDER", "auto").strip().lower()

# ── LLM usage accounting and answer reuse (app/infra/llm/usage.py) ─────────────
# Every model call is recorded (caller, model, tokens, cache use, cost, time) in
# the LlmUsage table; see GET /agents/llm-usage.
LLM_USAGE_ENABLED = os.environ.get("LLM_USAGE_ENABLED", "true").lower() == "true"
T_LLM_USAGE = os.environ.get("T_LLM_USAGE", "LlmUsage")

# Sample data (sample marketplace workforce, the requisition chat's sample
# employee list). Off in the live system, which holds real data only; a demo
# environment can switch it on.
DEMO_DATA_ENABLED = os.environ.get("DEMO_DATA_ENABLED", "false").lower() == "true"
# Parsed CV profiles by content fingerprint, so a CV is parsed once however many
# roles it applies to.
T_CV_PARSE_CACHE = os.environ.get("T_CV_PARSE_CACHE", "CvParseCache")
# Read + score a new CV in one model call instead of two (see agents/ats.py).
# Off by default: measured on 3 CVs it sends ~80% fewer input tokens but costs
# ~30% more, because the profile is then written by the larger (pricier-output)
# scoring model. Turn on if a provider's tokens-per-minute limit is the bottleneck.
ATS_SINGLE_CALL = os.environ.get("ATS_SINGLE_CALL", "false").lower() == "true"
# Price overrides, USD per 1M tokens: {"model-id": {"input":..,"cached":..,"cache_write":..,"output":..}}
LLM_PRICES = os.environ.get("LLM_PRICES", "")
# Alex's spoken replies (ElevenLabs) are recorded in the same usage table, in
# characters read aloud. ElevenLabs bills by character on the account's own plan,
# so no price is assumed: set the plan's USD per 1,000 characters to show a cost.
TTS_PRICE_PER_1K_CHARS = os.environ.get("TTS_PRICE_PER_1K_CHARS", "")
# Reuse an identical recent answer (same task, prompt and budget) for these
# callers only: their output should not change for the same input. 0 disables.
LLM_REUSE_SECONDS = int(os.environ.get("LLM_REUSE_SECONDS", "600"))
LLM_REUSE_MAX = int(os.environ.get("LLM_REUSE_MAX", "500"))
LLM_REUSE_CALLERS = os.environ.get(
    "LLM_REUSE_CALLERS",
    "agents.ats,candidates.resume,copilot.service.alex,talent_acquisition.chat.requisition_chat,"
    "marketplace.service,agents.job_posting")
# Mark the stable prompt prefix cacheable on the Anthropic API. "5m" (default,
# write = 1.25x input) or "1h" (write = 2x) — 1h pays off when calls are spread out.
ANTHROPIC_PROMPT_CACHING = os.environ.get("ANTHROPIC_PROMPT_CACHING", "true").lower() == "true"
ANTHROPIC_CACHE_TTL = os.environ.get("ANTHROPIC_CACHE_TTL", "5m").strip().lower()
# Model for Alex's interpreter and the requisition chat on Claude. Haiku 4.5 only
# caches prompts of 4,096+ tokens (Alex's is ~2,550); Sonnet 5.5 caches from 512.
# Measured on 40 commands: Sonnet 5.5 + caching 40/40 correct at ~$0.0013 per
# command vs Haiku 4.5 39/40 at ~$0.0029; median 1.4s vs 1.2s.
ANTHROPIC_MODEL_ALEX = os.environ.get("ANTHROPIC_MODEL_ALEX", "claude-sonnet-5-5")
# The requisition chat is the opposite case: a short fixed prompt (little to
# cache) and long replies. Measured: Haiku $0.0017/turn, 1.9s median vs Sonnet
# 5.5 $0.0025/turn, 2.8s, same results. So it stays on the small model.
ANTHROPIC_MODEL_CHAT = os.environ.get("ANTHROPIC_MODEL_CHAT", ANTHROPIC_MODEL_SMALL)
# Sonnet occasionally takes 4-8s to answer. If the Alex model hasn't answered
# within this many seconds, ask ANTHROPIC_MODEL_SMALL instead, so voice never stalls.
ALEX_FIRST_TRY_SECONDS = float(os.environ.get("ALEX_FIRST_TRY_SECONDS", "4"))

# ── ElevenLabs TTS for the Alex voice assistant (optional) ────────────────────
# When ELEVENLABS_API_KEY is set, Alex speaks with this voice; otherwise it falls
# back to the browser's built-in voice. Default voice is "Brian" (natural male).
ELEVENLABS_API_KEY = os.environ.get("ELEVENLABS_API_KEY", "")
ELEVENLABS_VOICE_ID = os.environ.get("ELEVENLABS_VOICE_ID", "bIHbv24MWmeRgasZH58o")  # Will (warm, friendly male)
ELEVENLABS_MODEL = os.environ.get("ELEVENLABS_MODEL", "eleven_turbo_v2_5")  # natural quality, low latency

# Model routing. gpt-oss-120b is the strongest model on Groq and gets the
# hiring decision + copilot; the 20b is several times faster and handles
# generation and CV parsing, which are high-volume and lower-stakes.
GROQ_MODEL_LARGE = os.environ.get("GROQ_MODEL_LARGE", "openai/gpt-oss-120b")
GROQ_MODEL_SMALL = os.environ.get("GROQ_MODEL_SMALL", "openai/gpt-oss-20b")

GROQ_MODEL_CV_PARSE = os.environ.get("GROQ_MODEL_CV_PARSE", GROQ_MODEL_SMALL)
GROQ_MODEL_QUESTION = os.environ.get("GROQ_MODEL_QUESTION", GROQ_MODEL_SMALL)
GROQ_MODEL_FOLLOWUP = os.environ.get("GROQ_MODEL_FOLLOWUP", GROQ_MODEL_SMALL)
# Evaluation goes to compound, not the 120b. On this key's tier the 120b allows
# only 8k tokens/minute INCLUDING the completion, and an interview evaluation
# prompt (full transcript + rubric) plus its report exceeds that. compound has
# 70k tokens/minute, which fits, at the cost of an 8192-token output ceiling —
# ample, because that 24k default was sized for Claude's extended thinking.
# compound has the TPM headroom but ignores strict output contracts — given a
# transcript and "respond ONLY with JSON" it wrote a markdown essay answering
# the questions instead of scoring them. gpt-oss-120b honours JSON mode, so
# evaluation runs there and the budget is sized to fit the tier's 8k tokens/min
# (prompt AND completion count toward it).
GROQ_MODEL_EVALUATION = os.environ.get("GROQ_MODEL_EVALUATION", GROQ_MODEL_LARGE)
# Output ceiling for evaluation specifically. Bedrock's 24k default was sized
# for Claude's extended thinking and is far above what this tier allows.
# 4500, not 7000. The real build_evaluation_prompt is ~2,300 tokens and this
# tier counts prompt + max_completion_tokens together against an 8,000/min
# ceiling — so a 7,000 budget made every genuine evaluation fail with HTTP 413.
# Verified against the actual prompt builder, not a simplified test prompt.
GROQ_EVAL_MAX_TOKENS = int(os.environ.get("GROQ_EVAL_MAX_TOKENS", "4500"))
GROQ_MODEL_COPILOT = os.environ.get("GROQ_MODEL_COPILOT", GROQ_MODEL_LARGE)

# Low but not zero: interview questions should vary between candidates for the
# same role, while evaluation stays reproducible enough to defend.
GROQ_TEMPERATURE = float(os.environ.get("GROQ_TEMPERATURE", "0.3"))
GROQ_TIMEOUT = int(os.environ.get("GROQ_TIMEOUT", "300"))
# Ceiling for the retry-with-more-budget path in groq_llm, so a pathological
# reasoning loop cannot escalate forever.
GROQ_MAX_COMPLETION_CAP = int(os.environ.get("GROQ_MAX_COMPLETION_CAP", "32000"))
# Tokens-per-minute ceiling for this API tier. Groq counts the PROMPT plus
# max_completion_tokens against it, so a request is rejected for being "too
# large" even when the model's context window would hold it easily. The client
# sizes every budget against this. 0 disables the check (paid tiers).
GROQ_TPM_LIMIT = int(os.environ.get("GROQ_TPM_LIMIT", "8000"))

# ── S3 ─────────────────────────────────────────────────────────────────────
ARTIFACTS_BUCKET = os.environ.get("MOXIV_ARTIFACTS_BUCKET", "moxiv-artifacts")
ANALYTICS_BUCKET = os.environ.get("MOXIV_ANALYTICS_BUCKET", "moxiv-analytics")

# ── SQS ────────────────────────────────────────────────────────────────────
SQS_QUEUE_URL = os.environ.get(
    "SQS_QUEUE_URL",
    "https://sqs.ap-southeast-2.amazonaws.com/000000000000/moxiv-interview-queue",
)
SQS_REGION = os.environ.get("SQS_REGION", AWS_REGION)

# ── Operational datastore ───────────────────────────────────────────────────
# "sql"    → SQL Server (AI_Hiring) over the corporate VPN
# "dynamo" → DynamoDB (the original store)
# Kept switchable so the migration is reversible: the live interview loop
# writes on every answer, and if the tunnel misbehaves we need a way back
# without a deploy.
DB_BACKEND = os.environ.get("DB_BACKEND", "dynamo").lower()

# ── PostgreSQL backend (shared DB for multi-pod / HA) ──────────────────────
# Used when DB_BACKEND=postgres. Fully connection-string driven so the same code
# runs against a local Postgres (dev), an in-cluster HA Postgres (staging), or
# the Jazz managed DB (prod) — only the secret changes, never the code.
# DATABASE_URL wins if set; otherwise it is built from the parts below.
DATABASE_URL = os.environ.get("DATABASE_URL", "")
POSTGRES_HOST = os.environ.get("POSTGRES_HOST", "localhost")
POSTGRES_PORT = os.environ.get("POSTGRES_PORT", "5432")
POSTGRES_DB = os.environ.get("POSTGRES_DB", "nucleus")
POSTGRES_USER = os.environ.get("POSTGRES_USER", "")
POSTGRES_PASSWORD = os.environ.get("POSTGRES_PASSWORD", "")
POSTGRES_SSLMODE = os.environ.get("POSTGRES_SSLMODE", "prefer")
PG_POOL_MIN = int(os.environ.get("PG_POOL_MIN", "1"))
PG_POOL_MAX = int(os.environ.get("PG_POOL_MAX", "10"))


def pg_dsn() -> str:
    """The Postgres connection string, from DATABASE_URL or the parts above."""
    if DATABASE_URL:
        return DATABASE_URL
    auth = POSTGRES_USER + (f":{POSTGRES_PASSWORD}" if POSTGRES_PASSWORD else "")
    auth = (auth + "@") if auth else ""
    return f"postgresql://{auth}{POSTGRES_HOST}:{POSTGRES_PORT}/{POSTGRES_DB}?sslmode={POSTGRES_SSLMODE}"

# ── DynamoDB table names ───────────────────────────────────────────────────
# NOTE: v1 already has `Users` and `Candidates` tables with a different key
# schema (v1 Candidates uses CNIC as the PK). v2 uses its own names so it never
# collides with — or touches — v1 data.
T_TENANTS = os.environ.get("T_TENANTS", "Tenants")
T_USERS = os.environ.get("T_USERS", "MoxivUsers")
T_CANDIDATES = os.environ.get("T_CANDIDATES", "MoxivCandidates")
T_PROFILES = os.environ.get("T_PROFILES", "CandidateProfiles")
T_JOBS = os.environ.get("T_JOBS", "Jobs")
T_COMPETENCIES = os.environ.get("T_COMPETENCIES", "Competencies")
T_PIPELINES = os.environ.get("T_PIPELINES", "Pipelines")
T_INTERVIEWS = os.environ.get("T_INTERVIEWS", "Interviews")
T_RESULTS = os.environ.get("T_RESULTS", "InterviewResults")
T_RANKINGS = os.environ.get("T_RANKINGS", "Rankings")
T_INTEGRITY = os.environ.get("T_INTEGRITY", "IntegrityReports")
T_SESSIONS = os.environ.get("T_SESSIONS", "Sessions")
T_AUDIT = os.environ.get("T_AUDIT", "AuditLogs")
T_COMMS = os.environ.get("T_COMMS", "Communications")
# Autonomous AI agents: registry/state + the per-action activity feed that powers
# the Agent Monitoring tab.
T_AGENTS = os.environ.get("T_AGENTS", "MoxivAgents")
T_APPROVALS = os.environ.get("T_APPROVALS", "AgentApprovals")
# Durable inbox for inbound Culture Quotient webhooks (accept-fast → queue →
# workers). Each row is one delivery; the worker drains it into the candidate.
T_CQ_INBOX = os.environ.get("T_CQ_INBOX", "CultureQuotientInbox")
# The full Moxiv AI-interview result for each interview (scores, competencies,
# dimensions, per-answer analysis, transcript, integrity), copied into OUR
# database so it survives anything on Moxiv's side. The candidate row keeps
# only the headline fields the pipeline needs.
T_MOXIV_RESULTS = os.environ.get("T_MOXIV_RESULTS", "MoxivResults")
T_AGENT_ACTIVITY = os.environ.get("T_AGENT_ACTIVITY", "MoxivAgentActivity")
# Talent Acquisition: hiring requisitions raised by HRBP, approved by POCs, then
# posted as jobs by the Job Posting Agent.
T_REQUISITIONS = os.environ.get("T_REQUISITIONS", "Requisitions")
# Resignation alerts (from PeopleHub; manual trigger until integrated) that seed
# a replacement hire via Talent Management or Talent Acquisition.
T_RESIGNATIONS = os.environ.get("T_RESIGNATIONS", "Resignations")
# Self-serve candidate accounts for the careers site (email + password), so an
# applicant signs up once and can apply to multiple jobs and track their status.
T_CANDIDATE_ACCOUNTS = os.environ.get("T_CANDIDATE_ACCOUNTS", "CandidateAccounts")
# Hiring activity log: every human action on a requisition/job (line manager,
# HOD, HR/TA, email approvers), shown on the Logs tab scoped to the viewer.
T_ACTIVITY_LOGS = os.environ.get("T_ACTIVITY_LOGS", "HiringActivityLogs")

# ── Internal Talent Marketplace ────────────────────────────────────────────
# The "hire from within first" layer: existing employees (talent profiles), the
# internal opportunities open to them (roles / gigs / mentorships), and the
# expressions of interest / applications that connect the two. Same
# document-per-row shape and tenant scoping as everything else.
T_EMPLOYEES = os.environ.get("T_EMPLOYEES", "MoxivEmployees")
T_OPPORTUNITIES = os.environ.get("T_OPPORTUNITIES", "MoxivOpportunities")
T_MKT_APPLICATIONS = os.environ.get("T_MKT_APPLICATIONS", "MarketplaceApplications")
# Employee referrals (refer a person against a published job) and the login/audit
# trail shown in the Admin console.
T_REFERRALS = os.environ.get("T_REFERRALS", "Referrals")
T_LOGIN_AUDIT = os.environ.get("T_LOGIN_AUDIT", "LoginAudit")
# HR source sync: run history, per-table status and the scheduler's claim.
T_HR_SYNC = os.environ.get("T_HR_SYNC", "HrSync")
# Admin Console > People & permissions: the role grid and per-person rights.
T_PERMISSIONS = os.environ.get("T_PERMISSIONS", "NucleusPermissions")
# How long a pod trusts its copy of the permission settings before re-reading
# (an admin's change reaches every pod within this many seconds).
PERMISSIONS_CACHE_SECONDS = int(os.environ.get("PERMISSIONS_CACHE_SECONDS", "15"))

# ── Alumni App (JazzWorld Connect) ───────────────────────────────────────────
# Admins added at runtime from the Alumni App Admin console (on top of the
# seeded ALUMNI_APP_ADMIN_EMAILS above). One row per admin email.
T_ALUMNI_ADMINS = os.environ.get("T_ALUMNI_ADMINS", "AlumniAdmins")
# Events & webinars the admin publishes; the app reads them.
T_ALUMNI_EVENTS = os.environ.get("T_ALUMNI_EVENTS", "AlumniEvents")
# "Refer a business" leads submitted in the app; shown in the admin console.
T_ALUMNI_BUSINESS = os.environ.get("T_ALUMNI_BUSINESS", "AlumniBusinessReferrals")
# Admin-managed app content: News + Spotlight stories, Benefits + redemptions,
# membership Cards, and the Home feed blocks. One row per item, tenant-scoped.
T_ALUMNI_NEWS        = os.environ.get("T_ALUMNI_NEWS", "AlumniNews")
T_ALUMNI_SPOTLIGHT   = os.environ.get("T_ALUMNI_SPOTLIGHT", "AlumniSpotlight")
T_ALUMNI_BENEFITS    = os.environ.get("T_ALUMNI_BENEFITS", "AlumniBenefits")
T_ALUMNI_CARD        = os.environ.get("T_ALUMNI_CARD", "AlumniCards")
T_ALUMNI_REDEMPTIONS = os.environ.get("T_ALUMNI_REDEMPTIONS", "AlumniRedemptions")
T_ALUMNI_HOME        = os.environ.get("T_ALUMNI_HOME", "AlumniHomeContent")
# Community / social: the open post feed (posts + comments + likes + reports),
# the communities/circles members can join, their speaker invites, and
# member↔member / member↔admin direct messaging. One row per item, tenant-scoped.
# POST_LIKES covers both post and comment likes: id = f"{target_id}#{email}".
# COMMUNITY_MEMBERS: id = f"{community_id}#{email}".
T_ALUMNI_POSTS             = os.environ.get("T_ALUMNI_POSTS", "AlumniPosts")
T_ALUMNI_COMMENTS          = os.environ.get("T_ALUMNI_COMMENTS", "AlumniComments")
T_ALUMNI_POST_LIKES        = os.environ.get("T_ALUMNI_POST_LIKES", "AlumniPostLikes")
T_ALUMNI_REPORTS           = os.environ.get("T_ALUMNI_REPORTS", "AlumniReports")
T_ALUMNI_COMMUNITIES       = os.environ.get("T_ALUMNI_COMMUNITIES", "AlumniCommunities")
T_ALUMNI_COMMUNITY_MEMBERS = os.environ.get("T_ALUMNI_COMMUNITY_MEMBERS", "AlumniCommunityMembers")
T_ALUMNI_SPEAKER_INVITES   = os.environ.get("T_ALUMNI_SPEAKER_INVITES", "AlumniSpeakerInvites")
T_ALUMNI_CONVERSATIONS     = os.environ.get("T_ALUMNI_CONVERSATIONS", "AlumniConversations")
T_ALUMNI_MESSAGES          = os.environ.get("T_ALUMNI_MESSAGES", "AlumniMessages")
# HR services: member document requests (tax certificate, salary slip, letters)
# and their status timeline. One row per request, tenant-scoped.
T_ALUMNI_HR_REQUESTS       = os.environ.get("T_ALUMNI_HR_REQUESTS", "AlumniHrRequests")
# Notifications centre: one row per targeted 1:1 notification; plus the member's
# registered push device tokens (id = f"{email}#{token}").
T_ALUMNI_NOTIFICATIONS     = os.environ.get("T_ALUMNI_NOTIFICATIONS", "AlumniNotifications")
T_ALUMNI_DEVICE_TOKENS     = os.environ.get("T_ALUMNI_DEVICE_TOKENS", "AlumniDeviceTokens")
# Mobile-app sign-in log: one row per sign-in event (who is using the app).
T_ALUMNI_LOGIN_AUDIT       = os.environ.get("T_ALUMNI_LOGIN_AUDIT", "AlumniLoginAudit")

# Shared secret the Alumni App's backend (jazzworld-connect api) sends on
# server-to-server calls into Nucleus (header X-Alumni-Secret). When unset, the
# app-facing /alumni/app/* endpoints are closed.
ALUMNI_APP_SHARED_SECRET = os.environ.get("ALUMNI_APP_SHARED_SECRET", "")
# The tenant app submissions (referrals, applications, events) belong to.
ALUMNI_APP_TENANT = os.environ.get("ALUMNI_APP_TENANT", "tenant_demo")

# ── SQL Server — the HR data warehouse (AI_Hiring) ─────────────────────────
# The on-prem HR box, reached over the corporate VPN from the EC2 instance.
# DynamoDB stays the system of record for everything Moxiv owns; this is a
# SEPARATE, read-oriented connection to HR's existing data.
#
# Credentials come from the environment (backend/.env on the box) — never from
# this file, same rule as JWT/SMTP above.
#
# NETWORK: 10.50.81.112 is on the corporate network, not in the VPC. It is only
# reachable once a VPN path exists from the instance; the host name
# LHE-HR-HUB-PD1 does not resolve in the VPC, so connect by IP.
SQL_HOST = os.environ.get("SQL_HOST", "")           # e.g. 10.50.81.112
SQL_PORT = int(os.environ.get("SQL_PORT", "1433"))
SQL_DATABASE = os.environ.get("SQL_DATABASE", "AI_Hiring")
SQL_USER = os.environ.get("SQL_USER", "")
SQL_PASSWORD = os.environ.get("SQL_PASSWORD", "")
# Seconds to wait on connect. Deliberately short: the VPN path may be down, and
# a request thread must never hang on it.
SQL_TIMEOUT = int(os.environ.get("SQL_TIMEOUT", "10"))
# Master switch. Empty host/user/password = disabled, and every SQL call becomes
# a no-op that reports "not configured" instead of raising. This is what lets the
# app run normally today, while the VPN path is still being sorted out.
SQL_ENABLED = bool(SQL_HOST and SQL_USER and SQL_PASSWORD)

# ── HR source sync (daily copy of Jazz HR data into Nucleus) ───────────────
# READ-ONLY connection to the HR SQL Server JPHUB-PD-DB1 (Enable/PMS, iHRMS,
# opd-claim, onboarding). Separate from SQL_* above (that is the AI_Hiring warehouse).
# The password lives only in the OpenShift Secret `nucleus-secret` (key
# HR_SRC_PASSWORD), never in this file or the repo. Empty = sync switched off.
HR_SRC_HOST = os.environ.get("HR_SRC_HOST", "")          # 10.173.3.53
HR_SRC_PORT = int(os.environ.get("HR_SRC_PORT", "1433"))
HR_SRC_USER = os.environ.get("HR_SRC_USER", "")
HR_SRC_PASSWORD = os.environ.get("HR_SRC_PASSWORD", "")
HR_SRC_ENABLED = bool(HR_SRC_HOST and HR_SRC_USER and HR_SRC_PASSWORD)
# What to copy: "Database:spec" separated by ";". spec "*" = every base table in
# that database; otherwise comma-separated schema.table (views allowed).
HR_SYNC_SOURCES = os.environ.get(
    "HR_SYNC_SOURCES",
    "iHRMS:dbo.EmpBase;opd-claim:dbo.org_employee,dbo.opd_dpendents;"
    "onboarding:dbo.VMVIEW_Candidate_Academic_Detail,dbo.EmploymentHst;PMS:*;PMS-Media:*")
# Runs once a day after this hour, Pakistan time (2 = 2 AM PKT). HR_SYNC_DAILY=false
# leaves only the Admin Console "Sync now" button.
HR_SYNC_HOUR_PKT = int(os.environ.get("HR_SYNC_HOUR_PKT", "2"))
HR_SYNC_DAILY = os.environ.get("HR_SYNC_DAILY", "true").lower() == "true"
# Column names never copied (credentials kept in the source apps' own tables).
HR_SYNC_SKIP_COLUMNS = os.environ.get(
    "HR_SYNC_SKIP_COLUMNS", r"pass(word)?|passwd|pwd|salt|secret|token|otp|pin_?code")
# Safety cap per table per run; a bigger table is copied up to this and reported.
HR_SYNC_MAX_ROWS = int(os.environ.get("HR_SYNC_MAX_ROWS", "3000000"))
HR_SYNC_QUERY_TIMEOUT = int(os.environ.get("HR_SYNC_QUERY_TIMEOUT", "3600"))
# Which copied table feeds Nucleus's employee directory (MoxivEmployees), plus
# optional overrides once the real column names are known:
#   HR_SYNC_EMPLOYEE_MAP='{"employee_code":"EmpCode","email":"OfficialEmail"}'
#   HR_SYNC_KEYS='{"iHRMS.dbo.EmpBase":["EmpCode"]}'  (row key for tables without a primary key)
HR_SYNC_EMPLOYEE_SOURCE = os.environ.get("HR_SYNC_EMPLOYEE_SOURCE", "iHRMS.dbo.EmpBase")
HR_SYNC_EMPLOYEE_MAP = os.environ.get("HR_SYNC_EMPLOYEE_MAP", "")
HR_SYNC_KEYS = os.environ.get("HR_SYNC_KEYS", "")
HR_SYNC_TENANT = os.environ.get("HR_SYNC_TENANT", "tenant_demo")

# ── Auth / JWT ─────────────────────────────────────────────────────────────
SECRET_KEY = os.environ.get("JWT_SECRET_KEY", "CHANGE_ME_IN_SECRETS_MANAGER")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.environ.get("ACCESS_TOKEN_EXPIRE_MINUTES", "60"))

# ══ Staff authentication ═══════════════════════════════════════════════════
# Staff sign-in requires a password verified against this PBKDF2 hash. Generate
# one with:  python -m security_cli hash
#
# Before this existed, /auth/staff-login accepted a CNIC and nothing else and
# returned an 8-hour admin token. A CNIC is a national ID — used for SIM
# registration and banking — so it is an identifier, never a secret. Worse, the
# admin CNIC was published in the frontend bundle via NEXT_PUBLIC_ADMIN_CNIC,
# which meant the working admin credential was being served to every visitor.
STAFF_PASSWORD_HASH = os.environ.get("STAFF_PASSWORD_HASH", "")

# Legacy passwordless staff login. Defaults to FALSE and refuses to run unless
# it is also explicitly permitted for a non-production environment.
ENABLE_DEV_LOGIN = os.environ.get("ENABLE_DEV_LOGIN", "false").lower() == "true"
APP_ENV = os.environ.get("APP_ENV", "production").strip().lower()

# Line managers and HODs sign in with their work email, looked up in the Entra
# directory (MS_* app). With this on there is NO second factor — anyone who knows
# a manager's email can sign in as them — so it is for local testing only and
# defaults to off. The email one-time-code step replaces it before go-live.
MANAGER_EMAIL_LOGIN_OPEN = os.environ.get("MANAGER_EMAIL_LOGIN_OPEN", "false").lower() == "true"
# How long a directory lookup (role + direct reports) is reused before Graph is asked again.
ORG_DIRECTORY_CACHE_SECONDS = int(os.environ.get("ORG_DIRECTORY_CACHE_SECONDS", "600"))
# Which directory job titles make someone a head of department (HOD). Jazz titles
# run … → Stream Head → Head of X → Chief → CEO, so "Head of …" / "HOD" is the
# department head and a "Stream Head" is a line manager.
HOD_TITLE_PATTERN = os.environ.get(
    "HOD_TITLE_PATTERN", r"^\s*(head\b|hod\b)|\bhead of department\b")

# ══ A07: email one-time codes ══════════════════════════════════════════════
# Manager email sign-in sends a six-digit code to the directory mailbox and only
# a correct code issues a session, so knowing someone's email is no longer
# enough. Codes are stored hashed, expire, allow a few tries and work once.
# Turning this off brings back email-only sign-in; production refuses to start
# that way (preflight.py).
MANAGER_LOGIN_OTP = os.environ.get("MANAGER_LOGIN_OTP", "true").lower() == "true"
# VAPT / UAT allow-list: these emails may sign in as a line manager WITHOUT being
# in the Entra directory, and the one-time code is returned in the API response so
# testers never depend on mail delivery. Comma-separated. MUST be empty in
# production — clear it before go-live (a non-empty list is a deliberate test door).
# Code-default test managers, UNIONED with any MANAGER_TEST_EMAILS set in the
# environment (so a deployment's existing list is preserved). Test door — remove
# these before go-live along with the other test allow-lists.
_DEFAULT_MANAGER_TEST_EMAILS = "abduhu.khan@jazz.com.pk,zaid.zaki@jazz.com.pk"
MANAGER_TEST_EMAILS = sorted({e.strip().lower() for e in
                              (os.environ.get("MANAGER_TEST_EMAILS", "") + "," + _DEFAULT_MANAGER_TEST_EMAILS).split(",")
                              if e.strip()})
# 30 minutes (was 10). Internal mail delivery can lag, and a code that expires
# before it lands reads to the user as "login is broken". Still single-use and
# rate-limited, so a longer window is a safe usability trade-off.
OTP_TTL_SECONDS = int(os.environ.get("OTP_TTL_SECONDS", "1800"))
OTP_MAX_ATTEMPTS = int(os.environ.get("OTP_MAX_ATTEMPTS", "5"))
T_AUTH_CODES = os.environ.get("T_AUTH_CODES", "AuthCodes")

# Display name on outgoing mail (the sign-in code, invites). The mailbox address
# is still the configured relay sender; this is the friendly name recipients see,
# so codes come from "Nucleus" rather than the Culture-Quotient mailbox name.
MAIL_SENDER_NAME = os.environ.get("MAIL_SENDER_NAME", "Nucleus")

# ══ Email + OTP sign-in for Employees, HR and Admins (4-role login) ═════════
# Three more email-first sign-ins beside the manager flow, all using the same
# emailed one-time code (core/otp.py). Each has its own gate:
#   • Employee — any address on an allowed company domain. Marketplace + the
#     self-service Referral and Resignation pages. No per-person list.
#   • HR        — an allow-list of HR mailboxes (the defaults below, plus any
#     added at runtime as T_USERS rows with role "hr"). Full HR view.
#   • Admin     — a tighter allow-list (plus T_USERS rows with role "admin"):
#     everything HR sees + login/audit history + manage-HR-access.
# All three ALWAYS require the one-time code, and the code is only ever emailed,
# never returned in the response (anti-enumeration, exactly like the manager flow).
EMPLOYEE_EMAIL_LOGIN_OPEN = os.environ.get("EMPLOYEE_EMAIL_LOGIN_OPEN", "true").lower() == "true"
HR_EMAIL_LOGIN_OPEN = os.environ.get("HR_EMAIL_LOGIN_OPEN", "true").lower() == "true"
ADMIN_EMAIL_LOGIN_OPEN = os.environ.get("ADMIN_EMAIL_LOGIN_OPEN", "true").lower() == "true"

# Domains an Employee may sign in from (comma-separated). The OTP goes to that
# mailbox, so only its owner can get in.
EMPLOYEE_LOGIN_DOMAINS = [d.strip().lower() for d in
                          os.environ.get("EMPLOYEE_LOGIN_DOMAINS", "jazz.com.pk").split(",") if d.strip()]

# Company domains for ANY email sign-in (manager/employee/HR/admin). An address
# outside these is rejected up front — the one-time-code step never opens for an
# outsider. Within these domains the per-person checks stay anti-enumeration
# (so no one can probe which specific people are managers/HR/admins).
COMPANY_EMAIL_DOMAINS = [d.strip().lower() for d in
                         os.environ.get("COMPANY_EMAIL_DOMAINS", "jazz.com.pk,guest.jazz.com.pk").split(",") if d.strip()]

# HR mailboxes allowed through the HR tab. Seeded here; an Admin can add more at
# runtime (stored as T_USERS rows, role "hr") without a redeploy.
_DEFAULT_HR_EMAILS = (
    "ali.saeed@jazz.com.pk,kamran.mustafa1@jazz.com.pk,quratulain.zareen@jazz.com.pk,"
    "haider.gardezi@jazz.com.pk,salman.ghani@jazz.com.pk,labiqua.hassan1@jazz.com.pk,"
    "atiq.arshad@jazz.com.pk,fahad.syed@jazz.com.pk,humaira.yaseen@jazz.com.pk,"
    "amreen.khan@jazz.com.pk,amna.ali@jazz.com.pk,esha.aftab1@jazz.com.pk,"
    "khadija.safdar@jazz.com.pk,sarah.ayaz@jazz.com.pk,khadija.nasir@jazz.com.pk,"
    "komal.zahra@jazz.com.pk")
HR_LOGIN_EMAILS = [e.strip().lower() for e in
                   os.environ.get("HR_LOGIN_EMAILS", _DEFAULT_HR_EMAILS).split(",") if e.strip()]

# Admin mailboxes (super-admin: audit + manage HR). An Admin can add more at
# runtime (T_USERS rows, role "admin"); the hardcoded CNIC admin in
# deps.DEV_CNICS stays as a break-glass fallback.
_DEFAULT_ADMIN_EMAILS = (
    "abduhu.khan@jazz.com.pk,zaid.zaki@jazz.com.pk,tazeen.shahid@jazz.com.pk,"
    # talha.khan3 — temporary admin for VAPT / security testing of Moxiv; remove
    # once testing is done.
    "talha.khan3@jazz.com.pk")
ADMIN_LOGIN_EMAILS = [e.strip().lower() for e in
                      os.environ.get("ADMIN_LOGIN_EMAILS", _DEFAULT_ADMIN_EMAILS).split(",") if e.strip()]

# Alumni App admins (JazzWorld Connect). These are the SEED admins who can open
# the Alumni App Admin console on the Nucleus home page; they can add more admins
# at runtime (stored as T_ALUMNI_ADMINS rows), so treat this list as the
# bootstrap/break-glass set, not the full roster. Env ALUMNI_APP_ADMIN_EMAILS
# overrides the seed.
_DEFAULT_ALUMNI_APP_ADMIN_EMAILS = (
    "abduhu.khan@jazz.com.pk,zaid.zaki@jazz.com.pk,saqib.riaz1@jazz.com.pk,"
    "osman.ahmed@jazz.com.pk,quratulain.zareen@jazz.com.pk")
ALUMNI_APP_ADMIN_EMAILS = [e.strip().lower() for e in
                           os.environ.get("ALUMNI_APP_ADMIN_EMAILS",
                                          _DEFAULT_ALUMNI_APP_ADMIN_EMAILS).split(",") if e.strip()]

# ── Talent Acquisition RBAC: divisions + HRBP / TA rosters ───────────────────
# Four access roles. Two come from the Entra / MS Teams directory already
# (Hiring Manager = line_manager, Functional Head / HOD = hod). The two HR-side
# roles are a hardcoded roster per division, and each is scoped to see and act on
# ONLY their own division(s)' hiring (talent_acquisition/scope.py):
#   HRBP            — HR business partner for a division
#   TA / Recruiter  — recruiter / stream head for a division
# These addresses are already on HR_LOGIN_EMAILS (so they can sign in); the rosters
# give them their specific role and division scope, taking precedence over plain
# "hr". The requisition form's divisions are TA_DIVISIONS (see chat.py).
TA_DIVISIONS = [
    "Jazz GSM", "JLV", "TPL", "Technology", "AI", "JazzCash", "Teknosys",
    "Legal Affairs", "Corporate & Regulatory Affairs", "Strategy",
    "Ethics & Compliance", "Enterprise Solutions", "Finance",
]

HRBP_BY_DIVISION = {
    "Jazz GSM": ["amreen.khan@jazz.com.pk", "amna.ali@jazz.com.pk"],
    "JLV": ["amreen.khan@jazz.com.pk", "amna.ali@jazz.com.pk"],
    "Technology": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk"],
    "AI": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk"],
    "JazzCash": ["ali.ashraf4@jazz.com.pk"],
    "Teknosys": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
    "Legal Affairs": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
    "Corporate & Regulatory Affairs": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
    "Strategy": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
    "Ethics & Compliance": ["esha.aftab1@jazz.com.pk", "khadija.safdar@jazz.com.pk", "amna.ali@jazz.com.pk"],
    "Enterprise Solutions": ["sarah.ayaz@jazz.com.pk", "khadija.nasir@jazz.com.pk"],
    "Finance": ["sarah.ayaz@jazz.com.pk", "khadija.nasir@jazz.com.pk"],
    # TPL: no HRBP assigned
}

TA_BY_DIVISION = {
    "Jazz GSM": ["ali.saeed@jazz.com.pk", "haider.gardezi@jazz.com.pk"],
    "JLV": ["ali.saeed@jazz.com.pk", "haider.gardezi@jazz.com.pk"],
    "TPL": ["kamran.mustafa1@jazz.com.pk"],
    "Technology": ["quratulain.zareen@jazz.com.pk", "labiqua.hassan1@jazz.com.pk"],
    "JazzCash": ["quratulain.zareen@jazz.com.pk", "atiq.arshad@jazz.com.pk"],
    "Teknosys": ["quratulain.zareen@jazz.com.pk", "atiq.arshad@jazz.com.pk"],
    "AI": ["quratulain.zareen@jazz.com.pk"],
    "Legal Affairs": ["quratulain.zareen@jazz.com.pk", "labiqua.hassan1@jazz.com.pk"],
    "Corporate & Regulatory Affairs": ["quratulain.zareen@jazz.com.pk", "labiqua.hassan1@jazz.com.pk"],
    "Strategy": ["quratulain.zareen@jazz.com.pk", "labiqua.hassan1@jazz.com.pk"],
    "Ethics & Compliance": ["quratulain.zareen@jazz.com.pk", "labiqua.hassan1@jazz.com.pk"],
    "Enterprise Solutions": ["salman.ghani@jazz.com.pk", "fahad.syed@jazz.com.pk", "humaira.yaseen@jazz.com.pk"],
    "Finance": ["salman.ghani@jazz.com.pk", "fahad.syed@jazz.com.pk", "humaira.yaseen@jazz.com.pk"],
}


def _divisions_of(mapping: dict) -> dict:
    """email (lowercased) -> set of divisions they cover."""
    out: dict = {}
    for div, emails in mapping.items():
        for e in emails:
            out.setdefault(e.strip().lower(), set()).add(div)
    return out


HRBP_DIVISIONS_OF = _divisions_of(HRBP_BY_DIVISION)
TA_DIVISIONS_OF = _divisions_of(TA_BY_DIVISION)
HRBP_EMAILS = set(HRBP_DIVISIONS_OF)
TA_EMAILS = set(TA_DIVISIONS_OF)

# ── Offboarding Buddy (Jazzmin) single sign-on ───────────────────────────────
# When a signed-in user opens Offboarding from the hub, Nucleus hands their
# identity to Jazzmin in a short-lived token signed with this secret, shared ONLY
# between the two backends (set the SAME value on jazzmin-api). Empty → the
# hand-off is disabled and the endpoint says so.
SSO_SHARED_SECRET = os.environ.get("SSO_SHARED_SECRET", "")
OFFBOARDING_PUBLIC_URL = os.environ.get(
    "OFFBOARDING_PUBLIC_URL", "https://jazzmin-people-org.apps.ocpv2.jazz.com.pk")

# Ascend (the learning platform) single sign-on hand-off. Its own shared secret,
# separate from Offboarding's, so a leak on one app can't forge tokens for the
# other. Set the SAME value on Ascend's deployment (ASCEND_SSO_SECRET there).
# Empty → the hand-off is disabled and the endpoint says so.
ASCEND_SSO_SECRET = os.environ.get("ASCEND_SSO_SECRET", "")
ASCEND_PUBLIC_URL = os.environ.get(
    "ASCEND_PUBLIC_URL", "https://ascend-people-org.apps.ocpv2.jazz.com.pk")

# Sign-in by CNIC alone (no secret) for invite-less candidates. Nothing in the
# app calls it any more, and a CNIC is not a secret, so it is off unless a
# deployment explicitly needs it back.
CANDIDATE_CNIC_LOGIN_ENABLED = os.environ.get("CANDIDATE_CNIC_LOGIN_ENABLED", "false").lower() == "true"

# ══ A07: sign-out that really ends the session ═════════════════════════════
# Signing out records the token's id here until it would have expired, and
# every request checks it, so a copied token stops working at sign-out.
T_REVOKED_TOKENS = os.environ.get("T_REVOKED_TOKENS", "RevokedTokens")
# Browser sessions are HttpOnly cookies (core/auth.py). Secure (https only, with
# the __Host- name prefix) everywhere except plain-http local development.
SESSION_COOKIE_SECURE = os.environ.get(
    "SESSION_COOKIE_SECURE",
    "false" if APP_ENV in ("dev", "development", "local", "test") else "true").lower() == "true"

# ══ A01: public endpoints act for these tenants only ═══════════════════════
# The careers site, public apply and job feeds take a tenant id from the
# request; only these may be named, so nobody can write into another tenant.
PUBLIC_TENANTS = [t.strip() for t in os.environ.get("PUBLIC_TENANTS", "tenant_demo").split(",") if t.strip()]

# ══ A10 (SSRF): outbound webhooks ══════════════════════════════════════════
# Staff-registered webhook URLs must be https and resolve to public addresses,
# checked when registered and again on every delivery (DNS can change).
WEBHOOK_ALLOW_HTTP = os.environ.get("WEBHOOK_ALLOW_HTTP", "false").lower() == "true"
WEBHOOK_ALLOWED_HOSTS = [h.strip().lower() for h in os.environ.get("WEBHOOK_ALLOWED_HOSTS", "").split(",") if h.strip()]
WEBHOOK_MAX_PER_TENANT = int(os.environ.get("WEBHOOK_MAX_PER_TENANT", "10"))

# ── Rate limits: (max_requests, window_seconds, block_seconds) ─────────────
# Login gets a penalty box: five wrong passwords and that IP waits 15 minutes,
# which is what makes guessing impractical rather than merely slow.
# Keyed on the real connection (see security.client_ip), which behind the router
# is effectively global — so these are tuned as unspoofable throughput caps, not
# strict per-browser limits. The per-account lockout below is the targeted-attack
# defence; these cap spraying so X-Forwarded-For can't be rotated to get around it.
RL_LOGIN = (20, 60, 300)
RL_CANDIDATE_LOGIN = (20, 60, 300)
RL_PUBLIC_POST = (30, 60, 0)
RL_WEBHOOK = (60, 60, 0)
RL_BLOB_PUT = (60, 300, 0)
# Sign-in attempts per account (CNIC or email), on top of the per-IP limit, so
# guessing from many addresses at one account is stopped too.
RL_LOGIN_ACCOUNT = (10, 900, 900)
# Global throughput cap on login endpoints — keyed on a constant, so it can't be
# bypassed by rotating X-Forwarded-For or spreading a spray across many CNICs.
# Generous enough for an internal portal, low enough to throttle automated spraying.
RL_LOGIN_GLOBAL = (20, 60, 180)
# Rate limiting keys on the real TCP connection, never the client-supplied
# X-Forwarded-For (which the caller controls and can rotate to bypass per-IP
# limits). Set >0 only behind a proxy you fully trust to append the real client.
RATE_LIMIT_TRUSTED_PROXY_HOPS = int(os.environ.get("RATE_LIMIT_TRUSTED_PROXY_HOPS", "0"))
# Code requests per email address: stops mail-bombing a manager's inbox.
RL_OTP_SEND = (3, 600, 600)
# AI-backed endpoints, per signed-in user: each call costs model tokens, so a
# script with a stolen or valid token can't run up the bill (OWASP A04 / API4).
RL_AI_USER = (int(os.environ.get("RL_AI_PER_MINUTE", "30")), 60, 0)
RL_HEALTH_DETAIL = (30, 60, 0)
# Public LinkedIn job feed, per source IP. Generous — LinkedIn's crawler pulls
# periodically, not in bursts — so normal crawling is never throttled, but a
# flood (OWASP A04 / VAPT VULN-003) is stopped with 429.
RL_LINKEDIN_FEED = (int(os.environ.get("RL_LINKEDIN_FEED_PER_MINUTE", "60")), 60, 0)
# Where the counters live. "auto": in Postgres when the app runs on Postgres, so
# every pod shares one count (otherwise each of the 2-6 pods would allow the
# full limit); in-process otherwise. "memory" / "postgres" force one.
RATE_LIMIT_BACKEND = os.environ.get("RATE_LIMIT_BACKEND", "auto").strip().lower()

# ══ Agent action gating (OWASP LLM03) ══════════════════════════════════════
# The screening agent acts on a model-generated score, derived from a
# candidate-supplied CV that a prompt injection can influence. Advancing,
# inviting and rejecting are externally visible and irreversible, so they are
# queued for a human by default. Set to false only with a documented
# residual-risk decision.
SCREENING_REQUIRE_APPROVAL = os.environ.get(
    "SCREENING_REQUIRE_APPROVAL", "true").lower() == "true"

# ══ Per-interview LLM budget (OWASP LLM06) ═════════════════════════════════
# Every answer a candidate submits costs an inference call. Nothing previously
# bounded that, so one session could be replayed indefinitely — denial of wallet
# rather than denial of service, since no single request looks abusive.
# Generous enough that a real 10-question interview with follow-ups and two
# exercises never reaches it.
INTERVIEW_MAX_LLM_CALLS = int(os.environ.get("INTERVIEW_MAX_LLM_CALLS", "60"))
INTERVIEW_MAX_ANSWER_CHARS = int(os.environ.get("INTERVIEW_MAX_ANSWER_CHARS", "8000"))
# Per-IP ceiling on answer submissions: (max, window_s, block_s)
RL_INTERVIEW_ANSWER = (40, 300, 0)
RATE_LIMIT_ENABLED = os.environ.get("RATE_LIMIT_ENABLED", "true").lower() == "true"
INVITE_TOKEN_EXPIRE_HOURS = int(os.environ.get("INVITE_TOKEN_EXPIRE_HOURS", "168"))  # 7 days

# ── Email (SES) ────────────────────────────────────────────────────────────
SES_FROM_EMAIL = os.environ.get("SES_FROM_EMAIL", "no-reply@moxiv.ai")

# ── Email (SMTP) ───────────────────────────────────────────────────────────
# If SMTP_HOST + SMTP_USER + SMTP_PASSWORD are set, notifications go out over
# SMTP (e.g. Gmail with an app password) instead of SES. Handy for dev where a
# verified SES sender isn't available.
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
SMTP_FROM = os.environ.get("SMTP_FROM", "") or SMTP_USER

# ── Score weighting ────────────────────────────────────────────────────────
# The final score measures ABILITY only. It is three weighted pillars:
#
#   competencies (20%) — the HR-authored rubric for this specific role
#   dimensions   (45%) — the 6 axes: technical_depth, correctness, reasoning,
#                        communication, confidence, problem_solving
#   cv_authenticity (35%) — does the candidate actually know their own CV, as
#                        proven by the scenario answers built from it
#
# INTEGRITY IS DELIBERATELY NOT IN HERE. Cheating is conduct, not ability, and
# mixing them makes the number unreadable (a clean weak candidate would outrank
# a strong one). Integrity is its own 0-100 score that GATES the recommendation
# — see scoring.apply_integrity_gate.
WEIGHT_COMPETENCIES = float(os.environ.get("WEIGHT_COMPETENCIES", "0.20"))
WEIGHT_DIMENSIONS = float(os.environ.get("WEIGHT_DIMENSIONS", "0.45"))
WEIGHT_CV_AUTHENTICITY = float(os.environ.get("WEIGHT_CV_AUTHENTICITY", "0.35"))

# Integrity gate: a HIGH-risk interview can never be auto-shortlisted.
INTEGRITY_REVIEW_CAP = float(os.environ.get("INTEGRITY_REVIEW_CAP", "60"))
INTEGRITY_DOWNGRADE_AT = float(os.environ.get("INTEGRITY_DOWNGRADE_AT", "85"))

# ── Versioning (stamped onto every evaluation for reproducibility) ─────────
EVALUATION_VERSION = os.environ.get("MOXIV_EVALUATION_VERSION", "v2")
RUBRIC_VERSION = os.environ.get("MOXIV_RUBRIC_VERSION", "v2")
PROMPT_VERSION = os.environ.get("MOXIV_PROMPT_VERSION", "v2")

# ── Interview defaults ─────────────────────────────────────────────────────
# 10–15 questions per interview (per-job override via job.total_questions).
DEFAULT_TOTAL_QUESTIONS = int(os.environ.get("DEFAULT_TOTAL_QUESTIONS", "10"))

# Seconds a candidate gets per answer before it auto-submits. The countdown
# restarts if they replay the question, so a replay never eats their thinking
# time. Interactive exercises get longer — they involve actual work.
ANSWER_SECONDS = int(os.environ.get("ANSWER_SECONDS", "120"))
TASK_SECONDS = int(os.environ.get("TASK_SECONDS", "300"))

# Polly voice for the interviewer. The 3D avatar face is female, so the voice
# is female to match. Other female neural options: Kendra, Ruth (US),
# Amy/Emma (British), Kajal (en-IN). Male options: Matthew, Stephen (US).
POLLY_VOICE_ID = os.environ.get("POLLY_VOICE_ID", "Joanna")
POLLY_LANGUAGE_CODE = os.environ.get("POLLY_LANGUAGE_CODE", "en-US")

# An IN_PROGRESS interview older than this is shown as ABANDONED rather than
# live — the candidate closed the tab and is never coming back. Display only;
# the stored status is untouched.
INTERVIEW_STALE_SECONDS = int(os.environ.get("INTERVIEW_STALE_SECONDS", "7200"))  # 2h

# ── Interview language ─────────────────────────────────────────────────────
# "en-US" or "ur-PK". Drives the language the QUESTIONS are written in and the
# speech-recognition locale the browser uses for the candidate's answers.
# Candidates may always answer in English, Urdu, or a mix — evaluation never
# penalises the language choice.
#
# ⚠️ TTS LIMITATION: Amazon Polly has NO Urdu voice, and Anam's voices are
# English (GB/US/FR). So with ur-PK the QUESTION TEXT is Urdu and recognition
# is Urdu, but the spoken voice is still an English-language voice. Proper Urdu
# speech needs a provider that supports ur-PK (Azure or Google Cloud TTS).
INTERVIEW_LANGUAGE = os.environ.get("INTERVIEW_LANGUAGE", "en-US")

# ── Autonomous agents ──────────────────────────────────────────────────────
# The agent runtime (agent_runtime.py) wakes every AGENT_POLL_SECONDS and runs
# any enabled agent whose interval has elapsed. Keep the poll short so the UI
# and "Run now" feel live; each agent's own cadence is AGENT_TICK_SECONDS unless
# overridden per-agent in its stored config.
AGENT_POLL_SECONDS = int(os.environ.get("AGENT_POLL_SECONDS", "5"))
AGENT_TICK_SECONDS = int(os.environ.get("AGENT_TICK_SECONDS", "60"))
# Most candidates a single screening tick will process — bounds cost/latency so
# one tick can never stampede Bedrock with a whole backlog at once.
AGENT_SCREENING_BATCH = int(os.environ.get("AGENT_SCREENING_BATCH", "5"))
# Fit-score thresholds (0-100) the Screening & Ranking Agent decides on:
#   >= PASS   -> advance to the AI Interview stage + send the invite
#   >= REVIEW -> hand to a recruiter for a human look
#   <  REVIEW -> auto-reject
SCREENING_PASS_THRESHOLD = float(os.environ.get("SCREENING_PASS_THRESHOLD", "70"))
SCREENING_REVIEW_FLOOR = float(os.environ.get("SCREENING_REVIEW_FLOOR", "45"))
# When true the agent emails the candidate their interview invite automatically.
SCREENING_AUTO_INVITE = os.environ.get("SCREENING_AUTO_INVITE", "true").lower() == "true"

# ══ Shortlisting Agent ══════════════════════════════════════════════════════
# After screening, this agent auto-promotes the TOP N% (by ATS fit score) of each
# job's screened pool (Longlist + Shortlist) into the Shortlist stage. Idempotent
# and dynamic: as more applicants are screened, the top slice grows accordingly.
SHORTLIST_TOP_PERCENT = float(os.environ.get("SHORTLIST_TOP_PERCENT", "10"))
# Don't act on a job until at least this many candidates are in the pool.
SHORTLIST_MIN_POOL = int(os.environ.get("SHORTLIST_MIN_POOL", "1"))
SHORTLIST_AGENT_TICK_SECONDS = int(os.environ.get("SHORTLIST_AGENT_TICK_SECONDS", "30"))
# Shortlisting now books the human interview: the Teams meeting is created and
# the candidate emailed the moment they make the cut, with no recruiter step in
# between. Set false to go back to booking each one by hand.
AUTO_SCHEDULE_ROUND_ONE = os.environ.get(
    "AUTO_SCHEDULE_ROUND_ONE", "true").lower() == "true"
# How far ahead round one is booked, and inside which hours (PKT). Nobody is
# invited to a 3am interview because an agent ticked over at midnight.
ROUND_ONE_LEAD_HOURS = int(os.environ.get("ROUND_ONE_LEAD_HOURS", "48"))
ROUND_ONE_HOUR_PKT = int(os.environ.get("ROUND_ONE_HOUR_PKT", "11"))

# Candidate self-scheduling for the human (Teams) interview: slots are offered
# inside these PKT working hours, in these steps, up to this many business days
# ahead, and never sooner than this lead time.
INTERVIEW_WORK_START_PKT = int(os.environ.get("INTERVIEW_WORK_START_PKT", "10"))
INTERVIEW_WORK_END_PKT = int(os.environ.get("INTERVIEW_WORK_END_PKT", "18"))
INTERVIEW_SLOT_STEP_MIN = int(os.environ.get("INTERVIEW_SLOT_STEP_MIN", "30"))
INTERVIEW_WINDOW_DAYS = int(os.environ.get("INTERVIEW_WINDOW_DAYS", "10"))
INTERVIEW_MIN_LEAD_HOURS = int(os.environ.get("INTERVIEW_MIN_LEAD_HOURS", "12"))

# ══ SMS — Jazz PeopleHub gateway ════════════════════════════════════════════
# Plain-text SMS to candidates via https://peoplehub.jazz.com.pk/api/sms/sendSMS
# (sender mask 5002, 250-char limit). The endpoint needs HTTP Basic auth
# (username/password) PLUS an authKey body field. Nothing sends unless SMS_ENABLED
# is on AND the three credentials are set, so it stays dark until configured.
SMS_ENABLED = os.environ.get("SMS_ENABLED", "false").lower() == "true"
PEOPLEHUB_SMS_URL = os.environ.get("PEOPLEHUB_SMS_URL", "https://peoplehub.jazz.com.pk/api/sms/sendSMS")
PEOPLEHUB_SMS_AUTH_KEY = os.environ.get("PEOPLEHUB_SMS_AUTH_KEY", "")
PEOPLEHUB_SMS_USERNAME = os.environ.get("PEOPLEHUB_SMS_USERNAME", "")
PEOPLEHUB_SMS_PASSWORD = os.environ.get("PEOPLEHUB_SMS_PASSWORD", "")
PEOPLEHUB_SMS_TIMEOUT = int(os.environ.get("PEOPLEHUB_SMS_TIMEOUT", "20"))
SMS_MAX_LEN = 250

# ══ Internal Talent Marketplace tuning ══════════════════════════════════════
# The AI matcher scores every employee against an opportunity on a 0–100 fit.
# These weights (skills / aspiration / seniority) sum to 100 and shape the score;
# MATCH_MIN_SCORE is the floor below which a person is not surfaced as a match.
MATCH_WEIGHT_SKILLS = float(os.environ.get("MATCH_WEIGHT_SKILLS", "65"))
MATCH_WEIGHT_ASPIRATION = float(os.environ.get("MATCH_WEIGHT_ASPIRATION", "20"))
MATCH_WEIGHT_SENIORITY = float(os.environ.get("MATCH_WEIGHT_SENIORITY", "15"))
# Employees synced from HR carry no stated aspirations, so that dimension is dead
# for them — the matcher then uses this skills-dominant two-way split instead (they
# sum to 100). People who DID state aspirations keep the three-way weighting above.
MATCH_WEIGHT_SKILLS_NOASP = float(os.environ.get("MATCH_WEIGHT_SKILLS_NOASP", "75"))
MATCH_WEIGHT_SENIORITY_NOASP = float(os.environ.get("MATCH_WEIGHT_SENIORITY_NOASP", "25"))
MATCH_MIN_SCORE = float(os.environ.get("MATCH_MIN_SCORE", "40"))
MATCH_TOP_N = int(os.environ.get("MATCH_TOP_N", "5"))
# The skills taxonomy (role -> skills) is cached in memory for this long (seconds)
# so matching thousands of real employees stays instant.
TAXONOMY_CACHE_TTL = int(os.environ.get("TAXONOMY_CACHE_TTL", "600"))
# When Groq is reachable the matcher adds a one-line natural-language rationale to
# each match. Set false to skip the LLM entirely (matching stays fully working).
MATCH_LLM_RATIONALE = os.environ.get("MATCH_LLM_RATIONALE", "true").lower() == "true"
# Also write AI explanations for every match in a list run (one call per row).
# Off: lists use the score-based sentence; the AI one is made when a match is opened.
MATCH_LLM_RATIONALE_IN_LIST = os.environ.get("MATCH_LLM_RATIONALE_IN_LIST", "false").lower() == "true"
# "Internal-first": on requisition approval, mirror it into the marketplace and
# run matching so internal candidates surface before the role is posted outside.
INTERNAL_FIRST_ENABLED = os.environ.get("INTERNAL_FIRST_ENABLED", "true").lower() == "true"
# Agent cadences (seconds) for the three marketplace agents.
SKILLS_INFERENCE_TICK_SECONDS = int(os.environ.get("SKILLS_INFERENCE_TICK_SECONDS", "120"))
MARKETPLACE_MATCH_TICK_SECONDS = int(os.environ.get("MARKETPLACE_MATCH_TICK_SECONDS", "90"))
CAREER_PATHING_TICK_SECONDS = int(os.environ.get("CAREER_PATHING_TICK_SECONDS", "300"))

# ══ Round-one ranking → Culture Quotient ════════════════════════════════════
# Of the candidates who actually sat round one and were scored, the top slice
# advances to the cultural assessment. Ranked within the job, not globally: a
# 70 for a niche engineering role is not the same 70 as for a sales role.
INTERVIEW1_TOP_PERCENT = float(os.environ.get("INTERVIEW1_TOP_PERCENT", "10"))
# Don't rank a job until this many people have been scored, or the "top 10%" of
# a pool of two is just "whoever went first".
INTERVIEW1_MIN_POOL = int(os.environ.get("INTERVIEW1_MIN_POOL", "3"))
ROUND_ONE_AGENT_TICK_SECONDS = int(os.environ.get("ROUND_ONE_AGENT_TICK_SECONDS", "60"))
# Passing round one is what triggers the Culture Quotient invite now.
CQ_AUTO_INVITE_AFTER_ROUND_ONE = os.environ.get(
    "CQ_AUTO_INVITE_AFTER_ROUND_ONE", "true").lower() == "true"

# ══ ATS résumé-screening rubric ════════════════════════════════════════════
# The Screening Agent scores the UPLOADED RÉSUMÉ against the job description
# using a weighted, evidence-cited rubric (see app/modules/agents/ats.py). The
# six weights below sum to 100; the composite fit score is Σ(sub_score·weight)
# computed in Python, so the arithmetic is deterministic and auditable — only
# the per-criterion judgement is the model's.
ATS_WEIGHTS = {
    "required_skills":  float(os.environ.get("ATS_W_REQUIRED_SKILLS", "35")),
    "experience":       float(os.environ.get("ATS_W_EXPERIENCE", "20")),
    "responsibilities": float(os.environ.get("ATS_W_RESPONSIBILITIES", "20")),
    "preferred_skills": float(os.environ.get("ATS_W_PREFERRED_SKILLS", "10")),
    "education":        float(os.environ.get("ATS_W_EDUCATION", "10")),
    "resume_quality":   float(os.environ.get("ATS_W_RESUME_QUALITY", "5")),
}
# ══ Talent-acquisition hiring pipeline (Workable-style board) ══════════════
# The ordered stages every candidate moves through, per job. Distinct from the
# interview-engine `stage` field: this is the recruiter-facing pipeline on the
# Pipeline board. APPLIED is entered automatically; LONGLIST is set by the
# Screening Agent from the ATS result (basic eligibility); SHORTLIST onward is
# human-in-the-loop. REJECTED is a terminal bucket kept for visibility.
# The human interview comes BEFORE Culture Quotient: a panel conversation is
# the cheaper filter at this volume, and the cultural assessment is worth
# spending on the people who survived it — only the top slice of round one is
# invited to sit it.
# Which hiring flow a role follows after the Shortlist (talent_acquisition/flow.py):
# AI_FIRST = AI Interview → Culture Quotient → Panel (L1, L2, Associate, Contract,
# Intern); CQ_FIRST = Culture Quotient → Panel (L3–L7). Used when a requisition
# has no recognisable grade.
HIRING_TRACK_DEFAULT = os.environ.get("HIRING_TRACK_DEFAULT", "AI_FIRST").upper()
TA_PIPELINE_STAGES = [
    {"key": "APPLIED", "label": "Applied"},
    {"key": "LONGLIST", "label": "Longlist"},
    {"key": "SHORTLIST", "label": "Shortlist"},
    {"key": "INTERVIEW_1", "label": "Moxiv"},
    {"key": "CULTURE_QUOTIENT", "label": "Culture Quotient Assessment"},
    {"key": "INTERVIEW_2", "label": "Panel Interview"},
    {"key": "OFFER", "label": "Offer"},
    {"key": "REJECTED", "label": "Not selected"},
]

# Decision bands on the composite score. A résumé that cannot be read, or a
# candidate with no résumé on file, is NEVER auto-rejected — missing data is a
# data problem, not a fit problem, so it routes to a human (REVIEW).
ATS_STRONG_BAND = float(os.environ.get("ATS_STRONG_BAND", "75"))   # >= -> advance
ATS_GOOD_BAND = float(os.environ.get("ATS_GOOD_BAND", "60"))       # >= -> advance/review
ATS_PARTIAL_BAND = float(os.environ.get("ATS_PARTIAL_BAND", "45")) # >= -> recruiter review
# Below ATS_PARTIAL_BAND the candidate is rejected WITH a full justification
# scorecard. Set ATS_REJECT_ROUTES_TO_REVIEW=true to send even low scores to a
# human instead of auto-rejecting (recommended while the rubric is being tuned).
ATS_REJECT_ROUTES_TO_REVIEW = os.environ.get(
    "ATS_REJECT_ROUTES_TO_REVIEW", "false").lower() == "true"
# Keep the activity feed bounded per agent (newest kept).
AGENT_ACTIVITY_KEEP = int(os.environ.get("AGENT_ACTIVITY_KEEP", "500"))
# Base URL used when composing candidate invite links in agent-sent emails.
PUBLIC_APP_BASE_URL = os.environ.get("PUBLIC_APP_BASE_URL", "http://localhost:3471")
PUBLIC_API_BASE_URL = os.environ.get("PUBLIC_API_BASE_URL", "http://localhost:8471")

# ══ CORS ═══════════════════════════════════════════════════════════════════
# An explicit allowlist. This was allow_origins=["*"] with allow_credentials
# =True on an API serving candidate PII, which lets any site on the internet
# make credentialed requests on a signed-in user's behalf.
CORS_ORIGINS = [o.strip() for o in os.environ.get(
    "CORS_ORIGINS",
    "http://localhost:3000,http://localhost:3471,https://localhost").split(",")
    if o.strip()]


# ══ Blob storage ═══════════════════════════════════════════════════════════
# "s3" or "postgres". Postgres keeps CVs, selfies, frames, audio and recordings
# in a local table so development needs no AWS credentials at all — the same
# config-switch pattern as DB_BACKEND and LLM_PROVIDER. EC2 stays on s3.
JWT_SECRET_KEY = SECRET_KEY
STORAGE_BACKEND = os.environ.get("STORAGE_BACKEND", "s3").strip().lower()
PG_DSN = os.environ.get(
    "PG_DSN", "postgresql:///moxiv_local")

# ══ Document text extraction ═══════════════════════════════════════════════
# "textract" or "local". Local = pypdf for embedded text, then poppler+Tesseract
# for scanned pages. See ocr_local.py.
OCR_BACKEND = os.environ.get("OCR_BACKEND", "textract").strip().lower()
OCR_DPI = int(os.environ.get("OCR_DPI", "300"))
OCR_LANGS = os.environ.get("OCR_LANGS", "eng")
# Page ceiling for OCR. A CV is 1-3 pages; rasterising hundreds at 300 DPI is a
# resource-exhaustion vector on an endpoint any candidate can reach.
OCR_MAX_PAGES = int(os.environ.get("OCR_MAX_PAGES", "10"))
# Sandbox limits for poppler/Tesseract, which parse attacker-supplied files.
OCR_TIMEOUT_SECONDS = int(os.environ.get("OCR_TIMEOUT_SECONDS", "60"))
OCR_CPU_SECONDS = int(os.environ.get("OCR_CPU_SECONDS", "45"))
OCR_MEM_LIMIT_MB = int(os.environ.get("OCR_MEM_LIMIT_MB", "1024"))
# ~178 megapixels. Pillow's own default guard; stated explicitly so a
# decompression bomb is rejected rather than decoded.
OCR_MAX_PIXELS = int(os.environ.get("OCR_MAX_PIXELS", str(178_956_970)))
# Upload ceiling for the local blob routes. S3 enforced this in the presigned
# policy; nothing enforces it here, so the endpoint has to.
BLOB_MAX_BYTES = int(os.environ.get("BLOB_MAX_BYTES", str(25 * 1024 * 1024)))
# Ceiling for ordinary JSON requests. Generous for a CV-sized payload, far below
# what it takes to hurt the process by parsing it.
MAX_REQUEST_BYTES = int(os.environ.get("MAX_REQUEST_BYTES", str(1024 * 1024)))

# ══ A07: token invalidation ════════════════════════════════════════════════
# Tokens issued before this instant are refused. Bumping it (or restarting after
# a credential rotation) logs everyone out — which is what an incident response
# needs, and what JWTs otherwise make impossible because they are stateless and
# valid until they expire.
TOKEN_EPOCH = int(os.environ.get("TOKEN_EPOCH", "0"))

# ══ A02: API surface disclosure ════════════════════════════════════════════
# /docs, /redoc and /openapi.json expose every route and schema to anonymous
# callers. Off by default; enable only for local development.
ENABLE_API_DOCS = os.environ.get("ENABLE_API_DOCS", "false").lower() == "true"

# ── Interactive assessment tasks ────────────────────────────────────────────
# Practical exercises (debugging, system design, roleplay, dashboards...) woven
# into the normal Q/A flow. Off switches the interview back to pure Q/A without
# touching anything else — useful if a tenant wants plain interviews.
INTERACTIVE_TASKS_ENABLED = os.environ.get("INTERACTIVE_TASKS_ENABLED", "true").lower() == "true"

# ── Interview Agent ─────────────────────────────────────────────────────────
# Owns the whole interview pipeline: candidate verification, evaluating completed
# AI interviews, storing reports, ranking results, and the Microsoft Teams
# companion for human-led interviews. The evaluation compute is shared with the
# SQS worker (interview_pipeline.py) and claim-guarded so it runs exactly once.
INTERVIEW_AGENT_TICK_SECONDS = int(os.environ.get("INTERVIEW_AGENT_TICK_SECONDS", "30"))
INTERVIEW_AGENT_BATCH = int(os.environ.get("INTERVIEW_AGENT_BATCH", "5"))
# How long an evaluation claim is held before it's considered stale (a crashed
# evaluator's claim self-heals so the interview can be retried).
EVAL_CLAIM_TTL_SECONDS = int(os.environ.get("EVAL_CLAIM_TTL_SECONDS", "900"))

# ── Requisition Agent ───────────────────────────────────────────────────────
# Triggered by an EXTERNAL system (an alert/notification) via the public webhook
# POST /webhooks/requisition. The external caller authenticates with this shared
# key in the `X-Api-Key` header — set it to a long random string and give it only
# to the person integrating the other system. Empty = webhook disabled (503).
REQUISITION_WEBHOOK_KEY = os.environ.get("REQUISITION_WEBHOOK_KEY", "")
# The tenant an unauthenticated external trigger applies to (the webhook has no
# logged-in user). Override per-call by putting "tenant_id" in the payload.
REQUISITION_DEFAULT_TENANT = os.environ.get("REQUISITION_DEFAULT_TENANT", "tenant_demo")
REQUISITION_AGENT_TICK_SECONDS = int(os.environ.get("REQUISITION_AGENT_TICK_SECONDS", "15"))
REQUISITION_AGENT_BATCH = int(os.environ.get("REQUISITION_AGENT_BATCH", "10"))

# ── Job Posting Agent (Talent Acquisition) ──────────────────────────────────
# Once a requisition is APPROVED, this agent creates the job posting (generating
# any missing role copy via the LLM), publishes it to the configured channels
# (LinkedIn etc.) with Easy-Apply DISABLED so applicants are redirected to our
# own application page, and marks the requisition POSTED.
JOB_POSTING_AGENT_TICK_SECONDS = int(os.environ.get("JOB_POSTING_AGENT_TICK_SECONDS", "15"))
JOB_POSTING_AGENT_BATCH = int(os.environ.get("JOB_POSTING_AGENT_BATCH", "5"))
# Channels a posting is published to. LinkedIn runs in SIMULATION unless real
# LinkedIn API credentials are wired (partner API — see the integrations plan).
JOB_POSTING_CHANNELS = [c.strip() for c in os.environ.get(
    "JOB_POSTING_CHANNELS", "LinkedIn,Company Careers Site").split(",") if c.strip()]
LINKEDIN_API_ENABLED = os.environ.get("LINKEDIN_API_ENABLED", "false").lower() == "true"

# ══ LinkedIn automated job postings (feed) ══════════════════════════════════
# LinkedIn pulls; we publish. Every open job appears in the feed and LinkedIn
# crawls it on a schedule, so a job is advertised because it is in the document
# and withdrawn because it left. There is no posting API call and no LinkedIn
# job id returned.
LINKEDIN_FEED_ENABLED = os.environ.get("LINKEDIN_FEED_ENABLED", "true").lower() == "true"
LINKEDIN_COMPANY_NAME = os.environ.get("LINKEDIN_COMPANY_NAME", "Jazz")
# The numeric LinkedIn company page id jobs are attributed to. Blank until the
# page admin confirms it — the feed simply omits the field rather than guessing.
LINKEDIN_COMPANY_ID = os.environ.get("LINKEDIN_COMPANY_ID", "")
LINKEDIN_DEFAULT_COUNTRY = os.environ.get("LINKEDIN_DEFAULT_COUNTRY", "PK")
LINKEDIN_DEFAULT_JOBTYPE = os.environ.get("LINKEDIN_DEFAULT_JOBTYPE", "FULL_TIME")
LINKEDIN_INDUSTRY_CODE = os.environ.get("LINKEDIN_INDUSTRY_CODE", "")
# A forgotten requisition should stop advertising itself eventually.
LINKEDIN_JOB_EXPIRY_DAYS = int(os.environ.get("LINKEDIN_JOB_EXPIRY_DAYS", "45"))
# Optional HTTP basic auth on the feed, if LinkedIn would rather it not be open.
LINKEDIN_FEED_USER = os.environ.get("LINKEDIN_FEED_USER", "")
LINKEDIN_FEED_PASSWORD = os.environ.get("LINKEDIN_FEED_PASSWORD", "")
# Shared secret for the token-gated jobs API (the URL LinkedIn is given under the
# "Other" source). When set, the endpoint requires ?token=<this>, so the feed is
# not openly crawlable — the access control the security team asked for. Left
# empty, the endpoint stays open (same as the legacy feed).
LINKEDIN_FEED_TOKEN = os.environ.get("LINKEDIN_FEED_TOKEN", "")

# The public face of the careers site — what a candidate's phone resolves.
# PUBLIC_APP_BASE_URL is the internal cluster hostname, which is useless in an
# apply button on LinkedIn, so this is separate and must be set before go-live.
CAREERS_PUBLIC_BASE = os.environ.get("CAREERS_PUBLIC_BASE", "")

# Talent Acquisition: default approver POC emails if a requisition doesn't name
# its own (comma-separated). Used so requisitions still route somewhere in dev.
TA_DEFAULT_APPROVERS = [e.strip() for e in os.environ.get(
    "TA_DEFAULT_APPROVERS", "").split(",") if e.strip()]

# ── Microsoft Teams / Graph integration ─────────────────────────────────────
# When all three are set the Teams companion talks to Microsoft Graph for real;
# otherwise it runs in SIMULATION mode (fully testable locally — meetings and
# transcripts are stubbed so the whole flow works without an Azure tenant).
MS_TENANT_ID = os.environ.get("MS_TENANT_ID", "")
MS_CLIENT_ID = os.environ.get("MS_CLIENT_ID", "")
MS_CLIENT_SECRET = os.environ.get("MS_CLIENT_SECRET", "")
# The Entra user (object id or UPN) whose calendar/Teams hosts the meetings.
MS_ORGANIZER_USER_ID = os.environ.get("MS_ORGANIZER_USER_ID", "")
TEAMS_DEFAULT_MINUTES = int(os.environ.get("TEAMS_DEFAULT_MINUTES", "45"))
# Interviews record and transcribe from the first second. The evaluation agent
# reads the transcript, and Graph cannot generate one after the fact — so a
# meeting nobody remembered to transcribe is an interview that cannot be scored.
# Candidates are told in the invitation that the session is recorded.
TEAMS_AUTO_RECORD = os.environ.get("TEAMS_AUTO_RECORD", "true").lower() == "true"

# ══ Culture Quotient integration ═══════════════════════════════════════════
# The assessment invite is emailed via Microsoft Graph from the Culture Quotient
# mailbox (a Mail.Send app registration in the Jazz tenant). Tenant / client id /
# sender are identifiers (safe to default here); the CLIENT SECRET and the HR-API
# key are secrets and must live in backend/.env only.
# Identifiers + secret all come from backend/.env (nothing sensitive in code).
CQ_GRAPH_TENANT_ID = os.environ.get("CQ_GRAPH_TENANT_ID", "")
CQ_GRAPH_CLIENT_ID = os.environ.get("CQ_GRAPH_CLIENT_ID", "")
CQ_GRAPH_SENDER = os.environ.get("CQ_GRAPH_SENDER", "")
CQ_GRAPH_CLIENT_SECRET = os.environ.get("CQ_GRAPH_CLIENT_SECRET", "")   # secret — .env only
# Where the candidate signs in to take the assessment (the link in the email).
CQ_PORTAL_URL = os.environ.get("CQ_PORTAL_URL", "https://culture-quotient.jazzworld.com.pk")
# Jazzmin exit-interview portal — where an employee goes once their resignation is
# approved. Emailed to them in the exit-interview invite.
JAZZMIN_EXIT_URL = os.environ.get("JAZZMIN_EXIT_URL",
                                  "https://jazzmin-people-org.apps.ocpv2.jazz.com.pk")
# ── Invite mail transport ────────────────────────────────────────────────────
# The invite can go out one of two ways:
#   relay — an internal, unauthenticated SMTP smart-host (e.g. smtp.jazz.com.pk:25).
#           Needs NO external egress, so it works on clusters where outbound TLS
#           to the public internet is firewalled.
#   graph — Microsoft Graph (needs egress to login.microsoftonline.com + graph).
# EMAIL_BACKEND=auto picks relay when SMTP_RELAY_HOST is set, else Graph.
EMAIL_BACKEND = os.environ.get("EMAIL_BACKEND", "auto").lower()   # auto | relay | graph
SMTP_RELAY_HOST = os.environ.get("SMTP_RELAY_HOST", "")
SMTP_RELAY_PORT = int(os.environ.get("SMTP_RELAY_PORT", "25"))
SMTP_RELAY_FROM = os.environ.get("SMTP_RELAY_FROM", "") or CQ_GRAPH_SENDER
SMTP_RELAY_STARTTLS = os.environ.get("SMTP_RELAY_STARTTLS", "false").lower() in ("1", "true", "yes")
# Culture Quotient HR API — used to enrol a candidate and fetch their report back.
# Base URL + bearer/api-key come from the Culture Quotient team.
CQ_API_BASE = os.environ.get("CQ_API_BASE", "").rstrip("/")
CQ_API_KEY = os.environ.get("CQ_API_KEY", "")
# Shared secret for the inbound webhook: Culture Quotient POSTs a completed
# candidate's report to /public/culture-quotient/callback with this token, and
# we store it automatically on the matching candidate. Generate once, then give
# the same value to the Culture Quotient side.
CQ_WEBHOOK_SECRET = os.environ.get("CQ_WEBHOOK_SECRET", "")
# CQ inbox worker: how many deliveries to drain per tick, how often, and how many
# times to retry a delivery before moving it to the dead-letter bucket.
CQ_INBOX_BATCH = int(os.environ.get("CQ_INBOX_BATCH", "25"))
CQ_INBOX_TICK_SECONDS = int(os.environ.get("CQ_INBOX_TICK_SECONDS", "10"))
CQ_INBOX_MAX_ATTEMPTS = int(os.environ.get("CQ_INBOX_MAX_ATTEMPTS", "6"))

# CQ poller: the webhook cannot reach this cluster (no route from their network
# zone), so results are pulled instead. 180s is well inside CQ's "every 2-5
# minutes is fine, nothing under 60 seconds" guidance.
CQ_POLL_TICK_SECONDS = int(os.environ.get("CQ_POLL_TICK_SECONDS", "180"))
CQ_POLL_BATCH = int(os.environ.get("CQ_POLL_BATCH", "25"))

# ══ Moxiv AI interview ══════════════════════════════════════════════════════
# Nucleus schedules the interview, owns the invite email and pulls the result.
# The candidate never uploads a CV to Moxiv — we already hold it — and the
# Moxiv link alone is not a session: they must also enter the CNIC we
# registered. The API key lives in the moxiv-api-key-nucleus secret.
MOXIV_API_BASE = os.environ.get(
    "MOXIV_API_BASE", "https://ai-interview-people-org.apps.ocpv2.jazz.com.pk")
MOXIV_API_KEY = os.environ.get("MOXIV_API_KEY", "")
# In the cluster this is the Service (http://ai-interview-api:8000) — pod to
# pod, no router, no TLS. Reaching Moxiv through its public route instead means
# meeting the apps wildcard certificate, which is malformed enough that Python
# refuses it (and breaks `oc login` for the same reason), hence this escape
# hatch for local development. Never set it false against a real hostname.
MOXIV_VERIFY_TLS = os.environ.get("MOXIV_VERIFY_TLS", "true").lower() == "true"
# The host a recruiter's BROWSER uses for recordings, room photos and the CV.
# Distinct from MOXIV_API_BASE: in the cluster that is a Service address, which
# resolves for our pods and for nobody's laptop.
MOXIV_PUBLIC_BASE = os.environ.get(
    "MOXIV_PUBLIC_BASE", "https://ai-interview-people-org.apps.ocpv2.jazz.com.pk")
# Moxiv has no webhook route into this cluster either, so results are polled.
MOXIV_POLL_TICK_SECONDS = int(os.environ.get("MOXIV_POLL_TICK_SECONDS", "180"))
MOXIV_POLL_BATCH = int(os.environ.get("MOXIV_POLL_BATCH", "25"))
# Schedule the AI interview automatically when a candidate passes Culture
# Quotient. Off by default: sending a real candidate into a 30-minute
# interview is not something to switch on without asking.
MOXIV_AUTO_SCHEDULE_AFTER_CQ = os.environ.get(
    "MOXIV_AUTO_SCHEDULE_AFTER_CQ", "false").lower() == "true"

