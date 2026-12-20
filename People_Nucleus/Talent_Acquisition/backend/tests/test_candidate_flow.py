"""
End-to-end check of the candidate interview flow, endpoint by endpoint.

    python test_candidate_flow.py                      # against https://52.63.65.140/api
    python test_candidate_flow.py http://localhost:8080

Walks the same sequence a real candidate does — redeem invite, consent,
identity enrolment, start, answer, signals, frame check, complete, status —
and reports each endpoint separately so a failure names the step that broke
rather than just "the interview does not work".

It creates its own throwaway job + invite so it can run any time without
needing a live candidate link.
"""
import json
import sys
import time

import requests

BASE = (sys.argv[1] if len(sys.argv) > 1 else "https://52.63.65.140/api").rstrip("/")
S = requests.Session()
S.verify = False  # the box uses a self-signed cert
requests.packages.urllib3.disable_warnings()  # noqa

PASS, FAIL, SKIP = [], [], []


def call(method, path, *, token=None, body=None, expect=200, note=""):
    url = f"{BASE}{path}"
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    try:
        r = S.request(method, url, headers=h, json=body, timeout=60)
    except Exception as exc:  # noqa: BLE001
        FAIL.append((f"{method} {path}", f"{exc.__class__.__name__}: {str(exc)[:110]}"))
        print(f"  FAIL  {method:<5} {path:<34} {exc.__class__.__name__}")
        return None
    ok = r.status_code == expect
    tag = "ok  " if ok else "FAIL"
    detail = "" if ok else f"got {r.status_code}: {r.text[:150]}"
    print(f"  {tag}  {method:<5} {path:<34} {r.status_code} {note} {detail}")
    (PASS if ok else FAIL).append((f"{method} {path}", detail))
    if not r.text:
        return {}
    try:
        return r.json()
    except ValueError:
        return {}


def main():
    print(f"\nCandidate flow against {BASE}")
    print("=" * 78)

    # ── 0. plumbing ────────────────────────────────────────────────────────
    print("\n0. reachability")
    call("GET", "/health")
    call("GET", "/ready")

    # ── 1. staff login, to create a job + invite ───────────────────────────
    print("\n1. staff login (dev login) + fixture job")
    lo = call("POST", "/auth/dev-login", body={"cnic": "6110136307989"})
    staff = (lo or {}).get("access_token")
    if not staff:
        print("\n  cannot continue without a staff token — is ENABLE_DEV_LOGIN=true?")
        summary()
        return 1

    job = call("POST", "/jobs", token=staff, body={
        "title": "Flow Test Engineer",
        "description": "Automated end-to-end flow check.",
        "location": "Lahore", "employment_type": "full_time",
        "seniority": "mid", "total_questions": 3,
    }, expect=200)
    job_id = (job or {}).get("job_id") or (job or {}).get("id")
    if not job_id:
        print("  no job id returned; cannot build an invite")
        summary()
        return 1

    inv = call("POST", f"/jobs/{job_id}/invite", token=staff,
               body={"email": "flowtest@example.com", "name": "Flow Test"})
    invite = (inv or {}).get("invite_token") or (inv or {}).get("token")

    # The invite link must resolve in the frontend, not just be a string —
    # it pointed at a non-existent /i/ route and 404'd for every candidate.
    link = (inv or {}).get("invite_link") or ""
    if link:
        page = BASE.replace("/api", "")
        try:
            code = S.get(f"{page}{link}", timeout=30).status_code
        except Exception:  # noqa: BLE001
            code = 0
        tag = "ok  " if code == 200 else "FAIL"
        (PASS if code == 200 else FAIL).append(
            (f"GET {link[:24]}… (invite page)", f"got {code}, expected 200"))
        print(f"  {tag}  GET   {'(invite link resolves)':<34} {code}")
    if not invite:
        invite = link.rsplit("/", 1)[-1] if link else None
    if not invite:
        print(f"  no invite token in response: {json.dumps(inv)[:200]}")
        summary()
        return 1

    # ── 2. candidate redeems the invite ────────────────────────────────────
    print("\n2. candidate session")
    red = call("POST", "/auth/redeem-invite", body={"invite_token": invite})
    ctok = (red or {}).get("access_token")
    interview_id = (red or {}).get("interview_id")
    if not ctok:
        print("  invite redemption failed — the rest of the flow cannot run")
        summary()
        return 1

    # ── 3. consent + CV ────────────────────────────────────────────────────
    print("\n3. consent and CV")
    call("POST", "/consent", token=ctok,
         body={"flags": {"recording": True, "ai": True, "data": True}})
    cv = call("POST", "/cv/upload-url", token=ctok, body={})
    if cv and cv.get("upload_url"):
        print("        (presigned S3 upload URL issued)")

    # ── 4. identity verification ───────────────────────────────────────────
    print("\n4. identity verification")
    sel = call("POST", "/identity/selfie-url", token=ctok,
               body={"interview_id": interview_id})
    if sel and sel.get("upload_url"):
        print("        (presigned selfie URL issued)")

    # ── 5. the interview itself ────────────────────────────────────────────
    print("\n5. interview")
    st = call("POST", "/interview/start", token=ctok, body={})
    iid = (st or {}).get("interview_id") or interview_id
    q = (st or {}).get("question") or {}
    qid = q.get("question_id") or q.get("id")
    if qid:
        # The text lives under question.question — the frontend reads
        # r.question.question, so the test must check the same field.
        print(f"        Q: {str(q.get('question'))[:64]}")
        print(f"        audio: {'yes' if st.get('audio_url') else 'MISSING (Polly TTS failed)'}")
        call("POST", "/interview/answer", token=ctok, body={
            "interview_id": iid, "question_id": qid,
            "transcript": "I have five years of backend experience with Python and AWS."})
    else:
        SKIP.append(("POST /interview/answer", "no question returned by /interview/start"))
        print("  SKIP  POST  /interview/answer               no question from start")

    call("POST", "/interview/signal", token=ctok,
         body={"interview_id": iid, "type": "tab_blur", "meta": {}})
    call("POST", "/interview/frame-url", token=ctok, body={"interview_id": iid})
    call("POST", "/interview/recording-url", token=ctok,
         body={"interview_id": iid, "part": 1})

    # ── 6. finish ──────────────────────────────────────────────────────────
    print("\n6. completion")
    call("POST", "/interview/complete", token=ctok, body={"interview_id": iid})
    time.sleep(1)
    call("GET", f"/interview/status/{iid}", token=ctok)

    summary()
    return 1 if FAIL else 0


def summary():
    print("\n" + "=" * 78)
    print(f"  passed {len(PASS)}   failed {len(FAIL)}   skipped {len(SKIP)}")
    if FAIL:
        print("\n  FAILURES")
        for name, detail in FAIL:
            print(f"    {name}\n      {detail[:220]}")
    if SKIP:
        print("\n  SKIPPED")
        for name, detail in SKIP:
            print(f"    {name} — {detail}")
    print()


if __name__ == "__main__":
    sys.exit(main())
