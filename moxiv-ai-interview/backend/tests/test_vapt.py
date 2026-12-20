"""
Regression tests for the ISG security assessment (Moxiv Web Portal, Nov 2026).
Each test replays the attack from the report against the real routes and shows
it no longer works, then shows the legitimate path still does.

    VULN-001  Insecure validation in file upload (recording chunks)
    VULN-002  Anti-cheat bypass by blocking /interview/signal
    VULN-003  Virtual camera / injected stream in the room scan
    VULN-004  Response tampering on /interview/environment/complete
    VULN-005  Rate-limit bypass through X-Forwarded-For

    cd backend && python -m pytest tests -q
"""
import os
import random
import shutil
import subprocess
import tempfile
import time

import pytest

from tests.test_flow import (  # noqa: F401 — `client` is the shared fixture
    IMAGES, JPEG, POSITIONS, _admin, _bearer, _beat, _capture, _env_event, _env_ready,
    _jpeg, _live_check, _put_chunk, _register, _wait_for, _webm, client, fake_vision, real_webm,
)

from app import config, db, media_check, security, storage  # noqa: E402
from app.interview import (  # noqa: E402
    environment, environment_review, evaluation, integrity, live_checks, liveness, video_review,
)
from app.llm import provider as llm  # noqa: E402


def _candidate(client):
    role_id = client.get("/api/public/roles").json()[0]["role_id"]
    reg = _register(client, role_id)
    return reg["interview_id"], _bearer(reg["token"])


def _started(client):
    """A candidate whose interview is under way, with monitoring connected."""
    iid, cand = _candidate(client)
    first = client.post("/api/interview/start", headers=cand).json()
    _beat(client, cand)
    return iid, cand, first["question"]


def _events(iid):
    return [e["type"] for e in (db.get("integrity", iid) or {}).get("events", [])]


# ══ VULN-001 — file upload validation ══════════════════════════════════════
PHP = b"<?php phpinfo()?>"


def test_vuln001_php_upload_from_the_report_is_refused(client):
    iid, cand, _ = _started(client)
    seg = 1795160885399
    # Exactly the request in the report: part 9, Content-Type application/x-php.
    r = client.put(f"/api/interview/recording/{seg}/9",
                   headers={**cand, "Content-Type": "application/x-php"}, content=PHP)
    assert r.status_code in (409, 415)
    # Part 9 can't be written into a segment that has no start …
    r = _put_chunk(client, cand, seg, 9, content=PHP, ctype="video/webm")
    assert r.status_code == 409
    # … the wrong declared type is refused even for part 0 …
    r = _put_chunk(client, cand, seg, 0, content=PHP, ctype="application/x-php")
    assert r.status_code == 415
    # … and PHP labelled as WebM is refused for not being WebM.
    r = _put_chunk(client, cand, seg, 0, content=PHP, ctype="video/webm")
    assert r.status_code == 415
    assert not storage.exists(f"interviews/{iid}/recording/seg-{seg:013d}/part-00000.webm")
    assert not storage.exists(f"interviews/{iid}/recording/seg-{seg:013d}/part-00009.webm")


@pytest.mark.parametrize("payload", [
    PHP,
    b"<?=`id`?>",
    b"\n\n  <?php system($_GET['c']); ?>",
    b"<script>alert(document.domain)</script>",
    b"<html><body onload=alert(1)>",
    b"<svg onload=alert(1)>",
    b"#!/bin/sh\nrm -rf /\n",
    b"GIF89a<?php echo 1; ?>",                          # polyglot
    b"\x7fELF\x02\x01\x01" + bytes(200),                # Linux executable
    b"MZ\x90\x00" + bytes(60) + b"This program cannot be run in DOS mode." + bytes(100),
    b"PK\x03\x04" + bytes(200),                         # zip / jar
    b"%PDF-1.4\n" + bytes(200),
    b"A" * 5000,                                        # plain text
])
def test_vuln001_malicious_content_in_later_chunks_is_refused(client, payload):
    iid, cand, _ = _started(client)
    assert _put_chunk(client, cand, 77, 0).status_code == 200          # genuine header
    r = _put_chunk(client, cand, 77, 1, content=payload)
    assert r.status_code == 415, payload[:20]
    assert not storage.exists(f"interviews/{iid}/recording/seg-{77:013d}/part-00001.webm")


def test_vuln001_wrong_content_types_are_refused(client):
    _, cand, _ = _started(client)
    for ctype in ("application/x-php", "text/html", "text/plain", "image/svg+xml",
                  "application/octet-stream", ""):
        assert _put_chunk(client, cand, 5, 0, ctype=ctype).status_code == 415, ctype
    for ctype in ("video/webm", "video/webm;codecs=vp9,opus", "audio/webm;codecs=opus"):
        assert _put_chunk(client, cand, 6, 0, ctype=ctype).status_code == 200, ctype


def test_vuln001_real_browser_webm_is_accepted_and_stitched_intact(client, tmp_path):
    """A real VP9/Opus WebM, cut like MediaRecorder cuts it, goes through untouched."""
    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg not installed")
    src = tmp_path / "real.webm"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                    "testsrc2=size=640x360:rate=15", "-f", "lavfi", "-i", "sine=frequency=440",
                    "-t", "6", "-c:v", "libvpx-vp9", "-b:v", "600k", "-c:a", "libopus", "-shortest",
                    str(src)], check=True)
    data = src.read_bytes()
    iid, cand, _ = _started(client)
    cuts = list(range(0, len(data), 37_000))            # arbitrary cut points, like timeslices
    for part, start in enumerate(cuts):
        r = _put_chunk(client, cand, 4242, part, content=data[start:start + 37_000],
                       ctype="video/webm;codecs=vp9,opus")
        assert r.status_code == 200, (part, r.text)
    keys = evaluation.stitch_recording(iid)
    assert len(keys) == 1 and storage.get_bytes(keys[0]) == data


def test_vuln001_random_video_data_is_never_falsely_refused():
    """Compressed video looks random. 3,000 random 64 KB chunks must all pass."""
    rnd = random.Random(1234)
    for _ in range(3000):
        media_check.recording_chunk("video/webm", rnd.randbytes(65536), first=False)


def test_vuln001_a_segment_without_a_webm_header_is_never_stitched(client):
    iid, _, _ = _started(client)
    # e.g. written before this fix: a "recording" whose first chunk is PHP.
    storage.put_bytes(f"interviews/{iid}/recording/seg-{1:013d}/part-00000.webm", PHP)
    storage.put_bytes(f"interviews/{iid}/recording/seg-{2:013d}/part-00000.webm", _webm(2, 0))
    keys = evaluation.stitch_recording(iid)
    assert len(keys) == 1 and storage.get_bytes(keys[0]) == _webm(2, 0)


def test_vuln001_stored_files_are_served_inert(client):
    storage.put_bytes("interviews/t/recording-1.webm", PHP)
    r = client.get(storage.signed_url("interviews/t/recording-1.webm"))
    assert r.headers["content-type"] == "video/webm"
    assert "sandbox" in r.headers["content-security-policy"]
    assert r.headers["x-content-type-options"] == "nosniff"


# ══ VULN-002 — blocking the monitoring endpoint ════════════════════════════
def test_vuln002_no_monitoring_means_no_next_question(client):
    """The report's attack: /interview/signal renamed so it 404s. Nothing reaches
    the server — so the next answer is refused instead of the interview going on."""
    iid, cand = _candidate(client)
    q = client.post("/api/interview/start", headers=cand).json()["question"]
    # (no heartbeat: the page's requests to /interview/signal are being blocked)
    r = client.post("/api/interview/answer", headers=cand,
                    json={"question_id": q["question_id"], "transcript": "answer"})
    assert r.status_code == 428 and r.json()["detail"] == "monitoring_required"
    assert len(db.get("interviews", iid)["history"]) == 0          # nothing was recorded
    # Monitoring reconnects → the same answer goes through.
    _beat(client, cand)
    r = client.post("/api/interview/answer", headers=cand,
                    json={"question_id": q["question_id"], "transcript": "answer"})
    assert r.status_code == 200 and len(db.get("interviews", iid)["history"]) == 1
    assert db.get("integrity", iid)["monitor"]["blocked_answers"] == 1


def test_vuln002_monitoring_that_goes_quiet_stops_the_interview(client):
    iid, cand, q = _started(client)
    # The last heartbeat was two minutes ago: the channel was cut mid-interview.
    db.mutate("integrity", iid, lambda d: {**d, "monitor": {**d["monitor"],
                                                           "last_heartbeat_ts": time.time() - 120}})
    r = client.post("/api/interview/answer", headers=cand,
                    json={"question_id": q["question_id"], "transcript": "x"})
    assert r.status_code == 428
    r = client.post("/api/interview/task", headers=cand,
                    json={"task_id": "task_x", "submission": {}, "spoken": ""})
    assert r.status_code == 428
    # When it comes back, the silence itself is on the record.
    _beat(client, cand)
    assert "monitoring_gap" in _events(iid)


def test_vuln002_a_short_block_is_still_flagged_once(client):
    """Monitoring blocked for ~65 s (under MONITOR_GAP_SECONDS): the refused
    answers themselves put the silence on the record, once."""
    iid, cand, q = _started(client)
    db.mutate("integrity", iid, lambda d: {**d, "monitor": {**d["monitor"],
                                                           "last_heartbeat_ts": time.time() - 65}})
    for _ in range(2):                                     # first try + the page's retry
        r = client.post("/api/interview/answer", headers=cand,
                        json={"question_id": q["question_id"], "transcript": "x"})
        assert r.status_code == 428
    assert _events(iid).count("monitoring_gap") == 1
    _beat(client, cand)                                    # monitoring back: no second flag
    assert _events(iid).count("monitoring_gap") == 1
    r = client.post("/api/interview/answer", headers=cand,
                    json={"question_id": q["question_id"], "transcript": "x"})
    assert r.status_code == 200


def test_vuln002_signals_that_never_arrived_are_reconciled_from_the_heartbeat(client):
    """Only the individual signal requests are dropped; the heartbeat's counts
    still put every one of them on the record."""
    iid, cand, _ = _started(client)
    client.post("/api/interview/signal", headers=cand,
                json={"type": "tab_switch", "meta": {"page": "p1"}})       # 1 of 3 got through
    _beat(client, cand, page="p1", counts={"tab_switch": 3, "copy_paste": 2, "fullscreen_exit": 1})
    ev = _events(iid)
    assert ev.count("tab_switch") == 3 and ev.count("copy_paste") == 2
    assert ev.count("fullscreen_exit") == 1
    # Sending the same counts again adds nothing; a page reload starts fresh counts.
    _beat(client, cand, page="p1", counts={"tab_switch": 3, "copy_paste": 2, "fullscreen_exit": 1})
    _beat(client, cand, page="p2", counts={"tab_switch": 1})
    assert _events(iid).count("tab_switch") == 4
    # Absurd counts are capped, not trusted.
    _beat(client, cand, page="p3", counts={"window_blur": 10 ** 9, "copy_paste": "x"})
    assert _events(iid).count("window_blur") <= integrity.MAX_REPORTED_PER_TYPE


def test_vuln002_browser_cannot_send_server_flags_or_clear_its_record(client):
    iid, cand, _ = _started(client)
    for t in ("virtual_camera", "env_notes", "monitoring_gap", "environment_unverified", "made_up"):
        client.post("/api/interview/signal", headers=cand, json={"type": t, "meta": {}})
    assert _events(iid) == []


def test_vuln002_unmonitored_and_unrecorded_interview_is_flagged(client, monkeypatch):
    """Even with the gate switched off, an interview answered with no monitoring
    and no recording can't come out with a clean integrity score."""
    iid, cand = _candidate(client)
    monkeypatch.setattr(config, "MONITOR_REQUIRED", False)
    q = client.post("/api/interview/start", headers=cand).json()["question"]
    client.post("/api/interview/answer", headers=cand,
                json={"question_id": q["question_id"], "transcript": "answer"})
    monkeypatch.setattr(config, "MONITOR_REQUIRED", True)
    client.post("/api/interview/complete", headers=cand)
    report = _wait_for(client, _admin(client), iid)
    kinds = [e["type"] for e in report["integrity"]["events"]]
    assert "monitoring_missing" in kinds and "recording_missing" in kinds
    assert report["integrity"]["integrity_score"] <= 55
    assert report["result"]["recommendation"] in ("REVIEW", "WEAK_FIT", "REJECT")
    # Not compliant, whatever the score: HIGH risk, and the report says why.
    assert report["integrity"]["flag_level"] == "HIGH"
    assert report["result"]["monitoring_complete"] is False
    assert set(report["result"]["monitoring_missing"]) == {"monitoring_missing", "recording_missing"}


def test_vuln002_incomplete_monitoring_is_never_compliant():
    """Session state: missing mandatory monitoring caps the recommendation at
    REVIEW even when the integrity score alone would allow more."""
    from app.interview import scoring
    rec, notes = scoring.apply_integrity_gate("STRONG_HIRE", 90, "HIGH", monitoring_complete=False)
    assert rec == "REVIEW" and notes and "Monitoring incomplete" in notes[0]
    rec, notes = scoring.apply_integrity_gate("STRONG_HIRE", 90, "LOW", monitoring_complete=True)
    assert rec == "STRONG_HIRE" and not notes


def test_vuln002_virtual_camera_switched_in_mid_interview_is_flagged(client):
    iid, cand, _ = _started(client)
    _beat(client, cand, camera="OBS Virtual Camera")
    _beat(client, cand, camera="OBS Virtual Camera")                 # flagged once
    assert _events(iid).count("virtual_camera") == 1


# ══ VULN-003 — virtual camera / injected stream ════════════════════════════
@pytest.mark.parametrize("label", [
    "OBS Virtual Camera", "ManyCam Virtual Webcam", "XSplit VCam", "Snap Camera",
    "e2eSoft VCam", "Camo", "DroidCam Source 3", "NVIDIA Broadcast", "mmhmm Camera",
    "Unity Video Capture", "NDI Webcam Input", "CamTwist", "Logi Capture virtual",
])
def test_vuln003_virtual_cameras_are_recognised(label):
    assert integrity.is_virtual_camera(label)


@pytest.mark.parametrize("label", [
    "FaceTime HD Camera (Built-in)", "Integrated Camera", "HD Webcam C270", "Logitech BRIO",
    "USB2.0 HD UVC WebCam", "Lenovo EasyCamera", "HP TrueVision HD Camera", "Integrated Webcam",
    "Microsoft® LifeCam HD-3000", "MacBook Pro Camera", "Dell Webcam WB3023", "",
])
def test_vuln003_real_cameras_are_not_flagged(label):
    assert not integrity.is_virtual_camera(label)


def test_vuln003_scan_cannot_pass_with_a_virtual_camera(client, monkeypatch):
    iid, cand = _env_ready(client, monkeypatch)
    try:
        _env_event(client, cand, "verification_started")
        _env_event(client, cand, "camera_info", label="OBS Virtual Camera")
        for pos in POSITIONS:
            assert _capture(client, cand, 1, pos).status_code == 200
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 409 and "virtual camera" in r.json()["detail"].lower()
        assert environment.status(iid) != "PASSED"
        assert "virtual_camera" in _events(iid)
        assert client.post("/api/interview/start", headers=cand).status_code == 409
        # Switching to the real camera, the next attempt passes.
        _env_event(client, cand, "verification_started", attempt=2)
        _env_event(client, cand, "camera_info", attempt=2, label="FaceTime HD Camera (Built-in)")
        for pos in POSITIONS:
            assert _capture(client, cand, 2, pos).status_code == 200
        # A virtual camera was seen earlier: two live-check actions are needed now.
        assert _live_check(client, cand, 2).json()["more_needed"] == 1
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 2})
        assert r.status_code == 409 and "two actions" in r.json()["detail"]
        assert _live_check(client, cand, 2).json()["more_needed"] == 0
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 2})
        assert r.status_code == 200 and r.json()["status"] == "PASSED"
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_one_static_picture_in_every_direction_is_refused(client, monkeypatch):
    iid, cand = _env_ready(client, monkeypatch)
    try:
        _env_event(client, cand, "verification_started")
        _env_event(client, cand, "camera_info", label="Integrated Camera")
        for pos in POSITIONS:
            assert _capture(client, cand, 1, pos, image=JPEG).status_code == 200
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 409 and "same picture" in r.json()["detail"]
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


@pytest.mark.parametrize("image,why", [
    (b"\xff\xd8\xff" + b"not really a jpeg" * 20, "not a readable image"),
    (_jpeg(1, size=(160, 120)), "too small"),
    (None, "blank"),
])
def test_vuln003_fake_frames_are_refused(client, monkeypatch, image, why):
    import io
    from PIL import Image
    if image is None:                                   # camera covered / black frame
        buf = io.BytesIO()
        Image.new("RGB", (640, 360), (0, 0, 0)).save(buf, "JPEG")
        image = buf.getvalue()
    iid, cand = _env_ready(client, monkeypatch)
    try:
        _env_event(client, cand, "verification_started")
        r = _capture(client, cand, 1, "right", image=image)
        assert r.status_code == 400 and why in r.json()["detail"], r.text
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_ai_review_flags_pictures_that_are_not_a_live_room(client, monkeypatch):
    """The VAPT injected press photos of a public figure. The live check now
    refuses the scan outright, and the photo review still flags every frame."""
    def press_photo(prompt, image, max_tokens=700):
        if "liveness check" in prompt:
            return ('{"person_visible": true, "action_performed": false, "live_camera_view": false,'
                    ' "notes": "A press photo of a politician at a desk with flags."}')
        assert "live_camera_view" in prompt
        return ('{"other_people": 0, "phones_or_tablets": false, "extra_screens_or_computers": false,'
                ' "written_notes": false, "earphones_or_headset": false, "image_usable": true,'
                ' "live_camera_view": false, "findings": ["A press photo of a public figure at a desk with flags"],'
                ' "description": "Official portrait of a politician in front of flags."}')
    monkeypatch.setattr(llm._impl, "vision", staticmethod(press_photo))
    iid, cand = _env_ready(client, monkeypatch)
    try:
        _env_event(client, cand, "verification_started")
        _env_event(client, cand, "camera_info", label="Integrated Camera")
        for pos in POSITIONS:
            _capture(client, cand, 1, pos)
        assert _live_check(client, cand, 1).json()["status"] == "FAILED"
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 409 and environment.status(iid) != "PASSED"
        assert client.post("/api/interview/start", headers=cand).status_code == 409
        assert "liveness_failed" in _events(iid)
        review = environment_review.run(iid)
        assert review["verdict"] == "SUSPICIOUS"
        assert "not a live camera view" in review["summary"]
        assert "env_not_live" in _events(iid)
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


# ── The live check (liveness / presentation-attack detection) ─────────────
def _four_moves(client, monkeypatch, label="Integrated Camera", identity=True):
    """The four room photos taken, and (by default) the CNIC check passed."""
    iid, cand = _env_ready(client, monkeypatch)
    _env_event(client, cand, "verification_started")
    _env_event(client, cand, "camera_info", label=label)
    for pos in POSITIONS:
        assert _capture(client, cand, 1, pos).status_code == 200
    if identity:
        ch = _challenge(client, cand).json()
        assert ch["kind"] == "identity"
        assert _answer(client, cand, ch["challenge_ref"]).json()["status"] == "PASSED"
    return iid, cand


def _challenge(client, cand, attempt=1):
    return client.post("/api/interview/environment/liveness/challenge", headers=cand,
                       json={"attempt": attempt})


def _answer(client, cand, ref, attempt=1, image=None):
    return client.post("/api/interview/environment/liveness", headers=cand,
                       data={"attempt": attempt, "challenge_ref": ref},
                       files={"image": ("live.jpg", IMAGES["right"] if image is None else image, "image/jpeg")})


def test_vuln003_live_check_only_after_the_four_moves(client, monkeypatch):
    iid, cand = _env_ready(client, monkeypatch)
    try:
        _env_event(client, cand, "verification_started")
        _env_event(client, cand, "camera_info", label="Integrated Camera")
        _capture(client, cand, 1, "right")
        r = _challenge(client, cand)
        assert r.status_code == 409 and "four camera moves" in r.json()["detail"]
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_live_check_action_is_random_and_server_chosen(client, monkeypatch):
    iid, cand = _four_moves(client, monkeypatch)
    try:
        seen = set()
        for _ in range(liveness.MAX_CHALLENGES_PER_ATTEMPT - 1):      # the CNIC check used one
            r = _challenge(client, cand)
            assert r.status_code == 200
            assert r.json()["instruction"] in {v[0] for v in liveness.CHALLENGES.values()}
            seen.add(r.json()["instruction"])
        assert len(seen) == liveness.MAX_CHALLENGES_PER_ATTEMPT - 1    # never the same one twice
        r = _challenge(client, cand)
        assert r.status_code == 409 and "Too many" in r.json()["detail"]
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_prerecorded_video_fails_the_live_check(client, monkeypatch):
    """A recording can't do an action it never heard: the model sees no action."""
    def no_action(prompt, image, max_tokens=700):
        return '{"person_visible": true, "action_performed": false, "live_camera_view": true, "notes": "Sitting still."}'
    iid, cand = _four_moves(client, monkeypatch)
    monkeypatch.setattr(llm._impl, "vision", staticmethod(no_action))
    try:
        r = _answer(client, cand, _challenge(client, cand).json()["challenge_ref"])
        assert r.json()["status"] == "FAILED"
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 409
        assert _events(iid).count("liveness_failed") == 1
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_live_check_photo_must_come_back_in_time(client, monkeypatch):
    iid, cand = _four_moves(client, monkeypatch)
    try:
        # Instantly: no person reacts that fast.
        monkeypatch.setattr(liveness, "MIN_RESPONSE_SECONDS", 5)
        r = _answer(client, cand, _challenge(client, cand).json()["challenge_ref"])
        assert r.json()["status"] == "FAILED"
        # Too late: the window is gone.
        monkeypatch.setattr(liveness, "MIN_RESPONSE_SECONDS", 0)
        ref = _challenge(client, cand).json()["challenge_ref"]
        db.mutate("screening_logs", iid, lambda d: {**d, "liveness": [
            {**c, "issued_t": c["issued_t"] - 120} if c["id"] == ref else c for c in d["liveness"]]})
        assert _answer(client, cand, ref).json()["status"] == "FAILED"
        log = environment.for_admin(iid)["liveness"]
        assert [c["reason"] for c in log if c["challenge"] != liveness.IDENTITY] == ["too_fast", "too_late"]
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_live_check_answer_cannot_be_reused_or_forged(client, monkeypatch):
    iid, cand = _four_moves(client, monkeypatch)
    try:
        ref = _challenge(client, cand).json()["challenge_ref"]
        assert _answer(client, cand, ref).json()["status"] == "PASSED"
        assert _answer(client, cand, ref).status_code == 409                   # same challenge twice
        assert _answer(client, cand, "0123456789abcdef").status_code == 409    # made-up challenge
        assert _answer(client, cand, ref, image=b"not an image").status_code == 400
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_vision_outage_passes_but_is_flagged(client, monkeypatch):
    """No candidate is locked out because the AI is down, but the reviewer is told."""
    def down(prompt, image, max_tokens=700):
        raise RuntimeError("provider unavailable")
    iid, cand = _four_moves(client, monkeypatch)
    try:
        monkeypatch.setattr(llm._impl, "vision", staticmethod(down))
        assert _live_check(client, cand).json()["status"] == "UNVERIFIED"
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 200 and r.json()["status"] == "PASSED"
        assert "liveness_unverified" in _events(iid)
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_failed_live_check_raises_the_bar(client, monkeypatch):
    """Risk-based: after one failed action, two must be seen to pass."""
    answers = iter([False, True, True])

    def judged(prompt, image, max_tokens=700):
        ok = next(answers)
        return ('{"person_visible": true, "action_performed": %s, "live_camera_view": true, "notes": ""}'
                % ("true" if ok else "false"))
    iid, cand = _four_moves(client, monkeypatch)
    monkeypatch.setattr(llm._impl, "vision", staticmethod(judged))
    try:
        assert _live_check(client, cand).json()["status"] == "FAILED"
        r = _live_check(client, cand).json()
        assert r["status"] == "PASSED" and r["more_needed"] == 1
        assert client.post("/api/interview/environment/complete", headers=cand,
                           json={"attempt": 1}).status_code == 409
        assert _live_check(client, cand).json()["more_needed"] == 0
        assert client.post("/api/interview/environment/complete", headers=cand,
                           json={"attempt": 1}).json()["status"] == "PASSED"
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln003_static_feed_is_flagged_by_the_review_too():
    photos = [{"label": p, "other_people": 0, "phones_or_tablets": False,
               "extra_screens_or_computers": False, "written_notes": False,
               "earphones_or_headset": False, "image_usable": True, "live_camera_view": True,
               "findings": [], "description": "", "risk": "LOW"} for p in POSITIONS]
    verdict, summary, _, flags = environment_review._summarise(photos, static_feed=True)
    assert verdict == "SUSPICIOUS" and "env_static_feed" in flags


# ══ VULN-004 — response tampering on environment/complete ══════════════════
def test_vuln004_a_tampered_passed_response_does_not_open_the_interview(client, monkeypatch):
    """The browser can be made to *show* PASSED. The interview start is decided
    by the server's own record, which still says the scan never passed."""
    iid, cand = _env_ready(client, monkeypatch)
    try:
        _env_event(client, cand, "verification_started")
        _env_event(client, cand, "camera_info", label="Integrated Camera")
        _capture(client, cand, 1, "right")
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 409                          # really refused …
        # … the attacker rewrites that answer to {"status":"PASSED"} and moves on:
        r = client.post("/api/interview/start", headers=cand)
        assert r.status_code == 409 and "environment verification" in r.json()["detail"]
        assert environment.status(iid) != "PASSED"
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln004_photos_uploaded_back_to_back_do_not_pass(client):
    """Four images posted straight to the API, without turning a camera, arrive
    within milliseconds. The real MIN_SCAN_SECONDS is enforced."""
    iid, cand = _env_ready(client)                  # no monkeypatch: real minimum
    try:
        assert environment.MIN_SCAN_SECONDS >= 4
        _env_event(client, cand, "verification_started")
        _env_event(client, cand, "camera_info", label="Integrated Camera")
        for pos in POSITIONS:
            _capture(client, cand, 1, pos)
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 409 and "too quickly" in r.json()["detail"]
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln004_scan_steps_cannot_be_skipped(client, monkeypatch):
    iid, cand = _env_ready(client, monkeypatch)
    try:
        # Photos before the scan was started are refused.
        assert _capture(client, cand, 1, "right").status_code == 409
        # Passing an attempt that never started is refused.
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 7})
        assert r.status_code == 409 and "never started" in r.json()["detail"]
        # Passing without reporting the camera is refused.
        _env_event(client, cand, "verification_started")
        for pos in POSITIONS:
            _capture(client, cand, 1, pos)
        r = client.post("/api/interview/environment/complete", headers=cand, json={"attempt": 1})
        assert r.status_code == 409 and "camera" in r.json()["detail"]
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_vuln004_made_up_failed_attempts_do_not_unlock_continue(client, monkeypatch):
    """'Continue without verification' needs three real failed attempts, not
    three invented 'incomplete' events."""
    iid, cand = _env_ready(client, monkeypatch)
    try:
        for attempt in (5, 6, 7, 5, 5):                     # never started; repeats
            _env_event(client, cand, "attempt_incomplete", attempt=attempt, reason="x")
        r = client.post("/api/interview/environment/continue", headers=cand)
        assert r.status_code == 409
        assert environment.summary(environment.get(iid))["failed_attempts"] == 0
        # The same attempt reported twice counts once.
        _env_event(client, cand, "verification_started")
        _env_event(client, cand, "attempt_incomplete", reason="x")
        _env_event(client, cand, "attempt_incomplete", reason="x")
        assert environment.summary(environment.get(iid))["failed_attempts"] == 1
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


# ══ VULN-005 — X-Forwarded-For rate-limit bypass ═══════════════════════════
class _Req:
    def __init__(self, xff_lines, host="10.128.2.15"):
        from starlette.datastructures import Headers
        self.headers = Headers(raw=[(b"x-forwarded-for", v.encode()) for v in xff_lines])
        self.client = type("C", (), {"host": host})()


def test_vuln005_client_ip_is_the_routers_hop_not_the_callers_claim():
    # The OpenShift router appends its own X-Forwarded-For line AFTER the caller's.
    assert security.client_ip(_Req(["127.0.0.1", "203.0.113.9"])) == "203.0.113.9"
    assert security.client_ip(_Req(["1.2.3.4, 5.6.7.8", "203.0.113.9"])) == "203.0.113.9"
    assert security.client_ip(_Req(["127.0.0.1, 203.0.113.9"])) == "203.0.113.9"
    # With the route's "replace" policy there is one line: the real address.
    assert security.client_ip(_Req(["203.0.113.9"])) == "203.0.113.9"
    # Garbage in the last hop is ignored, not trusted.
    assert security.client_ip(_Req(["203.0.113.9", "not-an-ip"])) == "10.128.2.15"
    assert security.client_ip(_Req([])) == "10.128.2.15"


def _begin(client, cnic, spoofed, real="198.51.100.20", otp="822100"):
    body = {"cnic": cnic, **({"otp": otp} if otp else {})}
    return client.post("/api/interview/begin", json=body,
                       headers=[("X-Moxiv-Client", "test"),
                                ("X-Forwarded-For", spoofed),          # attacker's header
                                ("X-Forwarded-For", real)])            # router's own hop


def test_vuln005_spoofing_x_forwarded_for_does_not_reset_the_limit(client, monkeypatch):
    """The report's request: X-Forwarded-For: 127.0.0.1 (and then any other
    value) to get past the 429. Every request still counts against the real IP."""
    monkeypatch.setattr(config, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(security, "limiter", security.RateLimiter())
    limit = config.RL_BEGIN[0]
    codes = [_begin(client, f"99999-00000{n:02d}-1", spoofed=f"10.0.0.{n}").status_code
             for n in range(limit + 5)]
    assert 429 not in codes[:limit]
    assert all(c == 429 for c in codes[limit:]), codes
    r = _begin(client, "99999-0000099-1", spoofed="127.0.0.1")
    assert r.status_code == 429 and int(r.headers["retry-after"]) > 0


def test_vuln005_one_cnic_is_limited_whatever_the_ip(client, monkeypatch):
    """Even from many genuinely different IPs, one CNIC gets a fixed number of tries."""
    monkeypatch.setattr(config, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(security, "limiter", security.RateLimiter())
    limit = config.RL_BEGIN_PER_CNIC[0]
    # Asking for a code (no OTP in the body), so only the per-CNIC entry limit
    # applies; code guesses have their own, tighter, per-CNIC limit as well.
    codes = [_begin(client, "99999-1111111-1", spoofed="x", real=f"203.0.113.{n}", otp=None).status_code
             for n in range(1, limit + 4)]
    assert 429 not in codes[:limit] and all(c == 429 for c in codes[limit:]), codes
    # And guessing codes for one CNIC from fresh IPs stops after the guess limit.
    monkeypatch.setattr(security, "limiter", security.RateLimiter())
    guesses = [_begin(client, "99999-2222222-1", spoofed="x", real=f"203.0.114.{n}").status_code
               for n in range(1, 15)]
    assert 429 in guesses and guesses.index(429) <= config.RL_OTP_VERIFY_PER_CNIC[0]


def test_vuln005_route_template_replaces_forwarded_headers():
    here = os.path.dirname(__file__)
    template = os.path.join(here, "..", "..", "deploy", "openshift", "template.yaml")
    if not os.path.exists(template):
        pytest.skip("deploy template not next to the backend")
    text = open(template).read()
    assert text.count("haproxy.router.openshift.io/set-forwarded-headers: replace") == 2



# ══ VAPT re-test — checks the page can't switch off ════════════════════════
# The testers pointed out that the page's own reports (tab switches, copy and
# paste) can be removed from the JavaScript, and that a deepfake can be fed in
# through a renamed virtual camera. The checks below rest on what the SERVER
# holds: the video itself, the CNIC photo, and random actions mid-interview.

def _answer_q(client, cand, q):
    return client.post("/api/interview/answer", headers=cand,
                       json={"question_id": q["question_id"], "transcript": "answer"})


# ── The video must keep arriving, and be real video ──────────────────────
def test_retest_forged_recording_stream_is_refused(client):
    """A WebM header followed by junk keeps an upload channel 'alive' without
    any video. The opening chunk must decode to a real picture."""
    iid, cand, _ = _started(client)
    forged = b"\x1a\x45\xdf\xa3\x42\x82\x84webm" + bytes(range(256)) * 4
    r = _put_chunk(client, cand, 1795160000001, 0, content=forged)
    assert r.status_code == 415
    assert _put_chunk(client, cand, 1795160000002, 0).status_code == 200      # real video is fine


def test_retest_answers_need_the_video_to_be_arriving(client, monkeypatch):
    monkeypatch.setattr(config, "RECORDING_REQUIRED", True)
    iid, cand, q = _started(client)
    # Heartbeats get through (the page can fake those) but no video at all.
    r = _answer_q(client, cand, q)
    assert r.status_code == 428 and r.json()["detail"] == "recording_required"
    assert "recording_gap" in _events(iid)
    # Real video arrives: the answer goes through.
    assert _put_chunk(client, cand, 1795160000003, 0).status_code == 200
    assert _answer_q(client, cand, q).status_code == 200
    # The video stops (last chunk two minutes ago): refused again.
    db.mutate("integrity", iid, lambda d: {**d, "monitor": {**d["monitor"],
                                                           "last_recording_ts": time.time() - 120}})
    nxt = client.get("/api/interview/status", headers=cand)
    assert nxt.status_code == 200
    intv = db.get("interviews", iid)
    pending = intv.get("pending_question") or {}
    if pending:
        r = _answer_q(client, cand, pending)
        assert r.status_code == 428 and r.json()["detail"] == "recording_required"


# ── The CNIC identity check ──────────────────────────────────────────────
def _identity_reply(**over):
    base = {"person_visible": True, "card_visible": True, "card_face_matches": True,
            "card_number_last4": "", "live_camera_view": True, "notes": ""}
    base.update(over)
    import json as _json
    return lambda prompt, image, max_tokens=700: _json.dumps(base)


def _book_cnic(iid, cnic="35202-1234567-1"):
    db.mutate("interviews", iid, lambda d: {**d, "candidate": {**d["candidate"], "cnic": cnic}})


def test_retest_identity_check_comes_first_and_becomes_the_reference(client, monkeypatch):
    iid, cand = _four_moves(client, monkeypatch, identity=False)
    try:
        ch = _challenge(client, cand).json()
        assert ch["kind"] == "identity" and "CNIC" in ch["instruction"] and ch["prepare_seconds"] >= 6
        assert _answer(client, cand, ch["challenge_ref"]).json()["status"] == "PASSED"
        assert liveness.reference_key(db.get("screening_logs", iid))
        assert _challenge(client, cand).json()["kind"] == "action"
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_retest_someone_elses_cnic_is_refused(client, monkeypatch):
    iid, cand = _four_moves(client, monkeypatch, identity=False)
    _book_cnic(iid)
    monkeypatch.setattr(llm._impl, "vision", staticmethod(_identity_reply(card_number_last4="9999")))
    try:
        r = _answer(client, cand, _challenge(client, cand).json()["challenge_ref"])
        assert r.json()["status"] == "FAILED"
        assert "identity_failed" in _events(iid)
        assert client.post("/api/interview/environment/complete", headers=cand,
                           json={"attempt": 1}).status_code == 409
        # Their own card: the number matches the booking.
        monkeypatch.setattr(llm._impl, "vision", staticmethod(_identity_reply(card_number_last4="5671")))
        assert _answer(client, cand, _challenge(client, cand).json()["challenge_ref"]).json()["status"] == "PASSED"
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_retest_face_not_matching_the_card_is_refused_and_flagged(client, monkeypatch):
    iid, cand = _four_moves(client, monkeypatch, identity=False)
    monkeypatch.setattr(llm._impl, "vision", staticmethod(_identity_reply(card_face_matches=False)))
    try:
        assert _answer(client, cand, _challenge(client, cand).json()["challenge_ref"]).json()["status"] == "FAILED"
        assert _events(iid).count("identity_failed") == 1
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


def test_retest_card_not_shown_is_just_a_retry(client, monkeypatch):
    """An honest candidate who didn't hold the card up isn't flagged as an impostor."""
    iid, cand = _four_moves(client, monkeypatch, identity=False)
    monkeypatch.setattr(llm._impl, "vision", staticmethod(_identity_reply(card_visible=False)))
    try:
        assert _answer(client, cand, _challenge(client, cand).json()["challenge_ref"]).json()["status"] == "FAILED"
        assert "identity_failed" not in _events(iid)
        assert _challenge(client, cand).json()["kind"] == "identity"            # asked again
    finally:
        config.ENV_VERIFICATION_REQUIRED = False


# ── Random live checks during the interview ──────────────────────────────
def _due_now(iid):
    """Force a live check to be owed at the question now on screen."""
    from app.interview import engine
    qn = engine.question_number(db.get("interviews", iid))
    db.mutate("integrity", iid, lambda d: {**d, "live_checks": {"at": [qn], "items": []}})


def _mid_check(client, cand, image=None):
    ch = client.post("/api/interview/live-check/challenge", headers=cand)
    assert ch.status_code == 200, ch.text
    return client.post("/api/interview/live-check", headers=cand,
                       data={"challenge_ref": ch.json()["challenge_ref"]},
                       files={"image": ("live.jpg", IMAGES["left"] if image is None else image, "image/jpeg")})


def test_retest_live_check_mid_interview_blocks_the_answer_until_done(client, monkeypatch):
    monkeypatch.setattr(config, "INTERVIEW_LIVE_CHECKS", 2)
    monkeypatch.setattr(liveness, "MIN_RESPONSE_SECONDS", 0)
    iid, cand, q = _started(client)
    _due_now(iid)
    r = _answer_q(client, cand, q)
    assert r.status_code == 428 and r.json()["detail"] == "live_check_required"
    assert _mid_check(client, cand).json()["status"] == "PASSED"
    assert _answer_q(client, cand, q).status_code == 200
    # Not owed any more: no challenge can be asked for.
    assert client.post("/api/interview/live-check/challenge", headers=cand).status_code == 409


def test_retest_a_different_person_mid_interview_is_flagged(client, monkeypatch):
    """A swapped person, or a deepfake of someone else, fails the face comparison."""
    monkeypatch.setattr(config, "INTERVIEW_LIVE_CHECKS", 2)
    monkeypatch.setattr(liveness, "MIN_RESPONSE_SECONDS", 0)
    iid, cand, q = _started(client)
    # An identity photo on record to compare against.
    key = f"interviews/{iid}/environment/liveness-1-ref.jpg"
    storage.put_bytes(key, IMAGES["right"])
    db.put("screening_logs", iid, {**environment.get(iid), "liveness": [
        {"id": "ref", "attempt": 1, "challenge": liveness.IDENTITY, "status": "PASSED", "key": key}]})
    _due_now(iid)
    seen = {}

    def other_person(prompt, image, max_tokens=700):
        seen["compared"] = "LEFT" in prompt
        return '{"person_visible": true, "action_performed": true, "live_camera_view": true, "same_person": false, "notes": "Different face."}'
    monkeypatch.setattr(llm._impl, "vision", staticmethod(other_person))
    r = _mid_check(client, cand).json()
    assert r["status"] == "FAILED" and seen["compared"]
    assert "face_mismatch" in _events(iid)
    doc = integrity.finalize(iid)
    assert doc["monitoring_complete"] is False and doc["flag_level"] == "HIGH"


def test_retest_candidate_is_never_stuck_on_a_live_check(client, monkeypatch):
    monkeypatch.setattr(config, "INTERVIEW_LIVE_CHECKS", 2)
    monkeypatch.setattr(liveness, "MIN_RESPONSE_SECONDS", 0)
    iid, cand, q = _started(client)
    _due_now(iid)
    monkeypatch.setattr(llm._impl, "vision", staticmethod(
        lambda p, i, max_tokens=700: '{"person_visible": true, "action_performed": false, "live_camera_view": true}'))
    for _ in range(live_checks.MAX_TRIES):
        r = _mid_check(client, cand).json()
        assert r["status"] == "FAILED"
    assert r["done"] is True
    assert _answer_q(client, cand, q).status_code == 200                  # goes on, flagged
    assert _events(iid).count("live_check_failed") == 1


# ── AI review of the server's own copy of the video ──────────────────────
def _video_key(iid, data):
    key = f"interviews/{iid}/recording-1.webm"
    storage.put_bytes(key, data)
    return key


def test_retest_video_review_flags_what_the_page_never_reported(client, monkeypatch):
    monkeypatch.setattr(config, "VIDEO_REVIEW_ENABLED", True)
    monkeypatch.setattr(config, "VIDEO_REVIEW_EVERY_SECONDS", 5)
    iid, cand, _ = _started(client)
    key = _video_key(iid, real_webm(seconds=22, fps=2))
    monkeypatch.setattr(llm._impl, "vision", staticmethod(lambda p, i, max_tokens=700: (
        '{"candidate_visible": true, "people_count": 2, "looking_at_screen": false,'
        ' "phone_or_tablet": true, "notes": "Someone beside them, phone in hand."}')))
    rv = video_review.review(iid, [key])
    assert rv["frames_checked"] >= 4 and len(rv["frames"]) == rv["frames_checked"]
    ev = _events(iid)
    assert {"video_multiple_people", "video_device", "video_looking_away"} <= set(ev)
    # Scoring again doesn't re-run it (or pay for it twice), and never doubles a flag.
    calls = {"n": 0}
    monkeypatch.setattr(llm._impl, "vision", staticmethod(lambda p, i, max_tokens=700: calls.update(n=calls["n"] + 1) or "{}"))
    video_review.review(iid, [key])
    assert calls["n"] == 0 and _events(iid).count("video_device") == 1
    admin = client.get(f"/api/admin/interviews/{iid}", headers=_admin(client)).json()
    assert admin["video_review"]["frames"][0]["url"]


def test_retest_video_review_one_odd_frame_is_not_a_finding(client, monkeypatch):
    monkeypatch.setattr(config, "VIDEO_REVIEW_ENABLED", True)
    monkeypatch.setattr(config, "VIDEO_REVIEW_EVERY_SECONDS", 5)
    iid, cand, _ = _started(client)
    key = _video_key(iid, real_webm(seconds=32, fps=2))
    replies = iter(['{"candidate_visible": false, "people_count": 0, "looking_at_screen": false, "phone_or_tablet": false}']
                   + ['{"candidate_visible": true, "people_count": 1, "looking_at_screen": true, "phone_or_tablet": false}'] * 20)
    monkeypatch.setattr(llm._impl, "vision", staticmethod(lambda p, i, max_tokens=700: next(replies)))
    rv = video_review.review(iid, [key])
    assert rv["findings"] == []


def test_retest_forged_video_file_is_undecodable_and_non_compliant(client, monkeypatch):
    monkeypatch.setattr(config, "VIDEO_REVIEW_ENABLED", True)
    iid, cand, _ = _started(client)
    key = _video_key(iid, b"\x1a\x45\xdf\xa3\x42\x82\x84webm" + bytes(range(256)) * 50)
    rv = video_review.review(iid, [key])
    assert "recording_undecodable" in rv["findings"]
    doc = integrity.finalize(iid)
    assert doc["monitoring_complete"] is False and doc["flag_level"] == "HIGH"


def test_retest_video_review_compares_against_the_identity_photo(client, monkeypatch):
    monkeypatch.setattr(config, "VIDEO_REVIEW_ENABLED", True)
    monkeypatch.setattr(config, "VIDEO_REVIEW_EVERY_SECONDS", 5)
    iid, cand, _ = _started(client)
    ref = f"interviews/{iid}/environment/liveness-1-ref.jpg"
    storage.put_bytes(ref, IMAGES["right"])
    db.put("screening_logs", iid, {**environment.get(iid), "liveness": [
        {"id": "ref", "attempt": 1, "challenge": liveness.IDENTITY, "status": "PASSED", "key": ref}]})
    key = _video_key(iid, real_webm(seconds=22, fps=2))
    monkeypatch.setattr(llm._impl, "vision", staticmethod(lambda p, i, max_tokens=700: (
        '{"candidate_visible": true, "people_count": 1, "looking_at_screen": true,'
        ' "phone_or_tablet": false, "same_person": false}' if "LEFT" in p else "{}")))
    rv = video_review.review(iid, [key])
    assert rv["compared_with_identity"] and "video_face_mismatch" in rv["findings"]


# ── AI usage is recorded and reported (Nucleus AI monitoring) ────────────────
def test_ai_usage_is_recorded_and_reported(client, monkeypatch):
    from app.llm import anthropic as anth, usage

    class _R:
        status_code = 200
        headers = {}
        def json(self):
            return {"model": "claude-sonnet-5-5", "content": [{"type": "text", "text": "{}"}],
                    "usage": {"input_tokens": 120, "output_tokens": 30, "cache_read_input_tokens": 50}}

    class _S:
        def post(self, *a, **k):
            return _R()

    monkeypatch.setattr(config, "ANTHROPIC_API_KEY", "test-key")
    old = anth._sess
    anth._sess = lambda: _S()
    try:
        def total(rows, field):
            return sum(r[field] for r in rows if r["model"] == "claude-sonnet-5-5")
        before = usage.report(1)["rows"]
        anth.vision("check", b"\xff\xd8jpeg", 100)
        anth.vision("check", b"\xff\xd8jpeg", 100)
    finally:
        anth._sess = old
    rows = usage.report(1)["rows"]
    assert total(rows, "calls") - total(before, "calls") == 2
    assert total(rows, "input_tokens") - total(before, "input_tokens") == 240
    assert total(rows, "cached_input_tokens") - total(before, "cached_input_tokens") == 100
    r = client.get("/api/admin/llm-usage?days=1", headers=_admin(client))
    assert r.status_code == 200 and any(x["model"] == "claude-sonnet-5-5" for x in r.json()["rows"])
    assert client.get("/api/admin/llm-usage").status_code in (401, 403)
