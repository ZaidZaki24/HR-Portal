require("dotenv").config();
const { WHISPER_PROMPT } = require("../vocabulary");

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
/* Groq rate-limits each model separately, and on the free tier a single
   interview turn uses over half of a model's per-minute token budget. When the
   main model is rate-limited, its smaller sibling usually still has room, which
   keeps Jazzmin conversational instead of falling back to scripted questions. */
const FALLBACK_MODEL = process.env.GROQ_FALLBACK_MODEL || "openai/gpt-oss-20b";
// Waits shorter than this are just taken; anything longer moves to the fallback model.
const SWITCH_MODEL_AFTER_MS = 3000;

/**
 * Calls the Groq chat completions API.
 * @param {Array<{role:string,content:string}>} messages
 * @param {{json?:boolean, maxTokens?:number, temperature?:number, model?:string}} opts
 */
async function callGroqOnce(messages, opts) {
  const { json, maxTokens, temperature, model } = opts;

  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    reasoning_effort: "low" // gpt-oss models spend hidden tokens "thinking"; keep that budget small so max_tokens covers the actual answer
  };
  if (json) body.response_format = { type: "json_object" };

  const res = await fetch(GROQ_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${GROQ_API_KEY}`
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq API error ${res.status}: ${errText}`);
  }

  const data = await res.json();
  const content = (data.choices?.[0]?.message?.content || "").trim();

  if (!content) {
    throw new Error("Groq returned empty content (likely truncated by max_tokens)");
  }

  if (json) {
    return JSON.parse(content); // throws on invalid JSON, caught by caller
  }
  return content;
}

const MAX_SENSIBLE_WAIT_MS = 25000; // beyond this, fail fast instead of hanging the HTTP request

const UNIT_MS = { ms: 1, s: 1000, m: 60000, h: 3600000 };

/**
 * Parses Groq's retry hint, which comes in several shapes: "142.5ms", "34.128s",
 * "1m2.208s", "8m16.8s". Note "ms" must be matched before "m" — reading "142.5ms"
 * as minutes turns a sub-second wait into a two-hour one.
 */
function rateLimitWaitMs(message) {
  if (!/429|rate_limit_exceeded/.test(message)) return null;
  const hint = message.match(/try again in\s+((?:[\d.]+\s*(?:ms|h|m|s)\s*)+)/i);
  if (!hint) return 2000;

  const parts = hint[1].matchAll(/([\d.]+)\s*(ms|h|m|s)/gi);
  let total = 0;
  let matched = false;
  for (const p of parts) {
    total += parseFloat(p[1]) * UNIT_MS[p[2].toLowerCase()];
    matched = true;
  }
  return matched ? Math.ceil(total) + 250 : 2000;
}

/**
 * Calls the Groq chat completions API. Retries on rate limits (with the
 * server-suggested backoff) and once on a JSON-mode failure (the model
 * occasionally truncates or malforms structured output on the first try).
 * @param {Array<{role:string,content:string}>} messages
 * @param {{json?:boolean, maxTokens?:number, temperature?:number}} opts
 */
async function callGroq(messages, opts = {}) {
  const { json = false, maxTokens = 600, temperature = 0.7 } = opts;

  if (!GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is not set in backend/.env");
  }

  let attemptMessages = messages;
  let attemptMaxTokens = maxTokens;
  let usedContentRetry = false;
  let model = MODEL;
  let lastErr = null;

  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      return await callGroqOnce(attemptMessages, { json, maxTokens: attemptMaxTokens, temperature, model });
    } catch (e) {
      lastErr = e;
      const wait = rateLimitWaitMs(e.message);
      if (wait !== null) {
        if (wait > SWITCH_MODEL_AFTER_MS && model !== FALLBACK_MODEL) {
          console.warn(`Groq ${model} rate-limited (~${Math.round(wait / 1000)}s); switching to ${FALLBACK_MODEL}`);
          model = FALLBACK_MODEL;
          continue;
        }
        if (wait > MAX_SENSIBLE_WAIT_MS) {
          throw new Error(
            `Groq rate/quota limit needs ~${Math.round(wait / 1000)}s to clear — that's too long to hold this request open. Try again shortly. (${e.message})`
          );
        }
        console.warn(`Groq rate-limited, waiting ${wait}ms (attempt ${attempt + 1})`);
        await new Promise(r => setTimeout(r, wait));
        continue;
      }
      if (!usedContentRetry && /invalid JSON|empty content|json_validate_failed/i.test(e.message)) {
        usedContentRetry = true;
        attemptMaxTokens = Math.max(attemptMaxTokens * 2, 400);
        attemptMessages = [
          ...messages,
          {
            role: "user",
            content: json
              ? "Your last response was not valid, complete JSON. Respond again with ONLY the single valid JSON object described above — no markdown, no commentary, nothing truncated."
              : "Your last response was empty. Respond again with the requested text — nothing else."
          }
        ];
        continue;
      }
      throw e;
    }
  }
  throw new Error(`Groq API: exceeded retry attempts — last error: ${lastErr && lastErr.message}`);
}

const GROQ_AUDIO_URL = "https://api.groq.com/openai/v1/audio/transcriptions";

/**
 * Transcribes audio buffer via Groq Whisper API (whisper-large-v3-turbo).
 * @param {Buffer} audioBuffer
 * @param {string} filename
 * @param {string} mimeType
 * @returns {Promise<string>}
 */
async function transcribeAudio(audioBuffer, filename = "audio.webm", mimeType = "audio/webm") {
  const apiKey = process.env.GROQ_API_KEY || GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not set in backend/.env");
  }

  const file = new File([audioBuffer], filename, { type: mimeType });
  const formData = new FormData();
  formData.append("file", file);
  formData.append("model", "whisper-large-v3-turbo");
  formData.append("response_format", "json");
  // spelling hint for names Whisper has never seen
  formData.append("prompt", WHISPER_PROMPT);

  const res = await fetch(GROQ_AUDIO_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    body: formData
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Groq Whisper error ${res.status}: ${errText}`);
  }

  const data = await res.json();
  return (data.text || "").trim();
}

/* Below this average log-probability a transcript is mostly guesswork: in the
   Phase 0 recordings, real answers scored -0.05 to -0.56, and noise or made-up
   text scored -0.6 to -2.9. */
const UNRELIABLE_BELOW = -0.6;

/* Given noise, Whisper can also loop on one word with high confidence ("مجھے ڈاکڑا
   ڈاکڑا ڈاکڑا ڈاکڑا"). In Phase 0 those were short and at most half distinct words;
   every real short answer was 89% or more, and long answers are allowed to repeat. */
function isLooping(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 2 && words.length <= 15 && new Set(words).size / words.length <= 0.5;
}

async function whisperOnce(apiKey, audioBuffer, filename, mimeType, model, language, prompt) {
  const formData = new FormData();
  formData.append("file", new File([audioBuffer], filename, { type: mimeType }));
  formData.append("model", model);
  formData.append("language", language);
  // Without this Groq samples, and long Urdu answers sometimes came back as invented text.
  formData.append("temperature", "0");
  formData.append("response_format", "verbose_json");
  formData.append("prompt", prompt);
  const res = await fetch(GROQ_AUDIO_URL, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: formData });
  if (!res.ok) throw new Error(`Groq Whisper error ${res.status} (${model}): ${await res.text()}`);
  const data = await res.json();
  const segments = data.segments || [];
  const spoken = segments.reduce((a, s) => a + Math.max(0.01, s.end - s.start), 0) || 1;
  const confidence = segments.length
    ? segments.reduce((a, s) => a + s.avg_logprob * Math.max(0.01, s.end - s.start), 0) / spoken
    : -Infinity;
  const text = (data.text || "").trim();
  return { model, text, confidence, words: text.split(/\s+/).filter(Boolean).length };
}

/**
 * Speech-to-text for an interview in another language (Urdu, Turkish).
 *
 * Phase 0 found that each Whisper model sometimes drops the start of a long
 * answer, and not always the same one, so both run side by side and the fuller
 * transcript wins. One that is mostly guesswork is ignored; if both are, nothing
 * is returned and the employee is asked to say it again.
 */
async function transcribeInLanguage(audioBuffer, filename, mimeType, language, prompt) {
  const apiKey = process.env.GROQ_API_KEY || GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set in backend/.env");
  const results = await Promise.allSettled(
    ["whisper-large-v3-turbo", "whisper-large-v3"].map(model =>
      whisperOnce(apiKey, audioBuffer, filename, mimeType, model, language, prompt)
    )
  );
  const ok = results.filter(r => r.status === "fulfilled").map(r => r.value);
  if (!ok.length) throw results[0].reason;
  const usable = ok.filter(r => r.text && r.confidence >= UNRELIABLE_BELOW && !isLooping(r.text));
  if (!usable.length) return "";
  return usable.reduce((best, r) => (r.words > best.words ? r : best)).text;
}

module.exports = { callGroq, transcribeAudio, transcribeInLanguage, MODEL };

