"""
Talent-acquisition hiring pipeline (the Workable-style board).

One ordered set of stages per job (config.TA_PIPELINE_STAGES). Every candidate
carries a `pipeline_stage`; this module reads the board (candidates grouped by
stage) and moves a candidate between stages.

Stage ownership:
  APPLIED          — entered automatically when someone applies.
  LONGLIST         — set by the Screening Agent from the ATS result (basic
                     eligibility met). Also the manual "meets criteria" bucket.
  SHORTLIST        — human-in-the-loop: recruiter / line manager picks these.
  CULTURE_QUOTIENT — candidate is taking the Culture Quotient assessment.
  INTERVIEW_1/2    — interview rounds.
  REJECTED         — terminal, kept on the board (muted) for visibility.

This is deliberately separate from the interview engine's `stage` field so the
board can be reorganised without disturbing the AI-interview flow.
"""
import logging

from app.core import config
from app.db import facade as db
from app.modules.jobs import service as jobs_mod
from app.modules.talent_acquisition import service as ta
from app.core.utils import now_iso, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.ta.pipeline")

STAGES = config.TA_PIPELINE_STAGES
STAGE_KEYS = [s["key"] for s in STAGES]
LABELS = {s["key"]: s["label"] for s in STAGES}

# Keeping the recruiter-facing status roughly in sync with the board position,
# so the rest of the app (careers tracker, lists) reflects a move.
_STATUS_FOR_STAGE = {
    "APPLIED": "APPLIED",
    "LONGLIST": "REVIEW",
    "SHORTLIST": "SHORTLISTED",
    "CULTURE_QUOTIENT": "SHORTLISTED",
    "INTERVIEW_1": "INVITED",
    "INTERVIEW_2": "INVITED",
    "OFFER": "OFFER",
    "REJECTED": "REJECTED",
}


def derive_stage(cand: dict) -> str:
    """The board position for a candidate, using pipeline_stage if set and
    otherwise inferring one from the older status/screening fields so existing
    records show up in a sensible column."""
    ps = (cand.get("pipeline_stage") or "").upper()
    if ps in STAGE_KEYS:
        return ps
    status = (cand.get("status") or "").upper()
    if status == "REJECTED":
        return "REJECTED"
    if status == "SHORTLISTED":
        return "SHORTLIST"
    if status == "INVITED":
        return "INTERVIEW_1"
    if status == "REVIEW":
        return "LONGLIST"
    # Screened, kept, but no explicit stage yet → basic eligibility met.
    if cand.get("screening_score") is not None and status not in ("APPLIED", ""):
        return "LONGLIST"
    return "APPLIED"


def _card(cand: dict) -> dict:
    """Compact candidate representation for a board card."""
    card = cand.get("screening_scorecard") or {}
    work = cand.get("work_experience") or []
    company = cand.get("current_company") or ((work[0] or {}).get("company") if work else None)
    return {
        "candidate_id": cand.get("candidate_id"),
        "name": cand.get("name") or cand.get("email"),
        "email": cand.get("email"),
        "current_title": cand.get("current_title") or cand.get("headline"),
        "source": cand.get("source") or "Careers Site",
        "experience_years": cand.get("total_experience_years"),
        "current_company": company,
        "location": cand.get("location"),
        "tags": cand.get("tags") or [],
        "screening_score": cand.get("screening_score"),
        "screening_band": card.get("band_label"),
        "screening_status": card.get("status"),
        "status": cand.get("status"),
        # The recruiter's hiring decision (Hired / Consider later / Not selected),
        # shown as a small tag on the card. Separate from the pipeline stage.
        "hiring_decision": cand.get("hiring_decision") or None,
        "stage": derive_stage(cand),
        "applied_at": (cand.get("created_at") or "")[:10],
        "moved_at": cand.get("pipeline_updated_at"),
        "has_resume": bool(cand.get("resume_key")),
    }


def board(tenant_id: str, job_id: str) -> dict:
    """The full board for one job: every stage column with its candidates."""
    from app.modules.talent_acquisition import flow
    job = jobs_mod.get_job(tenant_id, job_id) or {}
    rows = ta.applicants_for_job(tenant_id, job_id)
    cards = [_card(c) for c in rows]
    track = flow.track_for_job(tenant_id, job_id)
    # The role's own stages; keep any column that still holds someone.
    present = {c["stage"] for c in cards}
    stages = [s for s in STAGES if s in flow.stages_for(track["track"]) or s["key"] in present]

    by_stage: dict[str, list] = {k: [] for k in STAGE_KEYS}
    for c in cards:
        by_stage.setdefault(c["stage"], []).append(c)
    # Newest first inside each column.
    for k in by_stage:
        by_stage[k].sort(key=lambda c: c.get("applied_at") or "", reverse=True)

    columns = [{
        "key": s["key"], "label": s["label"],
        "count": len(by_stage.get(s["key"], [])),
        "candidates": by_stage.get(s["key"], []),
    } for s in stages]

    return {
        "job": {"job_id": job_id, "title": job.get("title"),
                "location": job.get("location"), "department": job.get("department")},
        "track": {**track, **flow.TRACKS[track["track"]]},
        "stages": stages,
        "columns": columns,
        "total": len(cards),
    }


# ── Hiring decision (Hired / Consider later / Not selected) ──────────────────
# A lightweight annotation on the candidate, independent of the pipeline stage,
# shown as a tag on the board card and set from the job's Hiring Decision tab.
VALID_DECISIONS = {"HIRED", "LATER", "REJECTED"}
# Stages that count as "has been interviewed" for the decision list.
_INTERVIEWED_STAGES = {"INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2", "OFFER", "HIRED"}


def set_decision(tenant_id: str, candidate_id: str, decision, by: str = "recruiter") -> dict:
    """Record (or clear) the recruiter's hire/reject/consider-later decision.

    Stored on the candidate as `hiring_decision`; an empty value clears it. This
    never moves the candidate between stages — it only labels the record.
    """
    cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id", candidate_id))
    if not cand:
        raise ValueError("Candidate not found")
    decision = str(decision or "").upper()
    if decision and decision not in VALID_DECISIONS:
        raise ValueError(f"Unknown decision '{decision}'")
    patch = {"hiring_decision": decision, "hiring_decision_by": by, "hiring_decision_at": now_iso()}
    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
    db.update(config.T_CANDIDATES,
              {"tenant_id": tenant_id, "candidate_id": candidate_id},
              expr,
              {f":{k}": to_dynamo(v) for k, v in patch.items()},
              names={f"#{k}": k for k in patch})
    log.info("hiring decision %s: %s by %s", candidate_id, decision or "(cleared)", by)
    return {"candidate_id": candidate_id, "hiring_decision": decision or None}


def decisions(tenant_id: str, job_id: str) -> dict:
    """Everyone interviewed for one job, with their scores side by side, for the
    Hiring Decision tab: ATS fit, AI interview (Moxiv) score + recommendation,
    the round-2 panel score + recommendation, the stage, and the current decision.
    """
    job = jobs_mod.get_job(tenant_id, job_id) or {}
    rows = ta.applicants_for_job(tenant_id, job_id)

    # Panel (round-2 Teams) interviews for this job + their results, each in one
    # pass so the list doesn't fan out into a query per candidate.
    panels: dict[str, dict] = {}
    for i in (from_dynamo(x) for x in db.tenant_query(config.T_INTERVIEWS, tenant_id)):
        if i.get("job_id") != job_id or i.get("mode") != "TEAMS" or int(i.get("round") or 0) != 2:
            continue
        cid = i.get("candidate_id")
        if cid and (cid not in panels or str(i.get("created_at") or "") > str(panels[cid].get("created_at") or "")):
            panels[cid] = i
    results: dict[str, dict] = {}
    if panels:
        wanted = {p.get("interview_id") for p in panels.values()}
        for r in (from_dynamo(x) for x in db.tenant_query(config.T_RESULTS, tenant_id)):
            if r.get("interview_id") in wanted:
                results[r["interview_id"]] = r

    people = []
    for c in rows:
        stage = derive_stage(c)
        cid = c.get("candidate_id")
        panel = panels.get(cid)
        interviewed = (stage in _INTERVIEWED_STAGES
                       or c.get("moxiv_score") is not None
                       or panel is not None)
        if not interviewed:
            continue
        pres = results.get(panel.get("interview_id")) if panel else None
        people.append({
            "candidate_id": cid,
            "name": c.get("name") or c.get("email"),
            "current_title": c.get("current_title") or c.get("headline"),
            "stage": stage,
            "ats_fit": c.get("screening_score"),
            "ai_score": c.get("moxiv_score"),
            "ai_recommendation": c.get("moxiv_recommendation"),
            "panel_score": (pres or {}).get("overall_score") if pres else None,
            "panel_recommendation": (pres or {}).get("recommendation") if pres else None,
            "panel_scheduled": bool(panel and panel.get("scheduled_at")),
            "hiring_decision": c.get("hiring_decision") or None,
        })

    # Most advanced signal first: panel, then AI interview, then ATS fit.
    def _num(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return -1.0
    people.sort(key=lambda p: (_num(p["panel_score"]), _num(p["ai_score"]), _num(p["ats_fit"])), reverse=True)
    return {"job": {"job_id": job_id, "title": job.get("title")},
            "candidates": people, "total": len(people)}


def move(tenant_id: str, candidate_id: str, to_stage: str, by: str = "recruiter") -> dict:
    """Move a candidate to a stage. Validates the stage, records who/when, and
    keeps the recruiter-facing status in sync."""
    to_stage = (to_stage or "").upper()
    if to_stage not in STAGE_KEYS:
        raise ValueError(f"Unknown stage '{to_stage}'")

    cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id", candidate_id))
    if not cand:
        raise ValueError("Candidate not found")

    from_stage = derive_stage(cand)
    history = list(cand.get("pipeline_history") or [])
    history.append({"from": from_stage, "to": to_stage, "at": now_iso(), "by": by})

    patch = {
        "pipeline_stage": to_stage,
        "pipeline_updated_at": now_iso(),
        "pipeline_history": history[-40:],
        "status": _STATUS_FOR_STAGE.get(to_stage, cand.get("status")),
    }
    if to_stage == "REJECTED":
        patch["stage"] = "Rejected"

    expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
    db.update(config.T_CANDIDATES,
              {"tenant_id": tenant_id, "candidate_id": candidate_id},
              expr,
              {f":{k}": to_dynamo(v) for k, v in patch.items()},
              names={f"#{k}": k for k in patch})
    log.info("pipeline move %s: %s -> %s by %s", candidate_id, from_stage, to_stage, by)
    # Moving to the Offer stage notifies the candidate on BOTH channels — the
    # offer email (whenever email is configured) and the offer SMS (when
    # SMS_ENABLED). Each send is recorded on the candidate's communication log.
    if to_stage == "OFFER":
        from app.infra.email import notifications
        from app.modules.jobs import service as jobs_mod
        role = ((jobs_mod.get_job(tenant_id, cand.get("job_id")) or {}).get("title")
                or cand.get("job_title") or "")
        if "@" in (cand.get("email") or ""):
            try:
                notifications.send_offer_email(
                    tenant_id, candidate_id, cand.get("email"),
                    candidate_name=cand.get("name") or "", role_title=role)
            except Exception as exc:  # noqa: BLE001 — the move stands; log and move on
                log.warning("offer email failed for %s: %s", candidate_id, exc)
        try:
            notifications.sms_offer(
                tenant_id, candidate_id, cand.get("phone") or cand.get("contact_number") or "",
                name=cand.get("name") or "", role=role)
        except Exception as exc:  # noqa: BLE001
            log.warning("offer SMS failed for %s: %s", candidate_id, exc)
    return {"candidate_id": candidate_id, "from": from_stage, "to": to_stage}
