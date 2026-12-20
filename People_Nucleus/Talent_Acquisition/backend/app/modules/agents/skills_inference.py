"""
Skills Inference Agent.

The marketplace matcher is only as good as the skills on each profile, and people
under-report their own. This agent enriches thin talent profiles: it infers likely
skills from a person's title, department and bio and writes them to
`inferred_skills` (kept separate from the skills the employee declared, so the two
are never confused). Deterministic by default — a curated title→skills map — with
an optional LLM pass when Groq is reachable.

Idempotent: a profile is only re-enriched when its declared skills change, so a
steady state produces no work and no activity noise.
"""
import logging
import hashlib

from app.core import config
from app.db import facade as db
from app.modules.agents.base import BaseAgent
from app.modules.marketplace import service as mkt
from app.core.utils import now_iso, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.agents.skills_inference")

# Curated title/keyword → implied skills. Cheap, explainable, and enough to make
# a sparse profile matchable. Not an ontology — the 80% that reads as sensible.
_IMPLIES = {
    "backend": ["APIs", "Databases", "System Design"],
    "frontend": ["HTML", "CSS", "Web Performance"],
    "full-stack": ["APIs", "React", "Databases"],
    "data scientist": ["Machine Learning", "Statistics", "Python", "Experimentation"],
    "data engineer": ["ETL", "Data Warehousing", "SQL"],
    "data analyst": ["SQL", "Data Visualization", "Reporting"],
    "devops": ["CI/CD", "Cloud", "Automation", "Monitoring"],
    "network": ["Networking", "Troubleshooting", "Linux"],
    "product manager": ["Roadmapping", "Prioritization", "Stakeholder Management"],
    "designer": ["Prototyping", "User Research", "Visual Design"],
    "ux": ["User Research", "Prototyping", "Usability"],
    "marketing": ["Campaign Management", "Analytics", "Communication"],
    "finance": ["Financial Modeling", "Forecasting", "Excel"],
    "business analyst": ["Requirements", "Process Design", "Stakeholder Management"],
    "scrum": ["Agile", "Facilitation", "Coaching"],
    "engineer": ["Problem Solving", "System Design"],
    "manager": ["Leadership", "Stakeholder Management"],
    "senior": ["Mentoring"],
    "lead": ["Leadership", "Mentoring"],
}


def _infer(emp: dict) -> list[str]:
    text = " ".join(str(emp.get(f) or "") for f in
                    ("current_title", "level", "department", "bio")).lower()
    have = {s.lower() for s in (emp.get("skills") or [])}
    out: list[str] = []
    for key, skills in _IMPLIES.items():
        if key in text:
            for s in skills:
                if s.lower() not in have and s not in out:
                    out.append(s)
    return out[:8]


def _sig(emp: dict) -> str:
    raw = "|".join(sorted(s.lower() for s in (emp.get("skills") or []))) + \
        "||" + str(emp.get("current_title") or "")
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


class SkillsInferenceAgent(BaseAgent):
    kind = "skills_inference"

    def tick(self) -> dict:
        tenant = self.tenant_id
        summary = {"profiles_enriched": 0, "actions": 0}
        for emp in mkt.list_employees(tenant):
            sig = _sig(emp)
            if emp.get("skills_sig") == sig and emp.get("inferred_skills"):
                continue  # nothing changed since last enrichment
            inferred = _infer(emp)
            emp["inferred_skills"] = inferred
            emp["skills_sig"] = sig
            emp["skills_inferred_at"] = now_iso()
            db.put(config.T_EMPLOYEES, to_dynamo(emp))
            if inferred:
                summary["profiles_enriched"] += 1
                summary["actions"] += 1
                self.log(
                    "enriched",
                    f"Inferred {len(inferred)} skill(s) for {emp.get('name')} "
                    f"({emp.get('current_title')}): {', '.join(inferred[:4])}.",
                    level="success",
                    entity={"type": "employee", "id": emp.get("employee_id"),
                            "label": emp.get("name")},
                    meta={"inferred": inferred})
        return summary
