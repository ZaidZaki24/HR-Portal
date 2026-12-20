"""
The adaptive interview: session state machine + next-question selection.

    register -> start -> answer ... answer -> complete -> (evaluation)

An interview is one document (see db.py). It carries a snapshot of the role
taken at registration, so editing or deleting a role later never changes what
a past candidate was measured against.

Every step that mutates an interview runs under that interview's own lock. A
double-clicked "Submit" or a retried request would otherwise append the same
answer twice, or two answers against one question.
"""
import logging
import re
import threading
from collections import defaultdict

from app import config, db
from app.interview import environment, integrity, tts
from app.interview import tasks as interactive_tasks
from app.llm import prompts
from app.llm import provider as llm
from app.utils import extract_json_block, new_id, now_iso

log = logging.getLogger("interview.engine")

# Hard ceiling on a spoken question (~3-4 lines on the candidate's panel). The
# prompt asks for this too; this guarantees it.
# A real scenario question needs room: the setup, the complication, then the
# ask. 38 words could not hold one, so questions were arriving as bare "what
# would you do" one-liners. 80 is about 30 seconds spoken, which is the limit
# before a listener loses the thread of a question they cannot re-read.
QUESTION_MAX_WORDS = 80
# A short question (see short_question_slots) is trimmed past this.
SHORT_QUESTION_MAX_WORDS = 32
# Share of the questions asked short: 3-4 of a 10-question interview, so the
# candidate isn't holding a long spoken scenario in their head every time.
SHORT_QUESTION_SHARE = 0.35

_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)
_locks_guard = threading.Lock()


def _lock(interview_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks[interview_id]


class InterviewError(ValueError):
    """A problem the candidate can be told about (shown as a 400/409)."""


class ServiceUnavailable(RuntimeError):
    """
    The language model cannot be reached (bad key, outage). Shown as a 503.

    Raised before an interview starts so the candidate's one attempt is not
    spent on canned fallback questions — which is what happened while the
    production key was invalid: every question was the same generic prompt,
    no exercises ran, and the score was a placeholder.
    """


# ── Role → the job context the prompts expect ──────────────────────────────
def _level(years) -> str:
    try:
        y = float(years or 0)
    except (TypeError, ValueError):
        y = 0
    if y < 3:
        return "Junior (0-2 years)"
    if y < 6:
        return "Mid-level (3-5 years)"
    if y < 10:
        return "Senior (6-9 years)"
    return "Lead / principal (10+ years)"


def _cv_title(profile: dict) -> str:
    """The candidate's own job title — only if the CV really says it."""
    title = " ".join(str(profile.get("current_title") or "").split())
    # "Digital Marketing Manager, Daraz (2021-2025)" → "Digital Marketing Manager"
    title = re.split(r"\s[-|–—•]\s|[|(,@]|\s+at\s+|\d", title)[0].strip(" .-")[:80]
    excerpt = str(profile.get("cv_excerpt") or "").lower()
    words = [w for w in re.split(r"\W+", title.lower()) if len(w) > 1]
    if title and words and all(w in excerpt for w in words):
        return title
    return str(profile.get("technical_domain") or "").strip()[:80]


def role_snapshot(role: dict, profile: dict | None = None) -> dict:
    """
    The job the interview is for, frozen at registration.

    A "general" (cv_based) role has no job of its own: the interview is shaped
    by the candidate's CV — their title, seniority and strongest skills become
    the role they are interviewed for, so a marketer is asked about marketing
    and an engineer about engineering.
    """
    snap = {
        "role_id": role.get("role_id"),
        "title": role.get("title") or "Open role",
        "department": role.get("department") or "",
        "experience_level": role.get("experience_level") or "",
        "description": role.get("description") or "",
        "required_skills": list(role.get("required_skills") or []),
        "total_questions": int(role.get("total_questions") or config.DEFAULT_TOTAL_QUESTIONS),
        "language": role.get("language") or config.INTERVIEW_LANGUAGE,
        "cv_based": bool(role.get("cv_based")),
    }
    if snap["cv_based"]:
        p = profile or {}
        title = _cv_title(p)
        snap.update({
            "title": title or "General interview",
            "department": "",
            "experience_level": _level(p.get("experience_years")) if p.get("experience_years") else "",
            "required_skills": [s for s in (p.get("skills") or []) if str(s).strip()][:5],
            "description": ("A general interview tailored to this candidate's own background. Probe "
                            "the work, projects and skills they list on their CV, at the level of "
                            "seniority it shows." + (f" Their field: {title}." if title else "")),
        })
    return snap


def competencies_for(role: dict) -> list[dict]:
    """
    The role's scoring rubric: one equally weighted competency per required
    skill. A role with no skills listed is scored on overall fit.
    """
    skills = [s.strip() for s in role.get("required_skills") or [] if s.strip()][:10]
    if not skills:
        return [{"competency_id": "c1", "competency": "Overall ability", "weightage": 1,
                 "pass_threshold": 50,
                 "rubric": f"Overall ability to succeed as {role.get('title') or 'this role'}"}]
    return [{"competency_id": f"c{i}", "competency": s, "weightage": 1, "pass_threshold": 50}
            for i, s in enumerate(skills, start=1)]


# ── Question hygiene ───────────────────────────────────────────────────────
def _tighten(q: dict, max_words: int = QUESTION_MAX_WORDS) -> dict:
    """
    Keep the question whole, and only trim it if the model rambles.

    This used to cut everything after the first "?", which destroyed exactly the
    questions worth asking: a scenario sets the scene, adds the complication and
    then asks. Cutting at the first question mark threw the scenario away and
    left a bare one-liner. Now the whole thing is kept, and if it runs past the
    budget the trailing sentences win, because that is where the ask lives.
    """
    text = " ".join((q.get("question") or "").split())
    if not text:
        return q
    if len(text.split()) > max_words:
        kept: list[str] = []
        wc = 0
        for s in reversed(re.split(r"(?<=[.?!])\s+", text)):
            sc = len(s.split())
            if kept and wc + sc > max_words:
                break
            kept.insert(0, s)
            wc += sc
        text = " ".join(kept).strip()
    q["question"] = text
    return q


def _cv_fallback_question(profile: dict | None, history: list[dict]) -> str:
    """
    Asked when the model can't produce the next question in time. Still about
    this candidate: a CV project not yet raised, else a skill, else generic.
    """
    asked = " ".join(str(h.get("question") or "") for h in history or []).lower()
    p = profile or {}
    for pr in p.get("projects") or []:
        name = str((pr.get("name") if isinstance(pr, dict) else pr) or "").strip()
        if name and name.lower() not in asked:
            return (f"Your CV mentions {name}. What was the hardest decision you made on it, "
                    "and what would you do differently now?")
    for skill in p.get("skills") or []:
        skill = str(skill).strip()
        if skill and skill.lower() not in asked:
            return (f"Tell me about the last time you used {skill} on a real problem. "
                    "What made it hard, and how did you get past it?")
    return ("Can you walk me through a concrete example from your experience "
            "where you had to solve a difficult problem?")


def short_question_slots(total: int) -> set[int]:
    """
    Which question numbers are asked short, spread evenly through the
    interview. Never the opening introduction question, nor the general
    reasoning puzzle, which needs its setup.
    """
    pool = [n for n in range(2, total + 1)
            if not (config.REASONING_QUESTION_ENABLED and n == config.REASONING_QUESTION_AT)]
    want = min(len(pool), max(1, round(total * SHORT_QUESTION_SHARE)))
    if not want:
        return set()
    step = len(pool) / want
    return {pool[int(i * step + step / 2)] for i in range(want)}


def _question_number(intv: dict) -> int:
    """1-based number of the question now on screen."""
    pending = intv.get("pending_question") or {}
    answered = len(intv.get("history") or [])
    # A follow-up on an exercise shares that exercise's slot.
    return answered if pending.get("merges_into_task") and answered else answered + 1


def question_number(intv: dict) -> int:
    """The question now on screen (1-based), for the answer gate."""
    return _question_number(intv)


def _payload(intv: dict, **extra) -> dict:
    if extra.get("task"):
        extra["task"] = interactive_tasks.public(extra["task"])   # never the answer key
    return {
        "interview_id": intv["interview_id"],
        "total_questions": intv["total_questions"],
        "question_number": _question_number(intv),
        "language": intv["language"],
        "answer_seconds": config.ANSWER_SECONDS,
        "flags": integrity.flags_so_far(intv["interview_id"]),
        "completed": False,
        **extra,
    }


def _count_llm_call(intv: dict) -> None:
    """Per-interview inference ceiling, so a session can't be replayed into unbounded spend."""
    calls = int(intv.get("llm_calls") or 0)
    if calls >= config.INTERVIEW_MAX_LLM_CALLS:
        log.warning("interview %s hit the LLM call ceiling (%s)", intv["interview_id"], calls)
        raise InterviewError("This interview has reached its processing limit. "
                             "Please contact the hiring team.")
    intv["llm_calls"] = calls + 1


def _save(intv: dict) -> None:
    intv["last_activity_at"] = now_iso()
    db.put("interviews", intv["interview_id"], intv)


def _load(interview_id: str) -> dict:
    intv = db.get("interviews", interview_id)
    if not intv:
        raise InterviewError("Interview not found")
    return intv


# ── Lifecycle ──────────────────────────────────────────────────────────────
def register(role: dict, name: str, email: str, phone: str,
             profile: dict, cv_key: str | None, cv_filename: str | None,
             client_ip: str = "", user_agent: str = "",
             cnic: str = "", source: str = "public", external_ref: str = "") -> dict:
    """
    `cnic` set means a scheduled interview: the candidate gets in with their
    invitation link AND this CNIC (security.py). `source` says who created it
    (public page, a CV added through the API, or the API client's name) and
    `external_ref` is that system's own id for it, e.g. the Nucleus application.
    """
    snap = role_snapshot(role, profile)
    interview_id = new_id("intv")
    intv = {
        "interview_id": interview_id,
        "status": "REGISTERED",
        "candidate": {"name": name, "email": email, "phone": phone, **({"cnic": cnic} if cnic else {})},
        "source": source,
        "external_ref": external_ref,
        "role_id": snap["role_id"],
        "role": snap,
        "competencies": competencies_for(snap),
        "profile": profile or {},
        "cv_key": cv_key,
        "cv_filename": cv_filename,
        "total_questions": snap["total_questions"],
        "language": snap["language"],
        "history": [],
        "pending_question": None,
        "task_plan": [],
        "task_results": [],
        "pending_task": None,
        "llm_calls": 0,
        "consent_at": now_iso(),
        "client_ip": client_ip,
        "user_agent": user_agent[:200],
        "created_at": now_iso(),
    }
    _save(intv)
    return intv


def start(interview_id: str) -> dict:
    """
    Open the interview and serve question 1 — or, if it is already under way
    (the candidate refreshed the page), resume exactly where they were.
    """
    with _lock(interview_id):
        intv = _load(interview_id)
        status = intv["status"]
        if status in ("EVALUATING", "COMPLETED", "EVAL_FAILED"):
            return {"interview_id": interview_id, "completed": True}

        if status == "IN_PROGRESS":
            if intv.get("pending_task"):
                task = intv["pending_task"]
                return _payload(intv, task=task, answer_seconds=config.TASK_SECONDS,
                                resumed=True,
                                **tts.synth(task.get("intro") or task.get("prompt"),
                                            interview_id, f"resume-task-{task['task_id']}"))
            if intv.get("pending_question"):
                q = intv["pending_question"]
                return _payload(intv, question=q, resumed=True,
                                **tts.synth(q["question"], interview_id, f"resume-{q['question_id']}"))

        env_status = environment.status(interview_id)
        if config.ENV_VERIFICATION_REQUIRED and env_status not in ("PASSED", "FAILED"):
            raise InterviewError("Please complete the environment verification first.")
        if env_status == "FAILED":
            integrity.add_event(interview_id, "environment_unverified", {})

        job, comps, profile = intv["role"], intv["competencies"], intv["profile"]
        language = intv["language"]
        _count_llm_call(intv)
        prefix, volatile = prompts.build_first_question_prompt(job, comps, profile, language)
        try:
            q = extract_json_block(llm.generate_question(prefix, volatile))
        except Exception as exc:  # noqa: BLE001
            # The model is unreachable, not merely sloppy: don't start. The
            # interview stays REGISTERED and the candidate can try again.
            log.error("first question generation failed — interview %s NOT started: %s",
                      interview_id, exc)
            raise ServiceUnavailable(
                "We're having a temporary technical problem starting your interview. "
                "Your interview has not been used — please try again in a few minutes.") from exc
        if not q or not q.get("question"):
            log.error("intro question unusable — serving the fallback greeting")
            q = {"question": (f"Hello, I'm your AI interviewer for the {job['title']} role. "
                              "To begin, please introduce yourself and tell me about the work "
                              "you're most proud of."),
                 "competency_id": comps[0]["competency_id"], "difficulty": "easy"}
        # The greeting carries a self-introduction plus the ask, so allow more room.
        q = _tighten(q, max_words=55)
        q["question_id"] = new_id("q")

        # Decide the practical exercises up front, so they are spread evenly
        # and never land back to back.
        if config.INTERACTIVE_TASKS_ENABLED:
            try:
                intv["task_plan"] = interactive_tasks.plan_tasks(
                    job, profile, intv["total_questions"], seed=interview_id)
            except Exception as exc:  # noqa: BLE001 — never block the interview
                log.warning("interactive task planning failed: %s", exc)

        intv.update({"status": "IN_PROGRESS", "pending_question": q, "started_at": now_iso()})
        _save(intv)
        return _payload(intv, question=q, **tts.synth(q["question"], interview_id, q["question_id"]))


def answer(interview_id: str, question_id: str, transcript: str) -> dict:
    with _lock(interview_id):
        intv = _load(interview_id)
        if intv["status"] != "IN_PROGRESS":
            return {"interview_id": interview_id, "completed": True}

        pending = intv.get("pending_question") or {}
        if pending.get("question_id") != question_id:
            # A retry of an answer we already took, or an answer to a question
            # that is no longer on screen. Hand back the current state instead
            # of recording anything twice.
            if intv.get("pending_task"):
                return _payload(intv, task=intv["pending_task"], answer_seconds=config.TASK_SECONDS)
            return _payload(intv, next_question=pending) if pending else \
                {"interview_id": interview_id, "completed": True}

        spoken = (transcript or "").strip()[:config.INTERVIEW_MAX_ANSWER_CHARS]
        history = intv.get("history") or []
        if pending.get("merges_into_task") and history:
            # The discussion of an exercise belongs to that exercise's slot, so
            # an interview with exercises is still the advertised length.
            last = history[-1]
            last["followup_question"] = pending.get("question")
            last["followup_answer"] = spoken
            last["answer"] = f'{last.get("answer", "")}\n\n[on being asked "{pending.get("question")}"] {spoken}'
        else:
            history.append({
                "question_id": question_id,
                "question": pending.get("question"),
                "competency_id": pending.get("competency_id"),
                "answer": spoken,
                "ts": now_iso(),
            })
        intv["history"] = history

        total = intv["total_questions"]
        if len(history) >= total:
            intv["pending_question"] = None
            _save(intv)
            return {"interview_id": interview_id, "next_question": None, "completed": True}

        job, comps, profile = intv["role"], intv["competencies"], intv["profile"]
        language = intv["language"]
        _count_llm_call(intv)

        # An exercise may be due instead of the next question. The interviewer
        # introduces it in its own voice, so it sounds like a choice to go
        # practical rather than a screen appearing.
        slot = interactive_tasks.due_task(intv.get("task_plan"), len(history))
        if slot:
            task = interactive_tasks.build_task(slot["key"], job, profile, history, language)
            for p in intv.get("task_plan") or []:
                if p.get("key") == slot["key"]:
                    p["status"] = "served" if task else "skipped"
            if task:
                intv.update({"pending_task": task, "pending_question": None})
                _save(intv)
                return _payload(intv, task=task, answer_seconds=config.TASK_SECONDS,
                                **tts.synth(task.get("intro") or task["prompt"],
                                            interview_id, task["task_id"]))
            log.warning("task %s could not be generated; continuing with questions", slot["key"])

        # One slot in the middle is a general reasoning problem instead of a
        # role question: it is the only point in the interview where the
        # candidate cannot answer from their own CV.
        asking = len(history) + 1
        is_reasoning = (config.REASONING_QUESTION_ENABLED
                        and asking == config.REASONING_QUESTION_AT
                        and asking < total)
        short = not is_reasoning and asking in short_question_slots(total)
        if is_reasoning:
            prefix, volatile = prompts.build_reasoning_prompt(job, comps, history, language)
        else:
            prefix, volatile = prompts.build_followup_prompt(
                job, comps, profile, history, total, language, short=short)
        try:
            q = extract_json_block(llm.generate_followup(prefix, volatile))
        except Exception as exc:  # noqa: BLE001
            log.error("%s generation failed: %s",
                      "reasoning question" if is_reasoning else "follow-up", exc)
            q = None
        if not q or not q.get("question"):
            # A real degradation — the candidate gets a bland question instead
            # of one built from their answers — so it is logged loudly.
            log.error("%s unusable for %s (q%s) — serving fallback",
                      "reasoning question" if is_reasoning else "follow-up",
                      interview_id, asking)
            q = {"question": ("Roughly how many petrol stations do you think there are in "
                              "Karachi, and how would you work that out?")
                             if is_reasoning else _cv_fallback_question(profile, history),
                 "competency_id": comps[0]["competency_id"], "difficulty": "medium"}
        q = _tighten(q, SHORT_QUESTION_MAX_WORDS if short else QUESTION_MAX_WORDS)
        if short:
            q["length"] = "short"
        if is_reasoning:
            # Marked so the transcript and report can show why this one sits
            # outside the role's competency framework.
            q["kind"] = "reasoning"
        q["question_id"] = new_id("q")
        intv["pending_question"] = q
        _save(intv)
        return _payload(intv, next_question=q,
                        **tts.synth(q["question"], interview_id, q["question_id"]))


def submit_task(interview_id: str, task_id: str, submission: dict, spoken: str = "") -> dict:
    """
    Score a finished exercise and return the interviewer's follow-up about it.

    The follow-up is the point: the artefact alone says little, and asking the
    candidate to justify their choices separates reasoning from guessing.
    """
    with _lock(interview_id):
        intv = _load(interview_id)
        if intv["status"] != "IN_PROGRESS":
            return {"interview_id": interview_id, "completed": True}
        task = intv.get("pending_task") or {}
        if not task or task.get("task_id") != task_id:
            pending = intv.get("pending_question")
            if pending:     # already submitted — a retry
                return _payload(intv, next_question=pending)
            raise InterviewError("No matching exercise in progress")

        _count_llm_call(intv)
        # Only the follow-up question is made while the candidate waits; the
        # exercise is scored in the background (the scoring call is the slow
        # one, and it used to hold the candidate on "Thinking…").
        followup = interactive_tasks.task_followup(task, submission or {}, spoken, intv["language"])
        intv.setdefault("task_results", []).append(
            interactive_tasks.pending_result(task, submission or {}, spoken))
        intv.setdefault("history", []).append({
            "question_id": task.get("task_id"),
            "question": f"[interactive exercise] {task.get('title')}: {task.get('prompt', '')}",
            "competency_id": None,
            "answer": (spoken or "").strip()[:config.INTERVIEW_MAX_ANSWER_CHARS]
            or f"[submitted] {str(submission)[:1200]}",
            "kind": "task",
            "task_key": task.get("key"),
            "ts": now_iso(),
        })

        q = {"question": followup, "competency_id": None, "difficulty": "medium",
             "question_id": new_id("q"), "after_task": task.get("key"),
             "merges_into_task": True}
        intv.update({"pending_task": None, "pending_question": q})
        _save(intv)
        payload = _payload(intv, next_question=q,
                           **tts.synth(followup, interview_id, q["question_id"]))
    _score_task_later(interview_id, task, submission or {}, spoken, intv["role"])
    return payload


def _score_task_later(interview_id: str, task: dict, submission: dict, spoken: str,
                      role: dict) -> None:
    """Score one exercise off the request, then put the score in its place."""
    def run():
        result = interactive_tasks.evaluate_task(task, submission, spoken, role)
        with _lock(interview_id):
            intv = db.get("interviews", interview_id)
            if not intv:
                return
            intv["task_results"] = [result if t.get("task_id") == task.get("task_id") else t
                                    for t in intv.get("task_results") or []]
            db.put("interviews", interview_id, intv)

    threading.Thread(target=run, name=f"task-score-{interview_id}", daemon=True).start()


def complete(interview_id: str) -> dict:
    """Close the interview. Evaluation is queued by the caller."""
    with _lock(interview_id):
        intv = _load(interview_id)
        if intv["status"] in ("EVALUATING", "COMPLETED", "EVAL_FAILED"):
            return intv
        if intv["status"] == "REGISTERED":
            raise InterviewError("This interview was never started")
        intv.update({"status": "EVALUATING", "completed_at": now_iso(),
                     "pending_question": None, "pending_task": None})
        _save(intv)
        return intv


def status(interview_id: str) -> dict:
    intv = _load(interview_id)
    return {"interview_id": interview_id, "status": intv["status"],
            "answered": len(intv.get("history") or []),
            "total": intv["total_questions"],
            "role_title": intv["role"]["title"],
            "candidate_name": intv["candidate"]["name"],
            "environment": environment.summary(environment.get(interview_id)),
            "environment_required": config.ENV_VERIFICATION_REQUIRED}
