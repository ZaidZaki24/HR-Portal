"""
The LinkedIn job feed.

LinkedIn's automated job postings work by pull, not push: we publish every open
job at a public URL and LinkedIn crawls it on a schedule. There is no API call
to make — which also means there is no "post this now", and no LinkedIn job id
handed back. A job is live because it is in this document, and it comes down
because it left it.

That inverts the usual expectation and is worth being blunt about: the feed IS
the posting. If a job disappears from here, LinkedIn expires it at the next
crawl. If the feed breaks, every posting is at risk at once — so it is built to
render even when individual jobs are malformed, and to be correct rather than
clever.

Easy Apply is off by construction: every job carries an applyUrl pointing at our
own page, which is what tells LinkedIn to send candidates to us rather than
collect applications itself. Without that we would never see the applicants.
"""
import logging
import re
from datetime import datetime, timedelta, timezone
from xml.sax.saxutils import escape

from app.core import config
from app.db import facade as db
from app.core.utils import from_dynamo

log = logging.getLogger("moxiv.ta.linkedin_feed")

# Jobs in these states are advertised. Anything else — closed, filled, draft —
# is simply absent, which is how a posting is withdrawn.
LIVE_STATUSES = {"OPEN", "POSTED", "ACTIVE"}
# States that mean a posting was deliberately taken down (vs. never put up).
WITHDRAWN_STATUSES = {"CLOSED", "FILLED", "ARCHIVED", "EXPIRED"}


def publication_status(job: dict) -> dict:
    """Whether this job is actually advertised, as an honest, single source of truth.

    The lifecycle status (OPEN / CLOSED) is NOT the same question as "is it live on
    LinkedIn and the careers site". A job is published only when it is in a live
    status, has a title, is not held back from LinkedIn, AND renders into the feed —
    so a draft, a closed role, or a malformed one that LinkedIn can't ingest is
    never reported as published. Returned on the job detail so the UI can't drift
    from the feed's own rule.

    `state` is one of: published, careers_only, failed, paused, unpublished, draft.
    `live` is True only when candidates can currently find and apply to the role.
    """
    status = str(job.get("status") or "OPEN").upper()
    title = (job.get("title") or "").strip()
    excluded = bool(job.get("linkedin_excluded"))

    if status in LIVE_STATUSES and title:
        # It should be in the feed — confirm it actually renders. A job LinkedIn
        # can't ingest is reported as failed, never as published.
        try:
            _job_xml(job)
        except Exception as exc:  # noqa: BLE001 — a render error means not live
            log.warning("publication_status: job %s won't render (%s)", job.get("job_id"), exc)
            return {"state": "failed", "label": "Publication failed", "live": False,
                    "detail": "This role can't be rendered into the LinkedIn feed, so it "
                              "is not live. Edit and re-save it, then check again."}
        if excluded:
            return {"state": "careers_only", "label": "Careers site only", "live": True,
                    "detail": "Published on the careers site, but held back from LinkedIn."}
        return {"state": "published", "label": "Published", "live": True,
                "detail": "Live on LinkedIn and the careers site."}

    if status == "PAUSED":
        return {"state": "paused", "label": "Paused", "live": False,
                "detail": "Paused — not currently advertised on LinkedIn or the careers site."}
    if status in WITHDRAWN_STATUSES:
        return {"state": "unpublished", "label": "Not published", "live": False,
                "detail": "Closed — removed from LinkedIn and the careers site. "
                          "Applicant records are kept."}
    if not title:
        return {"state": "draft", "label": "Draft", "live": False,
                "detail": "Add a title and open the role to publish it."}
    return {"state": "draft", "label": "Draft", "live": False,
            "detail": "Not advertised yet — open the role to publish it to LinkedIn and the careers site."}


def _cdata(value: str) -> str:
    """Wrap free text so HTML in a description survives the trip.

    A description containing "]]>" would otherwise close the section early and
    corrupt the whole feed — one bad job taking down every posting — so that
    sequence is split across two sections rather than escaped away.
    """
    text = (value or "").replace("]]>", "]]]]><![CDATA[>")
    return f"<![CDATA[{text}]]>"


def _rfc822(dt: datetime) -> str:
    return dt.strftime("%a, %d %b %Y %H:%M:%S GMT")


def _workplace_tag(job: dict) -> str:
    """LinkedIn sets a posting's Workplace type from a tag in the description
    (#LI-Remote / #LI-Hybrid / #LI-Onsite) more reliably than by auto-mapping our
    free-text work model, so we emit the tag that matches the job for LinkedIn to
    read. LinkedIn strips the tag from the text it shows candidates."""
    wm = str(job.get("work_model") or "").strip().lower()
    if "remote" in wm or "work from home" in wm or wm in ("wfh", "home"):
        return "#LI-Remote"
    if "hybrid" in wm:
        return "#LI-Hybrid"
    if any(k in wm for k in ("onsite", "on-site", "on site", "in office", "in-office", "office")):
        return "#LI-Onsite"
    return ""


def _description_html(job: dict) -> str:
    """The posting as LinkedIn will render it.

    Assembled from the fields HR actually fills in, in the order a candidate
    reads them. Anything empty is skipped rather than left as a bare heading.
    """
    parts = []
    if job.get("description"):
        # The description opens with the fixed company intro; render each
        # blank-line-separated block as its own paragraph so it reads cleanly.
        for para in re.split(r"\n{2,}", str(job["description"]).strip()):
            para = para.strip()
            if para:
                parts.append(f"<p>{escape(para)}</p>")

    for heading, key in (("Key responsibilities", "key_responsibilities"),
                         ("Key deliverables", "key_deliverables"),
                         ("Requirements", "requirements"),
                         ("Experience and education", "experience_education")):
        items = [i for i in (job.get(key) or []) if str(i).strip()]
        if items:
            lis = "".join(f"<li>{escape(str(i))}</li>" for i in items)
            parts.append(f"<h3>{heading}</h3><ul>{lis}</ul>")

    skills = [s for s in (job.get("required_skills") or []) if str(s).strip()]
    if skills:
        parts.append(f"<h3>Skills</h3><p>{escape(', '.join(str(s) for s in skills))}</p>")
    if job.get("benefits"):
        parts.append(f"<h3>What we offer</h3><p>{escape(job['benefits'])}</p>")
    body = "".join(parts) or f"<p>{escape(job.get('title') or 'Vacancy')}</p>"
    tag = _workplace_tag(job)
    if tag:
        body += f"<p>{tag}</p>"
    return body


def _location_parts(job: dict) -> tuple[str, str, str]:
    """LinkedIn wants city and country separately; HR types one free-text line."""
    raw = (job.get("location") or "").strip()
    if not raw:
        return "", "", config.LINKEDIN_DEFAULT_COUNTRY
    bits = [b.strip() for b in raw.split(",") if b.strip()]
    city = bits[0] if bits else ""
    country = bits[-1] if len(bits) > 1 else config.LINKEDIN_DEFAULT_COUNTRY
    return raw, city, country


def _expiry(job: dict) -> str:
    """When LinkedIn should drop the listing.

    HR's own closing date wins when there is one; otherwise a default window,
    so a forgotten requisition does not advertise itself forever.
    """
    stated = (job.get("last_date_to_apply") or "").strip()
    if stated:
        return stated[:10]
    days = config.LINKEDIN_JOB_EXPIRY_DAYS
    return (datetime.now(timezone.utc) + timedelta(days=days)).strftime("%Y-%m-%d")


def apply_url(job_id: str) -> str:
    """Where LinkedIn sends the candidate: our page, never LinkedIn's form.

    CAREERS_PUBLIC_BASE, not PUBLIC_APP_BASE_URL — the internal cluster
    hostname is unreachable from a candidate's phone, and a posting whose apply
    button 404s is worse than no posting.
    """
    base = (config.CAREERS_PUBLIC_BASE or config.PUBLIC_APP_BASE_URL).rstrip("/")
    return f"{base}/apply/{job_id}"


def live_jobs(tenant_id: str) -> list[dict]:
    jobs = [from_dynamo(j) for j in db.tenant_query(config.T_JOBS, tenant_id)]
    return [j for j in jobs
            if str(j.get("status") or "OPEN").upper() in LIVE_STATUSES
            and (j.get("title") or "").strip()
            and not j.get("linkedin_excluded")]


def _job_xml(job: dict) -> str:
    loc, city, country = _location_parts(job)
    jid = job["job_id"]
    fields = [
        ("partnerJobId", jid),
        ("company", config.LINKEDIN_COMPANY_NAME),
        ("companyId", config.LINKEDIN_COMPANY_ID),
        ("title", job.get("title") or ""),
        ("description", _description_html(job)),
        ("applyUrl", apply_url(jid)),
        ("location", loc),
        ("city", city),
        ("country", country),
        ("expirationDate", _expiry(job)),
        ("jobtype", job.get("work_model") or config.LINKEDIN_DEFAULT_JOBTYPE),
        ("experienceLevel", job.get("experience_level") or job.get("grade_level") or ""),
        ("industryCodes", config.LINKEDIN_INDUSTRY_CODE),
        ("companyJobCode", jid),
    ]
    inner = "".join(f"    <{tag}>{_cdata(str(val))}</{tag}>\n"
                    for tag, val in fields if str(val).strip())
    return f"  <job>\n{inner}  </job>\n"


def build(tenant_id: str) -> str:
    """The whole feed. One malformed job is skipped, not fatal."""
    now = datetime.now(timezone.utc)
    body = []
    for job in live_jobs(tenant_id):
        try:
            body.append(_job_xml(job))
        except Exception as exc:  # noqa: BLE001 — never let one job break the feed
            log.warning("LinkedIn feed: skipped job %s (%s)", job.get("job_id"), exc)
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<source>\n"
        f"  <lastBuildDate>{_rfc822(now)}</lastBuildDate>\n"
        f"  <publisher>{_cdata(config.LINKEDIN_COMPANY_NAME)}</publisher>\n"
        f"  <publisherurl>{_cdata((config.CAREERS_PUBLIC_BASE or '').rstrip('/'))}</publisherurl>\n"
        + "".join(body)
        + "</source>\n"
    )


def record_crawl(tenant_id: str, user_agent: str, ip: str) -> None:
    """Remember that the feed was fetched.

    Because posting is a pull, "did LinkedIn take the job?" is otherwise
    unanswerable — a recruiter watching a posting that never appeared cannot
    tell whether the feed was read or ignored. Kept on the Job Posting Agent's
    own record rather than in a new table: it is that agent's business, and it
    surfaces where someone is already looking when a posting is missing.
    """
    try:
        from app.modules.agents import store
        store.update_config(tenant_id, store.agent_id_for(store.KIND_JOB_POSTING), {
            "linkedin_feed_last_crawl": datetime.now(timezone.utc)
                .isoformat().replace("+00:00", "Z"),
            "linkedin_feed_last_agent": (user_agent or "")[:200],
            "linkedin_feed_last_ip": (ip or "")[:64],
        })
    except Exception as exc:  # noqa: BLE001 — telemetry must never fail a crawl
        log.debug("could not record feed crawl: %s", exc)


def last_crawl(tenant_id: str) -> dict:
    try:
        from app.modules.agents import store
        rec = store.get_agent(tenant_id, store.agent_id_for(store.KIND_JOB_POSTING)) or {}
        cfg = rec.get("config") or {}
        return {"at": cfg.get("linkedin_feed_last_crawl") or "",
                "user_agent": cfg.get("linkedin_feed_last_agent") or ""}
    except Exception:  # noqa: BLE001
        return {"at": "", "user_agent": ""}
