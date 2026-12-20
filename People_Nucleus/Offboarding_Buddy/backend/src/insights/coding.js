/* Coding a finished interview for HR insight, in three steps:
     1. evidence coding (AI): drivers with push/pull, controllability, confidence and
        quotes; the stated reason vs the underlying one; events; what would have kept
        them; manager signal; destination; alumni posture; candour.
     2. validation and context fusion (code): every quote must really be in the
        message it cites, codes must be known, and HR facts are joined in (facts.js).
     3. diagnosis (AI): the short written headline, built only from those facts; a
        number that isn't in a fact sends it back, and after two misses a fixed
        template is used.
   The model reads the HR record view only (never a message routed to Employee
   Relations), in English, with the employee's name taken out. */

const { callLLM, activeModel } = require("../services/llm");
const tx = require("./taxonomy");

const PROMPT_VERSION = "coding-2026-11-v1";
const ENUM = {
  pushPull: ["push", "pull"],
  controllable: ["yes", "partly", "no"],
  gap: ["high", "medium", "low", "none"],
  level: ["up", "same", "down", "unknown"],
  signal: ["high", "medium", "low", "unknown"]
};

// ---- the transcript the model reads -------------------------------------------
const norm = s =>
  String(s || "")
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\s ]+/g, " ")
    .replace(/[.,!?;:"]+$/g, "")
    .trim();

function nameTokens(name) {
  return String(name || "")
    .split(/\s+/)
    .map(t => t.replace(/[^\p{L}]/gu, ""))
    .filter(t => t.length >= 3);
}
function anonymise(text, tokens) {
  let s = String(text || "");
  for (const t of tokens) s = s.replace(new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "[name]");
  return s;
}

/** Record messages only, English, numbered by Message.seq, with minute stamps. */
function transcriptFor(interview, messages) {
  const tokens = nameTokens(interview.employeeName);
  const start = new Date(interview.startedAt).getTime();
  const lines = [];
  const bySeq = new Map();
  for (const m of messages) {
    if (m.visibility === "er_only") continue;
    const text = anonymise(m.textEn || m.text, tokens);
    const minute = Math.max(0, Math.round((new Date(m.createdAt).getTime() - start) / 60000));
    bySeq.set(m.seq, { role: m.role, text, original: m.text, minute, id: m.id });
    lines.push(`[m${m.seq}] (min ${minute}) ${m.role === "ai" ? "Interviewer" : "Employee"}: ${text}`);
  }
  // so "in August" or "after the July review" can be dated
  const day = new Date(interview.completedAt || interview.startedAt).toISOString().slice(0, 10);
  lines.unshift(`Interview date: ${day}. A month the employee names without a year is the latest such month on or before this date.`);
  return { text: lines.join("\n"), bySeq };
}

// ---- step 1: evidence coding ---------------------------------------------------
function codingPrompt() {
  return `You code finished exit interviews for JazzWorld's HR team. You read one transcript and return a strict JSON reading of WHY the person left, with evidence. You never invent: everything comes from what the employee said.

DRIVER CODES (use only these): ${tx.DRIVERS.map(d => `${d.code} = ${d.label} (${d.hint})`).join("; ")}.
LEVER CODES for "would have stayed if": ${tx.LEVER_CODES.join(", ")}.
EVENT TYPES: ${tx.EVENT_TYPES.join(", ")}.

Rules:
- drivers: 1 to 4, ranked by how much they drove the decision (rank 1 = the main one). push = something at JazzWorld pushing them out; pull = something outside drawing them away. controllable: could JazzWorld have changed it (yes, partly, no). confidence 0 to 1: how sure the transcript makes you (0.9 = said clearly and repeatedly, 0.6 = implied or said once). "summary" is the facts behind it in at most 8 words, like "34 months, two moves declined". evidence: 1 to 3 items, each {"m": message number, "quote": the employee's EXACT words copied from that message, 4 to 25 words}.
- stated: what they FIRST gave as the reason when asked, its message number, and whether that stated reason is push or pull.
- gap: does the stated reason differ from the underlying one (rank 1)? high = different code AND push/pull flips (e.g. stated "a better opportunity", really progression); medium = different code; low = same code, different emphasis; none = the same. "note" says it in one sentence.
- events: dated things on the way out, in order: the trigger (the moment it tipped), when they started looking, offers, resigning, manager changes, internal applications declined, pay reviews, stay conversations, counter-offers. "when" = their words ("in August"); "dateGuess" = "YYYY-MM" whenever they name or clearly imply a month ("in August", "two weeks after the July review" = the month after July), using the interview date for the year; null only when there's no month at all. "label" = 2 to 6 words.
- wouldHaveStayed: the lever that would have kept them, in their terms. "detail" is one short sentence. NOTHING if they say nothing would have; UNCLEAR if it never came up.
- counterOffer: made true/false/null (null = not discussed), pct, outcome accepted/declined/null.
- managerSignal: support, feedback, development, fairness, availability, each high/medium/low/unknown from what they said about their line manager, with "read" = one sentence reading it (neglect vs conflict, inherited problems...). All unknown if they never discussed the manager.
- destination: type of employer (e.g. "digital bank", "telco competitor", "overseas, Gulf"), employer name if said, role, levelChange up/same/down/unknown, upliftPct (number, pay increase they said they're getting) or null, country.
- alumni: wouldReturn 0-10 (null if not discussed) with the condition, recommend 0-10 (null if not discussed).
- verbatims: up to 5 short, telling quotes, each {"code", "m", "quote" exact words, "positive": true for something good about JazzWorld}.
- candour: score 1-10 (9-10 open and specific throughout; 7-8 open on most, guarded on one area; 5-6 general with few specifics; 4 or less deflecting), "note" one sentence, deflections [{"topic", "m"}].
- topicsDeclined: topics they declined to discuss.

Respond with ONLY this JSON object:
{"drivers":[{"code","rank","pushPull","controllable","confidence","summary","evidence":[{"m","quote"}]}],
 "stated":{"text","m","pushPull"},
 "gap":{"level","note"},
 "events":[{"type","when","dateGuess","label","m"}],
 "wouldHaveStayed":{"lever","detail","m"},
 "counterOffer":{"made","pct","outcome"},
 "managerSignal":{"support","feedback","development","fairness","availability","read"},
 "destination":{"type","employer","role","levelChange","upliftPct","country"},
 "alumni":{"wouldReturn","condition","recommend"},
 "verbatims":[{"code","m","quote","positive"}],
 "candour":{"score","note","deflections":[{"topic","m"}]},
 "topicsDeclined":[]}`;
}

const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);
const num = (v, lo, hi) => (typeof v === "number" && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
const clean = s => (typeof s === "string" ? s.trim().slice(0, 400) : null);

/** A quote counts only if it is really in the employee message it cites ("..." joins parts). */
function quoteIn(quote, msg) {
  if (!quote || !msg || msg.role !== "employee") return false;
  const hay = norm(msg.text);
  const parts = String(quote).split(/\s*(?:\.\.\.|…)\s*/).map(norm).filter(p => p.length >= 3);
  if (!parts.length) return false;
  let at = 0;
  for (const p of parts) {
    const i = hay.indexOf(p, at);
    if (i < 0) return false;
    at = i + p.length;
  }
  return true;
}

/** Checks the model's coding against the transcript; returns the kept coding and what was dropped. */
function validateCoding(raw, bySeq) {
  const problems = [];
  const evidence = (list, ctx) =>
    (Array.isArray(list) ? list : [])
      .map(e => ({ m: Number(e && e.m), quote: clean(e && e.quote) }))
      .filter(e => {
        const ok = quoteIn(e.quote, bySeq.get(e.m));
        if (!ok) problems.push(`${ctx}: the quote "${(e.quote || "").slice(0, 60)}" is not in employee message m${e.m}`);
        return ok;
      });

  const drivers = (Array.isArray(raw && raw.drivers) ? raw.drivers : [])
    .filter(d => {
      const ok = d && tx.DRIVER_CODES.includes(d.code);
      if (!ok) problems.push(`unknown driver code ${d && d.code}`);
      return ok;
    })
    .map(d => ({
      code: d.code,
      rank: Number(d.rank) || 99,
      pushPull: pick(d.pushPull, ENUM.pushPull, "push"),
      controllable: pick(d.controllable, ENUM.controllable, "partly"),
      confidence: num(Number(d.confidence), 0, 1) ?? 0.5,
      summary: clean(d.summary),
      evidence: evidence(d.evidence, `driver ${d.code}`)
    }))
    .sort((a, b) => a.rank - b.rank)
    .filter((d, i, all) => all.findIndex(x => x.code === d.code) === i)
    .slice(0, 4)
    .map((d, i) => ({ ...d, rank: i + 1 }));
  if (!drivers.length) problems.push("no valid driver");
  drivers.forEach(d => !d.evidence.length && problems.push(`driver ${d.code} has no valid evidence`));

  const ms = (raw && raw.managerSignal) || {};
  const dest = (raw && raw.destination) || {};
  const al = (raw && raw.alumni) || {};
  const co = (raw && raw.counterOffer) || {};
  const wh = (raw && raw.wouldHaveStayed) || {};
  const st = (raw && raw.stated) || {};
  const cand = (raw && raw.candour) || {};
  const validM = m => (bySeq.has(Number(m)) ? Number(m) : null);

  const coding = {
    drivers,
    stated: { text: clean(st.text), m: validM(st.m), pushPull: pick(st.pushPull, ENUM.pushPull, null) },
    gap: { level: pick(raw && raw.gap && raw.gap.level, ENUM.gap, "none"), note: clean(raw && raw.gap && raw.gap.note) },
    events: (Array.isArray(raw && raw.events) ? raw.events : [])
      .filter(e => e && tx.EVENT_TYPES.includes(e.type))
      .map(e => ({ type: e.type, when: clean(e.when), dateGuess: /^\d{4}-\d{2}(-\d{2})?$/.test(String(e.dateGuess || "")) ? e.dateGuess : null, label: clean(e.label) || e.type.replace(/_/g, " "), m: validM(e.m) }))
      .slice(0, 12),
    wouldHaveStayed: { lever: pick(wh.lever, tx.LEVER_CODES, "UNCLEAR"), detail: clean(wh.detail), m: validM(wh.m) },
    counterOffer: { made: co.made === true ? true : co.made === false ? false : null, pct: num(Number(co.pct), -100, 500), outcome: pick(co.outcome, ["accepted", "declined"], null) },
    managerSignal: {
      support: pick(ms.support, ENUM.signal, "unknown"),
      feedback: pick(ms.feedback, ENUM.signal, "unknown"),
      development: pick(ms.development, ENUM.signal, "unknown"),
      fairness: pick(ms.fairness, ENUM.signal, "unknown"),
      availability: pick(ms.availability, ENUM.signal, "unknown"),
      read: clean(ms.read)
    },
    destination: { type: clean(dest.type), employer: clean(dest.employer), role: clean(dest.role), levelChange: pick(dest.levelChange, ENUM.level, "unknown"), upliftPct: num(Number(dest.upliftPct), -100, 500), country: clean(dest.country) },
    alumni: { wouldReturn: num(Number(al.wouldReturn), 0, 10), condition: clean(al.condition), recommend: num(Number(al.recommend), 0, 10) },
    verbatims: (Array.isArray(raw && raw.verbatims) ? raw.verbatims : [])
      .map(v => ({ code: tx.DRIVER_CODES.includes(v && v.code) ? v.code : null, m: Number(v && v.m), quote: clean(v && v.quote), positive: Boolean(v && v.positive) }))
      .filter(v => {
        const ok = quoteIn(v.quote, bySeq.get(v.m));
        if (!ok) problems.push(`verbatim "${(v.quote || "").slice(0, 60)}" is not in employee message m${v.m}`);
        return ok;
      })
      .slice(0, 5),
    candour: {
      score: num(Number(cand.score), 1, 10),
      note: clean(cand.note),
      deflections: (Array.isArray(cand.deflections) ? cand.deflections : []).map(d => ({ topic: clean(d && d.topic), m: validM(d && d.m) })).filter(d => d.topic).slice(0, 5)
    },
    topicsDeclined: (Array.isArray(raw && raw.topicsDeclined) ? raw.topicsDeclined : []).map(clean).filter(Boolean).slice(0, 6)
  };
  // Null out JSON-null numbers that Number() turned into 0
  if (raw && raw.destination && raw.destination.upliftPct == null) coding.destination.upliftPct = null;
  if (raw && raw.counterOffer && raw.counterOffer.pct == null) coding.counterOffer.pct = null;
  if (raw && raw.alumni && raw.alumni.wouldReturn == null) coding.alumni.wouldReturn = null;
  if (raw && raw.alumni && raw.alumni.recommend == null) coding.alumni.recommend = null;
  if (raw && raw.candour && raw.candour.score == null) coding.candour.score = null;
  return { coding, problems, usable: drivers.length > 0 && drivers.every(d => d.evidence.length) };
}

async function codeTranscript(transcript, bySeq) {
  const messages = [
    { role: "system", content: codingPrompt() },
    { role: "user", content: `TRANSCRIPT\n${transcript}` }
  ];
  let raw = await callLLM(messages, { json: true, effort: "medium", maxTokens: 4000, temperature: 0.2 });
  let result = validateCoding(raw, bySeq);
  if (!result.usable || result.problems.length > 2) {
    // one repair: say exactly what didn't check out
    raw = await callLLM(
      [...messages, { role: "assistant", content: JSON.stringify(raw) }, { role: "user", content: `Some of that doesn't check against the transcript:\n- ${result.problems.slice(0, 12).join("\n- ")}\nFix it: every quote must be copied exactly from the employee message it cites. Respond again with ONLY the JSON object.` }],
      { json: true, effort: "medium", maxTokens: 4000, temperature: 0.1 }
    );
    const second = validateCoding(raw, bySeq);
    if (second.usable || !result.usable) result = second;
  }
  return result;
}

// ---- step 3: the written diagnosis ---------------------------------------------
const NUMBER = /[+-]?\d+(?:[.,]\d+)?%?/g;
// words that show a headline's first sentence names the main reason it was given
const DRIVER_WORDS = {
  PROG: /progress|promot|career|path|growth|stall|stuck|level|L\d/i,
  MGR: /manager|boss|line manager|lead\b/i,
  COMP: /pay|money|salary|compensation|offer|increment|raise|financial|income|commission/i,
  CULTURE: /culture|team|politic|belong|colleague/i,
  WLB: /hours|workload|weekend|shift|night|balance|pressure|late|load/i,
  ROLE: /role|work itself|the work|learning|maintenance|scope|ownership/i,
  LND: /learn|training|certif|skill/i,
  RECOG: /recogni|credit|unseen|noticed|appreciat/i,
  TOOLS: /tool|system|manual|process|approval/i,
  LEAD: /leadership|direction|restructur|strategy|reversal/i,
  EDU: /stud|degree|education|masters|mba/i,
  PERS: /family|personal|health|reloc|home|father|mother/i,
  ENTRE: /startup|start-up|own (company|business|venture)|found/i
};
const firstSentence = s => String(s || "").split(/(?<=[.!?])\s/)[0];
const numbersIn = s => (String(s || "").match(NUMBER) || []).map(n => n.replace(/^[+]/, "").replace(",", "."));

function diagnosisPrompt(firstName) {
  return `You write the headline of one exit record for JazzWorld HR, in the plain, direct voice of a sharp HR analyst. Example of the voice: "She left over progression. A manager change made it worse. The offer was the exit, not the reason."

Write from the FACTS and the CODING you are given, nothing else. Refer to the person as ${firstName ? `"${firstName}" or "they"` : `"they"`}, never "he" or "she".
- headline: at most 3 short sentences, under 30 words in all, naming the underlying reason first and what made it worse. No numbers unless they appear in the facts.
- stayedTitle: what would have kept them, as a short phrase ending in a full stop ("A dated path to L4."), or "" if unclear.
- stayedNote: one short sentence of context for it (e.g. what would NOT have worked, a declined counter-offer), or "".
- statedNote: one sentence on the stated vs underlying reason if there is a gap, else "".
- timelineNote: one sentence about the window between trigger and resignation if there is one ("The amber stretch is the nine weeks we could have acted in. Nobody did."), else "".
Every number you write must appear in the facts. Respond with ONLY: {"headline","stayedTitle","stayedNote","statedNote","timelineNote"}`;
}

function templateDiagnosis(coding, f) {
  const d = coding.drivers || [];
  const name = l => tx.driverLabel(l).toLowerCase();
  const headline = d.length
    ? `Left over ${name(d[0].code)}.${d[1] ? ` ${tx.driverLabel(d[1].code)} added to it.` : ""}${d[0].pushPull === "push" && d.some(x => x.pushPull === "pull") ? " The offer was the exit, not the reason." : ""}`
    : "The reason for leaving isn't clear from the interview.";
  const lever = coding.wouldHaveStayed && coding.wouldHaveStayed.lever;
  return {
    headline,
    stayedTitle: lever && !["UNCLEAR", "NOTHING"].includes(lever) ? `${tx.leverLabel(lever)}.` : lever === "NOTHING" ? "Nothing, by their account." : "",
    stayedNote: coding.wouldHaveStayed && coding.wouldHaveStayed.detail ? coding.wouldHaveStayed.detail : "",
    statedNote: coding.gap && ["high", "medium"].includes(coding.gap.level) ? coding.gap.note || "" : "",
    timelineNote: f.lagWeeks != null ? `The amber stretch is the ${f.lagWeeks} weeks we could have acted in.${f.stayConversation === "no" ? " Nobody did." : ""}` : "",
    template: true
  };
}

async function writeDiagnosis(coding, f, firstName) {
  const allowed = new Set(
    [...f.facts.map(x => x.text), ...(coding.drivers || []).map(d => d.summary), coding.wouldHaveStayed && coding.wouldHaveStayed.detail, coding.destination && String(coding.destination.upliftPct)]
      .flatMap(numbersIn)
  );
  const payload = {
    facts: f.facts.map(x => x.text),
    coding: {
      drivers: coding.drivers.map(d => ({ code: d.code, label: tx.driverLabel(d.code), pushPull: d.pushPull, summary: d.summary })),
      stated: coding.stated,
      gap: coding.gap,
      wouldHaveStayed: { lever: tx.leverLabel(coding.wouldHaveStayed.lever), detail: coding.wouldHaveStayed.detail },
      counterOffer: coding.counterOffer,
      destination: coding.destination
    }
  };
  const messages = [{ role: "system", content: diagnosisPrompt(firstName) }, { role: "user", content: JSON.stringify(payload) }];
  for (let attempt = 0; attempt < 2; attempt++) {
    let out;
    try {
      out = await callLLM(messages, { json: true, effort: "medium", maxTokens: 800, temperature: 0.4 });
    } catch (e) {
      break;
    }
    if (!out || typeof out.headline !== "string" || !out.headline.trim()) continue;
    const text = ["headline", "stayedTitle", "stayedNote", "statedNote", "timelineNote"].map(k => (typeof out[k] === "string" ? out[k] : "")).join(" ");
    const bad = numbersIn(text).filter(n => !allowed.has(n) && !allowed.has(n.replace(/%$/, "")) && !["1", "2", "3"].includes(n));
    const main = coding.drivers[0] && coding.drivers[0].code;
    const namesMain = !main || !DRIVER_WORDS[main] || DRIVER_WORDS[main].test(firstSentence(out.headline));
    // words for numbers are fine ("nine weeks"); digits must come from a fact
    if (!bad.length && namesMain && !/\b(he|she|him|her|his|hers)\b/i.test(text)) {
      return { headline: out.headline.trim(), stayedTitle: (out.stayedTitle || "").trim(), stayedNote: (out.stayedNote || "").trim(), statedNote: (out.statedNote || "").trim(), timelineNote: (out.timelineNote || "").trim(), template: false };
    }
    messages.push({ role: "assistant", content: JSON.stringify(out) }, { role: "user", content: `${bad.length ? `These numbers are not in the facts: ${bad.join(", ")}. ` : ""}${!namesMain ? `The first sentence must name the main reason, ${tx.driverLabel(main)} (rank 1 in the coding). ` : ""}${/\b(he|she|him|her|his|hers)\b/i.test(text) ? "Don't use he or she. " : ""}Rewrite. Respond with ONLY the JSON object.` });
  }
  return templateDiagnosis(coding, f);
}

module.exports = {
  PROMPT_VERSION,
  transcriptFor,
  codeTranscript,
  validateCoding,
  quoteIn,
  writeDiagnosis,
  templateDiagnosis,
  numbersIn,
  activeModel
};
