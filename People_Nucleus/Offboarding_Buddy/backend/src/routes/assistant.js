/* Jazzmin in the HR console: the voice assistant (src/assistant/). Mounted under /api/admin:
     POST /assistant              one turn: { messages, page } -> answer, screen to open, action to confirm
     POST /assistant/voice-token  an Anam session for Jazzmin's voice (the face is never shown)
     POST /assistant/transcribe   the user's spoken question -> text (Groq Whisper)
   Every call needs a console sign-in; what Jazzmin can see is the caller's scope. */
const express = require("express");
const router = express.Router();
const { requireConsole, audit } = require("../access");
const { runAgent } = require("../assistant/agent");
const { discriminatoryRequest, REFUSAL } = require("../assistant/guard");
const { transcribeAudio } = require("../services/groq");

const anyRole = requireConsole();
const ANAM_TOKEN_URL = "https://api.anam.ai/v1/auth/session-token";

router.post("/assistant", anyRole, async (req, res) => {
  try {
    const messages = Array.isArray(req.body && req.body.messages) ? req.body.messages.filter(m => m && m.content) : [];
    const last = messages[messages.length - 1];
    if (!last || last.role !== "user") return res.status(400).json({ error: "say something first" });
    // Refuse discriminatory segmentation before it ever reaches the model.
    if (discriminatoryRequest(last.content)) {
      audit(req.user, "ask_jazzy_console", "assistant", null, { question: String(last.content).slice(0, 500), answer: REFUSAL, refused: "protected_characteristic" });
      return res.json({ say: REFUSAL, detail: null, table: null, navigate: null, action: null, suggestions: [], steps: [] });
    }
    const answer = await runAgent({ user: req.user, messages, page: req.body.page || {} });
    // the question and what Jazzmin said back, so a conversation can be reviewed later
    audit(req.user, "ask_jazzy_console", "assistant", null, {
      question: String(last.content).slice(0, 500),
      answer: String(answer.say || "").slice(0, 600),
      opened: answer.navigate ? [answer.navigate.tab, answer.navigate.recordId].filter(Boolean).join(" ") : null,
      tab: req.body.page && req.body.page.tab
    });
    res.json(answer);
  } catch (e) {
    console.error("assistant", e);
    res.status(500).json({ error: "Jazzmin couldn't answer just now. Try again in a moment." });
  }
});

// Jazzmin's voice: the same persona and English voice as in the interview, shown as an orb.
// ANAM_ASSISTANT_VOICE_ID can give the console a different voice; the old ANAM_JAZZY_VOICE_ID still works.
router.post("/assistant/voice-token", anyRole, async (req, res) => {
  const apiKey = process.env.ANAM_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "voice isn't configured" });
  try {
    const r = await fetch(ANAM_TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ personaConfig: { name: process.env.ANAM_PERSONA_NAME || "Jazzmin", avatarId: process.env.ANAM_AVATAR_ID, voiceId: process.env.ANAM_ASSISTANT_VOICE_ID || process.env.ANAM_JAZZY_VOICE_ID || process.env.ANAM_VOICE_ID, llmId: "CUSTOMER_CLIENT_V1" } })
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.sessionToken) {
      console.error("assistant voice token failed", r.status, body);
      return res.status(502).json({ error: "voice unavailable" });
    }
    res.json({ sessionToken: body.sessionToken });
  } catch (e) {
    console.error("assistant voice token error", e.message);
    res.status(502).json({ error: "voice unavailable" });
  }
});

router.post("/assistant/transcribe", anyRole, express.raw({ type: ["audio/*", "application/octet-stream"], limit: "10mb" }), async (req, res) => {
  try {
    if (!req.body || !req.body.length) return res.status(400).json({ error: "no audio" });
    const mimeType = (req.headers["content-type"] || "audio/webm").split(";")[0].trim();
    const ext = mimeType.includes("mp4") ? "mp4" : mimeType.includes("ogg") ? "ogg" : mimeType.includes("wav") ? "wav" : "webm";
    const text = await transcribeAudio(req.body, `assistant.${ext}`, mimeType);
    res.json({ text: String(text || "").trim() });
  } catch (e) {
    console.error("assistant transcribe", e.message);
    res.status(500).json({ error: "couldn't hear that; try again or type it" });
  }
});

module.exports = router;
