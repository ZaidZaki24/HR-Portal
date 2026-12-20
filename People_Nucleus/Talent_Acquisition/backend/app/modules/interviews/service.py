"""
Adaptive interview engine: session state machine + next-question selection.

Live path (fast): start -> answer -> answer -> complete. Heavy evaluation is
handed to the worker via SQS on complete, so the API stays responsive.
"""
import logging

from app.core import config
from app.db import facade as db
from app.infra.llm import provider as bedrock  # provider-agnostic; see llm.py
from app.infra.llm import prompts
from app.infra.storage import media
from app.modules.interviews import tasks as interactive_tasks
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo, extract_json_block

log = logging.getLogger("moxiv.interview")


import re

# Hard ceiling on how long a spoken question can be (fits ~3-4 lines on the
# candidate's panel). The prompt asks for this too; this guarantees it.
QUESTION_MAX_WORDS = int(config.__dict__.get("QUESTION_MAX_WORDS", 38))


def _tighten(q: dict, max_words: int = QUESTION_MAX_WORDS) -> dict:
    """
    Enforce short, single questions no matter how verbose the model gets.

    Models still write long, multi-part questions ("...? And what breaks first?
    How do you decide?"). Two guards: drop everything after the first question,
    and cap the length — keeping the trailing sentences (which carry the actual
    question) so the candidate always sees one short, self-contained question.
    """
    text = " ".join((q.get("question") or "").split())   # collapse whitespace/newlines
    if not text:
        return q

    # 1. one question only — cut anything after the first '?'
    if text.count("?") > 1:
        text = text[: text.find("?") + 1].strip()

    # 2. length cap — keep the last sentences up to the budget (the question
    #    lives at the end; the setup sentence is kept only if it fits).
    if len(text.split()) > max_words:
        sentences = re.split(r"(?<=[.?!])\s+", text)
        kept: list[str] = []
        wc = 0
        for s in reversed(sentences):
            sc = len(s.split())
            if kept and wc + sc > max_words:
                break
            kept.insert(0, s)
            wc += sc
        text = " ".join(kept).strip()

    q["question"] = text
    return q


def _load_job_bundle(tenant_id: str, job_id: str):
    job = from_dynamo(db.tenant_get(config.T_JOBS, tenant_id, "job_id", job_id)) or {}
    return job, _competencies(tenant_id, job_id)


def _competencies(tenant_id: str, job_id: str) -> list[dict]:
    return [from_dynamo(c) for c in
            db.query_prefix(config.T_COMPETENCIES, tenant_id, f"{job_id}#")]


def start(tenant_id: str, candidate_id: str, job_id: str) -> dict:
    job, comps = _load_job_bundle(tenant_id, job_id)
    profile = from_dynamo(db.tenant_get(config.T_PROFILES, tenant_id, "candidate_id", candidate_id))

    interview_id = new_id("intv")
    language = job.get("language") or config.INTERVIEW_LANGUAGE
    prefix, volatile = prompts.build_first_question_prompt(job, comps, profile, language)
    raw = bedrock.generate_question(prefix, volatile)
    q = extract_json_block(raw)
    if not q:
        log.error("intro question JSON unparseable — serving fallback. Raw: %s", (raw or "")[:400])
        q = {"question": "Please introduce yourself and your relevant experience.",
             "competency_id": comps[0]["competency_id"] if comps else None,
             "difficulty": "easy"}
    # the intro carries a self-introduction + the ask, so allow a bit more room
    q = _tighten(q, max_words=55)
    q["question_id"] = new_id("q")

    channel = {}
    try:
        channel = media.create_webrtc_channel(interview_id)
    except Exception as exc:  # noqa: BLE001
        log.warning("WebRTC channel not created: %s", exc)

    audio = {}
    try:
        audio = media.synth_question(q["question"], tenant_id, interview_id, 1)
    except Exception as exc:  # noqa: BLE001
        log.warning("Polly synth failed: %s", exc)

    total_questions = job.get("total_questions", config.DEFAULT_TOTAL_QUESTIONS)

    # Decide up front which interactive exercises this interview will contain.
    # Planning at the start (rather than per answer) keeps them evenly spread
    # and means the candidate never gets two in a row because of a coin flip.
    task_plan = []
    if config.INTERACTIVE_TASKS_ENABLED:
        try:
            task_plan = interactive_tasks.plan_tasks(job, profile, total_questions)
        except Exception as exc:  # noqa: BLE001 — never block the interview
            log.warning("interactive task planning failed: %s", exc)

    item = {
        "tenant_id": tenant_id, "interview_id": interview_id,
        "candidate_id": candidate_id, "job_id": job_id,
        "status": "IN_PROGRESS",
        "total_questions": total_questions,
        "language": language,
        "history": [], "pending_question": q,
        "task_plan": task_plan, "task_results": [], "pending_task": None,
        "webrtc": channel, "started_at": now_iso(),
    }
    db.put(config.T_INTERVIEWS, to_dynamo(item))
    return {
        "interview_id": interview_id,
        "webrtc": channel,
        "transcribe": media.transcribe_stream_config(language),
        "question": q,
        "language": language,                       # browser speech-recognition locale
        "total_questions": item["total_questions"],
        "answer_seconds": config.ANSWER_SECONDS,
        **audio,
    }


def answer(tenant_id: str, interview_id: str, question_id: str, transcript: str) -> dict:
    intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant_id, "interview_id", interview_id))
    if not intv:
        raise ValueError("interview not found")
    if intv["status"] != "IN_PROGRESS":
        return {"completed": True}

    # Per-interview inference ceiling (OWASP LLM06). A valid session must not be
    # replayable into unbounded model spend; each answer costs at least one
    # call. Counted on the interview record so it survives restarts and is not
    # defeated by changing IP.
    calls = int(intv.get("llm_calls") or 0)
    if calls >= config.INTERVIEW_MAX_LLM_CALLS:
        log.warning("interview %s hit the LLM call ceiling (%s)", interview_id, calls)
        raise ValueError(
            "This interview has reached its processing limit. "
            "Please contact the recruiter.")
    db.update(config.T_INTERVIEWS,
              {"tenant_id": tenant_id, "interview_id": interview_id},
              "SET llm_calls = if_not_exists(llm_calls, :z) + :one",
              {":one": 1, ":z": 0})

    pending = intv.get("pending_question") or {}
    history = intv.get("history", [])

    if pending.get("merges_into_task") and history:
        # The discussion of an exercise belongs to that exercise, not to a
        # question of its own. Folding it into the same history entry is what
        # keeps an interview at 10 questions — otherwise every exercise quietly
        # consumed two slots and the candidate answered eight real questions.
        last = history[-1]
        last["followup_question"] = pending.get("question")
        last["followup_answer"] = (transcript or "").strip()
        last["answer"] = f'{last.get("answer", "")}\n\n[on being asked "{pending.get("question")}"] ' \
                         f'{(transcript or "").strip()}'
        history[-1] = last
    else:
        history.append({
            "question_id": question_id,
            "question": pending.get("question"),
            "competency_id": pending.get("competency_id"),
            "answer": (transcript or "").strip(),
            "ts": now_iso(),
        })

    total = intv.get("total_questions", config.DEFAULT_TOTAL_QUESTIONS)
    if len(history) >= total:
        db.update(config.T_INTERVIEWS,
                  {"tenant_id": tenant_id, "interview_id": interview_id},
                  "SET history = :h, pending_question = :n",
                  {":h": to_dynamo(history), ":n": None})
        return {"next_question": None, "completed": True}

    job, comps = _load_job_bundle(tenant_id, intv["job_id"])
    profile = from_dynamo(db.tenant_get(config.T_PROFILES, tenant_id, "candidate_id", intv["candidate_id"]))
    language = intv.get("language") or config.INTERVIEW_LANGUAGE

    # An interactive exercise may be due instead of the next question. The
    # avatar introduces it in its own voice, so the transition sounds like the
    # interviewer choosing to go practical rather than a screen appearing.
    slot = interactive_tasks.due_task(intv.get("task_plan"), len(history))
    if slot:
        task = interactive_tasks.build_task(
            slot["key"], job, profile, history, language)
        if task:
            audio = {}
            try:
                audio = media.synth_question(
                    task.get("intro") or task["prompt"], tenant_id, interview_id,
                    f"task{len(history)}")
            except Exception as exc:  # noqa: BLE001
                log.warning("Polly synth failed for task intro: %s", exc)
            plan = intv.get("task_plan") or []
            for p in plan:
                if p.get("key") == slot["key"]:
                    p["status"] = "served"
            db.update(config.T_INTERVIEWS,
                      {"tenant_id": tenant_id, "interview_id": interview_id},
                      "SET history = :h, pending_task = :t, task_plan = :p",
                      {":h": to_dynamo(history), ":t": to_dynamo(task),
                       ":p": to_dynamo(plan)})
            return {"task": task, "completed": False,
                    "answer_seconds": config.TASK_SECONDS, **audio}
        # Generation failed — drop the slot and carry on with a normal
        # question rather than stalling the interview on a blank screen.
        log.warning("task %s could not be generated; continuing with questions",
                    slot["key"])
        for p in intv.get("task_plan") or []:
            if p.get("key") == slot["key"]:
                p["status"] = "skipped"
    prefix, volatile = prompts.build_followup_prompt(job, comps, profile, history, total, language)
    raw = bedrock.generate_followup(prefix, volatile)
    q = extract_json_block(raw)
    if not q:
        # The generic fallback is a real degradation — the candidate gets a bland
        # question instead of one built from their CV. Never let it pass silently.
        log.error("followup JSON unparseable for %s (q%s) — serving fallback. Raw: %s",
                  interview_id, len(history) + 1, (raw or "")[:400])
        q = {"question": "Can you walk me through a concrete example from your experience?",
             "competency_id": comps[0]["competency_id"] if comps else None,
             "difficulty": "medium"}
    q = _tighten(q)
    q["question_id"] = new_id("q")

    audio = {}
    try:
        audio = media.synth_question(q["question"], tenant_id, interview_id, len(history) + 1)
    except Exception as exc:  # noqa: BLE001
        log.warning("Polly synth failed: %s", exc)

    db.update(config.T_INTERVIEWS,
              {"tenant_id": tenant_id, "interview_id": interview_id},
              "SET history = :h, pending_question = :q",
              {":h": to_dynamo(history), ":q": to_dynamo(q)})
    return {"next_question": q, "completed": False,
            "answer_seconds": config.ANSWER_SECONDS, **audio}


def submit_task(tenant_id: str, interview_id: str, task_id: str,
                submission: dict, spoken: str = "") -> dict:
    """
    Score a completed interactive exercise and return the interviewer's
    follow-up.

    The follow-up is the point of the whole feature: the exercise output alone
    says little, and asking the candidate to justify their choices is what
    separates someone who reasoned from someone who guessed. It is asked in the
    avatar's voice and recorded in the same history the evaluator reads, so the
    task and the discussion of it stay attached to each other.
    """
    intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant_id, "interview_id", interview_id))
    if not intv:
        raise ValueError("interview not found")
    task = intv.get("pending_task") or {}
    if not task or (task_id and task.get("task_id") != task_id):
        raise ValueError("no matching task in progress")

    job, _comps = _load_job_bundle(tenant_id, intv["job_id"])
    result = interactive_tasks.evaluate_task(task, submission or {}, spoken, job)

    results = intv.get("task_results") or []
    results.append(result)

    history = intv.get("history", [])
    history.append({
        "question_id": task.get("task_id"),
        "question": f"[interactive exercise] {task.get('title')}: {task.get('prompt','')}",
        "competency_id": None,
        "answer": (spoken or "").strip() or f"[submitted] {str(submission)[:1200]}",
        "kind": "task",
        "task_key": task.get("key"),
        "ts": now_iso(),
    })

    followup = (result.get("followup_question")
                or "Walk me through why you approached it that way.")
    q = {"question": followup, "competency_id": None, "difficulty": "medium",
         "question_id": new_id("q"), "after_task": task.get("key"),
         # Answered inside the exercise's slot — see answer().
         "merges_into_task": True}

    audio = {}
    try:
        audio = media.synth_question(followup, tenant_id, interview_id,
                                     f"tfu{len(history)}")
    except Exception as exc:  # noqa: BLE001
        log.warning("Polly synth failed for task follow-up: %s", exc)

    db.update(config.T_INTERVIEWS,
              {"tenant_id": tenant_id, "interview_id": interview_id},
              "SET history = :h, task_results = :r, pending_task = :n, pending_question = :q",
              {":h": to_dynamo(history), ":r": to_dynamo(results),
               ":n": None, ":q": to_dynamo(q)})
    return {"next_question": q, "completed": False,
            "answer_seconds": config.ANSWER_SECONDS,
            "task_feedback": {"summary": result.get("summary"),
                              "average": result.get("average")},
            **audio}


def mark_evaluating(tenant_id: str, interview_id: str):
    db.update(config.T_INTERVIEWS,
              {"tenant_id": tenant_id, "interview_id": interview_id},
              "SET #s = :s, completed_at = :t",
              {":s": "EVALUATING", ":t": now_iso()}, names={"#s": "status"})


def _num(v):
    """Numeric or None — projected JSON scalars arrive as text."""
    if v is None or v == "":
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return int(f) if f.is_integer() else f


def _name_from_email(email: str) -> str:
    return (email.split("@")[0].replace(".", " ").replace("_", " ").title()
            if isinstance(email, str) and "@" in email else (email or ""))


def _pkt_label(scheduled_at: str | None) -> str:
    """The scheduled time rendered in PKT (the business time zone every interview
    is shown in). Stored UTC; shown where the people are."""
    if not scheduled_at:
        return ""
    from datetime import datetime, timedelta, timezone
    try:
        dt = datetime.fromisoformat(str(scheduled_at).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        pkt = dt.astimezone(timezone(timedelta(hours=5)))
        return pkt.strftime("%A, %d %B %Y · %I:%M %p")
    except Exception:  # noqa: BLE001
        return ""


def panel_interview_summary(tenant_id: str, candidate_id: str) -> dict | None:
    """The candidate's Panel Interview (round-2 MS Teams), joined with its result —
    what the candidate card's 'Panel Interview' tab shows. None if the candidate
    has not reached the panel stage. Carries just enough to render the card inline;
    the full report stays at /evaluation/{interview_id}."""
    rows = [from_dynamo(i) for i in db.tenant_query(config.T_INTERVIEWS, tenant_id)]
    panels = [r for r in rows if r.get("candidate_id") == candidate_id
              and r.get("mode") == "TEAMS" and int(r.get("round") or 0) == 2]
    if not panels:
        return None
    intv = sorted(panels, key=lambda r: str(r.get("created_at") or ""))[-1]
    iid = intv["interview_id"]
    res = from_dynamo(db.tenant_get(config.T_RESULTS, tenant_id, "interview_id", iid)) or {}
    points = lambda key: [p.get("point") for p in (res.get(key) or [])
                          if isinstance(p, dict) and p.get("point")][:4]

    # Who is on the invite: the candidate plus every panellist. Shown so HR can
    # confirm the attendee list, not just that a record exists.
    panel_emails = [e for e in (intv.get("interviewers") or []) if isinstance(e, str) and "@" in e]
    participants = []
    if intv.get("candidate_name") or intv.get("candidate_email"):
        participants.append({"name": intv.get("candidate_name") or "Candidate",
                             "email": intv.get("candidate_email") or "", "role": "Candidate"})
    for e in panel_emails:
        participants.append({"name": _name_from_email(e), "email": e, "role": "Interviewer"})

    # The honest invitation status. Older records booked before this was tracked
    # have no `invite`; infer a safe default from the stored Teams mode so they
    # never claim a live invite they can't prove.
    invite = intv.get("invite")
    if not isinstance(invite, dict):
        if intv.get("scheduled_at"):
            mode = intv.get("teams_mode") or ""
            invite = ({"status": "sent", "sent": True, "live": True, "meeting_created": True,
                       "message": "The Microsoft Teams invitation was sent."}
                      if mode == "graph" else
                      {"status": "simulated", "sent": False, "live": False, "meeting_created": True,
                       "message": "Simulation mode — no live Microsoft Teams invite was sent."})
        else:
            invite = None

    return {
        "interview_id": iid,
        "round": 2,
        "status": intv.get("teams_status") or intv.get("status"),
        "scheduled_at": intv.get("scheduled_at"),
        "when_label": _pkt_label(intv.get("scheduled_at")),
        "timezone": "Pakistan Standard Time (PKT, UTC+5)",
        "minutes": _num(intv.get("minutes")),
        "interviewer_name": intv.get("panel_label") or intv.get("interviewer_name"),
        "interviewers": panel_emails,
        "participants": participants,
        "join_url": intv.get("join_url"),
        "invite": invite,
        "has_transcript": bool((intv.get("transcript") or "").strip()),
        "evaluated": bool(res),
        "overall_score": _num(res.get("overall_score")),
        "recommendation": res.get("recommendation"),
        "recommendation_confidence": res.get("recommendation_confidence"),
        "strengths": points("strengths"),
        "weaknesses": points("weaknesses"),
        "evaluated_at": res.get("evaluated_at"),
        "report_url": f"/evaluation/{iid}",
    }


def list_for_tenant(tenant_id: str) -> list[dict]:
    """
    Every interview for the admin's Interviews tab, newest first.

    Joins in the candidate, the role, the score and the integrity flags so the
    list is readable without N round-trips from the browser. Jobs and candidates
    are looked up once into dicts rather than per row.
    """
    # Projected, not fetched whole. An interview document carries the full
    # question/answer history and a result document carries the entire
    # evaluation payload — four result rows alone were 112KB. This screen shows
    # a score and a progress bar, so it asks for scalars and array lengths and
    # leaves the transcripts in the database.
    rows = db.project(
        config.T_INTERVIEWS, tenant_id,
        ["interview_id", "candidate_id", "job_id", "status", "started_at",
         "completed_at", "total_questions", "language", "recording_key"],
        lengths=["history"])
    if not rows:
        return []

    # An IN_PROGRESS row that hasn't been touched for hours is not "live" — the
    # candidate closed the tab. Reporting it as live inflates the Live Now count
    # forever, so age it out for display.
    from datetime import datetime, timezone, timedelta
    stale_before = datetime.now(timezone.utc) - timedelta(seconds=config.INTERVIEW_STALE_SECONDS)

    def _display_status(r: dict) -> str:
        status = r.get("status")
        if status != "IN_PROGRESS":
            return status
        started = r.get("started_at")
        try:
            if started and datetime.fromisoformat(started) < stale_before:
                return "ABANDONED"
        except ValueError:
            pass
        return status

    jobs = {j["job_id"]: j for j in
            db.project(config.T_JOBS, tenant_id, ["job_id", "title"])}
    cands = {c["candidate_id"]: c for c in
             db.project(config.T_CANDIDATES, tenant_id,
                        ["candidate_id", "name", "cnic"])}
    results = {r["interview_id"]: r for r in
               db.project(config.T_RESULTS, tenant_id,
                          ["interview_id", "overall_score", "recommendation"])}
    integrities = {g["interview_id"]: g for g in
                   db.project(config.T_INTEGRITY, tenant_id,
                              ["interview_id", "integrity_score", "flag_level"],
                              lengths=["events"])}

    out = []
    for r in rows:
        iid = r.get("interview_id")
        cand = cands.get(r.get("candidate_id"), {})
        job = jobs.get(r.get("job_id"), {})
        total = int(r.get("total_questions") or config.DEFAULT_TOTAL_QUESTIONS)
        answered = int(r.get("history_count") or 0)

        result = results.get(iid, {})
        integ = integrities.get(iid, {})

        out.append({
            "interview_id": iid,
            "candidate_id": r.get("candidate_id"),
            "candidate_name": cand.get("name") or "Unknown candidate",
            "cnic": cand.get("cnic"),
            "job_id": r.get("job_id"),
            "job_title": job.get("title") or "—",
            # IN_PROGRESS | ABANDONED | EVALUATING | COMPLETED
            "status": _display_status(r),
            "answered": answered,
            "total_questions": total,
            "progress": round(answered / total * 100) if total else 0,
            "language": r.get("language") or config.INTERVIEW_LANGUAGE,
            "started_at": r.get("started_at"),
            "completed_at": r.get("completed_at"),
            # JSON_VALUE hands back strings; the UI does arithmetic on these.
            "overall_score": _num(result.get("overall_score")),
            "recommendation": result.get("recommendation"),
            "integrity_score": _num(integ.get("integrity_score")),
            "flag_level": integ.get("flag_level"),
            "flags": int(integ.get("events_count") or 0),
            "has_recording": bool(r.get("recording_key")),
        })

    out.sort(key=lambda x: x.get("started_at") or "", reverse=True)
    return out


def status(tenant_id: str, interview_id: str) -> dict:
    intv = from_dynamo(db.tenant_get(config.T_INTERVIEWS, tenant_id, "interview_id", interview_id))
    if not intv:
        raise ValueError("interview not found")
    return {"interview_id": interview_id, "status": intv["status"],
            "answered": len(intv.get("history", [])),
            "total": intv.get("total_questions")}
