const express = require("express");
const router = express.Router();
const prisma = require("../db");
const nucleusContext = require("../nucleusContext");
const { hrbpFor } = require("../hrbp");
const ai = require("../services/interviewAI");
const sentimentModel = require("../services/sentiment");
const { DEEPDIVE } = require("../taxonomy");
const { MAX_QUESTIONS_PER_TOPIC } = ai;
const { TOPICS, TOPIC_KEYS, DEEPDIVE_TOPIC_KEYS, topic, buildProgress, nextOpenTopic, creditAnswered } = require("../topics");
const { toJson, fromJson } = require("../jsonField");
const { transcribeAudio, transcribeInLanguage } = require("../services/groq");
const { language: languageOf, resolveLanguage, anchorFor, enabledLanguages, fixBrandsFor } = require("../languages");
const { fixBrandNames, isPromptEcho } = require("../vocabulary");
const { nameFromEmail } = require("../access");
const { OFF_TOPIC_TAG, MAX_OFF_TOPIC_STREAK, isGibberish, pendingQuestion, redirectLine, GIVE_UP_LINE } = require("../offTopic");
const tokens = require("../tokens");
const { consoleOrigin, GENERIC_ERROR, MAX_ANSWER_CHARS } = require("../security");
const insightJobs = require("../insights/jobs");
const { recordDisclosure } = require("../incidents");
const { disclosureTerms, mentionsDisclosure: textMentionsDisclosure } = require("../disclosure");
const { publicConfig, employeeFrom, requireEmployee, sendAuthError } = require("../entraAuth");

/* Who may touch an interview: /start hands out a token for that one interview, and
   every call on /:sessionId/... must carry it. A session id alone (in a log, a
   screenshot) is not enough to read the summary or add answers. */
const INTERVIEW_TOKEN_TTL_MS = 3 * 60 * 60 * 1000;
router.param("sessionId", (req, res, next, sessionId) => {
  const session = tokens.read("interview", tokens.bearer(req));
  if (!session || session.sid !== sessionId) {
    return res.status(401).json({ error: "this interview's session has expired or belongs to someone else" });
  }
  next();
});

// One completed interview per person; ended-early and timed-out ones can be redone.
function completedInterviewOf(oid) {
  return prisma.interview.findFirst({
    where: { employeeOid: oid, status: "completed" },
    orderBy: { completedAt: "desc" },
    select: { completedAt: true }
  });
}

// coverage = how many questions have been asked per interview topic
const EMPTY_COVERAGE = TOPIC_KEYS.reduce((acc, k) => ({ ...acc, [k]: 0 }), {});

// Hard ceiling on questions answered: 10, or 13 when an incident has to be documented
// (up to three questions for it). Questions ask about one or two related topics in
// about 30 words; one-topic questions (Nov 2026, briefly with a ceiling of 12 and 18)
// stretched interviews to 17 questions, and 60-70 word chained ones confused people.
const MAX_EMPLOYEE_TURNS = 10;
const MAX_FLAGGED_TURNS = 13;

// Tags on Jazzmin's closing line. /complete reads the last one to tell an
// interview she closed out from one the employee left.
const WRAP_UP_TAG = "wrap_up";
const GAVE_UP_TAG = "gave_up";

// Status while /complete runs. Only one call can claim it.
const FINALIZING = "finalizing";

/* The consent gate (Phase 2): once the topics are done, and before the closing
   line, Jazzmin asks two fixed questions. The answers become ConsentNotes; only a
   note the employee then approves on the last screen is ever shown outside HR. */
const CONSENT = [
  { audience: "manager", tag: "consent_manager" },
  { audience: "leadership", tag: "consent_leadership" }
];
const CONSENT_TAGS = CONSENT.map(c => c.tag);
const consentStep = tag => CONSENT.findIndex(c => c.tag === tag);
function consentQuestion(audience, lang) {
  if (lang !== "en") {
    const L = languageOf(lang);
    return audience === "manager" ? L.consentManager : L.consentLeadership;
  }
  return audience === "manager"
    ? "Before we finish, is there anything you want your manager to hear directly? Only the words you approve will be passed on."
    : "And is there anything you'd like JazzWorld's leadership to hear?";
}

/* Only used when the interviewer model is unavailable, so an incident is never
   missed just because the AI call failed. Deliberately narrow: words like
   "conflict" or "fight" are left to the model, which can tell a disagreement
   over the roadmap from misconduct. */
const INCIDENT_FALLBACK =
  /\b(harass\w*|sexual(ly)?|assault\w*|abus(e|ed|ive)|bull(y|ied|ying)|discriminat\w*|racis[mt]|threaten\w*|touch(ed|ing)? me|retaliat\w*)\b/i;

const INCIDENT_LABELS = {
  harassment: "Harassment",
  sexual_misconduct: "Sexual misconduct",
  violence_or_threats: "Violence or threats",
  bullying: "Bullying",
  discrimination: "Discrimination",
  retaliation: "Retaliation",
  safety_or_ethics: "Safety or ethics",
  other: "Incident"
};

/** The flag reason HR sees, or null when the answer describes no incident. */
function detectIncident(turn, text, lang = "en") {
  if (!turn) return null;
  if (turn.aiFailed) {
    const words = lang === "en" ? INCIDENT_FALLBACK : languageOf(lang).incidentWords;
    return words.test(text) ? "Possible incident (keyword match, AI unavailable)" : null;
  }
  if (!turn.incident) return null;
  const label = INCIDENT_LABELS[turn.incident.type] || "Incident";
  const summary = String(turn.incident.summary || "").trim();
  return summary ? `${label}: ${summary}` : label;
}

const incidentWordsFor = lang => (lang === "en" ? INCIDENT_FALLBACK : languageOf(lang).incidentWords);
const mentionsDisclosure = (text, terms, lang) => textMentionsDisclosure(text, terms, incidentWordsFor(lang));
/* Jazzmin's own questions give the disclosure away with words an employee wouldn't
   use about it ("the incident", "what happened to you"), so they get an extra check. */
const REPLY_INCIDENT_WORDS = /\b(incident|disclosure|misconduct|what happened to you|harass\w*|assault\w*)\b/i;
const replyMentionsDisclosure = (reply, terms, lang) => REPLY_INCIDENT_WORDS.test(reply) || mentionsDisclosure(reply, terms, lang);

class StaleTurnError extends Error {}

/* Writes one turn atomically. The answer is only stored together with the reply
   to it, so a failed AI call leaves nothing behind for a retry to duplicate. The
   row lock plus the latest-question check make two overlapping answers to the
   same question resolve to one winner; the other gets StaleTurnError. */
async function commitTurn(sessionId, lastAiId, write) {
  return prisma.$transaction(
    async tx => {
      const [row] = await tx.$queryRaw`SELECT status FROM "Interview" WHERE id = ${sessionId} FOR UPDATE`;
      const latest = await tx.message.findFirst({
        where: { interviewId: sessionId, role: "ai" },
        orderBy: { createdAt: "desc" },
        select: { id: true }
      });
      if (!row || row.status !== "in_progress" || (latest ? latest.id : null) !== lastAiId) throw new StaleTurnError();
      return write(tx);
    },
    { timeout: 15000 }
  );
}

/* Where the interview actually is: Jazzmin's latest question. Sent back with a
   409 when an answer arrives for a question she has already moved past, so the
   client picks up from here instead of the answer being stored twice. */
async function currentState(sessionId) {
  const interview = await prisma.interview.findUnique({ where: { id: sessionId } });
  if (!interview || interview.status !== "in_progress") return null;
  const lastAi = await prisma.message.findFirst({
    where: { interviewId: sessionId, role: "ai" },
    orderBy: { createdAt: "desc" }
  });
  if (!lastAi) return null;
  const t = topic(lastAi.categoryTag);
  const ended = lastAi.categoryTag === WRAP_UP_TAG || lastAi.categoryTag === GAVE_UP_TAG;
  return {
    questionId: lastAi.id,
    nextQuestion: lastAi.text,
    topicLabel: t ? t.label : ended ? "Wrapping up" : "Interview",
    topicKey: t ? t.key : "closing",
    quickReplies: [],
    sentimentTag: null,
    progress: buildProgress(safeCoverage(interview.coverage)),
    done: ended
  };
}

async function conflict(res, sessionId) {
  const current = await currentState(sessionId);
  res.status(409).json({ error: current ? "this question was already answered" : "this interview has already ended", current });
}

// The opening question is served statically (NOT an AI call) so the landing page never
// blocks on the AI provider. The first Groq call happens on the employee's first answer.
const OPENING_TOPIC = TOPICS[0];

// Whole years between a hire date and today, or null when it can't be worked out.
// Used to derive tenure from the employee's HR record instead of asking them.
function yearsSince(date) {
  if (!date) return null;
  const ms = Date.now() - new Date(date).getTime();
  if (!(ms > 0)) return null;
  const years = Math.floor(ms / (365.25 * 24 * 60 * 60 * 1000));
  return years >= 0 && years <= 60 ? years : null;
}

// Whole months between a hire date and today, or null. Lets the confirm screen show
// real months for someone under a year instead of "0 years".
function monthsSince(date) {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d.getTime())) return null;
  const now = new Date();
  let months = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
  if (now.getDate() < d.getDate()) months -= 1;
  return months >= 0 && months <= 720 ? months : null;
}

function formatTenure(tenureStr) {
  const num = parseFloat(tenureStr);
  if (isNaN(num)) return `${tenureStr} years`; // Fallback for invalid input
  
  const years = Math.floor(num);
  const months = Math.round((num - years) * 12);
  
  let parts = [];
  if (years > 0) parts.push(`${years} ${years === 1 ? 'year' : 'years'}`);
  if (months > 0) parts.push(`${months} ${months === 1 ? 'month' : 'months'}`);
  
  return parts.join(' and ') || 'less than a month';
}

// HR gives us whole months, so the closing line can say "3 months" for someone
// under a year instead of "less than a month". The tenure formatters (English,
// Urdu and Turkish, all number-word aware) take a fractional-year number and
// split it into years + months, so fold total months back into that form
// (floor years + remainder/12). The stored employeeTenure stays years-only for
// the admin/insights displays that read it raw; this is computed only here.
function closingTenureOf(interview) {
  const hr = fromJson(interview.hrContext, null);
  const m = hr && Number.isInteger(hr.tenure_months) ? hr.tenure_months : null;
  if (m !== null && m >= 0) {
    if (m < 1) return "0"; // 0 months → the "less than a month" fallback
    return String(Math.floor(m / 12) + (m % 12) / 12);
  }
  return interview.employeeTenure; // no HR months: fall back to years-only
}

const getClosingLine = (tenure, lang = "en") => {
  if (lang !== "en") {
    const L = languageOf(lang);
    return L.closing(tenure ? L.tenure(tenure) : null);
  }
  return tenure
    ? `That's everything I wanted to ask. Thank you for being so open about all of it, and thank you for spending ${formatTenure(tenure)} with JazzWorld. We wish you the best of luck in your future endeavors.`
    : "That's everything I wanted to ask. Thank you for being so open about all of it.";
};

// Jazzmin's fixed lines for re-asking an off-topic answer, in the interview's language.
const redirectFor = (streak, lang) => {
  if (lang === "en") return redirectLine(streak);
  const lines = languageOf(lang).redirects;
  return lines[Math.min(streak, lines.length - 1)];
};
const giveUpFor = lang => (lang === "en" ? GIVE_UP_LINE : languageOf(lang).giveUp);

/* Whisper, given silence, tends to "hear" its prompt. For another language the
   prompt is a sample sentence, so an answer that is only part of it is nothing heard. */
const squash = t => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
function echoesPrompt(text, prompt) {
  const t = squash(text);
  return !t || squash(prompt).includes(t);
}

function safeCoverage(c) {
  const parsed = fromJson(c, null);
  return parsed ? { ...EMPTY_COVERAGE, ...parsed } : { ...EMPTY_COVERAGE };
}

// ---- Audio transcription via Groq Whisper -------------------------------
router.post(
  "/transcribe",
  // checked before the upload is read, so nobody else can spend our Whisper quota
  requireEmployee,
  express.raw({ type: ["audio/*", "application/octet-stream"], limit: "25mb" }),
  async (req, res) => {
    try {
      const mimeType = (req.headers["content-type"] || "audio/webm").split(";")[0].trim();
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
      if (!buffer || buffer.length === 0) {
        return res.status(400).json({ error: "No audio data received" });
      }
      const ext = mimeType.includes("ogg") ? "ogg" : mimeType.includes("wav") ? "wav" : mimeType.includes("mp4") ? "mp4" : "webm";
      const lang = resolveLanguage(req.query.lang);
      if (lang !== "en") {
        const L = languageOf(lang);
        const heard = await transcribeInLanguage(buffer, `candidate_audio.${ext}`, mimeType, lang, L.whisperPrompt);
        const fixed = fixBrandNames(fixBrandsFor(heard, lang));
        return res.json({ text: echoesPrompt(fixed, L.whisperPrompt) ? "" : fixed });
      }
      const text = await transcribeAudio(buffer, `candidate_audio.${ext}`, mimeType);
      const fixed = fixBrandNames(text);
      // empty text = "didn't catch that" in the app, which asks them to try again
      res.json({ text: isPromptEcho(fixed) ? "" : fixed });
    } catch (err) {
      console.error("Transcription error:", err);
      res.status(500).json({ error: "Failed to transcribe audio" });
    }
  }
);

// Languages the welcome screen offers. Just English unless INTERVIEW_LANGUAGES adds more.
router.get("/languages", (req, res) => res.json({ languages: enabledLanguages() }));

// Public: how the welcome screen signs employees in (null = sign-in is off).
router.get("/auth-config", (req, res) => res.json({ microsoft: publicConfig() }));

// The signed-in employee, and whether they have already completed their interview.
router.get("/me", async (req, res) => {
  let who;
  try {
    who = await employeeFrom(req);
  } catch (e) {
    return sendAuthError(res, e);
  }
  if (!who) return res.json({ signIn: false });
  try {
    const done = await completedInterviewOf(who.oid);
    res.json({ name: who.name, email: who.email, alreadyDone: Boolean(done), completedAt: done ? done.completedAt : null });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

// The signed-in employee's HR context, for the "confirm your details" screen shown
// before the interview — so they can see Jazzmin already knows their real context
// (tenure, division, grade, region, line manager, HRBP). This is a read-only preview:
// it creates nothing. Best-effort and fast; missing pieces simply don't appear.
// /start re-derives and stores the authoritative copy when the interview begins.
router.get("/context", async (req, res) => {
  let who;
  try {
    who = await employeeFrom(req);
  } catch (e) {
    return sendAuthError(res, e);
  }
  if (!who) return res.json({ signIn: false });
  let hr = null;
  try {
    hr = await nucleusContext.fetchContext(who.email);
  } catch (e) {
    console.error("nucleus context (preview) failed:", e);
  }
  // Tenure: prefer Nucleus; fall back to Jazzmin's own HR hire date. Months too, so
  // the screen can show "5 months" rather than "0 years" for someone under a year.
  let tenureYears = hr && Number.isInteger(hr.tenure_years) ? hr.tenure_years : null;
  let tenureMonths = hr && Number.isInteger(hr.tenure_months) ? hr.tenure_months : null;
  if ((tenureYears === null || tenureMonths === null) && who.email) {
    try {
      const emp = await prisma.hrEmployee.findUnique({ where: { workEmail: who.email.toLowerCase() } });
      if (emp) {
        if (tenureYears === null) tenureYears = yearsSince(emp.hireDate);
        if (tenureMonths === null) tenureMonths = monthsSince(emp.hireDate);
      }
    } catch (e) {
      console.error("tenure-from-hireDate (preview) failed:", e);
    }
  }
  const lineManager = hr && hr.line_manager && hr.line_manager.name ? hr.line_manager.name : null;
  // HRBP is resolved locally from the employee's division (Jazzmin's own list),
  // not from Nucleus.
  const hrbp = hr && hr.division ? hrbpFor(hr.division).map(h => h.name).filter(Boolean) : [];
  res.json({
    name: who.name || null,
    email: who.email || null,
    tenureYears,
    tenureMonths,
    division: (hr && hr.division) || null,
    grade: (hr && hr.grade) || null,
    region: (hr && hr.region) || null,
    lineManager,
    hrbp,
    // true when Nucleus returned at least one field beyond what the account alone gives
    personalised: Boolean(hr && (hr.division || hr.region || hr.grade || lineManager || hrbp.length))
  });
});

// ---- STAGE 0: start ----------------------------------------------------
router.post("/start", async (req, res) => {
  // With sign-in on, who they are comes only from Microsoft, never from the page.
  let who;
  try {
    who = await employeeFrom(req);
  } catch (e) {
    return sendAuthError(res, e);
  }
  try {
    let employeeTenure = null;
    let hrContext = null;
    // Personalise from Nucleus: their division, grade, region, tenure, line manager
    // and HRBP (Nucleus owns the HR records + directory; Jazzmin just receives them).
    // Best-effort and fast — the interview proceeds without it if Nucleus is down.
    if (who && who.email) {
      try {
        hrContext = await nucleusContext.fetchContext(who.email);
      } catch (e) {
        console.error("nucleus context fetch failed:", e);
      }
      // HRBP is resolved locally from the division Nucleus returned, using Jazzmin's
      // own by-division list — so the interviewer prompt names the right HRBP.
      if (hrContext) hrContext.hrbp = hrbpFor(hrContext.division);
      if (hrContext && Number.isInteger(hrContext.tenure_years)) {
        employeeTenure = String(hrContext.tenure_years);
      } else {
        // Fallback: tenure from Jazzmin's own HR upload hire date.
        try {
          const emp = await prisma.hrEmployee.findUnique({ where: { workEmail: who.email.toLowerCase() } });
          const yrs = emp ? yearsSince(emp.hireDate) : null;
          if (yrs !== null) employeeTenure = String(yrs);
        } catch (e) {
          console.error("tenure-from-hireDate lookup failed:", e);
        }
      }
    }
    // Fallback (no HR record, or not signed in): validate a client-supplied tenure.
    // Reject anything that isn't a plain, sane number (e.g. injection probes like
    // ' OR '1'='1'--) rather than storing it verbatim.
    if (employeeTenure === null) {
      const rawTenure = (req.body || {}).employeeTenure;
      if (rawTenure !== undefined && rawTenure !== null && String(rawTenure).trim() !== "") {
        // a whole number of years 0-60; anything else (decimals, out of range, injection
        // probes like ' OR '1'='1'--) is rejected rather than stored verbatim
        const raw = String(rawTenure).trim();
        const n = Number(raw);
        if (!/^\d{1,2}$/.test(raw) || !Number.isInteger(n) || n < 0 || n > 60) {
          return res.status(400).json({ error: "invalid employeeTenure: expected a whole number of years (0-60)" });
        }
        employeeTenure = String(n);
      }
    }
    // Prefer the name on the sign-in token; if it has none (e.g. the console's "Take the
    // interview myself" path, which carries only an email), derive a display name from the
    // email so the interview isn't filed as "Anonymous" when we do know who it is.
    const employeeName = who ? who.name || (who.email ? nameFromEmail(who.email) : null) : (req.body && req.body.employeeName) || null;
    if (who) {
      const done = await completedInterviewOf(who.oid);
      if (done) {
        return res.status(409).json({ error: "you have already completed your exit interview", alreadyDone: true, completedAt: done.completedAt });
      }
    }
    // Fixed for the whole session: chosen once on the welcome screen.
    const language = resolveLanguage(req.body && req.body.language);
    const firstQuestion = anchorFor(OPENING_TOPIC, language);
    const coverage = { ...EMPTY_COVERAGE, [OPENING_TOPIC.key]: 1 };
    const interview = await prisma.interview.create({ 
      data: { 
        coverage: toJson(coverage),
        employeeName: employeeName || null,
        employeeEmail: who ? who.email : null,
        employeeOid: who ? who.oid : null,
        employeeTenure: employeeTenure ? String(employeeTenure) : null,
        hrContext: hrContext ? JSON.stringify(hrContext) : null,
        language
      }
    });
    console.log(`interview ${interview.id.slice(0, 8)} started${who ? ` by ${who.email || who.oid}` : ""} (${language})`);

    const opening = await prisma.message.create({
      data: {
        interviewId: interview.id,
        role: "ai",
        text: firstQuestion,
        categoryTag: OPENING_TOPIC.key,
        sentimentTag: "neutral",
        createdAt: new Date()
      }
    });

    res.json({
      sessionId: interview.id,
      // sent back on every call for this interview (router.param above)
      interviewToken: tokens.issue("interview", { sid: interview.id }, INTERVIEW_TOKEN_TTL_MS),
      employeeName: interview.employeeName,
      // the client sends this back as replyTo with its answer
      questionId: opening.id,
      firstQuestion,
      // The employee's region (when known) so the closing off-boarding guide shows
      // and speaks only their regional point of contact.
      region: hrContext ? (hrContext.region || null) : null,
      language,
      topicLabel: OPENING_TOPIC.label,
      topicKey: OPENING_TOPIC.key,
      quickReplies: [],
      sentimentTag: "neutral",
      progress: buildProgress(coverage),
      done: false
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

// ---- STAGE 1: conversational core --------------------------------------
router.post("/:sessionId/message", async (req, res) => {
  const { sessionId } = req.params;
  try {
    const { answerText, quickReplyValue, replyTo } = req.body || {};
    // Corrected before anything else sees it: the stored transcript, the
    // off-topic check and the interviewer model all get "JazzWorld".
    // a very long answer is cut to MAX_ANSWER_CHARS (about ten minutes of speech) before the AI sees it
    const text = fixBrandNames(String(answerText || quickReplyValue || "").trim().slice(0, MAX_ANSWER_CHARS));
    if (!text) return res.status(400).json({ error: "answerText required" });

    const interview = await prisma.interview.findUnique({ where: { id: sessionId } });
    if (!interview) return res.status(404).json({ error: "session not found" });
    // A finished or timed-out interview takes no further answers.
    if (interview.status !== "in_progress") return res.status(409).json({ error: "this interview has already ended" });

    const history = await prisma.message.findMany({ where: { interviewId: sessionId }, orderBy: { createdAt: "asc" } });
    const lastAi = [...history].reverse().find(m => m.role === "ai");
    const lastAiId = lastAi ? lastAi.id : null;

    // replyTo names the question this answer is for. If Jazzmin has already moved
    // past it, this is a retry of an answer we handled (its response lost on the
    // way back) or a second tab, so don't store it again. Older clients omit it.
    if (replyTo && replyTo !== lastAiId) return conflict(res, sessionId);

    const coverage = safeCoverage(interview.coverage);
    const lang = interview.language || "en";

    // An answer to one of the consent questions: store it, then ask the next one
    // or close. No interviewer call, and any answer (including "no") is accepted.
    const step = lastAi ? consentStep(lastAi.categoryTag) : -1;
    if (step >= 0) {
      const { audience } = CONSENT[step];
      const nextConsent = CONSENT[step + 1];
      const reply = nextConsent ? consentQuestion(nextConsent.audience, lang) : getClosingLine(closingTenureOf(interview), lang);
      const answeredAt = new Date();
      const aiMsg = await commitTurn(sessionId, lastAiId, async tx => {
        const answer = await tx.message.create({
          data: { interviewId: sessionId, role: "employee", text, categoryTag: lastAi.categoryTag, createdAt: answeredAt }
        });
        await tx.consentNote.upsert({
          where: { interviewId_audience: { interviewId: sessionId, audience } },
          update: { messageId: answer.id, textOriginal: text, status: "pending", text: null, textEn: null },
          create: { interviewId: sessionId, audience, messageId: answer.id, textOriginal: text }
        });
        return tx.message.create({
          data: {
            interviewId: sessionId,
            role: "ai",
            text: reply,
            categoryTag: nextConsent ? nextConsent.tag : WRAP_UP_TAG,
            createdAt: new Date(answeredAt.getTime() + 1)
          }
        });
      });
      return res.json({
        questionId: aiMsg.id,
        nextQuestion: reply,
        topicLabel: nextConsent ? "Before we finish" : "Wrapping up",
        topicKey: "closing",
        quickReplies: [],
        sentimentTag: null,
        progress: buildProgress(coverage),
        done: !nextConsent
      });
    }

    const pending = pendingQuestion(history);
    // Off-topic answers don't count; +1 for the answer being handled now.
    const employeeTurns = history.filter(m => m.role === "employee" && m.categoryTag !== OFF_TOPIC_TAG).length + 1;

    // Plain nonsense is caught here without an AI call; anything that reads as a real
    // sentence is judged by the interviewer model (turn.offTopic).
    const gibberish = isGibberish(text);

    // Sentiment comes from the dedicated classifier, not the interviewer LLM, and is
    // read from the answer alone. Run it alongside the turn rather than after it.
    const [turn, sentiment] = gibberish
      ? [null, null]
      : await Promise.all([
          ai.getNextTurn({
            coverage,
            history: [...history.map(m => ({ role: m.role, text: m.text })), { role: "employee", text }],
            isFlagged: interview.isFlagged,
            flagReason: interview.flagReason,
            turnCount: employeeTurns,
            maxTurns: interview.isFlagged ? MAX_FLAGGED_TURNS : MAX_EMPLOYEE_TURNS,
            employeeName: interview.employeeName,
            hrContext: fromJson(interview.hrContext, null),
            pendingQuestion: pending.question && pending.question.text,
            offTopicStreak: pending.streak,
            language: lang
          }),
          // The classifier only reads English; for another language the interviewer
          // model's own read of the answer is used instead (below).
          lang === "en" ? sentimentModel.classify(text) : Promise.resolve(null)
        ]);

    // Incident detection is the interviewer model's call, made on this same turn.
    let { isFlagged, flagReason } = interview;
    if (!isFlagged) {
      const reason = detectIncident(turn, text, lang);
      if (reason) {
        isFlagged = true;
        flagReason = reason;
      }
    }
    const flagChanged = isFlagged !== interview.isFlagged;
    /* A disclosure's messages are for Employee Relations only: the answer that
       raised it, later answers that add to it, and Jazzmin's questions about it.
       An answer counts when it raises the flag, names the incident, or replies to a
       question that was itself about the incident. */
    /* The disclosure's own vocabulary comes only from its core: the answer that
       raised it and the model's summary of it. Not from every hidden message,
       or one wrongly hidden answer would spread to everything after it. */
    const raisedBy = history.find(m => m.role === "employee" && m.visibility === "er_only");
    // "Ordinary" words are those used before the disclosure was raised, so a later
    // message that slipped through can't make the disclosure's words look ordinary.
    const before = raisedBy ? history.slice(0, history.indexOf(raisedBy)) : history;
    const recordTexts = before.filter(m => m.visibility !== "er_only").map(m => m.text);
    const coreTexts = [flagReason, raisedBy ? raisedBy.text : flagChanged ? text : null].filter(Boolean);
    const coreTerms = disclosureTerms(coreTexts, recordTexts);
    const answeringDisclosure = Boolean(lastAi && lastAi.visibility === "er_only");
    const answerIsDisclosure =
      flagChanged ||
      Boolean(
        isFlagged &&
          (incidentWordsFor(lang).test(text) ||
            (turn && turn.incidentRelated && (answeringDisclosure || mentionsDisclosure(text, coreTerms, lang))))
      );
    // words this ordinary answer uses are not the disclosure's, even if the core used them
    const terms = answerIsDisclosure || raisedBy ? coreTerms : disclosureTerms(coreTexts, [...recordTexts, text]);
    const incidentType = (turn && turn.incident && turn.incident.type) || "unclassified";

    // Both rows of a turn are written in one transaction, so they get explicit,
    // ordered timestamps: the transcript is ordered by createdAt.
    const answeredAt = new Date();
    const repliedAt = new Date(answeredAt.getTime() + 1);

    if (gibberish || turn.offTopic) {
      // Re-ask the same question: no coverage, no turn used, no sentiment recorded.
      const giveUp = pending.streak + 1 >= MAX_OFF_TOPIC_STREAK;
      const q = pending.question;
      const pendingTopic = topic(q && q.categoryTag);
      const reply = giveUp
        ? giveUpFor(lang)
        : (!gibberish && turn.nextQuestion) || `${redirectFor(pending.streak, lang)} ${q ? q.text : ""}`.trim();

      let offTopicAnswerId = null;
      let offTopicReplyId = null;
      // re-asking an incident question (or naming it) stays with Employee Relations too
      const offTopicReplyIsDisclosure = Boolean(isFlagged && !giveUp && replyMentionsDisclosure(reply, terms, lang));
      const aiMsg = await commitTurn(sessionId, lastAiId, async tx => {
        const answer = await tx.message.create({
          data: {
            interviewId: sessionId,
            role: "employee",
            text,
            categoryTag: OFF_TOPIC_TAG,
            visibility: answerIsDisclosure ? "er_only" : "record",
            createdAt: answeredAt
          }
        });
        offTopicAnswerId = answer.id;
        const created = await tx.message.create({
          data: {
            interviewId: sessionId,
            role: "ai",
            text: reply,
            categoryTag: giveUp ? GAVE_UP_TAG : pendingTopic ? pendingTopic.key : null,
            visibility: offTopicReplyIsDisclosure ? "er_only" : "record",
            createdAt: repliedAt
          }
        });
        if (flagChanged) await tx.interview.update({ where: { id: sessionId }, data: { isFlagged, flagReason } });
        offTopicReplyId = created.id;
        return created;
      });
      const offTopicIds = [answerIsDisclosure && offTopicAnswerId, offTopicReplyIsDisclosure && offTopicReplyId].filter(Boolean);
      if (offTopicIds.length) {
        await recordDisclosure({
          interviewId: sessionId,
          type: incidentType,
          summary: flagReason,
          messageIds: offTopicIds,
          consoleOrigin: consoleOrigin(req),
          interviewDate: interview.startedAt.toISOString().slice(0, 10)
        }).catch(e => console.error("incident routing failed", e));
      }

      return res.json({
        questionId: aiMsg.id,
        nextQuestion: reply,
        topicLabel: giveUp ? "Wrapping up" : pendingTopic ? pendingTopic.label : "Interview",
        topicKey: giveUp ? "closing" : pendingTopic ? pendingTopic.key : OPENING_TOPIC.key,
        quickReplies: [],
        sentimentTag: null,
        progress: buildProgress(coverage),
        offTopic: true,
        done: giveUp
      });
    }

    // Topics their answer already covered in passing count as opened, so a
    // compound answer saves the questions it made unnecessary.
    const answeredCoverage = creditAnswered(coverage, turn.answeredTopics);
    const everythingCovered = !nextOpenTopic(answeredCoverage);
    const maxTurns = isFlagged ? MAX_FLAGGED_TURNS : MAX_EMPLOYEE_TURNS;

    // Close out when the budget is spent or every topic has been opened, rather than
    // asking one more question the employee never gets to answer. A flagged interview
    // stays open past the topic list until the incident is documented, up to its own
    // ceiling. Off-topic answers don't count toward the budget.
    const isWrapUp = employeeTurns >= maxTurns || (everythingCovered && (!isFlagged || turn.incidentDocumented));

    // The topics are done: the consent questions come before the closing line.
    const replyText = isWrapUp ? consentQuestion(CONSENT[0].audience, lang) : turn.nextQuestion;
    // Her next question is hidden from HR when it names the incident or recaps its
    // details. Decided from the text: a question that does neither reveals nothing,
    // and the model's own flag over-hides ordinary questions.
    const replyIsDisclosure = Boolean(isFlagged && !isWrapUp && replyMentionsDisclosure(replyText, terms, lang));
    const sentimentTag = sentiment
      ? sentiment.tag
      : ["positive", "neutral", "difficult"].includes(turn.sentimentTag) ? turn.sentimentTag : "neutral";
    // A question that asks about two topics opens both, not just the first.
    const askedTopics = isWrapUp ? [] : turn.nextTopics.map(topic).filter(Boolean);
    const mainTopic = askedTopics[0] || null;

    const newCoverage = { ...answeredCoverage };
    askedTopics.forEach(t => {
      newCoverage[t.key] = (newCoverage[t.key] || 0) + 1;
    });

    // Progressive capture: primary reason and per-area satisfaction land as we go, so a
    // half-finished interview still yields insight. The exhaustive field mapping happens
    // once at /complete, where the model can see the whole transcript.
    let primaryUpdate = {};
    const existingSignal = fromJson(interview.primaryReasonSignal, { confidence: 0 });
    const cand = answerIsDisclosure ? null : turn.primaryReason;
    if (cand && cand.category && (cand.confidence || 0) >= (existingSignal.confidence || 0)) {
      primaryUpdate = {
        primaryReasonSignal: toJson(cand),
        primaryCategory: cand.category,
        primarySubs: toJson(cand.subs || []),
        biggestFactor: (cand.subs || [])[0] || null
      };
    }

    // nothing from a disclosure reaches the record, including the per-area notes
    const dd = answerIsDisclosure ? null : turn.deepdive;
    const deepdive =
      dd && DEEPDIVE_TOPIC_KEYS.includes(dd.category) && typeof dd.rating === "number"
        ? {
            category: dd.category,
            payload: {
              rating: Math.max(1, Math.min(10, Math.round(dd.rating))),
              direction: dd.direction || null,
              drivingFactor: (dd.factors || [])[0] || null,
              factors: toJson(dd.factors || []),
              note: dd.note || null
            }
          }
        : null;

    let answerId = null;
    const aiMsg = await commitTurn(sessionId, lastAiId, async tx => {
      // The sentiment read describes the answer, so it belongs on the employee's turn,
      // not on the question Jazzmin asks next.
      const answer = await tx.message.create({
        data: {
          interviewId: sessionId,
          role: "employee",
          text,
          sentimentTag,
          visibility: answerIsDisclosure ? "er_only" : "record",
          createdAt: answeredAt
        }
      });
      answerId = answer.id;
      const created = await tx.message.create({
        data: {
          interviewId: sessionId,
          role: "ai",
          text: replyText,
          categoryTag: isWrapUp ? CONSENT[0].tag : mainTopic ? mainTopic.key : null,
          visibility: replyIsDisclosure ? "er_only" : "record",
          createdAt: repliedAt
        }
      });
      await tx.interview.update({
        where: { id: sessionId },
        data: { coverage: toJson(newCoverage), isFlagged, flagReason, ...primaryUpdate }
      });
      if (deepdive) {
        await tx.deepdiveRating.upsert({
          where: { interviewId_categoryKey: { interviewId: sessionId, categoryKey: deepdive.category } },
          update: deepdive.payload,
          create: { interviewId: sessionId, categoryKey: deepdive.category, ...deepdive.payload }
        });
      }
      return created;
    });

    const disclosureIds = [answerIsDisclosure && answerId, replyIsDisclosure && aiMsg.id].filter(Boolean);
    if (disclosureIds.length) {
      await recordDisclosure({
        interviewId: sessionId,
        type: incidentType,
        summary: flagReason,
        messageIds: disclosureIds,
        consoleOrigin: consoleOrigin(req),
        interviewDate: interview.startedAt.toISOString().slice(0, 10)
      }).catch(e => console.error("incident routing failed", e));
    }

    res.json({
      questionId: aiMsg.id,
      nextQuestion: replyText,
      topicLabel: isWrapUp ? "Before we finish" : mainTopic ? mainTopic.label : "Interview",
      // the UI picks a question-specific visual motif from this
      topicKey: mainTopic ? mainTopic.key : "closing",
      quickReplies: [], // voice-only UI: no tap-to-answer chips
      sentimentTag,
      progress: buildProgress(newCoverage),
      // the consent questions follow, so the interview isn't over yet
      done: false
    });
  } catch (e) {
    if (e instanceof StaleTurnError) return conflict(res, sessionId);
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

// ---- Consent gate: the last screen -------------------------------------
/* What the employee chose to pass on. Only notes with something to say are shown;
   "nothing" answers and ones routed to Employee Relations are not. */
router.get("/:sessionId/consent", async (req, res) => {
  try {
    const notes = await prisma.consentNote.findMany({
      where: { interviewId: req.params.sessionId, status: { in: ["pending", "shared", "declined"] } },
      orderBy: { createdAt: "asc" }
    });
    res.json({ notes: notes.map(n => ({ audience: n.audience, text: n.text || n.textOriginal, status: n.status })) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

router.post("/:sessionId/consent", async (req, res) => {
  try {
    const { audience, decision } = req.body || {};
    if (!CONSENT.some(c => c.audience === audience) || !["share", "decline"].includes(decision)) {
      return res.status(400).json({ error: "audience (manager|leadership) and decision (share|decline) required" });
    }
    // they may change their mind until it has been delivered
    const done = await prisma.consentNote.updateMany({
      where: { interviewId: req.params.sessionId, audience, status: { in: ["pending", "shared", "declined"] }, deliveredAt: null },
      data: { status: decision === "share" ? "shared" : "declined", decidedAt: new Date() }
    });
    if (!done.count) return res.status(404).json({ error: "nothing to decide for this audience" });
    res.json({ audience, status: decision === "share" ? "shared" : "declined" });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

router.post("/:sessionId/complete", async (req, res) => {
  const { sessionId } = req.params;
  let claimed = false;
  try {
    const { closingEmoji, rankedReasons, wouldReturn, couldChangeMind, activeDurationSeconds, endReason } = req.body || {};
    // The client ends a session after 2 minutes without an answer. What they said
    // so far is still consolidated for HR, but it isn't counted as completed.
    const timedOut = endReason === "timeout";

    const interview = await prisma.interview.findUnique({ where: { id: sessionId } });
    if (!interview) return res.status(404).json({ error: "session not found" });

    /* Claim the interview before doing any work. Only one call can move it out of
       in_progress, so a double /complete can't run the consolidation twice or race
       on the ranked reasons, and nothing overwrites an interview that already
       ended. A repeat call just gets the first one's result. */
    const claim = await prisma.interview.updateMany({
      where: { id: sessionId, status: "in_progress" },
      data: { status: FINALIZING }
    });
    if (!claim.count) {
      const ended = await prisma.interview.findUnique({ where: { id: sessionId }, include: { farewellNote: true } });
      if (ended.status === FINALIZING) return res.status(409).json({ error: "this interview is already being finalised" });
      return res.json({ farewellNote: ended.farewellNote ? ended.farewellNote.text : null, status: ended.status });
    }
    claimed = true;

    const history = await prisma.message.findMany({ where: { interviewId: sessionId }, orderBy: { createdAt: "asc" } });
    const historyMapped = history.map(m => ({ role: m.role, text: m.text }));
    // The HR record is built from record messages only: a disclosure never feeds it.
    const recordHistory = history.filter(m => m.visibility !== "er_only").map(m => ({ role: m.role, text: m.text }));

    /* How it ended is read from the transcript, not taken from the client: only an
       interview Jazzmin actually closed out counts as completed. Leaving early (the
       exit button, or too many off-topic answers) keeps what was said but is
       recorded as ended_early, so it doesn't inflate the completion rate or feed
       the completed-only analytics. */
    const lastAi = [...history].reverse().find(m => m.role === "ai");
    // Leaving during the consent questions still counts: every topic was covered.
    const closedOut = lastAi && (lastAi.categoryTag === WRAP_UP_TAG || CONSENT_TAGS.includes(lastAi.categoryTag));
    const finalStatus = timedOut ? "timed_out" : closedOut ? "completed" : "ended_early";

    const lang = interview.language || "en";
    /* The English translation of a non-English transcript runs alongside the
       consolidation, so it adds no wait. If it fails, HR still has the original. */
    const consentNotes = await prisma.consentNote.findMany({ where: { interviewId: sessionId }, orderBy: { createdAt: "asc" } });
    const [consolidation, translations, consentLines] = await Promise.all([
      ai.getFinalConsolidation({ history: recordHistory, language: lang }).catch(e => {
        console.error("final consolidation failed", e);
        return {};
      }),
      lang === "en"
        ? null
        : ai.translateTranscript({ texts: history.map(m => m.text), language: lang }).catch(e => {
            console.error("transcript translation failed", e.message);
            return null;
          }),
      ai.getConsentLines({ notes: consentNotes, language: lang }).catch(e => {
        console.error("consent lines failed", e.message);
        return null;
      })
    ]);
    await settleConsentNotes({ interview, notes: consentNotes, lines: consentLines, consoleOrigin: consoleOrigin(req) });
    if (translations) {
      await prisma.$transaction(
        history.map((m, i) => prisma.message.update({ where: { id: m.id }, data: { textEn: translations[i] } }))
      );
    }

    const updateData = {
      closingEmoji: closingEmoji || null,
      activeDurationSeconds: activeDurationSeconds || null
    };

    // Only these consolidation keys map onto Interview columns; "deepdive" is an array
    // that goes to its own table, and anything unrecognised is ignored rather than
    // handed to Prisma (which would throw on an unknown field).
    const SCALAR_FIELDS = [
      "primaryCategory", "biggestFactor",
      "timelineWindow", "tippingPoint", "exploredInternal", "exploredWhyNot",
      "couldChangeMind", "couldChangeDetail",
      "nps", "engagementTrend", "referFriend", "boomerang", "candor",
      "destMoveType", "destIndustry", "destCompany", "destJobTitle", "destCompRange", "destAttracted",
      "raisedWithHR", "raisedResponse",
      "valued", "likedLeast", "recommendManager", "doBetter", "additional", "wouldReturn"
    ];
    const ARRAY_FIELDS = ["primarySubs", "npsReasons"];

    for (const k of SCALAR_FIELDS) {
      const v = consolidation?.[k];
      if (v === null || v === undefined || v === "") continue;
      updateData[k] = k === "nps" ? Math.max(1, Math.min(10, Math.round(v))) : v;
    }
    for (const k of ARRAY_FIELDS) {
      const v = consolidation?.[k];
      if (Array.isArray(v) && v.length) updateData[k] = toJson(v);
    }

    // biggestFactor must be one of the sub-reasons, not a category key or free wording —
    // the admin dashboard charts it directly.
    const finalSubs = fromJson(updateData.primarySubs, null) || fromJson(interview.primarySubs, []) || [];
    if (finalSubs.length && !finalSubs.includes(updateData.biggestFactor)) {
      updateData.biggestFactor = finalSubs[0];
    }

    // The employee's own answers in Stage 4 are authoritative over anything inferred.
    if ((wouldReturn || "").trim()) updateData.wouldReturn = wouldReturn.trim();
    if ((couldChangeMind || "").trim()) updateData.couldChangeDetail = couldChangeMind.trim();

    await prisma.interview.update({ where: { id: sessionId }, data: updateData });

    // Per-area satisfaction from the full transcript — fills in anything the
    // turn-by-turn capture missed.
    if (Array.isArray(consolidation?.deepdive)) {
      for (const d of consolidation.deepdive) {
        if (!DEEPDIVE_TOPIC_KEYS.includes(d?.category) || typeof d.rating !== "number") continue;
        const payload = {
          rating: Math.max(1, Math.min(10, Math.round(d.rating))),
          direction: d.direction || null,
          drivingFactor: (d.factors || [])[0] || null,
          factors: toJson(d.factors || []),
          note: d.note || null
        };
        await prisma.deepdiveRating.upsert({
          where: { interviewId_categoryKey: { interviewId: sessionId, categoryKey: d.category } },
          update: payload,
          create: { interviewId: sessionId, categoryKey: d.category, ...payload }
        });
      }
    }

    /* The interview is now the whole experience — there is no drag-to-rank step — so
       when the client sends no ordering we derive one: their own stated sub-reasons
       first, then the areas they scored lowest. */
    let finalRanked = Array.isArray(rankedReasons) && rankedReasons.length ? rankedReasons : null;
    if (!finalRanked) {
      const ratings = await prisma.deepdiveRating.findMany({ where: { interviewId: sessionId } });
      const weakestFirst = ratings
        .slice()
        .sort((a, b) => a.rating - b.rating)
        .slice(0, 3)
        .map(r => {
          const cat = DEEPDIVE.find(d => d.key === r.categoryKey);
          return `${cat ? cat.title : r.categoryKey}${r.drivingFactor ? " · " + r.drivingFactor : ""}`;
        });
      const subs = fromJson(updateData.primarySubs, null) || fromJson(interview.primarySubs, []) || [];
      finalRanked = [...subs, ...weakestFirst].filter(Boolean).slice(0, 5);
    }
    if (finalRanked.length) {
      // Replaced as a unit, so a retried /complete never leaves duplicate rows.
      await prisma.$transaction([
        prisma.rankedReason.deleteMany({ where: { interviewId: sessionId } }),
        prisma.rankedReason.createMany({
          data: finalRanked.map((reasonText, i) => ({ interviewId: sessionId, reasonText, rank: i + 1 }))
        })
      ]);
    }

    // Nobody is there to read a farewell note on a timed-out session.
    let farewellText = null;
    if (!timedOut) {
      farewellText =
        lang === "en"
          ? "Thank you for everything you brought to JazzWorld. We wish you the very best in what comes next."
          : languageOf(lang).defaultFarewell;
      try {
        // HR sees the note in the record, so it is written from record messages only
        farewellText = await ai.getFarewellNote({ history: recordHistory, topReasons: finalRanked, language: lang });
      } catch (e) {
        console.error("farewell note failed", e);
      }

      await prisma.farewellNote.upsert({
        where: { interviewId: sessionId },
        update: { text: farewellText },
        create: { interviewId: sessionId, text: farewellText }
      });
    }

    // Last, so the interview only leaves "finalizing" once everything above landed.
    await prisma.interview.update({ where: { id: sessionId }, data: { status: finalStatus, completedAt: new Date() } });
    // HR insight coding runs in the background; the employee never waits for it
    if (finalStatus === "completed") insightJobs.enqueue(sessionId);

    const toConfirm = await prisma.consentNote.findMany({
      where: { interviewId: sessionId, status: "pending" },
      orderBy: { createdAt: "asc" }
    });
    res.json({
      farewellNote: farewellText,
      status: finalStatus,
      // the last screen asks the employee to approve or withhold each line
      consent: toConfirm.map(n => ({ audience: n.audience, text: n.text || n.textOriginal, status: n.status }))
    });

    /* HR reads the note in English too. Translated after the employee already has
       their note, so it adds nothing to their wait. */
    if (farewellText && lang !== "en") {
      ai.translateTranscript({ texts: [farewellText], language: lang })
        .then(lines => lines && prisma.farewellNote.update({ where: { interviewId: sessionId }, data: { textEn: lines[0] } }))
        .catch(err => console.error("farewell translation failed", err.message));
    }
  } catch (e) {
    console.error(e);
    // Hand the interview back so a retry can finish the job instead of finding it
    // stuck mid-finalise.
    if (claimed) {
      await prisma.interview
        .updateMany({ where: { id: sessionId, status: FINALIZING }, data: { status: "in_progress" } })
        .catch(() => {});
    }
    res.status(500).json({ error: GENERIC_ERROR });
  }
});

/* Turns each consent answer into the line that would be shared. "Nothing" answers
   are set aside; an answer touching a disclosure goes to Employee Relations and is
   taken out of the record. If the tidy-up call failed, the employee's own words
   are shown as they are. */
async function settleConsentNotes({ interview, notes, lines, consoleOrigin }) {
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (note.status !== "pending") continue;
    const line = lines && lines[i];
    if (!line) continue;
    if (line.touchesIncident) {
      await prisma.consentNote.update({ where: { id: note.id }, data: { status: "routed_er" } });
      if (note.messageId) {
        await prisma.message.update({ where: { id: note.messageId }, data: { visibility: "er_only" } }).catch(() => {});
        await recordDisclosure({
          interviewId: interview.id,
          type: "unclassified",
          summary: "Raised in the closing consent question",
          messageIds: [note.messageId],
          consoleOrigin,
          interviewDate: interview.startedAt.toISOString().slice(0, 10)
        }).catch(e => console.error("incident routing failed", e));
      }
      continue;
    }
    await prisma.consentNote.update({
      where: { id: note.id },
      data: line.hasMessage ? { text: line.line, textEn: line.lineEn } : { status: "nothing" }
    });
  }
}

module.exports = router;
