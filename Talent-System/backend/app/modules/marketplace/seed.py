"""
Demo data for the Internal Talent Marketplace.

A believable slice of a JazzWorld workforce — engineers, data people, product,
marketing, finance — with skills and aspirations chosen so the matcher produces
sensible, demonstrable results (e.g. a back-end engineer who lists "machine
learning" as an aspiration surfaces for the ML Platform gig). Idempotent: seeded
employees/opportunities carry deterministic ids, so re-running tops up rather than
duplicating.
"""
import logging

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, to_dynamo, from_dynamo
from app.modules.marketplace import service as mkt

log = logging.getLogger("moxiv.marketplace.seed")

_EMPLOYEES = [
    {"id": "emp_seed_ayesha", "name": "Ayesha Raza", "current_title": "Senior Backend Engineer",
     "department": "Technology", "level": "Senior", "location": "Islamabad", "availability": "open",
     "skills": ["Python", "FastAPI", "PostgreSQL", "AWS", "Docker", "REST APIs", "Microservices"],
     "aspirations": ["Machine Learning", "AI platforms", "Tech Lead"],
     "bio": "Owns the billing microservices. Wants to move into applied ML."},
    {"id": "emp_seed_bilal", "name": "Bilal Ahmed", "current_title": "Data Scientist",
     "department": "AI", "level": "Mid", "location": "Lahore", "availability": "curious",
     "skills": ["Python", "Machine Learning", "SQL", "Pandas", "TensorFlow", "Statistics", "NLP"],
     "aspirations": ["Generative AI", "MLOps", "Lead Data Scientist"],
     "bio": "Churn and propensity models for JazzCash."},
    {"id": "emp_seed_sana", "name": "Sana Malik", "current_title": "Product Manager",
     "department": "JazzCash", "level": "Senior", "location": "Karachi", "availability": "open",
     "skills": ["Product Management", "Roadmapping", "User Research", "SQL", "Analytics", "Agile"],
     "aspirations": ["Group Product Manager", "Fintech strategy"],
     "bio": "Runs the payments wallet squad."},
    {"id": "emp_seed_hamza", "name": "Hamza Sheikh", "current_title": "Frontend Engineer",
     "department": "Technology", "level": "Mid", "location": "Islamabad", "availability": "open",
     "skills": ["JavaScript", "React", "TypeScript", "Next.js", "CSS", "UI"],
     "aspirations": ["Full-stack", "Design systems", "Senior Engineer"],
     "bio": "Builds the self-care app front end."},
    {"id": "emp_seed_mariam", "name": "Mariam Fatima", "current_title": "Marketing Analyst",
     "department": "Enterprise Solutions", "level": "Associate", "location": "Lahore", "availability": "curious",
     "skills": ["Analytics", "SQL", "Excel", "Campaign Management", "Power BI", "Storytelling"],
     "aspirations": ["Data Analytics", "Growth Marketing"],
     "bio": "Campaign performance reporting."},
    {"id": "emp_seed_usman", "name": "Usman Tariq", "current_title": "DevOps Engineer",
     "department": "Technology", "level": "Senior", "location": "Islamabad", "availability": "open",
     "skills": ["Kubernetes", "AWS", "Terraform", "CI/CD", "Docker", "Linux", "Python"],
     "aspirations": ["Platform Engineering", "SRE", "MLOps"],
     "bio": "Keeps the container platform running."},
    {"id": "emp_seed_zara", "name": "Zara Khan", "current_title": "Business Analyst",
     "department": "Strategy", "level": "Mid", "location": "Islamabad", "availability": "curious",
     "skills": ["Business Analysis", "SQL", "Requirements", "Stakeholder Management", "Process Design"],
     "aspirations": ["Product Management", "Strategy"],
     "bio": "Bridges business and engineering for OSS/BSS."},
    {"id": "emp_seed_ali", "name": "Ali Hassan", "current_title": "Junior Data Analyst",
     "department": "JazzCash", "level": "Junior", "location": "Karachi", "availability": "open",
     "skills": ["SQL", "Python", "Excel", "Data Visualization", "Statistics"],
     "aspirations": ["Data Scientist", "Machine Learning"],
     "bio": "Fresh grad, hungry to move into modelling."},
    {"id": "emp_seed_fatima", "name": "Fatima Noor", "current_title": "UX Designer",
     "department": "Technology", "level": "Mid", "location": "Lahore", "availability": "open",
     "skills": ["User Experience", "Figma", "User Research", "Prototyping", "Design Systems"],
     "aspirations": ["Product Design Lead", "Product Management"],
     "bio": "Owns the design system for consumer apps."},
    {"id": "emp_seed_omar", "name": "Omar Farooq", "current_title": "Senior Data Engineer",
     "department": "AI", "level": "Senior", "location": "Islamabad", "availability": "curious",
     "skills": ["Python", "Spark", "SQL", "Airflow", "AWS", "ETL", "Data Warehousing"],
     "aspirations": ["MLOps", "Machine Learning", "Data Architect"],
     "bio": "Builds the data lake feeding the models."},
    {"id": "emp_seed_hina", "name": "Hina Aslam", "current_title": "Finance Analyst",
     "department": "Finance", "level": "Associate", "location": "Islamabad", "availability": "not_looking",
     "skills": ["Financial Modeling", "Excel", "SQL", "Forecasting", "Power BI"],
     "aspirations": ["FP&A Manager", "Data Analytics"],
     "bio": "Revenue assurance and forecasting."},
    {"id": "emp_seed_daniyal", "name": "Daniyal Iqbal", "current_title": "Backend Engineer",
     "department": "JazzCash", "level": "Mid", "location": "Karachi", "availability": "open",
     "skills": ["Java", "Spring", "PostgreSQL", "REST APIs", "Kafka", "Microservices"],
     "aspirations": ["Senior Engineer", "Machine Learning", "Architecture"],
     "bio": "Payments core services."},
    {"id": "emp_seed_rabia", "name": "Rabia Sultan", "current_title": "Scrum Master",
     "department": "Technology", "level": "Senior", "location": "Lahore", "availability": "curious",
     "skills": ["Agile", "Scrum", "Facilitation", "Stakeholder Management", "Coaching"],
     "aspirations": ["Delivery Lead", "Product Management"],
     "bio": "Coaches three engineering squads."},
    {"id": "emp_seed_kamran", "name": "Kamran Javed", "current_title": "Network Engineer",
     "department": "Jazz GSM", "level": "Senior", "location": "Islamabad", "availability": "open",
     "skills": ["Networking", "Linux", "Python", "Automation", "Monitoring", "Troubleshooting"],
     "aspirations": ["DevOps", "Platform Engineering", "SRE"],
     "bio": "Core network operations, automating the toil."},
    {"id": "emp_seed_nida", "name": "Nida Shah", "current_title": "Content Marketing Lead",
     "department": "Enterprise Solutions", "level": "Senior", "location": "Karachi", "availability": "curious",
     "skills": ["Content Strategy", "Storytelling", "Campaign Management", "SEO", "Brand"],
     "aspirations": ["Marketing Manager", "Growth"],
     "bio": "Leads B2B content and thought leadership."},
]

_OPPORTUNITIES = [
    {"id": "opp_seed_mlplatform", "title": "ML Platform Engineer", "type": "role",
     "department": "AI", "level": "Senior", "location": "Islamabad", "commitment": "Full-time",
     "summary": "Build the platform that trains and serves Jazz's ML models at scale.",
     "description": "We are standing up an internal ML platform — feature store, "
                    "training pipelines and model serving — for the data science teams "
                    "across JazzCash and GSM. You'll own the infrastructure that turns "
                    "notebooks into production services.",
     "required_skills": ["Python", "AWS", "Docker", "Kubernetes", "MLOps", "CI/CD"],
     "nice_to_have": ["Machine Learning", "Terraform", "Airflow"],
     "owner_name": "Qurat ul Ain", "owner_email": "hiring-ai@jazz.com.pk"},
    {"id": "opp_seed_genai_gig", "title": "GenAI Prototyping Gig", "type": "gig",
     "department": "AI", "level": "Mid", "location": "Remote", "commitment": "~20% for 6 weeks",
     "summary": "Prototype a generative-AI assistant for customer support.",
     "description": "A 6-week, part-time gig to prototype an LLM-powered support "
                    "assistant. Great stretch project for someone who wants hands-on "
                    "generative-AI experience alongside their day job.",
     "required_skills": ["Python", "Machine Learning", "NLP", "Large Language Models"],
     "nice_to_have": ["Generative AI", "FastAPI"],
     "owner_name": "Bilal Ahmed", "owner_email": "genai-lab@jazz.com.pk"},
    {"id": "opp_seed_pm_fintech", "title": "Product Manager — Merchant Payments", "type": "role",
     "department": "JazzCash", "level": "Senior", "location": "Karachi", "commitment": "Full-time",
     "summary": "Own the merchant payments product line end to end.",
     "description": "Lead the roadmap for merchant acquiring and QR payments. You'll "
                    "work with engineering, risk and commercial to grow the merchant "
                    "base and transaction volume.",
     "required_skills": ["Product Management", "Roadmapping", "Analytics", "SQL", "User Research"],
     "nice_to_have": ["Fintech strategy", "Agile"],
     "owner_name": "Sana Malik", "owner_email": "product-jazzcash@jazz.com.pk"},
    {"id": "opp_seed_mentorship_ds", "title": "Data Science Mentorship", "type": "mentorship",
     "department": "AI", "level": "Junior", "location": "Any", "commitment": "2 hrs / week",
     "summary": "Be mentored into a data science career by a senior practitioner.",
     "description": "A structured mentorship for analysts who want to become data "
                    "scientists — modelling, evaluation and putting models into "
                    "production, paired with a senior mentor.",
     "required_skills": ["SQL", "Python", "Statistics"],
     "nice_to_have": ["Machine Learning", "Data Visualization"],
     "owner_name": "Omar Farooq", "owner_email": "ds-guild@jazz.com.pk"},
    {"id": "opp_seed_platform_rotation", "title": "Platform Engineering Rotation", "type": "rotation",
     "department": "Technology", "level": "Senior", "location": "Islamabad", "commitment": "3-month rotation",
     "summary": "Rotate into the platform team building internal developer tooling.",
     "description": "A three-month rotation with the platform engineering team — "
                    "internal developer platform, golden paths, and reliability. "
                    "Ideal for infra-minded engineers wanting deeper platform work.",
     "required_skills": ["Kubernetes", "AWS", "CI/CD", "Terraform", "Linux"],
     "nice_to_have": ["Python", "SRE", "Monitoring"],
     "owner_name": "Usman Tariq", "owner_email": "platform-eng@jazz.com.pk"},
]


def _email_for(name: str) -> str:
    """A plausible corporate email from a name, so invited internal candidates can
    be booked and emailed like any other candidate."""
    parts = [p for p in (name or "").lower().split() if p]
    stem = ".".join(parts[:2]) if len(parts) >= 2 else (parts[0] if parts else "employee")
    return f"{stem}@jazz.com.pk"


def seed_demo(tenant: str = "tenant_demo", run_matches: bool = True) -> dict:
    """Create the demo employees + opportunities (idempotent) and, by default, run
    matching on every open opportunity so the boards are populated on first view."""
    for spec in _EMPLOYEES:
        eid = spec["id"]
        if get_by_id(config.T_EMPLOYEES, tenant, "employee_id", eid):
            continue
        payload = {k: v for k, v in spec.items() if k != "id"}
        payload.setdefault("email", _email_for(spec.get("name", "")))
        payload.setdefault("manager_email", "hiring-manager@jazz.com.pk")
        mkt.upsert_employee(tenant, payload, employee_id=eid)
    for spec in _OPPORTUNITIES:
        oid = spec["id"]
        if get_by_id(config.T_OPPORTUNITIES, tenant, "opportunity_id", oid):
            continue
        mkt.create_opportunity(tenant, {**{k: v for k, v in spec.items() if k != "id"},
                                        "opportunity_id": oid})

    matched = 0
    if run_matches:
        for o in mkt.list_opportunities(tenant, status="OPEN"):
            try:
                mkt.run_match(tenant, o["opportunity_id"])
                matched += 1
            except Exception as exc:  # noqa: BLE001
                log.warning("seed match failed for %s: %s", o["opportunity_id"], exc)

    s = mkt.stats(tenant)
    log.info("marketplace seeded for %s: %s employees, %s opportunities",
             tenant, s["employees"], s["opportunities_total"])
    return {"seeded": True, "matched_opportunities": matched, **s}


def get_by_id(table: str, tenant: str, sk_name: str, sk_value: str):
    return from_dynamo(db.tenant_get(table, tenant, sk_name, sk_value))
