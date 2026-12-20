"""
Culture Quotient inbox worker.

Drains the durable webhook inbox (config.T_CQ_INBOX) that the accept-fast
webhook fills. For each pending delivery it:

  1. CLAIMS it atomically (PENDING → PROCESSING) so no two worker pods ever
     process the same delivery — the claim is a guarded conditional write, and
     on Postgres it is serialised per-row by an advisory lock.
  2. Matches the candidate (by our external_ref, else by email) and stores the
     cultural profile on them.
  3. On success, DELETES the inbox row (the report now lives on the candidate,
     so the queue stays small).
  4. On failure, RETRIES (back to PENDING, attempts++) up to a limit, then moves
     the delivery to a DEAD-letter state with the error, for a human to inspect.

A worker crashing mid-delivery loses nothing: the row is still there and gets
picked up again. A flood of thousands is absorbed by the inbox and drained here.
"""
import logging

from app.core import config
from app.db import facade as db
from app.modules.agents.base import BaseAgent
from app.modules.talent_acquisition import culture_quotient as cq
from app.core.utils import now_iso, from_dynamo

log = logging.getLogger("moxiv.agents.cq_inbox")


class CQInboxAgent(BaseAgent):
    kind = "cq_inbox"

    def tick(self) -> dict:
        tenant = self.tenant_id
        batch = int(self.config.get("batch_size", config.CQ_INBOX_BATCH))
        max_attempts = int(self.config.get("max_attempts", config.CQ_INBOX_MAX_ATTEMPTS))
        summary = {"stored": 0, "retried": 0, "dead": 0, "actions": 0}

        rows = [from_dynamo(x) for x in db.tenant_query(config.T_CQ_INBOX, tenant)]
        pending = [r for r in rows if (r.get("status") or "PENDING") == "PENDING"]
        pending.sort(key=lambda r: r.get("received_at") or "")

        for item in pending[:batch]:
            try:
                self._process_one(item, max_attempts, summary)
            except Exception as exc:  # noqa: BLE001 — one bad row can't stop the tick
                log.exception("cq inbox item failed hard: %s", item.get("inbox_id"))
                self.log("error", f"CQ inbox item {item.get('inbox_id')} errored: {exc}",
                         level="error")
                summary["actions"] += 1
        return summary

    def _process_one(self, item, max_attempts, summary):
        tenant = self.tenant_id
        iid = item["inbox_id"]

        # 1. Claim — PENDING → PROCESSING. Only one worker can win this.
        claimed = db.update_if(
            config.T_CQ_INBOX, {"tenant_id": tenant, "inbox_id": iid},
            "SET #s = :p, claimed_at = :now",
            {":p": "PROCESSING", ":now": now_iso()},
            condition=lambda it: bool(it) and (it.get("status") or "PENDING") == "PENDING",
            names={"#s": "status"})
        if not claimed:
            return  # another worker already took it
        summary["actions"] += 1

        # 2. Match + store.
        try:
            cid = cq.find_candidate_id(tenant, item.get("external_ref", ""), item.get("email", ""))
            if not cid:
                raise ValueError(
                    f"no candidate matches {item.get('email') or item.get('external_ref') or '(none)'}")
            cq.store_report(tenant, cid, item.get("report") or {}, source="webhook")
            # 3. Success → remove from the inbox.
            db.delete(config.T_CQ_INBOX, {"tenant_id": tenant, "inbox_id": iid})
            summary["stored"] += 1
            self.log("stored",
                     f"Stored Culture Quotient profile for {item.get('email') or cid}.",
                     level="success",
                     entity={"type": "candidate", "id": cid, "label": item.get("email")})
        except Exception as exc:  # noqa: BLE001
            # 4. Retry, or dead-letter after the limit.
            attempts = int(item.get("attempts", 0)) + 1
            if attempts >= max_attempts:
                db.update(config.T_CQ_INBOX, {"tenant_id": tenant, "inbox_id": iid},
                          "SET #s = :d, attempts = :a, last_error = :e",
                          {":d": "DEAD", ":a": attempts, ":e": str(exc)[:400]},
                          names={"#s": "status"})
                summary["dead"] += 1
                self.log("dead_letter",
                         f"Gave up on a Culture Quotient delivery after {attempts} tries: {exc}",
                         level="error")
            else:
                db.update(config.T_CQ_INBOX, {"tenant_id": tenant, "inbox_id": iid},
                          "SET #s = :p, attempts = :a, last_error = :e",
                          {":p": "PENDING", ":a": attempts, ":e": str(exc)[:400]},
                          names={"#s": "status"})
                summary["retried"] += 1
