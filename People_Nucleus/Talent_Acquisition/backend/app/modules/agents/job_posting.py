"""
Job Posting Agent.

Each tick it finds hiring requisitions that POCs have APPROVED but that haven't
been posted yet, and for each one:

  1. DRAFTS any missing job-posting copy (role description, responsibilities,
     requirements, "Why Jazz?") from the requisition, using the LLM.
  2. CREATES the job posting in our system (status OPEN).
  3. PUBLISHES it to the configured channels (LinkedIn, careers site...). LinkedIn
     runs in SIMULATION unless real partner-API credentials are wired. Crucially,
     Easy-Apply is DISABLED and the posting's apply button points at our own
     /apply/<job_id> page, so every applicant is redirected into our system.
  4. MARKS the requisition POSTED and records the job id + public apply URL.

Applicants who apply on our page land as candidates with status APPLIED, which is
exactly what the Screening & Ranking Agent picks up next.
"""
import logging

from app.core import config
from app.db import facade as db
from app.modules.jobs import service as jobs_mod
from app.modules.talent_acquisition import service as ta
from app.modules.talent_acquisition import company_intro
from app.infra.llm import provider as llm
from app.modules.agents.base import BaseAgent
from app.core.utils import now_iso, extract_json_block, from_dynamo

log = logging.getLogger("moxiv.agents.job_posting")


class JobPostingAgent(BaseAgent):
    kind = "job_posting"

    def tick(self) -> dict:
        tenant = self.tenant_id
        batch = int(self.config.get("batch_size", config.JOB_POSTING_AGENT_BATCH))
        summary = {"jobs_posted": 0, "postings_published": 0, "actions": 0}

        # Post only requisitions that are APPROVED, have had their job details
        # entered (post_requested), and aren't already posted.
        reqs = [from_dynamo(r) for r in db.tenant_query(config.T_REQUISITIONS, tenant)]
        todo = [r for r in reqs if r.get("status") == ta.APPROVED
                and r.get("post_requested") and not r.get("job_id")]

        for req in todo[:batch]:
            try:
                self._post_one(req, summary)
            except Exception as exc:  # noqa: BLE001 — one bad requisition can't stall the tick
                log.exception("posting failed for %s", req.get("requisition_id"))
                self.log("error", f"Failed to post {req.get('job_title')}: {exc}",
                         level="error",
                         entity={"type": "requisition", "id": req.get("requisition_id"),
                                 "label": req.get("job_title")})
                summary["actions"] += 1
        return summary

    def _post_one(self, req: dict, summary: dict):
        tenant = self.tenant_id
        rid = req["requisition_id"]
        title = req.get("job_title", "role")
        entity = {"type": "requisition", "id": rid, "label": title}

        # 1. posting copy — from the approved JD if present, else LLM-drafted
        jd = req.get("jd") or {}
        if jd:
            copy = {
                # Role-only: strip the fixed company block in case an older stored JD
                # still carries it in the intro (it belongs in benefits / Why JazzWorld).
                "role_description": "\n\n".join(company_intro.strip_intro(jd.get("intro"), req)) or req.get("role_description", ""),
                "role_responsibilities": jd.get("what_you_own") or req.get("role_responsibilities") or [],
                "requirements": jd.get("strong_fit_if") or req.get("requirements") or [],
                "required_skills": req.get("required_skills") or [c["skill"] for c in req.get("competencies") or []],
                "why_jazz": jd.get("why_jazz") or req.get("why_jazz", ""),
                "_drafted": False,
            }
        else:
            copy = self._draft_copy(req)
            if copy.get("_drafted"):
                self.log("drafted",
                         f"Drafted job-posting copy for {title} (description, "
                         f"responsibilities, requirements).",
                         level="info", entity=entity)
                summary["actions"] += 1

        # 2. create the job posting
        job = jobs_mod.create_job(tenant, {
            "title": title,
            "department": req.get("department"),
            "grade_level": req.get("grade"),
            "location": req.get("location"),
            "last_date_to_apply": req.get("last_date_to_apply"),
            # Role-specific description only. The fixed JazzWorld / JazzCash company
            # copy is the "Why JazzWorld" section (benefits) at the end — it must not
            # also open the description, or the posting repeats the same block twice.
            "description": copy["role_description"],
            "key_responsibilities": copy["role_responsibilities"],
            "requirements": copy["requirements"],
            "required_skills": copy["required_skills"],
            "benefits": company_intro.intro_for(req),
            "experience_level": req.get("experience_level"),
            "technical_domain": req.get("technical_domain"),
            "hiring_manager": req.get("hiring_manager"),
            "interviewers": req.get("interviewers") or [],
            "work_model": req.get("worktype"),
            "status": "OPEN",
        })
        job_id = job["job_id"]
        # The competencies agreed in the requisition chat become the job's
        # competency framework (shown on the job, used by interviews/scoring).
        comps = job_competencies(req)
        if comps:
            try:
                jobs_mod.set_competencies(tenant, job_id, comps)
            except Exception as exc:  # noqa: BLE001 — never block a posting on this
                log.warning("competencies for job %s not saved: %s", job_id, exc)
        # The public careers base (where candidates actually land), falling back to
        # the app base only if it isn't set. PUBLIC_APP_BASE_URL alone can be an
        # internal/dev host (e.g. localhost), which breaks the apply link.
        apply_base = (config.CAREERS_PUBLIC_BASE or config.PUBLIC_APP_BASE_URL).rstrip("/")
        apply_url = f"{apply_base}/apply/{job_id}"
        summary["jobs_posted"] += 1
        summary["actions"] += 1
        self.log("job_created",
                 f"Created the job posting for {title} — applications route to our "
                 f"own page (Easy-Apply disabled).",
                 level="success",
                 entity={"type": "job", "id": job_id, "label": title},
                 meta={"apply_url": apply_url})

        # 3. publish to each channel (LinkedIn simulated unless API wired)
        channels = []
        for ch in config.JOB_POSTING_CHANNELS:
            posting = self._publish(ch, job, apply_url)
            channels.append(posting)
            summary["postings_published"] += 1
            summary["actions"] += 1
            self.log("published",
                     f"Published {title} to {ch} "
                     f"({'LIVE' if posting.get('mode') == 'live' else 'SIMULATION'}). "
                     f"Easy-Apply OFF → apply redirects to {apply_url}.",
                     level="success",
                     entity={"type": "job", "id": job_id, "label": title},
                     meta=posting)

        # 4. mark the requisition POSTED
        req["status"] = ta.POSTED
        req["job_id"] = job_id
        req["apply_url"] = apply_url
        req["posted_at"] = now_iso()
        req["posted_channels"] = channels
        ta._save(req)

        # 5. notify the recruiter (exact 'Job Posted' template)
        self._notify_recruiter(req, job_id, apply_url, channels, summary, entity)

    def _notify_recruiter(self, req, job_id, apply_url, channels, summary, entity):
        from app.modules.talent_acquisition import directory as org
        from app.infra.email import notifications
        info = org.for_division(req.get("division") or req.get("department") or "")
        rec_name = (info.get("recruiters") or ["Recruiter"])[0]
        # names → email isn't in the source list; fall back to an address we have.
        to = (org.email_for(rec_name)
              or (req.get("requisition_owner") if "@" in (req.get("requisition_owner") or "") else None)
              or (req.get("hiring_manager") if "@" in (req.get("hiring_manager") or "") else None))
        linkedin = next((c["external_url"] for c in channels
                         if c["channel"].lower().startswith("linkedin")), apply_url)
        ats = f"{config.PUBLIC_APP_BASE_URL.rstrip('/')}/talent-acquisition/{req['requisition_id']}"
        # Fan out to the hiring manager, the division's HRBP(s) and TA/recruiter(s).
        try:
            notifications.send_job_posted_fanout(
                self.tenant_id, req, linkedin_url=linkedin, careers_url=apply_url, ats_url=ats)
        except Exception as exc:  # noqa: BLE001
            log.warning("posted fan-out failed: %s", exc)
        summary["notifications_sent"] = summary.get("notifications_sent", 0) + 1
        summary["actions"] += 1
        self.log("notified",
                 f"Notified recruiter {rec_name} that {req.get('job_title')} is posted.",
                 level="info", entity=entity, meta={"recruiter": rec_name, "to": to})

    # ── channel publishing ──────────────────────────────────────────────────
    def _publish(self, channel: str, job: dict, apply_url: str) -> dict:
        """Record how this job reaches one channel.

        LinkedIn is a PULL: the job is advertised by being in our feed, which
        LinkedIn crawls. There is no call to make and no LinkedIn job id to
        store — so this reports the feed state honestly rather than inventing a
        linkedin.com/jobs/view/<id> URL that leads nowhere, which is what it
        used to do. A recruiter who clicked that fake link and got a 404 had no
        way to know whether the posting existed.

        Two conditions have to hold for the job to actually appear, and both
        are reported rather than assumed: the feed must be enabled, and
        CAREERS_PUBLIC_BASE must be set — an apply URL on the internal cluster
        hostname is unreachable from a candidate's phone, so a posting carrying
        one is worse than no posting at all.
        """
        is_linkedin = channel.strip().lower().startswith("linkedin")
        if not is_linkedin:
            ref = job["job_id"][-10:]
            return {"channel": channel, "mode": "recorded", "easy_apply": False,
                    "apply_url": apply_url, "external_url": f"{channel}:{ref}",
                    "posted_at": now_iso()}

        from app.modules.talent_acquisition import linkedin_feed

        if not config.LINKEDIN_FEED_ENABLED:
            mode, detail = "disabled", "The LinkedIn feed is switched off."
        elif not config.CAREERS_PUBLIC_BASE:
            mode, detail = ("not_public",
                            "CAREERS_PUBLIC_BASE is not set, so the apply link would "
                            "point at an internal address no candidate can reach.")
        else:
            mode, detail = "feed", ""

        return {
            "channel": channel,
            "mode": mode,
            "detail": detail,
            "easy_apply": False,
            "apply_url": linkedin_feed.apply_url(job["job_id"]),
            # Where the job is advertised FROM. LinkedIn does not tell us the
            # URL it creates, so there is nothing more honest to record.
            "external_url": (f"{config.CAREERS_PUBLIC_BASE.rstrip('/')}"
                             f"/public/feeds/linkedin.xml" if mode == "feed" else ""),
            "last_crawl": linkedin_feed.last_crawl(self.tenant_id).get("at") or "",
            "posted_at": now_iso(),
        }

    # ── LLM copy drafting ─────────────────────────────────────────────────────
    def _draft_copy(self, req: dict) -> dict:
        desc = req.get("role_description") or ""
        resp = req.get("role_responsibilities") or []
        reqs = req.get("requirements") or []
        skills = req.get("required_skills") or []
        why = req.get("why_jazz") or ""
        drafted = False

        if not (desc and resp and reqs):
            drafted = True
            prefix = (
                "You are an expert technical recruiter writing a job posting for "
                "Jazz (a telecom). Given the requisition, write clear, professional "
                "posting copy. Respond ONLY with a JSON object:\n"
                '{"role_description": "<2-3 sentence paragraph>", '
                '"role_responsibilities": ["...", "..."], '
                '"requirements": ["...", "..."], '
                '"required_skills": ["...", "..."], '
                '"why_jazz": "<1-2 sentence employer-branding blurb>"}'
            )
            volatile = (
                f"Job title: {req.get('job_title')}\n"
                f"Department: {req.get('department')} / {req.get('sub_department')}\n"
                f"Division: {req.get('division')}\n"
                f"Grade: {req.get('grade')}\n"
                f"Location: {req.get('location')}\n"
                f"Worktype: {req.get('worktype')}\n"
            )
            try:
                parsed = extract_json_block(llm.small(prefix, volatile, max_tokens=1200)) or {}
            except Exception as exc:  # noqa: BLE001
                log.warning("copy draft failed: %s", exc)
                parsed = {}
            desc = desc or str(parsed.get("role_description") or f"{req.get('job_title')} at Jazz.")
            resp = resp or [str(x) for x in (parsed.get("role_responsibilities") or [])]
            reqs = reqs or [str(x) for x in (parsed.get("requirements") or [])]
            skills = skills or [str(x) for x in (parsed.get("required_skills") or [])]
            why = why or str(parsed.get("why_jazz") or "")

        return {
            "role_description": desc,
            "role_responsibilities": resp,
            "requirements": reqs,
            "required_skills": skills,
            "why_jazz": why,
            "_drafted": drafted,
        }


def job_competencies(req: dict) -> list[dict]:
    """A requisition's agreed competencies in the job competency-framework shape.
    The required level and its description become the rubric; weights stay
    equal and the pass threshold default."""
    out = []
    for c in req.get("competencies") or []:
        if not c.get("skill"):
            continue
        level = c.get("level")
        rubric = (f"Required level {level}" + (f": {c['level_description']}" if c.get("level_description") else "")
                  if level else (c.get("definition") or ""))
        out.append({"competency": c["skill"], "sub_competencies": [], "weightage": 1,
                    "pass_threshold": 50, "rubric": rubric})
    return out
