import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { db as dbConfig } from "./config";

/* ==================================================================== *
 * Postgres access, tenant-scoped.
 *
 * The schema's row-level security is the boundary between one client's data
 * and another's, and it reads `current_setting('app.tenant_id')` to decide
 * who is asking. Everything in this file exists to make sure that setting
 * is always correct — because RLS with a connection pool has one specific
 * way of going wrong, and it goes wrong silently.
 *
 * The failure: pooled connections are reused. `SET app.tenant_id = …` lasts
 * for the whole session, so the next request to borrow that connection
 * inherits the previous request's tenant and reads their rows. No error, no
 * log line, just one client seeing another's people.
 *
 * The fix is structural rather than careful: every query runs inside a
 * transaction, the tenant is set with `set_config(…, true)` — the `true` is
 * `is_local`, meaning it dies with the transaction — and there is no
 * exported way to run a query without going through `withTenant` or the
 * explicitly-named `asPlatformAdmin`. You cannot forget the scope, because
 * there is no call shape that omits it.
 * ==================================================================== */

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: dbConfig.url,
      max: dbConfig.poolMax,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });

    // An idle-client error takes down the process by default. It is almost
    // always the database restarting; the pool recovers on the next
    // checkout, so log and carry on.
    pool.on("error", (error) => {
      console.error("[db] idle client error:", error.message);
    });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

/* --------------------------- Tenant context -------------------------- */

/**
 * The handle a tenant-scoped callback gets. Deliberately not the raw
 * PoolClient: exposing that would let a caller `COMMIT` out from under the
 * transaction and keep querying with no tenant set.
 */
export interface Query {
  query<R extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<R[]>;
  /** For queries expected to match at most one row. */
  one<R extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<R | null>;
}

/** What a `withTenant` callback receives — a Query that knows its tenant. */
export interface TenantQuery extends Query {
  tenantId: string;
}

function wrap(client: PoolClient): Query {
  return {
    async query<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) {
      const result = await client.query<R>(sql, params as never);
      return result.rows;
    },
    async one<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) {
      const result = await client.query<R>(sql, params as never);
      if (result.rows.length > 1) {
        throw new Error(
          `Expected at most one row, got ${result.rows.length}. ` +
            `Use query() if several are legitimate.`,
        );
      }
      return result.rows[0] ?? null;
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `fn` inside a transaction scoped to one tenant. Every statement it
 * issues is filtered by RLS to that tenant's rows.
 *
 * The whole callback is one transaction, so a multi-statement write either
 * lands completely or not at all — which matters for the plan generator,
 * where a plan and its modules and activities must never be half-written.
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (q: TenantQuery) => Promise<T>,
): Promise<T> {
  // Validated because the value is interpolated into set_config as a
  // parameter — but also because a caller passing a slug or an email here
  // would otherwise produce a confusing "invalid input syntax for uuid"
  // from somewhere deep in a policy.
  if (!UUID.test(tenantId)) {
    throw new Error(`withTenant expects a tenant UUID, got "${tenantId}".`);
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    // is_local = true. The setting is discarded at COMMIT/ROLLBACK, so it
    // cannot survive into whoever borrows this connection next.
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

    const result = await fn({ ...wrap(client), tenantId });
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {
      // The connection is already broken; the pool will discard it. The
      // original error is the interesting one.
    });
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Cross-tenant access, for the operations that genuinely have no single
 * tenant: creating a client, the platform-wide health check, a migration.
 *
 * Named to be conspicuous in review. Anything reachable from a client's
 * session must use `withTenant` instead — this function is the one place
 * the isolation boundary is off, so it should appear in very few files.
 */
export async function asPlatformAdmin<T>(
  reason: string,
  fn: (q: Query) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.platform_admin', 'on', true)");
    // Still set, so `current_tenant()` does not raise inside any function the
    // statement happens to touch. The policies check the admin flag first, so
    // the value itself does not restrict anything here — which is exactly why
    // the callback gets a plain `Query` with no `tenantId` on it. There is no
    // meaningful tenant in this scope, and offering a placeholder would invite
    // someone to write it into a row.
    await client.query(
      "SELECT set_config('app.tenant_id', '00000000-0000-0000-0000-000000000000', true)",
    );

    const result = await fn(wrap(client));
    await client.query("COMMIT");
    console.info(`[db] platform-admin transaction: ${reason}`);
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/* ---------------------------- Health check --------------------------- */

export interface DbHealth {
  reachable: boolean;
  version?: string;
  vectorExtension: boolean;
  migrationsApplied: string[];
  /** Tenant-scoped tables that RLS is NOT forced on — must be empty. */
  unprotectedTables: string[];
  error?: string;
}

/**
 * Reports whether the database is not just up but *safe*. The unprotected
 * table list is the important field: a table added by a later migration
 * without an RLS policy is a silent cross-tenant leak, and this is what
 * turns it into something a startup check can fail on.
 */
export async function health(): Promise<DbHealth> {
  try {
    const client = await getPool().connect();
    try {
      const version = await client.query<{ version: string }>("SHOW server_version");
      const vector = await client.query(
        "SELECT 1 FROM pg_extension WHERE extname = 'vector'",
      );
      const migrations = await client
        .query<{ name: string }>(
          `SELECT name FROM ascend_meta.schema_migration ORDER BY applied_at`,
        )
        .catch((error: { code?: string }) => {
          // 42P01 = the ledger does not exist yet, i.e. `npm run db:migrate`
          // has never run. That is a state worth reporting rather than
          // crashing on. Anything else — a missing grant, most likely — is
          // a real fault, and swallowing it would report "no migrations
          // applied" for a database that is fully migrated.
          if (error.code === "42P01") return { rows: [] as { name: string }[] };
          throw error;
        });

      // No exception list. The migration ledger lives in ascend_meta
      // precisely so that this query can be "every table, no exceptions" —
      // an allow-list here is where a genuinely unprotected table would
      // eventually hide.
      const unprotected = await client.query<{ relname: string }>(`
        SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
        ORDER BY c.relname
      `);

      return {
        reachable: true,
        version: version.rows[0]?.version,
        vectorExtension: vector.rowCount === 1,
        migrationsApplied: migrations.rows.map((r) => r.name),
        unprotectedTables: unprotected.rows.map((r) => r.relname),
      };
    } finally {
      client.release();
    }
  } catch (error) {
    return {
      reachable: false,
      vectorExtension: false,
      migrationsApplied: [],
      unprotectedTables: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
