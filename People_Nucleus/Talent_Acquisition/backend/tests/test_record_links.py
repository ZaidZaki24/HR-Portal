"""
Links to a record open the right record, or say clearly why they can't.

Backend half of the review "View Profile / View Assessment return 404":
  - a line manager can open the profile of a candidate on their own
    requisition, including its Communication Logs (which used to be refused);
  - the same manager gets 404 (not a confirmation the record exists) for a
    candidate on someone else's requisition, and 403 for an HR-only page;
  - the candidate list says which pipeline stage each candidate is in, so the
    CRM groups them by the same rule as the board.

No network; a throwaway SQLite file.

Run:  python tests/test_record_links.py
"""
import os
import sys
import tempfile
import traceback

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "links.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core import config  # noqa: E402
from app.core.utils import to_dynamo  # noqa: E402
from app.db import facade as db  # noqa: E402
from app.modules.integrations import org_directory as org  # noqa: E402
from app.modules.talent_acquisition import scope  # noqa: E402

T = "tenant_links"
LM = {"role": "line_manager", "email": "laila@jazz.com.pk", "tenant_id": T, "name": "Laila"}


def setup():
    # The directory isn't reachable in tests: a manager's scope is their own email.
    org.scope_emails = lambda email, role=None: {email.lower()}
    for rid, job, owner in (("r_mine", "j_mine", LM["email"]), ("r_other", "j_other", "someone@jazz.com.pk")):
        db.put(config.T_REQUISITIONS, to_dynamo({"tenant_id": T, "requisition_id": rid, "job_id": job,
                                                 "owner_email": owner, "job_title": rid, "created_at": "2026-11-01"}))
    for cid, job in (("c_mine", "j_mine"), ("c_other", "j_other")):
        db.put(config.T_CANDIDATES, to_dynamo({"tenant_id": T, "candidate_id": cid, "job_id": job,
                                               "name": cid, "email": f"{cid}@example.com"}))


def test_manager_opens_own_candidate_and_its_comms():
    assert scope.gate(LM, "GET", "/candidates/c_mine") is None
    assert scope.gate(LM, "GET", "/candidates/c_mine/timeline") is None
    assert scope.gate(LM, "GET", "/ta/candidates/c_mine/ai-interview/report") is None


def test_manager_gets_404_for_someone_elses_candidate_and_403_for_hr_pages():
    assert scope.gate(LM, "GET", "/candidates/c_other") == 404
    assert scope.gate(LM, "GET", "/candidates/c_other/timeline") == 404
    assert scope.gate(LM, "GET", "/candidates/c_missing") == 404
    assert scope.gate(LM, "GET", "/tenant/settings") == 403
    assert scope.gate(LM, "POST", "/candidates/c_mine/message") == 403


def test_candidate_list_carries_the_pipeline_stage():
    from app.modules.candidates import router
    rows = router.list_candidates(me={"role": "recruiter", "tenant_id": T}, x_tenant_id=None)
    stages = {r["candidate_id"]: r.get("pipeline_stage") for r in rows}
    assert stages and all(s for s in stages.values()), stages
    assert stages["c_mine"] == "APPLIED"


if __name__ == "__main__":
    setup()
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            traceback.print_exc()
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
