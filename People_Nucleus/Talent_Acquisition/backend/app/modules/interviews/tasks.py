"""
Interactive Assessment Engine.

Turns the interview from "question, answer, question, answer" into
"question, answer, interactive task, discussion, question" — without the
candidate leaving the session or the existing Q/A flow changing shape.

Why primitives instead of 30 screens
------------------------------------
The brief lists ~30 activities across 15 domains. Built literally that is 30
bespoke UIs, 30 evaluation paths, and a new build every time HR invents a role.
Look at what the candidate actually DOES and they collapse into seven
interaction primitives:

    code        write / run / debug something                (backend, DevOps, data)
    diagram     place and connect nodes on a canvas          (system design, problem tree, supply chain)
    ranking     order or bucket a set of items               (candidate ranking, tickets, features)
    allocation  split a fixed budget across options          (campaign builder, inventory)
    investigate explore evidence and flag what matters       (dashboards, invoices, contracts, phishing, logs, dirty data)
    roleplay    hold a live conversation in character        (angry customer, negotiation, conflict, sales)
    decision    choose, see consequences, adapt              (deployment, crisis, CEO room, case strategy)

So the *scenario* is generated per candidate by the model, while the *surface*
is one of seven renderers. A new activity is a catalog row, not a release.

Selection is deliberately conservative: tasks are chosen from the role and the
CV, capped at 2-4 per interview, and never repeat a primitive twice in a row.
An interview where nothing fits gets no tasks at all rather than a bad one.

Scoring follows the house rule from scoring.py — this measures ABILITY, and
never mixes in conduct. Correctness is only one input; the weight is on
reasoning, approach and the candidate's own explanation of their choices.
"""
import logging
import random

from app.infra.llm import provider as bedrock  # provider-agnostic; see llm.py
from app.core import config
from app.core.utils import extract_json_block, new_id

log = logging.getLogger(__name__)

# How many tasks an interview may contain, by interview length.
# Exactly two practical exercises per interview: enough to see the candidate
# work, few enough that the conversation still dominates.
MIN_TASKS, MAX_TASKS = 2, 2

PRIMITIVES = ("code", "diagram", "ranking", "allocation",
              "investigate", "roleplay", "decision")


# ══ catalog ════════════════════════════════════════════════════════════════
# domains are matched loosely against job title / department / CV skills.
# `signals` are the lowercase substrings that make a task relevant.
CATALOG = [
    # ── engineering ────────────────────────────────────────────────────────
    dict(key="debug_terminal", primitive="code", domain="engineering",
         title="Live debugging",
         signals=["engineer", "developer", "backend", "software", "python", "java",
                  "node", "golang", "full stack", "programmer", "sre"],
         brief="A short broken program the candidate must investigate and reason about.",
         measures=["problem_solving", "debugging_methodology", "technical_depth", "reasoning"]),
    dict(key="system_design", primitive="diagram", domain="engineering",
         title="System design board",
         signals=["senior", "architect", "lead", "principal", "backend", "distributed",
                  "microservice", "staff"],
         brief="Design a system on a canvas of components and connections.",
         measures=["architecture_thinking", "scalability", "trade_offs", "reasoning"]),
    # ── devops / cloud ─────────────────────────────────────────────────────
    dict(key="outage_room", primitive="investigate", domain="devops",
         title="Production outage",
         signals=["devops", "sre", "cloud", "platform", "infrastructure", "kubernetes", "aws"],
         brief="A live production dashboard mid-incident; find the cause.",
         measures=["troubleshooting", "prioritization", "infrastructure_knowledge", "reasoning"]),
    dict(key="deploy_decision", primitive="decision", domain="devops",
         title="Deployment strategy",
         signals=["devops", "sre", "release", "ci/cd", "platform", "cloud"],
         brief="Choose a deploy strategy, then react to a rising error rate.",
         measures=["risk_management", "production_thinking", "decision_making"]),
    # ── data ───────────────────────────────────────────────────────────────
    dict(key="data_dashboard", primitive="investigate", domain="data",
         title="Data investigation",
         signals=["data", "analyst", "analytics", "scientist", "bi", "sql", "insight"],
         brief="Charts with an unexplained movement; form and test a hypothesis.",
         measures=["analytical_thinking", "data_interpretation", "hypothesis_forming", "reasoning"]),
    dict(key="data_cleaning", primitive="investigate", domain="data",
         title="Data quality review",
         signals=["data", "analyst", "etl", "data warehouse", "data quality"],
         brief="A messy extract; identify the quality problems and the fix.",
         measures=["attention_to_detail", "analytical_thinking", "reasoning"]),
    # ── hr ─────────────────────────────────────────────────────────────────
    dict(key="candidate_ranking", primitive="ranking", domain="hr",
         title="Shortlisting exercise",
         signals=["hr", "recruit", "talent", "people", "hiring"],
         brief="Three profiles, one opening — rank them and justify.",
         measures=["hiring_judgment", "fairness", "reasoning", "communication"]),
    dict(key="employee_conflict", primitive="roleplay", domain="hr",
         title="Employee conversation",
         signals=["hr", "people", "employee relations", "talent", "human resources"],
         brief="An employee raises a grievance; handle the conversation.",
         measures=["empathy", "communication", "conflict_resolution", "professionalism"]),
    # ── finance ────────────────────────────────────────────────────────────
    dict(key="finance_room", primitive="investigate", domain="finance",
         title="Financial decision room",
         signals=["finance", "financial", "accountant", "controller", "fp&a", "treasury"],
         brief="A dashboard where something has moved; decide what to look at first.",
         measures=["financial_reasoning", "analytical_thinking", "prioritization"]),
    dict(key="invoice_review", primitive="investigate", domain="finance",
         title="Invoice investigation",
         signals=["finance", "audit", "accounts payable", "accountant", "compliance"],
         brief="A batch of invoices, one or more anomalous.",
         measures=["attention_to_detail", "risk_awareness", "financial_judgment"]),
    # ── legal ──────────────────────────────────────────────────────────────
    dict(key="contract_scan", primitive="investigate", domain="legal",
         title="Contract risk scan",
         signals=["legal", "lawyer", "counsel", "contract", "compliance", "paralegal"],
         brief="Clauses to review; flag the risky ones and say why.",
         measures=["legal_reasoning", "risk_identification", "attention_to_detail"]),
    dict(key="case_strategy", primitive="decision", domain="legal",
         title="Case strategy",
         signals=["legal", "litigation", "counsel", "lawyer", "dispute"],
         brief="Facts and evidence; pick a strategy as new information lands.",
         measures=["legal_reasoning", "strategic_thinking", "decision_making"]),
    # ── marketing ──────────────────────────────────────────────────────────
    dict(key="campaign_builder", primitive="allocation", domain="marketing",
         title="Campaign budget",
         signals=["marketing", "growth", "brand", "campaign", "digital", "performance"],
         brief="Split a fixed budget across channels and defend the split.",
         measures=["marketing_strategy", "budget_allocation", "audience_understanding"]),
    dict(key="ad_creative", primitive="decision", domain="marketing",
         title="Creative challenge",
         signals=["marketing", "brand", "content", "copy", "creative", "social"],
         brief="Product and audience given; produce positioning and a CTA.",
         measures=["creativity", "audience_understanding", "communication", "reasoning"]),
    # ── sales ──────────────────────────────────────────────────────────────
    dict(key="sales_call", primitive="roleplay", domain="sales",
         title="Live sales call",
         signals=["sales", "account executive", "business development", "revenue", "bd"],
         brief="The interviewer becomes a sceptical buyer.",
         measures=["persuasion", "objection_handling", "listening", "communication"]),
    dict(key="negotiation", primitive="roleplay", domain="sales",
         title="Negotiation",
         signals=["sales", "account", "commercial", "partnership", "procurement"],
         brief="A live negotiation with a floor price the candidate must protect.",
         measures=["negotiation", "commercial_judgment", "value_creation", "communication"]),
    # ── customer support ───────────────────────────────────────────────────
    dict(key="angry_customer", primitive="roleplay", domain="support",
         title="Escalated customer",
         signals=["support", "customer service", "success", "helpdesk", "care"],
         brief="An angry customer; de-escalate and resolve.",
         measures=["empathy", "communication", "problem_solving", "customer_handling"]),
    dict(key="ticket_triage", primitive="ranking", domain="support",
         title="Ticket triage",
         signals=["support", "service desk", "helpdesk", "operations", "customer"],
         brief="Sort a queue into severity buckets and justify.",
         measures=["prioritization", "judgment", "customer_handling", "reasoning"]),
    # ── product ────────────────────────────────────────────────────────────
    dict(key="feature_priority", primitive="ranking", domain="product",
         title="Feature prioritisation",
         signals=["product", "product manager", "po", "roadmap", "product owner"],
         brief="Rank a backlog, then cut it to three.",
         measures=["product_thinking", "prioritization", "business_understanding"]),
    dict(key="product_failure", primitive="investigate", domain="product",
         title="Metric investigation",
         signals=["product", "growth", "analytics", "retention", "product manager"],
         brief="Metrics are down; work out what to investigate next.",
         measures=["analytical_thinking", "hypothesis_forming", "product_thinking"]),
    # ── operations ─────────────────────────────────────────────────────────
    dict(key="supply_chain", primitive="diagram", domain="operations",
         title="Supply chain control room",
         signals=["operations", "supply chain", "logistics", "warehouse", "procurement"],
         brief="A flow that breaks mid-exercise; re-route it.",
         measures=["operational_reasoning", "risk_management", "decision_making"]),
    dict(key="inventory", primitive="decision", domain="operations",
         title="Inventory shortage",
         signals=["operations", "inventory", "supply", "planning", "logistics"],
         brief="A looming shortage with several imperfect options.",
         measures=["operational_reasoning", "prioritization", "decision_making"]),
    # ── consulting ─────────────────────────────────────────────────────────
    dict(key="case_tree", primitive="diagram", domain="consulting",
         title="Case structuring",
         signals=["consultant", "consulting", "strategy", "advisory", "analyst"],
         brief="Break a business problem into a structured tree.",
         measures=["structured_thinking", "problem_decomposition", "business_reasoning"]),
    dict(key="ceo_room", primitive="decision", domain="consulting",
         title="Strategy room",
         signals=["strategy", "consulting", "advisory", "chief", "head of strategy"],
         brief="Choose a strategy, then adapt when the budget is cut.",
         measures=["strategic_thinking", "adaptability", "decision_making"]),
    # ── cybersecurity ──────────────────────────────────────────────────────
    dict(key="incident_room", primitive="investigate", domain="security",
         title="Security incident",
         signals=["security", "cyber", "soc", "infosec", "threat", "siem"],
         brief="An unfolding incident; decide what to check first.",
         measures=["security_reasoning", "incident_response", "prioritization"]),
    dict(key="phishing", primitive="investigate", domain="security",
         title="Phishing triage",
         signals=["security", "cyber", "soc", "infosec", "fraud", "risk"],
         brief="A realistic email; call it and cite the indicators.",
         measures=["attention_to_detail", "security_reasoning", "risk_awareness"]),
    # ── general management ─────────────────────────────────────────────────
    dict(key="business_sim", primitive="decision", domain="business",
         title="Business decision",
         signals=["general management", "business unit", "country manager", "gm", "p&l"],
         brief="Pick a move against a faster-growing competitor, then live with it.",
         measures=["business_judgment", "strategic_thinking", "risk_assessment"]),
    dict(key="crisis", primitive="decision", domain="business",
         title="Crisis response",
         signals=["general management", "chief", "country manager", "p&l", "business unit"],
         brief="The largest customer threatens to leave.",
         measures=["leadership", "prioritization", "crisis_management", "communication"]),
]

BY_KEY = {t["key"]: t for t in CATALOG}


# ══ selection ══════════════════════════════════════════════════════════════
def _haystack(job: dict, profile: dict) -> str:
    """
    Everything we know about the role and candidate, lowercased.

    Reads the field names jobs.py actually stores. An earlier version looked for
    `seniority` and `skills` on the job, which are not stored under those names
    — so a "Senior Generative AI Engineer" matched on its title alone and the
    interview ended up with one exercise instead of two.
    """
    parts = [
        job.get("title", ""), job.get("department", ""), job.get("description", ""),
        job.get("experience_level", ""), job.get("technical_domain", ""),
        job.get("grade_level", ""),
        " ".join(job.get("required_skills") or []),
        " ".join(job.get("preferred_skills") or []),
        " ".join(job.get("key_responsibilities") or []),
        " ".join(job.get("requirements") or []),
    ]
    if profile:
        parts += [profile.get("headline", ""), " ".join(profile.get("skills") or [])]
        for e in (profile.get("experience") or [])[:6]:
            parts += [str(e.get("title", "")), str(e.get("company", ""))]
    return " ".join(str(p) for p in parts).lower()


def _score_task(task: dict, hay: str) -> int:
    return sum(1 for s in task["signals"] if s in hay)


def plan_tasks(job: dict, profile: dict, total_questions: int, seed=None) -> list[dict]:
    """
    Decide which tasks this interview gets, and after which answer each fires.

    Returns [] when nothing scores — an irrelevant task is worse than none, and
    a generic "design a system" for a warehouse supervisor makes the whole
    interview feel automated.
    """
    hay = _haystack(job, profile)
    scored = sorted(
        ((_score_task(t, hay), t) for t in CATALOG),
        key=lambda x: (-x[0], x[1]["key"]),
    )
    best = scored[0][0] if scored else 0
    if best == 0:
        log.info("no interactive task matched role=%r — running a plain interview",
                 job.get("title"))
        return []
    # Relevance floor. Without it a single incidental word drags in a task from
    # an unrelated domain — a warehouse supervisor being asked to design a
    # distributed system reads as a broken product, not a stretch question.
    floor = max(1, best - 1)
    relevant = [t for score, t in scored if score >= floor]

    rng = random.Random(seed or job.get("job_id") or "moxiv")
    # Short interviews get fewer tasks; they must not crowd out the questions.
    want = min(MAX_TASKS, max(MIN_TASKS, total_questions // 3))
    # Pass 1 prefers variety: never two of the same primitive back to back,
    # since that is what makes it feel like an assessment centre rather than a
    # form. Pass 2 then fills any slots left over — several domains (finance,
    # security) have two strong tasks that share a primitive, and dropping the
    # second would leave those candidates with a single exercise.
    chosen, used_primitives, skipped = [], [], []
    for t in relevant:
        if len(chosen) >= want:
            break
        if used_primitives[-1:] == [t["primitive"]]:
            skipped.append(t)
            continue
        chosen.append(t)
        used_primitives.append(t["primitive"])
    for t in skipped:
        if len(chosen) >= want:
            break
        chosen.append(t)

    # Pass 3: the interview is specified to contain two practical exercises, so
    # if the floor was strict enough to leave only one, top up from whatever
    # else scored at all. One weaker-but-related exercise beats silently
    # shipping a candidate a shorter assessment than everyone else got.
    if len(chosen) < min(MIN_TASKS, want):
        for score, t in scored:
            if len(chosen) >= want:
                break
            if score > 0 and t not in chosen:
                chosen.append(t)

    # Spread evenly through the middle. Never after the opening question (the
    # candidate is still settling) and never after the last (they need a normal
    # close), and never two in a row.
    n = len(chosen)
    first, last = 2, max(3, total_questions - 1)
    span = max(1, (last - first) // max(1, n))
    slots, at = [], first
    for _ in range(n):
        slots.append(min(last, at))
        at += max(2, span)
    plan = []
    for t, after in zip(chosen, slots):
        plan.append({"key": t["key"], "primitive": t["primitive"],
                     "title": t["title"], "after_question": after, "status": "pending"})
    log.info("interactive plan for %r: %s", job.get("title"),
             [(p["key"], p["after_question"]) for p in plan])
    return plan


def due_task(plan: list[dict], answered: int) -> dict | None:
    """The pending task that should fire now, if any."""
    for p in plan or []:
        if p.get("status") == "pending" and p.get("after_question") == answered:
            return p
    return None


# ══ generation ═════════════════════════════════════════════════════════════
_SCHEMAS = {
    "code": '"files":[{"name":"str","language":"python|javascript|sql","content":"str"}],'
            '"failing_output":"str","hint":"str"',
    "diagram": '"palette":[{"id":"str","label":"str"}],"canvas_hint":"str",'
               '"starter_nodes":[{"id":"str","label":"str","x":int,"y":int}]',
    "ranking": '"items":[{"id":"str","title":"str","detail":"str"}],'
               '"buckets":["str"],"instruction":"str"',
    "allocation": '"total":int,"currency":"str",'
                  '"options":[{"id":"str","label":"str","detail":"str"}]',
    "investigate": '"panels":[{"id":"str","label":"str","detail":"str","value":"str"}],'
                   '"instruction":"str"',
    "roleplay": '"character":"str","opening_line":"str","scenario":"str",'
                '"objectives":["str"]',
    "decision": '"situation":"str","options":[{"id":"str","label":"str","detail":"str"}],'
                '"twist":"str"',
}


def _prompt(task: dict, job: dict, profile: dict, history: list[dict], language: str):
    """(cached_prefix, volatile) for generating a task, matching bedrock.invoke."""
    skills = ", ".join((profile.get("skills") or [])[:12]) if profile else ""
    prefix = (
        "You design interactive assessment exercises for job interviews.\n"
        "You return ONLY a JSON object. No prose, no markdown fences.\n\n"
        "Rules:\n"
        "- The exercise must be realistic for the specific role and solvable in 3-5 minutes.\n"
        "- Ground it in the candidate's actual background where possible.\n"
        "- There must be something genuinely worth reasoning about — a trade-off, "
        "an anomaly, a constraint. Never a task with one obvious right answer.\n"
        "- Keep all text short enough to read on screen. No walls of text.\n\n"
        # The output format depends only on the exercise type, so it belongs in
        # the stable prefix: cacheable across every candidate doing this exercise.
        "Return JSON with exactly these keys:\n"
        '{"intro":"str — how the interviewer introduces this out loud, '
        'conversationally, 2 sentences max",'
        '"prompt":"str — what the candidate is asked to do",'
        + _SCHEMAS[task["primitive"]] + "}\n"
    )
    volatile = (
        f"ROLE: {job.get('title','')} ({job.get('seniority','')}) "
        f"{job.get('department','')}\n"
        f"CANDIDATE SKILLS: {skills}\n"
        f"EXERCISE: {task['title']} — {task['brief']}\n"
        f"ALREADY DISCUSSED: "
        f"{'; '.join((h.get('question') or '')[:70] for h in (history or [])[-3:])}\n\n"
        f"Write all candidate-facing text in {language}."
    )
    return prefix, volatile


def build_task(task_key: str, job: dict, profile: dict, history: list[dict],
               language: str = "en-US") -> dict | None:
    """Generate the task payload. Returns None if the model output is unusable."""
    task = BY_KEY.get(task_key)
    if not task:
        return None
    prefix, volatile = _prompt(task, job, profile, history, language)
    try:
        raw = bedrock.generate_question(prefix, volatile, max_tokens=2500)
    except Exception as exc:  # noqa: BLE001
        log.error("task generation failed for %s: %s", task_key, exc)
        return None
    payload = extract_json_block(raw)
    if not payload or not payload.get("prompt"):
        # No silent fallback: a broken task must skip, not show the candidate
        # an empty screen mid-interview.
        log.error("task %s returned unusable JSON: %s", task_key, (raw or "")[:300])
        return None
    payload.update({
        "task_id": new_id("task"),
        "key": task_key,
        "primitive": task["primitive"],
        "title": task["title"],
        "measures": task["measures"],
    })
    return payload


# ══ evaluation ═════════════════════════════════════════════════════════════
def evaluate_task(task: dict, submission: dict, spoken: str, job: dict) -> dict:
    """
    Score one completed task.

    Weighted towards reasoning, not output. A candidate who fails to finish but
    explains a sound approach should outscore one who lands the answer and
    cannot say why — that is the whole point of watching someone work.
    """
    meta = BY_KEY.get(task.get("key"), {})
    measures = meta.get("measures") or ["reasoning"]
    prefix = (
        "You assess how a candidate approached an interactive interview exercise.\n"
        "Return ONLY JSON. No prose.\n\n"
        "Weighting: the candidate's REASONING and APPROACH matter more than whether "
        "the output is correct. Someone who did not finish but explained a sound "
        "method scores higher than someone who produced the right answer with no "
        "justification. Quote their own words as evidence — never invent any.\n"
        "Score only ABILITY. Ignore nerves, typing speed, and time taken.\n\n"
    )
    score_keys = ", ".join('"%s":0-10' % m for m in measures)
    # The output format depends only on the exercise type: keep it in the stable
    # (cacheable) prefix; the candidate's work goes in the volatile part.
    prefix += (
        "Return JSON:\n"
        '{"scores":{' + score_keys + '},'
        '"evidence":["str — a specific observation, quoting the candidate"],'
        '"strengths":["str"],"concerns":["str"],'
        '"summary":"str — 2 sentences on how they approached it",'
        '"followup_question":"str — what the interviewer should ask next about '
        'their choices, one sentence, conversational"}\n'
    )
    volatile = (
        f"ROLE: {job.get('title','')}\n"
        f"EXERCISE: {task.get('title')} — {task.get('prompt','')[:400]}\n"
        f"WHAT THEY PRODUCED: {str(submission)[:2500]}\n"
        f"WHAT THEY SAID WHILE DOING IT: {(spoken or '')[:2000]}"
    )
    try:
        raw = bedrock.evaluate(prefix, volatile, max_tokens=2500)
        parsed = extract_json_block(raw) or {}
    except Exception as exc:  # noqa: BLE001
        log.error("task evaluation failed for %s: %s", task.get("key"), exc)
        parsed = {}

    scores = {m: _clamp(parsed.get("scores", {}).get(m)) for m in measures}
    return {
        "task_id": task.get("task_id"),
        "key": task.get("key"),
        "title": task.get("title"),
        "primitive": task.get("primitive"),
        "scores": scores,
        "average": round(sum(scores.values()) / max(1, len(scores)), 1),
        "evidence": [str(e)[:400] for e in (parsed.get("evidence") or [])][:6],
        "strengths": [str(x)[:200] for x in (parsed.get("strengths") or [])][:4],
        "concerns": [str(x)[:200] for x in (parsed.get("concerns") or [])][:4],
        "summary": str(parsed.get("summary") or "")[:600],
        "followup_question": str(parsed.get("followup_question") or "")[:300],
    }


def _clamp(v) -> float:
    try:
        return max(0.0, min(10.0, float(v)))
    except (TypeError, ValueError):
        return 5.0


def task_component(task_results: list[dict]) -> float:
    """Mean task score on the 0-100 scale the rest of scoring.py speaks."""
    if not task_results:
        return 0.0
    return round(sum(t.get("average", 0) for t in task_results) / len(task_results) * 10, 1)
