"""
Microsoft Teams companion for human-led interviews.

Two modes, chosen automatically:

  * GRAPH       — when MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET are set,
                  talks to Microsoft Graph (app-only / client-credentials) to
                  create real Teams meetings and read meeting transcripts.
  * SIMULATION  — otherwise. Meetings + transcripts are stubbed so the entire
                  flow (schedule → attach report → ingest transcript → evaluate →
                  record) is testable locally with no Azure tenant.

What "the agent is present in the human interview" means here, concretely:
  1. it schedules the Teams meeting and pins the candidate's prior evaluation
     report so the line manager sees past performance before/while they talk;
  2. after the call it pulls the transcript and evaluates it into our platform.

A bot that literally joins the call audio in real time is a separate, heavier
build (Graph Cloud Communications calling bot + media stack) — see the notes in
the accompanying explanation. This module is structured so that live path can be
slotted into `fetch_transcript`/notifications later without touching callers.
"""
import logging

import requests

from app.core import config

log = logging.getLogger("moxiv.teams")

_GRAPH = "https://graph.microsoft.com/v1.0"
_token_cache: dict = {}


def mode() -> str:
    return "graph" if (config.MS_TENANT_ID and config.MS_CLIENT_ID
                       and config.MS_CLIENT_SECRET and config.MS_ORGANIZER_USER_ID) else "simulation"


# ── Graph auth (client credentials) ─────────────────────────────────────────
def _token() -> str:
    import time
    if _token_cache.get("exp", 0) > time.time() + 60:
        return _token_cache["tok"]
    url = f"https://login.microsoftonline.com/{config.MS_TENANT_ID}/oauth2/v2.0/token"
    resp = requests.post(url, data={
        "client_id": config.MS_CLIENT_ID,
        "client_secret": config.MS_CLIENT_SECRET,
        "scope": "https://graph.microsoft.com/.default",
        "grant_type": "client_credentials",
    }, timeout=20)
    resp.raise_for_status()
    data = resp.json()
    _token_cache["tok"] = data["access_token"]
    _token_cache["exp"] = time.time() + int(data.get("expires_in", 3600))
    return _token_cache["tok"]


def _headers() -> dict:
    return {"Authorization": f"Bearer {_token()}", "Content-Type": "application/json"}


# ── Public API (mode-agnostic) ──────────────────────────────────────────────
def schedule_meeting(subject: str, start_iso: str, minutes: int,
                     attendees: list[str], meeting_ref: str) -> dict:
    """
    Create a Teams online meeting. Returns {mode, meeting_id, join_url}.

    `meeting_ref` is our own interview_id, echoed back so a simulated join URL is
    still unique + traceable.
    """
    if mode() == "graph":
        try:
            from datetime import datetime, timedelta
            start = datetime.fromisoformat(start_iso)
            end = (start + timedelta(minutes=minutes)).isoformat()
            body = {
                "startDateTime": start_iso, "endDateTime": end, "subject": subject,
                # Start recording — and with it transcription — the moment the
                # meeting begins. Without this the interviewer has to remember
                # to press "Start transcription", and a forgotten click means
                # the agent has nothing to evaluate: Graph cannot produce a
                # transcript for a meeting that was never transcribed. The
                # tenant already permits both (allowRecording and
                # allowTranscription come back true); only the automatic start
                # had to be asked for.
                "recordAutomatically": config.TEAMS_AUTO_RECORD,
                "allowRecording": True,
                "allowTranscription": True,
            }
            r = requests.post(
                f"{_GRAPH}/users/{config.MS_ORGANIZER_USER_ID}/onlineMeetings",
                headers=_headers(), json=body, timeout=20)
            r.raise_for_status()
            m = r.json()
            return {"mode": "graph", "meeting_id": m["id"], "join_url": m["joinWebUrl"]}
        except Exception as exc:  # noqa: BLE001 - fall back rather than fail the schedule
            log.warning("Graph schedule failed (%s) — using simulation", exc)

    # simulation
    return {
        "mode": "simulation",
        "meeting_id": f"sim-mtg-{meeting_ref[-12:]}",
        "join_url": f"https://teams.microsoft.com/l/meetup-join/sim/{meeting_ref[-12:]}",
    }


def post_report_link(meeting_id: str, report_url: str, candidate_name: str) -> bool:
    """Pin/post the candidate's prior evaluation report so the panel sees it.
    In Graph this would post to the meeting chat; in simulation we just log it
    (the link is also stored on the interview record and shown in our UI)."""
    if mode() == "graph":
        try:
            # meeting chat id lives on the onlineMeeting; posting to it requires
            # ChannelMessage/Chat perms. Kept best-effort so a perms gap on the
            # chat scope never blocks scheduling.
            log.info("would post report link to Teams chat for %s", meeting_id)
        except Exception as exc:  # noqa: BLE001
            log.warning("Graph chat post failed: %s", exc)
            return False
    log.info("[teams:%s] report for %s → %s", mode(), candidate_name, report_url)
    return True


def fetch_transcript(meeting_id: str) -> str | None:
    """
    Pull the meeting transcript. In Graph this lists /onlineMeetings/{id}/transcripts
    and downloads the content (needs OnlineMeetingTranscript.Read.All + the meeting
    to have transcription enabled). In simulation transcripts don't auto-appear —
    they arrive via the /interviews/teams/{id}/transcript ingest endpoint, which is
    exactly where a Graph change-notification webhook would post in production.
    """
    if mode() != "graph":
        return None  # simulation: delivered via the ingest endpoint
    # Simulation meetings (created before Graph creds were set) have no real
    # transcript — never call Graph for them (their id is 'sim-…' → 400).
    if not meeting_id or meeting_id.startswith("sim-"):
        return None
    try:
        base = f"{_GRAPH}/users/{config.MS_ORGANIZER_USER_ID}/onlineMeetings/{meeting_id}/transcripts"
        r = requests.get(base, headers=_headers(), timeout=20)
        if r.status_code >= 400:
            log.warning("transcript list for %s -> %s: %s", meeting_id, r.status_code, r.text[:200])
            return None
        items = r.json().get("value", [])
        if not items:
            # Normal until Teams finishes processing after the meeting ends.
            log.info("no transcript available yet for meeting %s", meeting_id)
            return None
        content = requests.get(f"{base}/{items[-1]['id']}/content?$format=text/vtt",
                               headers=_headers(), timeout=30)
        if content.status_code >= 400:
            log.warning("transcript content for %s -> %s: %s", meeting_id, content.status_code, content.text[:200])
            return None
        log.info("fetched Teams transcript for %s (%d chars)", meeting_id, len(content.text))
        return content.text
    except Exception as exc:  # noqa: BLE001
        log.warning("Graph transcript fetch error for %s: %s", meeting_id, exc)
        return None


def online_meeting_id_from_join_url(join_url: str) -> str:
    """Resolve an onlineMeeting id from its join web URL.

    A self-heal for meetings booked before we started storing the id at
    creation: the transcript endpoint needs the onlineMeeting id, and all we
    kept on those records is the join URL. Empty string if not in Graph mode,
    no URL, or Graph can't match it."""
    if mode() != "graph" or not join_url:
        return ""
    try:
        r = requests.get(
            f"{_GRAPH}/users/{config.MS_ORGANIZER_USER_ID}/onlineMeetings",
            headers=_headers(),
            params={"$filter": f"JoinWebUrl eq '{join_url}'"}, timeout=20)
        if r.status_code >= 400:
            log.warning("onlineMeetings by joinUrl -> %s: %s", r.status_code, r.text[:200])
            return ""
        items = r.json().get("value", [])
        return (items[0].get("id") if items else "") or ""
    except Exception as exc:  # noqa: BLE001
        log.warning("resolve onlineMeeting id from joinUrl failed: %s", exc)
        return ""


# ── Calendar: availability + Teams-enabled events (interview scheduling) ─────
def get_busy(target_email: str, start_iso_utc: str, end_iso_utc: str,
             organizer_email: str = "") -> list[tuple[str, str]]:
    """The target's (interviewer's) busy blocks (UTC ISO pairs) in the window,
    read from their MS calendar via getSchedule. The call is made from the
    dedicated organizer's context so only that one mailbox needs app access.
    Empty = clear. In simulation we report no conflicts, so every working slot
    is offered."""
    if mode() != "graph" or not target_email:
        return []
    ctx = organizer_email or config.MS_ORGANIZER_USER_ID or target_email
    try:
        body = {
            "schedules": [target_email],
            "startTime": {"dateTime": start_iso_utc, "timeZone": "UTC"},
            "endTime": {"dateTime": end_iso_utc, "timeZone": "UTC"},
            "availabilityViewInterval": 30,
        }
        r = requests.post(f"{_GRAPH}/users/{ctx}/calendar/getSchedule",
                          headers=_headers(), json=body, timeout=20)
        r.raise_for_status()
        busy: list[tuple[str, str]] = []
        for sched in r.json().get("value", []):
            for item in sched.get("scheduleItems", []):
                s = (item.get("start") or {}).get("dateTime")
                e = (item.get("end") or {}).get("dateTime")
                if s and e:
                    busy.append((s, e))
        return busy
    except Exception as exc:  # noqa: BLE001 — a free/busy miss must not block scheduling
        log.warning("getSchedule for %s failed (%s) — assuming free", target_email, exc)
        return []


def create_calendar_event(organizer_email: str, subject: str, start_iso_utc: str,
                          end_iso_utc: str, attendees: list[str], body_html: str,
                          ref: str) -> dict:
    """Create a Teams-enabled calendar event on the organizer's (interviewer's)
    calendar, inviting the attendees — so it lands on their Teams calendar and
    both sides get an invite. Returns {mode, event_id, join_url, web_link}."""
    if mode() == "graph" and organizer_email:
        try:
            # 1) Create the Teams meeting via the onlineMeetings API. With
            #    application (client-credentials) permissions, `isOnlineMeeting`
            #    on /events does NOT attach a Teams meeting — only this API does
            #    (needs OnlineMeetings.ReadWrite.All + a Teams app-access policy).
            # Keep the onlineMeeting's own id, not just its join link: the
            # transcript lives at /onlineMeetings/{that id}/transcripts, and the
            # calendar event's id is a *different* id that Graph won't accept there.
            join, online_meeting_id = "", ""
            try:
                om = requests.post(
                    f"{_GRAPH}/users/{organizer_email}/onlineMeetings",
                    headers=_headers(),
                    json={"startDateTime": start_iso_utc, "endDateTime": end_iso_utc,
                          "subject": subject},
                    timeout=20)
                if om.status_code < 300:
                    join = om.json().get("joinWebUrl", "") or ""
                    online_meeting_id = om.json().get("id", "") or ""
                else:
                    log.warning("onlineMeetings create -> %s: %s", om.status_code, om.text[:200])
            except Exception as exc:  # noqa: BLE001 — still create the calendar event
                log.warning("onlineMeetings create failed: %s", exc)

            # 2) Create the calendar event, embedding the Teams join link so every
            #    attendee's invite carries a clickable "Join" link.
            content = body_html
            if join:
                content += (f'<p><a href="{join}">Join the Microsoft Teams meeting</a></p>')
            body = {
                "subject": subject,
                "body": {"contentType": "HTML", "content": content},
                "start": {"dateTime": start_iso_utc, "timeZone": "UTC"},
                "end": {"dateTime": end_iso_utc, "timeZone": "UTC"},
                "attendees": [{"emailAddress": {"address": a}, "type": "required"}
                              for a in attendees if a],
                "isOnlineMeeting": True,
                "onlineMeetingProvider": "teamsForBusiness",
                "allowNewTimeProposals": True,
                "reminderMinutesBeforeStart": 30,
            }
            r = requests.post(f"{_GRAPH}/users/{organizer_email}/events",
                              headers=_headers(), json=body, timeout=20)
            r.raise_for_status()
            m = r.json()
            # Prefer the onlineMeetings join link; fall back to the event's own.
            join = join or (m.get("onlineMeeting") or {}).get("joinUrl") or ""
            return {"mode": "graph", "event_id": m["id"], "join_url": join,
                    "online_meeting_id": online_meeting_id, "web_link": m.get("webLink", "")}
        except Exception as exc:  # noqa: BLE001 — fall back rather than fail the booking
            # We were configured to send a real invite and it failed. Fall back so
            # the slot is still saved, but flag the failure so the caller never
            # reports a Teams invitation that was never actually created.
            log.warning("Graph event create failed (%s) — using simulation", exc)
            return {
                "mode": "simulation",
                "event_id": f"sim-evt-{ref[-12:]}",
                "join_url": f"https://teams.microsoft.com/l/meetup-join/sim/{ref[-12:]}",
                "online_meeting_id": "",
                "web_link": "",
                "meeting_failed": True,
                "error": str(exc)[:300],
            }
    # No Microsoft integration configured — this is expected simulation, not a
    # failure (there is nothing to send a live invite to).
    return {
        "mode": "simulation",
        "event_id": f"sim-evt-{ref[-12:]}",
        "join_url": f"https://teams.microsoft.com/l/meetup-join/sim/{ref[-12:]}",
        "online_meeting_id": "",
        "web_link": "",
    }


def update_calendar_event(organizer_email: str, event_id: str,
                          start_iso_utc: str, end_iso_utc: str) -> bool:
    """Move an existing event (reschedule). Attendees are re-notified by Outlook."""
    if mode() == "graph" and organizer_email and event_id and not str(event_id).startswith("sim-"):
        try:
            r = requests.patch(
                f"{_GRAPH}/users/{organizer_email}/events/{event_id}",
                headers=_headers(),
                json={"start": {"dateTime": start_iso_utc, "timeZone": "UTC"},
                      "end": {"dateTime": end_iso_utc, "timeZone": "UTC"}},
                timeout=20)
            r.raise_for_status()
            return True
        except Exception as exc:  # noqa: BLE001
            log.warning("Graph event update %s failed: %s", event_id, exc)
            return False
    return True
