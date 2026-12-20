"""
Admin API: manage the roles candidates can interview for, book interviews and
read every interview's results.

There is no admin panel: hiring is run from Nucleus, which calls these routes
with an X-Moxiv-Api-Key header (security.require_admin). It schedules
interviews through POST /interviews/scheduled and polls
GET /interviews?evaluated_since=… for results.
"""
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field, field_validator

from app import config, db, security, storage
from app.interview import cv as cv_mod
from app.interview import engine, environment, environment_review, evaluation, intake, live_checks, scoring, video_review
from app.utils import new_id, now_iso

router = APIRouter(prefix="/api/admin")
admin = Depends(security.require_admin)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ScheduledIn(Strict):
    role_id: str = Field(min_length=1, max_length=64)
    cnic: str = Field(max_length=30)
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(default="", max_length=254)
    phone: str = Field(default="", max_length=30)
    # The shape cv.parse_profile produces — see intake.normalize_profile.
    profile: dict | None = None
    cv_text: str = Field(default="", max_length=cv_mod.MAX_TEXT_CHARS)
    # The caller's own id for this interview. Re-sending the same one while
    # that interview is still open returns it instead of booking a second.
    external_ref: str = Field(default="", max_length=128)

    @field_validator("cnic")
    @classmethod
    def valid_cnic(cls, v: str) -> str:
        return security.normalize_cnic(v)


class RoleIn(Strict):
    title: str = Field(min_length=2, max_length=120)
    department: str = Field(default="", max_length=120)
    experience_level: str = Field(default="", max_length=80)
    description: str = Field(default="", max_length=8000)
    required_skills: list[str] = Field(default_factory=list, max_length=10)
    total_questions: int = Field(default=config.DEFAULT_TOTAL_QUESTIONS, ge=3, le=20)
    language: Literal["en-US", "ur-PK"] = "en-US"
    is_active: bool = True
    # A general interview: no fixed job; each candidate is interviewed for the
    # role their own CV describes (engine.role_snapshot).
    cv_based: bool = False

    @field_validator("required_skills")
    @classmethod
    def clean_skills(cls, v: list[str]) -> list[str]:
        out = []
        for s in v:
            s = " ".join(str(s).split())[:60]
            if s and s.lower() not in (o.lower() for o in out):
                out.append(s)
        return out


# ── Interviews & results ───────────────────────────────────────────────────
def _display_status(intv: dict) -> str:
    """An IN_PROGRESS interview nobody has touched for hours is shown as abandoned."""
    status = intv.get("status")
    if status == "IN_PROGRESS":
        last = intv.get("last_activity_at") or intv.get("started_at")
        stale = datetime.now(timezone.utc) - timedelta(seconds=config.INTERVIEW_STALE_SECONDS)
        try:
            if last and datetime.fromisoformat(last) < stale:
                return "ABANDONED"
        except ValueError:
            pass
    return status


def _summary(intv: dict, result: dict | None, integ: dict | None,
             screening: dict | None = None) -> dict:
    screening = screening or {}
    env_status = (screening.get("environment") or {}).get("status")
    review = screening.get("review") or {}
    result, integ = result or {}, integ or {}
    total = intv.get("total_questions") or 1
    answered = len(intv.get("history") or [])
    return {
        "interview_id": intv["interview_id"],
        "candidate_name": intv["candidate"]["name"],
        "candidate_email": intv["candidate"]["email"],
        "cnic": intv["candidate"].get("cnic") or None,
        "source": intv.get("source") or "public",
        "external_ref": intv.get("external_ref") or None,
        "role_id": intv.get("role_id"),
        "role_title": intv["role"]["title"],
        "status": _display_status(intv),
        "answered": answered,
        "total_questions": total,
        "progress": min(100, round(answered / total * 100)),
        "created_at": intv.get("created_at"),
        "started_at": intv.get("started_at"),
        "completed_at": intv.get("completed_at"),
        "evaluated_at": intv.get("evaluated_at"),
        "overall_score": result.get("overall_score"),
        "recommendation": result.get("recommendation"),
        "integrity_score": integ.get("integrity_score"),
        "flag_level": integ.get("flag_level"),
        "flags": len(integ.get("events") or []),
        "has_cv": bool(intv.get("cv_key")),
        "has_recording": bool(intv.get("recording_keys")),
        "evaluating": intv.get("status") == "EVALUATING",
        "environment_status": env_status or "NOT_STARTED",
        "room_review": review.get("verdict") if review.get("status") == "DONE" else review.get("status"),
    }


def _since(value: str | None, name: str) -> datetime | None:
    if not value:
        return None
    try:
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=400, detail=f"{name} must be an ISO-8601 timestamp")
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


@router.get("/interviews", dependencies=[admin])
def list_interviews(status: str | None = Query(None, max_length=200),
                    evaluated_since: str | None = Query(None, max_length=40),
                    external_ref: str | None = Query(None, max_length=128)):
    """
    Newest first. Filters, for a system polling for results:
      status           comma-separated, e.g. COMPLETED,EVAL_FAILED
      evaluated_since  only reports finished at or after this time (ISO-8601)
      external_ref     the caller's own id, as sent when scheduling
    """
    wanted = {s.strip().upper() for s in status.split(",") if s.strip()} if status else None
    since = _since(evaluated_since, "evaluated_since")
    interviews = db.list_all("interviews")
    if external_ref:
        interviews = [i for i in interviews if i.get("external_ref") == external_ref]
    if since:
        interviews = [i for i in interviews if i.get("evaluated_at")
                      and datetime.fromisoformat(i["evaluated_at"]) >= since]
    results = {r["interview_id"]: r for r in db.list_all("results")}
    integ = {g["interview_id"]: g for g in db.list_all("integrity")}
    screening = {s["interview_id"]: s for s in db.list_all("screening_logs")}
    out = [_summary(i, results.get(i["interview_id"]), integ.get(i["interview_id"]),
                    screening.get(i["interview_id"]))
           for i in interviews]
    return [o for o in out if o["status"] in wanted] if wanted else out


@router.get("/interviews/{interview_id}", dependencies=[admin])
def interview_report(interview_id: str):
    """Everything the report page needs in one call."""
    intv = db.get("interviews", interview_id)
    if not intv:
        raise HTTPException(status_code=404, detail="Interview not found")
    result = db.get("results", interview_id)
    integ = db.get("integrity", interview_id) or {}
    profile = dict(intv.get("profile") or {})
    profile.pop("cv_excerpt", None)
    has_cv = bool(intv.get("profile"))
    screening = environment.for_admin(interview_id)
    return {
        "summary": _summary(intv, result, integ, screening),
        "screening_log": screening,
        "candidate": intv["candidate"],
        "role": intv["role"],
        "competencies": intv.get("competencies") or [],
        "profile": profile,
        "result": result,
        "integrity": {k: v for k, v in integ.items() if k not in ("live_checks", "video_review")},
        # Random live checks during the interview, and the AI review of the
        # server's own copy of the video — with signed links to their photos.
        "live_checks": live_checks.for_admin(interview_id),
        "video_review": video_review.for_admin(interview_id),
        "history": intv.get("history") or [],
        # A still-pending score carries its inputs for scoring; not part of the report.
        "task_results": [{k: v for k, v in t.items() if k != "input"}
                         for t in intv.get("task_results") or []],
        "eval_error": intv.get("eval_error"),
        # How the candidate got in (CNIC alone or link + CNIC), from where.
        "entries": intv.get("entries") or [],
        "recording_urls": [storage.signed_url(k) for k in intv.get("recording_keys") or []
                           if storage.exists(k)],
        "cv_url": storage.signed_url(intv["cv_key"])
        if intv.get("cv_key") and storage.exists(intv["cv_key"]) else None,
        "cv_filename": intv.get("cv_filename"),
        "weights": (result or {}).get("weights") or scoring.weights(has_cv),
    }


def _invite(intv: dict) -> dict:
    """
    An interview plus the link to send the candidate.

    Booked under a CNIC: the link opens a page asking for that CNIC, and only
    the two together start the interview. Otherwise (added with a CV) the link
    alone opens it, and expires as soon as a candidate session would. Either
    way the link is exchanged for the session cookie; it is never a session.
    """
    iid = intv["interview_id"]
    if intv["candidate"].get("cnic"):
        minutes, path = config.INVITE_TOKEN_HOURS * 60, "/interview/begin?ref="
    else:
        minutes, path = config.CANDIDATE_TOKEN_MINUTES, "/interview/start?t="
    token = security.invite_token(iid, minutes)
    return {
        "interview_id": iid,
        "candidate_name": intv["candidate"]["name"],
        "role_title": intv["role"]["title"],
        "requires_cnic": bool(intv["candidate"].get("cnic")),
        "link_token": token,
        "link_path": path + token,
        "link_url": config.PUBLIC_APP_URL + path + token if config.PUBLIC_APP_URL else None,
        "expires_in_minutes": minutes,
    }


def _open(intv: dict) -> bool:
    return intv.get("status") in ("REGISTERED", "IN_PROGRESS")


@router.post("/interviews", dependencies=[admin])
def add_candidate(role_id: str = Form(...),
                  cv: UploadFile = File(...),
                  name: str = Form("", max_length=120),
                  email: str = Form("", max_length=254)):
    """
    Add a candidate yourself: upload their CV and get a link to send them.
    Same as the candidate doing it on the public page, minus the typing.
    """
    role = db.get("roles", role_id)
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")
    data = cv.file.read(config.MAX_CV_BYTES + 1)
    if len(data) > config.MAX_CV_BYTES:
        raise HTTPException(status_code=413, detail="The CV must be smaller than 5 MB")
    try:
        text = cv_mod.extract_text(cv.filename or "cv.pdf", data)
    except cv_mod.UnreadableCV as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if len(text.strip()) < 80:
        raise HTTPException(status_code=400, detail=(
            "No text could be read from that file — it may be a scan. "
            "Upload a PDF or Word document with selectable text."))
    intv = intake.from_cv(text, data, cv.filename or "cv.pdf", role, name, email, source="admin")
    return _invite(intv)


@router.post("/interviews/scheduled")
def schedule(body: ScheduledIn, caller: dict = admin):
    """
    Book an interview in advance for a known candidate (Nucleus). The candidate
    later enters with their invitation link and CNIC — get the link from
    POST /interviews/{id}/invite when it is about to be used.
    """
    role = db.get("roles", body.role_id)
    if not role:
        raise HTTPException(status_code=404, detail="Role not found")
    if body.external_ref:
        existing = next((i for i in db.list_all("interviews")
                         if i.get("external_ref") == body.external_ref and _open(i)), None)
        if existing:
            return {"interview_id": existing["interview_id"], "status": existing["status"],
                    "created": False}
    intv = intake.scheduled(role, cnic=body.cnic, name=body.name, email=body.email,
                            phone=body.phone, profile=body.profile, cv_text=body.cv_text,
                            source=caller.get("client") or "admin", external_ref=body.external_ref)
    return {"interview_id": intv["interview_id"], "status": intv["status"], "created": True}


@router.post("/interviews/{interview_id}/invite", dependencies=[admin])
def fresh_invite(interview_id: str):
    """A fresh invitation link for an interview that hasn't been finished."""
    intv = db.get("interviews", interview_id)
    if not intv:
        raise HTTPException(status_code=404, detail="Interview not found")
    if not _open(intv):
        raise HTTPException(status_code=409, detail="This interview has already been completed")
    return _invite(intv)


@router.post("/interviews/{interview_id}/again", dependencies=[admin])
def interview_again(interview_id: str, role_id: str | None = None):
    """Give someone another interview, reusing the CV already on file."""
    old = db.get("interviews", interview_id)
    if not old:
        raise HTTPException(status_code=404, detail="Interview not found")
    key = old.get("cv_key")
    cnic = old["candidate"].get("cnic", "")
    # A scheduled interview never had a file: its profile came with the booking.
    if not cnic and (not key or not storage.exists(key)):
        raise HTTPException(status_code=409, detail=(
            "That candidate's CV is no longer stored — add them again with a fresh CV"))
    role = db.get("roles", role_id or old.get("role_id")) or {
        **old["role"], "role_id": old.get("role_id"), "cv_based": False}
    profile = old.get("profile") or {}
    intv = engine.register(role, old["candidate"]["name"], old["candidate"]["email"],
                           old["candidate"].get("phone", ""), profile, None,
                           old.get("cv_filename"), cnic=cnic,
                           source=old.get("source") or "public",
                           external_ref=old.get("external_ref") or "")
    if key and storage.exists(key):
        new_key = f"interviews/{intv['interview_id']}/{key.rsplit('/', 1)[-1]}"
        storage.put_bytes(new_key, storage.get_bytes(key))
        db.patch("interviews", intv["interview_id"], {"cv_key": new_key})
    return _invite(db.get("interviews", intv["interview_id"]))


@router.post("/interviews/{interview_id}/evaluate", dependencies=[admin])
def re_evaluate(interview_id: str):
    """
    Score (or re-score) an interview now. Also how an admin closes out an
    interview the candidate abandoned half-way: it is evaluated as incomplete.
    """
    intv = db.get("interviews", interview_id)
    if not intv:
        raise HTTPException(status_code=404, detail="Interview not found")
    if intv["status"] == "REGISTERED":
        raise HTTPException(status_code=409, detail="The candidate never started this interview")
    if evaluation.is_running(interview_id):
        raise HTTPException(status_code=409, detail="An evaluation is already running")
    if intv["status"] == "IN_PROGRESS":
        engine.complete(interview_id)
    else:
        db.patch("interviews", interview_id, {"status": "EVALUATING", "eval_error": None})
    evaluation.submit(interview_id)
    return {"queued": True}


@router.post("/interviews/{interview_id}/environment-review", dependencies=[admin])
def rerun_photo_review(interview_id: str):
    """Run the AI review of the room-scan photos again (in the background)."""
    if not environment.get(interview_id)["captures"]:
        raise HTTPException(status_code=409, detail="There are no room-scan photos to review")
    environment_review.rerun_in_background(interview_id)
    return {"queued": True}


@router.delete("/interviews/{interview_id}", dependencies=[admin])
def delete_interview(interview_id: str):
    if not db.get("interviews", interview_id):
        raise HTTPException(status_code=404, detail="Interview not found")
    if evaluation.is_running(interview_id):
        raise HTTPException(status_code=409, detail="Wait for the evaluation to finish first")
    for table in ("interviews", "results", "integrity", "screening_logs", "otps"):
        db.delete(table, interview_id)
    storage.delete_tree(f"interviews/{interview_id}")
    return {"deleted": True}


# ── Roles ──────────────────────────────────────────────────────────────────
@router.get("/llm-usage", dependencies=[admin])
def llm_usage(days: int = Query(7, ge=1, le=366)):
    """AI tokens per day, per part of the interview and per model (llm/usage.py),
    for the Nucleus Admin Console's AI monitoring."""
    from app.llm import usage
    return usage.report(days)


@router.get("/roles", dependencies=[admin])
def list_roles():
    counts: dict[str, int] = {}
    for i in db.list_all("interviews"):
        counts[i.get("role_id")] = counts.get(i.get("role_id"), 0) + 1
    return [{**r, "interview_count": counts.get(r["role_id"], 0)} for r in db.list_all("roles")]


@router.post("/roles", dependencies=[admin])
def create_role(body: RoleIn):
    role_id = new_id("role")
    role = {"role_id": role_id, **body.model_dump(), "created_at": now_iso(), "updated_at": now_iso()}
    return db.put("roles", role_id, role)


@router.put("/roles/{role_id}", dependencies=[admin])
def update_role(role_id: str, body: RoleIn):
    existing = db.get("roles", role_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Role not found")
    # Interviews already taken keep the snapshot they were measured against.
    return db.put("roles", role_id, {**existing, **body.model_dump(), "updated_at": now_iso()})


@router.delete("/roles/{role_id}", dependencies=[admin])
def delete_role(role_id: str):
    if not db.get("roles", role_id):
        raise HTTPException(status_code=404, detail="Role not found")
    db.delete("roles", role_id)
    return {"deleted": True}
