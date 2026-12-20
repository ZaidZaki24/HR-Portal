import { NextResponse } from "next/server";
import { ai, aiConfigured, bedrock, validateConfig } from "@/lib/server/config";
import { health as dbHealth } from "@/lib/server/db";
import { udemyConfigured, udemyMissing } from "@/lib/server/udemy";

export const dynamic = "force-dynamic";

/* ==================================================================== *
 * GET /api/health
 *
 * Answers "is this deployment actually able to run?" — the question you
 * have after filling in .env.local and before wondering why a plan will
 * not generate.
 *
 * Two things it reports that a normal health check would not:
 *
 *   · `unprotectedTables` — any public table without FORCE ROW LEVEL
 *     SECURITY. On a platform serving several clients from one database,
 *     that list being non-empty is a data-leak, not a warning, so it is
 *     wired to the overall status rather than tucked into a details blob.
 *
 *   · Whether the configured AI provider has its credentials. A missing
 *     key otherwise surfaces deep inside a background job as an opaque 403.
 *
 * Reports configuration state only. It deliberately does not spend a
 * Bedrock call to prove the credentials work, because this endpoint is
 * polled and that would bill every poll to no tenant.
 * ==================================================================== */

export async function GET() {
  const config = validateConfig();

  // Ascend keeps its records in files; Postgres is optional. With no
  // DATABASE_URL there is no database to be down, so its checks report that
  // rather than failing the whole deployment.
  const dbChecks = process.env.DATABASE_URL ? await databaseChecks() : {
    database: { ok: true, note: "Not configured — records are kept in files on the data volume." },
    vectorStore: { ok: true, note: "Not configured — no database." },
    tenantIsolation: { ok: true, note: "Not applicable — no database." },
  };

  // Ascend's records (N-13) and the skills layer (S-58), with writes still queued (N-15).
  const { dbConfigured, ping } = await import("@/lib/server/pg");
  const store = dbConfigured("ascend")
    ? await ping("ascend")
    : { ok: true, note: "ASCEND_STORE_URL not set — records are kept in files on the data volume." };
  let skills: Record<string, unknown> = { ok: false, note: "SKILLS_DATABASE_URL is not set." };
  if (dbConfigured("skills")) {
    try {
      const { health: layerHealth } = await import("@/lib/skills/service");
      const { flushOutbox } = await import("@/lib/skills/adapter");
      const outbox = await flushOutbox();
      skills = { ...(await layerHealth()), queuedEvidenceWrites: outbox.waiting };
    } catch (error) {
      skills = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  const checks = {
    config: {
      ok: config.ok,
      problems: config.problems,
    },
    ...dbChecks,
    store: store as { ok: boolean },
    skillsLayer: skills as { ok: boolean },
    // The provider that actually writes questions and plans — which is not
    // Bedrock when AI_PROVIDER names another one.
    ai: {
      ok: aiConfigured(),
      provider: ai.provider,
      model: ai.provider === "bedrock" ? bedrock.modelId : ai[ai.provider].model,
      note: aiConfigured()
        ? `${ai.provider} is configured`
        : ai.provider === "bedrock"
          ? "No AWS credentials. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in .env.local, or attach an IAM role."
          : `AI_PROVIDER is ${ai.provider} but its API key is not set in .env.local.`,
    },
    // Optional: without it, plans draw on web search alone. Configuration
    // only — a live check is GET /api/admin/udemy.
    udemy: {
      ok: true,
      configured: udemyConfigured(),
      note: udemyConfigured()
        ? "Udemy Business is configured; plans search the licensed library first."
        : `Not configured (${udemyMissing().join(", ")}) — plans use web search only.`,
    },
  };

  const ok = Object.values(checks).every((check) => check.ok);

  // 503 rather than 200-with-a-flag, so a load balancer or a deploy gate
  // stops the rollout without needing to parse the body.
  return NextResponse.json({ ok, checks }, { status: ok ? 200 : 503 });
}

async function databaseChecks() {
  const db = await dbHealth();
  return {
    database: {
      ok: db.reachable,
      version: db.version,
      error: db.error,
      migrations: db.migrationsApplied,
    },
    vectorStore: {
      ok: db.vectorExtension,
      note: !db.reachable
        ? "Not verified — the database is unreachable."
        : db.vectorExtension
          ? `pgvector present, ${bedrock.embedDimensions}-dimension embeddings`
          : "pgvector is not installed — content search and gap matching are unavailable",
    },
    tenantIsolation: {
      ok: db.reachable && db.unprotectedTables.length === 0,
      unprotectedTables: db.unprotectedTables,
      // An unreachable database yields an empty list, which must not be
      // reported as "all clear" — that is the one wrong answer this check
      // can give.
      note: !db.reachable
        ? "Not verified — the database is unreachable."
        : db.unprotectedTables.length
          ? "These tables are readable across tenants. Do not serve traffic."
          : "Every table enforces row-level security.",
    },
  };
}
