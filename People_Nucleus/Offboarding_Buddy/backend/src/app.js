const express = require("express");
const { securityHeaders, corsPolicy, limits, bodyErrors } = require("./security");

/* The Express app, without listening: src/index.js serves it, and the tests in
   backend/test start it on a spare port. */
function createApp() {
  const interviewRoutes = require("./routes/interview");
  const adminRoutes = require("./routes/admin");
  const avatarRoutes = require("./routes/avatar");
  const { router: insightRoutes } = require("./routes/insights");
  const assistantRoutes = require("./routes/assistant");
  const ssoRoutes = require("./routes/sso");

  const app = express();
  app.disable("x-powered-by");
  app.use("/api", securityHeaders);
  app.use("/api", corsPolicy());

  // per-user limits, checked before any body is read (see security.js)
  app.post("/api/interview/start", limits.start);
  app.post("/api/interview/transcribe", limits.transcribe);
  app.post("/api/interview/:id/message", limits.answer);
  app.post("/api/interview/:id/complete", limits.complete);
  app.post("/api/avatar/session-token", limits.avatar);
  app.post("/api/admin/code", limits.adminCode);
  app.post("/api/admin/verify", limits.adminVerify);
  app.post(["/api/sso", "/api/sso/self-interview"], limits.adminVerify);
  app.post(
    [
      "/api/admin/assistant",
      "/api/admin/assistant/voice-token",
      "/api/admin/assistant/transcribe",
      "/api/admin/exits/:id/ask",
      "/api/admin/exits/:id/recode",
      "/api/admin/insights/ask",
      "/api/admin/alerts/recheck"
    ],
    limits.consoleAi
  );
  app.use("/api/admin", limits.console);

  app.use(express.json({ limit: "1mb" }));

  app.use("/api", ssoRoutes);
  app.use("/api/interview", interviewRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/admin", insightRoutes);
  app.use("/api/admin", assistantRoutes);
  app.use("/api/avatar", avatarRoutes);

  app.get("/api/health", (req, res) => res.json({ ok: true }));
  app.use("/api", (req, res) => res.status(404).json({ error: "not found" }));
  app.use(bodyErrors);
  return app;
}

module.exports = { createApp };
