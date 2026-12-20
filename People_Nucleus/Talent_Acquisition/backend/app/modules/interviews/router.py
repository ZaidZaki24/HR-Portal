"""
Interviews routes.
"""
import json
import logging
import uuid
import threading
import time
import boto3
from fastapi import FastAPI, Depends, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core import config
from app.db import facade as db
from app.db import sqlserver
from app.infra.llm import provider as llm_mod
from app.core import security
from app.modules.agents import approvals
from app.core import access
from app.core import schemas
from app.infra.ocr import local as ocr_local
from app.core import preflight
from app.core import auth
from app.modules.jobs import service as jobs_mod
from app.modules.candidates import resume as resume_mod
from app.modules.interviews import service as interview_mod
from app.modules.integrity import service as integrity_mod
from app.modules.evaluation import ranking as ranking_mod
from app.modules.tenants import platform_admin
from app.infra.storage import media
from app.modules.candidates import service as crm_mod
from app.modules.candidates import applications
from app.infra.email import notifications
from app.modules.jobs import pipeline as pipeline_mod
from app.modules.analytics import service as analytics_mod
from app.modules.copilot import service as copilot_mod
from app.modules.workable import admin as wk_admin
from app.modules.tenants import service as tenants_mod
from app.modules.integrations import service as integrations_mod
from app.modules.agents import store as agents_store
from app.modules.agents import requisition as agent_requisition
from app.modules.agents import runtime as agent_runtime
from app.modules.interviews import pipeline as interview_pipeline
from app.modules.integrations import teams as teams
from app.modules.interviews import teams_booking
from app.modules.interviews import scheduling as scheduling_mod
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from fastapi import APIRouter
from app.core.deps import (
    audit, rate_limit, is_staff, current_tenant, own_key, own_interview,
    norm_cnic, log, DEV_TENANT, DEV_CNICS, _sqs,
)

router = APIRouter()


@router.post("/identity/enroll")
def identity_enroll(body: dict, me: dict = Depends(auth.current_candidate)):
    # selfie is uploaded to S3 by the client via a presigned URL first
    tenant = me["tenant_id"]
    interview_id = own_interview(me, body.get("interview_id"))
    selfie_key = body["selfie_key"]
    result = integrity_mod.enroll_reference(tenant, interview_id, selfie_key)

    # If the candidate applied with a CNIC scan on file, verify the live face
    # against it right here — this is the actual "is it really them" check.
    cid = me.get("candidate_id")
    cand = crm_mod.get_candidate(tenant, cid) if cid else None
    cnic_key = (cand or {}).get("cnic_image_key")
    if cnic_key:
        cnic = integrity_mod.match_cnic(tenant, interview_id, cnic_key, selfie_key)
        result["cnic_check"] = cnic
    else:
        result["cnic_check"] = {"status": "no_cnic_on_file", "matched": None}
    return result


@router.post("/identity/selfie-url")
def selfie_url(body: dict, me: dict = Depends(auth.current_candidate)):
    iid = own_interview(me, body.get("interview_id"))
    key = f"tenants/{me['tenant_id']}/interviews/{iid}/identity/selfie.jpg"
    return {"upload_url": media.presign_put(key, "image/jpeg"), "selfie_key": key}


# ═══ Interview (live path) ═════════════════════════════════════════════════
@router.post("/interview/start")
def interview_start(body: dict, me: dict = Depends(auth.current_candidate)):
    return interview_mod.start(me["tenant_id"], me["candidate_id"], me["job_id"])


@router.post("/interview/answer")
def interview_answer(body: schemas.InterviewAnswer, request: Request,
                     me: dict = Depends(auth.current_candidate)):
    """
    Submit one spoken answer.

    Every call here runs at least one inference, so it is bounded three ways
    (OWASP LLM06): a per-IP rate limit, a cap on answer length, and a per-
    interview call ceiling enforced in interview.answer(). Without those, a
    single valid session could be replayed to run up unlimited model spend
    while no individual request looked abusive.
    """
    rate_limit(request, "interview-answer", config.RL_INTERVIEW_ANSWER)
    iid = own_interview(me, body.interview_id)
    return interview_mod.answer(
        me["tenant_id"], iid, body.question_id, body.transcript)


@router.post("/interview/task")
def interview_task_submit(body: dict, me: dict = Depends(auth.current_candidate)):
    """
    Submit a completed interactive exercise.

    Returns the interviewer's follow-up question, so the client resumes the
    normal Q/A loop with no special casing — the task is just another turn.
    """
    return interview_mod.submit_task(
        me["tenant_id"], own_interview(me, body.get("interview_id")), body.get("task_id", ""),
        body.get("submission") or {}, body.get("spoken", ""))


@router.post("/interview/signal")
def interview_signal(body: dict, me: dict = Depends(auth.current_candidate)):
    integrity_mod.add_event(me["tenant_id"], own_interview(me, body.get("interview_id")),
                            body["type"], body.get("meta", {}))
    return {"accepted": True}


@router.post("/interview/frame-url")
def frame_url(body: dict, me: dict = Depends(auth.current_candidate)):
    iid = own_interview(me, body.get("interview_id"))
    key = f"tenants/{me['tenant_id']}/interviews/{iid}/frames/{new_id('f')}.jpg"
    return {"upload_url": media.presign_put(key, "image/jpeg"), "frame_key": key}


@router.post("/interview/check-frame")
def check_frame(body: dict, me: dict = Depends(auth.current_candidate)):
    return integrity_mod.check_frame(
        me["tenant_id"], own_interview(me, body.get("interview_id")),
        own_key(me, body.get("frame_key"), kind="frame"))


@router.post("/interview/recording-url")
def recording_url(body: dict, me: dict = Depends(auth.current_candidate)):
    """Presigned PUT for one MediaRecorder chunk. The worker stitches them."""
    return media.presign_recording_part(
        me["tenant_id"], own_interview(me, body.get("interview_id")), int(body["part"]))


@router.post("/interview/complete")
def interview_complete(body: dict, me: dict = Depends(auth.current_candidate)):
    iid = own_interview(me, body.get("interview_id"))
    interview_mod.mark_evaluating(me["tenant_id"], iid)
    _sqs.send_message(QueueUrl=config.SQS_QUEUE_URL, MessageBody=json.dumps({
        "tenant_id": me["tenant_id"], "interview_id": iid}))
    return {"queued": True}


@router.get("/interview/status/{interview_id}")
def interview_status(interview_id: str, me: dict = Depends(auth.current_candidate)):
    return interview_mod.status(me["tenant_id"], interview_id)


# ═══ Staff: interviews ═════════════════════════════════════════════════════
@router.get("/interviews")
def list_interviews(me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    return interview_mod.list_for_tenant(current_tenant(me, x_tenant_id))


# ═══ Staff: results, rankings, reports ═════════════════════════════════════
@router.get("/results/{interview_id}")
def get_result(interview_id: str, me: dict = Depends(auth.current_staff),
               x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    result = from_dynamo(db.tenant_get(config.T_RESULTS, tenant, "interview_id", interview_id))
    integ = from_dynamo(db.tenant_get(config.T_INTEGRITY, tenant, "interview_id", interview_id))
    if not result:
        raise HTTPException(status_code=404, detail="Result not ready")
    return {"result": result, "integrity": integ}


@router.get("/results/{interview_id}/report")
def get_full_report(interview_id: str, me: dict = Depends(auth.current_staff),
                    x_tenant_id: str | None = Header(default=None)):
    """
    Everything the evaluation tab needs in one call: scores + AI narrative +
    per-answer analysis + CV verification + integrity timeline + the full
    transcript + a playable link to the interview recording.
    """
    tenant = current_tenant(me, x_tenant_id)
    result = from_dynamo(db.tenant_get(config.T_RESULTS, tenant, "interview_id", interview_id))
    if not result:
        raise HTTPException(status_code=404, detail="Result not ready")

    intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant, "interview_id", interview_id)) or {}
    integ = from_dynamo(db.tenant_get(config.T_INTEGRITY, tenant, "interview_id", interview_id)) or {}
    cid = result.get("candidate_id")
    candidate = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant, "candidate_id", cid)) or {}
    profile = from_dynamo(db.tenant_get(config.T_PROFILES, tenant, "candidate_id", cid)) or {}
    job = from_dynamo(db.tenant_get(config.T_JOBS, tenant, "job_id", result.get("job_id"))) or {}

    recording_url = None
    key = result.get("recording_key") or intv.get("recording_key")
    if key:
        try:
            recording_url = media.presign_get(key, seconds=7200)
        except Exception as exc:  # noqa: BLE001
            log.warning("recording presign failed: %s", exc)

    return {
        "result": result,
        "integrity": integ,
        "candidate": candidate,
        "profile": profile,
        "job": job,
        "transcript": result.get("transcript") or "",
        "history": result.get("history") or intv.get("history") or [],
        "recording_url": recording_url,
        "started_at": intv.get("started_at"),
        "completed_at": intv.get("completed_at"),
        "weights": {
            "competencies": round(config.WEIGHT_COMPETENCIES * 100, 1),
            "dimensions": round(config.WEIGHT_DIMENSIONS * 100, 1),
            "cv_authenticity": round(config.WEIGHT_CV_AUTHENTICITY * 100, 1),
        },
    }


# ═══ Staff: Microsoft Teams human interviews (run by the Interview Agent) ════
@router.post("/interviews/teams/schedule")
def schedule_teams_interview(body: dict, me: dict = Depends(auth.current_staff),
                             x_tenant_id: str | None = Header(default=None)):
    """Book a Teams interview for a candidate.

    The work lives in teams_booking.book, which the Shortlisting Agent also
    calls — booking by hand and booking automatically must not be two
    implementations of the same thing.
    """
    tenant = current_tenant(me, x_tenant_id)
    cid = body.get("candidate_id")
    cand = crm_mod.get_candidate(tenant, cid) if cid else None
    if not cand:
        raise HTTPException(status_code=404, detail="Candidate not found")
    return teams_booking.book(
        tenant, cand,
        start=body.get("start_time") or "",
        minutes=int(body.get("minutes") or 0),
        line_manager_email=body.get("line_manager_email") or "",
        by=me.get("sub", "recruiter"))


# ── Candidate self-scheduling (token-gated via the emailed link) ────────────
def _scheduling_claims(interview_id: str, token: str | None) -> dict:
    try:
        claims = scheduling_mod.read_token(token or "")
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    if claims.get("interview_id") != interview_id:
        raise HTTPException(status_code=403, detail="This link does not match this interview.")
    return claims


@router.get("/public/scheduling/{interview_id}")
@router.get("/interviews/scheduling/{interview_id}")
def scheduling_info(interview_id: str, t: str = "", token: str = ""):
    """What the candidate's slot picker needs: the interview context, the current
    booking (if any), and the available slots from the interviewer's calendar."""
    claims = _scheduling_claims(interview_id, token or t)
    tenant = claims["tenant_id"]
    intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant, "interview_id", interview_id))
    if not intv:
        raise HTTPException(status_code=404, detail="Interview not found")
    job = jobs_mod.get_job(tenant, intv.get("job_id")) or {}
    sl = scheduling_mod.available_slots(tenant, intv)
    panel = sl.get("interviewers") or [scheduling_mod.interviewer_for(tenant, intv, job)]
    return {
        "interview_id": interview_id,
        "status": intv.get("status"),
        "role_title": job.get("title"),
        "candidate_name": intv.get("candidate_name"),
        "interviewer_name": scheduling_mod.panel_label(panel),
        "interviewers": [p["name"] for p in panel if p.get("name")],
        "minutes": int(intv.get("minutes") or config.TEAMS_DEFAULT_MINUTES),
        "scheduled_at": intv.get("scheduled_at"),
        "join_url": intv.get("join_url"),
        "slots": sl["slots"],
    }


@router.post("/public/scheduling/{interview_id}/book")
@router.post("/interviews/scheduling/{interview_id}/book")
def scheduling_book(interview_id: str, body: dict):
    claims = _scheduling_claims(interview_id, (body or {}).get("token"))
    start = (body or {}).get("start_time") or (body or {}).get("start")
    if not start:
        raise HTTPException(status_code=400, detail="Please pick a slot first.")
    try:
        return scheduling_mod.book(claims["tenant_id"], interview_id, start, by="candidate")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/public/scheduling/{interview_id}/reschedule")
@router.post("/interviews/scheduling/{interview_id}/reschedule")
def scheduling_reschedule(interview_id: str, body: dict):
    claims = _scheduling_claims(interview_id, (body or {}).get("token"))
    start = (body or {}).get("start_time") or (body or {}).get("start")
    if not start:
        raise HTTPException(status_code=400, detail="Please pick a new slot first.")
    try:
        return scheduling_mod.reschedule(claims["tenant_id"], interview_id, start, by="candidate")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/interviews/teams/{interview_id}/transcript")
def ingest_teams_transcript(interview_id: str, body: dict,
                            me: dict = Depends(auth.current_staff),
                            x_tenant_id: str | None = Header(default=None)):
    """Deliver a Teams meeting transcript. This is both the local test entrypoint
    and where a Microsoft Graph change-notification webhook would post in
    production. Marks the interview TRANSCRIBED so the Interview Agent evaluates
    it on its next tick."""
    tenant = current_tenant(me, x_tenant_id)
    intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant, "interview_id", interview_id))
    if not intv or intv.get("mode") != "TEAMS":
        raise HTTPException(status_code=404, detail="Teams interview not found")
    transcript = (body.get("transcript") or "").strip()
    if not transcript:
        raise HTTPException(status_code=400, detail="transcript is required")
    db.update(config.T_INTERVIEWS,
              {"tenant_id": tenant, "interview_id": interview_id},
              "SET transcript = :t, teams_status = :s",
              {":t": transcript, ":s": "TRANSCRIBED"})
    return {"ok": True, "teams_status": "TRANSCRIBED"}


@router.get("/interviews/teams")
def list_teams_interviews(me: dict = Depends(auth.current_staff),
                          x_tenant_id: str | None = Header(default=None)):
    return {"interviews": interview_pipeline.teams_interviews(current_tenant(me, x_tenant_id))}
