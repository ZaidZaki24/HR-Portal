const { callLLM } = require("./llm");
const T = require("../taxonomy");
const { TOPICS, TOPIC_KEYS, DEEPDIVE_TOPIC_KEYS, topic, topicKeys, creditAnswered, topicsPerQuestion, openTopicsByPriority, CORE_TOPIC_KEYS } = require("../topics");
const { LANGUAGES, language: languageOf, anchorFor } = require("../languages");

const MAX_QUESTIONS_PER_TOPIC = 2; // the anchor, plus at most one follow-up

/* How long a question may be. 60-70 word questions chaining three or four topics
   confused employees; one-topic questions of 20 words fixed that but stretched an
   interview to 17 questions. The middle: about 30 words (English), at most two
   related parts. A question over the hard limit, or with more than two question
   marks, is sent back once to be shortened. Urdu splits words more finely than
   English and Turkish joins them, hence the different counts for the same length. */
const QUESTION_WORDS = { en: { target: 30, max: 40 }, ur: { target: 38, max: 50 }, tr: { target: 22, max: 30 } };
const wordsFor = lang => QUESTION_WORDS[lang] || QUESTION_WORDS.en;
const questionMarks = q => (String(q || "").match(/[?؟]/g) || []).length;
const wordCount = q => String(q || "").split(/\s+/).filter(Boolean).length;
const isTooLong = (q, lang) => questionMarks(q) > 2 || wordCount(q) > wordsFor(lang).max;

/* Last resort when a shortened question still runs on: keep everything up to the
   first question mark (the acknowledgement plus the first question), if that is a
   real question on its own. */
function firstQuestionOnly(q) {
  const s = String(q || "");
  const i = s.search(/[?؟]/);
  if (i < 0) return null;
  const head = s.slice(0, i + 1).trim();
  return wordCount(head) >= 4 ? head : null;
}

function mapHistory(history) {
  return history.map(m => ({
    role: m.role === "employee" ? "user" : "assistant",
    content: m.text
  }));
}

/* Catches whatever vocabulary.js doesn't: answers are transcribed speech, and
   the brand names are what the recognisers get wrong most. */
const SPEECH_NOTE =
  'The employee\'s answers are speech-to-text transcripts. Read any word that looks like a mishearing of "JazzWorld" (e.g. "Jail World", "Jais World") or of "Jazzmin" as that name, and always spell them JazzWorld and Jazzmin.';

/* Letters in any script. This used to keep only a-z, so an Urdu question shrank to
   the English words in it ("jazzworld manager") and almost every one looked like a
   repeat or a recital, costing an extra AI call per turn. Urdu vowel marks are
   dropped, since the model writes them inconsistently. */
function normalize(s) {
  return (s || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[ً-ْٰ]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/* The prompt forbids dashes, but the model still reaches for them, so every
   line we put on screen or in Jazzmin's mouth gets cleaned here too. A dash
   joining clauses becomes a comma; one used as an aside or a trailing thought
   just closes the sentence. Hyphenated words (day-to-day) are left alone. */
function stripDashes(s) {
  return String(s || "")
    /* Normalise exotic hyphens to a plain one first. The model emits U+2011
       non-breaking hyphens inside compounds like "day‑to‑day", which survive
       the clause rules below (correctly, they are hyphenated words) but can
       render as boxes in fonts that lack the glyph. */
    .replace(/[‐‑‒⁃]/g, "-")
    .replace(/\s+[—–]\s+/g, ", ")
    // an unspaced em dash between words ("the fintech—may it") is the same aside
    .replace(/([A-Za-z])—([A-Za-z])/g, "$1, $2")
    .replace(/\s+-\s+/g, ", ")
    .replace(/[—–]\s*$/g, "")
    .replace(/,\s*,/g, ",")
    .replace(/,\s*([.?!])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/* Only what a question is ABOUT should count. Function words and interrogatives
   are both structural: leaving "what ... like" in scored "What was the working
   environment like?" against "What was the team environment like day to day?"
   at 0.67, which would have merged two genuinely different topics. Stripped of
   scaffolding they share only "environment" and score 0.40. */
const STOPWORDS = new Set(
  ("a an the and or but if of to in on at by for with from into over about as is are was were be been being " +
   "do did does done have has had you your yours they them their it its this that these those there here " +
   "me my we our us i so then than too very just really any some all not no yes s t re ve ll d m " +
   "what how why when where which who whom would could should can will shall may might " +
   "tell say said like feel felt think thought describe " +
   // Urdu
   "کا کی کے کو سے نے میں پر اور یا کیا کیوں کیسے کیسا کیسی کب کون جو یہ وہ ہے ہیں تھا تھی تھے " +
   "ہو ہوا ہوتا ہوتی آپ آپکے اپنے اپنی اپنا ہم کوئی کچھ بھی تو بات " +
   // Turkish
   "ve veya bir bu şu o ne mi mı mu mü misiniz musunuz için ile da de siz sizin size nasıl neydi").split(" ")
);

function contentTokens(s) {
  return new Set(
    normalize(s)
      .split(" ")
      .filter(w => w.length > 1 && !STOPWORDS.has(w))
  );
}

function overlap(A, B) {
  let shared = 0;
  A.forEach(w => {
    if (B.has(w)) shared += 1;
  });
  return shared;
}

/* Tuned against the real data: the most similar pair among the fourteen genuine
   anchors scores 0.40 (env vs team), so anything at or above 0.50 cannot
   collide two legitimate topics, while still catching reworded repeats. Biased
   toward catching duplicates on purpose. A false positive just moves us to the
   next topic's anchor, which is harmless; a false negative is the employee
   being asked the same thing twice, which is the whole complaint. */
const DUPLICATE_AT = 0.5;

/* Deliberately stricter than isNearDuplicate: this asks "did it just read the
   script out", not "is this the same subject". Two different questions about
   the manager should NOT count as a recital. */
function isRecital(q, anchor) {
  const nq = normalize(q);
  const na = normalize(anchor);
  if (!nq || !na) return false;
  return nq === na || nq.includes(na) || na.includes(nq);
}

/* The old check only caught an exact match or one question fully containing
   another, so any reworded repeat sailed through: "What was the main reason you
   decided to leave?" is not a substring of "What's been the main reason you
   decided to move on from JazzWorld?", but it is plainly the same question and
   the employee hears it as one. */
function isNearDuplicate(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const shorter = na.length < nb.length ? na : nb;
  const longer = na.length < nb.length ? nb : na;
  if (shorter.length > 12 && longer.includes(shorter)) return true;

  const A = contentTokens(a);
  const B = contentTokens(b);
  if (!A.size || !B.size) return false;
  const shared = overlap(A, B);
  const smaller = Math.min(A.size, B.size);

  /* A ratio is noise once a question is down to two content words: "your
     relationship with your manager" and "your manager have done differently"
     both reduce to two, and sharing "manager" alone scored 0.50. Short pairs
     instead require the shorter question to be wholly inside the longer one. */
  if (smaller < 3) return shared === smaller;

  return (2 * shared) / (A.size + B.size) >= DUPLICATE_AT;
}

/* Fallback only: several anchors spoken as one question, so a failed AI call
   still opens as many topics as the pacing needs. */
function joinAnchors(anchors, lang = "en") {
  if (lang !== "en") return languageOf(lang).join(anchors);
  return anchors.map((a, i) => (i === 0 ? a : `And ${a.charAt(0).toLowerCase()}${a.slice(1)}`)).join(" ");
}

/* Appended to a system prompt for an interview in another language. English
   interviews get nothing here, so their prompts are exactly as before. */
function languageRule(lang, kind) {
  if (lang === "en" || !LANGUAGES[lang]) return "";
  const L = LANGUAGES[lang];
  if (kind === "report")
    return `\n\nLANGUAGE: The interview was conducted in ${L.name}. HR reads English, so write EVERY free-text field value in clear English, translating the employee's words faithfully. Pick-list values stay copied exactly from the allowed lists. Company and job names stay as the employee said them.`;
  if (kind === "farewell") return `\n\nLANGUAGE: ${L.farewellRule}`;
  return `\n\nLANGUAGE: The employee chose to do this interview in ${L.name}. ${L.speakRule} The topic questions listed above are already in ${L.name}. JSON keys, topic keys and every enum value stay exactly as specified, in English. HR reads English, so write "incident.summary" and "deepdive.note" in English, translating the employee's words faithfully; only "nextQuestion" is in ${L.name}.`;
}

function offTopicInstruction(pendingQuestion, offTopicStreak) {
  const firmer = offTopicStreak > 0
    ? `\nThey have already gone off-topic ${offTopicStreak} time${offTopicStreak === 1 ? "" : "s"} in a row on this question, so be noticeably firmer this time: still polite and kind, but make it clear the interview needs a real answer to continue.`
    : "";
  return `
[STAYING ON TOPIC]
Decide first whether their last answer engages with your question at all. It is OFF-TOPIC only when it has nothing to do with the question or their time at JazzWorld: compliments or flirting aimed at you ("your eyes are beautiful"), the weather, random chatter, jokes, song lyrics, testing the microphone, or nonsense.
These are NOT off-topic and must be treated as real answers: short answers, "I don't know", "nothing really", vague answers, emotional answers, answers about a different part of their job, or declining to discuss something ("I'd rather not say"). If they decline a topic, respect that and move on.

If it IS off-topic, set "answerRelevant" to false, set "primaryReason" and "deepdive" to null, and make "nextQuestion" sound like a professional human interviewer: acknowledge what they said in a few words without lecturing or scolding, steer back to the interview, and re-ask this question in fresh words:
"${pendingQuestion}"
Set "nextTopics" to that question's topic and "answeredTopics" to [].${firmer}
Otherwise set "answerRelevant" to true and carry on as below.
`;
}

function pacingInstruction(coverage, turnCount, maxTurns) {
  const questionsLeft = Math.max(1, maxTurns - turnCount);
  const open = TOPICS.filter(t => !(coverage[t.key] || 0)).map(t => t.key);
  const pace = topicsPerQuestion(open.length, questionsLeft);
  if (!pace) {
    return `
[PACING]
Every topic has been opened. You may ask at most ${questionsLeft} more question${questionsLeft === 1 ? "" : "s"}: use them for the follow-up that matters most, one short question at a time.
`;
  }
  /* Follow-ups are the most valuable questions, so they are allowed while there are
     enough questions left for the must-ask topics (plus one spare); the other
     topics give way, or come up in the answers. */
  const mustAsk = openTopicsByPriority(coverage).map(t => t.key).filter(k => CORE_TOPIC_KEYS.includes(k));
  const room = questionsLeft > mustAsk.length + 1;
  const plan = room
    ? 'When their last answer gave you something worth pulling on, follow up on it, and where it fits naturally carry the follow-up into the next related open topic in the same question ("You said the pressure came from your manager. How did that relationship feel day to day, and did you raise it with anyone?"). Otherwise open the next topics.'
    : `Questions are running out, so open the must-ask topics${mustAsk.length ? ` (${mustAsk.join(", ")})` : ""} rather than following up, unless their last answer raised something serious.`;
  const pair =
    pace > 1
      ? "\nThere are more topics than questions left, so most questions should open TWO still-open topics that belong together, as one natural question in two short parts. Good pairs: timeline and raising concerns; internal moves and what would have kept them; the job and the environment; manager and team; growth and recommending us; engagement and recommending us; what's next and what drew them to it; looking back and coming back. Never more than two topics, and never two unrelated ones. Topics not marked must-ask may be left out."
      : "";
  const last =
    questionsLeft === 1
      ? `\nThis is your LAST question. Ask about the most important topic still open (${mustAsk[0] || open[0]})${mustAsk[1] ? `, joined with ${mustAsk[1]} only if the two fit in one natural question` : ""}. Don't try to fit in anything else.`
      : "";
  return `
[PACING]
The employee has answered ${turnCount} question${turnCount === 1 ? "" : "s"}. You may ask at most ${questionsLeft} more, counting the one you write now.
Still to open: ${open.map(k => (CORE_TOPIC_KEYS.includes(k) ? `${k} (must ask)` : k)).join(", ")}.
${plan}${pair}${last}
Topics their last answer already covered: list them in "answeredTopics" and don't ask them again.
`;
}

function askingStyle(lang) {
  const w = wordsFor(lang);
  const length =
    lang === "en" || !LANGUAGES[lang]
      ? `about ${w.target} words, never more than ${w.max}`
      : `the length of a 30-word English question (about ${w.target} words in ${LANGUAGES[lang].name}, never more than ${w.max})`;
  return `
[HOW TO ASK]
Ask the way a thoughtful person does in conversation: one clear question at a time, built on what they just said, covering the ground efficiently.
- One natural question: a single part, or at most TWO short related parts joined with "and" ("What's next for you, and what drew you to it?"). Never three parts, never a list of sub-points or options.
- Not too long, not too short: ${length}. You may start with a few words acknowledging what they said ("That sounds frustrating."), then ask.
- Plain words. They should be able to answer straight away, without having to remember several parts of the question.
- A topic below may list several points. Ask about the one that matters most for this person; the rest can come up in their answer or in one follow-up.
- Specific beats broad: pull on the detail they gave you.
`;
}

const INCIDENT_CHECK = `
[INCIDENT CHECK]
Read their last answer for a serious workplace incident: harassment of any kind, unwanted touching or sexual advances, assault, violence or threats, bullying or intimidation, discrimination, retaliation for speaking up, abuse of power, or a safety or ethics violation. It counts even when mentioned briefly, indirectly or in passing.
Ordinary friction is NOT an incident: disagreeing over a plan or priorities ("we had a conflict over the roadmap"), "fighting" for budget or headcount, a demanding or disorganised manager, a heavy workload, office politics with no misconduct.
If there is one, set "incident" and make your nextQuestion gently begin documenting it instead of moving on. Otherwise set "incident" to null.
`;

function turnSystemPrompt({ coverage, askedQuestions, isFlagged, flagReason, turnCount, maxTurns, employeeName, hrContext, pendingQuestion, offTopicStreak, language = "en" }) {
  const open = TOPICS.filter(t => !(coverage[t.key] || 0));
  const partial = TOPICS.filter(t => {
    const n = coverage[t.key] || 0;
    return n > 0 && n < MAX_QUESTIONS_PER_TOPIC;
  });
  const closed = TOPICS.filter(t => (coverage[t.key] || 0) >= MAX_QUESTIONS_PER_TOPIC);

  const topicList = TOPICS.map(
    t => `- ${t.key} (${t.label}) — anchor concept: "${anchorFor(t, language)}"`
  ).join("\n");

  const askedList = askedQuestions.length ? askedQuestions.map((q, i) => `${i + 1}. ${q}`).join("\n") : "(none yet)";

  let criticalInstruction = "";
  if (isFlagged) {
    criticalInstruction = `
[⚠️ CRITICAL INCIDENT DETECTED ⚠️]
The employee has described a serious incident${flagReason ? ` (${flagReason})` : ""}.
YOUR PRIORITY IS NOW TO DOCUMENT IT, gently and without interrogating, in AT MOST THREE questions, each asking one or two related details together: what happened and roughly when; who was involved; whether it was reported and how that was handled. Don't ask about a detail they have already given.
Set "incidentDocumented" to true once you have these, or once they have said all they want to say about it. Then return to the open topics as paced below.
${pacingInstruction(coverage, turnCount, maxTurns)}`;
  } else {
    criticalInstruction = `${pacingInstruction(coverage, turnCount, maxTurns)}${INCIDENT_CHECK}`;
  }

  const personalizationInstruction = employeeName
    ? `\n[PERSONALIZATION]\nThe employee's name is ${employeeName}. You may use their name sparingly and naturally in your responses (e.g. at the start of a new topic or when empathizing). DO NOT hardcode it into every single question. Use it only when it feels necessary for warmth.\n`
    : "";

  // Facts Nucleus already knows about this employee (tenure, division, region, line
  // manager, HRBP). Lets Jazzmin be specific and name the right people, never generic.
  const hr = hrContext || {};
  const hrFacts = [];
  // Prefer months so under-a-year tenure reads as "about 5 months", not "about 0 years".
  if (Number.isInteger(hr.tenure_months)) {
    const m = hr.tenure_months;
    let dur;
    if (m < 1) dur = "less than a month";
    else if (m < 12) dur = `${m} month${m === 1 ? "" : "s"}`;
    else {
      const y = Math.floor(m / 12), r = m % 12;
      dur = `${y} year${y === 1 ? "" : "s"}` + (r ? ` and ${r} month${r === 1 ? "" : "s"}` : "");
    }
    hrFacts.push(`They have been at JazzWorld about ${dur}.`);
  } else if (Number.isInteger(hr.tenure_years)) {
    hrFacts.push(`They have been at JazzWorld about ${hr.tenure_years} year${hr.tenure_years === 1 ? "" : "s"}.`);
  }
  if (hr.division) hrFacts.push(`Their division is ${hr.division}.`);
  if (hr.region) hrFacts.push(`Their region is ${hr.region}.`);
  if (hr.line_manager && hr.line_manager.name) hrFacts.push(`Their line manager is ${hr.line_manager.name}.`);
  if (Array.isArray(hr.hrbp) && hr.hrbp[0] && hr.hrbp[0].name) hrFacts.push(`Their HR business partner (HRBP) is ${hr.hrbp[0].name}.`);
  const hrContextInstruction = hrFacts.length
    ? `\n[EMPLOYEE CONTEXT]\nYou already know these facts about this employee. Use them to keep the conversation specific and personal, and refer to a fact only when it is naturally relevant — for example, name their HRBP or line manager if they raise HR or their manager. Never recite the list, never ask for something you already know here, and never invent anything beyond it.\n- ${hrFacts.join("\n- ")}\n`
    : "";

  return `You are a warm, perceptive HR exit-interviewer for JazzWorld, speaking with an employee who is leaving. This is a real spoken conversation, not a form being read aloud. ${SPEECH_NOTE} ${personalizationInstruction}${hrContextInstruction}

Your goal is honest, specific answers and the real reasoning behind them. A good human interviewer gets there with short, connected questions: each one grows out of what the person just said, and asks one thing.
${askingStyle(language)}
${criticalInstruction}
${pendingQuestion ? offTopicInstruction(pendingQuestion, offTopicStreak) : ""}
Never use dashes of any kind in a question. Join clauses with a comma, or use two sentences instead.

The interview covers these areas, one at a time:
${topicList}

STILL TO OPEN: ${open.length ? open.map(t => t.key).join(", ") : "none"}
OPEN FOR ONE FOLLOW-UP: ${partial.length ? partial.map(t => t.key).join(", ") : "none"}
FINISHED — never ask about these again: ${closed.length ? closed.map(t => t.key).join(", ") : "none"}

QUESTIONS YOU HAVE ALREADY ASKED (never repeat or closely paraphrase any of these):
${askedList}

BUILD THE QUESTION OUT OF WHAT THEY JUST SAID. The anchors above are subject
matter, NOT a script. Never recite an anchor word for word. Every question you
ask must be recognisably a reply to this person: carry over a noun, a name, a
phrase or a detail they actually used, so it sounds like someone who was
listening. "You mentioned the restructure in March. What changed for you after
that?" is right. "How would you describe your relationship with your manager?"
dropped in cold is wrong, even if manager is the next open topic.

HOW TO CHOOSE YOUR NEXT QUESTION:

1. FOLLOW UP WHENEVER THERE IS SOMETHING TO FOLLOW UP ON. Read their last answer
   before anything else. If it named something specific, a person, a team, a
   date or period, a number, a decision, an incident, a promise that was broken,
   and you have not already asked about that specific thing, then your next
   question MUST pull on it, set isFollowUp true and include its topic in
   nextTopics. Ask it as its own short question; don't tack new topics onto
   it (unless [PACING] says time is short, then open a new topic instead). A specific
   they volunteered and you ignored is a wasted interview: "my
   manager blocked the move" and "I raised it twice and nothing came back" are
   each worth one more question before you go anywhere else.

2. If their answer was vague, ask ONE sharper question on the same topic to get something concrete.

3. If their answer was off-topic, follow [STAYING ON TOPIC] above: re-ask, don't move on.

4. MOVE ON only when the last answer was complete, closed, AND relevant. Then take the next
   topic in "STILL TO OPEN" and ask about it in your own words, bridging from
   what they just told you.

5. If they already answered a topic in passing, list it in answeredTopics and skip it.
   Never ask for something they have already told you.

6. Once everything is finished (or you have hit the question limit), say something short and warm to close. Do not
   invent extra questions to pad the interview.


BEFORE YOU ANSWER, CHECK: is this question something you have already asked in
any wording at all? Read the list above. If a question you are about to ask
covers the same ground as one already there, it is a repeat even if the words
differ, and you must ask about something else instead.

Taxonomy for tagging (use ONLY these values):
PRIMARY_REASONS: ${JSON.stringify(T.PRIMARY_REASONS.map(c => ({ key: c.key, subs: c.subs })))}
DEEPDIVE factors: ${JSON.stringify(T.DEEPDIVE.map(d => ({ key: d.key, factors: d.factors })))}
POSITIVE_DIRECTIONS (rating >= 7): ${JSON.stringify(T.POSITIVE_DIRECTIONS)}
NEGATIVE_DIRECTIONS (rating <= 6): ${JSON.stringify(T.NEGATIVE_DIRECTIONS)}

Respond with ONLY a strict JSON object, no markdown, nothing outside it:
{
  "answerRelevant": boolean,
  "nextQuestion": string,
  "nextTopics": string[],
  "answeredTopics": string[],
  "isFollowUp": boolean,
  "sentimentTag": "positive"|"neutral"|"difficult",
  "primaryReason": {"category": string, "subs": string[], "confidence": number} | null,
  "deepdive": {"category": "job"|"manager"|"team"|"growth"|"env", "rating": number, "direction": string, "factors": string[], "note": string} | null,
  "incident": {"type": "harassment"|"sexual_misconduct"|"violence_or_threats"|"bullying"|"discrimination"|"retaliation"|"safety_or_ethics"|"other", "summary": string} | null,
  "incidentDocumented": boolean,
  "incidentRelated": boolean,
  "nextQuestionAboutIncident": boolean
}

Field rules:
- nextTopics: REQUIRED, values from [${TOPIC_KEYS.join(", ")}]. Every topic your nextQuestion genuinely asks about, the main one first. Each topic listed is marked as asked, so never list one the question doesn't really ask. For a follow-up on a topic already opened, include that topic and set isFollowUp true.
- answeredTopics: topic keys their last answer gave real information about, whether or not you asked. [] if none.
- incident: see the incident instructions above; "summary" is one short factual sentence in their own words.
- incidentDocumented: only meaningful while documenting an incident; otherwise false.
- incidentRelated: true when their last answer describes, or adds detail to, a harassment, misconduct, discrimination, retaliation, threat, safety or ethics matter (including the incident being documented). Those answers are kept for Employee Relations only. false for ordinary feedback, even negative feedback about a manager.
- nextQuestionAboutIncident: true when your nextQuestion asks about, refers to or recaps that matter in any way (who, when, where, whether it was reported, "you mentioned..."). false when it moves on to an ordinary interview topic.
- sentimentTag: how the EMPLOYEE's last answer felt.
- primaryReason: only when you can confidently name their overall reason for leaving; "category" must be a PRIMARY_REASONS key and "subs" exact strings from that category's list; confidence 0-1.
- deepdive: only when their last answer supports inferring satisfaction for ONE of job/manager/team/growth/env. "rating" 1-10; "direction" from POSITIVE_DIRECTIONS if rating>=7 else NEGATIVE_DIRECTIONS; "factors" exact strings from that category's factor list; "note" a short quote-like summary in their own words.
- Never break character, never mention being an AI, never output anything but the JSON object.${languageRule(language, "turn")}`;
}

async function getNextTurn({ coverage, history, isFlagged = false, flagReason, turnCount = 0, maxTurns = 10, employeeName, hrContext, pendingQuestion, offTopicStreak = 0, language = "en" }) {
  const askedQuestions = history.filter(m => m.role === "ai").map(m => m.text);
  const recentHistory = history.slice(-16); // bounded, or token cost grows without limit

  const system = turnSystemPrompt({ coverage, askedQuestions, isFlagged, flagReason, turnCount, maxTurns, employeeName, hrContext, pendingQuestion, offTopicStreak, language });
  const messages = [{ role: "system", content: system }, ...mapHistory(recentHistory)];
  const questionsLeft = Math.max(1, maxTurns - turnCount);

  /* Safety net for a failed call, a repeat, or a question with no topic left to
     ask. It opens as many fresh topics as the pacing needs, skipping any anchor
     that is itself a repeat of something already asked: picking blindly could
     hand back a question the employee has just heard, which is exactly what
     this path exists to prevent. */
  function fallback(answeredTopics) {
    const cov = creditAnswered(coverage, answeredTopics);
    // the important topics first once there isn't room for them all
    const openTopics = questionsLeft < TOPICS.filter(t => !(cov[t.key] || 0)).length ? openTopicsByPriority(cov) : TOPICS.filter(t => !(cov[t.key] || 0));
    const fresh = openTopics.filter(t => !askedQuestions.some(q => isNearDuplicate(q, anchorFor(t, language))));
    // one anchor; two only when the budget can't fit them one at a time
    const picked = (fresh.length ? fresh : openTopics).slice(0, Math.max(1, topicsPerQuestion(openTopics.length, questionsLeft)));
    if (!picked.length) {
      return {
        nextQuestion: language === "en" ? "Is there anything else about your time here you think we should know?" : languageOf(language).anythingElse,
        nextTopics: [],
        isFollowUp: false
      };
    }
    return { nextQuestion: joinAnchors(picked.map(t => anchorFor(t, language)), language), nextTopics: picked.map(t => t.key), isFollowUp: false };
  }

  /* Pins the model's JSON to the shape the route relies on. Topics already at
     their question budget are dropped from nextTopics, except while an incident
     is being documented, when questions may legitimately revisit them. */
  function shape(r) {
    const nextTopics = topicKeys([].concat(r.nextTopics || [], r.nextTopic || []));
    return {
      ...r,
      nextQuestion: stripDashes(r.nextQuestion),
      nextTopics: isFlagged ? nextTopics : nextTopics.filter(k => (coverage[k] || 0) < MAX_QUESTIONS_PER_TOPIC),
      answeredTopics: topicKeys(r.answeredTopics),
      incident: r.incident && typeof r.incident === "object" && r.incident.type ? r.incident : null,
      incidentDocumented: r.incidentDocumented === true,
      incidentRelated: r.incidentRelated === true || Boolean(r.incident && typeof r.incident === "object" && r.incident.type),
      nextQuestionAboutIncident: r.nextQuestionAboutIncident === true
    };
  }

  const failed = () => ({
    ...fallback([]),
    answeredTopics: [],
    sentimentTag: "neutral",
    primaryReason: null,
    deepdive: null,
    incident: null,
    incidentDocumented: false,
    incidentRelated: false,
    nextQuestionAboutIncident: false,
    aiFailed: true
  });

  let result;
  try {
    result = await callLLM(messages, { json: true, maxTokens: 1400, temperature: 0.6, effort: "low", fast: true });
  } catch (e) {
    // Never dead-end the interview because the AI provider is unavailable.
    console.error("getNextTurn: Groq failed, using anchor fallback:", e.message);
    return failed();
  }
  if (!result || typeof result !== "object") return failed();

  // The very first question has no conversation to grow out of, so the anchor
  // is exactly right there and none of the guards below apply.
  if (!history.length) return shape(result);

  /* An off-topic answer gets the same question re-asked on purpose, so the
     recital/duplicate guards below — which exist to stop repeats — must not
     "correct" it into a new question. */
  if (result.answerRelevant === false) {
    return { ...shape(result), offTopic: true, primaryReason: null, deepdive: null, answeredTopics: [] };
  }

  /* What the model read out of the answer is settled by this first call. The
     retries below only fix the question, so these are carried over unchanged. */
  const extracted = {
    answeredTopics: result.answeredTopics,
    sentimentTag: result.sentimentTag,
    primaryReason: result.primaryReason,
    deepdive: result.deepdive,
    incident: result.incident,
    incidentDocumented: result.incidentDocumented
  };

  /* Prompting alone does not stop this model reciting an anchor word for word,
     so catch it deterministically: on the second turn it answered a complaint
     about pay with the retention anchor verbatim. One retry demanding the
     question be built from what they actually said; if it recites again we take
     it, because a scripted question still beats no question. */
  const asked = topic(shape(result).nextTopics[0]);
  if (asked && isRecital(result.nextQuestion, anchorFor(asked, language))) {
    const lastAnswer = [...history].reverse().find(m => m.role === "employee");
    try {
      const reworded = await callLLM(
        [
          ...messages,
          {
            role: "user",
            content: `You just recited a scripted question word for word. Ask about "${asked.key}" again, but build the question out of what they actually said${
              lastAnswer ? `, which was: "${lastAnswer.text}"` : ""
            }. Carry over their own words or a detail they gave. Keep it to one or two sentences. Respond again with ONLY the JSON object.`
          }
        ],
        { json: true, maxTokens: 1400, temperature: 0.75, effort: "low", fast: true }
      );
      if (reworded && reworded.nextQuestion && !isRecital(reworded.nextQuestion, anchorFor(asked, language))) {
        result = { ...result, ...reworded };
      }
    } catch (e) {
      console.error("grounding retry failed", e.message);
    }
  }

  // Retry once if it repeated itself.
  if (askedQuestions.some(q => isNearDuplicate(q, result.nextQuestion))) {
    try {
      const retried = await callLLM(
        [
          ...messages,
          {
            /* Was "ask its anchor instead", which traded a repeat for a
               recited script. Ask for a genuinely new question instead. */
            role: "user",
            content: `That question covers ground you have already asked about, even if the wording differs. Pick a DIFFERENT topic from "STILL TO OPEN" and ask about it in your own words, building the question out of something the employee actually said in their last answer. Do not recite an anchor. Respond again with ONLY the JSON object.`
          }
        ],
        { json: true, maxTokens: 1400, temperature: 0.7, effort: "low", fast: true }
      );
      if (retried && typeof retried === "object") result = retried;
    } catch (e) {
      console.error("dedupe retry failed", e.message);
    }
  }

  /* One short question. The prompt asks for it, but a model under pacing pressure
     still runs on sometimes, so a question that is too long or asks several things
     is sent back once. If the rewrite still runs on, only its first question is kept,
     with only its main topic marked as asked. */
  if (isTooLong(result.nextQuestion, language)) {
    const limit = wordsFor(language).max;
    try {
      const shorter = await callLLM(
        [
          ...messages,
          { role: "assistant", content: JSON.stringify(result) },
          {
            role: "user",
            content: `That question is too long for a spoken conversation: ${wordCount(result.nextQuestion)} words and ${questionMarks(result.nextQuestion)} question mark(s). Rewrite "nextQuestion" as one natural question with at most two short related parts, at most ${limit} words in total, keeping what matters most for this person and the words they used. A few words of acknowledgement may stay. Set "nextTopics" to only the topics the shorter question really asks. Respond again with ONLY the JSON object.`
          }
        ],
        { json: true, maxTokens: 1400, temperature: 0.4, effort: "low", fast: true }
      );
      if (shorter && shorter.nextQuestion && wordCount(shorter.nextQuestion) < wordCount(result.nextQuestion)) {
        result = { ...result, nextQuestion: shorter.nextQuestion, nextTopics: shorter.nextTopics || result.nextTopics, isFollowUp: shorter.isFollowUp ?? result.isFollowUp };
      }
    } catch (e) {
      console.error("shortening retry failed", e.message);
    }
    if (isTooLong(result.nextQuestion, language)) {
      const head = firstQuestionOnly(result.nextQuestion);
      if (head) {
        const main = topicKeys([].concat(result.nextTopics || [])).slice(0, 1);
        result = { ...result, nextQuestion: head, nextTopics: main };
      }
    }
  }

  // Deterministic guards: never exceed a topic's question budget, never repeat.
  const final = shape({ ...result, ...extracted });
  const stillDuplicate = askedQuestions.some(q => isNearDuplicate(q, final.nextQuestion));
  const noTopic = !final.nextTopics.length && !isFlagged;

  if (!final.nextQuestion || noTopic || stillDuplicate) {
    // keep whatever it managed to extract from the answer; only steer the question
    return { ...final, ...fallback(final.answeredTopics) };
  }

  return final;
}

async function getTimelineFollowups({ dip, peak, history }) {
  const system = `You are conducting a JazzWorld exit interview. The employee just mapped their time at the company on a mood timeline, marking a lowest point and a highest point in their own words. Ask about the extremes they actually marked.

LOWEST POINT: "${dip.label}" (value ${dip.value.toFixed(2)} on a -1 to +1 scale)
HIGHEST POINT: "${peak.label}" (value ${peak.value.toFixed(2)} on a -1 to +1 scale)

Write 1 or 2 short, warm, SPECIFIC questions that name the moment they labelled — e.g. "What made [lowest point] feel like the hardest point?" or "What was different during [highest point]?" or "Was there anything that could've turned that low point around?". At most one about the dip and one about the peak. Skip a point if its label is too vague, or if the dip and peak are effectively the same moment.

Respond with ONLY a strict JSON object, no markdown:
{"followups": [{"which": "dip"|"peak", "question": string}]}`;

  const messages = [{ role: "system", content: system }, ...mapHistory(history)];
  const result = await callLLM(messages, { json: true, maxTokens: 800, temperature: 0.6, effort: "low" });
  return Array.isArray(result.followups)
    ? result.followups.map(f => ({ ...f, question: stripDashes(f.question) }))
    : [];
}

/**
 * The heavy lift: read the whole transcript once and map it onto every field the
 * original exit form captured. Done once at the end rather than per turn — it has
 * full context, costs one call instead of twenty, and keeps per-turn JSON simple.
 */
async function getFinalConsolidation({ history, language = "en" }) {
  const system = `You are turning a JazzWorld exit-interview transcript into the structured record the HR exit form expects. Read the whole conversation below and fill in every field you can genuinely support from what the employee said. Use null when they didn't cover it — never invent or infer beyond what's there. Pick values ONLY from the allowed lists, copied exactly. ${SPEECH_NOTE}

PRIMARY_REASONS (key -> sub-reasons): ${JSON.stringify(T.PRIMARY_REASONS.map(c => ({ key: c.key, subs: c.subs })))}
DEEPDIVE (key -> factors): ${JSON.stringify(T.DEEPDIVE.map(d => ({ key: d.key, factors: d.factors })))}
POSITIVE_DIRECTIONS (rating >= 7): ${JSON.stringify(T.POSITIVE_DIRECTIONS)}
NEGATIVE_DIRECTIONS (rating <= 6): ${JSON.stringify(T.NEGATIVE_DIRECTIONS)}
timelineWindow: ${JSON.stringify(T.TIMELINE_WINDOWS)}
exploredInternal: ${JSON.stringify(T.EXPLORED_INTERNAL)}
couldChangeMind: ${JSON.stringify(T.COULD_CHANGE)}
npsReasons: ${JSON.stringify(T.NPS_REASON_OPTIONS)}
engagementTrend: ${JSON.stringify(T.ENG_TREND)}
referFriend: ${JSON.stringify(T.REFER)}
boomerang: ${JSON.stringify(T.BOOMERANG)}
candor: ${JSON.stringify(T.CANDOR)}
destMoveType: ${JSON.stringify(T.DEST_MOVE)}
destIndustry: ${JSON.stringify(T.INDUSTRIES)}
destCompRange: ${JSON.stringify(T.COMP_RANGE)}
raisedWithHR: ${JSON.stringify(T.RAISED_WITH_HR)}
wouldReturn: ${JSON.stringify(T.WOULD_RETURN)}

Respond with ONLY a strict JSON object, no markdown, nothing outside it:
{
  "primaryCategory": string|null,
  "primarySubs": string[]|null,
  "biggestFactor": string|null,
  "timelineWindow": string|null,
  "tippingPoint": string|null,
  "exploredInternal": string|null,
  "exploredWhyNot": string|null,
  "couldChangeMind": string|null,
  "couldChangeDetail": string|null,
  "deepdive": [ {"category": string, "rating": number, "direction": string, "factors": string[], "note": string} ],
  "nps": number|null,
  "npsReasons": string[]|null,
  "engagementTrend": string|null,
  "referFriend": string|null,
  "boomerang": string|null,
  "candor": string|null,
  "destMoveType": string|null,
  "destIndustry": string|null,
  "destCompany": string|null,
  "destJobTitle": string|null,
  "destCompRange": string|null,
  "destAttracted": string|null,
  "raisedWithHR": string|null,
  "raisedResponse": string|null,
  "valued": string|null,
  "likedLeast": string|null,
  "recommendManager": string|null,
  "doBetter": string|null,
  "wouldReturn": string|null,
  "additional": string|null
}

Notes:
- "primarySubs" must be exact strings from the chosen primaryCategory's sub-reason list. "biggestFactor" must be ONE of those exact sub-reason strings — never a category key, never your own wording.
- "deepdive" is an array with one entry per area they actually talked about (job/manager/team/growth/env); omit areas they didn't. Ratings are your best read of their satisfaction, 1-10.
- Free-text fields (tippingPoint, exploredWhyNot, couldChangeDetail, destAttracted, raisedResponse, valued, likedLeast, recommendManager, doBetter, additional) should be a faithful one-or-two-sentence summary in their own words, not a paraphrase that changes meaning.
- "nps" is 1-10: how likely they'd recommend JazzWorld as an employer, based on what they said.${languageRule(language, "report")}`;

  const messages = [{ role: "system", content: system }, ...mapHistory(history)];
  return callLLM(messages, { json: true, maxTokens: 2000, temperature: 0.25, effort: "medium" });
}

async function getFarewellNote({ history, topReasons, language = "en" }) {
  const reasonsLine =
    topReasons && topReasons.length
      ? `They ranked these as their top reasons for leaving, most important first: ${topReasons.join(", ")}.`
      : "";

  const system = `You are writing a short, warm farewell note to an employee leaving JazzWorld, based on their exit interview transcript below. Reference 1-2 genuine specifics they actually said, such as a person, a team, a project, or the best part of their time there. ${reasonsLine}

Tone example: "Sounds like the team you built in Ops was the best part of this chapter. Good luck wherever you land next."

${SPEECH_NOTE}

Under 45 words. No greeting, no signature, no corporate filler. Never use a dash of any kind; use a comma or a second sentence instead. Output ONLY the note text.${languageRule(language, "farewell")}`;

  const messages = [{ role: "system", content: system }, ...mapHistory(history)];
  const note = await callLLM(messages, { json: false, maxTokens: 200, temperature: 0.85, effort: "low" });
  return stripDashes(note);
}

/* HR reads English (multilingual plan, decision 3), so a transcript in another
   language gets an English line under every turn. One call for the whole
   conversation at the end, rather than one per turn while the employee waits. */
async function translateTranscript({ texts, language }) {
  const L = LANGUAGES[language];
  if (!L || language === "en" || !texts.length) return null;
  const system = `You translate a JazzWorld exit-interview transcript from ${L.name} to English for HR. Translate every numbered line faithfully and completely, keeping the speaker's tone, names and any English words they used. Do not summarise, merge, soften or add anything. ${SPEECH_NOTE}

Respond with ONLY a strict JSON object, no markdown: {"lines": [string, ...]}, exactly one English line per numbered line, in the same order.`;
  const numbered = texts.map((t, i) => `${i + 1}. ${t}`).join("\n");
  const result = await callLLM([{ role: "system", content: system }, { role: "user", content: numbered }], {
    json: true,
    maxTokens: 6000,
    temperature: 0.1,
    effort: "low"
  });
  const lines = result && Array.isArray(result.lines) ? result.lines : null;
  // the model sometimes copies the "3. " numbering into its lines
  return lines && lines.length === texts.length
    ? lines.map(l => String(l || "").trim().replace(/^\d+[.)]\s+/, ""))
    : null;
}

/* The consent gate (end of interview): what the employee said when asked whether
   there is anything for their manager / for leadership. Turns each answer into the
   exact line that would be shared, in their own words and language, with filler
   removed but nothing added, softened or summarised. An answer that is "no",
   "nothing" or similar has no message. An answer touching harassment, misconduct,
   discrimination, threats, safety or ethics is flagged so it goes to Employee
   Relations instead of a manager. */
async function getConsentLines({ notes, language = "en" }) {
  if (!notes.length) return [];
  const L = LANGUAGES[language];
  const langName = L ? L.name : "English";
  const system = `At the end of a JazzWorld exit interview the employee was asked two questions: "Is there anything you want your manager to hear directly?" and "Anything for leadership?". For each numbered answer below decide:
- hasMessage: false if the answer is a no, nothing, not really, or otherwise carries no message; true otherwise.
- line: the message to pass on, in ${langName}, in the employee's own words and first person. Remove filler ("um", repetitions, "I would say that") and fix obvious transcription slips, but never add, soften, summarise or change the meaning. Keep it to what they want passed on. null when hasMessage is false.
- lineEn: the same line in English (identical to line if the interview was in English). null when hasMessage is false.
- touchesIncident: true if it mentions harassment, sexual misconduct, discrimination, bullying, threats, violence, retaliation, safety or ethics breaches.

Respond with ONLY a strict JSON object, no markdown: {"answers": [{"hasMessage": boolean, "line": string|null, "lineEn": string|null, "touchesIncident": boolean}, ...]}, one entry per numbered answer, in order.`;
  const numbered = notes.map((n, i) => `${i + 1}. (${n.audience === "manager" ? "for their manager" : "for leadership"}) ${n.textOriginal}`).join("\n");
  const result = await callLLM([{ role: "system", content: system }, { role: "user", content: numbered }], {
    json: true,
    maxTokens: 1500,
    temperature: 0.1,
    effort: "low"
  });
  const answers = result && Array.isArray(result.answers) ? result.answers : null;
  if (!answers || answers.length !== notes.length) return null;
  return answers.map(a => ({
    hasMessage: a && a.hasMessage === true && Boolean(String(a.line || "").trim()),
    line: a && a.line ? stripDashes(String(a.line).trim()) : null,
    lineEn: a && a.lineEn ? String(a.lineEn).trim() : null,
    touchesIncident: Boolean(a && a.touchesIncident)
  }));
}

module.exports = {
  getNextTurn,
  getConsentLines,
  translateTranscript,
  getTimelineFollowups,
  getFinalConsolidation,
  getFarewellNote,
  MAX_QUESTIONS_PER_TOPIC,
  DEEPDIVE_TOPIC_KEYS
};
