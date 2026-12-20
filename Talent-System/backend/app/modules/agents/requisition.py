"""
Requisition Agent.

Unlike the screening/interview agents (which discover their own work each tick),
this agent is EVENT-DRIVEN: an external system fires an alert/notification at the
public webhook (POST /webhooks/requisition), which lands one event on this
agent's inbox. On its next tick the agent drains the inbox and processes each
requisition.

The webhook -> inbox -> tick pipeline is complete and observable now:
  • `receive_trigger()` records the incoming event (feed + metric + inbox).
  • `RequisitionAgent.tick()` drains the inbox and processes each event.

The ACTION logic inside `_process()` is intentionally a placeholder — the user
will define what a requisition should do (open a job, notify, etc.). Everything
around it (auth, delivery, retries, monitoring, metrics) is production-ready.
"""
import logging

from app.modules.agents import store as store
from app.modules.agents.base import BaseAgent
from app.core.utils import now_iso, new_id

log = logging.getLogger("moxiv.agents.requisition")

REQUISITION_AGENT_ID = store.agent_id_for(store.KIND_REQUISITION)   # "agent_requisition"

# Seed the tenant's default agents only once per process — ensure_defaults does a
# full agent-list query, which we don't want on every webhook call.
_seeded: set[str] = set()


# ── Ingress: called by the webhook when an external system triggers us ──────
def receive_trigger(tenant_id: str, payload: dict, source: str | None = None) -> str:
    """
    Record one external requisition trigger. Returns a request_id the caller can
    log on their side. Idempotent-friendly: if the payload carries an
    "external_id" it's kept on the event so the processing step can de-dupe.
    """
    if tenant_id not in _seeded:
        store.ensure_defaults(tenant_id)
        _seeded.add(tenant_id)
    request_id = new_id("req")
    event = {
        "id": request_id,
        "received_at": now_iso(),
        "source": source or (payload.get("source") if isinstance(payload, dict) else "") or "external",
        "external_id": str(payload.get("external_id", "")) if isinstance(payload, dict) else "",
        "payload": payload if isinstance(payload, dict) else {"raw": payload},
    }
    store.enqueue_inbox(tenant_id, REQUISITION_AGENT_ID, event)
    store.increment_metric(tenant_id, REQUISITION_AGENT_ID, "requisitions_received", 1)
    store.log_activity(
        tenant_id, REQUISITION_AGENT_ID, "trigger",
        f"Received requisition trigger from {event['source']}",
        level="info",
        meta={"request_id": request_id, "external_id": event["external_id"], "payload": event["payload"]},
    )
    log.info("requisition trigger %s received for %s", request_id, tenant_id)
    return request_id


class RequisitionAgent(BaseAgent):
    kind = store.KIND_REQUISITION

    def tick(self) -> dict:
        # Re-read for the freshest inbox (the webhook may have appended since the
        # runtime discovered this agent).
        record = store.get_agent(self.tenant_id, self.agent_id) or self.record
        inbox = record.get("inbox") or []
        if not inbox:
            return {"actions": 0}   # nothing waiting — quiet tick

        batch = int(self.config.get("batch_size", 10))
        todo = inbox[:batch]
        processed = 0
        for event in todo:
            try:
                self._process(event)
                processed += 1
            except Exception as exc:  # noqa: BLE001 - one bad event mustn't stall the rest
                self.log("error", f"Failed to process requisition {event.get('id')}: {exc}",
                         level="error", meta={"request_id": event.get("id")})
                processed += 1   # still remove it so it doesn't loop forever

        # remove exactly the ones we handled (oldest first); newer arrivals stay
        store.pop_inbox(self.tenant_id, self.agent_id, processed)
        return {"requisitions_processed": processed, "actions": processed}

    # ── the action logic (placeholder — user will define this) ─────────────
    def _process(self, event: dict):
        payload = event.get("payload") or {}
        rid = event.get("id")
        # TODO: real requisition actions go here once the logic is defined
        # (e.g. open a job, kick off sourcing, notify a hiring manager...).
        self.log(
            "processed",
            f"Processed requisition {rid} from {event.get('source')} "
            f"(fields: {', '.join(list(payload.keys())[:6]) or 'none'})",
            level="success",
            entity={"type": "requisition", "id": rid, "label": event.get("external_id") or rid},
            meta={"request_id": rid, "payload": payload},
        )
