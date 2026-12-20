"""
Seed a rich, realistic hiring pipeline for the demo tenant so the Kanban board,
candidate cards, candidate drawer and the Shortlisting Agent all look and work
well in a live demo.

Idempotent: every candidate has a deterministic id (demo_sds_XX), so re-running
overwrites rather than duplicates. Writes straight through the app's own DB facade
(same path the server uses), so it works on local (SQLite) AND deployed (Postgres),
and no restart is needed — the board refetches every 10s. It auto-detects a POSTED
job to attach candidates to, and also seeds the internal marketplace.

    # local:    cd backend && python -m scripts.seed_pipeline_demo
    # deployed: oc rsh deploy/nucleus-api  →  python -m scripts.seed_pipeline_demo
"""
import os
import sys
import random
from datetime import datetime, timedelta, timezone

# Make the app importable no matter how this file is run — by module, by absolute
# path, or piped over stdin into the pod (`oc rsh ... python - < this_file`, where
# __file__ is undefined). We look for the directory that actually contains app/core.
_CANDIDATES = []
try:
    _CANDIDATES.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
except NameError:  # running via stdin: no __file__
    pass
_CANDIDATES += ["/opt/app-root/src", os.getcwd()]
_APP_ROOT = next((c for c in _CANDIDATES if os.path.isdir(os.path.join(c, "app", "core"))),
                 _CANDIDATES[0])
if _APP_ROOT not in sys.path:
    sys.path.insert(0, _APP_ROOT)

# Load backend/.env (DB_BACKEND=local, etc.) exactly like the server does, before
# importing app config — otherwise DB_BACKEND would default to dynamo. In the pod
# there is no .env (env comes from the configmap/secret), so this is a no-op there.
try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(_APP_ROOT, ".env"))
except Exception:
    pass

from app.core import config
from app.db import facade as db
from app.core.utils import to_dynamo
from app.modules.talent_acquisition import service as ta
from app.modules.marketplace import seed as mkt_seed

TENANT = "tenant_demo"
LOCAL_SDS_JOB = "job_519b6e9b63334dfd8b6ccfc7"  # the local Senior Data Scientist


def pick_job():
    """Find a POSTED job to hang the demo pipeline on — works on local AND deployed
    (the IDs differ per environment). Prefers the local Senior Data Scientist, else
    the first POSTED requisition. The guided tour then resolves to whichever job has
    the most applicants (i.e. this one)."""
    try:
        reqs = ta.list_requisitions(TENANT)
    except Exception:
        reqs = []
    posted = [r for r in reqs if (r.get("status") == "POSTED") and r.get("job_id")]
    posted.sort(key=lambda r: r.get("job_id") or "")
    r = next((x for x in posted if x.get("job_id") == LOCAL_SDS_JOB), None) or (posted[0] if posted else None)
    if not r:
        return None
    return {"job_id": r["job_id"], "title": r.get("job_title") or "the open role"}

# Stage → recruiter status (mirrors pipeline._STATUS_FOR_STAGE).
STATUS_FOR_STAGE = {
    "APPLIED": "APPLIED", "LONGLIST": "REVIEW", "SHORTLIST": "SHORTLISTED",
    "CULTURE_QUOTIENT": "SHORTLISTED", "INTERVIEW_1": "INVITED",
    "INTERVIEW_2": "INVITED", "REJECTED": "REJECTED",
}
# The real hiring flow order (for building a sensible timeline history).
FLOW = ["APPLIED", "LONGLIST", "SHORTLIST", "CULTURE_QUOTIENT", "INTERVIEW_1", "INTERVIEW_2"]


def band_for(score):
    if score is None:
        return ("PARTIAL", "Pending review")
    if score >= config.ATS_STRONG_BAND:
        return ("STRONG", "Strong match")
    if score >= config.ATS_GOOD_BAND:
        return ("GOOD", "Good match")
    if score >= config.ATS_PARTIAL_BAND:
        return ("PARTIAL", "Partial match")
    return ("WEAK", "Below bar")


NAMES = [
    "Ayesha Siddiqui", "Bilal Raza", "Fatima Noor", "Hamza Tariq", "Sana Malik",
    "Usman Ghani", "Zainab Qureshi", "Ahmed Jamal", "Mariam Aslam", "Omar Farooq",
    "Hira Shah", "Danial Butt", "Nida Rehman", "Shahzad Iqbal", "Rabia Yousaf",
    "Taimoor Abbas", "Komal Nasir", "Faizan Ali", "Mehwish Khan",
]
COMPANIES = [
    "Systems Limited", "Afiniti", "Careem", "Mindbridge", "VisionX", "10Pearls",
    "Techlogix", "NetSol Technologies", "Arbisoft", "Motive (Keeptruckin)",
    "Educative", "Tkxel", "Folio3", "Securiti.ai", "Bytes For All", "Confiz",
    "i2c Inc.", "Contour Software", "Jazz",
]
LOCATIONS = ["Islamabad", "Lahore", "Karachi", "Rawalpindi", "Islamabad", "Lahore"]
TITLES = [
    "Data Scientist", "Senior Data Scientist", "Machine Learning Engineer",
    "ML Engineer", "Lead Data Scientist", "AI Engineer", "Applied Scientist",
    "Senior ML Engineer", "Data Science Manager",
]
ALL_SKILLS = [
    "Python", "SQL", "PyTorch", "TensorFlow", "scikit-learn", "Pandas", "NumPy",
    "Spark", "Airflow", "MLOps", "Docker", "Kubernetes", "AWS SageMaker",
    "LLMs", "NLP", "Computer Vision", "A/B Testing", "Statistics", "Feature Engineering",
    "Databricks", "Snowflake", "dbt", "FastAPI", "LangChain", "Vector Databases",
]
REQUIRED = ["Python", "SQL", "PyTorch", "MLOps", "LLMs", "Spark", "Statistics", "NLP"]
DEGREES = [
    "MS Data Science, LUMS", "BS Computer Science, NUST", "MS Machine Learning, FAST",
    "BS Software Engineering, GIKI", "MS Statistics, QAU", "PhD Computer Science, ITU",
]


def make_scorecard(score, skills):
    if score is None:
        return {"status": "pending", "summary": "Awaiting automated screening.",
                "resume_skills": skills, "engine": "demo-seed"}
    band, band_label = band_for(score)
    matched = [s for s in skills if s in REQUIRED][:6]
    missing = [s for s in REQUIRED if s not in skills][:4]
    extra = [s for s in skills if s not in REQUIRED][:5]
    rec = "advance" if score >= config.ATS_GOOD_BAND else (
        "review" if score >= config.ATS_PARTIAL_BAND else "reject")
    _rubric = [
        ("core_ml", "Core ML & modelling", 35, "Strong depth in supervised and deep learning.",
         ["Led recommendation and forecasting models in production."]),
        ("engineering", "Engineering & MLOps", 25, "Ships and maintains models in production.",
         ["Owned the full ML lifecycle, from training to deployment."]),
        ("data_sql", "Data & SQL fluency", 20, "Comfortable across pipelines and warehousing.",
         ["Built data pipelines and feature stores at scale."]),
        ("domain", "Domain & communication", 20, "Translates models into business impact.",
         ["Partnered with stakeholders to ship measurable outcomes."]),
    ]
    crit = []
    for key, label, weight, assessment, evidence in _rubric:
        cs = int(min(100, max(20, score + random.randint(-8, 9))))
        crit.append({
            "key": key, "label": label, "weight": weight, "score": cs,
            "weighted": round(cs * weight / 100, 1),
            "assessment": assessment, "evidence": evidence,
        })
    return {
        "status": "scored", "score": float(score), "band": band, "band_label": band_label,
        "recommendation": rec,
        "summary": (
            f"{'Exceptional' if score >= 85 else 'Strong' if score >= 75 else 'Solid' if score >= 60 else 'Partial'} "
            f"fit for Senior Data Scientist. Evidence of production ML and strong Python/SQL foundations."
        ),
        "criteria": crit,
        "matched_skills": matched, "missing_skills": missing, "extra_skills": extra,
        "red_flags": [] if score >= 45 else ["Limited production ML evidence."],
        "resume_skills": skills,
        "deterministic_skill_match": round(len(matched) / max(1, len(REQUIRED)) * 100),
        "engine": "demo-seed", "provider": "nucleus-ats",
        "scored_at": _iso(random.randint(1, 20)),
    }


CQ_DIMENSIONS = ["Collaboration", "Ownership", "Customer Obsession",
                 "Integrity", "Learning Agility", "Resilience"]


def make_cq(base):
    """A completed Culture Quotient report (shown on the candidate Culture Fit tab)."""
    overall = int(min(96, max(55, base + random.randint(-4, 6))))
    band = "Strong fit" if overall >= 78 else "Good fit" if overall >= 66 else "Moderate fit"
    dims = [{"name": d, "score": int(min(98, max(45, overall + random.randint(-12, 10))))}
            for d in CQ_DIMENSIONS]
    return {
        "cq_status": "COMPLETED",
        "cq_result_source": "manual",
        "cq_fetched_at": _iso(random.randint(1, 8)),
        "cq_report": {
            "overall_fit_score": overall, "fit_band": band,
            "summary": (
                f"Aligns strongly with how Jazz works. Stands out on "
                f"{random.choice(CQ_DIMENSIONS).lower()} and {random.choice(CQ_DIMENSIONS).lower()}, "
                f"with a collaborative, ownership-driven working style."
            ),
            "dimensions": dims,
        },
    }


def _iso(days_ago, hours=0):
    return (datetime.now(timezone.utc) - timedelta(days=days_ago, hours=hours)).isoformat()


def build_history(stage, created_days_ago):
    """A plausible timeline from APPLIED up to the current stage."""
    if stage == "REJECTED":
        path = ["APPLIED", "LONGLIST", "REJECTED"]
    else:
        idx = FLOW.index(stage) if stage in FLOW else 0
        path = FLOW[: idx + 1]
    hist = []
    span = max(1, created_days_ago - 1)
    for i in range(1, len(path)):
        at = _iso(max(0, created_days_ago - int(span * i / len(path))))
        hist.append({"from": path[i - 1], "to": path[i], "at": at,
                     "by": "Screening Agent" if path[i] == "LONGLIST" else "Nadia (Recruiter)"})
    return hist


# stage, count, (score_lo, score_hi or None), exp range
#
# Scores are tuned so the freshly-screened LONGLIST holds the highest ATS fits
# (candidates awaiting review). The Shortlisting Agent promotes the top 10% of
# the scored pool from the Longlist, so this guarantees the button visibly moves
# the strongest longlisted candidates into the Shortlist during a demo.
PLAN = [
    ("APPLIED", 4, None, (3, 7)),
    ("LONGLIST", 6, (84, 93), (4, 9)),       # top scorers, not yet shortlisted
    ("SHORTLIST", 3, (74, 82), (6, 11)),
    ("CULTURE_QUOTIENT", 2, (76, 81), (7, 12)),
    ("INTERVIEW_1", 2, (77, 82), (8, 12)),
    ("INTERVIEW_2", 1, (80, 83), (10, 13)),
    ("REJECTED", 1, (34, 42), (2, 4)),
]


def seed_job(prefix, job):
    random.seed(hash(prefix) & 0xFFFF)
    n = 0
    written = 0
    counts = {}
    for stage, count, score_rng, exp_rng in PLAN:
        for _ in range(count):
            name = NAMES[n % len(NAMES)]
            company = random.choice(COMPANIES)
            location = random.choice(LOCATIONS)
            title = random.choice(TITLES)
            exp = round(random.uniform(*exp_rng), 1)
            skills = random.sample(ALL_SKILLS, k=random.randint(8, 13))
            score = None if score_rng is None else float(random.randint(*score_rng))
            created_days = random.randint(2, 40)
            first = name.split()[0].lower()
            last = name.split()[-1].lower()
            cid = f"demo_{prefix}_{n:02d}"
            work = [
                {"designation": title, "company": company,
                 "from": f"{2024 - int(exp // 2)}", "to": "", "is_current": True,
                 "description": f"Led {random.choice(['forecasting','recommendation','fraud-detection','NLP','churn'])} "
                                f"models in production; owned the full ML lifecycle."},
                {"designation": "Data Scientist", "company": random.choice(COMPANIES),
                 "from": f"{2024 - int(exp)}", "to": f"{2024 - int(exp // 2)}", "is_current": False,
                 "description": "Built and deployed predictive models and data pipelines."},
            ]
            item = {
                "tenant_id": TENANT,
                "candidate_id": cid,
                "job_id": job["job_id"],
                "name": name,
                "email": f"{first}.{last}@example.com",
                "phone": f"+92 3{random.randint(10,49)} {random.randint(1000000,9999999)}",
                "linkedin": f"linkedin.com/in/{first}-{last}",
                "location": location,
                "current_title": title,
                "headline": f"{title} at {company}",
                "current_company": company,
                "total_experience_years": exp,
                "highest_degree": random.choice(DEGREES),
                "source": random.choice(["Careers Site", "LinkedIn", "Referral"]),
                "summary": (
                    f"{title} with {exp:g} years building and shipping machine-learning systems. "
                    f"Currently at {company}, focused on production ML, data pipelines and measurable impact."
                ),
                "work_experience": work,
                "tags": ["DEMO"],
                "demo_seed": True,
                "pipeline_stage": stage,
                "status": STATUS_FOR_STAGE[stage],
                "agent_screened": score is not None,
                "screening_score": score,
                "screening_scorecard": make_scorecard(score, skills),
                "created_at": _iso(created_days),
                "pipeline_updated_at": _iso(max(0, created_days - random.randint(0, 2))),
                "pipeline_history": build_history(stage, created_days),
                "has_resume": False,
            }
            # Candidates who have reached Culture Quotient or beyond carry a
            # completed culture report (so the Culture Fit tab shows a real report).
            if stage in ("CULTURE_QUOTIENT", "INTERVIEW_1", "INTERVIEW_2") and score is not None:
                item.update(make_cq(score))
            db.put(config.T_CANDIDATES, to_dynamo(item))
            written += 1
            counts[stage] = counts.get(stage, 0) + 1
            n += 1
    return written, counts


# The candidate furthest along (INTERVIEW_2) gets a COMPLETED AI interview with a
# full scored report + transcript + integrity timeline, so the guided tour (and
# the Interviews/Evaluation screens) have a real report to show. Deterministic id.
INTERVIEW_CANDIDATE = "demo_sds_17"
INTERVIEW_ID = "intv_demo_sds_17"

_IV_QA = [
    ("Walk me through a production ML system you owned end to end.",
     "I owned our churn-prediction service at JazzCash. I built the feature pipeline in Spark, trained gradient-boosted and deep models, and shipped the winner behind a FastAPI service with canary rollout. It cut monthly churn by about 11 percent."),
    ("How do you decide between a simpler model and a deep model?",
     "I start simple, a regularised baseline, and only add complexity if it beats the baseline on a held-out set by a margin that justifies the serving cost. For churn the gradient-boosted model won on both accuracy and latency, so deep learning didn't earn its keep."),
    ("How do you keep a model healthy after it ships?",
     "I monitor input drift and calibration, not just accuracy. I log feature distributions, alert on PSI drift, and retrain on a schedule plus a drift trigger. I also keep a shadow model so a regression is caught before it reaches users."),
    ("Tell me about a time an experiment failed.",
     "A recommendation re-rank looked great offline but flat in the A/B test. The offline metric rewarded popularity, not incremental lift. I switched to an uplift-based objective and the next test moved engagement by 4 percent."),
    ("How do you work with non-technical stakeholders?",
     "I frame models as decisions, not scores. For churn I gave the retention team a ranked list with reasons per customer, so they could act, and I tied every model change to a business metric they already tracked."),
    ("Where do you want to grow next?",
     "I want to go deeper on LLM evaluation and on serving large models cost-effectively. I've shipped a few LangChain pipelines, but I want rigorous eval harnesses around them before they touch production."),
]


def _dim(score, description, worked, didnt, evidence):
    # what_worked / what_didnt are rendered with .map() in the report, so they
    # must be lists (a bare string there crashes the evaluation page).
    return {"score": score, "description": description,
            "what_worked": [worked] if worked else [],
            "what_didnt": [didnt] if didnt else [],
            "evidence": evidence}


def seed_interview(job):
    """A completed AI interview for the furthest-along candidate: scored report,
    transcript, and an integrity timeline (what the Interview Agent produces)."""
    cid = INTERVIEW_CANDIDATE
    name = "Faizan Ali"  # deterministic name for demo_sds_17
    history = [{"question": q, "answer": a} for q, a in _IV_QA]
    transcript = "\n\n".join(f"Interviewer (Q{i+1}): {q}\n{name}: {a}"
                             for i, (q, a) in enumerate(_IV_QA))
    result = {
        "tenant_id": TENANT, "interview_id": INTERVIEW_ID, "candidate_id": cid,
        "job_id": job["job_id"], "overall_score": 86,
        "recommendation": "SHORTLIST", "recommendation_confidence": "High",
        "score_breakdown": {"competencies": {"score": 85}, "dimensions": {"score": 88},
                            "cv_authenticity": {"score": 94}},
        "gates_applied": [],
        "interview_summary": (
            "A 25-minute technical interview covering production ML ownership, model "
            "selection, monitoring, experimentation and stakeholder communication. "
            "The candidate answered all six questions with concrete, quantified examples."),
        "evaluator_summary": (
            "A strong, hire-leaning Senior Data Scientist. Reasons about trade-offs from "
            "first principles, has genuinely owned models in production, and ties every "
            "decision back to a business metric. Grows into LLM evaluation rather than "
            "claiming mastery, which reads as honest."),
        "strengths": [
            {"point": "End-to-end production ownership",
             "evidence": "Built the feature pipeline, trained and selected the model, and shipped it behind a canary rollout that cut churn ~11%."},
            {"point": "Disciplined model selection",
             "evidence": "\"I start simple and only add complexity if it beats the baseline by a margin that justifies the serving cost.\""},
            {"point": "Thinks in business outcomes",
             "evidence": "Gave the retention team a ranked list with per-customer reasons instead of raw scores."},
        ],
        "weaknesses": [
            {"point": "LLM evaluation still maturing",
             "impact": "Would need support standing up rigorous eval harnesses before LLM features ship.",
             "evidence": "\"I've shipped a few LangChain pipelines, but I want rigorous eval around them before production.\""},
        ],
        "improvements": [
            {"area": "LLM evaluation", "recommendation": "Pair with a senior on building offline + online eval harnesses for generative features.",
             "evidence": "Named this as the next growth area unprompted."},
        ],
        "department_value": {
            "best_fit_area": "Retention & Growth ML",
            "value_description": "Immediately productive on churn, propensity and uplift modelling where he already has shipped, measurable wins.",
            "evidence": "Owned the churn service end to end with an 11% reduction.",
            "ramp_up_needed": ["Internal feature store", "LLM eval tooling"],
        },
        "dimension_scores": {
            "technical_depth": _dim(88, "Deep, hands-on ML knowledge.", "Clear on bias/variance and serving cost.", "Less depth on distributed training.", "Explained why GBMs beat deep models for churn."),
            "correctness": _dim(87, "Technically accurate throughout.", "Correct on drift vs accuracy monitoring.", "", "Named PSI drift and calibration specifically."),
            "reasoning": _dim(90, "Strong first-principles reasoning.", "Weighed complexity against serving cost.", "", "\"Only add complexity if it beats the baseline.\""),
            "communication": _dim(85, "Clear and structured.", "Frames models as decisions.", "Occasionally dense.", "Ranked list with reasons for the retention team."),
            "confidence": _dim(84, "Composed and measured.", "Owns gaps honestly.", "", "Admitted the offline/online metric mismatch."),
            "problem_solving": _dim(86, "Methodical debugging.", "Diagnosed a failed experiment to its root metric.", "", "Switched to an uplift objective after the flat A/B test."),
        },
        # keyed by competency; the report reads competency/weightage/pass_threshold/
        # score/reason/evidence_ref.
        "competency_scores": {
            "Machine Learning": {"competency": "Machine Learning", "score": 89, "weightage": 35, "pass_threshold": 70, "reason": "Production depth across modelling and serving.", "evidence_ref": "Owned the churn-prediction service end to end, from Spark features to a canary-rolled API."},
            "Data Engineering": {"competency": "Data Engineering", "score": 82, "weightage": 25, "pass_threshold": 65, "reason": "Comfortable with Spark pipelines and feature stores.", "evidence_ref": "Built the feature pipeline in Spark and a reusable feature store."},
            "Experimentation": {"competency": "Experimentation", "score": 85, "weightage": 25, "pass_threshold": 65, "reason": "Understands offline/online gaps and uplift modelling.", "evidence_ref": "Diagnosed a misleading offline metric and switched to an uplift objective."},
            "Communication": {"competency": "Communication", "score": 84, "weightage": 15, "pass_threshold": 60, "reason": "Translates models into decisions for non-technical teams.", "evidence_ref": "Gave the retention team a ranked list with per-customer reasons."},
        },
        "cv_authenticity": {
            "verdict": "VERIFIED", "score": 94,
            "description": "Every CV claim the interview touched was backed by lived, specific detail. Nothing contradicted what the candidate said live.",
            "verified_claims": [
                {"claim": "Owned the churn-prediction service at JazzCash", "evidence": "Described the architecture, the model choice and the ~11% churn reduction in detail."},
                {"claim": "Built Spark feature pipelines", "evidence": "Walked through the pipeline design and the feature store unprompted."},
            ],
            "unverified_claims": [{"claim": "Kaggle competition ranking", "reason": "Not raised during the interview, so neither confirmed nor doubted."}],
            "contradicted_claims": [],
        },
        "behavioural_assessment": {
            "summary": "Composed, honest and highly engaged throughout. Behaviour in the room matched the strength of the answers.",
            "engagement": {"rating": "HIGH", "note": "Leaned into every question.", "evidence": "Asked clarifying questions and gave full, structured answers."},
            "composure": {"rating": "HIGH", "note": "Unshaken by hard follow-ups.", "evidence": "Stayed measured through the experimentation deep-dive."},
            "professionalism": {"rating": "HIGH", "note": "Respectful and prepared.", "evidence": "Clear, concise, and on time."},
            "honesty": {"rating": "HIGH", "note": "Owned his gaps.", "evidence": "Named LLM evaluation as a growth area without being asked."},
            "coachability": {"rating": "HIGH", "note": "Open to growth.", "evidence": "Framed next steps concretely rather than defensively."},
        },
        "per_response": [
            {"question_number": i + 1, "question": q, "verdict": v, "score": s,
             "analysis": an, "quote": a[:150], "red_flag": None}
            for i, ((q, a), v, s, an) in enumerate(zip(_IV_QA,
                ["SOLID", "STRONG", "STRONG", "SOLID", "SOLID", "SOLID"],
                [82, 90, 88, 83, 84, 80],
                ["Concrete, quantified ownership of a production system.",
                 "Reasons about model choice from cost and lift, not hype.",
                 "Monitors drift and calibration, not just accuracy.",
                 "Diagnosed a real offline/online metric gap and fixed it.",
                 "Frames models as decisions for the business.",
                 "Honest about where he still wants to grow."]))
        ],
        "risk_flags": [],
        "language": "en-US", "transcript": transcript, "history": history,
        "integrity_score": 96, "integrity_flag_level": "LOW",
        "evaluated_at": _iso(1),
        "rubric_version": "v3", "evaluation_version": "demo-seed",
    }
    integ = {
        "tenant_id": TENANT, "interview_id": INTERVIEW_ID,
        "integrity_score": 96, "flag_level": "LOW",
        "liveness": "Passed · face match 0.98",
        "event_counts": {"look_away": 2, "brief_pause": 1},
        "events": [
            {"ts": _iso(1, 2), "type": "look_away", "weight": 2},
            {"ts": _iso(1, 2), "type": "brief_pause", "weight": 1},
            {"ts": _iso(1, 1), "type": "look_away", "weight": 1},
        ],
    }
    intv = {
        "tenant_id": TENANT, "interview_id": INTERVIEW_ID, "candidate_id": cid,
        "job_id": job["job_id"], "status": "COMPLETED",
        "started_at": _iso(1, 2), "completed_at": _iso(1, 1),
        "total_questions": len(history), "language": "en-US", "history": history,
        # An MS Teams interview (senior role) so it appears in the MS Teams tab
        # and links to this evaluation report.
        "channel": "Microsoft Teams", "mode": "TEAMS", "teams_mode": "graph",
        "teams_status": "EVALUATED", "evaluated": True, "round": 1,
    }
    db.put(config.T_RESULTS, to_dynamo(result))
    db.put(config.T_INTEGRITY, to_dynamo(integ))
    db.put(config.T_INTERVIEWS, to_dynamo(intv))
    return INTERVIEW_ID


def main():
    print(f"[seed] backend={config.DB_BACKEND}  tenant={TENANT}")
    job = pick_job()
    if not job:
        print("[seed] No POSTED requisition found. Raise + approve a requisition in "
              "Talent Acquisition first, then re-run this seed.")
        return
    written, counts = seed_job("sds", job)
    dist = ", ".join(f"{k}={v}" for k, v in counts.items())
    print(f"[seed] {job['title']} ({job['job_id']}): {written} candidates  ->  {dist}")

    try:
        iid = seed_interview(job)
        print(f"[seed] completed AI interview + report + transcript: {iid}")
    except Exception as e:  # noqa: BLE001
        print(f"[seed] interview seed skipped ({e})")

    # Internal marketplace (employees + opportunities) for the 'internal talent' step.
    try:
        m = mkt_seed.seed_demo(TENANT)
        print(f"[seed] marketplace: {m.get('employees')} employees, "
              f"{m.get('opportunities_total', m.get('opportunities'))} opportunities.")
    except Exception as e:  # noqa: BLE001
        print(f"[seed] marketplace seed skipped ({e})")
    print(f"[seed] done for {TENANT}.")


if __name__ == "__main__":
    main()
