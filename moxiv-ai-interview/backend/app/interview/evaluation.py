"""
Turn a finished interview into a stored evaluation report.

Runs on a small thread pool inside the API process, so there is no queue or
separate worker to deploy: the candidate's request returns immediately and the
report is ready through the admin API a minute or two later. On startup, anything
left in EVALUATING (the server stopped mid-evaluation) is picked up again.

An interview is evaluated at most once at a time — the in-flight set guards
against a double submit racing a startup sweep.
"""
import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor

from app import config, db, media_check, storage, webhook
from app.interview import environment_review, integrity, scoring, video_review
from app.interview import tasks as interactive_tasks
from app.llm import guard, prompts
from app.llm import provider as llm
from app.utils import build_transcript_text, extract_json_block, now_iso

log = logging.getLogger("interview.evaluation")

_pool = ThreadPoolExecutor(max_workers=max(1, config.EVALUATION_WORKERS),
                           thread_name_prefix="evaluation")
_inflight: set[str] = set()
_inflight_lock = threading.Lock()


def submit(interview_id: str) -> bool:
    """Queue an evaluation. False if one is already running for this interview."""
    with _inflight_lock:
        if interview_id in _inflight:
            return False
        _inflight.add(interview_id)
    _pool.submit(_run, interview_id)
    return True


def is_running(interview_id: str) -> bool:
    with _inflight_lock:
        return interview_id in _inflight


def _run(interview_id: str) -> None:
    try:
        evaluate(interview_id)
        webhook.notify(interview_id, "interview.evaluated")
    except Exception as exc:  # noqa: BLE001
        log.exception("evaluation of %s failed", interview_id)
        db.patch("interviews", interview_id,
                 {"status": "EVAL_FAILED", "eval_error": str(exc)[:500]})
        webhook.notify(interview_id, "interview.evaluation_failed")
    finally:
        with _inflight_lock:
            _inflight.discard(interview_id)


def resume_pending() -> int:
    """Re-queue interviews the server stopped evaluating. Called at startup."""
    n = 0
    for intv in db.list_all("interviews"):
        if intv.get("status") == "EVALUATING":
            n += submit(intv["interview_id"])
    if n:
        log.info("re-queued %d unfinished evaluation(s)", n)
    return n


# ── Recording ──────────────────────────────────────────────────────────────
def stitch_recording(interview_id: str) -> list[str]:
    """
    Join the uploaded MediaRecorder chunks into playable files, one per segment.

    Every chunk of a segment comes from one continuous recorder (the first
    carries the WebM header), so concatenating them in order reproduces the
    original stream. A page reload starts a new segment, and a second header
    mid-file would stop playback there — hence one file each.
    """
    base = f"interviews/{interview_id}"
    folder = f"{base}/recording"
    root = storage.path_for(folder)
    if not os.path.isdir(root):
        return []
    segments = sorted(d for d in os.listdir(root) if d.startswith("seg-"))
    existing = len([k for k in storage.list_dir(base) if k.rsplit("/", 1)[-1].startswith("recording-")])
    keys = []
    for n, seg in enumerate(segments, start=existing + 1):
        parts = storage.list_dir(f"{folder}/{seg}")    # zero-padded: sorted = chronological
        if not parts:
            continue
        # A segment that doesn't start with a WebM header is not a recording
        # (VAPT VULN-001): it is never stitched into a file anyone can open.
        if not parts[0].endswith("part-00000.webm") or not media_check.is_webm(storage.get_bytes(parts[0])[:4]):
            log.warning("recording segment %s of %s has no WebM header — discarded", seg, interview_id)
            continue
        key = f"{base}/recording-{n}.webm"
        path = storage.path_for(key)
        with open(path + ".part", "wb") as out:
            for part in parts:
                out.write(storage.get_bytes(part))
        os.replace(path + ".part", path)
        keys.append(key)
        log.info("recording segment %d stitched for %s (%d chunks)", n, interview_id, len(parts))
    storage.delete_tree(folder)
    return keys


# ── The evaluation ─────────────────────────────────────────────────────────
def evaluate(interview_id: str) -> dict:
    intv = db.get("interviews", interview_id)
    if intv and any(t.get("pending") for t in intv.get("task_results") or []):
        # An exercise scored in the background whose score never landed.
        intv["task_results"] = interactive_tasks.settle(intv["task_results"], intv["role"])
        db.mutate("interviews", interview_id,
                  lambda d: d and {**d, "task_results": intv["task_results"]})
    if not intv:
        raise ValueError("interview not found")

    try:
        new_keys = stitch_recording(interview_id)
    except Exception as exc:  # noqa: BLE001 — a bad recording must not block the score
        log.warning("recording stitch failed for %s: %s", interview_id, exc)
        new_keys = []
    recording_keys = (intv.get("recording_keys") or []) + new_keys

    job, comps, profile = intv["role"], intv["competencies"], intv.get("profile") or {}
    history = intv.get("history") or []
    transcript = build_transcript_text(history)
    incomplete = len(history) < intv["total_questions"]
    has_cv = bool(prompts.profile_for_prompt(profile))

    parsed = None
    if history:
        try:
            prefix, volatile = prompts.build_evaluation_prompt(
                job, comps, transcript, history, incomplete, profile)
            parsed = extract_json_block(llm.evaluate(prefix, volatile))
            # A model talked into "score 9999" must not reach the database.
            parsed = guard.clamp_scores(parsed or {}, source="evaluation") or None
        except Exception as exc:  # noqa: BLE001
            log.error("evaluation model call failed for %s: %s", interview_id, exc)

    evaluation = scoring.sanitize_evaluation(
        parsed, job, comps, transcript, history, incomplete, has_cv)
    if not history:
        evaluation["gates_applied"] = ["The candidate did not answer any questions."]
        evaluation["recommendation"] = "REJECT"

    # The AI review of the room photos feeds the integrity score, so make sure
    # it has run (it normally finished in the background long ago).
    try:
        room = environment_review.run(interview_id)
    except Exception as exc:  # noqa: BLE001 — never block the score on it
        log.warning("photo review failed during evaluation of %s: %s", interview_id, exc)
        room = None
    if room and room.get("status") == "DONE" and room["verdict"] != "CLEAR":
        evaluation.setdefault("gates_applied", []).append(
            f"AI room-photo review: {room['verdict']} — {room['summary']}")

    # Answered without monitoring, or without any recording, is a flag of its
    # own (VAPT VULN-002): a silenced channel must not look like a clean session.
    # The server's own copy of the video, checked frame by frame against the
    # identity photo: evidence the page can't edit (VAPT re-test).
    try:
        video_review.review(interview_id, recording_keys)
    except Exception as exc:  # noqa: BLE001 — never block the score on it
        log.warning("video review failed for %s: %s", interview_id, exc)
    integrity.finalize_monitoring(interview_id, answered=len(history),
                                  has_recording=bool(recording_keys))
    integ = integrity.finalize(interview_id)
    gated, notes = scoring.apply_integrity_gate(
        evaluation["recommendation"], integ.get("integrity_score"), integ.get("flag_level", "UNKNOWN"),
        monitoring_complete=integ.get("monitoring_complete", True))
    evaluation["recommendation"] = gated
    evaluation["gates_applied"] = evaluation.get("gates_applied", []) + notes
    if notes:
        evaluation["recommendation_confidence"] = (
            "LOW" if evaluation["recommendation_confidence"] == "MEDIUM" else "MEDIUM")

    result = {
        "interview_id": interview_id,
        **evaluation,
        "integrity_score": integ.get("integrity_score"),
        "integrity_flag_level": integ.get("flag_level"),
        "monitoring_complete": integ.get("monitoring_complete", True),
        "monitoring_missing": integ.get("monitoring_missing", []),
        "environment_review": {k: room.get(k) for k in ("status", "verdict", "summary", "findings")}
        if room else None,
        "weights": scoring.weights(has_cv),
        "transcript": transcript,
        # Exercises are reported beside the Q/A score, never folded into it: a
        # candidate who talked well but froze at the task is exactly what an
        # interviewer needs to see.
        "task_results": intv.get("task_results") or [],
        "task_score": interactive_tasks.task_component(intv.get("task_results") or []),
        "language": intv.get("language"),
        "evaluation_version": config.EVALUATION_VERSION,
        "rubric_version": config.RUBRIC_VERSION,
        "prompt_version": config.PROMPT_VERSION,
        "llm_provider": config.LLM_PROVIDER,
        "evaluated_at": now_iso(),
    }
    db.put("results", interview_id, result)
    db.patch("interviews", interview_id, {
        "status": "COMPLETED", "evaluated_at": result["evaluated_at"],
        "recording_keys": recording_keys, "eval_error": None,
    })
    log.info("evaluated %s -> %s (%.1f)", interview_id,
             result["recommendation"], result["overall_score"])
    return result
