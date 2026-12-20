"""
Copy every Moxiv AI-interview result Nucleus already knows about into our own
database (table MoxivResults, i.e. mv_moxivresults).

Before this table existed only the headline fields (score, recommendation) were
kept on the candidate. This pulls the full report for each candidate that has a
Moxiv interview and no saved report yet. Safe to run more than once: rows that
are already saved are skipped. Changes nothing on Moxiv's side.

Lives inside the app package because the API image ships only app/ (not
scripts/). Run it inside a nucleus-api pod (OpenShift → Pods → nucleus-api-… →
Terminal):

    python -m app.tools.backfill_moxiv_results --dry-run
    python -m app.tools.backfill_moxiv_results
"""
import os
import sys

from app.core import config
from app.core.utils import from_dynamo
from app.db import facade as db
from app.modules.talent_acquisition import moxiv

TENANT = os.environ.get("BACKFILL_TENANT", "tenant_demo")
DRY = "--dry-run" in sys.argv


def main() -> int:
    if not moxiv.configured():
        print("Moxiv is not configured (MOXIV_API_BASE / MOXIV_API_KEY); nothing to do.")
        return 1
    cands = [from_dynamo(c) for c in db.tenant_query(config.T_CANDIDATES, TENANT)]
    todo = [c for c in cands if c.get("moxiv_interview_id")]
    saved = skipped = failed = 0
    for c in todo:
        iid = c["moxiv_interview_id"]
        if db.tenant_get(config.T_MOXIV_RESULTS, TENANT, "interview_id", iid):
            skipped += 1
            continue
        label = f"{c.get('name') or c['candidate_id']} ({iid})"
        if DRY:
            print(f"would save  {label}")
            saved += 1
            continue
        try:
            moxiv.save_full_report(TENANT, c["candidate_id"], moxiv.report(iid), source="backfill")
            print(f"saved       {label}")
            saved += 1
        except Exception as exc:  # noqa: BLE001 — report and carry on
            print(f"FAILED      {label}: {exc}")
            failed += 1
    verb = "would save" if DRY else "saved"
    print(f"\n{len(todo)} candidates with a Moxiv interview: {verb} {saved}, "
          f"already saved {skipped}, failed {failed}.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
