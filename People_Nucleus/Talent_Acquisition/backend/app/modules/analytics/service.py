"""
Analytics dashboards (tenant-scoped). Computes funnel, drop-off, outcome, and
score-distribution aggregates directly from DynamoDB — fine at current volume.
At scale, swap these for Athena queries over the S3 data lake (same shapes).
"""
from app.core import config
from app.db import facade as db
from app.core.utils import from_dynamo


def _candidates(tenant_id):
    return [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant_id)]


def _results(tenant_id):
    return [from_dynamo(r) for r in db.tenant_query(config.T_RESULTS, tenant_id)]


def dashboard(tenant_id):
    cands = _candidates(tenant_id)
    results = _results(tenant_id)
    recs = {}
    for r in results:
        recs[r.get("recommendation")] = recs.get(r.get("recommendation"), 0) + 1
    scores = [r.get("overall_score", 0) for r in results]
    return {
        "total_candidates": len(cands),
        "interviews_completed": len(results),
        "avg_score": round(sum(scores) / len(scores), 1) if scores else 0,
        "recommendation_breakdown": recs,
    }


def funnel(tenant_id):
    cands = _candidates(tenant_id)
    stages = {}
    for c in cands:
        s = c.get("stage", "Application")
        stages[s] = stages.get(s, 0) + 1
    return {"stages": stages}


def dropoff(tenant_id):
    cands = _candidates(tenant_id)
    invited = sum(1 for c in cands if c.get("status") in {"INVITED", "STARTED"})
    started = sum(1 for c in cands if c.get("status") == "STARTED")
    completed = len(_results(tenant_id))
    return {"invited": len(cands), "started": started + completed,
            "completed": completed,
            "drop_after_invite": max(0, len(cands) - (started + completed))}


def outcomes(tenant_id):
    results = _results(tenant_id)
    hires = sum(1 for r in results if r.get("recommendation") in {"STRONG_HIRE", "SHORTLIST"})
    return {
        "shortlist_or_hire": hires,
        "reject": sum(1 for r in results if r.get("recommendation") == "REJECT"),
        "review": sum(1 for r in results if r.get("recommendation") == "REVIEW"),
        "quality_of_hire_proxy": round(hires / len(results) * 100, 1) if results else 0,
    }


def score_distribution(tenant_id):
    buckets = {"0-49": 0, "50-64": 0, "65-74": 0, "75-84": 0, "85-100": 0}
    for r in _results(tenant_id):
        s = r.get("overall_score", 0)
        key = ("0-49" if s < 50 else "50-64" if s < 65 else "65-74" if s < 75
               else "75-84" if s < 85 else "85-100")
        buckets[key] += 1
    return buckets
