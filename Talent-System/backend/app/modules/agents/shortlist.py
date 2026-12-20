"""
Shortlisting Agent + per-job helpers.

After the Screening Agent has scored applicants and placed the eligible ones on
the Longlist, this promotes the TOP N% (by ATS fit score) of a job's screened
pool into the Shortlist stage — so the strongest candidates surface without a
recruiter hand-picking them.

Population per job = candidates on the Longlist or Shortlist (screened, eligible,
not rejected, pre-interview). The top ceil(N% × pool) by fit score belong on the
Shortlist; any of those still on the Longlist are moved up. Idempotent: re-runs
promote nothing new. Reversible: `undo_for_job` sends the Shortlist back to the
Longlist so the same job can be re-tested.

`run_for_job` / `undo_for_job` are used by BOTH the autonomous agent tick and the
manual "Run Shortlisting Agent" / "Undo" buttons on the pipeline board.
"""
import math
import logging
from collections import defaultdict

from app.core import config
from app.db import facade as db
from app.modules.talent_acquisition import pipeline
from app.modules.agents.base import BaseAgent
from app.core.utils import now_iso, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.agents.shortlist")

# The ranked pool is every screened candidate who has not been rejected —
# INCLUDING those already promoted. That matters: candidates now leave the
# Longlist the moment they are shortlisted (they go straight into round one),
# so counting only who is left would shrink the denominator on every tick and
# promote a fresh "top 10%" of the remainder each time, until everybody had
# been shortlisted. The pool is the population that was screened, not the
# leftovers.
POOL_STAGES = {"LONGLIST", "SHORTLIST", "INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2"}
# Only candidates sitting here can be promoted by a run.
PROMOTABLE = "LONGLIST"


def _patch(tenant: str, cid: str, patch: dict) -> None:
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
    db.update(config.T_CANDIDATES,
              {"tenant_id": tenant, "candidate_id": cid},
              expr,
              {f":{k}": to_dynamo(v) for k, v in patch.items()},
              names={f"#{k}": k for k in patch})


def _book_round_one(tenant: str, cid: str, cand: dict,
                    by: str = "Shortlist Agent") -> str:
    """Book the human interview the moment a candidate is shortlisted.

    Round one comes first in this pipeline: the panel conversation is the
    cheaper filter, and only its top performers are worth spending a cultural
    assessment on (see the Round-One Agent).

    Best-effort by design: the shortlisting has already happened and is the
    decision that matters. A Graph or mail outage must not roll that back or
    stop the rest of the pool being promoted — the recruiter can book by hand
    from the candidate, and the interview record says what went wrong.
    """
    if not getattr(config, "AUTO_SCHEDULE_ROUND_ONE", True):
        return "disabled"
    email = cand.get("email") or cand.get("account_email") or ""
    if "@" not in email:
        return "no_email"
    try:
        from app.modules.interviews import scheduling as scheduling_mod
        fresh = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant,
                                          "candidate_id", cid)) or cand
        # Candidate self-schedules: raise an AWAITING_SCHEDULE interview and email
        # the slot-picker link (slots come from the line manager's calendar). The
        # time + Teams calendar event are created when the candidate picks a slot.
        res = scheduling_mod.request_scheduling(tenant, fresh, round_no=1, by=by)
        _patch(tenant, cid, {
            "pipeline_stage": "INTERVIEW_1",
            "round1_interview_id": res["interview_id"],
            "round1_status": "AWAITING_SCHEDULE",
            "round1_scheduling_sent_at": now_iso(),
        })
        return "SCHEDULE_SENT"
    except Exception as exc:  # noqa: BLE001
        log.warning("round-one scheduling request failed for %s: %s", cid, exc)
        return f"failed: {str(exc)[:80]}"


def run_for_job(tenant: str, job_id: str, pct: float | None = None,
                min_pool: int | None = None, by: str = "Shortlist Agent",
                log_fn=None) -> dict:
    """Promote the top pct% (by ATS fit) of one job's screened pool from Longlist
    to Shortlist. Returns a summary. `log_fn(name, rank, pool, score, pct, cand)`
    is called for each promotion (used to write the agent activity feed)."""
    pct = float(pct if pct is not None else config.SHORTLIST_TOP_PERCENT)
    min_pool = int(min_pool if min_pool is not None else config.SHORTLIST_MIN_POOL)

    cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
    pool = [c for c in cands
            if c.get("job_id") == job_id and c.get("screening_score") is not None
            and pipeline.derive_stage(c) in POOL_STAGES]

    result = {"job_id": job_id, "pool": len(pool), "top_n": 0,
              "shortlisted": 0, "top_percent": pct, "promoted": []}
    if len(pool) < min_pool:
        return result

    pool.sort(key=lambda c: float(c.get("screening_score") or 0), reverse=True)
    n_top = max(1, math.ceil(len(pool) * pct / 100.0))
    result["top_n"] = n_top

    for rank, c in enumerate(pool[:n_top], start=1):
        if pipeline.derive_stage(c) != "LONGLIST":
            continue  # already on the Shortlist (or beyond) — nothing to do
        cid = c["candidate_id"]
        fresh = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant, "candidate_id", cid))
        if not fresh or pipeline.derive_stage(fresh) != "LONGLIST":
            continue  # guard: a recruiter or a prior run already moved it
        pipeline.move(tenant, cid, "SHORTLIST", by=by)
        _patch(tenant, cid, {
            "shortlisted_by_agent": True, "shortlist_rank": rank,
            "shortlist_pool_size": len(pool), "shortlist_top_percent": pct,
            "shortlisted_at": now_iso(),
        })
        name = c.get("name") or cid
        score = float(c.get("screening_score") or 0)
        # On to the role's first assessment: the AI interview (L1/L2/associate/
        # contract/intern) or Culture Quotient (L3–L7). See talent_acquisition/flow.py.
        from app.modules.talent_acquisition import flow
        nxt = flow.after_shortlist(tenant, cid, by=by)
        result["shortlisted"] += 1
        result["promoted"].append({"candidate_id": cid, "name": name,
                                   "score": score, "rank": rank,
                                   "next_stage": nxt.get("to"), "track": nxt.get("track"),
                                   "started": nxt.get("started")})
        if log_fn:
            try:
                log_fn(name, rank, len(pool), score, pct, c)
            except Exception:  # noqa: BLE001 — logging must never break the run
                pass
    return result


def undo_for_job(tenant: str, job_id: str, by: str = "recruiter") -> dict:
    """Reverse shortlisting: move every candidate currently on the Shortlist for
    this job back to the Longlist, so the job can be re-tested. Stages beyond
    Shortlist (Culture Quotient, interviews) are left untouched."""
    cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
    reverted = []
    for c in cands:
        if c.get("job_id") == job_id and pipeline.derive_stage(c) == "SHORTLIST":
            cid = c["candidate_id"]
            pipeline.move(tenant, cid, "LONGLIST", by=by)
            _patch(tenant, cid, {"shortlisted_by_agent": False})
            reverted.append(c.get("name") or cid)
    return {"job_id": job_id, "reverted": len(reverted), "names": reverted}


class ShortlistAgent(BaseAgent):
    kind = "shortlist"

    def tick(self) -> dict:
        tenant = self.tenant_id
        cfg = self.config
        pct = float(cfg.get("top_percent", config.SHORTLIST_TOP_PERCENT))
        min_pool = int(cfg.get("min_pool", config.SHORTLIST_MIN_POOL))

        summary = {"jobs_processed": 0, "shortlisted": 0, "actions": 0}

        jobs = {j["job_id"]: j for j in
                (from_dynamo(x) for x in db.tenant_query(config.T_JOBS, tenant))}
        cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
        job_ids = {c.get("job_id") for c in cands
                   if c.get("job_id") and c.get("screening_score") is not None
                   and pipeline.derive_stage(c) in POOL_STAGES}

        for jid in job_ids:
            title = (jobs.get(jid) or {}).get("title", "role")

            def _log(name, rank, pool, score, pctv, c, _title=title):
                self.log(
                    "shortlisted",
                    f"Auto-shortlisted {name} for {_title} — rank #{rank} of {pool} "
                    f"by ATS fit ({score:.0f}/100), top {pctv:.0f}%.",
                    level="success",
                    entity={"type": "candidate", "id": c.get("candidate_id"), "label": name},
                    meta={"rank": rank, "pool": pool, "score": score,
                          "job": _title, "top_percent": pctv})

            r = run_for_job(tenant, jid, pct, min_pool, by="Shortlist Agent", log_fn=_log)
            if r["shortlisted"]:
                summary["jobs_processed"] += 1
                summary["shortlisted"] += r["shortlisted"]
                summary["actions"] += r["shortlisted"]

        if summary["actions"] == 0:
            log.debug("shortlist agent tick: nothing to promote")
        return summary
