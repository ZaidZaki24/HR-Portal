import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests: browser -> web app -> backend -> database, with the
 * made-up organisation loaded and dev sign-in on.
 *
 * Needs the database migrated and loaded first (backend/: alembic upgrade head,
 * python -m app.platform.stand_in load). Starts the backend and the built web
 * app, or reuses ones already running on ports 8000 and 3000.
 * E2E_BACKEND_CMD overrides how the backend starts (default: uvicorn on PATH).
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  // Above Playwright's defaults (30 s a test, 5 s a check): on a loaded
  // development laptop a page or a server action can take 5 to 8 seconds, so
  // the long journeys and checks after a click failed while the database was
  // already right. Speed is measured on its own in plan 5A, not by these.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command:
        process.env.E2E_BACKEND_CMD ?? "uvicorn app.main:app --port 8000",
      cwd: "../backend",
      url: "http://localhost:8000/api/v1/health/ready",
      // Browser tests never call a real AI or speech provider, whatever
      // backend/.env says: the stand-ins answer, and with no ElevenLabs agent
      // the voice dock works in text. The transcript key and the voice session
      // secret are the development defaults from backend/.env.example, so a
      // recorded check-in can keep its transcript (plan R2-2B) and the voice
      // dock can start a session where there is no backend/.env (CI).
      env: {
        PERF_DEV_SIGN_IN: "true",
        PERF_AI_PROVIDER: "stand_in",
        PERF_VOICE_PROVIDER: "stand_in",
        PERF_ELEVENLABS_AGENT_ID: "",
        PERF_TRANSCRIPT_MASTER_KEY:
          "ZGV2ZWxvcG1lbnQtb25seS10cmFuc2NyaXB0LWtleSE=",
        PERF_TRANSCRIPT_KEY_ID: "dev-1",
        PERF_VOICE_SESSION_SECRET: "development-only-voice-session-secret",
        // The made-up organisation, never a demo's real one (A-100, A-103),
        // and the BRD's cascade of parents; the manager rule (A-105) is
        // covered by the backend's tests.
        PERF_STAND_IN_ORG_FILE: "",
        PERF_ORG_UNIT_NAMES_FILE: "",
        PERF_GOAL_PARENT_RULE: "cascade",
      },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: "npm run start -- -p 3000",
      url: "http://localhost:3000/status",
      env: { API_BASE_URL: "http://localhost:8000" },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
