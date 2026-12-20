"""
Marketplace Matching Agent.

For every OPEN internal opportunity, this ranks the internal population against it
and caches the top matches on the opportunity, so a manager opening a role always
sees a live internal shortlist without pressing a button. It is the two-sided
engine: the same matches also power an employee's recommendations.

Runs the deterministic matcher (fast, no external calls) on every tick; the LLM
rationale is left for the on-demand "Run AI Match" button so ticks stay cheap. To
keep the activity feed meaningful, an opportunity is only logged when its top
match set actually changes (a new person entered the shortlist), tracked by a
signature on the opportunity.
"""
import logging
import hashlib

from app.core import config
from app.modules.agents.base import BaseAgent
from app.modules.marketplace import service as mkt

log = logging.getLogger("moxiv.agents.marketplace_match")


def _sig(matches: list[dict]) -> str:
    raw = "|".join(f"{m.get('employee_id')}:{m.get('score')}" for m in matches)
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


class MarketplaceMatchAgent(BaseAgent):
    kind = "marketplace_match"

    def tick(self) -> dict:
        tenant = self.tenant_id
        summary = {"opportunities_matched": 0, "matches_made": 0, "actions": 0}

        for opp in mkt.list_opportunities(tenant, status="OPEN"):
            oid = opp["opportunity_id"]
            prev = opp.get("match_signature")
            try:
                res = mkt.run_match(tenant, oid, with_rationale=False)
            except Exception as exc:  # noqa: BLE001
                log.warning("match failed for %s: %s", oid, exc)
                continue
            matches = res.get("matches") or []
            sig = _sig(matches)

            # Persist the signature so we only announce genuine changes.
            fresh = mkt.get_opportunity(tenant, oid)
            if fresh:
                fresh["match_signature"] = sig
                from app.db import facade as db
                from app.core.utils import to_dynamo
                db.put(config.T_OPPORTUNITIES, to_dynamo(fresh))

            if matches and sig != prev:
                top = matches[0]
                summary["opportunities_matched"] += 1
                summary["matches_made"] += len(matches)
                summary["actions"] += 1
                self.log(
                    "matched",
                    f"{len(matches)} internal candidate(s) matched to "
                    f"{opp.get('title')} — top fit {top.get('name')} "
                    f"({top.get('score'):.0f}/100).",
                    level="success",
                    entity={"type": "opportunity", "id": oid, "label": opp.get("title")},
                    meta={"qualified": res.get("qualified"),
                          "top": top.get("name"), "top_score": top.get("score")})
        return summary
