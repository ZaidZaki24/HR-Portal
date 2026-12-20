const express = require("express");
const router = express.Router();
const { resolveLanguage } = require("../languages");
const { requireEmployee } = require("../entraAuth");

/* Anam session tokens.
 *
 * The API key never reaches the browser: the client asks us for a short-lived
 * session token and we mint it here.
 *
 * The persona is deliberately configured "brainless" (llmId CUSTOMER_CLIENT_V1):
 * Anam supplies Jazzmin's face and voice, but WE decide every word she says. The
 * questions come from the 14 survey topics our own backend tracks, so the avatar
 * must not run a conversation of its own.
 */
const ANAM_TOKEN_URL = "https://api.anam.ai/v1/auth/session-token";
const BRAINLESS_LLM_ID = "CUSTOMER_CLIENT_V1";

/* Jazzmin keeps her face in every language; the voice changes. Urdu is Nisha
   (Cartesia sonic-3.6), the voice the Urdu reviewers chose in Phase 0. Turkish is
   Layla (Cartesia sonic-3.6, Turkish), PROVISIONAL until the Turkish reviewer has
   listened. Either can be overridden without a code change. */
const VOICES = {
  ur: process.env.ANAM_VOICE_ID_UR || "8d0729a7-4fc0-11f1-84b0-52bacf74fa75",
  tr: process.env.ANAM_VOICE_ID_TR || "908bf701-9e54-4af6-9122-53ea0a80a09f"
};

// Signed-in employees only: each session costs Anam minutes.
router.post("/session-token", requireEmployee, async (req, res) => {
  const apiKey = process.env.ANAM_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "avatar not configured" });

  const lang = resolveLanguage(req.body && req.body.language);
  const personaConfig = {
    name: process.env.ANAM_PERSONA_NAME || "Jazzmin",
    avatarId: process.env.ANAM_AVATAR_ID,
    voiceId: lang === "en" ? process.env.ANAM_VOICE_ID : VOICES[lang],
    llmId: BRAINLESS_LLM_ID,
    // tells the voice which language it is reading (as tested in Phase 0)
    ...(lang === "en" ? {} : { languageCode: lang })
  };

  try {
    const r = await fetch(ANAM_TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ personaConfig })
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.sessionToken) {
      console.error("anam session token failed", r.status, body);
      return res.status(502).json({ error: "The avatar service is unavailable right now." });
    }
    // personaName is handy for the UI label; the token itself is the only secret here
    // and it expires on its own.
    res.json({ sessionToken: body.sessionToken, personaName: personaConfig.name });
  } catch (e) {
    console.error("anam session token error", e);
    res.status(502).json({ error: "The avatar service is unavailable right now." });
  }
});

module.exports = router;
