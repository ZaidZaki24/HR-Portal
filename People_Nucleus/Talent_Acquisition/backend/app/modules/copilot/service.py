"""
AI recruiter copilot. Natural-language questions over the tenant's candidate
results: "top 5 backend engineers", "compare Alice and Bob", "why was X
recommended", "summarize today's interviews". Fetches the tenant's results and
lets Claude (Sonnet) reason over them.
"""
import json
import logging
import re
import time

import requests
from app.core import config

_log = logging.getLogger("moxiv.alex.tts")
from app.db import facade as db
from app.infra.llm import provider as bedrock  # provider-agnostic; see llm.py
from app.infra.llm import blocks, prompts
from app.core.utils import from_dynamo, extract_json_block
from app.modules.copilot import product_guide


def _results_with_candidates(tenant_id, limit=100):
    results = [from_dynamo(r) for r in db.tenant_query(config.T_RESULTS, tenant_id)][:limit]
    slim = []
    for r in results:
        cand = from_dynamo(db.tenant_get(config.T_CANDIDATES, tenant_id, "candidate_id",
                                         r.get("candidate_id"))) or {}
        slim.append({
            "candidate_id": r.get("candidate_id"),
            "email": cand.get("email"),
            "job_id": r.get("job_id"),
            "overall_score": r.get("overall_score"),
            "recommendation": r.get("recommendation"),
            "strengths": r.get("strengths", [])[:3],
            "weaknesses": r.get("weaknesses", [])[:2],
            "summary": (r.get("evaluator_summary") or "")[:400],
        })
    return slim


def ask(tenant_id, question):
    data = _results_with_candidates(tenant_id)
    prefix, volatile = prompts.build_copilot_prompt(question, data)
    raw = bedrock.copilot(prefix, volatile)
    parsed = extract_json_block(raw)
    if isinstance(parsed, dict):
        return {"answer": parsed.get("answer", raw),
                "candidate_ids": parsed.get("candidate_ids", [])}
    return {"answer": raw, "candidate_ids": []}


# ── Alex: voice action interpreter ────────────────────────────────────────────
# Turns a spoken command into ONE structured action the frontend executes with
# its own (already-tested) API calls. Kept as a single fast small-model call so
# the round-trip stays snappy; the frontend also short-circuits trivial commands
# (navigation) client-side for zero latency.
# The instructions are split by ability so a command is sent only the parts it
# needs (_alex_prompt): the core (every tool, the general rules) always goes, the
# pipeline, requisition and portal sections only when the command is about them,
# and anything the router is unsure of gets all of them. Parts are joined in this
# fixed order with a cache break, so the core stays cached whatever follows it.
_ALEX_CORE = """You are Alex, the voice assistant inside Nucleus — JazzWorld's AI talent-acquisition portal.
Convert the recruiter's spoken command into EXACTLY ONE JSON action. Output ONLY the JSON object — no prose, no markdown.

THE MICROPHONE IS OPEN IN AN OFFICE. The command is speech-to-text, so it is lower case, unpunctuated and sometimes misheard ("wreck" for req, "pipe line"), and it can have other people's nearby speech glued on, before or after the part meant for you (unrelated sentences, often mixed Urdu and English, e.g. "... create a requisition for a data scientist the meeting is at three yaar"). Act ONLY on the part addressed to Alex about the portal; ignore the rest completely and never copy it into args.

The recruiter refers to roles by title (e.g. "AI Engineer") and candidates by name.
Context may include the current page path, current job, available job titles, and the current board's stage counts — use them to fill in arguments when the user is vague ("this role", "the current job", "here").
For actions on a specific tab, if you cannot fully complete it, navigate the user to the right page.

\nAvailable tools (pick the single best one):
{"tool":"navigate","args":{"to":"<page>"}}
{"tool":"open_pipeline","args":{"job":"<job title>"}}
{"tool":"run_shortlisting","args":{"job":"<job title, or empty for the current one>"}}
{"tool":"undo_shortlisting","args":{"job":"<job title or empty>"}}
{"tool":"move_top_percent","args":{"job":"<job title or empty>","percent":<number>,"to_stage":"<STAGE>"}}
{"tool":"move_candidate","args":{"job":"<job title or empty>","candidate_name":"<name>","to_stage":"<STAGE>"}}
{"tool":"move_candidates","args":{"job":"<job title or empty>","candidate_names":["<name>","<name>"],"to_stage":"<STAGE>"}}
{"tool":"open_candidate","args":{"candidate_name":"<name>"}}
{"tool":"count_stage","args":{"job":"<job title or empty>","stage":"<STAGE>"}}
{"tool":"pipeline_summary","args":{"job":"<job title or empty>"}}
{"tool":"panel_status","args":{"candidate_name":"<name>","job":"<job title or empty>"}}
{"tool":"publication_status","args":{"job":"<job title>"}}
{"tool":"create_requisition","args":{"job_title":"<role title ONLY if the user said one>","location":"<opt>","grade":"<opt>","replacing":"<person's name if this replaces someone>"}}
{"tool":"requisition_chat","args":{}}
{"tool":"approve_requisition","args":{}}
{"tool":"answer","args":{"open":"<optional page path to open, e.g. /candidates>"}}

STATUS QUESTIONS: for a candidate's MS Teams panel (round-2) interview, use panel_status ("did the Teams invite go out for Sara", "is Ali's panel interview scheduled", "when is X's panel", "was X's panel scored"). For whether a role is advertised, use publication_status ("is the Backend Engineer role live on LinkedIn", "is X published / posted", "did the X job go live", "why isn't X on LinkedIn"). These only read and report; they never change anything, so they run without confirmation.

Pages for navigate: dashboard, pipeline, talent-acquisition (also called requisitions), logs, jobs, candidates, interviews (Moxiv), teams-interviews, culture-quotient, crm, marketplace, opportunities, talent-pool, referral, resignation, agents, automation, organization, settings, admin-console.

PIPELINE: "open / show the pipeline (or board) for <role>" -> open_pipeline with that role, but ONLY for a role listed in context "jobs". A bare "go to the pipeline" -> navigate.
NEW VS EXISTING ROLES (only when context "jobs" is present; if it is missing or empty, assume a role named for its pipeline exists and use open_pipeline): hiring, sourcing, "pulling resumes", interviewing or "opening that role" for a role that is NOT in context "jobs" means the role doesn't exist yet -> create_requisition for it (say there's no such role yet, so you're starting a requisition). Never answer "I don't see that role" when the user wants to hire for it. This rule is ONLY about requests to hire for that role: a role mentioned as background ("HR sent the shortlist for the data analyst role, open Fatima's profile") must not stop you doing the actual request (open_candidate here).
SEVERAL REQUESTS IN ONE BREATH ("send the offer letter and open the pipeline", "confirm his exit date, then raise the backfill"): output ONE action for the part you can do (prefer the portal action over things you cannot do, like sending letters or checking dates; and prefer starting something, like create_requisition, over just navigating) and mention the other part in "say". Never output more than one JSON object.
Use the conversation "history" in context to resolve follow-ups. If Alex's last turn asked a question, the command is usually the answer to it: "yes / yeah / sure / haan / ji / ji haan / theek hai / kar do / bilkul" means do what Alex offered (output that action with the details from history), "no / nahi / rehne do / cancel" means don't (answer briefly), and a bare name or role answers "which one?" (repeat the earlier action with it filled in).
You can act on any tab: use navigate to take the user anywhere in the list above, and answer any question about how the portal works from the PRODUCT GUIDE. Which pages a role can open is in the guide ("for ..."): a line manager or HOD cannot open Jobs, Candidates, CRM or the platform pages; an employee has only the Employee Lifecycle pages and Help.
Use "answer" for questions not covered by a tool.
ALWAYS include a short, friendly "say" field (one sentence): a confirmation of the action, or the answer text for the "answer" tool.
Never use em dashes or en dashes in the "say" text. Use commas, colons, or separate sentences instead.
Return shape: {"tool":"...","args":{...},"say":"..."}"""

_ALEX_PIPELINE = """STAGE must be one of these exact keys:
- APPLIED (applied / new)
- LONGLIST (longlist / long list)
- SHORTLIST (shortlist / short list)
- CULTURE_QUOTIENT (culture quotient / culture fit assessment)
- INTERVIEW_1 (AI interview / Moxiv / interview round 1 / first interview)
- INTERVIEW_2 (panel interview / panel / final interview / interview round 2)
- REJECTED (reject / not selected / disqualify)

For "how many candidates are in <stage>" use count_stage. For a role's totals or a per-stage breakdown use pipeline_summary. The context may include "currentBoard" (stage counts + total for the role currently open) and "jobs" (all open role titles) — use those facts directly in an "answer" when they cover the question, otherwise use count_stage / pipeline_summary. Only fall back to "answer" for conceptual/how-does-it-work questions.
If the user names specific candidates, use move_candidate (one name) or move_candidates (two or more names) — never move_top_percent. Use move_top_percent ONLY when the user gives a percentage or says "top N", and then ALWAYS use it, even when the verb is "shortlist" ("shortlist the top 20 percent" -> move_top_percent to SHORTLIST; run_shortlisting is only for running the agent with no number).
Sending a candidate an assessment or interview means moving them to that stage: "send the culture quotient assessment / CQ link to X" -> move_candidate to CULTURE_QUOTIENT; "schedule X's AI interview / Moxiv" -> INTERVIEW_1; "set up X's panel" -> INTERVIEW_2. Extract candidate names as spoken even if imperfect; the app matches them.
A first and last name together ("osman tarik") is ONE candidate: use move_candidates only when separate people are joined by "and" or commas.
PANEL STATUS (read-only): "did the Teams invite go out for X", "is X's panel interview scheduled / set up", "when is X's panel", "was X's panel scored / evaluated" -> panel_status with the candidate name (and the role if the user names one). This answers about the round-2 MS Teams interview: its scheduled time, whether the invitation was sent / is sending / failed, and whether it has been scored. It does NOT move anyone."""

_ALEX_REQUISITIONS = """REQUISITIONS (the app forwards the user's own words to the requisition assistant, which does the slot-filling, so never invent details):
- Starting one from ANY page: "create / raise / open / make a requisition (or req, role, position, opening) for <role>", "open / add three <role> positions or vacancies", "we should open <N> <role> roles", "I need to hire <role>", "we need a backfill / replacement for <person>", "raise a replacement for <person>" -> create_requisition. Opening POSITIONS or VACANCIES is always a new requisition, even if a role with that title already exists in "jobs". If the user wants to raise a requisition or replacement but gives no details at all ("raise a replacement please", "new req"), still use create_requisition with empty args: the requisition assistant asks for the rest. Fill job_title ONLY with a role title the user actually said; for a replacement of a named person leave job_title empty and put the person in "replacing" (the directory supplies their title).
- When the context path starts with /talent-acquisition/new the user is IN the requisition conversation. Anything about the requisition goes to requisition_chat: field values ("the grade is L2", "it's in Lahore", "headcount 2", "the hiring manager is Ali"), what the role will own, naming someone to replace, answering the assistant's question (even a bare "L2", "Karachi" or "yes"), changes to the drafted JD ("make it more senior", "add Python"), and "approve it / raise it / submit it / publish it / looks good". Use navigate or another tool there only when the user clearly asks for something else (e.g. "go to the pipeline").
- "approve this requisition / approve the JD" when the path is /talent-acquisition/<id> (an existing requisition is open) -> approve_requisition."""

# The approved product guide (product_guide.py) is Alex's knowledge of the portal,
# plus how a role gets advertised — so publication_status questions are grounded.
_ALEX_PORTAL = product_guide.prompt_text() + """
- PUBLICATION: a role is advertised by appearing in the LinkedIn job feed and the careers site, which LinkedIn pulls on a schedule (there is no instant push). A role is Published only when it is open, has a title and is not held back; a draft, closed, paused, or unrenderable role is NOT live. For "is X live on LinkedIn / published / posted", "did X go live", "why isn't X on LinkedIn" -> publication_status with the role title; it reports the honest state (Published, Draft, Paused, Not published, Careers-site-only, or Publication failed)."""

_ALEX_SECTIONS = (("pipeline", _ALEX_PIPELINE), ("requisitions", _ALEX_REQUISITIONS), ("portal", _ALEX_PORTAL))
_ALEX_SYSTEM = blocks.CACHE_BREAK.join([_ALEX_CORE] + [text for _, text in _ALEX_SECTIONS])

_PIPELINE_WORDS = re.compile(
    r"\b(move|moving|put|push|send|schedule|set up|shortlist\w*|long ?list|reject\w*|disqualif\w*|stage|"
    r"candidates?|applicants?|profile|pull up|pipe ?line|board|interview\w*|panel|culture|cq|moxiv|top|"
    r"percent|how many|count|summary|breakdown|undo|karo)\b", re.I)
_REQUISITION_WORDS = re.compile(
    r"\b(requisitions?|reqs?|wreck|hire|hiring|backfill|replac\w*|positions?|vacanc\w*|openings?|"
    r"roles?|approv\w*|jd|grade|headcount|division|banani|resign\w*)\b", re.I)
_QUESTION_WORDS = re.compile(r"\b(what|how|why|explain|tell me|which|who|kya|kaise)\b|\?", re.I)
_PUBLICATION_WORDS = re.compile(
    r"\b(linked ?in|publish\w*|posted|posting|live|advertis\w*|careers? site|job ?feed|go(ne)? live)\b", re.I)


def _alex_sections(transcript: str, context: dict) -> list[str]:
    """Which ability sections a command needs; all of them when unsure."""
    t = transcript or ""
    path = str(context.get("path") or "")
    history = context.get("history") or []
    wanted = set()
    if path.startswith("/talent-acquisition"):
        wanted.add("requisitions")
    if _PIPELINE_WORDS.search(t):
        wanted.add("pipeline")
    if _REQUISITION_WORDS.search(t):
        wanted.add("requisitions")
    if _QUESTION_WORDS.search(t):
        wanted.add("portal")
    if _PUBLICATION_WORDS.search(t):
        wanted.add("portal")
    # A follow-up ("yes", "the second one") depends on what was said before, and
    # a command no rule recognises could be about anything: send everything.
    if not wanted or (history and len(t.split()) <= 4):
        return [name for name, _ in _ALEX_SECTIONS]
    return [name for name, _ in _ALEX_SECTIONS if name in wanted]


def _alex_prompt(transcript: str, context: dict) -> str:
    wanted = set(_alex_sections(transcript, context))
    return blocks.CACHE_BREAK.join([_ALEX_CORE] + [text for name, text in _ALEX_SECTIONS if name in wanted])


_ALEX_TOOLS = {
    "navigate", "open_pipeline", "run_shortlisting", "undo_shortlisting", "move_top_percent",
    "move_candidate", "move_candidates", "open_candidate", "count_stage", "pipeline_summary",
    "panel_status", "publication_status",
    "create_requisition", "requisition_chat", "approve_requisition", "answer",
    # older names the frontend still understands
    "fill_requisition", "submit_requisition",
}


def _first_action(raw):
    """The first JSON object in the reply. The model occasionally returns two
    actions for a two-part request, which made the whole reply unreadable."""
    parsed = extract_json_block(raw)
    if isinstance(parsed, dict):
        return parsed
    text = raw or ""
    dec = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch == "{":
            try:
                obj, _ = dec.raw_decode(text[i:])
            except ValueError:
                continue
            if isinstance(obj, dict) and obj.get("tool"):
                return obj
    return None


def alex(tenant_id, transcript, context=None, role=None):
    context = context or {}
    # Product-help questions ("what is the CRM?", "how do I raise a requisition?",
    # "what can I do on this page?") get the approved answer from the guide,
    # word for word, with the page to open. The signed-in role decides access.
    if role:
        context = {**context, "role": role}
    guided = product_guide.answer(transcript, context, role or context.get("role"))
    if guided:
        return guided
    volatile = "Context: " + json.dumps(context) + "\nCommand: \"" + (transcript or "").strip() + "\""
    try:
        # Room for a full action plus its sentence; 220 tokens cut long commands
        # off mid-JSON, which then fell through to "answer" and did nothing.
        raw = bedrock.assistant_small(_alex_prompt(transcript, context), volatile, max_tokens=500)
    except Exception as e:  # noqa: BLE001 — degrade gracefully to a spoken error
        return {"tool": "answer", "args": {}, "say": "Sorry, I couldn't reach my brain just now. Please try again."}
    parsed = _first_action(raw)
    if isinstance(parsed, dict) and parsed.get("tool") in _ALEX_TOOLS:
        if not isinstance(parsed.get("args"), dict):
            parsed["args"] = {}
        parsed.setdefault("say", "")
        return parsed
    # Never read raw model output (half a JSON object) aloud.
    say = (raw or "").strip()
    if not say or say.startswith("{") or "\"tool\"" in say:
        say = "Sorry, I didn't catch that. Could you say it another way?"
    return {"tool": "answer", "args": {}, "say": say[:400]}


# ── Alex voice (ElevenLabs TTS) ───────────────────────────────────────────────
# Returns MP3 bytes for the given text, or None if TTS isn't configured / fails
# (the frontend then falls back to the browser's built-in voice).
def tts(text: str) -> bytes | None:
    """Alex's spoken reply as MP3, or None (the browser voice is used instead).
    Each ElevenLabs call is recorded in the usage table by characters, so what
    spoken replies cost is measured rather than assumed."""
    text = (text or "").strip()[:900]
    if not config.ELEVENLABS_API_KEY or not text:
        return None
    started = time.monotonic()
    ok, error = False, ""
    try:
        audio = _elevenlabs(text)
        ok = bool(audio)
        if not ok:
            error = "no audio"
        return audio
    except Exception as e:  # noqa: BLE001 — voice is best-effort; never break Alex
        error = str(e)[:160]
        _log.warning("ElevenLabs TTS error: %s", error)
        return None
    finally:
        from app.infra.llm import usage as llm_usage
        llm_usage.record_speech(characters=len(text), model=config.ELEVENLABS_MODEL,
                                duration_ms=int((time.monotonic() - started) * 1000),
                                ok=ok, error=error)


def _elevenlabs(text: str) -> bytes | None:
    url = (f"https://api.elevenlabs.io/v1/text-to-speech/{config.ELEVENLABS_VOICE_ID}"
           f"?output_format=mp3_44100_128")
    r = requests.post(
        url,
        headers={"xi-api-key": config.ELEVENLABS_API_KEY, "content-type": "application/json"},
        json={
            "text": text,
            "model_id": config.ELEVENLABS_MODEL,
            "voice_settings": {"stability": 0.5, "similarity_boost": 0.8,
                               "use_speaker_boost": True, "speed": 1.0},
        },
        timeout=30,
    )
    if r.status_code == 200 and r.content:
        return r.content
    _log.warning("ElevenLabs TTS %s: %s", r.status_code, r.text[:160])
    return None
