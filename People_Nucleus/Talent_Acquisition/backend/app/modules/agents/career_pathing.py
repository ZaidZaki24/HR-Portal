"""
Career Pathing Agent.

For every employee, this computes their best next moves — the opportunities they
fit today and the roles one step up whose skills they mostly cover — and writes the
result onto their profile as `career_suggestions`, so the employee's profile always
answers "where could I go, and what would I need to learn?" without an on-demand
call.

Idempotent: suggestions are only rewritten (and only logged) when they change,
tracked by a signature on the profile.
"""
import logging
import hashlib

from app.core import config
from app.db import facade as db
from app.modules.agents.base import BaseAgent
from app.modules.marketplace import service as mkt
from app.core.utils import now_iso, to_dynamo


def _sig(path: list[dict], recs: list[dict]) -> str:
    raw = "|".join(p.get("role", "") for p in path) + "##" + \
        "|".join(r.get("title", "") for r in recs)
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


log = logging.getLogger("moxiv.agents.career_pathing")


class CareerPathingAgent(BaseAgent):
    kind = "career_pathing"

    def tick(self) -> dict:
        tenant = self.tenant_id
        summary = {"recommendations_made": 0, "actions": 0}
        opps = mkt.list_opportunities(tenant, status="OPEN")

        for emp in mkt.list_employees(tenant):
            eid = emp["employee_id"]
            if emp.get("status") == "left":
                continue          # synced from HR: no longer works here
            path = mkt.career_path(tenant, emp, opps)
            recs = mkt.recommendations_for(emp, opps)
            sig = _sig(path, recs)
            if emp.get("career_sig") == sig:
                continue
            emp["career_suggestions"] = path
            emp["top_opportunities"] = [
                {"opportunity_id": r["opportunity_id"], "title": r["title"],
                 "score": r["score"], "type": r.get("type")} for r in recs[:3]]
            emp["career_sig"] = sig
            emp["career_updated_at"] = now_iso()
            db.put(config.T_EMPLOYEES, to_dynamo(emp))
            if path or recs:
                summary["recommendations_made"] += 1
                summary["actions"] += 1
                nxt = path[0]["role"] if path else (recs[0]["title"] if recs else "")
                self.log(
                    "career_path",
                    f"Mapped a path for {emp.get('name')} — "
                    f"{len(recs)} matching opportunit(ies), next step: {nxt}.",
                    level="info",
                    entity={"type": "employee", "id": eid, "label": emp.get("name")},
                    meta={"next_step": nxt, "recommendations": len(recs)})
        return summary
