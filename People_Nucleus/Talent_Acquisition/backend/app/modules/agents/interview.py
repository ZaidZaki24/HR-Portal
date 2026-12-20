"""
Interview Agent — owns the whole interview pipeline.

Each tick it:

  1. VERIFIES candidates — reads the identity/proctoring record produced during
     the interview's identity step (liveness + CNIC face match) and records a
     VERIFIED / REVIEW outcome on the interview.
  2. EVALUATES completed AI interviews — via the shared interview_pipeline
     (claim-guarded, so it never double-evaluates something the SQS worker
     already handled). This produces the stored, ranked evaluation report.
  3. Runs the MICROSOFT TEAMS companion for human-led interviews:
       - attaches the candidate's prior platform evaluation report to the meeting
         so the line manager sees past performance ("the agent is present");
       - ingests the meeting transcript and evaluates it into our platform, so a
         Teams interview lands as a scored record alongside the AI ones.
  4. NOTIFIES the recruiter / line manager of completed evaluations.

Ownership boundary (no duplicated work): the Screening & Ranking Agent owns the
PRE-interview funnel (screen/score/advance/invite); this agent owns everything
from the interview onward (verify/evaluate/rank/Teams). Leaderboard ranking lives
here, inside evaluation — the screening agent no longer touches it.
"""
import logging

from app.core import config
from app.db import facade as db
from app.modules.candidates import service as crm
from app.infra.email import notifications
from app.modules.interviews import pipeline as pipe
from app.modules.integrations import teams as teams
from app.modules.agents.base import BaseAgent
from app.core.utils import now_iso, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.agents.interview")


class InterviewAgent(BaseAgent):
    kind = "interview"

    def tick(self) -> dict:
        tenant = self.tenant_id
        batch = int(self.config.get("batch_size", config.INTERVIEW_AGENT_BATCH))
        summary = {"verifications": 0, "interviews_evaluated": 0,
                   "teams_reports": 0, "teams_evaluated": 0,
                   "notifications_sent": 0, "actions": 0}

        self._verify_sweep(tenant, batch, summary)
        self._evaluate_ai(tenant, batch, summary)
        self._teams_sweep(tenant, batch, summary)
        return summary

    # ── 1. verification ─────────────────────────────────────────────────────
    def _verify_sweep(self, tenant, batch, summary):
        interviews = [from_dynamo(i) for i in db.tenant_query(config.T_INTERVIEWS, tenant)]
        done = 0
        for intv in interviews:
            if done >= batch:
                break
            if intv.get("mode") == "TEAMS" or intv.get("verification_logged"):
                continue
            iid = intv["interview_id"]
            integ = from_dynamo(db.tenant_get(config.T_INTEGRITY, tenant, "interview_id", iid))
            if not integ:
                continue  # identity step hasn't run yet — nothing to verify
            liveness = integ.get("liveness", "UNKNOWN")
            cnic = integ.get("cnic_match")  # MATCH | MISMATCH | None(no CNIC on file)
            verified = liveness == "PASS" and cnic in (None, "MATCH")
            status = "VERIFIED" if verified else "REVIEW"
            self._patch_interview(iid, {"verification_status": status,
                                        "verification_logged": True,
                                        "verified_at": now_iso()})
            summary["verifications"] += 1
            summary["actions"] += 1
            done += 1
            cand = self._cand(tenant, intv.get("candidate_id"))
            self.log("verified" if verified else "verify_review",
                     f"Identity {status.lower()} for {cand.get('name', iid)} "
                     f"(liveness {liveness}, ID match {cnic or 'n/a'}).",
                     level="success" if verified else "warning",
                     entity=self._cand_entity(cand))

    # ── 2. AI interview evaluation ──────────────────────────────────────────
    def _evaluate_ai(self, tenant, batch, summary):
        pending = pipe.interviews_awaiting_evaluation(tenant)
        for intv in pending[:batch]:
            iid = intv["interview_id"]
            cand = self._cand(tenant, intv.get("candidate_id"))
            try:
                result = pipe.evaluate_interview(tenant, iid, owner=self.agent_id)
            except Exception as exc:  # noqa: BLE001
                self.log("error", f"Evaluation failed for {cand.get('name', iid)}: {exc}",
                         level="error", entity=self._cand_entity(cand))
                summary["actions"] += 1
                continue
            if not result:
                continue  # the worker got there first — no double work
            summary["interviews_evaluated"] += 1
            summary["actions"] += 1
            self.log("evaluated",
                     f"Evaluated {cand.get('name', iid)}'s interview — "
                     f"{result['recommendation']} at {result['overall_score']:.0f}/100. "
                     f"Report stored, leaderboard re-ranked.",
                     level="success", entity=self._cand_entity(cand),
                     meta={"score": result["overall_score"],
                           "recommendation": result["recommendation"],
                           "report_url": pipe.report_url_for(iid)})
            self._notify(intv.get("job_id"),
                         f"{cand.get('name', 'A candidate')}'s interview scored "
                         f"{result['overall_score']:.0f}/100 ({result['recommendation']}).",
                         summary, tenant)

    # ── 3. Teams companion ──────────────────────────────────────────────────
    def _teams_sweep(self, tenant, batch, summary):
        # a. attach the prior report to freshly-scheduled meetings
        for intv in pipe.teams_interviews(tenant, {"SCHEDULED"})[:batch]:
            if intv.get("report_url") or intv.get("report_checked"):
                continue
            iid = intv["interview_id"]
            cand = self._cand(tenant, intv.get("candidate_id"))
            prior = pipe.latest_completed_result(tenant, intv.get("candidate_id"))
            patch = {"report_checked": True}
            if prior:
                url = pipe.report_url_for(prior["interview_id"])
                patch["report_url"] = url
                teams.post_report_link(intv.get("teams_meeting_id", ""), url,
                                       cand.get("name", "candidate"))
                self.log("teams_report",
                         f"Attached {cand.get('name','candidate')}'s prior evaluation "
                         f"({prior['recommendation']} {prior['overall_score']:.0f}/100) to the "
                         f"Teams interview so the line manager sees past performance.",
                         level="success", entity=self._cand_entity(cand),
                         meta={"report_url": url, "join_url": intv.get("join_url")})
            else:
                self.log("teams_report",
                         f"{cand.get('name','candidate')} has no prior platform interview — "
                         f"Teams panel starts fresh.",
                         level="info", entity=self._cand_entity(cand))
            self._patch_interview(iid, patch)
            summary["teams_reports"] += 1
            summary["actions"] += 1

        # b. in Graph mode, try to pull transcripts for real (non-simulation)
        #    scheduled/live meetings. Simulation meetings have no Graph transcript
        #    (their ids are 'sim-…'), so calling Graph for them just 400s — skip.
        if teams.mode() == "graph":
            for intv in pipe.teams_interviews(tenant, {"SCHEDULED", "LIVE"})[:batch]:
                if intv.get("transcript"):
                    continue
                if intv.get("teams_mode") != "graph":
                    continue  # simulation meeting — deliver transcript via the API/UI instead
                # The transcript lives under the onlineMeeting id, not the calendar
                # event id. Prefer the stored id; for meetings booked before we kept
                # it, resolve it from the join URL once and persist it.
                mid = intv.get("teams_online_meeting_id") or ""
                if not mid:
                    mid = teams.online_meeting_id_from_join_url(intv.get("join_url", ""))
                    if mid:
                        self._patch_interview(intv["interview_id"],
                                              {"teams_online_meeting_id": mid})
                if not mid:
                    continue
                cand = self._cand(tenant, intv.get("candidate_id"))
                text = teams.fetch_transcript(mid)
                if text:
                    self._patch_interview(intv["interview_id"],
                                          {"transcript": text, "teams_status": "TRANSCRIBED"})
                    summary["actions"] += 1
                    self.log("teams_transcribed",
                             f"Pulled the Teams transcript for {cand.get('name', mid)} "
                             f"({len(text)} chars) — evaluating next.",
                             level="success", entity=self._cand_entity(cand))

        # c. evaluate transcribed Teams interviews into our platform
        for intv in pipe.teams_interviews(tenant, {"TRANSCRIBED"})[:batch]:
            if intv.get("evaluated"):
                continue
            iid = intv["interview_id"]
            cand = self._cand(tenant, intv.get("candidate_id"))
            try:
                result = pipe.evaluate_teams_interview(tenant, iid, owner=self.agent_id)
            except Exception as exc:  # noqa: BLE001
                self.log("error", f"Teams evaluation failed for {cand.get('name', iid)}: {exc}",
                         level="error", entity=self._cand_entity(cand))
                summary["actions"] += 1
                continue
            if not result:
                continue
            summary["teams_evaluated"] += 1
            summary["actions"] += 1
            # Advance the candidate on the hiring flow, same as a Moxiv result:
            # a passing Teams interview moves an L3+ candidate on to Culture Quotient.
            try:
                from app.modules.talent_acquisition import flow
                hold = str(result.get("recommendation") or "") in {"REJECT", "WEAK_FIT"}
                flow.after_teams_result(tenant, intv.get("candidate_id"), proceed=not hold)
            except Exception as exc:  # noqa: BLE001 — advancing never blocks scoring
                self.log("error", f"Teams flow advance failed for {iid}: {exc}", level="error")
            self.log("teams_evaluated",
                     f"Recorded the Teams interview for {cand.get('name', iid)} — "
                     f"{result['recommendation']} at {result['overall_score']:.0f}/100, "
                     f"stored in the platform.",
                     level="success", entity=self._cand_entity(cand),
                     meta={"score": result["overall_score"], "mode": "TEAMS",
                           "line_manager": intv.get("line_manager")})
            self._notify(intv.get("job_id"),
                         f"Teams interview for {cand.get('name','a candidate')} recorded: "
                         f"{result['overall_score']:.0f}/100 ({result['recommendation']}).",
                         summary, tenant)

    # ── helpers ──────────────────────────────────────────────────────────────
    def _notify(self, job_id, message, summary, tenant):
        summary["notifications_sent"] += 1
        summary["actions"] += 1
        job = from_dynamo(db.tenant_get(config.T_JOBS, tenant, "job_id", job_id)) if job_id else {}
        job = job or {}
        self.log("notified", f"Update: {message}", level="info",
                 entity={"type": "job", "id": job_id, "label": job.get("title", "role")} if job_id else None)
        hm = job.get("hiring_manager") or ""
        if hm and "@" in hm:
            try:
                notifications.send_email(tenant, "line_manager", hm,
                                         f"Interview update: {job.get('title')}", message)
            except Exception as exc:  # noqa: BLE001
                log.warning("notify failed: %s", exc)

    def _cand(self, tenant, cid):
        if not cid:
            return {}
        return crm.get_candidate(tenant, cid) or {"candidate_id": cid}

    def _cand_entity(self, cand):
        return {"type": "candidate", "id": cand.get("candidate_id"),
                "label": cand.get("name") or cand.get("candidate_id")}

    def _patch_interview(self, interview_id, patch):
        expr = "SET " + ", ".join(f"#{k} = :{k}" for k in patch)
        db.update(config.T_INTERVIEWS,
                  {"tenant_id": self.tenant_id, "interview_id": interview_id},
                  expr,
                  {f":{k}": to_dynamo(v) for k, v in patch.items()},
                  names={f"#{k}": k for k in patch})
