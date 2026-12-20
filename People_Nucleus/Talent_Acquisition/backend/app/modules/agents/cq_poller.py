"""
Culture Quotient poller.

The webhook is the fast path: CQ posts a finished assessment and the inbox
agent files it within seconds. But CQ's server has no network route to this
cluster — traffic from their zone dies in a transit firewall — so today
nothing arrives that way. Our side can reach theirs, which is the asymmetry
this agent exploits: instead of waiting to be called, it asks.

It stays useful after the firewall opens. A webhook that exhausts its five
retries, a delivery that lands mid-deploy, a candidate scored while the queue
was draining — all of it is caught on the next pass. Two roads to the same
place, and results stop depending on either one being perfect.

Dedupe is by CQ's candidate id, per CQ's own guidance: a report is written
once when scoring completes and is immutable afterwards, so a candidate that
has already been ingested can be skipped outright rather than re-fetched. The
webhook carries the same identity, so whichever arrives first wins and the
other is a no-op.
"""
import logging

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, from_dynamo
from app.modules.agents.base import BaseAgent
from app.modules.talent_acquisition import cq_admin
from app.modules.talent_acquisition import culture_quotient as cq

log = logging.getLogger("moxiv.agents.cq_poller")


class CQPollerAgent(BaseAgent):
    kind = "cq_poller"

    def tick(self) -> dict:
        tenant = self.tenant_id
        batch = int(self.config.get("batch_size", config.CQ_POLL_BATCH))
        summary = {"scored_in_cq": 0, "ingested": 0, "unmatched": 0,
                   "already_had": 0, "actions": 0}

        if not cq_admin.configured():
            return summary

        try:
            rows = cq_admin.list_candidates()
        except cq_admin.CQError as exc:
            # An outage on their side is not an error on ours — the next tick
            # picks up whatever was missed, which is the point of polling.
            log.warning("CQ poll failed: %s", exc.detail)
            self.log("error", f"Could not reach Culture Quotient: {exc.detail}",
                     level="error")
            summary["actions"] += 1
            return summary

        scored = [r for r in rows if r.get("scored")]
        summary["scored_in_cq"] = len(scored)
        # Newest first: if there is a backlog, the freshest results land first.
        scored.sort(key=lambda r: str(r.get("completedAt") or ""), reverse=True)

        for row in scored[:batch]:
            try:
                self._ingest_one(tenant, row, summary)
            except Exception as exc:  # noqa: BLE001 — one row can't stop the tick
                log.exception("CQ poll: row failed (%s)", row.get("candidateId"))
                self.log("error",
                         f"Culture Quotient result for {row.get('email') or row.get('candidateId')} "
                         f"could not be ingested: {exc}", level="error")
                summary["actions"] += 1
        return summary

    def _ingest_one(self, tenant: str, row: dict, summary: dict) -> None:
        cq_id = str(row.get("candidateId") or "")
        email = str(row.get("email") or "")
        if not cq_id:
            return

        cid = cq.find_candidate_id(tenant, email=email)
        if not cid:
            # Assessed in CQ but not a Nucleus candidate — CQ also serves
            # people invited straight from Workable, so this is normal.
            summary["unmatched"] += 1
            return

        cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant,
                                         "candidate_id", cid)) or {}
        if cand.get("cq_status") == "COMPLETED" and cand.get("cq_external_id") == cq_id:
            summary["already_had"] += 1
            return

        report = cq_admin.report(cq_id)
        cq.store_report(tenant, cid, report, source="poll")
        db.update(config.T_CANDIDATES, {"tenant_id": tenant, "candidate_id": cid},
                  "SET cq_external_id = :x, cq_polled_at = :t",
                  {":x": cq_id, ":t": now_iso()})

        summary["ingested"] += 1
        summary["actions"] += 1
        score = row.get("totalScore")
        band = row.get("band") or ""
        held = isinstance(score, (int, float)) and float(score) < cq.HOLD_BELOW
        self.log("ingested",
                 f"Pulled {row.get('name') or email}'s Culture Quotient result — "
                 f"{round(float(score))} ({band})." + (" Held for review." if held else ""),
                 level="warning" if held else "success",
                 entity={"type": "candidate", "id": cid, "label": row.get("name") or email})
