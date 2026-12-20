"""
Screening & Ranking Agent.

Runs continuously. Each tick it:

  1. SCREENS new applicants — parses the CV into a profile if needed, then scores
     the candidate's fit against the role (deterministic skill match + a Claude
     Haiku judgement), and records the result on the candidate.
  2. DECIDES, by fit score:
        >= pass_threshold  -> advance to the AI Interview stage and dispatch the
                              interview invite (the agent "conducts" the AI
                              interview by putting the candidate into it).
        >= review_floor    -> flag for a recruiter to look at.
        <  review_floor    -> auto-reject.
  3. NOTIFIES the recruiter / hiring manager of what changed.
  4. RANKS — recomputes every job's leaderboard as new interview results arrive,
     so ranking stays live.

Bias rule (see applications.py): only professional assessment data reaches the
model. Gender, DOB, salary, CNIC, relatives and EEO fields are never passed in.
"""
import logging

from app.core import config
from app.db import facade as db
from app.core import auth
from app.modules.candidates import service as crm
from app.modules.agents import approvals
from app.modules.agents import ats
from app.infra.email import notifications
from app.modules.agents.base import BaseAgent
from app.core.utils import now_iso, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.agents.screening")

# Statuses that mean "a fresh applicant the agent should screen".
SCREENABLE_STATUSES = {"APPLIED", "NEW", ""}


class ScreeningRankingAgent(BaseAgent):
    kind = "screening_ranking"

    def tick(self) -> dict:
        tenant = self.tenant_id
        cfg = self.config
        pass_threshold = float(cfg.get("pass_threshold", config.SCREENING_PASS_THRESHOLD))
        review_floor = float(cfg.get("review_floor", config.SCREENING_REVIEW_FLOOR))
        auto_invite = bool(cfg.get("auto_invite", config.SCREENING_AUTO_INVITE))
        batch = int(cfg.get("batch_size", config.AGENT_SCREENING_BATCH))

        jobs = {j["job_id"]: j for j in
                (from_dynamo(x) for x in db.tenant_query(config.T_JOBS, tenant))}

        summary = {"candidates_screened": 0, "invites_sent": 0, "advanced": 0,
                   "flagged_review": 0, "rejected": 0,
                   "notifications_sent": 0, "actions": 0}

        # ── SCREEN ─────────────────────────────────────────────────────────
        # (Leaderboard ranking of interview RESULTS is deliberately NOT done here
        # — that belongs to the Interview Agent, which owns everything from the
        # interview onward. This agent's "ranking" is the fit score it writes on
        # each candidate. Keeping them separate means no two agents do the same
        # work.)
        candidates = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, tenant)]
        pending = [c for c in candidates if self._needs_screening(c)]
        for cand in pending[:batch]:
            try:
                self._screen_one(cand, jobs, pass_threshold, review_floor,
                                  auto_invite, summary)
            except Exception as exc:  # noqa: BLE001 - one bad record can't stop the tick
                log.exception("screen failed for %s", cand.get("candidate_id"))
                self.log("error", f"Screening failed for {cand.get('name') or cand.get('candidate_id')}: {exc}",
                         level="error",
                         entity=self._cand_entity(cand))
                summary["actions"] += 1

        if summary["actions"] == 0:
            # A quiet tick still proves the agent is alive; keep it out of the
            # feed to avoid noise but leave a trace at debug level.
            log.debug("screening agent tick: nothing to do")
        return summary

    # ── screening ──────────────────────────────────────────────────────────
    def _needs_screening(self, cand: dict) -> bool:
        if cand.get("agent_screened"):
            return False
        status = (cand.get("status") or "").upper()
        return status in SCREENABLE_STATUSES

    def _screen_one(self, cand, jobs, pass_threshold, review_floor, auto_invite, summary):
        tenant = self.tenant_id
        cid = cand["candidate_id"]
        job = jobs.get(cand.get("job_id")) or {}
        name = cand.get("name") or cid
        entity = self._cand_entity(cand)

        if not job:
            self.log("skipped", f"{name}: no job attached — cannot screen.",
                     level="warning", entity=entity)
            summary["actions"] += 1
            self._mark_screened(cid, {"screening_score": 0,
                                      "screening_summary": "No job attached."})
            return

        # ── ATS screen: the UPLOADED RÉSUMÉ vs. this JD ──────────────────
        # The engine (app/modules/agents/ats.py) reads the résumé text, parses it,
        # and scores it against the job on a weighted, evidence-cited rubric. It
        # deliberately ignores anything the candidate typed into the apply form.
        card = ats.screen(tenant, cand, job)

        # No résumé, one we couldn't read, or a scoring call that failed: a DATA
        # or SYSTEM problem, never a fit problem. Route to a human — never
        # auto-reject a candidate nobody actually assessed.
        if card["status"] != "scored":
            crm.update_candidate(tenant, cid, {"status": "REVIEW"})
            self._mark_screened(cid, {
                "screening_score": None,
                "screening_scorecard": card,
                "screening_summary": card["summary"],
                "pipeline_stage": "APPLIED",   # can't assess eligibility → stays in Applied
                "screened_at": now_iso(), "screened_by": self.agent_id,
            })
            summary["flagged_review"] += 1
            summary["actions"] += 1
            self.log("not_scored" if card["status"] == "review" else "needs_resume",
                     f"{name}: {card['summary']} Routed to recruiter review.",
                     level="warning", entity=entity)
            self._notify(job, f"{name} could not be auto-screened for "
                              f"{job.get('title')}: {card['summary']}", summary)
            return

        score = card["score"]
        rec = card["recommendation"]
        # ATS result → pipeline position. Eligible candidates (strong/good/partial)
        # are moved to the Longlist automatically; only genuinely low matches are
        # dropped to Not-selected (unless configured to route low to review).
        pipeline_stage = ("REJECTED" if rec == "reject"
                          and not config.ATS_REJECT_ROUTES_TO_REVIEW else "LONGLIST")
        patch = {
            "screening_score": score,
            "screening_scorecard": card,          # full auditable justification
            "screening_summary": card["summary"],
            "screening_strengths": card.get("matched_skills", []),
            "screening_gaps": card.get("missing_skills", []),
            "resume_match": card.get("deterministic_skill_match"),
            "job_match": card.get("deterministic_skill_match"),
            "pipeline_stage": pipeline_stage,
            "screened_at": now_iso(),
            "screened_by": self.agent_id,
        }
        self._mark_screened(cid, patch)
        summary["candidates_screened"] += 1
        summary["actions"] += 1
        self.log("screened",
                 f"Screened {name} for {job.get('title', 'role')} — "
                 f"{card['band_label']}, fit {score:.0f}/100.",
                 level="success", entity=entity,
                 meta={"score": score, "band": card["band"],
                       "matched": card.get("matched_skills", [])[:4],
                       "missing": card.get("missing_skills", [])[:4]})

        # ── decision: driven by the rubric's band ────────────────────────
        if rec == "advance":
            self._advance_and_invite(cand, job, score, auto_invite, summary)
        elif rec == "review" or config.ATS_REJECT_ROUTES_TO_REVIEW:
            crm.update_candidate(tenant, cid, {"status": "REVIEW"})
            summary["flagged_review"] += 1
            summary["actions"] += 1
            self.log("flagged",
                     f"{name} flagged for recruiter review ({card['band_label']}, "
                     f"fit {score:.0f}).", level="warning", entity=entity)
            self._notify(job, f"{name} needs a human review for {job.get('title')} "
                              f"({card['band_label']}, fit {score:.0f}/100).", summary)
        else:
            crm.update_candidate(tenant, cid, {"status": "REJECTED", "stage": "Rejected"})
            summary["rejected"] += 1
            summary["actions"] += 1
            self.log("rejected",
                     f"{name} auto-rejected ({card['band_label']}, fit {score:.0f}).",
                     level="info", entity=entity,
                     meta={"missing": card.get("missing_skills", [])[:5]})

    def _advance_and_invite(self, cand, job, score, auto_invite, summary):
        tenant = self.tenant_id
        cid = cand["candidate_id"]
        name = cand.get("name") or cid
        entity = self._cand_entity(cand)
        email = cand.get("email")

        # ── Human approval gate (OWASP LLM03 / Rule of Two) ───────────────
        # This agent reads untrusted input (a candidate-supplied CV), holds PII,
        # and can email the outside world. A prompt injection in that CV was
        # demonstrated to move the very score being acted on here, so the
        # irreversible steps — stage change and invite email — are queued for a
        # person instead of executed. The screening work still happens; only the
        # effect waits.
        if config.SCREENING_REQUIRE_APPROVAL:
            existing = approvals.pending_for_candidate(
                tenant, cid, approvals.ADVANCE_AND_INVITE)
            if existing:
                # Ticks every 60s over the same candidates; do not re-file.
                return
            approvals.request(
                tenant,
                kind=approvals.ADVANCE_AND_INVITE,
                agent_id=self.agent_id,
                candidate_id=cid,
                candidate_name=name,
                job_id=job.get("job_id", ""),
                job_title=job.get("title", ""),
                # The concrete effect, so the reviewer sees the real action
                # rather than a summary of it.
                action={
                    "set_stage": "AI Interview",
                    "set_status": "INVITED",
                    "send_email_to": email or None,
                    "email_subject": f"Your AI interview for {job.get('title', 'the role')}",
                    "will_send_email": bool(auto_invite and email and "@" in email),
                },
                rationale=f"Fit score {score:.0f} met the screening threshold.",
                score=round(float(score), 1),
                evidence={
                    "fit_score": round(float(score), 1),
                    "cv_flagged": bool((cand.get("profile_validation") or {})
                                       .get("unsupported_claims_removed")),
                },
            )
            summary["flagged_review"] += 1
            summary["actions"] += 1
            self.log("approval_requested",
                     f"{name} passed screening (fit {score:.0f}) — awaiting recruiter "
                     f"approval before advancing and inviting.",
                     level="info", entity=entity)
            return

        crm.update_candidate(tenant, cid, {"stage": "AI Interview", "status": "INVITED"})
        summary["advanced"] += 1
        summary["actions"] += 1
        self.log("advanced",
                 f"{name} passed screening (fit {score:.0f}) — advanced to AI Interview.",
                 level="success", entity=entity)

        token = auth.create_invite_token(tenant, job["job_id"], email or "")
        invite_link = f"/start/{token}"
        # persist the invite on the candidate so a recruiter can resend it
        self._patch_candidate(cid, {"invite_token": token, "invite_link": invite_link,
                                    "invited_at": now_iso()})

        if auto_invite and email and "@" in email:
            try:
                notifications.send_invite_email(
                    tenant, cid, email, invite_link, job.get("title", "the role"),
                    config.PUBLIC_APP_BASE_URL)
                summary["invites_sent"] += 1
                summary["actions"] += 1
                self.log("invited",
                         f"Sent {name} their AI interview invite for {job.get('title')}.",
                         level="success", entity=entity,
                         meta={"invite_link": config.PUBLIC_APP_BASE_URL + invite_link})
            except Exception as exc:  # noqa: BLE001
                self.log("warning", f"Invite email to {name} failed: {exc}",
                         level="warning", entity=entity)
        else:
            self.log("invite_ready",
                     f"Interview invite prepared for {name} (no email on file to auto-send).",
                     level="info", entity=entity,
                     meta={"invite_link": config.PUBLIC_APP_BASE_URL + invite_link})

        self._notify(job, f"{name} cleared screening for {job.get('title')} "
                          f"(fit {score:.0f}) and is now in the AI Interview stage.", summary)

    # ── stakeholder updates ────────────────────────────────────────────────
    def _notify(self, job, message, summary):
        """
        Send the recruiter / hiring manager an update. We always log the update
        to the agent feed (that IS the recruiter-facing signal in the Agent
        Monitoring tab); if a hiring-manager email is on the job, we also email
        it. SES failures are non-fatal — send_email logs them itself.
        """
        summary["notifications_sent"] += 1
        summary["actions"] += 1
        hm = (job or {}).get("hiring_manager") or ""
        self.log("notified", f"Recruiter update: {message}", level="info",
                 entity={"type": "job", "id": job.get("job_id"),
                         "label": job.get("title", "role")} if job else None,
                 meta={"hiring_manager": hm})
        if hm and "@" in hm:
            try:
                notifications.send_email(self.tenant_id, "hiring_manager", hm,
                                         f"Hiring update: {job.get('title')}", message)
            except Exception as exc:  # noqa: BLE001
                log.warning("HM notify failed: %s", exc)

    # ── candidate write helpers ─────────────────────────────────────────────
    def _mark_screened(self, cid, patch):
        patch = dict(patch)
        patch["agent_screened"] = True
        self._patch_candidate(cid, patch)

    def _patch_candidate(self, cid, patch):
        """Write arbitrary non-key fields onto the candidate without re-normalizing
        (applications.update would demand name/cnic that invite-only rows lack)."""
        expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
        db.update(config.T_CANDIDATES,
                  {"tenant_id": self.tenant_id, "candidate_id": cid},
                  expr,
                  {f":{k}": to_dynamo(v) for k, v in patch.items()},
                  names={f"#{k}": k for k in patch})

    def _cand_entity(self, cand):
        return {"type": "candidate", "id": cand.get("candidate_id"),
                "label": cand.get("name") or cand.get("candidate_id")}
