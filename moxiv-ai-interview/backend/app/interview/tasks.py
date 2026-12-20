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
import json
import logging
import random

from app.llm import guard as llm_guard
from app.llm import prompts
from app.llm import provider as llm
from app import config
from app.utils import extract_json_block, new_id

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
         visuals="chart",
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
         visuals="chart",
         measures=["analytical_thinking", "data_interpretation", "hypothesis_forming", "reasoning"]),
    dict(key="data_cleaning", primitive="investigate", domain="data",
         title="Data quality review",
         signals=["data", "analyst", "etl", "data warehouse", "data quality"],
         brief="A messy extract; identify the quality problems and the fix.",
         visuals="table",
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
         visuals="chart",
         measures=["financial_reasoning", "analytical_thinking", "prioritization"]),
    dict(key="invoice_review", primitive="investigate", domain="finance",
         title="Invoice investigation",
         signals=["finance", "audit", "accounts payable", "accountant", "compliance"],
         brief="A batch of invoices, one or more anomalous.",
         visuals="table",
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

# Quick checks: one multiple-choice or match-the-following question per
# interview (plan_tasks), on the candidate's own field. Not chosen by role
# signals like the exercises above — every interview of 7+ questions gets one.
QUICK_CHECKS = [
    dict(key="quick_mcq", primitive="mcq", domain="any", title="Pick the best answer", signals=[],
         brief="One short multiple-choice question on a concrete situation from their own "
               "work. They pick one answer and say why.",
         measures=["technical_depth", "reasoning"]),
    dict(key="match_pairs", primitive="match", domain="any", title="Match them up", signals=[],
         brief="Match 4 items from their own field to the right partner: problems to fixes, "
               "symptoms to causes, or tools to the job each fits.",
         measures=["technical_depth", "reasoning"]),
]
QUICK_CHECK_COUNT = 1

BY_KEY = {t["key"]: t for t in CATALOG + QUICK_CHECKS}


# ══ selection ══════════════════════════════════════════════════════════════
def _haystack(job: dict, profile: dict) -> str:
    """
    Everything we know about the role and candidate, lowercased.

    Reads the field names a role actually stores (see routes/admin.py). Looking
    for a field under the wrong name silently drops it from the match, and the
    interview ends up with fewer exercises than it should.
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
    The interview's exercises plus, from 7 questions up, one quick check
    (multiple choice or match-the-following), each with the answer it follows.
    """
    plan = _plan_exercises(job, profile, total_questions, seed)
    if total_questions >= 7:
        plan += _plan_quick_checks(plan, total_questions, seed or job.get("job_id") or "moxiv")
        plan.sort(key=lambda p: p["after_question"])
    return plan


def _plan_quick_checks(plan: list[dict], total: int, seed) -> list[dict]:
    """
    Slots for the quick checks: not where an exercise is, not next to one if
    that can be helped, not the reasoning puzzle's turn, never first or last.
    """
    taken = {p["after_question"] for p in plan}
    puzzle = config.REASONING_QUESTION_AT - 1 if config.REASONING_QUESTION_ENABLED else None
    usable = [a for a in range(3, total - 1) if a not in taken and a != puzzle]
    near = {t + d for t in taken for d in (-1, 0, 1)}
    free = [a for a in usable if a not in near] or usable
    rng = random.Random(f"{seed}-quick")
    out = []
    for _ in range(QUICK_CHECK_COUNT):
        if not free:
            break
        at = free.pop(len(free) // 2)
        t = rng.choice(QUICK_CHECKS)
        out.append({"key": t["key"], "primitive": t["primitive"], "title": t["title"],
                    "after_question": at, "status": "pending"})
    return out


def _plan_exercises(job: dict, profile: dict, total_questions: int, seed=None) -> list[dict]:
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
    # Short interviews get one exercise: two in a 4-question interview left the
    # candidate with only two real questions, and the exercises back to back.
    want = 1 if total_questions < 7 else min(MAX_TASKS, max(MIN_TASKS, total_questions // 3))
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
    # The answer keys ("answer", "pairs") stay on the server: build_task moves
    # them under "_" names and the candidate is only ever sent public(task).
    "mcq": '"options":[{"id":"a|b|c|d","label":"str — at most 15 words"}],'
           '"answer":"the id of the one right option","why":"str — one sentence, why it is right"',
    "match": '"instruction":"str","left":[{"id":"l1","label":"str"}],'
             '"right":[{"id":"r1","label":"str"}],'
             '"pairs":[{"left":"l1","right":"r1"}]',
}

# What each quick check must contain to be usable at all.
_QUICK_RULE = {
    "mcq": ("The prompt is the question itself (one or two sentences). Exactly 4 options "
            "with ids a-d, one clearly right and three plausible but wrong."),
    "match": ("Exactly 4 left and 4 right items, each label at most 8 words; \"pairs\" "
              "matches every left id to a different right id. List \"right\" in an order "
              "that does NOT line up with \"left\"."),
}


# What the candidate is shown when an exercise is about reading data. Without
# this the brief promised "charts" but the schema had nowhere to put one, so
# the model wrote "look at the chart" and the candidate saw only text cards.
_VISUALS_SCHEMA = (
    '"visuals":[{"type":"line|bar","title":"str","unit":"str","labels":["str"],'
    '"series":[{"name":"str","values":[number]}]}'
    ' OR {"type":"table","title":"str","columns":["str"],"rows":[["str"]]}]'
)
_VISUALS_RULE = {
    "chart": ("VISUALS ARE REQUIRED: include 1-2 charts in \"visuals\" (6-8 labels each, "
              "one value per label in every series, at most 3 series) holding the actual "
              "numbers the anomaly shows up in. A table may be added as well."),
    "table": ("VISUALS ARE REQUIRED: include 1 table in \"visuals\" (3-5 columns, 4-6 rows) "
              "holding the actual records the candidate must review."),
}
MAX_VISUALS, MAX_POINTS, MAX_SERIES, MAX_COLS, MAX_ROWS = 3, 24, 4, 8, 12

# What one exercise may hold: it is solved in a few minutes, on one screen.
# A bigger one is generated again once; lists are then cut to size.
MAX_CODE_LINES, MAX_CODE_FILES, MAX_ITEMS, MAX_PROMPT_WORDS = 25, 1, 5, 60
_LISTS = ("items", "options", "panels")


def public(task: dict) -> dict:
    """The exercise as the candidate may see it: never its answer key."""
    return {k: v for k, v in task.items() if not k.startswith("_")}


def seal_quick_check(payload: dict, primitive: str) -> dict | None:
    """
    Check a quick check can be answered, and move its answer key to "_" fields
    (see public). The matching column is shuffled so it doesn't line up.
    None when it is unusable.
    """
    p = dict(payload)
    if primitive == "mcq":
        opts = [o for o in p.get("options") or [] if isinstance(o, dict) and o.get("id") and o.get("label")]
        ids = [str(o["id"]) for o in opts]
        answer = str(p.pop("answer", "") or "")
        if not 3 <= len(opts) <= 5 or len(set(ids)) != len(ids) or answer not in ids:
            return None
        p["options"] = [{"id": str(o["id"]), "label": str(o["label"])[:200]} for o in opts]
        p["_answer"], p["_why"] = answer, str(p.pop("why", "") or "")[:300]
        return p
    if primitive == "match":
        def side(key):
            return [{"id": str(x["id"]), "label": str(x["label"])[:120]}
                    for x in p.get(key) or [] if isinstance(x, dict) and x.get("id") and x.get("label")]
        left, right = side("left"), side("right")
        pairs = {str(x.get("left")): str(x.get("right"))
                 for x in p.pop("pairs", None) or [] if isinstance(x, dict)}
        if (not 3 <= len(left) <= 5 or len(left) != len(right)
                or set(pairs) != {x["id"] for x in left}
                or sorted(pairs.values()) != sorted(x["id"] for x in right)):
            return None
        random.shuffle(right)
        p["left"], p["right"], p["_pairs"] = left, right, pairs
        return p
    return payload


def oversized(payload: dict, primitive: str) -> str | None:
    """Why this exercise is too big to solve in a few minutes, or None."""
    if len(str(payload.get("prompt") or "").split()) > MAX_PROMPT_WORDS:
        return "prompt too long"
    if primitive == "code":
        files = [f for f in payload.get("files") or [] if isinstance(f, dict)]
        lines = sum(len(str(f.get("content") or "").splitlines()) for f in files)
        if len(files) > MAX_CODE_FILES or lines > MAX_CODE_LINES:
            return f"{len(files)} files, {lines} lines of code"
    for key in _LISTS:
        if isinstance(payload.get(key), list) and len(payload[key]) > MAX_ITEMS:
            return f"{len(payload[key])} {key}"
    return None


def _prompt(task: dict, job: dict, profile: dict, history: list[dict], language: str):
    """(cached_prefix, volatile) for generating a task."""
    said = [t["candidate_said"][:300] for t in prompts.conversation_for_prompt(history)
            if t.get("candidate_said")][-3:]
    prefix = (
        "You design interactive assessment exercises for job interviews.\n"
        "You return ONLY a JSON object. No prose, no markdown fences.\n\n"
        "Rules:\n"
        "- Make it INTERESTING. Tell a small, vivid story with a hook the candidate will "
        "enjoy cracking: a cricket app showing the wrong total, a food-delivery ETA that is "
        "always ten minutes late, a flash sale that broke checkout, a chatbot that greets "
        "everyone as 'Dear None'. Everyday stakes and a little fun, never a dry textbook drill.\n"
        "- MODERATE difficulty. A competent candidate at this level should crack it in about "
        "3 minutes. One main thing to spot or decide, with a best answer they can defend. "
        "No chains of traps, no trick questions, nothing obscure.\n"
        "- SMALL, so it fits one screen and can be read in under a minute:\n"
        "  • prompt: 1-2 sentences, at most 40 words\n"
        "  • code: ONE file of at most 20 lines with ONE realistic bug that can be found "
        "by reading carefully; failing_output 1-3 lines\n"
        "  • items / options / panels: 3-5 of them, each detail at most 15 words\n"
        "- BUILD IT FROM THEIR CV. Base the exercise on ONE specific project, employer or "
        "skill from the candidate's CV below, or on something they said in their answers, "
        "and put which one in \"based_on\". Use their own technology: code is written in a "
        "language from their skills, data looks like the data their projects dealt with. "
        "The intro may name that project (\"You built a RAG pipeline for contracts — here is "
        "a twist on it\"); the situation itself is hypothetical, and never claim they built "
        "or used anything the CV and their answers don't say.\n"
        "- The candidate sees ONLY what is in this JSON. Never refer to a chart, "
        "graph, table, diagram, image or file that is not included in it. Every "
        "number the prompt relies on must appear in the JSON.\n"
    )
    volatile = (
        f"ROLE: {job.get('title','')} ({job.get('experience_level','')}) "
        f"{job.get('department','')}\n"
        f"THE CANDIDATE (build the exercise from this):\n{prompts._candidate_context(profile)}\n"
        + (llm_guard.wrap_untrusted("RECENT_ANSWERS", json.dumps(said, ensure_ascii=False),
                                    source="candidate-history") + "\n" if said else "")
        + f"EXERCISE: {task['title']} — {task['brief']}\n"
        f"ALREADY DISCUSSED: "
        f"{'; '.join((h.get('question') or '')[:70] for h in (history or [])[-3:])}\n\n"
        f"Return JSON with exactly these keys:\n"
        f'{{"intro":"str — how the interviewer introduces this out loud, '
        f'conversationally, 2 sentences max",'
        f'"prompt":"str — what the candidate is asked to do",'
        f'"based_on":"str — the CV project, employer, skill or answer it is built on",'
        f'{_SCHEMAS[task["primitive"]]}'
        + (f',{_VISUALS_SCHEMA}' if task.get("visuals") else "")
        + "}\n"
        + (_VISUALS_RULE[task["visuals"]] + "\n" if task.get("visuals") else "")
        + (_QUICK_RULE[task["primitive"]] + "\n" if task["primitive"] in _QUICK_RULE else "")
        + f"Write all candidate-facing text in {language}."
    )
    return prefix, volatile


def _num(v):
    try:
        f = float(str(v).replace(",", "").replace("%", "").strip())
    except (TypeError, ValueError):
        return None
    return f if f == f and abs(f) != float("inf") else None


def clean_visuals(raw) -> list[dict]:
    """
    Keep only charts and tables the page can actually draw.

    A malformed chart (series longer than its labels, text where numbers
    belong) would render as a broken or misleading picture, so it is dropped
    rather than shown.
    """
    out = []
    for v in raw if isinstance(raw, list) else []:
        if not isinstance(v, dict) or len(out) >= MAX_VISUALS:
            continue
        kind = str(v.get("type") or "").lower()
        title = str(v.get("title") or "")[:120]
        if kind in ("line", "bar"):
            labels = [str(x)[:24] for x in (v.get("labels") or [])][:MAX_POINTS]
            series = []
            for s in (v.get("series") or [])[:MAX_SERIES]:
                if not isinstance(s, dict):
                    continue
                vals = [_num(x) for x in (s.get("values") or [])][:len(labels)]
                if len(vals) == len(labels) and len(labels) >= 2 and None not in vals:
                    series.append({"name": str(s.get("name") or "")[:40], "values": vals})
            if series:
                out.append({"type": kind, "title": title, "unit": str(v.get("unit") or "")[:16],
                            "labels": labels, "series": series})
        elif kind == "table":
            cols = [str(c)[:40] for c in (v.get("columns") or [])][:MAX_COLS]
            rows = [[str(c)[:80] for c in r][:len(cols)] for r in (v.get("rows") or [])
                    if isinstance(r, list)][:MAX_ROWS]
            rows = [r + [""] * (len(cols) - len(r)) for r in rows if any(r)]
            if cols and rows:
                out.append({"type": "table", "title": title, "columns": cols, "rows": rows})
    return out


def build_task(task_key: str, job: dict, profile: dict, history: list[dict],
               language: str = "en-US") -> dict | None:
    """Generate the task payload. Returns None if the model output is unusable."""
    task = BY_KEY.get(task_key)
    if not task:
        return None
    prefix, volatile = _prompt(task, job, profile, history, language)
    payload = None
    # One retry: a data exercise without its data is a broken screen, and one
    # too big to solve in a few minutes is the wrong exercise.
    for attempt in (1, 2):
        try:
            raw = llm.generate_question(prefix, volatile, max_tokens=2500)
        except Exception as exc:  # noqa: BLE001
            log.error("task generation failed for %s: %s", task_key, exc)
            return None
        payload = extract_json_block(raw)
        if not payload or not payload.get("prompt"):
            # No silent fallback: a broken task must skip, not show the candidate
            # an empty screen mid-interview.
            log.error("task %s returned unusable JSON: %s", task_key, (raw or "")[:300])
            return None
        payload["visuals"] = clean_visuals(payload.get("visuals"))
        missing = bool(task.get("visuals")) and not payload["visuals"]
        too_big = oversized(payload, task["primitive"])
        sealed = seal_quick_check(payload, task["primitive"])
        if not missing and not too_big and sealed is not None:
            payload = sealed
            break
        log.warning("task %s attempt %d: %s", task_key, attempt,
                    f"no drawable {task['visuals']}" if missing
                    else f"too big ({too_big})" if too_big else "no usable answer key")
    if task.get("visuals") and not payload["visuals"]:
        # Better no exercise than one that says "look at the chart" with none there.
        log.error("task %s skipped: no usable %s", task_key, task["visuals"])
        return None
    if task["primitive"] in _QUICK_RULE and "_answer" not in payload and "_pairs" not in payload:
        # A quick check with no answer key can't be marked: skip it.
        log.error("task %s skipped: no usable answer key", task_key)
        return None
    for key in _LISTS:                       # still too many after the retry: cut to size
        if isinstance(payload.get(key), list):
            payload[key] = payload[key][:MAX_ITEMS]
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
        "Score only ABILITY. Ignore nerves, typing speed, and time taken.\n"
    )
    score_keys = ", ".join('"%s":0-10' % m for m in measures)
    correct, key_line = _mark_quick_check(task, submission or {})
    volatile = (
        f"ROLE: {job.get('title','')}\n"
        f"EXERCISE: {task.get('title')} — {task.get('prompt','')[:400]}\n"
        + (f"DATA THEY WERE SHOWN: {json.dumps(task['visuals'], ensure_ascii=False)[:1500]}\n"
           if task.get("visuals") else "")
        + key_line
        + f"WHAT THEY PRODUCED: {str(submission)[:2500]}\n"
        f"WHAT THEY SAID WHILE DOING IT: {(spoken or '')[:2000]}\n\n"
        "Return JSON:\n"
        '{"scores":{' + score_keys + '},'
        '"evidence":["str — a specific observation, quoting the candidate"],'
        '"strengths":["str"],"concerns":["str"],'
        '"summary":"str — 2 sentences on how they approached it",'
        '"followup_question":"str — what the interviewer should ask next about '
        'their choices, one sentence, conversational"}'
    )
    try:
        raw = llm.evaluate(prefix, volatile, max_tokens=2500)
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
        **({"correct": correct} if correct else {}),
    }


def _mark_quick_check(task: dict, submission: dict) -> tuple[str | None, str]:
    """For a quick check: ("right/total", a line for the scorer). Else (None, "")."""
    if task.get("primitive") == "mcq" and task.get("_answer"):
        chose = str(submission.get("choice") or "")
        return (f"{int(chose == task['_answer'])}/1",
                f"RIGHT ANSWER: {task['_answer']} ({task.get('_why', '')}). "
                f"THEY CHOSE: {chose or 'nothing'}\n")
    if task.get("primitive") == "match" and task.get("_pairs"):
        got = submission.get("pairs") or {}
        right = sum(1 for left, r in task["_pairs"].items() if str(got.get(left)) == r)
        return (f"{right}/{len(task['_pairs'])}",
                f"CORRECT PAIRS: {json.dumps(task['_pairs'])}. "
                f"THEY MATCHED {right} OF {len(task['_pairs'])} CORRECTLY\n")
    return None, ""


FALLBACK_TASK_FOLLOWUP = "Walk me through why you approached it that way."


def task_followup(task: dict, submission: dict, spoken: str, language: str = "en-US") -> str:
    """
    The interviewer's next question about the exercise just done. One quick,
    small call, so the candidate isn't kept waiting while the exercise is
    scored — that runs in the background (engine.submit_task).
    """
    prefix = (
        "You are the interviewer. The candidate has just finished a practical exercise.\n"
        "Ask ONE short, conversational question, at most 25 words, about a specific choice "
        "they made or something they said: why they did it, or what they would change. "
        "Never attribute anything they did not do or say. If they did little or nothing, "
        "do not point that out — simply ask them to talk you through how they would "
        "approach it.\n"
        'Return ONLY JSON: {"question": "..."}'
    )
    volatile = (
        f"EXERCISE: {task.get('title')} — {task.get('prompt', '')[:400]}\n"
        f"WHAT THEY PRODUCED: {str(submission)[:1500]}\n"
        f"WHAT THEY SAID WHILE DOING IT: {(spoken or '')[:1200]}\n"
        f"Ask in {language}."
    )
    try:
        q = (extract_json_block(llm.generate_followup(prefix, volatile, max_tokens=600)) or {})
        text = " ".join(str(q.get("question") or "").split())
    except Exception as exc:  # noqa: BLE001
        log.error("task follow-up failed for %s: %s", task.get("key"), exc)
        text = ""
    return text[:300] or FALLBACK_TASK_FOLLOWUP


def pending_result(task: dict, submission: dict, spoken: str) -> dict:
    """
    Stands in for an exercise's score until the background scoring replaces it.
    Carries what scoring needs, so the final evaluation can finish it if the
    background run never did (a restart, say).
    """
    return {"task_id": task.get("task_id"), "key": task.get("key"), "title": task.get("title"),
            "primitive": task.get("primitive"), "pending": True, "scores": {}, "average": 0,
            "evidence": [], "strengths": [], "concerns": [], "summary": "",
            "input": {"task": task, "submission": submission, "spoken": spoken}}


def settle(task_results: list[dict], job: dict) -> list[dict]:
    """Score any exercise whose background scoring hasn't landed yet."""
    return [evaluate_task(t["input"]["task"], t["input"]["submission"], t["input"]["spoken"], job)
            if t.get("pending") and t.get("input") else t
            for t in task_results or []]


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
