"""
Wipe the seeded demo data and leave only the jobs HR actually created.

Deletes every job NOT in KEEP_TITLES, along with everything hanging off it —
competencies, applicants, CV profiles, interviews, results and integrity
records — then attaches a small set of test applicants to the surviving job so
the candidate flow (CNIC login -> pick role -> interview) still works.

Destructive and not reversible. Run with --dry-run first; it prints exactly what
it would touch and changes nothing.

    python cleanup_demo.py --dry-run
    python cleanup_demo.py
"""
import sys

from dotenv import load_dotenv

load_dotenv()

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo

TENANT = "tenant_demo"

# Jobs to keep, by exact title. Everything else goes.
KEEP_TITLES = {"Stream Head AI"}

DRY = "--dry-run" in sys.argv


def _say(action: str, what: str):
    print(f"  {'would delete' if DRY else 'deleted':>12}  {action:<22} {what}")


# ── Test applicants for the surviving role ─────────────────────────────────
# Stream Head AI is an L5, 8-12yr AI product leadership role, so these are
# product/AI leaders rather than hands-on engineers. Deliberately spread across
# the experience bar: one strong fit, one over-qualified, one clearly junior —
# that's what makes the calibration and the gating rules observable when testing.
APPLICANTS = [
    {
        "cnic": "4210112345671", "name": "Ali Raza",
        "email": "ali.raza@example.com", "phone": "+92 300 1234567",
        "location": "Karachi, PK", "linkedin": "linkedin.com/in/aliraza",
        "portfolio": "", "source": "LinkedIn",
        "headline": "AI Product Manager · 9 yrs",
        "current_company": "Systems Limited", "current_title": "Senior Product Manager, AI",
        "profile": {
            "technical_domain": "AI Product Management",
            "experience_years": 9,
            "skills": ["AI Product Strategy", "GenAI", "Roadmapping", "Business Case Development",
                       "Stakeholder Management", "SQL", "Analytics", "MLOps (working knowledge)"],
            "companies": ["Systems Limited", "Careem"],
            "education": ["BS Computer Science, FAST (2016)", "MBA, IBA Karachi (2021)"],
            "certifications": ["AWS Cloud Practitioner", "Certified Scrum Product Owner"],
            "projects": [
                {"name": "Merchant Churn Prediction Platform",
                 "tech": ["Python", "XGBoost", "Airflow", "Snowflake"],
                 "description": "Owned the product end to end: built the business case, "
                                "shipped a churn model into the retention team's workflow, "
                                "cut merchant churn 14% in two quarters. Had to kill v1 after "
                                "adoption stalled — the model was right, the workflow was wrong."},
                {"name": "GenAI Support Assistant",
                 "tech": ["Claude", "RAG", "Pinecone"],
                 "description": "Rolled out a retrieval assistant for 400 support agents. "
                                "Cut average handle time 22%. Fought a long battle over "
                                "hallucination guardrails before legal signed off."},
            ],
            "achievements": ["Grew AI portfolio from 2 to 11 live use cases",
                             "Presented AI investment roadmap to exec committee"],
            "employment_gaps": "none", "job_hopping": "none", "risk_flags": [],
        },
    },
    {
        "cnic": "6110136307001", "name": "Bilal Ahmed",
        "email": "bilal.ahmed@example.com", "phone": "+92 321 7654321",
        "location": "Islamabad, PK", "linkedin": "linkedin.com/in/bilalahmed",
        "portfolio": "", "source": "Careers Site",
        "headline": "Head of Digital Products · 12 yrs",
        "current_company": "Netsol Technologies", "current_title": "Head of Digital Products",
        "profile": {
            "technical_domain": "Digital Product & Transformation Leadership",
            "experience_years": 12,
            "skills": ["Product Portfolio Management", "Digital Transformation", "P&L Ownership",
                       "AI Strategy", "Team Leadership", "Vendor & Partnership Management",
                       "Executive Communication"],
            "companies": ["Netsol Technologies", "Telenor Pakistan", "Ericsson"],
            "education": ["BE Electrical Engineering, UET Lahore (2013)",
                          "MS Engineering Management, LUMS (2018)"],
            "certifications": ["PMP", "SAFe Agilist"],
            "projects": [
                {"name": "Enterprise AI Platform Consolidation",
                 "tech": ["Azure ML", "Databricks", "Power BI"],
                 "description": "Consolidated 6 fragmented analytics stacks into one platform "
                                "across 3 business units. 18-month programme, 40-person org, "
                                "PKR 400M budget. Landed 4 months late — underestimated the "
                                "data-governance work."},
                {"name": "Digital Wallet Launch",
                 "tech": ["Microservices", "Kafka"],
                 "description": "Led product for a wallet that hit 2M users in year one. "
                                "Owned the P&L and the build-vs-buy call on the KYC stack."},
            ],
            "achievements": ["Built and led a 40-person product org",
                             "Owned PKR 400M transformation budget"],
            "employment_gaps": "none", "job_hopping": "none", "risk_flags": [],
        },
    },
    {
        "cnic": "3740466677889", "name": "Hamza Sheikh",
        "email": "hamza.sheikh@example.com", "phone": "+92 333 5551234",
        "location": "Lahore, PK", "linkedin": "linkedin.com/in/hamzasheikh",
        "portfolio": "github.com/hamzasheikh", "source": "LinkedIn",
        "headline": "Associate Product Manager · 3 yrs",
        "current_company": "Freelance", "current_title": "Associate Product Manager",
        "profile": {
            "technical_domain": "Product / Data",
            "experience_years": 3,
            "skills": ["Product Requirements", "Jira", "SQL", "Figma", "Python (basic)"],
            "companies": ["Freelance", "Arbisoft"],
            "education": ["BS Software Engineering, COMSATS (2023)"],
            "certifications": [],
            "projects": [
                {"name": "Internal Analytics Dashboard",
                 "tech": ["Metabase", "SQL"],
                 "description": "Gathered requirements and shipped a dashboard the ops team "
                                "uses daily. First product I owned front to back."},
                {"name": "Chatbot Pilot",
                 "tech": ["Dialogflow"],
                 "description": "Ran a small FAQ chatbot pilot for a client. Never made it "
                                "past pilot — deflection was too low to justify rollout."},
            ],
            "achievements": [],
            "employment_gaps": "minor", "job_hopping": "none",
            "risk_flags": ["Well below the 8-12yr experience bar for this role"],
        },
    },
]


def main():
    print(f"{'DRY RUN — nothing will change' if DRY else 'CLEANING'} · tenant {TENANT}\n")

    jobs = [from_dynamo(j) for j in db.tenant_query(config.T_JOBS, TENANT)]
    keep = [j for j in jobs if (j.get("title") or "") in KEEP_TITLES]
    drop = [j for j in jobs if (j.get("title") or "") not in KEEP_TITLES]

    if not keep:
        print(f"! None of {KEEP_TITLES} exist. Refusing to delete every job.")
        return 1

    print(f"KEEP: {[j['title'] for j in keep]}")
    print(f"DROP: {[j['title'] for j in drop]}\n")

    drop_ids = {j["job_id"] for j in drop}

    # ── interviews (+ results + integrity) for dropped jobs ──
    print("Interviews:")
    for i in [from_dynamo(x) for x in db.tenant_query(config.T_INTERVIEWS, TENANT)]:
        if i.get("job_id") not in drop_ids:
            continue
        iid = i["interview_id"]
        _say("interview", iid)
        if not DRY:
            db.delete(config.T_INTERVIEWS, {"tenant_id": TENANT, "interview_id": iid})
            for tbl in (config.T_RESULTS, config.T_INTEGRITY):
                try:
                    db.delete(tbl, {"tenant_id": TENANT, "interview_id": iid})
                except Exception:
                    pass

    # ── candidates + profiles for dropped jobs ──
    print("\nCandidates:")
    for c in [from_dynamo(x) for x in db.tenant_query(config.T_CANDIDATES, TENANT)]:
        if c.get("job_id") not in drop_ids:
            continue
        cid = c["candidate_id"]
        _say("candidate", f"{c.get('name')} ({c.get('cnic')})")
        if not DRY:
            db.delete(config.T_CANDIDATES, {"tenant_id": TENANT, "candidate_id": cid})
            try:
                db.delete(config.T_PROFILES, {"tenant_id": TENANT, "candidate_id": cid})
            except Exception:
                pass

    # ── competencies + the jobs themselves ──
    print("\nJobs & competencies:")
    from app.modules.jobs import service as jobs_mod
    for j in drop:
        for comp in jobs_mod.list_competencies(TENANT, j["job_id"]):
            _say("competency", f"{j['title']} / {comp.get('competency')}")
            if not DRY:
                db.delete(config.T_COMPETENCIES,
                          {"tenant_id": TENANT, "sk": f"{j['job_id']}#{comp['competency_id']}"})
        _say("job", j["title"])
        if not DRY:
            db.delete(config.T_JOBS, {"tenant_id": TENANT, "job_id": j["job_id"]})

    # ── seed test applicants onto the surviving job ──
    target = keep[0]
    print(f"\nTest applicants → {target['title']}:")
    for a in APPLICANTS:
        existing = [c for c in db.query_index(config.T_CANDIDATES, "cnic-index", "cnic", a["cnic"])
                    if c.get("tenant_id") == TENANT and c.get("job_id") == target["job_id"]]
        if existing:
            print(f"  {'already applied':>12}  {a['name']}")
            continue
        print(f"  {'would add' if DRY else 'added':>12}  {a['name']} ({a['cnic']}) "
              f"· {a['profile']['experience_years']}yr")
        if DRY:
            continue
        cid = new_id("cand")
        db.put(config.T_CANDIDATES, to_dynamo({
            "tenant_id": TENANT, "candidate_id": cid,
            "cnic": a["cnic"], "name": a["name"], "email": a["email"],
            "phone": a["phone"], "location": a["location"],
            "headline": a["headline"], "current_company": a["current_company"],
            "current_title": a["current_title"], "linkedin": a["linkedin"],
            "portfolio": a["portfolio"], "source": a["source"],
            "job_id": target["job_id"], "stage": "AI Interview", "status": "APPLIED",
            "tags": [], "notes": [], "created_at": now_iso(),
        }))
        db.put(config.T_PROFILES, to_dynamo({
            "tenant_id": TENANT, "candidate_id": cid,
            **a["profile"], "cv_key": "", "created_at": now_iso(),
        }))

    print("\n" + ("Dry run complete — nothing changed." if DRY else "Done."))
    if not DRY:
        print("\nCandidate portal CNICs:")
        for a in APPLICANTS:
            print(f"  {a['cnic']}  {a['name']:<14} {a['profile']['experience_years']:>2}yr → {target['title']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
