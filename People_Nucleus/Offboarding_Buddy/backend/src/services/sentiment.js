/* Dedicated sentiment model.
 *
 * Sentiment used to be a side-field on the interviewer LLM's JSON response, which
 * made it a by-product of a model optimised for asking the next question — it
 * tagged nearly every answer "difficult" once the conversation turned negative,
 * regardless of what the individual answer actually said.
 *
 * This runs a purpose-trained classifier instead (twitter-roberta-base-sentiment-
 * latest, 3-class, via transformers.js/ONNX) locally in-process: no API key, no
 * rate limit, and a per-answer read that is independent of the conversation's
 * overall mood.
 */
const MODEL = "Xenova/twitter-roberta-base-sentiment-latest";
// The classifier's own labels → the three tags the product uses everywhere.
const LABEL_MAP = { negative: "difficult", neutral: "neutral", positive: "positive" };
const DEFAULT_TAG = "neutral";

let pipeline, env;
let transformersLoaded = false;

let pipePromise = null;
function getPipe() {
  if (process.env.SKIP_SENTIMENT_MODEL === "true") {
    return Promise.reject(new Error("Skipping sentiment model (SKIP_SENTIMENT_MODEL=true)"));
  }

  if (!transformersLoaded) {
    const x = require("@xenova/transformers");
    pipeline = x.pipeline;
    env = x.env;
    env.allowLocalModels = false;
    transformersLoaded = true;
  }

  if (!pipePromise) {
    pipePromise = pipeline("sentiment-analysis", MODEL).catch(e => {
      // Reset so a transient download failure doesn't poison every later call.
      pipePromise = null;
      throw e;
    });
  }
  return pipePromise;
}

/* Load the weights ahead of the first answer so an employee never waits on the
   ~13s cold start mid-interview. Failure here is not fatal — classify() falls
   back to neutral and the interview continues. */
function warmUp() {
  if (process.env.SKIP_SENTIMENT_MODEL === "true") {
    console.log("Sentiment model disabled (SKIP_SENTIMENT_MODEL=true); using a neutral fallback.");
    return;
  }
  getPipe()
    .then(() => console.log("sentiment model ready:", MODEL))
    .catch(e => console.error("sentiment model failed to load, defaulting to neutral:", e.message));
}

/**
 * @returns {Promise<{tag: 'positive'|'neutral'|'difficult', score: number|null}>}
 */
async function classify(text) {
  const input = String(text || "").trim();
  if (!input || process.env.SKIP_SENTIMENT_MODEL === "true") return { tag: DEFAULT_TAG, score: null };
  try {
    const pipe = await getPipe();
    // truncation keeps long spoken answers inside the model's 512-token window
    const out = await pipe(input, { truncation: true });
    const top = Array.isArray(out) ? out[0] : out;
    const tag = LABEL_MAP[String(top && top.label || "").toLowerCase()] || DEFAULT_TAG;
    return { tag, score: typeof top?.score === "number" ? top.score : null };
  } catch (e) {
    console.error("sentiment classify failed:", e.message);
    return { tag: DEFAULT_TAG, score: null };
  }
}

module.exports = { classify, warmUp, MODEL };
