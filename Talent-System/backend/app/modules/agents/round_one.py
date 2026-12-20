"""
Round-One Ranking Agent.

The gate between the human interview and the cultural assessment. Everyone
shortlisted sits round one; only its strongest performers are worth spending a
Culture Quotient assessment on, so this ranks the scored interviews per job and
promotes the top slice.

Three decisions worth stating, because each one is a judgement rather than a
detail:

Ranked within the job, not across the company. A 72 for a niche engineering
role and a 72 for a sales role are not the same 72 — the rubric came from the
job. Pooling them would let one busy requisition crowd out another's best
candidate.

Only people who actually sat it. A candidate who no-showed, or whose transcript
never arrived, is not a low scorer — they are unmeasured. Ranking them as zero
would quietly reject them for a Teams failure, so they are left in round one for
a recruiter to chase.

A pool floor. "Top 10%" of three people is "whoever went first". Below
INTERVIEW1_MIN_POOL the job waits until enough interviews have been scored to
make ranking mean anything.
"""
import math
import logging

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, to_dynamo, from_dynamo
from app.modules.talent_acquisition import pipeline
from app.modules.agents.base import BaseAgent

log = logging.getLogger("moxiv.agents.round_one")

# Who counts in the ranking, and who a run may actually move.
RANKED_STAGES = {"INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2"}
PROMOTABLE = "INTERVIEW_1"


def _patch(tenant: str, cid: str, patch: dict) -> None:
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
    db.update(config.T_CANDIDATES, {"tenant_id": tenant, "candidate_id": cid},
              expr, {f":{k}": to_dynamo(v) for k, v in patch.items()},
              names={f"#{k}": k for k in patch})


def round_one_score(tenant: str, cid: str) -> float | None:
    """The candidate's scored round-one interview, or None if they have none.

    None is the important case: it means unmeasured, not weak.
    """
    best = None
    for intv in (from_dynamo(x) for x in db.tenant_query(config.T_INTERVIEWS, tenant)):
        if intv.get("candidate_id") != cid or intv.get("mode") != "TEAMS":
            continue
        res = from_dynamo(db.tenant_get(config.T_RESULTS, tenant,
                                        "interview_id", intv["interview_id"]))
        score = (res or {}).get("overall_score")
        if isinstance(score, (int, float)):
            best = max(best, float(score)) if best is not None else float(score)
    return best


def _invite_to_culture_quotient(tenant: str, cid: str, cand: dict,
                                by: str) -> str:
    """Enrol and email the cultural assessment. Best-effort: the promotion has
    already happened, and a CQ outage must not undo it — a recruiter can
    re-send from the Culture Fit tab."""
    if not getattr(config, "CQ_AUTO_INVITE_AFTER_ROUND_ONE", True):
        return "disabled"
    if cand.get("cq_status"):
        return "already_invited"
    if "@" not in (cand.get("email") or ""):
        return "no_email"
    try:
        from app.modules.talent_acquisition import culture_quotient as cq
        res = cq.schedule(tenant, cid, None, role=cand.get("job_title", ""), by=by)
        return str(res.get("email_status") or "SENT")
    except Exception as exc:  # noqa: BLE001
        log.warning("CQ invite after round one failed for %s: %s", cid, exc)
        return f"failed: {str(exc)[:80]}"


def run_for_job(tenant: str, job_id: str, pct: float | None = None,
                min_pool: int | None = None, by: str = "Round-One Agent",
                log_fn=None) -> dict:
    """Promote the top pct% of one job's scored round-one interviews to the
    cultural assessment. Idempotent: anyone already past round one is skipped."""
    pct = float(pct if pct is not None else config.INTERVIEW1_TOP_PERCENT)
    min_pool = int(min_pool if min_pool is not None else config.INTERVIEW1_MIN_POOL)
    # Retired: round one is now the Moxiv AI interview, and its own result moves
    # a candidate to Culture Quotient (talent_acquisition/flow.py). Ranking
    # human round-one interviews here as well would move people twice.
    return {"job_id": job_id, "pool": 0, "top_n": 0, "promoted": 0,
            "top_percent": pct, "advanced": [], "retired": True}

    cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
    scored = []
    for c in cands:
        if c.get("job_id") != job_id:
            continue
        # Everyone who sat round one counts toward the ranking, including those
        # already advanced. Counting only who is left behind would shrink the
        # pool each pass and let a new "top 10%" through every time.
        if pipeline.derive_stage(c) not in RANKED_STAGES:
            continue
        s = round_one_score(tenant, c["candidate_id"])
        if s is None:
            continue  # sat nothing, or no transcript yet — unmeasured, not weak
        scored.append((s, c))

    result = {"job_id": job_id, "pool": len(scored), "top_n": 0,
              "promoted": 0, "top_percent": pct, "advanced": []}
    if len(scored) < min_pool:
        return result

    scored.sort(key=lambda pair: pair[0], reverse=True)
    n_top = max(1, math.ceil(len(scored) * pct / 100.0))
    result["top_n"] = n_top

    for rank, (score, c) in enumerate(scored[:n_top], start=1):
        cid = c["candidate_id"]
        fresh = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant,
                                          "candidate_id", cid))
        if not fresh or pipeline.derive_stage(fresh) != "INTERVIEW_1":
            continue  # a recruiter or an earlier run already moved them
        pipeline.move(tenant, cid, "CULTURE_QUOTIENT", by=by)
        _patch(tenant, cid, {
            "round1_score": score,
            "round1_rank": rank,
            "round1_pool_size": len(scored),
            "round1_top_percent": pct,
            "round1_passed_at": now_iso(),
            "advanced_by_agent": True,
        })
        invite = _invite_to_culture_quotient(tenant, cid, fresh, by=by)
        result["promoted"] += 1
        result["advanced"].append({"candidate_id": cid, "name": c.get("name") or cid,
                                   "score": score, "rank": rank, "cq_invite": invite})
        if log_fn:
            try:
                log_fn(c.get("name") or cid, rank, len(scored), score, pct, c, invite)
            except Exception:  # noqa: BLE001 — logging must never break the run
                pass
    return result


class RoundOneAgent(BaseAgent):
    kind = "round_one"

    def tick(self) -> dict:
        tenant = self.tenant_id
        cfg = self.config
        pct = float(cfg.get("top_percent", config.INTERVIEW1_TOP_PERCENT))
        min_pool = int(cfg.get("min_pool", config.INTERVIEW1_MIN_POOL))
        summary = {"jobs_processed": 0, "advanced": 0, "actions": 0}

        jobs = {j["job_id"]: j for j in
                (from_dynamo(x) for x in db.tenant_query(config.T_JOBS, tenant))}
        cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
        job_ids = {c.get("job_id") for c in cands
                   if c.get("job_id") and pipeline.derive_stage(c) == PROMOTABLE}

        for jid in job_ids:
            title = (jobs.get(jid) or {}).get("title", "role")

            def _log(name, rank, pool, score, pctv, c, invite, _title=title):
                self.log("advanced",
                         f"{name} placed #{rank} of {pool} in round one for {_title} "
                         f"({score:.0f}) — through to the Culture Quotient assessment"
                         + (f"; invite {invite}." if invite else "."),
                         level="success",
                         entity={"type": "candidate", "id": c.get("candidate_id"),
                                 "label": name})

            try:
                r = run_for_job(tenant, jid, pct=pct, min_pool=min_pool,
                                by=self.agent_id, log_fn=_log)
            except Exception as exc:  # noqa: BLE001
                log.exception("round-one ranking failed for job %s", jid)
                self.log("error", f"Round-one ranking failed for {title}: {exc}",
                         level="error")
                summary["actions"] += 1
                continue

            summary["jobs_processed"] += 1
            if r["promoted"]:
                summary["advanced"] += r["promoted"]
                summary["actions"] += r["promoted"]
        return summary
