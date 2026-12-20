import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

/* ==================================================================== *
 * Postgres for the two stores that now live in it:
 *
 *   · "skills"  — the Skills Intelligence Layer's own database (layer SP-01)
 *   · "ascend"  — Ascend's records, moved off the file store (Ascend N-13)
 *
 * Each has its own connection string, so the layer can be pointed at a
 * separate server without touching Ascend. Migrations are the .sql files in
 * db/<name>/, applied once each, in name order, the first time the pool is
 * used — so a fresh database on OpenShift sets itself up on first request.
 * ==================================================================== */

export type DbName = "skills" | "ascend";

const URLS: Record<DbName, () => string | undefined> = {
  skills: () => process.env.SKILLS_DATABASE_URL,
  ascend: () => process.env.ASCEND_STORE_URL,
};

export const dbConfigured = (name: DbName) => Boolean(URLS[name]());

export interface Q {
  query<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<R[]>;
  one<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<R | null>;
}

// Kept on globalThis so a dev-server reload does not leak a pool per edit.
const g = globalThis as unknown as {
  __pgPools?: Partial<Record<DbName, Pool>>;
  __pgReady?: Partial<Record<DbName, Promise<void>>>;
};
g.__pgPools ??= {};
g.__pgReady ??= {};

function pool(name: DbName): Pool {
  const existing = g.__pgPools![name];
  if (existing) return existing;
  const url = URLS[name]();
  if (!url) throw new Error(`${name === "skills" ? "SKILLS_DATABASE_URL" : "ASCEND_STORE_URL"} is not set.`);
  const p = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  // An idle client error is the server restarting; the pool recovers.
  p.on("error", (error) => console.error(`[pg:${name}] idle client error:`, error.message));
  g.__pgPools![name] = p;
  return p;
}

const wrap = (c: Pool | PoolClient): Q => ({
  async query<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) {
    return (await c.query<R>(sql, params as never)).rows;
  },
  async one<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) {
    const rows = (await c.query<R>(sql, params as never)).rows;
    if (rows.length > 1) throw new Error(`Expected at most one row, got ${rows.length}.`);
    return rows[0] ?? null;
  },
});

async function migrate(name: DbName) {
  const p = pool(name);
  const client = await p.connect();
  const dir = path.join(process.cwd(), "db", name);
  const files = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".sql")).sort();
  // One migrator at a time, even across pods — with a TRANSACTION-level lock.
  // A session lock (pg_advisory_lock … pg_advisory_unlock) is unsafe through
  // PgBouncer in transaction mode (the Nucleus database): the lock and the
  // unlock can land on different server connections, leaving it held for good
  // and every later start-up waiting on it. Each file runs in its own
  // transaction that takes the lock, re-checks it is still pending, applies it
  // and records it.
  try {
    for (const file of ["", ...files]) {
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`migrate:${name}`]);
        await client.query(
          "CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
        );
        if (file && !(await client.query("SELECT 1 FROM schema_migration WHERE name = $1", [file])).rowCount) {
          await client.query(await fs.readFile(path.join(dir, file), "utf8"));
          await client.query("INSERT INTO schema_migration (name) VALUES ($1)", [file]);
          console.log(`[pg:${name}] applied ${file}`);
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw new Error(`Migration ${name}/${file || "(setup)"} failed: ${error instanceof Error ? error.message : error}`);
      }
    }
  } finally {
    client.release();
  }
}

/** Runs pending migrations once per process; a failure is retried on the next call. */
export function ready(name: DbName): Promise<void> {
  const existing = g.__pgReady![name];
  if (existing) return existing;
  const run = migrate(name).catch((error) => {
    delete g.__pgReady![name];
    throw error;
  });
  g.__pgReady![name] = run;
  return run;
}

/** A query outside a transaction. */
export async function db(name: DbName): Promise<Q> {
  await ready(name);
  return wrap(pool(name));
}

/** Runs `fn` in one transaction: it all lands, or none of it does. */
export async function tx<T>(name: DbName, fn: (q: Q) => Promise<T>): Promise<T> {
  await ready(name);
  const client = await pool(name).connect();
  try {
    await client.query("BEGIN");
    const result = await fn(wrap(client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Reachability for the health endpoint. */
export async function ping(name: DbName): Promise<{ ok: boolean; ms: number; error?: string }> {
  const started = Date.now();
  try {
    await (await db(name)).query("SELECT 1");
    return { ok: true, ms: Date.now() - started };
  } catch (error) {
    return { ok: false, ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) };
  }
}
