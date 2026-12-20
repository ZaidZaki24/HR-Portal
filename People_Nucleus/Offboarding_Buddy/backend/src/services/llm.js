const Anthropic = require("@anthropic-ai/sdk");
const { callClaude, MODEL: CLAUDE_MODEL } = require("./claude");
const { callGroq, MODEL: GROQ_MODEL } = require("./groq");

/* One entry point for the interviewer's AI calls. Claude (Anthropic) runs the
   interview whenever ANTHROPIC_API_KEY is set; without it, Groq does, as before.
   Groq stays configured either way: it is the speech-to-text fallback (Whisper,
   which Claude doesn't offer), and the backup if a Claude call fails. */
const useClaude = () => Boolean(process.env.ANTHROPIC_API_KEY);
const hasGroq = () => Boolean(process.env.GROQ_API_KEY);

function describe(e) {
  if (e instanceof Anthropic.AuthenticationError) return "invalid ANTHROPIC_API_KEY";
  if (e instanceof Anthropic.RateLimitError) return "rate limited";
  if (e instanceof Anthropic.APIConnectionError) return "connection failed";
  if (e instanceof Anthropic.APIError) return `API error ${e.status}`;
  return e.message;
}

/** Same contract as callGroq / callClaude. */
async function callLLM(messages, opts = {}) {
  if (!useClaude()) return callGroq(messages, opts);
  try {
    return await callClaude(messages, opts);
  } catch (e) {
    // The SDK has already retried what's retryable; keep the interview moving on Groq.
    if (!hasGroq()) throw e;
    console.error(`Claude call failed (${describe(e)}); answering this one with Groq`);
    return callGroq(messages, opts);
  }
}

function activeModel() {
  return useClaude() ? `anthropic:${CLAUDE_MODEL}` : `groq:${GROQ_MODEL}`;
}

module.exports = { callLLM, activeModel };
