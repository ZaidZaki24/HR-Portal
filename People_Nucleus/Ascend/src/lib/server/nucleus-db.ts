import "server-only";
import { Pool, type QueryResultRow } from "pg";

/* ==================================================================== *
 * Nucleus's own database (people_nucleus), read the way Nucleus reads it:
 * with Nucleus's login (OpenShift secret nucleus-hrpg) through PgBouncer.
 * No views, no extra logins, nothing to set up on the database server.
 *
 * Ascend only ever reads here, and every query runs in a READ ONLY
 * transaction, so a bug in Ascend can't change a Nucleus table.
 *
 *   NUCLEUS_DB_HOSTS     "10.205.164.229:6432,10.205.164.230:6432" (tried in order)
 *   NUCLEUS_DB_USER      ┐
 *   NUCLEUS_DB_PASSWORD  ├ from secret nucleus-hrpg (database-user / -password / -name)
 *   NUCLEUS_DB_NAME      ┘ (default people_nucleus)
 * or NUCLEUS_DATABASE_URL — one connection string instead of the above.
 *
 * The tables Ascend reads, and how they're joined, are below (NX).
 * ==================================================================== */

const hostList = () =>
  (process.env.NUCLEUS_DB_HOSTS || "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);

export const nucleusDbConfigured = () =>
  Boolean(
    process.env.NUCLEUS_DATABASE_URL ||
      (hostList().length && process.env.NUCLEUS_DB_USER && process.env.NUCLEUS_DB_PASSWORD),
  );

const g = globalThis as unknown as { __nxPools?: Pool[]; __nxGood?: number };

function pools(): Pool[] {
  if (g.__nxPools) return g.__nxPools;
  const common = { max: 4, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 };
  const made = process.env.NUCLEUS_DATABASE_URL
    ? [new Pool({ ...common, connectionString: process.env.NUCLEUS_DATABASE_URL })]
    : hostList().map((h) => {
        const [host, port] = h.split(":");
        return new Pool({
          ...common,
          host,
          port: Number(port || 6432),
          user: process.env.NUCLEUS_DB_USER,
          password: process.env.NUCLEUS_DB_PASSWORD,
          database: process.env.NUCLEUS_DB_NAME || "people_nucleus",
        });
      });
  for (const p of made) p.on("error", (e) => console.error("[nucleus-db] idle client error:", e.message));
  g.__nxPools = made;
  return made;
}

/** A read-only query against the Nucleus database; falls over to the next host if one is down. */
export async function nxQuery<R extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<R[]> {
  const list = pools();
  if (!list.length) throw new Error("The Nucleus database is not configured (NUCLEUS_DB_HOSTS / NUCLEUS_DB_USER / NUCLEUS_DB_PASSWORD).");
  let lastError: unknown;
  for (let i = 0; i < list.length; i++) {
    const index = ((g.__nxGood ?? 0) + i) % list.length;
    let client;
    try {
      client = await list[index].connect();
    } catch (error) {
      lastError = error; // this host is unreachable: try the next one
      continue;
    }
    try {
      await client.query("BEGIN READ ONLY");
      await client.query("SET LOCAL statement_timeout = '120s'");
      const rows = (await client.query<R>(sql, params as never)).rows;
      await client.query("COMMIT");
      g.__nxGood = index;
      return rows;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  throw lastError instanceof Error ? lastError : new Error("The Nucleus database could not be reached.");
}

export async function nxOne<R extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<R | null> {
  return (await nxQuery<R>(sql, params))[0] ?? null;
}

/* ------------------------------------------------------------------ *
 * What Ascend reads from Nucleus. Each is a FROM-able subquery.
 * ------------------------------------------------------------------ */
export const NX = {
  /**
   * Who can learn in Ascend: CURRENT employees from the HR copy of iHRMS
   * EmpBase (a real, past TerminationDate means they left; 1900 is HR's
   * "none" placeholder) + candidates HIRED in Nucleus with their job's
   * title/grade. One row per email; the HR record wins.
   */
  people: `(
    WITH hr AS (
      SELECT lower(btrim(e.data->>'Email ID'))          AS email,
             NULLIF(btrim(e.data->>'Employee Name'), '') AS name,
             NULLIF(btrim(e.data->>'emp_id'), '')        AS employee_code,
             NULLIF(btrim(e.data->>'Job title'), '')     AS title,
             NULLIF(btrim(e.data->>'Department'), '')    AS department,
             NULLIF(btrim(e.data->>'Division'), '')      AS division,
             NULLIF(btrim(e.data->>'Grade'), '')         AS grade,
             NULLIF(btrim(e.data->>'City'), '')          AS location,
             'hr'::text AS source, 1 AS priority
      FROM public.hrsrc_ihrms__dbo__empbase e
      WHERE e.removed_at IS NULL
        AND COALESCE(e.data->>'Email ID', '') LIKE '%@%'
        AND NOT (COALESCE(e.data->>'TerminationDate', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                 AND left(e.data->>'TerminationDate', 4) <> '1900'
                 AND left(e.data->>'TerminationDate', 10)::date <= current_date)
    ),
    hired AS (
      SELECT lower(btrim(c.item->>'email'))            AS email,
             NULLIF(btrim(c.item->>'name'), '')        AS name,
             NULL::text                                AS employee_code,
             NULLIF(btrim(j.item->>'title'), '')       AS title,
             NULLIF(btrim(j.item->>'department'), '')  AS department,
             NULLIF(btrim(j.item->>'division'), '')    AS division,
             NULLIF(btrim(j.item->>'grade'), '')       AS grade,
             NULLIF(btrim(j.item->>'location'), '')    AS location,
             'nucleus_hire'::text AS source, 2 AS priority
      FROM public.mv_moxivcandidates c
      LEFT JOIN public.mv_jobs j ON j.pk = c.pk AND j.sk = c.item->>'job_id'
      WHERE upper(COALESCE(c.item->>'hiring_decision', '')) = 'HIRED'
        AND COALESCE(c.item->>'email', '') LIKE '%@%'
    )
    SELECT DISTINCT ON (email) email, name, employee_code, title, department, division, grade, location, source
    FROM (SELECT * FROM hr UNION ALL SELECT * FROM hired) p
    ORDER BY email, priority
  ) AS people`,

  /** Skills taxonomy, with the P1–P7 level descriptions. */
  skill: `(
    SELECT 'nx-' || s.skill_id AS id, s.skill_id AS nucleus_skill_id, s.skill_name AS name, s.version,
           ARRAY[s.level_1, s.level_2, s.level_3, s.level_4, s.level_5, s.level_6, s.level_7] AS level_descriptions
    FROM public.skills_taxonomy_skill s
  ) AS skill`,

  /** Job roles (title, division, job family, grade). */
  role: `(
    SELECT 'nx-' || r.role_id AS id, r.role_id AS nucleus_role_id, r.role_title AS name,
           r.division, r.job_family, r.grade
    FROM public.skills_taxonomy_role r
  ) AS role`,

  /** Which skills each role needs, at which level 1–7. */
  roleSkill: `(
    SELECT 'nx-' || rs.role_id AS role_id, 'nx-' || rs.skill_id AS skill_id, rs.assigned_level AS level
    FROM public.skills_taxonomy_role_skill rs
  ) AS role_skill`,
};
