"""
Hiring flow by grade — which assessments a candidate goes through after the
Shortlist, and what moves them from one to the next.

    AI_FIRST  (L1, L2, Associate, Contract, Intern)
              Shortlist → AI Interview (Moxiv) → Culture Quotient → Panel Interview
    CQ_FIRST  (L3 – L7)
              Shortlist → Culture Quotient → Panel Interview

The track is read from the role's requisition (grade, then work type / title
words). An explicit level wins: "L3" is CQ_FIRST even on a contract. A role
with no recognisable grade takes HIRING_TRACK_DEFAULT (AI_FIRST).

Entering a stage starts its assessment (best-effort — a failure is written on
the candidate as `flow_note`, never undone):
    INTERVIEW_1       schedule the Moxiv AI interview and email the invite
    CULTURE_QUOTIENT  enrol in Culture Quotient and email the invite
Results move people on:
    AI interview PROCEED   →  Culture Quotient      (HOLD stays for a person)
    Culture Quotient PROCEED →  Panel Interview     (HOLD stays for a person)
The panel interview itself is booked by the recruiter.
"""
import logging
import math
import re

from app.core import config
from app.core.utils import from_dynamo, now_iso, to_dynamo
from app.db import facade as db
from app.modules.talent_acquisition import pipeline
from app.modules.talent_acquisition import service as ta

log = logging.getLogger("moxiv.ta.flow")

AI_FIRST = "AI_FIRST"
CQ_FIRST = "CQ_FIRST"
AI_STAGE, CQ_STAGE, PANEL_STAGE = "INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2"
_JUNIOR_WORDS = ("intern", "associate", "contract", "trainee", "graduate")
TRACKS = {
    AI_FIRST: {"label": "Moxiv AI Interview → Culture Quotient → Panel",
               "who": "L1, L2, Associate, Contract and Intern roles"},
    CQ_FIRST: {"label": "MS Teams Interview → Culture Quotient → Panel",
               "who": "L3 to L7 roles"},
}


def track_of(req: dict | None) -> dict:
    """{track, grade, reason} for a requisition (or job) record."""
    req = req or {}
    grade = str(req.get("grade") or "").strip()
    m = re.search(r"\bL\s*-?\s*(\d)\b", grade, re.IGNORECASE)
    if m:
        level = int(m.group(1))
        if level <= 2:
            return {"track": AI_FIRST, "grade": grade, "reason": f"grade {grade}"}
        if level <= 7:
            return {"track": CQ_FIRST, "grade": grade, "reason": f"grade {grade}"}
    text = " ".join(str(req.get(k) or "") for k in
                    ("grade", "worktype", "type_of_headcount", "reason_for_hiring", "job_title", "title")).lower()
    word = next((w for w in _JUNIOR_WORDS if w in text), None)
    if word:
        return {"track": AI_FIRST, "grade": grade, "reason": f"{word} role"}
    default = getattr(config, "HIRING_TRACK_DEFAULT", AI_FIRST)
    return {"track": default, "grade": grade, "reason": "no grade on the requisition"}


def track_for_job(tenant_id: str, job_id: str) -> dict:
    req = next((r for r in ta.list_requisitions(tenant_id) if r.get("job_id") == job_id), None)
    if req is None:  # a job not raised through a requisition: read the job itself
        from app.modules.jobs import service as jobs_mod
        req = jobs_mod.get_job(tenant_id, job_id) or {}
    return track_of(req)


def stages_for(track: str) -> list[dict]:
    """Board columns for a track. Both tracks run an interview at INTERVIEW_1
    (Moxiv for AI_FIRST, MS Teams for CQ_FIRST), so both show every stage."""
    return list(pipeline.STAGES)


def first_assessment(track: str) -> str:
    # Both tracks begin with an interview at INTERVIEW_1; the kind differs
    # (Moxiv vs MS Teams), decided in start_assessment by the role's track.
    return AI_STAGE


def check_move(tenant_id: str, cand: dict, to_stage: str) -> None:
    """Both tracks now have an INTERVIEW_1 stage, so no move is refused here."""
    return


def _cand(tenant_id: str, cid: str) -> dict:
    return from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id", cid)) or {}


def _note(tenant_id: str, cid: str, text: str) -> None:
    db.update(config.T_CANDIDATES, {"tenant_id": tenant_id, "candidate_id": cid},
              "SET #n = :n, #t = :t", {":n": to_dynamo(text), ":t": now_iso()},
              names={"#n": "flow_note", "#t": "flow_note_at"})


def start_assessment(tenant_id: str, cid: str, stage: str, by: str) -> str:
    """Kick off the assessment a stage stands for. Returns what happened, in
    words; never raises (the move itself has already happened)."""
    cand = _cand(tenant_id, cid)
    try:
        if stage == AI_STAGE:
            t = track_for_job(tenant_id, cand.get("job_id", ""))
            if t["track"] == CQ_FIRST:
                # L3+ : an MS Teams interview (the Interview Agent scores it).
                if cand.get("teams_interview_id"):
                    return "MS Teams interview already scheduled"
                # Candidate self-schedules from the line manager's availability.
                from app.modules.interviews import scheduling as scheduling_mod
                res = scheduling_mod.request_scheduling(tenant_id, cand, round_no=1, by=by)
                db.update(config.T_CANDIDATES, {"tenant_id": tenant_id, "candidate_id": cid},
                          "SET teams_interview_id = :i, teams_interview_status = :s",
                          {":i": to_dynamo(res.get("interview_id")), ":s": to_dynamo("AWAITING_SCHEDULE")})
                _note(tenant_id, cid, "")
                return "MS Teams interview — slot-picker link emailed to the candidate"
            # L1/L2/Associate/Contract/Intern : a Moxiv AI interview.
            if cand.get("moxiv_interview_id") and cand.get("moxiv_status") not in ("DELETED", ""):
                return "Moxiv interview already scheduled"
            from app.modules.talent_acquisition import moxiv
            moxiv.schedule(tenant_id, cid, by=by)
            _note(tenant_id, cid, "")
            return "Moxiv AI interview scheduled and invite emailed"
        if stage == CQ_STAGE:
            if cand.get("cq_status"):
                return "Culture Quotient already sent"
            from app.modules.talent_acquisition import culture_quotient as cq
            cq.schedule(tenant_id, cid, None, role=cand.get("job_title") or "", by=by)
            _note(tenant_id, cid, "")
            return "Culture Quotient invite sent"
        if stage == PANEL_STAGE:
            # The human panel interview over MS Teams — auto-scheduled on entry,
            # like the other stages: raise it and email the candidate a slot-picker
            # built from the job's interviewers' calendars. The Interview Agent
            # scores the meeting transcript automatically once the call is done.
            if cand.get("teams_interview_id") and cand.get("teams_interview_status") not in ("DELETED", "", None):
                return "Panel interview already scheduled"
            from app.modules.interviews import scheduling as scheduling_mod
            res = scheduling_mod.request_scheduling(tenant_id, cand, round_no=2, by=by)
            db.update(config.T_CANDIDATES, {"tenant_id": tenant_id, "candidate_id": cid},
                      "SET teams_interview_id = :i, teams_interview_status = :s",
                      {":i": to_dynamo(res.get("interview_id")), ":s": to_dynamo("AWAITING_SCHEDULE")})
            _note(tenant_id, cid, "")
            return "Panel (MS Teams) interview — slot-picker link emailed to the candidate"
    except Exception as exc:  # noqa: BLE001 — surfaced on the candidate instead
        what = {AI_STAGE: "AI interview", CQ_STAGE: "Culture Quotient",
                PANEL_STAGE: "Panel interview"}.get(stage, "Assessment")
        msg = f"{what} not started: {str(getattr(exc, 'detail', exc))[:160]}"
        log.warning("flow %s for %s: %s", stage, cid, msg)
        _note(tenant_id, cid, msg)
        return msg
    return ""


def _log_auto(tenant_id: str, cid: str, to_stage: str, by: str, why: str) -> None:
    """Automatic moves go in the activity log too, so a manager sees them."""
    try:
        from app.modules.activity import service as activity
        cand = _cand(tenant_id, cid)
        label = pipeline.LABELS.get(to_stage, to_stage)
        activity.record(tenant_id, {"actor_name": by, "actor_role": "automation", "actor_email": None},
                        "candidate_moved", f"Moved {cand.get('name') or cid} to {label} ({why})",
                        job_id=cand.get("job_id"), candidate=cand)
    except Exception as exc:  # noqa: BLE001 — logging never blocks the flow
        log.warning("flow log failed for %s: %s", cid, exc)


def advance(tenant_id: str, cid: str, to_stage: str, by: str) -> dict:
    """Move a candidate and start the stage's assessment."""
    res = pipeline.move(tenant_id, cid, to_stage, by=by)
    res["started"] = start_assessment(tenant_id, cid, to_stage, by)
    return res


def after_shortlist(tenant_id: str, cid: str, by: str) -> dict:
    """A shortlisted candidate goes on to their role's first assessment."""
    cand = _cand(tenant_id, cid)
    t = track_for_job(tenant_id, cand.get("job_id", ""))
    to = first_assessment(t["track"])
    res = advance(tenant_id, cid, to, by)
    _log_auto(tenant_id, cid, to, by, f"shortlisted; {t['reason']} goes {TRACKS[t['track']]['label']}")
    return {"track": t["track"], **res}


def _sms_update(tenant_id: str, cand: dict) -> None:
    """SMS template 2 — there's an update on the application after the interview
    (best-effort, gated by SMS_ENABLED)."""
    from app.infra.email import notifications
    from app.modules.jobs import service as jobs_mod
    role = ((jobs_mod.get_job(tenant_id, cand.get("job_id")) or {}).get("title")
            or cand.get("job_title") or "")
    notifications.sms_application_update(
        tenant_id, cand.get("candidate_id"), cand.get("phone") or cand.get("contact_number") or "",
        name=cand.get("name") or "", role=role)


def after_ai_result(tenant_id: str, cid: str, proceed: bool) -> str:
    """A scored Moxiv AI interview. The move to Culture Quotient is a manual,
    recruiter-run gate (promote_moxiv_to_cq — the top % by Moxiv score), so a
    result no longer advances the candidate: they stay in the Moxiv stage,
    scored and ranked, until the recruiter runs the gate."""
    cand = _cand(tenant_id, cid)
    if pipeline.derive_stage(cand) != AI_STAGE:
        return "not in the AI interview stage"
    _sms_update(tenant_id, cand)   # update either way (proceed or held)
    return "scored — awaiting Culture Quotient promotion" if proceed else "held for review"


def after_teams_result(tenant_id: str, cid: str, proceed: bool) -> str:
    """A scored MS Teams round-one interview (L3+). Like the Moxiv result, the
    move to Culture Quotient is now a manual gate, so scoring does not advance
    the candidate on its own."""
    cand = _cand(tenant_id, cid)
    if pipeline.derive_stage(cand) != AI_STAGE:
        return "not in the interview stage"
    _sms_update(tenant_id, cand)   # update either way (proceed or held)
    return "scored — awaiting Culture Quotient promotion" if proceed else "held for review"


def after_cq_result(tenant_id: str, cid: str, proceed: bool) -> str:
    """A Culture Quotient result. The move to the Panel Interview is now a manual
    gate (advance_cq_to_panel — everyone in Culture Quotient), so a result does
    not advance the candidate on its own."""
    cand = _cand(tenant_id, cid)
    if pipeline.derive_stage(cand) != CQ_STAGE:
        return "not in the Culture Quotient stage"
    return "scored — awaiting Panel promotion" if proceed else "held for review"


# ── Manual stage gates (run from the pipeline board) ────────────────────────
_RANKED_STAGES = {AI_STAGE, CQ_STAGE, PANEL_STAGE, "OFFER", "HIRED"}


def _job_candidates(tenant_id: str, job_id: str) -> list[dict]:
    return [c for c in (from_dynamo(x) for x in db.tenant_query(config.T_CANDIDATES, tenant_id))
            if c.get("job_id") == job_id]


def promote_moxiv_to_cq(tenant_id: str, job_id: str, *, pct: float | None = None,
                        min_pool: int | None = None, by: str = "Recruiter") -> dict:
    """Promote the top pct% (by Moxiv score) of this job's candidates who sat the
    Moxiv AI interview from the Moxiv stage on to Culture Quotient.

    The ranking pool is everyone who already sat Moxiv — including those already
    promoted — so the top slice is stable across presses and a fresh 10% can't
    leak through on every click. Only candidates still in the Moxiv stage are
    moved, and advancing starts the Culture Quotient assessment (the invite)."""
    pct = float(pct if pct is not None else config.INTERVIEW1_TOP_PERCENT)
    min_pool = int(min_pool if min_pool is not None else getattr(config, "INTERVIEW1_MIN_POOL", 3))
    scored: list[tuple[float, dict]] = []
    for c in _job_candidates(tenant_id, job_id):
        if pipeline.derive_stage(c) not in _RANKED_STAGES:
            continue
        s = c.get("moxiv_score")
        if not isinstance(s, (int, float)):
            continue  # didn't sit Moxiv, or not scored yet — unmeasured, not weak
        scored.append((float(s), c))
    result = {"job_id": job_id, "pool": len(scored), "top_n": 0, "promoted": 0,
              "top_percent": pct, "min_pool": min_pool, "advanced": []}
    if len(scored) < min_pool:
        return result
    scored.sort(key=lambda p: p[0], reverse=True)
    n_top = max(1, math.ceil(len(scored) * pct / 100.0))
    result["top_n"] = n_top
    for rank, (score, c) in enumerate(scored[:n_top], start=1):
        cid = c["candidate_id"]
        fresh = _cand(tenant_id, cid)
        if pipeline.derive_stage(fresh) != AI_STAGE:
            continue  # a recruiter or an earlier run already moved them on
        advance(tenant_id, cid, CQ_STAGE, by=by)
        _log_auto(tenant_id, cid, CQ_STAGE, by,
                  f"top {pct:.0f}% by Moxiv score — rank {rank} of {len(scored)} ({score:.0f}/100)")
        result["promoted"] += 1
        result["advanced"].append({"candidate_id": cid, "name": c.get("name") or cid,
                                   "score": score, "rank": rank})
    return result


def advance_cq_to_panel(tenant_id: str, job_id: str, *, by: str = "Recruiter") -> dict:
    """Move everyone currently in this job's Culture Quotient stage on to the
    Panel Interview — advancing starts the panel (the Teams slot-picker is
    auto-scheduled on entry). Idempotent: only candidates in Culture Quotient
    are moved."""
    result = {"job_id": job_id, "moved": 0, "advanced": []}
    for c in _job_candidates(tenant_id, job_id):
        if pipeline.derive_stage(c) != CQ_STAGE:
            continue
        cid = c["candidate_id"]
        advance(tenant_id, cid, PANEL_STAGE, by=by)
        _log_auto(tenant_id, cid, PANEL_STAGE, by, "Culture Quotient → Panel Interview (move all)")
        result["moved"] += 1
        result["advanced"].append({"candidate_id": cid, "name": c.get("name") or cid})
    return result
