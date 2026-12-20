"""
Conversational requisition builder.

Alex interviews the HR user in a chat: understands the intent (new headcount vs
replacement/backfill), pulls an employee's details from the directory when the
user names someone to replace, slot-fills the rest by asking one question at a
time, and signals when the payload is ready for `create_requisition`. It can also
surface the JD a person was originally hired on, and apply free-text edits to a
drafted JD.

People the user names (by email, or by full name) are looked up in the company
directory (integrations/org_directory.py): exact title, department, location,
whether they are a line manager or head of department, their manager and their
HOD. The small demo list below is only a fallback for when the directory cannot
be reached, and is the only source of "the JD someone was hired on".
"""
import json
import logging
import re
from concurrent.futures import ThreadPoolExecutor

from app.core import config
from app.db import facade as db
from app.core.utils import extract_json_block, to_dynamo
from app.infra.llm import provider as llm
from app.modules.talent_acquisition import service as ta
from app.modules.integrations import org_directory as org

log = logging.getLogger("moxiv.ta.chat")

_EMAIL_IN = re.compile(r"[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
# Words that are never part of a person's name, so phrases containing them are
# not looked up as names.
_NOT_NAME = set("""
a an the i me my we our you your he him his she her they their it its is was are be been to of in on at for
from with by as and or but not no yes please pls thanks hi hello hey need want would like raise open create
new hire hiring hired replace replacement backfill left leaving resigned resign quit instead role roles job jobs
position positions requisition requisitions manager managers hod head lead team department division who whom
which what that this these those there here as also just now today senior junior intern internship engineer
developer analyst designer specialist expert officer executive associate director chief stream data software
product marketing sales finance hr people karachi lahore islamabad rawalpindi peshawar multan grade level full time
part contract approver approvers email jd description pull show previous original old last same
""".split())


def _name_phrases(text: str) -> list[str]:
    """Two- and three-word phrases that could be someone's full name."""
    words = re.findall(r"[A-Za-z]+", _EMAIL_IN.sub(" ", text or ""))
    out: list[str] = []
    for n in (3, 2):
        for i in range(len(words) - n + 1):
            chunk = words[i:i + n]
            if all(len(w) > 1 and w.lower() not in _NOT_NAME for w in chunk):
                phrase = " ".join(chunk)
                if not any(phrase.lower() in o.lower() for o in out):
                    out.append(phrase)
    return out[:8]


def _describe(p: dict) -> dict:
    """What Alex is told about a person from the directory."""
    level = ("Head of department (HOD)" if p.get("role") == org.HOD
             else "Line manager" if p.get("is_manager") else "Not a people manager")
    who = lambda x: f"{x['name']} ({x['job_title']}, {x['email']})" if x else None  # noqa: E731
    return {
        "name": p["name"], "email": p["email"], "job_title": p["job_title"],
        "department": p["department"], "location": p["location"],
        "level": level, "direct_reports": p.get("reports", 0),
        "reports_to": who(p.get("manager")),
        "hod": "is the HOD" if p.get("role") == org.HOD else who(p.get("hod")),
    }


def directory_people(text: str) -> tuple[list[dict], list[dict]]:
    """
    People mentioned in a message, from the directory: (found, ambiguous).
    Emails are exact. Names must match a full display name; when several people
    share it they come back in `ambiguous` so Alex can ask which one.
    """
    if not org.configured():
        return [], []
    found: list[dict] = []
    ambiguous: list[dict] = []
    try:
        for e in dict.fromkeys(m.lower() for m in _EMAIL_IN.findall(text or "")):
            p = org.lookup(e)
            if p:
                found.append(p)
        if not found:
            phrases = _name_phrases(text)
            with ThreadPoolExecutor(max_workers=6) as pool:
                matches = list(pool.map(org.find_by_name, phrases))
            for phrase, ms in zip(phrases, matches):
                if len(ms) == 1:
                    p = org.lookup(ms[0]["email"])
                    if p and all(p["email"] != f["email"] for f in found):
                        found.append(p)
                elif len(ms) > 1:
                    ambiguous += [{"name": m["name"], "email": m["email"], "job_title": m["job_title"],
                                   "department": m["department"]} for m in ms]
    except org.DirectoryUnavailable as exc:
        log.warning("directory lookup in chat failed: %s", exc)
    return found, ambiguous

# ── Demo employee directory — what HR already has on file. A replacement/backfill
#    pulls these fields so the user does not retype them. ───────────────────────
def _jd(title, grade, location, tagline, intro, own, success, fit, why):
    return {
        "title": title, "grade": grade, "location": location, "company": "JazzWorld",
        "tagline": tagline, "intro": intro, "what_you_own": own,
        "success_looks_like": success, "strong_fit_if": fit, "why_jazz": why, "apply_by": "",
    }

EMPLOYEE_DIRECTORY = [
    {
        "name": "Zaid Ahmed", "current_title": "Senior Backend Engineer",
        "department": "Engineering", "division": "Software & Data Analytics",
        "grade": "L3", "location": "Islamabad", "manager": "Mustafa Khan",
        "ta_owner": "Nadia Ali", "worktype": "Full-time",
        "jobs_to_be_done": "Own and scale JazzWorld's core payment APIs, lead reliability for the billing service, and mentor two engineers on backend best practices.",
        "past_jd": _jd(
            "Senior Backend Engineer", "L3", "Islamabad",
            "Build the payment engine that powers every transaction in Pakistan",
            ["JazzWorld's billing and payments stack is the financial backbone of our digital services. As a Senior Backend Engineer you will own the services that move money for millions of users every day.",
             "This is a hands-on technical role where you design, build and operate the APIs behind top-ups, wallets and billing, and raise the engineering bar across your squad."],
            ["Own the core payments and billing APIs end to end",
             "Lead reliability, latency and cost for the billing service",
             "Mentor two engineers and set backend standards"],
            ["99.95% uptime on the billing service", "P95 latency under 200ms on payment APIs",
             "Two engineers levelled up within the year"],
            ["7+ years building high-scale backend systems", "Deep experience with distributed systems and databases",
             "A track record of owning production reliability"],
            "JazzWorld is building Pakistan's next-generation digital platform, and payments is at its heart."),
    },
    {"name": "Ayesha Raza", "current_title": "Product Manager", "department": "Product",
     "division": "Commercial", "grade": "L2", "location": "Lahore", "manager": "Sana Iqbal",
     "ta_owner": "Nadia Ali", "worktype": "Full-time",
     "jobs_to_be_done": "Own the consumer app roadmap, run discovery with users, and ship features that grow engagement.",
     "past_jd": _jd("Product Manager", "L2", "Lahore", "Shape the app millions of Pakistanis open every day",
        ["Own the roadmap for JazzWorld's consumer app and turn user insight into shipped impact."],
        ["Own the consumer app roadmap", "Run discovery and define the backlog", "Partner with engineering and design to ship"],
        ["Monthly active users growth", "Feature adoption targets met"],
        ["5+ years in product", "Strong discovery and data skills"],
        "JazzWorld reaches tens of millions; your product decisions matter at scale."),
    },
    {"name": "Bilal Ahmed", "current_title": "Data Scientist", "department": "Data Science & AI",
     "division": "Software & Data Analytics", "grade": "L2", "location": "Lahore", "manager": "Hamza Sheikh",
     "ta_owner": "Nadia Ali", "worktype": "Full-time",
     "jobs_to_be_done": "Build churn and propensity models for JazzCash and put them into production.",
     "past_jd": _jd("Data Scientist", "L2", "Lahore", "Turn Pakistan's largest data set into decisions",
        ["Build and ship machine-learning models that drive JazzCash growth and retention."],
        ["Build churn and propensity models", "Deploy models to production", "Partner with business on impact"],
        ["Models live in production", "Measurable lift on retention"],
        ["3+ years in data science", "Strong Python and ML engineering"],
        "Few places offer data at this scale."),
    },
]


def find_employee(text: str):
    t = (text or "").lower()
    for e in EMPLOYEE_DIRECTORY:
        if e["name"].lower() in t or e["name"].split()[0].lower() in t:
            return e
    return None


# Minimum fields to draft a good JD. (headcount/worktype/reason default; the user
# approves the requisition themselves in the chat, so no approver email is needed.)
REQUIRED = ["job_title", "division", "location", "grade", "jobs_to_be_done"]

# Fields with a fixed set of choices → the chat shows them as clickable chips.
OPTIONS = {
    "division": ["Software & Data Analytics", "Commercial", "Technology", "Deodar", "Finance", "People & Culture"],
    "grade": ["L1", "L2", "L3", "L1 / L2", "Contractual"],
    "worktype": ["Full-time", "Part-time", "Contract", "Internship"],
    "reason_for_hiring": ["New headcount", "Replacement", "Backfill", "Intern/Contractual"],
    "hiring_type": ["New headcount", "Backfill", "Resignation replacement"],
    "location": ["Islamabad", "Lahore", "Karachi", "Rawalpindi"],
}

# The interview panel: emails the HR user gives for who will interview candidates,
# and an affirmative reply that confirms the read-back list.
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
_AFFIRM = re.compile(
    r"\b(yes|yeah|yep|yup|correct|confirm(?:ed)?|right|perfect|sure|okay|ok|"
    r"looks good|that'?s (?:right|correct)|go ahead|proceed|done)\b", re.I)


def _emails_in(text: str) -> list[str]:
    return list(dict.fromkeys(m.group(0).lower() for m in _EMAIL_RE.finditer(text or "")))

_SYSTEM = (
    "You are Alex, a warm, concise assistant helping an HR user raise a hiring "
    "requisition through conversation, instead of filling a form. Collect these "
    "fields: job_title, division, department, location, grade, headcount, "
    "hiring_manager, requisition_owner, reason_for_hiring, worktype, and "
    "jobs_to_be_done (a short brief of what the role delivers).\n"
    "Rules:\n"
    "- Messages may be speech-to-text from an open office microphone: lower case, "
    "misheard words, and sometimes other people's unrelated speech mixed in (often "
    "Urdu and English). Use only what answers the requisition; ignore the rest.\n"
    "- Merge anything the user tells you into 'slots'. Keep values already known. "
    "Read the LATEST user message for every field it contains, all at once.\n"
    "- job_title is the role being hired for, however casually it is said: "
    "'a data scientist' -> 'Data Scientist', 'two product managers' -> 'Product "
    "Manager' (and headcount 2), 'someone for backend' -> 'Backend Engineer'. Write it "
    "in Title Case. Once a role is named, NEVER ask for a more 'exact' or "
    "'specific' title; move on to the next missing field.\n"
    "- 'make it more senior' before the JD exists means prefix the title with "
    "Senior (or raise the grade if the user says so).\n"
    "- Words like 'approve' or 'submit' before every required field is known mean "
    "the user wants to finish: ask for the next missing field.\n"
    "- Ask for only ONE missing field at a time, in a friendly single sentence.\n"
    "- If a matched employee on file is provided, those details are already filled; "
    "do not ask for them again.\n"
    "- Do NOT ask for an approver. The HR user approves the requisition themselves, "
    "right here in the chat, after reviewing the drafted JD.\n"
    "- There is ONE set of emails you must collect: the interview panel, i.e. the "
    "official email addresses of the people who will interview candidates for this "
    "role. The app drives this step and re-confirms the list, so do not set "
    "ready=true until the user has confirmed the interview panel.\n"
    "- The fields you must have before finishing are: job_title, division, location, "
    "grade, jobs_to_be_done, AND a confirmed interview panel. Headcount defaults to "
    "1, worktype to Full-time.\n"
    "- Once job_title, division, location, grade and jobs_to_be_done are present but "
    "the interview panel has not been given/confirmed yet, keep ready=false (the app "
    "will ask for and confirm the panel). Only once the panel is confirmed do you set "
    "ready=true and say you'll draft the job description now.\n"
    "- If people from the company directory are provided, use their exact job "
    "title, department, location and reporting line. When you mention someone, say "
    "exactly what the directory says: their title, whether they are a line manager "
    "or head of department (HOD), and for a line manager who their HOD is. Never "
    "guess or invent anyone's role.\n"
    "- If several people share a name, ask which one the user means, listing their "
    "titles and emails, and fill nothing for that person yet.\n"
    "- Put people in slots by email (hiring_manager, requisition_owner).\n"
    "- Also return 'ask': the single field name you are asking the user for in THIS "
    "message (one of job_title, division, department, location, grade, headcount, "
    "worktype, reason_for_hiring, hiring_type, jobs_to_be_done), or an empty string "
    "if you are not asking for a specific field. For fields like division, grade, "
    "worktype, reason_for_hiring, hiring_type and location, keep your question short "
    "and do NOT list the choices in words, the app will show them as buttons.\n"
    "- Never use em dashes. Reply ONLY with JSON: "
    '{"say": "<your message>", "slots": {<fields you can fill/confirm>}, "ready": <bool>, "ask": "<field or empty>"}'
)


# ── Deterministic extraction ─────────────────────────────────────────────────
# Speech arrives in lower case ("create a requisition for a data scientist in
# karachi"), and the model sometimes refused to treat that as a job title and
# asked for the "exact title" forever. Read the obvious fields straight from the
# words first; the model fills in the rest.
_COUNT = r"(?:an?|one|two|three|four|five|six|\d+)"
_TITLE_END = r"(?=\s+(?:in|at|for|with|on|under|grade|level|based|who|to|starting|from|reporting)\b|\s*[,.;!?]|\s*$)"
_TITLE_PATTERNS = [
    re.compile(r"\b(?:requisition|req|role|position|opening|vacancy|job|post)\s+(?:for|as|of)\s+(?:" + _COUNT + r"\s+)?(?:new\s+)?(?P<t>[a-z][a-z&/+.\- ]{1,60}?)" + _TITLE_END, re.I),
    re.compile(r"\b(?:need(?:\s+to\s+(?:hire|recruit|bring\s+on))?|looking\s+for|hire|hiring|recruit(?:ing)?)\s+(?:" + _COUNT + r"\s+)?(?:new\s+)?(?P<t>[a-z][a-z&/+.\- ]{1,60}?)" + _TITLE_END, re.I),
    re.compile(r"\b(?:open|create|raise|add)\s+(?:(?:a|an)\s+)?(?:new\s+)?(?P<t>[a-z][a-z&/+.\- ]{1,60}?)\s+(?:role|position|requisition|req|opening)\b", re.I),
]
# Words that sit where a title would but aren't one: "raise a hiring requisition",
# "open another position", "create a new replacement role".
_NOT_TITLE = re.compile(r"^(?:(?:a|an|the|new|another|one more|other|hiring|staff|staffing|vacant|open|urgent|"
                        r"replacement|backfill|headcount|job|jobs)\s*)*(?:requisition|req|role|position|job|someone|"
                        r"somebody|person|people|replacement|backfill|hire|hiring|it|this|that|one|opening|vacancy|"
                        r"headcount|staff)?$", re.I)
_LOCATIONS = ["Islamabad", "Lahore", "Karachi", "Rawalpindi", "Peshawar", "Multan", "Faisalabad", "Quetta"]
_NUM = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6}
# "level two", "grade 3", "l 2" -> L2
_GRADE = re.compile(r"\b(?:(?:grade|level)\s*(one|two|three|four|[1-4])|(l)\s?([1-4]))\b", re.I)
_WORKTYPE_WORDS = re.compile(r"^(?:(?:full|part)[- ]time|contract(?:ual)?|temporary|permanent)\s+", re.I)
# What the role will do: "it will own our payments APIs", "they'll build dashboards",
# "responsible for the billing service".
_BRIEF = re.compile(
    r"\b(?:(?:it|they|he|she|this (?:person|role|hire)|the (?:person|role|hire))\s*(?:will|'ll|would|should|are going to|is going to|needs? to|must)"
    r"|(?:will be |would be )?responsible for|the role (?:is|involves)|the job (?:is|involves))\s+(?P<b>.{8,})", re.I)
_ASKED_BRIEF = re.compile(r"\b(own|deliver|responsib|day[- ]to[- ]day|brief|focus|achieve|work on|"
                          r"what will (?:this|the|they)|what does|what would)\b", re.I)


def _grade(text: str) -> str | None:
    m = _GRADE.search(text or "")
    if not m:
        return None
    n = m.group(1) or m.group(3)
    return f"L{_NUM.get(n.lower(), n)}"


def _squash(v: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (v or "").lower().replace("&", "and"))


def _title_case(t: str) -> str:
    small = {"and", "of", "for", "the", "&"}
    words = [w for w in re.split(r"\s+", t.strip()) if w]
    out = []
    for i, w in enumerate(words):
        if w.isupper() and len(w) <= 4:      # AI, UX, HR, QA, SQL
            out.append(w)
        elif w.lower() in {"ai", "ux", "ui", "hr", "qa", "ml", "bi", "it", "sre", "devops"}:
            out.append("DevOps" if w.lower() == "devops" else w.upper())
        elif i and w.lower() in small:
            out.append(w.lower())
        else:
            out.append(w[:1].upper() + w[1:])
    return " ".join(out)


def extract_fields(text: str) -> dict:
    """Fields stated outright in one message (only what is unambiguous)."""
    t = (text or "").strip()
    low = t.lower()
    out: dict = {}
    for rx in _TITLE_PATTERNS:
        m = rx.search(t)
        if not m:
            continue
        title = re.sub(r"\b(?:role|position|requisition|req|opening)\b", "", m.group("t"), flags=re.I).strip(" -")
        title = _WORKTYPE_WORDS.sub("", title)  # "contract HR business partner" -> the worktype goes elsewhere
        if re.search(r"\b(two|three|four|five|six|\d+)\s", low):
            # "two product managers" names one role, Product Manager, twice.
            words = title.split()
            if len(words[-1]) > 3 and words[-1].lower().endswith("s") and not words[-1].lower().endswith("ss"):
                words[-1] = words[-1][:-1]
            title = " ".join(words)
        # "need to raise a requisition" is not a role called "To Raise A".
        if re.match(r"(?:to|for|some|more)\b", title, re.I) or re.search(r"\b(?:raise|create|open|make|hire|add|get|find)\b", title, re.I):
            continue
        if title and not _NOT_TITLE.match(title) and len(title.split()) <= 6 and title.lower() not in {l.lower() for l in _LOCATIONS}:
            out["job_title"] = _title_case(title)
            break
    for loc in _LOCATIONS:
        if re.search(rf"\b{loc}\b", t, re.I):
            out["location"] = loc
            break
    g = _grade(t)
    if g:
        out["grade"] = g
    # A division named inside the job title ("finance analyst") is not a division.
    rest = re.sub(re.escape(out.get("job_title", "") or "\0"), " ", t, flags=re.I)
    for d in OPTIONS["division"]:
        if _squash(d) in _squash(rest):
            out["division"] = d
            break
    n = re.search(r"\b(two|three|four|five|six|\d+)\s+(?:new\s+)?(?:people|positions|hires|headcount|seats|(?:[a-z]+\s+){0,3}[a-z]+(?:ers|sts|ors|ants|ns|ves))\b", low)
    if n:
        v = n.group(1)
        out["headcount"] = _NUM.get(v) or int(v)
    b = _BRIEF.search(t)
    if b:
        out["jobs_to_be_done"] = b.group("b").strip(" .")
    if re.search(r"\b(part[- ]time)\b", low):
        out["worktype"] = "Part-time"
    elif re.search(r"\b(contract|contractual)\b", low):
        out["worktype"] = "Contract"
    elif re.search(r"\bintern(ship)?\b", low):
        out["worktype"] = "Internship"
    return out


# How people actually name divisions out loud.
_DIVISION_ALIASES = {
    "tech": "Technology", "it": "Technology", "engineering": "Technology", "network": "Technology",
    "software": "Software & Data Analytics", "data": "Software & Data Analytics", "sda": "Software & Data Analytics",
    "analytics": "Software & Data Analytics", "dataanalytics": "Software & Data Analytics",
    "hr": "People & Culture", "people": "People & Culture", "pandc": "People & Culture", "humanresources": "People & Culture",
    "sales": "Commercial", "marketing": "Commercial", "accounts": "Finance",
}


def _division(v: str) -> str | None:
    """'the tech side', 'IT', 'software team' -> the division's real name."""
    words = re.sub(r"\b(the|side|division|team|department|dept|unit|wala|one)\b", " ", v.lower())
    key = _squash(words)
    if not key:
        return None
    for c in OPTIONS["division"]:
        if _squash(c) == key:
            return c
    if key in _DIVISION_ALIASES:
        return _DIVISION_ALIASES[key]
    starts = [c for c in OPTIONS["division"] if _squash(c).startswith(key) and len(key) >= 3]
    return starts[0] if len(starts) == 1 else None


def _canonical(slots: dict) -> dict:
    """Snap free-text values onto the choices the form uses ("software and data
    analytics" -> "Software & Data Analytics", "the tech side" -> "Technology",
    "l2" -> "L2")."""
    for field, choices in OPTIONS.items():
        v = slots.get(field)
        if isinstance(v, str) and v:
            for c in choices:
                if _squash(c) == _squash(v):
                    slots[field] = c
                    break
    if isinstance(slots.get("division"), str) and slots["division"] not in OPTIONS["division"]:
        slots["division"] = _division(slots["division"]) or slots["division"]
    if isinstance(slots.get("grade"), str) and not re.fullmatch(r"L[1-4]( / L[1-4])?|Contractual", slots["grade"]):
        slots["grade"] = _grade(slots["grade"]) or _grade("grade " + slots["grade"]) or slots["grade"]
    if isinstance(slots.get("job_title"), str):
        slots["job_title"] = _WORKTYPE_WORDS.sub("", slots["job_title"]).strip()
        if slots["job_title"].islower():
            slots["job_title"] = _title_case(slots["job_title"])
    return slots


_QUESTIONS = {
    "job_title": "What's the job title?",
    "division": "Which division is this role in?",
    "location": "Which location?",
    "grade": "What grade is this role?",
    "jobs_to_be_done": "In a line, what will this role own?",
}


def _asked_field(alex_said: str) -> str | None:
    """Which field Alex's last message asked for, read from its wording."""
    t = (alex_said or "").lower()
    if "interview" in t and ("email" in t or "panel" in t or "who will interview" in t):
        return "interviewers"
    if "division" in t:
        return "division"
    if "grade" in t or re.search(r"\blevel\b", t):
        return "grade"
    if "location" in t or "which city" in t or re.search(r"\bwhere\b", t):
        return "location"
    if "job title" in t or re.search(r"\btitle\b", t):
        return "job_title"
    if _ASKED_BRIEF.search(t):
        return "jobs_to_be_done"
    return None


# Questions and corrections always go to the model, even when the rules matched.
_NEEDS_MODEL = re.compile(r"\?|\b(actually|change|instead|wrong|not|no|wait|but)\b", re.I)


def requisition_chat(tenant_id: str, messages: list, slots: dict) -> dict:
    slots = dict(slots or {})
    msgs = messages or []
    last_user = next((m.get("content", "") for m in reversed(msgs) if m.get("role") == "user"), "")
    low = last_user.lower()

    is_repl = any(w in low for w in ("replace", "backfill", "left", "resign", "quit", "instead of"))

    stated = extract_fields(last_user)
    if is_repl:
        stated.pop("job_title", None)
    # The answer to "what will this role own?" is the brief, however it's phrased.
    last_alex = next((m.get("content", "") for m in reversed(msgs) if m.get("role") == "assistant"), "")
    if (not slots.get("jobs_to_be_done") and "jobs_to_be_done" not in stated and _ASKED_BRIEF.search(last_alex)
            and len(last_user.split()) >= 3 and not {"job_title", "location", "grade", "division"} & set(stated)):
        stated["jobs_to_be_done"] = last_user.strip().rstrip(".")
    for k, v in stated.items():
        if k == "job_title" and slots.get(k):
            continue  # a later "hire someone for X" shouldn't overwrite the role
        slots[k] = v

    # ── company directory: exact facts about anyone named ──
    people, ambiguous = directory_people(last_user)
    if len(people) == 1:
        p = people[0]
        if is_repl:
            # Replacing this person: their role, and their manager hires.
            slots["job_title"] = p["job_title"] or slots.get("job_title")
            slots["department"] = p["department"] or slots.get("department")
            if p["location"]:
                slots["location"] = p["location"]
            if p.get("manager"):
                slots["hiring_manager"] = p["manager"]["email"]
            slots.setdefault("hiring_type", "backfill")
            slots.setdefault("reason_for_hiring", "Replacement")
            slots["replacement_details"] = f"{p['name']} ({p['email']})"
        elif p.get("is_manager"):
            slots.setdefault("hiring_manager", p["email"])

    # Demo records: only when the directory had nobody (or is unreachable).
    emp = None if people or ambiguous else find_employee(last_user)
    past_jd = None
    if emp:
        mapping = {
            "job_title": emp["current_title"], "department": emp["department"],
            "division": emp["division"], "grade": emp["grade"], "location": emp["location"],
            "hiring_manager": emp["manager"], "requisition_owner": emp["ta_owner"],
            "worktype": emp["worktype"], "jobs_to_be_done": emp["jobs_to_be_done"],
        }
        for k, v in mapping.items():
            if is_repl:
                slots[k] = v            # replacement: trust the file
            else:
                slots.setdefault(k, v)  # otherwise only fill gaps
        if is_repl:
            slots.setdefault("hiring_type", "backfill")
            slots.setdefault("reason_for_hiring", "Replacement")
            slots.setdefault("replacement_details", emp["name"])
        # "pull the old / previous / original JD" → surface it
        if ("jd" in low or "job description" in low or "jd" in low) and any(w in low for w in ("old", "previous", "original", "last", "hired", "pull", "show")):
            past_jd = emp.get("past_jd")

    # ── Rules first: a plain answer to the question just asked needs no model ──
    # "l2", "karachi", "software and data analytics", the role brief, the panel
    # emails or "yes" to the panel read-back are already understood by the rules
    # above (and the panel step below), so the next question is asked from the
    # same fixed wording without a model call.
    asked = _asked_field(last_alex)
    words = last_user.split()
    rules_answered = (
        not people and not ambiguous and not is_repl and not _NEEDS_MODEL.search(last_user)
        and (asked == "interviewers"
             or (asked in stated and (asked == "jobs_to_be_done" or len(words) <= 6))))

    # ── LLM turn ──
    convo = "\n".join(f"{m.get('role')}: {m.get('content')}" for m in msgs[-10:])
    emp_ctx = ""
    if people:
        emp_ctx += "People from the company directory: " + json.dumps([_describe(p) for p in people]) + "\n"
    if ambiguous:
        emp_ctx += "Several people share that name; ask which one: " + json.dumps(ambiguous) + "\n"
    if emp:
        emp_ctx += "Matched employee on file: " + json.dumps({k: emp[k] for k in emp if k != "past_jd"}) + "\n"
    volatile = f"Known fields so far (JSON): {json.dumps(slots)}\n{emp_ctx}Conversation so far:\n{convo}\n"
    parsed: dict = {}
    if not rules_answered:
        try:
            raw = llm.assistant_small(_SYSTEM, volatile, max_tokens=500)
            parsed = extract_json_block(raw) or {}
        except Exception as exc:  # noqa: BLE001
            log.warning("requisition_chat LLM failed: %s", exc)
            parsed = {}

    for k, v in (parsed.get("slots") or {}).items():
        if v not in (None, "", []):
            slots[k] = v
    slots = _canonical(slots)
    say = (parsed.get("say") or "").strip()
    all_required = all(slots.get(f) for f in REQUIRED)
    # A named replacement fills every required field from the record, so draft the
    # JD immediately instead of asking optional follow-ups (headcount defaults to 1).
    repl_ready = bool(emp) and is_repl and all_required
    # Finish as soon as the required fields are in (unless we still have to ask
    # which of several people the user meant). Waiting for the model to also set
    # ready=true left the chat asking optional questions forever.
    ready = all_required and not ambiguous
    ask_field = (parsed.get("ask") or "").strip()
    if repl_ready:
        say = (f"Perfect, I've pulled {emp['name']}'s details from our records and "
               f"filled everything in. Let me draft the job description now.")
        ask_field = ""
    elif ready and not parsed.get("ready"):
        say = "Great, I have everything I need. Let me draft the job description now."
        ask_field = ""
    elif not ambiguous and ask_field and (slots.get(ask_field) or ask_field not in REQUIRED):
        # The model asked again for something we already have, or for an
        # optional field (department, hiring manager…) while a required one is
        # still missing: ask for the next required field instead of looping.
        missing = [f for f in REQUIRED if not slots.get(f)]
        if missing:
            ask_field = missing[0]
            say = "Got it. " + _QUESTIONS[ask_field]

    if not say:
        missing = [f for f in REQUIRED if not slots.get(f)]
        if missing:
            ask_field = missing[0]
            say = "Got it. " + _QUESTIONS.get(missing[0], f"What is {missing[0]}?")
        else:
            say = "Great, I have everything. Let me draft the job description now."
            ready = True

    # ── Interview panel (compulsory) ──
    # Once the core fields are in, we must collect the official emails of the people
    # who will interview candidates for this role, and read them back to confirm.
    # This panel's calendars drive the candidate's scheduling slots later, so the
    # JD is never drafted (ready stays false) until the panel is confirmed.
    if "interview" in last_alex.lower() or "interview" in low:
        new_emails = _emails_in(last_user)
        if new_emails:
            # "also add x@y" / "include z@y" extends the panel; anything else (a
            # first list, or a correction like "no, make it x@y") replaces it.
            add_more = any(w in low for w in ("also", "add ", "include", "as well", " plus ", "another"))
            existing = [e for e in (slots.get("interviewers") or []) if isinstance(e, str)]
            slots["interviewers"] = list(dict.fromkeys(
                (existing + new_emails) if add_more else new_emails))
            slots["interviewers_confirmed"] = False
    panel = [e for e in (slots.get("interviewers") or []) if isinstance(e, str)]
    confirmed_panel = bool(slots.get("interviewers_confirmed"))
    just_confirmed = False
    if (panel and not confirmed_panel and not _emails_in(last_user)
            and _AFFIRM.search(low) and "interview" in last_alex.lower()):
        slots["interviewers_confirmed"] = confirmed_panel = just_confirmed = True

    others_in = all(slots.get(f) for f in REQUIRED) and not ambiguous
    if others_in and not panel:
        ready, ask_field = False, "interviewers"
        say = ("One last thing before I draft the job description: who will interview "
               "candidates for this role? Please share the official email addresses of "
               "the interviewers, separated by commas.")
    elif others_in and panel and not confirmed_panel:
        ready, ask_field = False, "interviewers"
        say = (f"Thanks. I have the interview panel as: {', '.join(panel)}. Is that "
               "correct? Reply 'yes' to confirm, send the corrected list of emails, or "
               "say 'also add …' to include someone else.")
    elif others_in and panel and confirmed_panel:
        ready = True
        if just_confirmed:
            say = ("Perfect, the interview panel is confirmed. Let me draft the job "
                   "description now.")
            ask_field = ""

    # Offer clickable choices for fields that have a fixed option set.
    ask = None
    if not ready and ask_field and OPTIONS.get(ask_field):
        ask = {"field": ask_field, "options": OPTIONS[ask_field]}

    # When we matched someone this turn, surface exactly what we pulled on file so
    # the user can see it in the conversation.
    pulled = None
    if people:
        d = _describe(people[0])
        pulled = {
            "name": d["name"], "email": d["email"], "current_title": d["job_title"],
            "department": d["department"], "location": d["location"], "level": d["level"],
            "manager": d["reports_to"], "hod": d["hod"], "source": "Company directory",
        }
    elif emp:
        pulled = {
            "name": emp["name"], "current_title": emp["current_title"],
            "department": emp["department"], "division": emp["division"],
            "grade": emp["grade"], "location": emp["location"],
            "manager": emp["manager"], "worktype": emp["worktype"],
            "jobs_to_be_done": emp["jobs_to_be_done"],
        }

    return {"say": say, "slots": slots, "ready": ready, "past_jd": past_jd, "pulled": pulled, "ask": ask}


_JD_TEXT = {"type": "string"}
_JD_LIST = {"type": "array", "items": {"type": "string"}}
# Only the sections that change come back (all optional), so an edit costs the
# changed text, not a full rewrite of the JD.
JD_PATCH_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {"title": _JD_TEXT, "grade": _JD_TEXT, "location": _JD_TEXT, "tagline": _JD_TEXT,
                   "intro": _JD_LIST, "what_you_own": _JD_LIST, "success_looks_like": _JD_LIST,
                   "strong_fit_if": _JD_LIST, "why_jazz": _JD_TEXT, "apply_by": _JD_TEXT},
}


def edit_jd(tenant_id: str, requisition_id: str, instruction: str) -> dict:
    req = ta.get_requisition(tenant_id, requisition_id)
    if not req:
        raise ValueError("Requisition not found")
    jd = req.get("jd") or {}
    prefix = (
        "You edit a JazzWorld job description. Apply the user's requested change. "
        "Return a JSON object containing ONLY the sections you changed, each with its "
        "complete new value; leave out every section you did not change. Sections: "
        "title, grade, location, tagline, intro (array), what_you_own (array), "
        "success_looks_like (array), strong_fit_if (array), why_jazz, apply_by. "
        "A change that touches several sections (e.g. 'make it more senior') returns "
        "each of them. Never use em dashes. Reply with JSON only."
    )
    volatile = f"Current JD JSON:\n{json.dumps(jd)}\n\nRequested change: {instruction}\n"
    try:
        parsed = extract_json_block(llm.large(prefix, volatile, max_tokens=2500, schema=JD_PATCH_SCHEMA)) or {}
    except Exception as exc:  # noqa: BLE001
        log.warning("edit_jd LLM failed: %s", exc)
        parsed = {}
    changed = {k: v for k, v in parsed.items() if k in JD_PATCH_SCHEMA["properties"] and v not in (None, "", [])}
    if changed:
        merged = {**jd, **changed}
        merged.setdefault("company", "JazzWorld")
        req["jd"] = merged
        db.put(config.T_REQUISITIONS, to_dynamo(req))
    return req
