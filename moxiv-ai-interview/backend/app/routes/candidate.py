"""
Candidate-facing API: the public interview page talks only to these routes.

A candidate gets in one of two ways, each setting a session cookie scoped to
that single interview (HttpOnly: scripts never see it), and every later call is
checked against it — a candidate can only ever touch their own interview:

    register  upload a CV on the public page (off when PUBLIC_REGISTRATION=false)
    begin     the invitation link or, on the home page, the CNIC alone. An
              interview booked under a CNIC always needs that CNIC AND a
              one-time code emailed to the address it was booked under
              (OTP_ENTRY, app/otp.py), whichever way the candidate comes in
"""
import logging

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from app import config, db, mailer, media_check, otp, security, storage
from app.interview import cv as cv_mod
from app.interview import engine, environment, environment_review, evaluation, intake, integrity, live_checks
from app.interview import voice as voice_mod
from app.utils import now_iso

log = logging.getLogger("interview.entry")

router = APIRouter(prefix="/api")

_ID = r"^[A-Za-z0-9_\-]{1,64}$"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class AnswerIn(Strict):
    question_id: str = Field(pattern=_ID)
    transcript: str = Field(default="", max_length=config.INTERVIEW_MAX_ANSWER_CHARS)


class TaskIn(Strict):
    task_id: str = Field(pattern=_ID)
    submission: dict = Field(default_factory=dict)
    spoken: str = Field(default="", max_length=config.INTERVIEW_MAX_ANSWER_CHARS)


class SignalIn(Strict):
    type: str = Field(max_length=40)
    meta: dict = Field(default_factory=dict)


class EnvEventIn(Strict):
    type: str = Field(max_length=40)
    attempt: int = Field(ge=1, le=50)
    data: dict = Field(default_factory=dict)
    client_ts: str | None = Field(default=None, max_length=40)


class EnvAttemptIn(Strict):
    attempt: int = Field(ge=1, le=50)


class BeginIn(Strict):
    ref: str | None = Field(default=None, min_length=20, max_length=2000)
    # Required unless the link is for an interview booked without a CNIC.
    cnic: str = Field(default="", max_length=30)
    # The emailed sign-in code: absent asks for one, present redeems it.
    otp: str | None = Field(default=None, pattern=r"^\d{6}$")


def public_role(role: dict) -> dict:
    return {k: role.get(k) for k in (
        "role_id", "title", "department", "experience_level", "description",
        "required_skills", "total_questions", "language", "cv_based")}


# ── Public ─────────────────────────────────────────────────────────────────
@router.get("/public/config")
def public_config():
    # Only what the home page needs — nothing about how the service is built.
    return {"company_name": config.COMPANY_NAME,
            "public_registration": config.PUBLIC_REGISTRATION,
            "cnic_entry": config.CNIC_ONLY_ENTRY}


# With public registration off, roles are internal to whoever schedules the
# interviews, so they are not listed to the world.
@router.get("/public/roles")
def list_open_roles():
    if not config.PUBLIC_REGISTRATION:
        return []
    return [public_role(r) for r in db.list_all("roles") if r.get("is_active", True)]


@router.get("/public/roles/{role_id}")
def get_open_role(role_id: str):
    role = db.get("roles", role_id) if config.PUBLIC_REGISTRATION else None
    if not role or not role.get("is_active", True):
        raise HTTPException(status_code=404, detail="This role is not open for interviews")
    return public_role(role)


@router.post("/interview/register")
def register(request: Request, response: Response,
             role_id: str = Form(..., max_length=64),
             consent: str = Form(...),
             cv: UploadFile | None = File(None),
             name: str = Form("", max_length=120),
             email: str = Form("", max_length=254),
             phone: str = Form("", max_length=30)):
    """
    Start an interview from a CV. The candidate only uploads the CV; their name,
    email and phone are read from it (name/email/phone fields, if sent, win).
    """
    if not config.PUBLIC_REGISTRATION:
        raise HTTPException(status_code=403, detail=(
            "Interviews are by invitation only. Please use the link in your invitation email."))
    security.rate_limit(request, "register", config.RL_REGISTER)
    if consent.lower() not in ("true", "yes", "1", "on"):
        raise HTTPException(status_code=400, detail="Please agree to the interview terms to continue")
    role = db.get("roles", role_id)
    if not role or not role.get("is_active", True):
        raise HTTPException(status_code=404, detail="This role is not open for interviews")
    if cv is None or not cv.filename:
        raise HTTPException(status_code=400, detail="Please upload your CV to start the interview")

    data = cv.file.read(config.MAX_CV_BYTES + 1)
    if len(data) > config.MAX_CV_BYTES:
        raise HTTPException(status_code=413, detail="Your CV must be smaller than 5 MB")
    try:
        text = cv_mod.extract_text(cv.filename, data) if data else ""
    except cv_mod.UnreadableCV as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if len(text.strip()) < 80:
        # The CV is the only thing the candidate gives us — without its text we
        # can neither tailor the interview nor tell the admin who this is.
        raise HTTPException(status_code=400, detail=(
            "We couldn't read any text in that file — it may be a scanned image. "
            "Please upload a PDF or Word document with selectable text."))

    intv = intake.from_cv(text, data, cv.filename, role, name, email,
                          client_ip=security.client_ip(request),
                          user_agent=request.headers.get("user-agent", ""))
    return _session(intv, response)


def _session(intv: dict, response: Response) -> dict:
    """Start the candidate's session: the token goes in the cookie, never the body."""
    security.set_session(response, intv["interview_id"])
    return {
        "interview_id": intv["interview_id"],
        "role_title": intv["role"]["title"],
        "candidate_name": intv["candidate"]["name"],
        "total_questions": intv["total_questions"],
        "cv_used": bool(intv["profile"]),
    }


def _open(intv: dict) -> bool:
    return intv.get("status") in ("REGISTERED", "IN_PROGRESS")


def _entered(intv: dict, request: Request, response: Response, via: str) -> dict:
    """Record who came in and how — a CNIC-only entry can be anyone who knows it."""
    entry = {"at": now_iso(), "via": via, "ip": security.client_ip(request),
             "user_agent": request.headers.get("user-agent", "")[:200]}
    db.mutate("interviews", intv["interview_id"], lambda d: d and {
        **d, "entries": ((d.get("entries") or []) + [entry])[-20:]})
    return _session(intv, response)


@router.post("/interview/begin")
def begin(body: BeginIn, request: Request, response: Response):
    """
    Enter a scheduled interview with the CNIC it was booked under — on its own
    from the home page (CNIC_ONLY_ENTRY), or together with the invitation link
    (`ref`) from the email.

    Either way, an interview booked under a CNIC also needs the one-time code
    emailed to its booked address (OTP_ENTRY): the first call (no `otp`) sends
    it and answers {"otp_required": true}; the second, with `otp`, opens it.

    Every failure gets one answer whatever the reason (no such CNIC, a typo,
    already finished), and attempts are limited per caller and per CNIC or
    invitation, so the page can't be used to find out who has been invited.
    Only someone holding the link and the CNIC is told the interview is over.

    An interview added with a CV (no CNIC) is opened by its link alone.
    """
    security.rate_limit(request, "begin", config.RL_BEGIN)
    if not body.ref:
        return _begin_by_cnic(body, request, response)
    iid = security.invited_interview(body.ref)
    intv = db.get("interviews", iid)
    booked = ((intv or {}).get("candidate") or {}).get("cnic", "")
    matches = bool(intv) and (not booked or security.cnic_matches(booked, body.cnic))
    # Limits CNIC guessing against one invitation. Redeeming a code with the
    # right CNIC has its own limit (otp-verify), so a candidate who mistypes the
    # code isn't locked out of their own interview for an hour.
    if body.otp is None or not matches:
        security.rate_limit_bucket(f"begin-invite:{iid}", config.RL_BEGIN_PER_INVITE)
    if not matches:
        raise HTTPException(status_code=403, detail=(
            "That CNIC doesn't match this invitation. Check the number and try again."))
    # IN_PROGRESS is let back in: a candidate whose browser died mid-interview
    # resumes where they were (engine.start).
    if not _open(intv):
        raise HTTPException(status_code=409, detail="This interview has already been completed.")
    if booked and config.OTP_ENTRY:
        # A forwarded invitation email plus a CNIC (not a secret) is not proof of
        # identity: the code emailed to the booked address is still required.
        cnic = security.normalize_cnic(body.cnic)          # matched above, so valid
        if body.otp is None:
            return _send_code_for(intv, cnic)
        security.rate_limit_bucket(f"otp-verify:{cnic}", config.RL_OTP_VERIFY_PER_CNIC)
        if not otp.redeem(iid, cnic, body.otp):
            raise HTTPException(status_code=401, detail=(
                "That code is wrong or has expired. Check it, or ask for a new one."))
        return _entered(intv, request, response, "link+cnic+code")
    return _entered(intv, request, response, "link")


def _send_code_for(intv: dict, cnic: str) -> dict:
    """
    Email a sign-in code for an interview opened from its invitation link. The
    caller already holds the link and the matching CNIC, so unlike bare CNIC
    entry it can be told plainly when no code can be sent.
    """
    if not mailer.configured():
        log.error("OTP_ENTRY is on but no SMTP server is configured: no sign-in code can be sent")
        raise HTTPException(status_code=503, detail=(
            "We can't send your sign-in code right now. Please try again later."))
    security.rate_limit_bucket("otp-send", config.RL_OTP_SEND_GLOBAL)
    security.rate_limit_bucket(f"otp-send:{cnic}", config.RL_OTP_SEND_PER_CNIC)
    email = (intv.get("candidate") or {}).get("email", "")
    if not email:
        log.warning("interview %s has no email address: no sign-in code sent", intv["interview_id"])
        raise HTTPException(status_code=409, detail=(
            "There's no email address on this invitation to send a sign-in code to. "
            "Please contact the hiring team."))
    otp.send(intv["interview_id"], cnic, email)
    return {"otp_required": True}


def _open_for_cnic(cnic: str) -> dict | None:
    # Newest first, so a re-interview wins over an older booking.
    return next((i for i in db.list_all("interviews") if _open(i)
                 and security.cnic_matches(i["candidate"].get("cnic", ""), cnic)), None)


def _begin_by_cnic(body: BeginIn, request: Request, response: Response) -> dict:
    if not config.CNIC_ONLY_ENTRY:
        raise HTTPException(status_code=400, detail="Please open the link in your invitation email.")
    try:
        cnic = security.normalize_cnic(body.cnic)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    # Per CNIC, whatever IP the attempts come from: an attacker who changes or
    # spoofs their IP gets no more tries at one CNIC (VAPT VULN-005).
    security.rate_limit_bucket(f"begin-cnic-any:{cnic}", config.RL_BEGIN_PER_CNIC)
    if config.OTP_ENTRY:
        if body.otp is None:
            return _send_code(cnic)
        return _redeem_code(cnic, body.otp, request, response)

    # OTP_ENTRY off (emergency fallback): the CNIC alone opens the interview.
    security.rate_limit_bucket(f"begin-cnic:{cnic}", config.RL_BEGIN_PER_INVITE)
    intv = _open_for_cnic(cnic)
    if not intv:
        raise HTTPException(status_code=404, detail=(
            "We couldn't find an interview to start for that CNIC. Check the number, "
            "or contact the hiring team."))
    return _entered(intv, request, response, "cnic")


def _send_code(cnic: str) -> dict:
    """
    Step 1: email a sign-in code to the address the interview was booked under.
    The answer is the same whether or not the CNIC has an open interview (and
    so is its timing — the code is made and sent in the background), so this
    can't be used to find out who has been invited. The code is never returned.
    """
    if not mailer.configured():
        log.error("OTP_ENTRY is on but no SMTP server is configured: no sign-in code can be sent")
        raise HTTPException(status_code=503, detail=(
            "Signing in with your CNIC isn't available right now. "
            "Please use the link in your invitation email, or try again later."))
    # Counted before the lookup, so hitting a limit says nothing about the CNIC.
    security.rate_limit_bucket("otp-send", config.RL_OTP_SEND_GLOBAL)
    security.rate_limit_bucket(f"otp-send:{cnic}", config.RL_OTP_SEND_PER_CNIC)
    intv = _open_for_cnic(cnic)
    email = (intv or {}).get("candidate", {}).get("email", "")
    if intv and email:
        otp.send(intv["interview_id"], cnic, email)
    elif intv:
        log.warning("interview %s has no email address: no sign-in code sent", intv["interview_id"])
    return {"otp_required": True}


def _redeem_code(cnic: str, code: str, request: Request, response: Response) -> dict:
    """Step 2: CNIC + the emailed code (single use, expiring, bound to one interview) → in."""
    security.rate_limit_bucket(f"otp-verify:{cnic}", config.RL_OTP_VERIFY_PER_CNIC)
    intv = _open_for_cnic(cnic)
    if not intv or not otp.redeem(intv["interview_id"], cnic, code):
        # One answer for a wrong, expired or used code and for a CNIC with no interview.
        raise HTTPException(status_code=401, detail=(
            "That code is wrong or has expired. Check it, or ask for a new one."))
    return _entered(intv, request, response, "cnic+code")


@router.delete("/interview/session")
def end_session(response: Response):
    """Sign out: the cookie can't be removed by the page itself (HttpOnly)."""
    security.clear_session(response)
    return {"ok": True}


# ── The interview (candidate session required) ────────────────────────────
@router.get("/interview/status")
def interview_status(iid: str = Depends(security.require_candidate)):
    return engine.status(iid)


@router.post("/interview/start")
def interview_start(iid: str = Depends(security.require_candidate)):
    return engine.start(iid)


MONITORING_REQUIRED_DETAIL = "monitoring_required"
RECORDING_REQUIRED_DETAIL = "recording_required"
LIVE_CHECK_REQUIRED_DETAIL = "live_check_required"


def _require_monitoring(iid: str) -> None:
    """
    Fail secure (VAPT VULN-002): an answer is accepted only while the page's
    integrity monitoring is reaching the server. A browser that blocks or
    renames /interview/signal stops getting questions, instead of carrying on
    unmonitored. The page answers a 428 by sending a heartbeat and retrying.
    """
    if not config.MONITOR_REQUIRED:
        return
    intv = db.get("interviews", iid)
    if not intv or intv.get("status") != "IN_PROGRESS":
        return                      # the engine answers "completed" itself
    if not integrity.monitoring_fresh(iid):
        integrity.note_blocked_answer(iid)
        raise HTTPException(status_code=428, detail=MONITORING_REQUIRED_DETAIL)
    # The video itself must be arriving, not just the page's own reports: those
    # can be faked from the page, a continuous decodable recording much less so.
    if config.RECORDING_REQUIRED and not integrity.recording_fresh(iid):
        integrity.note_blocked_recording(iid)
        raise HTTPException(status_code=428, detail=RECORDING_REQUIRED_DETAIL)
    # A random live check owed before this question (live_checks.py).
    if live_checks.due(iid, engine.question_number(intv), intv["total_questions"]):
        raise HTTPException(status_code=428, detail=LIVE_CHECK_REQUIRED_DETAIL)


@router.post("/interview/answer")
def interview_answer(body: AnswerIn, request: Request,
                     iid: str = Depends(security.require_candidate)):
    security.rate_limit(request, "answer", config.RL_INTERVIEW_ANSWER)
    _require_monitoring(iid)
    return engine.answer(iid, body.question_id, body.transcript)


@router.post("/interview/live-check/challenge")
def live_check_challenge(request: Request, iid: str = Depends(security.require_candidate)):
    """The random action owed before the current question (VAPT re-test)."""
    security.rate_limit(request, "env-capture", config.RL_SIGNAL)
    intv = db.get("interviews", iid)
    if not intv or intv.get("status") != "IN_PROGRESS":
        raise HTTPException(status_code=409, detail="The interview is not in progress")
    try:
        return live_checks.issue(iid, engine.question_number(intv), intv["total_questions"])
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.post("/interview/live-check")
def live_check_answer(request: Request,
                      challenge_ref: str = Form(..., min_length=8, max_length=40),
                      image: UploadFile = File(...),
                      iid: str = Depends(security.require_candidate)):
    """The photo of that action: timed and compared with the identity photo on the server."""
    security.rate_limit(request, "env-capture", config.RL_SIGNAL)
    intv = db.get("interviews", iid)
    if not intv or intv.get("status") != "IN_PROGRESS":
        raise HTTPException(status_code=409, detail="The interview is not in progress")
    data = image.file.read(config.MAX_ENV_IMAGE_BYTES + 1)
    if len(data) > config.MAX_ENV_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image too large")
    try:
        media_check.room_photo(data)
    except media_check.RejectedFile as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    _within_storage(iid, len(data))
    try:
        return live_checks.respond(iid, challenge_ref, data)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@router.post("/interview/task")
def interview_task(body: TaskIn, request: Request,
                   iid: str = Depends(security.require_candidate)):
    security.rate_limit(request, "answer", config.RL_INTERVIEW_ANSWER)
    _require_monitoring(iid)
    return engine.submit_task(iid, body.task_id, body.submission, body.spoken)


def _within_storage(iid: str, incoming: int) -> None:
    """Refuse an upload that would take this interview past its storage ceiling."""
    if storage.tree_size(f"interviews/{iid}") + incoming > config.INTERVIEW_MAX_STORAGE_BYTES:
        raise HTTPException(status_code=413, detail="This interview has reached its storage limit")


# ── Environment verification (before the interview starts) ────────────────
def _before_interview(iid: str) -> None:
    intv = db.get("interviews", iid)
    if not intv or intv["status"] != "REGISTERED":
        raise HTTPException(status_code=409, detail="The interview has already started")


@router.get("/interview/environment")
def env_status(iid: str = Depends(security.require_candidate)):
    return environment.summary(environment.get(iid))


@router.post("/interview/environment/event")
def env_event(body: EnvEventIn, request: Request,
              iid: str = Depends(security.require_candidate)):
    security.rate_limit(request, "env-event", config.RL_SIGNAL)
    _before_interview(iid)
    return environment.record_event(iid, body.type, body.attempt, body.data, body.client_ts)


@router.post("/interview/environment/capture")
def env_capture(request: Request,
                attempt: int = Form(..., ge=1, le=50),
                position: str = Form(..., max_length=10),
                estimated_degrees: float | None = Form(None),
                client_ts: str | None = Form(None, max_length=40),
                camera_label: str | None = Form(None, max_length=120),
                image: UploadFile = File(...),
                iid: str = Depends(security.require_candidate)):
    security.rate_limit(request, "env-capture", config.RL_SIGNAL)
    _before_interview(iid)
    data = image.file.read(config.MAX_ENV_IMAGE_BYTES + 1)
    if len(data) > config.MAX_ENV_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image too large")
    # Decoded on the server, not just sniffed: it must be a real camera-sized
    # JPEG or PNG frame (VAPT VULN-003 / VULN-004).
    try:
        media_check.room_photo(data)
    except media_check.RejectedFile as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    _within_storage(iid, len(data))
    return environment.record_capture(iid, attempt, position, data, estimated_degrees, client_ts,
                                      camera_label=camera_label)


@router.post("/interview/environment/liveness/challenge")
def env_liveness_challenge(body: EnvAttemptIn, request: Request,
                           iid: str = Depends(security.require_candidate)):
    """A random action to do on camera now (VAPT VULN-003), chosen by the server."""
    security.rate_limit(request, "env-capture", config.RL_SIGNAL)
    _before_interview(iid)
    return environment.liveness_challenge(iid, body.attempt)


@router.post("/interview/environment/liveness")
def env_liveness(request: Request,
                 attempt: int = Form(..., ge=1, le=50),
                 challenge_ref: str = Form(..., min_length=8, max_length=40),
                 image: UploadFile = File(...),
                 iid: str = Depends(security.require_candidate)):
    """The photo of that action: timed and checked on the server."""
    security.rate_limit(request, "env-capture", config.RL_SIGNAL)
    _before_interview(iid)
    data = image.file.read(config.MAX_ENV_IMAGE_BYTES + 1)
    if len(data) > config.MAX_ENV_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image too large")
    try:
        media_check.room_photo(data)
    except media_check.RejectedFile as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    _within_storage(iid, len(data))
    return environment.liveness_response(iid, attempt, challenge_ref, data)


@router.post("/interview/environment/complete")
def env_complete(body: EnvAttemptIn, iid: str = Depends(security.require_candidate)):
    _before_interview(iid)
    result = environment.complete(iid, body.attempt)
    if result["status"] == "PASSED":
        environment_review.submit(iid)          # AI checks the photos in the background
    return result


@router.post("/interview/environment/continue")
def env_continue(iid: str = Depends(security.require_candidate)):
    _before_interview(iid)
    result = environment.continue_unverified(iid)
    environment_review.submit(iid)              # review whatever photos were taken
    return result


@router.post("/interview/signal")
def interview_signal(body: SignalIn, request: Request,
                     iid: str = Depends(security.require_candidate)):
    security.rate_limit(request, "signal", config.RL_SIGNAL)
    intv = db.get("interviews", iid)
    if intv and intv["status"] == "IN_PROGRESS":
        if body.type == "heartbeat":
            # The page's running count of every signal, plus the camera in use:
            # signals that never arrived on their own are reconciled from it.
            integrity.heartbeat(iid, body.meta)
        else:
            # Only the browser's own signal types; the server-side flags
            # (monitoring gaps, virtual camera, room review) can't be sent in.
            integrity.add_client_event(iid, body.type, body.meta)
    return {"accepted": True}


class VoiceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=2000)


@router.post("/interview/voice")
def interview_voice(body: VoiceIn, iid: str = Depends(security.require_candidate)):
    """
    The interviewer's line as audio. Only the question or exercise currently
    on screen, or a fixed instruction sentence, is voiced. 404 when server
    voice is off, 503 when it failed — the page then uses the browser's voice.
    """
    if not voice_mod.enabled():
        raise HTTPException(status_code=404, detail="Server voice is not enabled")
    security.rate_limit_bucket(f"voice:{iid}", config.RL_VOICE)
    intv = db.get("interviews", iid) or {}
    if not voice_mod.allowed(body.text, intv):
        raise HTTPException(status_code=403, detail="That text can't be voiced")
    audio = voice_mod.audio_for(body.text)
    if audio is None:
        raise HTTPException(status_code=503, detail="Voice is unavailable right now")
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "private, no-store"})


@router.put("/interview/recording/{segment}/{part}")
async def interview_recording(segment: int, part: int, request: Request,
                              iid: str = Depends(security.require_candidate)):
    """
    One MediaRecorder chunk. `segment` identifies the recorder (a page reload
    starts a new one); chunks are stitched per segment at evaluation time.
    """
    security.rate_limit(request, "recording", config.RL_RECORDING)
    if not (0 <= segment < 10**13 and 0 <= part < 10000):
        raise HTTPException(status_code=400, detail="Invalid chunk number")
    intv = db.get("interviews", iid)
    if not intv or intv["status"] not in ("REGISTERED", "IN_PROGRESS"):
        raise HTTPException(status_code=409, detail="This interview is no longer recording")
    seg_dir = f"seg-{segment:013d}"
    known = storage.subdirs(f"interviews/{iid}/recording")
    if seg_dir not in known and len(known) >= config.MAX_RECORDING_SEGMENTS:
        raise HTTPException(status_code=409, detail="Too many recording segments for this interview")
    # Only WebM from the browser's recorder is accepted (VAPT VULN-001): the
    # declared type, and the bytes themselves, are both checked before anything
    # is written. A later chunk is accepted only into a segment whose first
    # chunk (with the WebM header) is already stored.
    ctype = request.headers.get("content-type", "")
    first_key = f"interviews/{iid}/recording/{seg_dir}/part-00000.webm"
    if part > 0 and not storage.exists(first_key):
        raise HTTPException(status_code=409, detail="Recording segment has no start")
    # The body is already capped at MAX_RECORDING_CHUNK_BYTES as it streams in (main.BodyLimit).
    body = await request.body()
    if len(body) > config.MAX_RECORDING_CHUNK_BYTES:
        raise HTTPException(status_code=413, detail="Recording chunk too large")
    try:
        media_check.recording_chunk(ctype, body, first=(part == 0))
        if part == 0:
            # The opening chunk must decode to a real picture: a WebM header
            # followed by junk would otherwise keep the "video" channel alive.
            media_check.first_video_frame(body)
    except media_check.RejectedFile as exc:
        log.warning("recording chunk refused for %s (segment %s part %s): %s", iid, segment, part, exc)
        raise HTTPException(status_code=415, detail="Recording chunks must be WebM video")
    _within_storage(iid, len(body))
    storage.put_bytes(f"interviews/{iid}/recording/{seg_dir}/part-{part:05d}.webm", body)
    integrity.note_recording(iid)
    return {"ok": True, "part": part}


@router.post("/interview/complete")
def interview_complete(iid: str = Depends(security.require_candidate)):
    intv = engine.complete(iid)
    # Only a live evaluation is (re)queued — calling this again after the
    # report exists must not buy another model call.
    if intv["status"] == "EVALUATING":
        evaluation.submit(iid)
    return {"queued": True}
