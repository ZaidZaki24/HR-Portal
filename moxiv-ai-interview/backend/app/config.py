"""
All configuration, from the environment. Nothing secret is hardcoded.

The defaults run the whole product on one machine with no cloud account: SQLite
for data, a local folder for recordings and CVs, Groq for the language model and
the candidate's own browser for the interviewer's voice. Every AWS feature
(Bedrock, Polly) is an opt-in switch, not a requirement.
"""
import logging
import os
import secrets

from dotenv import load_dotenv

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# backend/.env, loaded here so every entry point (server, scripts, tests) sees it.
load_dotenv(os.path.join(_BACKEND_DIR, ".env"))


def _bool(name: str, default: str) -> bool:
    return os.environ.get(name, default).strip().lower() == "true"


# ── Branding ───────────────────────────────────────────────────────────────
# Used in the interviewer's greeting and in the evaluation prompts.
COMPANY_NAME = os.environ.get("COMPANY_NAME", "Jazz")
# One paragraph telling the interviewer what world the company operates in, so
# scenarios are framed in it. Leave empty for industry-neutral interviews.
COMPANY_CONTEXT = os.environ.get(
    "COMPANY_CONTEXT",
    "Jazz is Pakistan's largest telecom operator. Where it fits naturally, frame "
    "scenarios in a telecom setting: subscribers, SIM activation, prepaid/postpaid "
    "billing, recharge, call detail records (CDRs), network outages, roaming, USSD, "
    "IVR, SMS gateways, mobile wallets, churn, peak load on a promo day.",
)

# ── Storage ────────────────────────────────────────────────────────────────
# One folder holds everything the app writes: the SQLite database, uploaded
# CVs, interview recordings and synthesised audio. Back it up and you have
# backed up the product.
DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(_BACKEND_DIR, "data")
DB_PATH = os.path.join(DATA_DIR, "interviews.db")
FILES_DIR = os.path.join(DATA_DIR, "files")
try:
    os.makedirs(FILES_DIR, exist_ok=True)
except OSError as exc:
    # Worth saying plainly: in a container this is almost always a volume the
    # pod's user cannot write to (on OpenShift the volume must be group 0 /
    # group-writable, which the platform's fsGroup normally handles).
    raise RuntimeError(
        f"Cannot write to DATA_DIR ({DATA_DIR}): {exc}. The app keeps its database, "
        f"CVs and recordings there, so it needs write access to that directory."
    ) from exc


def _secret() -> str:
    """
    The signing key for candidate sessions, invitation links and media links.

    Taken from JWT_SECRET_KEY when set. Otherwise one is generated once and kept
    in the data folder, so a fresh install is secure without any setup and
    sessions survive a restart.
    """
    env = os.environ.get("JWT_SECRET_KEY", "").strip()
    if env:
        return env
    path = os.path.join(DATA_DIR, "secret.key")
    if os.path.exists(path):
        with open(path) as f:
            return f.read().strip()
    key = secrets.token_urlsafe(48)
    with open(path, "w") as f:
        f.write(key)
    os.chmod(path, 0o600)
    return key


SECRET_KEY = _secret()
ALGORITHM = "HS256"

# ── Sessions ───────────────────────────────────────────────────────────────
# A candidate's session covers one interview. Long enough to finish, short
# enough that a leaked link is soon useless.
CANDIDATE_TOKEN_MINUTES = int(os.environ.get("CANDIDATE_TOKEN_MINUTES", "240"))
# The session cookie is HTTPS-only. Turn off only for plain-http testing (browsers
# already allow it on http://localhost).
SESSION_COOKIE_SECURE = _bool("SESSION_COOKIE_SECURE", "true")

# ── HTTP ───────────────────────────────────────────────────────────────────
CORS_ORIGINS = [o.strip() for o in os.environ.get(
    "CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
ENABLE_API_DOCS = _bool("ENABLE_API_DOCS", "false")
RATE_LIMIT_ENABLED = _bool("RATE_LIMIT_ENABLED", "true")
# (max_requests, window_seconds, block_seconds)
RL_API_KEY = (5, 300, 900)
RL_REGISTER = (10, 600, 0)
RL_INTERVIEW_ANSWER = (40, 300, 0)
RL_SIGNAL = (120, 300, 0)
RL_RECORDING = (400, 600, 0)
RL_BEGIN = (10, 900, 900)               # CNIC entry, per caller IP
RL_BEGIN_PER_INVITE = (5, 3600, 3600)   # CNIC entry, per invitation (any IP)
RL_OTP_SEND_PER_CNIC = (3, 900, 0)       # codes emailed for one CNIC
RL_OTP_VERIFY_PER_CNIC = (10, 900, 900)  # code guesses for one CNIC (any IP)
# CNIC entry attempts for one CNIC from anywhere. Not tied to the caller's IP, so
# changing (or spoofing) the IP does not buy more tries (VAPT VULN-005).
RL_BEGIN_PER_CNIC = (20, 900, 900)
# Every code request from everyone, counted whether or not the CNIC matches (so
# hitting it says nothing about any CNIC): a ceiling on mail the site can send.
RL_OTP_SEND_GLOBAL = (300, 600, 0)
MAX_JSON_BYTES = int(os.environ.get("MAX_JSON_BYTES", str(1024 * 1024)))
MAX_CV_BYTES = int(os.environ.get("MAX_CV_BYTES", str(5 * 1024 * 1024)))
MAX_ENV_IMAGE_BYTES = int(os.environ.get("MAX_ENV_IMAGE_BYTES", str(3 * 1024 * 1024)))
MAX_RECORDING_CHUNK_BYTES = int(os.environ.get("MAX_RECORDING_CHUNK_BYTES", str(20 * 1024 * 1024)))
# Everything one interview may store (recording + room photos). A real hour of
# video is ~450 MB; without a ceiling one session could fill the whole volume.
INTERVIEW_MAX_STORAGE_BYTES = int(os.environ.get(
    "INTERVIEW_MAX_STORAGE_BYTES", str(1536 * 1024 * 1024)))
# Each page load starts a new recording segment; a reload loop shouldn't be
# able to create them without end.
MAX_RECORDING_SEGMENTS = int(os.environ.get("MAX_RECORDING_SEGMENTS", "50"))
# What a recording chunk may be (VAPT VULN-001). MediaRecorder sends WebM; any
# other declared type, or a body that is not WebM data, is refused.
RECORDING_CONTENT_TYPES = ("video/webm", "audio/webm")
# Smallest room-scan photo accepted, so a blank or token image cannot stand in
# for a real camera frame.
ENV_MIN_IMAGE_WIDTH = int(os.environ.get("ENV_MIN_IMAGE_WIDTH", "320"))
ENV_MIN_IMAGE_HEIGHT = int(os.environ.get("ENV_MIN_IMAGE_HEIGHT", "240"))

# ── Scheduled interviews and other systems (e.g. Nucleus) ─────────────────
# Whether anyone may start an interview by uploading a CV on the public page.
# Off: interviews exist only when a scheduling system (Nucleus) books them,
# and candidates enter through their invitation link plus their CNIC.
PUBLIC_REGISTRATION = _bool("PUBLIC_REGISTRATION", "true")
# The site's own address, so invitation links can be returned in full.
PUBLIC_APP_URL = os.environ.get("PUBLIC_APP_URL", "").strip().rstrip("/")
# How long an invitation link (the half of the CNIC check that travels by
# email) stays valid. The candidate session it opens is CANDIDATE_TOKEN_MINUTES.
INVITE_TOKEN_HOURS = int(os.environ.get("INVITE_TOKEN_HOURS", "72"))
# Let a candidate open their scheduled interview from the home page with their
# CNIC alone, without the invitation link. Convenient, but a CNIC is not a
# secret: anyone who knows it can open that interview. Attempts are limited and
# every entry is logged with its IP; set false to require the link again.
CNIC_ONLY_ENTRY = _bool("CNIC_ONLY_ENTRY", "true")
# Days after an interview's last activity before its stored files (recording,
# CV file, room photos, audio) are deleted; scores and the report are kept.
# 0 keeps them indefinitely — set it to the period HR and ISG agree.
RETENTION_DAYS = int(os.environ.get("RETENTION_DAYS", "0"))
# Entering with a CNIC needs a one-time code, emailed to the address the
# interview was booked under (app/otp.py). Off only as an emergency fallback:
# then the CNIC alone opens the interview, and anyone who knows it can.
OTP_ENTRY = _bool("OTP_ENTRY", "true")
OTP_MINUTES = int(os.environ.get("OTP_MINUTES", "10"))
OTP_MAX_TRIES = int(os.environ.get("OTP_MAX_TRIES", "5"))

# ── Outgoing mail (the sign-in code) ───────────────────────────────────────
SMTP_HOST = os.environ.get("SMTP_HOST", "").strip()
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
# "starttls" (port 587), "ssl" (port 465) or "none" (a trusted internal relay).
SMTP_SECURITY = os.environ.get("SMTP_SECURITY", "starttls").strip().lower()
SMTP_USERNAME = os.environ.get("SMTP_USERNAME", "").strip()
SMTP_PASSWORD = os.environ.get("SMTP_PASSWORD", "")
SMTP_FROM = os.environ.get("SMTP_FROM", "").strip()


def _api_keys(raw: str) -> dict[str, str]:
    """
    `name:key,name:key` → {key: name}. One named key per calling system, so the
    log says who called and revoking one is a config change. Keys shorter than
    32 characters are refused — a key is the only way into the admin API.
    """
    keys: dict[str, str] = {}
    for item in raw.split(","):
        name, _, key = item.strip().partition(":")
        name, key = name.strip(), key.strip()
        if not item.strip():
            continue
        if not name or len(key) < 32:
            logging.getLogger("interview.config").warning(
                "API_KEYS entry %r ignored: expected name:key with a key of 32+ characters",
                name or "?")
            continue
        keys[key] = name
    return keys


# Server-to-server access to the admin API, sent as the X-Moxiv-Api-Key header.
API_KEYS = _api_keys(os.environ.get("API_KEYS", ""))
# Nucleus calls the admin API inside the cluster (http://ai-interview-api:8000),
# so /api/admin/* is refused (404) when it arrives through the public route.
# Set false only if a caller genuinely has to come in from outside.
ADMIN_API_INTERNAL_ONLY = _bool("ADMIN_API_INTERNAL_ONLY", "true")

# Optional: told when an evaluation finishes. The body is signed with
# WEBHOOK_SECRET (HMAC-SHA256); without a secret nothing is sent.
WEBHOOK_URL = os.environ.get("WEBHOOK_URL", "").strip()
WEBHOOK_SECRET = os.environ.get("WEBHOOK_SECRET", "").strip()

# ── Language model ─────────────────────────────────────────────────────────
# "anthropic" (Claude via api.anthropic.com), "groq" or "bedrock" (Claude on
# AWS). A config switch, so a provider outage is a restart away from being
# routed around.
LLM_PROVIDER = os.environ.get("LLM_PROVIDER", "anthropic").strip().lower()

GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "")
# Override to route through a corporate proxy or another OpenAI-compatible endpoint.
GROQ_BASE_URL = os.environ.get("GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
# The 120b is the strongest model on Groq and makes the hiring decision; the
# 20b is several times faster and handles question generation and CV parsing.
GROQ_MODEL_LARGE = os.environ.get("GROQ_MODEL_LARGE", "openai/gpt-oss-120b")
GROQ_MODEL_SMALL = os.environ.get("GROQ_MODEL_SMALL", "openai/gpt-oss-20b")
GROQ_MODEL_CV_PARSE = os.environ.get("GROQ_MODEL_CV_PARSE", GROQ_MODEL_SMALL)
GROQ_MODEL_QUESTION = os.environ.get("GROQ_MODEL_QUESTION", GROQ_MODEL_SMALL)
GROQ_MODEL_FOLLOWUP = os.environ.get("GROQ_MODEL_FOLLOWUP", GROQ_MODEL_SMALL)
GROQ_MODEL_EVALUATION = os.environ.get("GROQ_MODEL_EVALUATION", GROQ_MODEL_LARGE)
# Reads the environment-verification photos. Must accept images.
GROQ_MODEL_VISION = os.environ.get("GROQ_MODEL_VISION", "qwen/qwen3.8-27b")
# The free tier counts prompt + completion against 8,000 tokens a minute, so
# the evaluation's output budget has to leave room for its ~2,300-token prompt.
GROQ_EVAL_MAX_TOKENS = int(os.environ.get("GROQ_EVAL_MAX_TOKENS", "4500"))
# Low but not zero for questions, so they vary between candidates for the same
# role. Zero for the evaluation: the same interview must get the same verdict,
# or no score can be defended.
GROQ_TEMPERATURE = float(os.environ.get("GROQ_TEMPERATURE", "0.3"))
GROQ_EVAL_TEMPERATURE = float(os.environ.get("GROQ_EVAL_TEMPERATURE", "0"))
GROQ_TIMEOUT = int(os.environ.get("GROQ_TIMEOUT", "300"))
# Calls a candidate sits waiting on (the next question, an exercise, the
# follow-up after one) must fail fast rather than hang: on a rate-limited tier
# a 429 used to mean "wait a minute" while the screen said "Thinking…". Past
# these limits the interview uses its fallback and moves on.
LIVE_TIMEOUT = int(os.environ.get("LIVE_TIMEOUT", "25"))
LIVE_MAX_ATTEMPTS = int(os.environ.get("LIVE_MAX_ATTEMPTS", "2"))
LIVE_MAX_RETRY_WAIT = int(os.environ.get("LIVE_MAX_RETRY_WAIT", "5"))
GROQ_MAX_COMPLETION_CAP = int(os.environ.get("GROQ_MAX_COMPLETION_CAP", "32000"))
# Tokens-per-minute ceiling of the API tier. 0 disables the check (paid tiers).
GROQ_TPM_LIMIT = int(os.environ.get("GROQ_TPM_LIMIT", "8000"))

# Claude through the Anthropic API. The fast model writes the questions while
# the candidate waits; the strong model makes the hiring decision and reads the
# room photos.
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
ANTHROPIC_MODEL_SMALL = os.environ.get("ANTHROPIC_MODEL_SMALL", "claude-haiku-5-5")
ANTHROPIC_MODEL_LARGE = os.environ.get("ANTHROPIC_MODEL_LARGE", "claude-sonnet-5-5")
ANTHROPIC_MODEL_CV_PARSE = os.environ.get("ANTHROPIC_MODEL_CV_PARSE", ANTHROPIC_MODEL_SMALL)
ANTHROPIC_MODEL_QUESTION = os.environ.get("ANTHROPIC_MODEL_QUESTION", ANTHROPIC_MODEL_SMALL)
ANTHROPIC_MODEL_FOLLOWUP = os.environ.get("ANTHROPIC_MODEL_FOLLOWUP", ANTHROPIC_MODEL_SMALL)
ANTHROPIC_MODEL_EVALUATION = os.environ.get("ANTHROPIC_MODEL_EVALUATION", ANTHROPIC_MODEL_LARGE)
ANTHROPIC_MODEL_VISION = os.environ.get("ANTHROPIC_MODEL_VISION", ANTHROPIC_MODEL_LARGE)
ANTHROPIC_TIMEOUT = int(os.environ.get("ANTHROPIC_TIMEOUT", "120"))
# Read timeout while a candidate is waiting on the call (questions, exercises,
# room photos): a stalled connection is retried quickly instead of hanging.
ANTHROPIC_LIVE_TIMEOUT = int(os.environ.get("ANTHROPIC_LIVE_TIMEOUT", "45"))
ANTHROPIC_MAX_OUTPUT = int(os.environ.get("ANTHROPIC_MAX_OUTPUT", "32000"))
# Floor for every call's output budget, which includes the model's reasoning.
ANTHROPIC_MIN_OUTPUT = int(os.environ.get("ANTHROPIC_MIN_OUTPUT", "8000"))
ANTHROPIC_PROMPT_CACHING = _bool("ANTHROPIC_PROMPT_CACHING", "true")

AWS_REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
BEDROCK_REGION = os.environ.get("BEDROCK_REGION", "us-east-1")
MODEL_HAIKU = os.environ.get("BEDROCK_MODEL_HAIKU", "us.anthropic.claude-haiku-4-5-20251001-v1:0")
MODEL_SONNET = os.environ.get("BEDROCK_MODEL_SONNET", "us.anthropic.claude-sonnet-5")
MODEL_FOR_CV_PARSE = os.environ.get("MODEL_CV_PARSE", MODEL_HAIKU)
MODEL_FOR_QUESTION = os.environ.get("MODEL_QUESTION", MODEL_HAIKU)
MODEL_FOR_FOLLOWUP = os.environ.get("MODEL_FOLLOWUP", MODEL_HAIKU)
MODEL_FOR_EVALUATION = os.environ.get("MODEL_EVALUATION", MODEL_SONNET)
MODEL_FOR_VISION = os.environ.get("MODEL_VISION", MODEL_SONNET)
BEDROCK_PROMPT_CACHING = _bool("BEDROCK_PROMPT_CACHING", "true")

# ── Interviewer voice ──────────────────────────────────────────────────────
# "browser" speaks the questions with the candidate's own browser — free and
# needs nothing. "polly" uses Amazon Polly, which sounds better and returns the
# viseme timings that lip-sync the 3D avatar, but needs AWS credentials.
TTS_PROVIDER = os.environ.get("TTS_PROVIDER", "browser").strip().lower()
POLLY_VOICE_ID = os.environ.get("POLLY_VOICE_ID", "Joanna")
POLLY_LANGUAGE_CODE = os.environ.get("POLLY_LANGUAGE_CODE", "en-US")
# TTS_PROVIDER=groq: the interviewer's voice is generated on the server with
# Groq's text-to-speech and played as an ordinary audio file, so it no longer
# depends on the speech voices installed on (or allowed by) the candidate's PC.
GROQ_TTS_MODEL = os.environ.get("GROQ_TTS_MODEL", "canopylabs/orpheus-v1-english")
GROQ_TTS_VOICE = os.environ.get("GROQ_TTS_VOICE", "hannah")
GROQ_TTS_TIMEOUT = int(os.environ.get("GROQ_TTS_TIMEOUT", "30"))
RL_VOICE = (240, 3600, 0)                # voice clips per interview per hour

# ── Interview ──────────────────────────────────────────────────────────────
DEFAULT_TOTAL_QUESTIONS = int(os.environ.get("DEFAULT_TOTAL_QUESTIONS", "12"))
# Seconds per answer before it auto-submits: 1 minute 30. Exercises involve
# actual work, so they get longer.
ANSWER_SECONDS = int(os.environ.get("ANSWER_SECONDS", "90"))
TASK_SECONDS = int(os.environ.get("TASK_SECONDS", "300"))
# One question in the middle of the interview is a general reasoning problem —
# an estimation, a probability, a short logic puzzle — with nothing to do with
# the candidate's own CV. Role questions show what someone has done before;
# this shows how they think when they cannot lean on it. It feeds the existing
# "reasoning" and "problem_solving" dimensions, so no rubric changes.
REASONING_QUESTION_ENABLED = _bool("REASONING_QUESTION_ENABLED", "true")
REASONING_QUESTION_AT = int(os.environ.get("REASONING_QUESTION_AT", "8"))
# "en-US" or "ur-PK": the language questions are written in and the browser's
# speech-recognition locale. Candidates may always answer in either, or a mix.
INTERVIEW_LANGUAGE = os.environ.get("INTERVIEW_LANGUAGE", "en-US")
# The 360° room scan before the interview (see interview/environment.py).
# While true, an interview cannot start until the scan passed, or the candidate
# failed it enough times to be allowed on — flagged — anyway.
ENV_VERIFICATION_REQUIRED = _bool("ENV_VERIFICATION_REQUIRED", "true")
# Have the AI look at every room photo for other people, phones, notes or
# extra screens (interview/environment_review.py).
ENV_PHOTO_REVIEW_ENABLED = _bool("ENV_PHOTO_REVIEW_ENABLED", "true")
# Camera names that belong to software ("virtual") cameras, which can feed a
# prerecorded or injected video instead of a real camera (VAPT VULN-003).
# Matched case-insensitively against the camera name the browser reports.
VIRTUAL_CAMERA_PATTERNS = tuple(p.strip().lower() for p in os.environ.get(
    "VIRTUAL_CAMERA_PATTERNS",
    "virtual,obs,manycam,xsplit,snap camera,splitcam,e2esoft,vcam,camtwist,mmhmm,"
    "camo,epoccam,iriun,youcam,avatarify,chromacam,streamlabs,nvidia broadcast,"
    "fake,dummy,droidcam,webcamoid,sparkocam,vmix,wirecast,ndi,unity video capture",
).split(",") if p.strip())

# ── Live monitoring (VAPT VULN-002) ────────────────────────────────────────
# The interview page sends a heartbeat with its running count of every
# integrity signal. While MONITOR_REQUIRED is on, an answer is only accepted if
# a heartbeat arrived in the last MONITOR_STALE_SECONDS, so blocking the
# monitoring channel stops the interview instead of silencing it.
# The room scan ends with a live check: a random action the candidate must do
# on camera, judged on the server (VAPT VULN-003). Off only for local testing.
LIVENESS_REQUIRED = _bool("LIVENESS_REQUIRED", "true")
MONITOR_REQUIRED = _bool("MONITOR_REQUIRED", "true")
MONITOR_STALE_SECONDS = int(os.environ.get("MONITOR_STALE_SECONDS", "60"))
# A silence longer than this between two heartbeats is recorded as a gap (an
# answer refused for silent monitoring is recorded at once, whatever the length).
# Above a hidden tab's throttled timer (once a minute), so tab switches alone
# don't count twice.
MONITOR_GAP_SECONDS = int(os.environ.get("MONITOR_GAP_SECONDS", "75"))
# The interview video itself must keep arriving: an answer is accepted only if
# a recording chunk reached the server in the last RECORDING_STALE_SECONDS,
# and the first chunk must decode to a real picture (VAPT re-test).
RECORDING_REQUIRED = _bool("RECORDING_REQUIRED", "true")
RECORDING_STALE_SECONDS = int(os.environ.get("RECORDING_STALE_SECONDS", "45"))
# The room scan's live check starts with the candidate's CNIC held next to
# their face; that photo is the reference the later checks compare against.
IDENTITY_CHECK_REQUIRED = _bool("IDENTITY_CHECK_REQUIRED", "true")
# Random live checks during the interview (before this many random questions).
INTERVIEW_LIVE_CHECKS = int(os.environ.get("INTERVIEW_LIVE_CHECKS", "2"))
# After the interview, frames from the server's own copy of the video are
# checked by the AI: candidate present, alone, facing the screen, no phone,
# same person as the CNIC photo.
VIDEO_REVIEW_ENABLED = _bool("VIDEO_REVIEW_ENABLED", "true")
VIDEO_REVIEW_EVERY_SECONDS = int(os.environ.get("VIDEO_REVIEW_EVERY_SECONDS", "60"))
VIDEO_REVIEW_MAX_FRAMES = int(os.environ.get("VIDEO_REVIEW_MAX_FRAMES", "20"))
VIDEO_REVIEW_MAX_DECODE_SECONDS = int(os.environ.get("VIDEO_REVIEW_MAX_DECODE_SECONDS", "240"))
# Practical exercises woven into the conversation. Off = pure question/answer.
INTERACTIVE_TASKS_ENABLED = _bool("INTERACTIVE_TASKS_ENABLED", "true")
# Every answer costs an inference call; this stops one session being replayed
# into unbounded model spend. A real 10-question interview uses ~15.
INTERVIEW_MAX_LLM_CALLS = int(os.environ.get("INTERVIEW_MAX_LLM_CALLS", "60"))
INTERVIEW_MAX_ANSWER_CHARS = int(os.environ.get("INTERVIEW_MAX_ANSWER_CHARS", "8000"))
# An IN_PROGRESS interview untouched this long is shown as ABANDONED.
INTERVIEW_STALE_SECONDS = int(os.environ.get("INTERVIEW_STALE_SECONDS", "7200"))
# Evaluations that may run at once. Each one is a single large model call.
EVALUATION_WORKERS = int(os.environ.get("EVALUATION_WORKERS", "2"))

# ── Scoring ────────────────────────────────────────────────────────────────
# The final score measures ABILITY, from three weighted pillars:
#   competencies    — the skills the admin listed for this role
#   dimensions      — six axes: technical_depth, correctness, reasoning,
#                     communication, confidence, problem_solving
#   cv_authenticity — do the answers prove the CV is real (only when a CV
#                     was uploaded; otherwise its weight is shared out)
# Integrity is deliberately NOT in here. It is its own score that gates the
# recommendation — see scoring.apply_integrity_gate.
WEIGHT_COMPETENCIES = float(os.environ.get("WEIGHT_COMPETENCIES", "0.20"))
WEIGHT_DIMENSIONS = float(os.environ.get("WEIGHT_DIMENSIONS", "0.45"))
WEIGHT_CV_AUTHENTICITY = float(os.environ.get("WEIGHT_CV_AUTHENTICITY", "0.35"))
INTEGRITY_REVIEW_CAP = float(os.environ.get("INTEGRITY_REVIEW_CAP", "60"))
INTEGRITY_DOWNGRADE_AT = float(os.environ.get("INTEGRITY_DOWNGRADE_AT", "85"))

# Stamped onto every evaluation so a result can be traced to what produced it.
EVALUATION_VERSION = "v3"
RUBRIC_VERSION = "v3"
PROMPT_VERSION = "v3"
