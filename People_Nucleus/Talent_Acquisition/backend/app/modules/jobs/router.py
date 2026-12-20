"""
Jobs routes.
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
from app.modules.talent_acquisition import moxiv as moxiv_mod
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
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from fastapi import APIRouter
from app.core.deps import (
    audit, rate_limit, is_staff, current_tenant, own_key, own_interview,
    norm_cnic, log, DEV_TENANT, DEV_CNICS, _sqs,
)

router = APIRouter()


# ═══ Candidate: browse open jobs + sign in with any CNIC ═══════════════════
@router.get("/public/jobs")
def public_jobs(tenant_id: str = DEV_TENANT):
    """Public job board for the careers website: every OPEN role. Each item's
    `job_id` feeds GET /public/jobs/{job_id} for the full detail, and `apply_url`
    is the candidate application page."""
    # Public listing: only tenants that publish a careers site (OWASP A01).
    if tenant_id not in config.PUBLIC_TENANTS:
        raise HTTPException(status_code=404, detail="Not found")
    jobs_list = jobs_mod.list_jobs(tenant_id)
    base = (config.PUBLIC_APP_BASE_URL or "").rstrip("/")
    # tenant_id is an internal identifier — never exposed on the public board (VAPT-007).
    return [{"job_id": j["job_id"], "title": j.get("title"),
             "department": j.get("department"),
             "technical_domain": j.get("technical_domain"),
             "experience_level": j.get("experience_level"),
             "grade_level": j.get("grade_level"),
             "location": j.get("location"),
             "last_date_to_apply": j.get("last_date_to_apply"),
             "required_skills": j.get("required_skills", []),
             "key_responsibilities": j.get("key_responsibilities", []),
             "benefits": j.get("benefits", ""),
             "description": j.get("description", ""),
             "detail_url": f"/public/jobs/{j['job_id']}",
             "apply_url": f"{base}/apply/{j['job_id']}" if base else None}
            for j in jobs_list if j.get("status", "OPEN") == "OPEN"]


def _sync_moxiv_role(tenant: str, job: dict) -> None:
    """Mirror a job into Moxiv as an interview role.

    A job's required_skills become the interview's scoring rubric, so the role
    is kept in step as the job changes, and deactivated rather than deleted
    when the job closes — past reports keep their own copy, but the mapping is
    worth preserving. Failures are swallowed inside sync_role: a job must open
    and save whether or not the interview system is reachable.
    """
    if not job or not job.get("job_id"):
        return
    active = str(job.get("status") or "OPEN").upper() not in ("CLOSED", "ARCHIVED", "FILLED")
    moxiv_mod.sync_role(tenant, job, active=active)


@router.post("/jobs")
def create_job(body: dict, me: dict = Depends(auth.current_staff),
               x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    try:
        job = jobs_mod.create_job(tenant, body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    _sync_moxiv_role(tenant, job)
    return job


@router.put("/jobs/{job_id}")
def update_job(job_id: str, body: dict, me: dict = Depends(auth.current_staff),
               x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    try:
        job = jobs_mod.update_job(tenant, job_id, body)
    except ValueError as exc:
        raise HTTPException(status_code=404 if "not found" in str(exc).lower() else 400,
                            detail=str(exc))
    _sync_moxiv_role(tenant, job)
    return job


@router.delete("/jobs/{job_id}")
def delete_job(job_id: str, me: dict = Depends(auth.current_super_admin),
               x_tenant_id: str | None = Header(default=None)):
    """Permanently delete a job (Admin-only). Refuses if the job has applicants —
    close it instead so their records are kept."""
    tenant = current_tenant(me, x_tenant_id)
    existing = jobs_mod.get_job(tenant, job_id)
    try:
        res = jobs_mod.delete_job(tenant, job_id)
    except ValueError as exc:
        msg = str(exc)
        raise HTTPException(status_code=404 if "not found" in msg.lower() else 409,
                            detail=msg)
    # Best-effort: deactivate the mirrored Moxiv role so it doesn't linger.
    if existing:
        try:
            _sync_moxiv_role(tenant, {**existing, "status": "CLOSED"})
        except Exception:  # noqa: BLE001
            pass
    return res


@router.get("/jobs")
def list_jobs(me: dict = Depends(auth.current_staff),
              x_tenant_id: str | None = Header(default=None)):
    return jobs_mod.list_jobs(current_tenant(me, x_tenant_id))


@router.get("/jobs/{job_id}")
def get_job(job_id: str, me: dict = Depends(auth.current_staff),
            x_tenant_id: str | None = Header(default=None)):
    tenant = current_tenant(me, x_tenant_id)
    job = jobs_mod.get_job(tenant, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    # the detail view always needs the rubric alongside the posting
    job["competencies"] = jobs_mod.list_competencies(tenant, job_id)
    # Honest publication status (Published / Draft / Publication failed / …),
    # computed by the same rule the LinkedIn feed uses, so the UI can never show
    # a draft or failed posting as published.
    from app.modules.talent_acquisition import linkedin_feed
    pub = linkedin_feed.publication_status(job)
    if pub.get("live"):
        crawl = linkedin_feed.last_crawl(tenant)
        if crawl.get("at"):
            pub["linkedin_last_crawl"] = crawl["at"]
    job["publication"] = pub
    return job


@router.get("/jobs/{job_id}/competencies")
def get_competencies(job_id: str, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    """
    The competency framework for a job.

    Only PUT existed, so the framework could be written but never read back —
    the competencies screen had no way to show what was already configured, and
    every visit looked like an empty framework.
    """
    return jobs_mod.list_competencies(current_tenant(me, x_tenant_id), job_id)


@router.put("/jobs/{job_id}/competencies")
def set_competencies(job_id: str, body: dict, me: dict = Depends(auth.current_staff),
                     x_tenant_id: str | None = Header(default=None)):
    return jobs_mod.set_competencies(current_tenant(me, x_tenant_id), job_id, body.get("competencies", []))


@router.post("/jobs/{job_id}/invite")
def invite(job_id: str, body: dict, me: dict = Depends(auth.current_staff),
           x_tenant_id: str | None = Header(default=None)):
    return jobs_mod.invite_candidate(current_tenant(me, x_tenant_id), job_id,
                                     body["email"], body.get("name", ""))


@router.get("/jobs/{job_id}/rankings")
def rankings(job_id: str, me: dict = Depends(auth.current_staff),
             x_tenant_id: str | None = Header(default=None)):
    return ranking_mod.leaderboard(current_tenant(me, x_tenant_id), job_id)


# ═══ Staff: pipeline + automation ══════════════════════════════════════════
@router.get("/jobs/{job_id}/pipeline")
def get_pipeline(job_id: str, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    return pipeline_mod.get_pipeline(current_tenant(me, x_tenant_id), job_id)


@router.put("/jobs/{job_id}/pipeline")
def set_pipeline(job_id: str, body: dict, me: dict = Depends(auth.current_staff),
                 x_tenant_id: str | None = Header(default=None)):
    return pipeline_mod.set_pipeline(current_tenant(me, x_tenant_id), job_id,
                                     body.get("stages"), body.get("automation_rules"))
