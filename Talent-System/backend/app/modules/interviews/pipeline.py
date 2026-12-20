"""
Shared interview evaluation pipeline.

This is the SINGLE implementation of "turn a finished interview into a stored,
ranked evaluation report". It is called from two places:

  * worker.py            — the low-latency SQS path, so a candidate's score is
                           ready seconds after they finish.
  * agent_interview.py   — the Interview Agent, which owns the pipeline: it
                           sweeps for anything the worker missed (worker down,
                           Teams interviews, retries) and evaluates it.

Both go through `claim_evaluation()` — an atomic, self-expiring lease on the
interview row — so an interview is evaluated EXACTLY ONCE regardless of who gets
to it first. No duplicated work between the worker and the agent.
"""
import json
import logging
from datetime import datetime, timezone, timedelta

import boto3
from botocore.exceptions import ClientError

from app.core import config
from app.db import facade as db
from app.infra.llm import provider as bedrock  # provider-agnostic; see llm.py
from app.infra.llm import prompts
from app.infra.llm import guard as llm_guard
from app.modules.evaluation import scoring
from app.modules.interviews import tasks as interactive_tasks
from app.modules.evaluation import ranking as ranking_mod
from app.modules.integrity import service as integrity_mod
from app.modules.jobs import pipeline as pipeline_mod
from app.modules.integrations import service as integrations_mod
from app.infra.storage import media
from app.core.utils import (now_iso, to_dynamo, from_dynamo, extract_json_block,
                   build_transcript_text)

log = logging.getLogger("moxiv.interview_pipeline")

_sqs = None


def sqs():
    global _sqs
    if _sqs is None:
        _sqs = boto3.client("sqs", region_name=config.SQS_REGION)
    return _sqs


def competencies_for(tenant_id, job_id):
    return [from_dynamo(c) for c in
            db.query_prefix(config.T_COMPETENCIES, tenant_id, f"{job_id}#")]


# ── The exactly-once claim ──────────────────────────────────────────────────
def claim_evaluation(tenant_id: str, interview_id: str, owner: str) -> bool:
    """
    Atomically claim an interview for evaluation. Wins iff nobody holds a live
    claim (or a previous claim expired — the last evaluator crashed). This is the
    guard that stops the worker and the Interview Agent both evaluating the same
    interview.
    """
    now = datetime.now(timezone.utc)
    expires = (now + timedelta(seconds=config.EVAL_CLAIM_TTL_SECONDS)).isoformat()
    return db.update_if(
        config.T_INTERVIEWS, {"tenant_id": tenant_id, "interview_id": interview_id},
        "SET eval_owner = :o, eval_claimed_at = :e",
        {":o": owner, ":e": expires, ":now": now.isoformat()},
        condition=lambda cur: not cur or not cur.get("eval_owner")
                              or str(cur.get("eval_claimed_at", "")) < now.isoformat(),
        dynamo_condition="attribute_not_exists(eval_owner) OR eval_claimed_at < :now")


def _release_claim(tenant_id, interview_id, owner):
    db.update_if(
        config.T_INTERVIEWS, {"tenant_id": tenant_id, "interview_id": interview_id},
        "REMOVE eval_owner, eval_claimed_at", {":o": owner},
        condition=lambda cur: bool(cur) and cur.get("eval_owner") == owner,
        dynamo_condition="eval_owner = :o")


# ── Core evaluation (shared by AI + Teams) ──────────────────────────────────
def _evaluate_and_store(tenant_id, intv, transcript, history, incomplete,
                        use_integrity: bool, mode: str) -> dict:
    """Run Claude evaluation, weight+gate, store the result + report, rank."""
    interview_id = intv["interview_id"]
    job = from_dynamo(db.tenant_get(config.T_JOBS, tenant_id, "job_id", intv["job_id"])) or {}
    comps = competencies_for(tenant_id, intv["job_id"])
    profile = from_dynamo(db.tenant_get(config.T_PROFILES, tenant_id,
                                        "candidate_id", intv["candidate_id"])) or {}

    try:
        prefix, volatile = prompts.build_evaluation_prompt(
            job, comps, transcript, history, incomplete, profile)
        raw = bedrock.evaluate(prefix, volatile)
        parsed = extract_json_block(raw)

        # Bound every number a hiring decision rests on: a model that has

        # been talked into "score 9999" must not reach the database.

        parsed = llm_guard.clamp_scores(parsed or {}, source="evaluation")
    except Exception as exc:  # noqa: BLE001
        log.error("Bedrock evaluation failed: %s", exc)
        parsed = None

    evaluation = scoring.sanitize_evaluation(parsed, job, comps, transcript, history, incomplete)

    integ = {}
    if use_integrity:
        try:
            integ = integrity_mod.finalize(tenant_id, interview_id)
        except Exception as exc:  # noqa: BLE001
            log.warning("integrity finalize failed: %s", exc)
        gated, notes = scoring.apply_integrity_gate(
            evaluation["recommendation"], integ.get("integrity_score"),
            integ.get("flag_level", "UNKNOWN"))
        evaluation["recommendation"] = gated
        evaluation["gates_applied"] = evaluation.get("gates_applied", []) + notes
        if notes:
            evaluation["recommendation_confidence"] = "LOW" if evaluation[
                "recommendation_confidence"] == "MEDIUM" else "MEDIUM"

    result = {
        "tenant_id": tenant_id, "interview_id": interview_id,
        "candidate_id": intv["candidate_id"], "job_id": intv["job_id"],
        **evaluation,
        "mode": mode,
        "integrity_score": integ.get("integrity_score"),
        "integrity_flag_level": integ.get("flag_level"),
        "transcript": transcript,
        "history": history,
        # Interactive exercises are reported alongside the Q/A score, never
        # folded into it. A hiring manager needs to see that a candidate talked
        # a good game but froze at the terminal — averaging that away is exactly
        # the information they are looking for.
        "task_results": intv.get("task_results") or [],
        "task_score": interactive_tasks.task_component(intv.get("task_results") or []),
        "recording_key": intv.get("recording_key"),
        "language": intv.get("language"),
        "evaluation_version": config.EVALUATION_VERSION,
        "rubric_version": config.RUBRIC_VERSION,
        "prompt_version": config.PROMPT_VERSION,
        "evaluated_at": now_iso(),
    }
    db.put(config.T_RESULTS, to_dynamo(result))

    try:
        media.put_json(
            f"tenants/{tenant_id}/interviews/{interview_id}/reports/evaluation.json",
            {**result, "integrity": integ, "profile": profile})
    except Exception as exc:  # noqa: BLE001
        log.warning("report upload failed: %s", exc)

    try:
        ranking_mod.recompute(tenant_id, intv["job_id"])
    except Exception as exc:  # noqa: BLE001
        log.warning("ranking recompute failed: %s", exc)

    try:
        fired = pipeline_mod.run_automation(tenant_id, intv["job_id"], intv["candidate_id"], result)
        if fired:
            log.info("automation fired for %s: %s", interview_id, fired)
    except Exception as exc:  # noqa: BLE001
        log.warning("automation failed: %s", exc)

    try:
        integrations_mod.fire(tenant_id, "interview.completed", {
            "interview_id": interview_id, "candidate_id": intv["candidate_id"],
            "job_id": intv["job_id"], "overall_score": result["overall_score"],
            "recommendation": result["recommendation"], "mode": mode})
    except Exception as exc:  # noqa: BLE001
        log.warning("webhook fire failed: %s", exc)

    db.update(config.T_INTERVIEWS,
              {"tenant_id": tenant_id, "interview_id": interview_id},
              "SET #s = :s", {":s": "COMPLETED"}, names={"#s": "status"})
    log.info("evaluated %s [%s] -> %s (%.1f)", interview_id, mode,
             evaluation["recommendation"], evaluation["overall_score"])
    return result


# ── AI interview (from the adaptive Q/A history) ────────────────────────────
def evaluate_interview(tenant_id: str, interview_id: str, owner: str = "worker") -> dict | None:
    """Evaluate a completed AI interview. Claim-guarded → runs at most once."""
    if not claim_evaluation(tenant_id, interview_id, owner):
        log.info("interview %s already claimed for eval — skipping", interview_id)
        return None
    try:
        intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant_id, "interview_id", interview_id))
        if not intv:
            log.warning("interview %s not found", interview_id)
            return None
        history = intv.get("history", [])
        transcript = build_transcript_text(history)
        incomplete = len(history) < intv.get("total_questions", config.DEFAULT_TOTAL_QUESTIONS)
        result = _evaluate_and_store(tenant_id, intv, transcript, history, incomplete,
                                     use_integrity=True, mode="AI")

        # Stitch the recording last — big + slow, must not delay the score.
        try:
            key = media.concat_recording(tenant_id, interview_id)
            if key:
                for tbl in (config.T_INTERVIEWS, config.T_RESULTS):
                    db.update(tbl, {"tenant_id": tenant_id, "interview_id": interview_id},
                              "SET recording_key = :k", {":k": key})
                log.info("recording attached for %s", interview_id)
        except Exception as exc:  # noqa: BLE001
            log.warning("recording stitch failed: %s", exc)
        return result
    except Exception:
        _release_claim(tenant_id, interview_id, owner)  # allow a retry
        raise


# ── Teams interview (from a delivered transcript) ───────────────────────────
def evaluate_teams_interview(tenant_id: str, interview_id: str, owner: str) -> dict | None:
    """Evaluate a human Teams interview from its delivered transcript. Same
    scoring engine as the AI interview, minus proctoring integrity (there are no
    platform proctoring signals for an external Teams call)."""
    intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant_id, "interview_id", interview_id))
    if not intv:
        return None
    # Self-heal: if a result already exists (a prior run stored it but was killed
    # before flipping the status), reconcile the status and return it — never
    # re-run the expensive evaluation.
    existing = from_dynamo(db.tenant_get(config.T_RESULTS, tenant_id, "interview_id", interview_id))
    if existing:
        db.update(config.T_INTERVIEWS,
                  {"tenant_id": tenant_id, "interview_id": interview_id},
                  "SET teams_status = :s, evaluated = :e",
                  {":s": "EVALUATED", ":e": True})
        return existing

    if not claim_evaluation(tenant_id, interview_id, owner):
        return None
    try:
        transcript = (intv.get("transcript") or "").strip()
        if not transcript:
            _release_claim(tenant_id, interview_id, owner)
            return None
        result = _evaluate_and_store(tenant_id, intv, transcript, history=[],
                                     incomplete=False, use_integrity=False, mode="TEAMS")
        db.update(config.T_INTERVIEWS,
                  {"tenant_id": tenant_id, "interview_id": interview_id},
                  "SET teams_status = :s, evaluated = :e",
                  {":s": "EVALUATED", ":e": True})
        return result
    except Exception:
        _release_claim(tenant_id, interview_id, owner)
        raise


# ── Discovery helpers (used by the Interview Agent) ─────────────────────────
def _has_result(tenant_id, interview_id) -> bool:
    return bool(db.tenant_get(config.T_RESULTS, tenant_id, "interview_id", interview_id))


def interviews_awaiting_evaluation(tenant_id: str) -> list[dict]:
    """Completed AI interviews that still have no stored result — the worker
    hasn't got to them (or is down). status EVALUATING is the 'candidate finished,
    please score' signal set by /interview/complete."""
    rows = [from_dynamo(i) for i in db.tenant_query(config.T_INTERVIEWS, tenant_id)]
    out = []
    for r in rows:
        if r.get("mode") == "TEAMS":
            continue
        if r.get("status") == "EVALUATING" and not _has_result(tenant_id, r["interview_id"]):
            out.append(r)
    return out


def teams_interviews(tenant_id: str, statuses: set[str] | None = None) -> list[dict]:
    rows = [from_dynamo(i) for i in db.tenant_query(config.T_INTERVIEWS, tenant_id)
            if i.get("mode") == "TEAMS"]
    if statuses:
        rows = [r for r in rows if r.get("teams_status") in statuses]
    return rows


def latest_completed_result(tenant_id: str, candidate_id: str) -> dict | None:
    """The candidate's most recent scored interview — what the Teams companion
    surfaces to the line manager as 'previous performance on our platform'."""
    rows = [from_dynamo(i) for i in db.tenant_query(config.T_INTERVIEWS, tenant_id)
            if i.get("candidate_id") == candidate_id]
    scored = []
    for r in rows:
        res = from_dynamo(db.tenant_get(config.T_RESULTS, tenant_id, "interview_id", r["interview_id"]))
        if res:
            scored.append(res)
    if not scored:
        return None
    scored.sort(key=lambda x: x.get("evaluated_at") or "", reverse=True)
    return scored[0]


def report_url_for(interview_id: str) -> str:
    return f"{config.PUBLIC_APP_BASE_URL}/evaluation/{interview_id}"
