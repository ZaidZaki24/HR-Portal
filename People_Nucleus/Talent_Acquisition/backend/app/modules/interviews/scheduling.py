"""
Candidate self-scheduling for the human (Teams) interview.

The flow the product wants:

  1. When a Teams interview is raised it starts AWAITING_SCHEDULE, and the
     candidate is emailed a link to a slot picker.
  2. Slots are computed from the line manager's MS calendar free/busy (in
     simulation every working slot is offered), inside PKT working hours.
  3. The candidate picks one. We create a Teams-enabled calendar event on the
     manager's calendar — so it lands on their Teams calendar and both sides are
     invited — mark the interview SCHEDULED (with the time + interviewer), and
     email a structured confirmation.
  4. The candidate can reschedule from the same link; the event is moved and the
     confirmation re-sent.

Graph does the real work when MS_* creds are set; otherwise everything is
simulated so the whole flow is testable locally.
"""
import logging
from datetime import datetime, timedelta, timezone

import jwt

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, from_dynamo, to_dynamo
from app.infra.email import notifications
from app.modules.integrations import teams
from app.modules.jobs import service as jobs_mod

log = logging.getLogger("moxiv.interviews.scheduling")
PKT = timezone(timedelta(hours=5))


# ── the candidate's scheduling-link token ───────────────────────────────────
def schedule_token(tenant_id: str, interview_id: str, candidate_id: str) -> str:
    return jwt.encode(
        {"typ": "intv_schedule", "tenant_id": tenant_id, "interview_id": interview_id,
         "candidate_id": candidate_id,
         "exp": datetime.now(timezone.utc) + timedelta(days=30)},
        config.SECRET_KEY, algorithm=config.ALGORITHM)


def read_token(token: str) -> dict:
    try:
        claims = jwt.decode(token, config.SECRET_KEY, algorithms=[config.ALGORITHM])
    except Exception:  # noqa: BLE001
        raise ValueError("This scheduling link is no longer valid.") from None
    if claims.get("typ") != "intv_schedule":
        raise ValueError("Invalid scheduling link.")
    return claims


def schedule_url(tenant_id: str, interview_id: str, candidate_id: str) -> str:
    # Served under /careers/* (and its data read from /api/public/scheduling/*) so
    # the public WAF lets it through — the same allow-listed prefixes the careers
    # and apply pages use. A bare /schedule/* page is rejected by the WAF.
    base = (config.CAREERS_PUBLIC_BASE or config.PUBLIC_APP_BASE_URL).rstrip("/")
    tok = schedule_token(tenant_id, interview_id, candidate_id)
    return f"{base}/careers/schedule/{interview_id}?t={tok}"


# ── helpers ─────────────────────────────────────────────────────────────────
def _get(tenant_id: str, interview_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant_id, "interview_id", interview_id))


def _name_from_email(email: str) -> str:
    return email.split("@")[0].replace(".", " ").replace("_", " ").title() if "@" in email else (email or "")


def interviewers_for(tenant_id: str, intv: dict, job: dict | None = None) -> list[dict]:
    """The interview panel the candidate meets, as [{name, email}, …].

    The panel is captured on the requisition ("official emails of the people who
    will interview candidates") and carried onto the job as `interviewers`. Every
    panellist's calendar is checked, and all of them are invited to the booking.

    Fallbacks keep older records working: an interview or job that predates the
    panel falls back to the single line/hiring manager. A bare name (no email)
    becomes a display-only interviewer with no calendar — so we never send Graph a
    bogus attendee or read a non-existent mailbox."""
    job = job if job is not None else (jobs_mod.get_job(tenant_id, intv.get("job_id")) or {})
    emails: list[str] = []
    # 1) the panel pinned on the interview (set at request time), then the job's.
    for src in ((intv.get("interviewers") or []), (job.get("interviewers") or [])):
        for e in src:
            if isinstance(e, str) and "@" in e and e.strip().lower() not in emails:
                emails.append(e.strip().lower())
        if emails:
            break
    # 2) fall back to the single line / hiring manager email.
    if not emails:
        raw = (intv.get("interviewer_email") or intv.get("line_manager")
               or job.get("hiring_manager") or "").strip()
        if "@" in raw:
            emails.append(raw.lower())
    if emails:
        return [{"name": _name_from_email(e), "email": e} for e in emails]
    # 3) nothing resolvable to a mailbox: a display-only name.
    raw = (intv.get("interviewer_name") or job.get("hiring_manager") or "").strip()
    return [{"name": raw or "Hiring Manager", "email": ""}]


def panel_label(panel: list[dict]) -> str:
    """A human label for the panel: 'Ali Khan', or 'Ali Khan & Sara Ahmed', or
    'Ali Khan, Sara Ahmed & 1 other'."""
    names = [p["name"] for p in panel if p.get("name")]
    if not names:
        return "the interview panel"
    if len(names) == 1:
        return names[0]
    if len(names) == 2:
        return f"{names[0]} & {names[1]}"
    return f"{', '.join(names[:2])} & {len(names) - 2} other" + ("s" if len(names) - 2 > 1 else "")


def interviewer_for(tenant_id: str, intv: dict, job: dict | None = None) -> dict:
    """The primary interviewer (first of the panel) — kept for callers that show a
    single name. Prefer interviewers_for() for the full panel."""
    return interviewers_for(tenant_id, intv, job)[0]


def _utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse(iso: str) -> datetime:
    # Always return a timezone-aware datetime. Microsoft Graph's getSchedule
    # reports busy blocks as offset-naive strings (e.g. "2026-11-20T10:00:00.0000000")
    # even though it answers in UTC, so a naive value here gets compared against the
    # offset-aware UTC slot times below and raised "can't compare offset-naive and
    # offset-aware datetimes", 500-ing the candidate's slot picker in GRAPH mode.
    # Treat any offset-naive input as UTC.
    dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


# ── availability ────────────────────────────────────────────────────────────
def available_slots(tenant_id: str, intv: dict, *, limit: int = 48) -> dict:
    """Open interview slots inside PKT working hours over the next N business
    days, minus the interviewer's busy times from their MS calendar."""
    minutes = int(intv.get("minutes") or config.TEAMS_DEFAULT_MINUTES)
    panel = interviewers_for(tenant_id, intv)
    interviewer = panel[0]
    now = datetime.now(PKT)
    earliest = now + timedelta(hours=config.INTERVIEW_MIN_LEAD_HOURS)
    horizon = now + timedelta(days=config.INTERVIEW_WINDOW_DAYS + 7)

    # A slot is only offered when EVERY panellist is free, so we subtract the union
    # of all of their busy blocks (read from each one's MS calendar).
    busy: list[tuple[datetime, datetime]] = []
    for member in panel:
        if not member["email"]:
            continue
        for s, e in teams.get_busy(member["email"], _utc(earliest), _utc(horizon),
                                   organizer_email=config.MS_ORGANIZER_USER_ID):
            try:
                busy.append((_parse(s), _parse(e)))
            except Exception:  # noqa: BLE001
                pass

    step = max(15, config.INTERVIEW_SLOT_STEP_MIN)
    start_h, end_h = config.INTERVIEW_WORK_START_PKT, config.INTERVIEW_WORK_END_PKT
    slots: list[dict] = []
    bdays, offset = 0, 0
    while bdays < config.INTERVIEW_WINDOW_DAYS and offset < config.INTERVIEW_WINDOW_DAYS + 14:
        day = now + timedelta(days=offset)
        offset += 1
        if day.weekday() >= 5:  # Sat/Sun
            continue
        bdays += 1
        for h in range(start_h, end_h):
            for mm in range(0, 60, step):
                st = day.replace(hour=h, minute=mm, second=0, microsecond=0)
                en = st + timedelta(minutes=minutes)
                end_limit = day.replace(hour=end_h, minute=0, second=0, microsecond=0)
                if en > end_limit or st < earliest:
                    continue
                su, eu = st.astimezone(timezone.utc), en.astimezone(timezone.utc)
                if any(su < be and eu > bs for bs, be in busy):
                    continue
                slots.append({
                    "start": _utc(st), "end": _utc(en),
                    "day": st.strftime("%A, %d %b %Y"),
                    "time": st.strftime("%I:%M %p").lstrip("0"),
                })
                if len(slots) >= limit:
                    return {"interviewer": interviewer, "interviewers": panel,
                            "minutes": minutes, "slots": slots}
    return {"interviewer": interviewer, "interviewers": panel,
            "minutes": minutes, "slots": slots}


# ── book / reschedule ───────────────────────────────────────────────────────
def _apply(tenant_id: str, intv: dict, start_utc: datetime, *, by: str, rescheduled: bool) -> dict:
    minutes = int(intv.get("minutes") or config.TEAMS_DEFAULT_MINUTES)
    end_utc = start_utc + timedelta(minutes=minutes)
    job = jobs_mod.get_job(tenant_id, intv.get("job_id")) or {}
    panel = interviewers_for(tenant_id, intv, job)
    interviewer = panel[0]
    panel_emails = [p["email"] for p in panel if p["email"]]
    label = panel_label(panel)
    cand_name = intv.get("candidate_name") or "Candidate"
    cand_email = intv.get("candidate_email") or ""
    title = job.get("title") or "the role"
    when_pkt = start_utc.astimezone(PKT)
    iid = intv["interview_id"]

    subject = f"Interview — {cand_name} — {title}"
    panel_line = ", ".join(p["name"] for p in panel if p.get("name")) or label
    body_html = (
        f'<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2430;line-height:1.55">'
        f'<p style="margin:0 0 12px">Interview for <b>{title}</b> at Jazz.</p>'
        f'<p style="margin:0 0 3px"><b>Candidate:</b> {cand_name}</p>'
        f'<p style="margin:0 0 3px"><b>Interviewer{"s" if len(panel) > 1 else ""}:</b> {panel_line}</p>'
        f'<p style="margin:0 0 3px"><b>When:</b> {when_pkt.strftime("%A, %d %B %Y · %I:%M %p")} (PKT)</p>'
        f'<p style="margin:0 0 12px"><b>Duration:</b> {minutes} minutes · Microsoft Teams</p>'
        f'</div>')

    event_id = intv.get("calendar_event_id") or ""
    # The dedicated service account organizes; every panellist is a required
    # attendee, so the meeting lands on each of their Teams calendars via the
    # invite and only the organizer mailbox needs app calendar access.
    organizer = config.MS_ORGANIZER_USER_ID or interviewer["email"]
    # The onlineMeeting id (needed later to pull the transcript) is distinct from
    # the calendar-event id; keep any already on the record across a reschedule.
    online_meeting_id = intv.get("teams_online_meeting_id") or ""
    # Track whether the Teams meeting/invite was actually created, so we never
    # report a booking as sent when the real calendar invite silently failed.
    meeting_failed = False
    meeting_error = ""
    if rescheduled and event_id:
        ok = teams.update_calendar_event(organizer, event_id, _utc(start_utc), _utc(end_utc))
        join_url = intv.get("join_url") or ""
        mode = intv.get("teams_mode") or teams.mode()
        # A real (graph) event that didn't move is a failed re-invite; a simulated
        # one is a no-op that "succeeds".
        if not ok:
            meeting_failed = True
            meeting_error = "The Microsoft Teams calendar invite could not be updated."
    else:
        ev = teams.create_calendar_event(organizer, subject, _utc(start_utc), _utc(end_utc),
                                         [cand_email, *panel_emails], body_html, iid)
        event_id, join_url, mode = ev["event_id"], ev["join_url"], ev["mode"]
        online_meeting_id = ev.get("online_meeting_id") or online_meeting_id
        if ev.get("meeting_failed"):
            meeting_failed = True
            meeting_error = ev.get("error") or "The Microsoft Teams calendar invite could not be created."

    scheduled_at = _utc(start_utc)
    when_label = when_pkt.strftime("%A, %d %B %Y · %I:%M %p") + " (PKT)"

    # The confirmation / invite email to the candidate. Sent before we build the
    # status so the record tells the truth about whether it went out.
    email_status, email_error = "SKIPPED", ""
    if "@" in cand_email:
        try:
            notifications.send_interview_scheduled_email(
                tenant_id, intv.get("candidate_id"), cand_email,
                candidate_name=cand_name, role_title=title,
                interviewer_name=label, panel=panel,
                when_label=when_label,
                minutes=minutes, join_url=join_url,
                reschedule_url=schedule_url(tenant_id, iid, intv.get("candidate_id")),
                rescheduled=rescheduled)
            email_status = "SENT"
        except Exception as exc:  # noqa: BLE001 — the booking stands; record the failure
            email_status, email_error = "FAILED", str(exc)[:300]
            log.warning("scheduled-email failed for %s: %s", cand_email, exc)

    invite = _invite_status(mode, meeting_failed, meeting_error, email_status, email_error)

    intv.update({
        "status": "SCHEDULED", "teams_status": "SCHEDULED",
        "scheduled_at": scheduled_at, "started_at": scheduled_at, "minutes": minutes,
        "join_url": join_url, "calendar_event_id": event_id, "teams_meeting_id": event_id,
        "teams_online_meeting_id": online_meeting_id,
        "teams_mode": mode, "interviewer_name": label,
        "interviewers": panel_emails, "panel_label": label,
        "interviewer_email": interviewer["email"], "line_manager": interviewer["email"],
        "scheduled_by": by, "updated_at": now_iso(),
        # The honest invitation status — surfaced on the Panel Interview tab.
        "invite": invite, "invite_status": invite["status"],
    })
    db.put(config.T_INTERVIEWS, to_dynamo(intv))

    return {
        "interview_id": iid, "scheduled_at": scheduled_at, "minutes": minutes,
        "interviewer": interviewer, "interviewers": panel, "panel_label": label,
        "join_url": join_url, "mode": mode, "invite": invite,
        "when_label": when_pkt.strftime("%A, %d %B %Y · %I:%M %p") + " PKT",
    }


def _invite_status(mode: str, meeting_failed: bool, meeting_error: str,
                   email_status: str, email_error: str) -> dict:
    """An honest rollup of whether the MS Teams invitation actually went out.

    Four outcomes the Panel Interview tab can show plainly:
      - failed     the Teams calendar invite could not be created/updated. The
                   slot time is saved, but NOTHING was sent — this must never read
                   as a successful booking.
      - partial    the Teams meeting exists, but the candidate's confirmation email
                   did not send.
      - simulated  no Microsoft integration is configured, so no live invite was
                   sent (expected in dev / before go-live).
      - sent       meeting created and the confirmation email went out.
    """
    if meeting_failed:
        return {"status": "failed", "sent": False, "live": mode == "graph",
                "meeting_created": False, "email_status": email_status,
                "error": meeting_error,
                "message": "The Microsoft Teams invitation could not be created. "
                           "The interview time is saved, but no calendar invite was sent. "
                           "Reschedule to try sending it again."}
    if mode != "graph":
        return {"status": "simulated", "sent": False, "live": False,
                "meeting_created": True, "email_status": email_status,
                "message": "Simulation mode — no live Microsoft Teams invite was sent. "
                           "Connect the Microsoft integration to send real invitations."}
    if email_status == "FAILED":
        return {"status": "partial", "sent": True, "live": True,
                "meeting_created": True, "email_status": email_status,
                "error": email_error,
                "message": "The Teams meeting was created and the panel invited, but the "
                           "confirmation email to the candidate failed to send."}
    return {"status": "sent", "sent": True, "live": True,
            "meeting_created": True, "email_status": email_status,
            "message": "The Microsoft Teams invitation was sent to the candidate and the panel."}


def book(tenant_id: str, interview_id: str, start_iso: str, *, by: str = "candidate") -> dict:
    intv = _get(tenant_id, interview_id)
    if not intv:
        raise ValueError("Interview not found")
    try:
        start_utc = _parse(start_iso).astimezone(timezone.utc)
    except Exception:  # noqa: BLE001
        raise ValueError("Invalid slot time") from None
    return _apply(tenant_id, intv, start_utc, by=by, rescheduled=False)


def reschedule(tenant_id: str, interview_id: str, start_iso: str, *, by: str = "candidate") -> dict:
    intv = _get(tenant_id, interview_id)
    if not intv:
        raise ValueError("Interview not found")
    try:
        start_utc = _parse(start_iso).astimezone(timezone.utc)
    except Exception:  # noqa: BLE001
        raise ValueError("Invalid slot time") from None
    return _apply(tenant_id, intv, start_utc, by=by, rescheduled=True)


# ── the trigger: raise an interview that the candidate will self-schedule ────
def request_scheduling(tenant_id: str, cand: dict, job: dict | None = None,
                       *, round_no: int = 1, by: str = "agent") -> dict:
    job = job if job is not None else (jobs_mod.get_job(tenant_id, cand.get("job_id")) or {})
    cid = cand["candidate_id"]
    # Pin the interview panel (from the requisition → job) onto the interview now,
    # so the candidate's slots and the booking are tied to this exact panel even if
    # the job is edited later.
    panel = [e.strip().lower() for e in (job.get("interviewers") or [])
             if isinstance(e, str) and "@" in e]
    email = (panel[0] if panel else (job.get("hiring_manager") or "").strip())
    iid = new_id("tmtg")
    intv = {
        "tenant_id": tenant_id, "interview_id": iid, "candidate_id": cid,
        "job_id": cand.get("job_id"), "mode": "TEAMS", "round": round_no,
        "status": "AWAITING_SCHEDULE", "teams_status": "AWAITING_SCHEDULE",
        "candidate_email": cand.get("email") or "", "candidate_name": cand.get("name") or "Candidate",
        "interviewers": panel,
        "line_manager": email, "interviewer_email": email if "@" in email else "",
        "interviewer_name": _name_from_email(email) or "Hiring Manager",
        "minutes": int(config.TEAMS_DEFAULT_MINUTES), "created_at": now_iso(),
    }
    db.put(config.T_INTERVIEWS, to_dynamo(intv))
    url = schedule_url(tenant_id, iid, cid)
    panel = interviewers_for(tenant_id, intv, job)
    if "@" in (cand.get("email") or ""):
        try:
            notifications.send_interview_schedule_request_email(
                tenant_id, cid, cand["email"], candidate_name=cand.get("name") or "Candidate",
                role_title=job.get("title") or "the role", schedule_url=url, panel=panel)
        except Exception as exc:  # noqa: BLE001
            log.warning("schedule-request email failed: %s", exc)
    # SMS template 1 — "choose a slot" (best-effort, gated by SMS_ENABLED).
    notifications.sms_interview_invite(
        tenant_id, cid, cand.get("phone") or cand.get("contact_number") or "",
        name=cand.get("name") or "", role=job.get("title") or "")
    return {"interview_id": iid, "status": "AWAITING_SCHEDULE", "schedule_url": url}
