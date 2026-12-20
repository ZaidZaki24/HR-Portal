"""
Nucleus product guide: the approved, plain-English explanation of every page
and major feature, which Alex answers "what is…", "where is…", "how do I…" and
"what can I do on this page?" from.

EDIT THE TEXT HERE. It is the single source of truth for product help; Alex
does not make these explanations up. Each entry says what a page is FOR and,
separately, what it can actually do TODAY:

    status  "live"     built and working with real data
            "partial"  works, with the gaps listed in `not_yet`
            "preview"  a design preview with sample data: nothing on it is real,
                       so Alex says so and points to `use_instead`

`audience` is who can open the page: "admin", "hr", "manager" (line managers
and HODs) and "employee", matching config/nav.ts in the frontend (a test keeps
the two in step).
"""
import re

ALL = ("admin", "hr", "manager", "employee")
STAFF = ("admin", "hr", "manager")
HR = ("admin", "hr")

PIPELINE_STAGES = ("Applied, Longlist, Shortlist, AI Interview (Moxiv), Culture Quotient Assessment and "
                   "Panel Interview, plus Not selected")

GUIDE: list[dict] = [
    {
        "key": "dashboard", "name": "Dashboard", "path": "/dashboard", "menu": "Dashboard (top of the menu)",
        "audience": STAFF, "status": "live",
        "aliases": ["dashboard", "overview", "home page", "kpis"],
        "what": "Your hiring overview from live data: the key numbers and charts at a glance.",
        "can_do": ["see open requisitions, people to hire, live jobs, applicants, hires and average days to hire",
                   "see where applicants are, open roles by division, grade and type of vacancy, and where applicants come from",
                   "filter by year and division"],
        "not_yet": [],
    },
    {
        "key": "talent-acquisition", "name": "Talent Acquisition (Requisition)", "path": "/talent-acquisition",
        "menu": "Hiring, then Requisition (line managers see it as Requisitions)",
        "audience": STAFF, "status": "live",
        "aliases": ["talent acquisition", "requisition", "requisitions", "requisition page", "hiring request",
                    "hiring requests", "ta module", "live postings", "postings"],
        "what": ("Talent Acquisition is the hiring side of Nucleus, from a request to hire through to a hire. "
                 "The Requisition page is where hiring requests (requisitions) are raised, approved and published as jobs."),
        "can_do": ["raise a new requisition by chatting with me on the New requisition page",
                   "open a requisition to review its job description and approve it",
                   "see the live job postings and the resignations waiting for action",
                   "accept a resignation and route it to a replacement hire"],
    },
    {
        "key": "new-requisition", "name": "New requisition", "path": "/talent-acquisition/new",
        "menu": "Hiring, then Requisition, then New requisition",
        "audience": STAFF, "status": "live",
        "aliases": ["new requisition", "raise a requisition", "requisition chat", "create a requisition"],
        "what": ("A conversation with me that builds a requisition: I ask for the role, division, location, grade and "
                 "what the role will own, pull the role's competencies from the JazzWorld skills framework, take the "
                 "interview panel, draft the job description and publish it when you approve."),
        "can_do": ["describe the role in your own words", "edit the competencies and the job description before approving",
                   "approve and publish in the same chat"],
    },
    {
        "key": "pipeline", "name": "Candidate Pipeline", "path": "/pipeline", "menu": "Hiring, then Candidate Pipeline",
        "audience": STAFF, "status": "live",
        "aliases": ["candidate pipeline", "pipeline", "hiring pipeline", "kanban", "board", "pipeline board"],
        "what": ("The board of one role's candidates, one column per hiring stage: " + PIPELINE_STAGES +
                 ". It shows where every applicant is and moves them on."),
        "can_do": ["pick a role and search its candidates", "move a candidate to another stage",
                   "run or undo the Shortlisting Agent", "promote the top 10% by Moxiv score to Culture Quotient",
                   "move everyone in Culture Quotient to the Panel Interview", "open a candidate's full profile"],
    },
    {
        "key": "logs", "name": "Logs", "path": "/logs", "menu": "Hiring, then Logs",
        "audience": STAFF, "status": "live",
        "aliases": ["logs", "activity log", "hiring log", "audit trail"],
        "what": "A timeline of who did what in hiring, so every decision can be traced.",
        "can_do": ["filter by HR and TA, line managers, HODs, approvers or automation", "filter by job", "search the log"],
    },
    {
        "key": "jobs", "name": "Jobs", "path": "/jobs", "menu": "Hiring, then Jobs",
        "audience": HR, "status": "live",
        "aliases": ["jobs", "job list", "job postings", "job records", "openings"],
        "what": "Every job record: what was published from approved requisitions, with its details and competency framework.",
        "can_do": ["search and filter jobs by status and department", "edit a job's details",
                   "close a job, or delete one that has no applicants", "see and edit a job's competencies",
                   "open a job's candidates on the Candidate Pipeline"],
    },
    {
        "key": "candidates", "name": "Candidates", "path": "/candidates", "menu": "Hiring, then Candidates",
        "audience": HR, "status": "live",
        "aliases": ["candidates", "candidate list", "all candidates", "candidate records", "talent database"],
        "what": "Every candidate in Nucleus as a lasting record, across all roles.",
        "can_do": ["search candidates by name or skills", "filter by role, stage, recommendation, risk or decision",
                   "open a candidate's full profile or assessment",
                   "open a candidate's role on the Candidate Pipeline to move or reject them there"],
    },
    {
        "key": "crm", "name": "Candidate CRM", "path": "/crm", "menu": "Hiring, then CRM",
        "audience": HR, "status": "live",
        "aliases": ["candidate crm", "crm", "candidate relationship management", "talent crm"],
        "what": ("CRM means Candidate Relationship Management: keeping and finding information about potential "
                 "candidates, including people who are not applying for a current job, and staying in touch with them."),
        "can_do": ["see every candidate grouped by hiring stage, with their email and phone",
                   "search by name, email, phone or job", "open a candidate's full record"],
    },
    {
        "key": "interviews", "name": "Moxiv AI Interview", "path": "/interviews", "menu": "Hiring, then Moxiv",
        "audience": STAFF, "status": "live",
        "aliases": ["moxiv", "ai interview", "moxiv interview", "interviews", "ai interviews"],
        "what": ("Moxiv is the AI interview for L1, L2, Associate, Contract and Intern roles. The candidate answers "
                 "questions online and Moxiv scores the answers, the CV claims and interview integrity."),
        "can_do": ["see every Moxiv interview by status: Invited, Live, Scoring, Completed or Abandoned",
                   "search by name, email, CNIC or role", "open the full report with scores and the recording",
                   "send a fresh 72-hour invite link", "re-run the scoring"],
    },
    {
        "key": "teams-interviews", "name": "MS Teams Interview", "path": "/teams-interviews",
        "menu": "Hiring, then MS Teams Interview",
        "audience": STAFF, "status": "live",
        "aliases": ["ms teams interview", "teams interview", "teams interviews", "panel interview"],
        "what": ("The interview for L3 to L7 roles, and the panel interview. The Interview Agent books the Microsoft "
                 "Teams meeting, records it and scores the transcript into a report."),
        "can_do": ["see the booked Teams interviews and their status", "open the scored report after the meeting"],
    },
    {
        "key": "culture-quotient", "name": "Culture Quotient", "path": "/culture-quotient",
        "menu": "Hiring, then Culture Quotient",
        "audience": STAFF, "status": "live",
        "aliases": ["culture quotient", "cq", "culture fit", "culture assessment", "culture quotient assessment"],
        "what": ("Culture Quotient (CQ) is JazzWorld's culture-fit assessment. The candidate ranks how they would act "
                 "in real work scenarios, and gets a score from 0 to 100 across JazzWorld's 10 principles: Strong, "
                 "Developing or Limited alignment."),
        "can_do": ["see CQ candidates, invites, roles, questions and scoring live from the CQ system",
                   "open a candidate's answers, principle scores, JD fit and interview guide"],
        "note": "Changes made on this page are made in the CQ system itself.",
    },
    {
        "key": "marketplace", "name": "Talent Marketplace", "path": "/marketplace",
        "menu": "Employee Lifecycle, then Marketplace",
        "audience": ALL, "status": "live",
        "aliases": ["marketplace", "talent marketplace", "internal mobility", "internal marketplace"],
        "what": ("The internal talent marketplace: open roles, gigs, rotations and mentorships inside JazzWorld, "
                 "matched to employees' skills, so people can grow internally before a role goes outside."),
        "can_do": ["see the marketplace overview", "go on to Opportunities and the Talent Pool"],
    },
    {
        "key": "opportunities", "name": "Opportunities", "path": "/marketplace/opportunities",
        "menu": "Employee Lifecycle, then Opportunities",
        "audience": ALL, "status": "live",
        "aliases": ["opportunities", "internal opportunities", "gigs", "rotations", "mentorships"],
        "what": "The list of internal opportunities: roles, gigs, rotations and mentorships.",
        "can_do": ["browse opportunities by type", "post a new opportunity"],
    },
    {
        "key": "talent-pool", "name": "Talent Pool", "path": "/marketplace/talent",
        "menu": "Employee Lifecycle, then Talent Pool",
        "audience": ALL, "status": "live",
        "aliases": ["talent pool", "internal talent"],
        "what": "JazzWorld's internal talent: employees, their skills and whether they are open to a move.",
        "can_do": ["search by name, skill or team", "filter by Open to move, Curious or Not looking"],
    },
    {
        "key": "referral", "name": "Referral", "path": "/referral", "menu": "Employee Lifecycle, then Referral",
        "audience": ALL, "status": "live",
        "aliases": ["referral", "referrals", "refer someone", "refer a friend", "employee referral"],
        "what": "Refer someone you know for an open JazzWorld job.",
        "can_do": ["choose an open job", "add the person's details and CV", "see the referrals you have made"],
    },
    {
        "key": "resignation", "name": "Resignation", "path": "/resignation", "menu": "Employee Lifecycle, then Resignation",
        "audience": ALL, "status": "live",
        "aliases": ["resignation", "resignations", "exit interview"],
        "what": ("Submit your resignation. Your line manager or HOD approves it by email, and you then get the link to "
                 "your exit interview on Jazzmin."),
        "can_do": ["submit a resignation with your last working day", "see the resignations you have submitted"],
    },
    {
        "key": "agents", "name": "Agent Monitoring", "path": "/agents", "menu": "Intelligence, then Agent Monitoring",
        "audience": HR, "status": "live",
        "aliases": ["agent monitoring", "agents", "ai agents", "screening agent", "shortlisting agent", "job posting agent"],
        "what": ("The AI agents that work in the background: screening CVs, shortlisting, posting approved jobs, "
                 "fetching Moxiv and CQ results and scoring Teams interviews. This page shows what each one is doing."),
        "can_do": ["see each agent's status and recent activity", "turn an agent on or off", "run an agent now"],
    },
    {
        "key": "automation", "name": "Automation", "path": "/automation", "menu": "Intelligence, then Automation",
        "audience": HR, "status": "live",
        "aliases": ["automation", "workflows", "automation rules"],
        "what": "The workflows that run on their own: each AI assistant, what starts it, and how often it has run.",
        "can_do": ["see each assistant's schedule and run count", "run an assistant now", "switch an assistant on or off",
                   "open an assistant's settings and run history"],
    },
    {
        "key": "organization", "name": "Organization", "path": "/organization", "menu": "Platform, then Organization",
        "audience": HR, "status": "live",
        "aliases": ["organization", "organisation", "tenant", "users and roles"],
        "what": "Who uses Nucleus: the users with HR or Admin access, their roles and departments, and the audit trail.",
        "can_do": ["see the users, filtered by role, department or status", "see how many people hold each role and what it can open",
                   "see the departments", "read the record of administrative actions"],
        "not_yet": [],
    },
    {
        "key": "settings", "name": "Settings", "path": "/settings", "menu": "Platform, then Settings",
        "audience": HR, "status": "live",
        "aliases": ["settings", "configuration", "preferences"],
        "what": "The organisation's settings: its name, time zone, how long candidate data is kept, and the AI interview time limit.",
        "can_do": ["change and save the organisation's name, time zone, data retention and interview time limit"],
        "not_yet": [],
    },
    {
        "key": "admin-console", "name": "Admin Console", "path": "/admin-console", "menu": "Admin, then Admin Console",
        "audience": ("admin",), "status": "live",
        "aliases": ["admin console", "login audit", "ai usage", "ai monitoring"],
        "what": "The administrator's console: sign-in and audit history, who may sign in as HR or Admin, and AI usage.",
        "can_do": ["see every sign-in and sign-in failure", "add or disable HR and Admin users",
                   "see AI calls, tokens and estimated cost", "turn my voice on or off for the organisation"],
    },
    {
        "key": "skills-framework", "name": "JazzWorld skills framework", "path": "/talent-acquisition/new",
        "menu": "used inside New requisition",
        "audience": STAFF, "status": "live", "concept": True,
        "aliases": ["skills framework", "skills taxonomy", "competencies", "competency framework", "skill levels"],
        "what": ("JazzWorld's skills taxonomy: for 1,709 roles across 15 divisions, the skills each role needs and the "
                 "level for each, from 1 (follows instructions) to 7 (sets strategy)."),
        "can_do": ["when you raise a requisition I look the role up here and show its competencies for you to adjust",
                   "the agreed competencies shape the job description and become the job's competencies"],
    },
]

# Step-by-step answers to "how do I…?". `when` lists the words that identify the task.
TASKS: list[dict] = [
    {"key": "raise-requisition", "page": "new-requisition",
     "when": [r"\b(raise|create|open|start|make|new)\b.*\b(requisition|req|role|position|vacanc)", r"\bhire (?:someone|a|an)\b"],
     "steps": ["Open Requisition in the Hiring menu and choose New requisition, or just tell me the role you need",
               "answer my questions: role, division, location, grade and what the role will own",
               "check the competencies I pull from the skills framework and change them if you want",
               "pick the interview panel",
               "review the job description I draft, ask for changes, then approve it to publish the job"]},
    {"key": "move-candidate", "page": "pipeline",
     "when": [r"\b(move|advance|promote|reject)\b.*\b(candidate|applicant|someone|people|stage)"],
     "steps": ["open the Candidate Pipeline and pick the role",
               "find the candidate on the board",
               "move them to the stage you want, or tell me, for example: move Sara Khan to the Shortlist"]},
    {"key": "shortlist", "page": "pipeline",
     "when": [r"\bshortlist", r"\blong ?list"],
     "steps": ["open the Candidate Pipeline and pick the role",
               "use Run shortlisting to let the Shortlisting Agent promote the best of the Longlist, or Undo to reverse it",
               "or tell me, for example: shortlist the top 20 percent"]},
    {"key": "cq-results", "page": "culture-quotient",
     "when": [r"\b(cq|culture quotient|culture)\b.*\b(result|score|report|see|check)", r"\b(result|score|report)\b.*\b(cq|culture)"],
     "steps": ["open Culture Quotient in the Hiring menu",
               "search for the candidate",
               "open them to see their score, band, principle scores, answers and interview guide"]},
    {"key": "moxiv-results", "page": "interviews",
     "when": [r"\b(moxiv|ai interview)\b.*\b(result|score|report|see|check|invite|link)", r"\b(result|score|report|invite|link)\b.*\b(moxiv|ai interview)"],
     "steps": ["open Moxiv in the Hiring menu",
               "search by name, email, CNIC or role",
               "open the interview for the full report and recording, or use More actions to send a fresh invite link"]},
    {"key": "resign", "page": "resignation",
     "when": [r"\b(resign|resignation|quit|leave the company)\b"],
     "steps": ["open Resignation in the Employee Lifecycle menu",
               "fill in your details and last working day and submit",
               "your line manager or HOD approves it by email, then you get the Jazzmin exit-interview link"]},
    {"key": "refer", "page": "referral",
     "when": [r"\brefer"],
     "steps": ["open Referral in the Employee Lifecycle menu",
               "choose the open job",
               "add the person's name, email and CV, and submit"]},
    {"key": "approve-requisition", "page": "talent-acquisition",
     "when": [r"\bapprov\w*\b.*\b(requisition|req|jd|job description)"],
     "steps": ["open Requisition in the Hiring menu",
               "open the requisition waiting for approval",
               "review the job description and choose Approve requisition and JD; the Job Posting Agent then publishes it"]},
]

_BY_KEY = {e["key"]: e for e in GUIDE}


# ── who is asking ──────────────────────────────────────────────────────────
def audience_of(role: str | None) -> str:
    r = (role or "").lower()
    if r in ("admin", "super_admin"):
        return "admin"
    if r == "employee":
        return "employee"
    if r in ("line_manager", "hiring_manager", "manager", "hod"):
        return "manager"
    return "hr"


def can_open(entry: dict, role: str | None) -> bool:
    return audience_of(role) in entry["audience"]


# ── matching ───────────────────────────────────────────────────────────────
def _norm(s: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", (s or "").lower().replace("&", " and ")).split())


_ALIASES = sorted(((a, e) for e in GUIDE for a in [e["name"], *e["aliases"]]), key=lambda x: -len(x[0]))


def find_entry(text: str) -> dict | None:
    """The guide entry a sentence is about (longest alias wins)."""
    t = f" {_norm(text)} "
    for alias, entry in _ALIASES:
        if f" {_norm(alias)} " in t:
            return entry
    return None


def entry_for_path(path: str) -> dict | None:
    p = (path or "").split("?")[0].rstrip("/") or "/"
    best = None
    for e in GUIDE:
        if e.get("concept"):
            continue
        if p == e["path"] or p.startswith(e["path"] + "/"):
            if best is None or len(e["path"]) > len(best["path"]):
                best = e
    return best


_ASK = re.compile(r"\b(what (?:is|are|does|do)|what'?s|whats|meaning of|mean by|stand for|explain|tell me about|"
                  r"describe|define|where (?:is|are|can i find|do i find|do i see)|how (?:does|do) .* work|"
                  r"what can i do|kya hai|kya hota|kya hain)\b", re.I)
_HOW = re.compile(r"\b(how (?:do|can|should|would) i|how to|steps to|walk me through|guide me|show me how|kaise)\b", re.I)
_HERE = re.compile(r"\b(this page|this screen|this tab|this section|on here|here|current page)\b", re.I)
_DATA = re.compile(r"\b(how many|count|breakdown|summary|total|status of|score of)\b|"
                   r"\bfor (?:the |a |an )?[\w ]{1,40}?\b(?:role|job|position|vacancy)\b", re.I)


# ── answers ────────────────────────────────────────────────────────────────
def _status_text(e: dict) -> str:
    if e["status"] == "preview":
        return " ".join(e.get("not_yet") or ["This page is a preview with sample data and isn't connected yet."])
    if e["status"] == "partial":
        return "It's live, with one gap: " + " ".join(e.get("not_yet") or [])
    return "It's live in Nucleus."


def _join(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def explain(e: dict, role: str | None, here: bool = False) -> tuple[str, str]:
    """(answer text, page to open or "") for one guide entry."""
    parts = [f"{e['name']}: {e['what']}"]
    allowed = can_open(e, role)
    if not allowed:
        who = "admins" if e["audience"] == ("admin",) else "HR" if set(e["audience"]) <= set(HR) else "other roles"
        parts.append(f"That page is for {who}, so it isn't available with your access.")
        return " ".join(parts), ""
    parts.append(_status_text(e))
    if e.get("can_do") and e["status"] != "preview":
        parts.append(("Here you can " if here else "There you can ") + _join(e["can_do"][:4]) + ".")
    if e.get("note"):
        parts.append(e["note"])
    open_path = ""
    if e["status"] == "preview" and e.get("use_instead"):
        alt = _BY_KEY_PATH.get(e["use_instead"])
        if alt and can_open(alt, role):
            parts.append(e.get("use_instead_why") or f"Use {alt['name']} instead.")
            parts.append(f"I've opened {alt['name']} for you.")
            open_path = alt["path"]
    elif not here and not e.get("concept"):
        parts.append(f"You'll find it in the menu under {e['menu']}. I've opened it for you.")
        open_path = e["path"]
    return " ".join(parts), open_path


_BY_KEY_PATH = {e["path"]: e for e in GUIDE if not e.get("concept")}


def how_to(text: str) -> dict | None:
    for task in TASKS:
        if any(re.search(p, text, re.I) for p in task["when"]):
            return task
    return None


def answer(transcript: str, context: dict | None, role: str | None) -> dict | None:
    """An approved answer for a product-help question, or None to let Alex's
    model handle the command (actions, data questions, small talk…)."""
    text = (transcript or "").strip()
    if not text or _DATA.search(text):
        return None
    ctx = context or {}
    # A question about one live role ("what is the pipeline for Data Scientist")
    # wants that role's data, not the page's description.
    low = f" {_norm(text)} "
    if any(f" {_norm(j)} " in low for j in (ctx.get("jobs") or []) if isinstance(j, str) and j.strip()):
        return None
    here_entry = entry_for_path(str(ctx.get("path") or ""))

    if _HOW.search(text):
        task = how_to(text)
        if task:
            page = _BY_KEY[task["page"]]
            if not can_open(page, role):
                return _reply(f"That's done on {page['name']}, which isn't available with your access.", "", page)
            steps = "; ".join(f"{i}. {s}" for i, s in enumerate(task["steps"], 1))
            current = (ctx.get("path") or "").split("?")[0]
            opened = "" if current == page["path"] else " I've opened the page for you."
            return _reply(f"Here's how: {steps}.{opened}", "" if opened == "" else page["path"], page)

    if _HERE.search(text) and (_ASK.search(text) or _HOW.search(text) or re.search(r"\bhelp\b", text, re.I)):
        if here_entry and not find_entry(re.sub(_HERE, " ", text)):
            say, _ = explain(here_entry, role, here=True)
            return _reply(f"You're on {here_entry['name']}. " + say.split(": ", 1)[1], "", here_entry)

    if _ASK.search(text):
        entry = find_entry(text)
        if entry:
            say, open_path = explain(entry, role)
            current = (ctx.get("path") or "").split("?")[0]
            if open_path and open_path == current:
                say = say.replace(" I've opened it for you.", " You're on it now.")
                open_path = ""
            return _reply(say, open_path, entry)
    return None


def _reply(say: str, open_path: str, entry: dict) -> dict:
    return {"tool": "answer", "args": {"open": open_path, "page": entry["key"]}, "say": say, "source": "product_guide"}


def prompt_text() -> str:
    """The guide as Alex's model sees it, for questions the fixed answers don't
    cover. Role-independent so it stays cacheable."""
    lines = ["PRODUCT GUIDE (the approved description of Nucleus). Answer product questions ONLY from this guide. "
             "Say what a page is for AND whether it works today: if its status is preview, say it is a preview with "
             "sample data and point to the page to use instead; if partial, mention the gap. Never claim that a "
             "preview or a not-yet-built function works. If the user's role (context \"role\") can't open a page, "
             "say so instead of navigating. Explain in plain English and say where to find it in the menu."]
    for e in GUIDE:
        who = "/".join(e["audience"])
        lines.append(f"- {e['name']} [{e['status']}; for {who}; {e['path']}; menu: {e['menu']}]: {e['what']}"
                     + (f" Can: {'; '.join(e['can_do'])}." if e.get("can_do") else "")
                     + (f" Not yet: {' '.join(e['not_yet'])}" if e.get("not_yet") else "")
                     + (f" Use instead: {e['use_instead']}." if e.get("use_instead") else ""))
    lines.append("HOW-TO: " + " | ".join(f"{t['key']}: " + "; ".join(t["steps"]) for t in TASKS))
    lines.append("PIPELINE STAGES, in order: " + PIPELINE_STAGES + ". L1, L2, Associate, Contract and Intern roles take "
                 "the Moxiv AI interview; L3 to L7 roles take the MS Teams interview instead.")
    return "\n".join(lines)
