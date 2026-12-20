const Anthropic = require("@anthropic-ai/sdk");

/* Claude, via the official Anthropic SDK: the interviewer in production.
   ANTHROPIC_MODEL overrides the model (e.g. claude-sonnet-5-5 or
   claude-haiku-5-5 for lower latency and cost). */
const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";

let client = null;
function getClient() {
  // timeout is per attempt; the SDK retries 429s, 5xx and dropped connections twice
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 60000, maxRetries: 2 });
  return client;
}

// Spoken interview turns are waited on live, so ask for the answer to start quickly.
const LATENCY_NOTE = "\n\nLatency-sensitive; begin your visible answer immediately.";

/* The interview code speaks in one message list: an optional leading
   {role:"system"}, then the transcript, which opens with Jazzmin's question.
   The Messages API takes the system prompt separately and needs the first turn
   to be the user's, so the opening is anchored with a short user line. */
function toAnthropic(messages) {
  const system = messages[0] && messages[0].role === "system" ? messages[0].content : undefined;
  const turns = messages
    .filter(m => m.role !== "system")
    .map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "") }));
  if (!turns.length || turns[0].role !== "user") turns.unshift({ role: "user", content: "(The exit interview has started.)" });
  /* A transcript that ends on Jazzmin's own line (the summary and farewell note
     read the finished interview) would be taken as a prefill to continue, which
     current models reject with a 400. Hand the turn back explicitly. */
  if (turns[turns.length - 1].role === "assistant") {
    turns.push({ role: "user", content: "(End of transcript. Respond as instructed in the system prompt.)" });
  }
  return { system, turns };
}

/* Prompted (not schema-constrained) JSON, as the existing prompts ask for it.
   Tolerates a ```json fence or a sentence around the object. */
function parseJsonObject(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error(`Claude returned invalid JSON: ${cleaned.slice(0, 120)}`);
  }
}

/**
 * Same contract as callGroq: returns parsed JSON when opts.json, else text.
 * @param {Array<{role:string,content:string}>} messages
 * @param {{json?:boolean, effort?:"low"|"medium"|"high", fast?:boolean}} opts
 */
async function callClaude(messages, opts = {}) {
  const { json = false, effort = "low", fast = false } = opts;
  const { system, turns } = toAnthropic(messages);

  /* Opus 5.5 always thinks; effort sets how much. "default" fallbacks re-run a
     request a safety classifier declines on Anthropic's recommended model, inside
     the same call, rather than failing an employee's turn. */
  const startedAt = Date.now();
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort },
    ...(system ? { system: fast ? system + LATENCY_NOTE : system } : {}),
    messages: turns
  });

  // Numbers only, never content: latency and token use, for cost and speed tracking.
  const u = response.usage || {};
  console.log(
    `claude ${response.model} effort=${effort} ${Date.now() - startedAt}ms in=${u.input_tokens} out=${u.output_tokens} stop=${response.stop_reason}`
  );

  if (response.stop_reason === "refusal") {
    const category = response.stop_details && response.stop_details.category;
    throw new Error(`Claude declined the request (refusal${category ? `: ${category}` : ""})`);
  }
  const text = response.content
    .filter(b => b.type === "text")
    .map(b => b.text)
    .join("")
    .trim();
  if (!text) throw new Error(`Claude returned no text (stop_reason ${response.stop_reason})`);
  return json ? parseJsonObject(text) : text;
}

module.exports = { callClaude, MODEL };
