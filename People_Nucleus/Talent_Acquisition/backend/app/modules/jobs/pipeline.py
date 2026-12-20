"""
Hiring pipeline + automation rules engine (tenant-scoped, per job).

Pipeline = ordered stages. Automation rules evaluate a candidate's result and
auto-advance / shortlist / reject / notify. Rules run in the worker after
evaluation and on manual stage changes.
"""
import logging

from app.core import config
from app.db import facade as db
from app.modules.candidates import service as crm
from app.core.utils import now_iso, from_dynamo, to_dynamo

log = logging.getLogger("moxiv.pipeline")

DEFAULT_STAGES = ["Application", "AI Interview", "Technical Review",
                  "HR Interview", "Offer", "Joining"]


def get_pipeline(tenant_id, job_id):
    p = from_dynamo(db.tenant_get(config.T_PIPELINES, tenant_id, "job_id", job_id))
    if not p:
        p = {"tenant_id": tenant_id, "job_id": job_id,
             "stages": DEFAULT_STAGES, "automation_rules": []}
    return p


def set_pipeline(tenant_id, job_id, stages, rules):
    item = {"tenant_id": tenant_id, "job_id": job_id,
            "stages": stages or DEFAULT_STAGES, "automation_rules": rules or [],
            "updated_at": now_iso()}
    db.put(config.T_PIPELINES, to_dynamo(item))
    return from_dynamo(item)


def advance(tenant_id, candidate_id, to_stage):
    return crm.update_candidate(tenant_id, candidate_id, {"stage": to_stage})


def run_automation(tenant_id, job_id, candidate_id, result: dict):
    """
    Evaluate rules against a completed interview result. Rule shape:
      {"when": {"score_gte": 80}, "then": {"action": "shortlist"}}
      {"when": {"score_lt": 45}, "then": {"action": "reject"}}
      {"when": {"recommendation": "STRONG_HIRE"}, "then": {"action": "advance", "stage": "Technical Review"}}
    Actions: shortlist | reject | advance | notify.
    """
    pipeline = get_pipeline(tenant_id, job_id)
    score = result.get("overall_score", 0)
    rec = result.get("recommendation")
    fired = []

    for rule in pipeline.get("automation_rules", []):
        when = rule.get("when", {})
        ok = True
        if "score_gte" in when and not score >= when["score_gte"]:
            ok = False
        if "score_lt" in when and not score < when["score_lt"]:
            ok = False
        if "recommendation" in when and rec != when["recommendation"]:
            ok = False
        if not ok:
            continue

        then = rule.get("then", {})
        action = then.get("action")
        if action == "shortlist":
            crm.update_candidate(tenant_id, candidate_id, {"status": "SHORTLISTED"})
        elif action == "reject":
            crm.update_candidate(tenant_id, candidate_id, {"status": "REJECTED"})
        elif action == "advance":
            advance(tenant_id, candidate_id, then.get("stage", "Technical Review"))
        elif action == "notify":
            try:
                crm.message(tenant_id, candidate_id, then.get("channel", "email"),
                            then.get("body", "There is an update on your application."))
            except Exception as exc:  # noqa: BLE001
                log.warning("notify rule failed: %s", exc)
        fired.append(action)
    return fired
