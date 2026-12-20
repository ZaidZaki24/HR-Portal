"""
Relative (comparative) evaluation. After each completed interview, recompute the
per-role leaderboard: overall rank + percentile + per-competency ranks. Runs in
the worker so the live interview stays fast.
"""
from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, to_dynamo, from_dynamo


def recompute(tenant_id: str, job_id: str):
    """Rebuild Rankings for one (tenant, job) from all its InterviewResults."""
    results = db.query_index(config.T_RESULTS, "job-index", "job_id", job_id)
    results = [from_dynamo(r) for r in results if r.get("tenant_id") == tenant_id]
    if not results:
        return []

    ranked = sorted(results, key=lambda r: r.get("overall_score", 0), reverse=True)
    n = len(ranked)

    # Per-competency ordering.
    comp_ids = set()
    for r in ranked:
        comp_ids.update((r.get("competency_scores") or {}).keys())
    comp_rank = {}
    for cid in comp_ids:
        order = sorted(
            ranked,
            key=lambda r: (r.get("competency_scores", {}).get(cid, {}) or {}).get("score", 0),
            reverse=True,
        )
        for i, r in enumerate(order, start=1):
            comp_rank.setdefault(r["interview_id"], {})[cid] = i

    pk = f"{tenant_id}#{job_id}"
    rows = []
    for i, r in enumerate(ranked, start=1):
        # percentile = share of the pool this candidate scored at or above.
        percentile = round((n - i) / n * 100, 1) if n > 1 else 100.0
        row = {
            "pk": pk,
            "candidate_id": r["candidate_id"],
            "tenant_id": tenant_id,
            "job_id": job_id,
            "interview_id": r["interview_id"],
            "overall_score": r.get("overall_score", 0),
            "overall_rank": i,
            "pool_size": n,
            "percentile": percentile,
            "competency_ranks": comp_rank.get(r["interview_id"], {}),
            "recommendation": r.get("recommendation"),
            "updated_at": now_iso(),
        }
        db.put(config.T_RANKINGS, to_dynamo(row))
        rows.append(row)
    return rows


def leaderboard(tenant_id: str, job_id: str) -> list[dict]:
    pk = f"{tenant_id}#{job_id}"
    rows = [from_dynamo(x) for x in db.partition_query(config.T_RANKINGS, pk)]
    return sorted(rows, key=lambda r: r.get("overall_rank", 9999))
