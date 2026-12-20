#!/usr/bin/env node
/* ==================================================================== *
 * Migration runner.
 *
 *   node scripts/migrate.mjs           apply pending migrations
 *   node scripts/migrate.mjs --status  list what is applied and pending
 *   node scripts/migrate.mjs --verify  fail if anything is pending or drifted
 *
 * Connects as the OWNER (DATABASE_ADMIN_URL), never as the application
 * role. Two reasons, and the second is the security-relevant one:
 *
 *   · `ascend_app` deliberately cannot create tables.
 *   · If migrations ran as `ascend_app`, that role would own the tables —
 *     and an owner can `ALTER TABLE … NO FORCE ROW LEVEL SECURITY`, which
 *     would hand the application the ability to switch off the tenant
 *     boundary at runtime.
 *
 * The ledger lives in its own `ascend_meta` schema rather than `public`,
 * so the "every public table has forced RLS" invariant — checked by the
 * health endpoint and by db/test/isolation.sql — needs no exception carved
 * out of it. An exception is exactly where a real leak would hide.
 * ==================================================================== */

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(HERE, "..", "db", "migrations");

// Loaded manually: this runs outside Next.js, which is what normally reads
// .env.local. `npm run db:migrate` would otherwise silently use the
// defaults and migrate the wrong database.
async function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    try {
      const text = await readFile(join(HERE, "..", file), "utf8");
      for (const line of text.split("\n")) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
        if (match && !process.env[match[1]]) {
          process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
        }
      }
    } catch {
      // Absent is fine — the environment may be populated by the platform.
    }
  }
}

const LEDGER = `
  CREATE SCHEMA IF NOT EXISTS ascend_meta;
  CREATE TABLE IF NOT EXISTS ascend_meta.schema_migration (
    name       text PRIMARY KEY,
    checksum   text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now(),
    duration_ms integer NOT NULL
  );
  -- Read-only for the app, so /api/health can report which migrations are
  -- live. No write grant: the runner is the only thing that appends here.
  GRANT USAGE ON SCHEMA ascend_meta TO ascend_app;
  GRANT SELECT ON ascend_meta.schema_migration TO ascend_app;
`;

function checksum(sql) {
  // Normalises line endings only. Whitespace inside the file is content:
  // an "invisible" edit to an applied migration is precisely what the
  // drift check exists to catch.
  return createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
}

async function listMigrations() {
  const files = (await readdir(MIGRATIONS_DIR))
    .filter((f) => f.endsWith(".sql"))
    .sort(); // 001_, 002_, … — zero-padded so lexical order is numeric order.

  return Promise.all(
    files.map(async (name) => {
      const sql = await readFile(join(MIGRATIONS_DIR, name), "utf8");
      return { name, sql, checksum: checksum(sql) };
    }),
  );
}

async function main() {
  await loadEnv();

  const mode = process.argv.includes("--status")
    ? "status"
    : process.argv.includes("--verify")
      ? "verify"
      : "apply";

  const connectionString =
    process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;

  if (!connectionString) {
    console.error(
      "DATABASE_ADMIN_URL is not set. It must point at the schema OWNER, " +
        "not the ascend_app role — see .env.example.",
    );
    process.exit(1);
  }

  const client = new pg.Client({ connectionString });
  await client.connect();

  try {
    await client.query(LEDGER);

    const applied = new Map(
      (
        await client.query(
          "SELECT name, checksum, applied_at FROM ascend_meta.schema_migration",
        )
      ).rows.map((r) => [r.name, r]),
    );

    const migrations = await listMigrations();
    const pending = [];
    const drifted = [];

    for (const migration of migrations) {
      const record = applied.get(migration.name);
      if (!record) {
        pending.push(migration);
      } else if (record.checksum !== migration.checksum) {
        // An applied migration whose text has changed. The database no
        // longer matches the repository and no runner can reconcile that —
        // it needs a new migration, not an edit to an old one.
        drifted.push(migration.name);
      }
    }

    if (mode === "status" || mode === "verify") {
      for (const m of migrations) {
        const record = applied.get(m.name);
        const state = !record
          ? "PENDING"
          : drifted.includes(m.name)
            ? "DRIFTED"
            : "applied";
        const when = record ? ` (${record.applied_at.toISOString()})` : "";
        console.log(`  ${state.padEnd(8)} ${m.name}${when}`);
      }
      if (mode === "verify" && (pending.length || drifted.length)) {
        console.error(
          `\n${pending.length} pending, ${drifted.length} drifted. Run: npm run db:migrate`,
        );
        process.exit(1);
      }
      return;
    }

    if (drifted.length) {
      console.error(
        `Refusing to run. These migrations were edited after being applied:\n` +
          drifted.map((n) => `  ${n}`).join("\n") +
          `\n\nThe database and the repository have diverged. Revert the edits and ` +
          `add a new numbered migration instead.`,
      );
      process.exit(1);
    }

    if (!pending.length) {
      console.log(`Up to date — ${applied.size} migration(s) applied.`);
      return;
    }

    for (const migration of pending) {
      const started = Date.now();
      process.stdout.write(`  applying ${migration.name} … `);
      try {
        // One transaction per migration, ledger row included: a failure
        // leaves no half-applied schema and no row claiming success.
        await client.query("BEGIN");
        await client.query(migration.sql);
        const duration = Date.now() - started;
        await client.query(
          `INSERT INTO ascend_meta.schema_migration (name, checksum, duration_ms)
           VALUES ($1, $2, $3)`,
          [migration.name, migration.checksum, duration],
        );
        await client.query("COMMIT");
        console.log(`ok (${duration}ms)`);
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        console.log("FAILED");
        console.error(`\n${migration.name}: ${error.message}`);
        if (error.position) {
          const upto = migration.sql.slice(0, Number(error.position));
          console.error(`  at line ${upto.split("\n").length}`);
        }
        process.exit(1);
      }
    }

    console.log(`\nApplied ${pending.length} migration(s).`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
