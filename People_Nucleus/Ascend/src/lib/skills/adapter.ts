import "server-only";
import { db, dbConfigured } from "@/lib/server/pg";
import { ensureSeeded } from "./seed";
// Starts the Nucleus sync timer when NUCLEUS_LINK=true (skills, roles, people).
import "./nucleus";
import {
  LayerError,
  getProfile,
  listRoles,
  listSkills,
  listClusters,
  onEvent,
  profilesFor,
  upsertPeople,
  writeEvidence,
  type EvidenceInput,
} from "./service";
import type { Actor, PersonProfile } from "./types";
import type { Competency, JobRole, ProficiencyLevel, User } from "@/lib/types";

/* ==================================================================== *
 * Ascend's side of I-01: how Ascend consumes the Skills Intelligence Layer.
 *
 * The engine was written against "competencies" and "job roles". Rather
 * than rewrite it, the layer's skills and roles are handed to it in that
 * shape — so the assessment, planner and library now run on skill ids from
 * the layer, and Ascend stores none of it (A-42). Reads are cached for a few
 * seconds at most and dropped the moment the layer says something changed.
 * ==================================================================== */

/** The person actor for a signed-in platform user. */
export function actorFor(user: User, via?: string): Actor {
  return {
    kind: "person",
    personId: user.id,
    ...(user.role === "admin" ? { adminTenants: user.adminTenants?.length ? user.adminTenants : null } : {}),
    ...(via ? { via } : {}),
  };
}

export const ASCEND: Actor = { kind: "system", system: "ascend" };

/* ---------------------------- short cache ---------------------------- */

const TTL_MS = 10_000;
const g = globalThis as unknown as {
  __skillsCache?: Map<string, { at: number; value: Promise<unknown> }>;
  __skillsListening?: boolean;
};
g.__skillsCache ??= new Map();

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = g.__skillsCache!.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  const value = load();
  g.__skillsCache!.set(key, { at: Date.now(), value });
  value.catch(() => g.__skillsCache!.delete(key));
  return value;
}

if (!g.__skillsListening) {
  g.__skillsListening = true;
  const clear = () => g.__skillsCache!.clear();
  for (const t of ["skill.changed", "skill.merged", "skill.retired", "role.changed", "role.requirements_changed"]) onEvent(t, clear);
}

export const invalidateSkillsCache = () => g.__skillsCache!.clear();

/* ------------------------ skills as competencies --------------------- */

export async function skillsAsCompetencies(): Promise<Competency[]> {
  if (!dbConfigured("skills")) return [];
  await ensureSeeded();
  return cached("competencies", async () => {
    const [skills, clusters, roles] = await Promise.all([listSkills({ status: ["active"] }), listClusters(), listRoles({ status: ["active"] })]);
    return skills.map<Competency>((s) => ({
      id: s.id,
      name: s.name,
      domain: clusters.find((c) => c.id === s.clusterId)?.name ?? "Other",
      summary: s.summary,
      levelDescriptors: s.descriptors,
      subSkills: s.subSkills.length ? s.subSkills : [s.name],
      criticalFor: roles.filter((r) => r.requirements.some((q) => q.skillId === s.id && q.critical)).map((r) => r.id),
      hoursPerLevel: s.hoursPerLevel,
    }));
  });
}

export async function rolesAsJobRoles(): Promise<JobRole[]> {
  if (!dbConfigured("skills")) return [];
  await ensureSeeded();
  return cached("roles", async () => {
    const roles = await listRoles({ status: ["active"] });
    return roles.map<JobRole>((r) => ({
      id: r.id,
      name: r.name,
      family: r.jobFamily || r.department,
      grade: r.gradeBand || undefined,
      description: [r.department, r.description].filter(Boolean).join(" · "),
      department: r.department || undefined,
      requirements: r.requirements.map((q) => ({
        competencyId: q.skillId,
        targetLevel: q.targetLevel as ProficiencyLevel,
        critical: q.critical,
      })),
      createdAt: new Date().toISOString(),
      tenantId: r.tenantId,
    }));
  });
}

/* ------------------------------ levels ------------------------------- */

/** Verified or validated levels only — what a plan may be built on (C-47). */
export async function planningLevels(userId: string): Promise<Record<string, ProficiencyLevel>> {
  return (await planningLevelsFor([userId])).get(userId) ?? {};
}

export async function planningLevelsFor(userIds: string[]): Promise<Map<string, Record<string, ProficiencyLevel>>> {
  const out = new Map<string, Record<string, ProficiencyLevel>>();
  if (!dbConfigured("skills") || !userIds.length) return out;
  for (const row of await profilesFor(userIds)) {
    if (row.level === null || (row.tier !== "verified" && row.tier !== "validated")) continue;
    const levels = out.get(row.personId) ?? {};
    levels[row.skillId] = row.level as ProficiencyLevel;
    out.set(row.personId, levels);
  }
  return out;
}

/** The signed-in person's own profile, with evidence. */
export async function myProfile(user: User, opts: { withEvidence?: boolean; roleId?: string | null } = {}): Promise<PersonProfile> {
  await ensureSeeded();
  return getProfile(actorFor(user), user.id, opts);
}

/* ---------------------------- people sync ---------------------------- */

/** Keeps the layer's people record in step when Ascend changes someone (pilot stand-in for People OS). */
/** Returns the ids whose role was held back, so the caller sends them again later. */
export async function pushPeople(users: User[]): Promise<Set<string>> {
  const withheld = new Set<string>();
  if (!dbConfigured("skills") || !users.length) return withheld;
  await ensureSeeded();
  const { listRoles, listTenants, tenantForEmail } = await import("./service");
  const [tenants, roles] = await Promise.all([
    listTenants(),
    listRoles({ status: ["draft", "active", "retired"] }),
  ]);
  // A role the layer doesn't hold yet (first sign-in before the taxonomy sync)
  // is left out rather than failing everyone's update; the next save sends it.
  const known = new Set(roles.map((r) => r.id));
  for (const u of users) if (u.jobRoleId && !known.has(u.jobRoleId)) withheld.add(u.id);
  await upsertPeople(
    { kind: "system", system: "people" },
    users.map((u) => ({
      id: u.id,
      tenantId: u.tenantId ?? tenantForEmail(tenants, u.email) ?? "jazz",
      email: u.email,
      name: u.name,
      title: u.jobTitle ?? "",
      department: u.department,
      office: u.location,
      managerId: u.managerId ?? null,
      // No role on the Ascend side means "not given": the layer keeps a role it
      // assigned, or places the person by their title (S-06).
      roleId: u.jobRoleId && known.has(u.jobRoleId) ? u.jobRoleId : undefined,
      active: u.active,
      externalId: u.externalId ?? null,
    })),
  );
  return withheld;
}

/** An administrator took someone's role away: that is said explicitly. */
export async function clearPersonRole(user: User) {
  if (!dbConfigured("skills")) return;
  const { listTenants, tenantForEmail } = await import("./service");
  const tenants = await listTenants();
  await upsertPeople({ kind: "system", system: "people" }, [
    {
      id: user.id,
      tenantId: user.tenantId ?? tenantForEmail(tenants, user.email) ?? "jazz",
      email: user.email,
      name: user.name,
      managerId: user.managerId ?? null,
      roleId: null,
      active: user.active,
    },
  ]);
}

/* --------------------- evidence writes, never lost ------------------- */

/**
 * N-15: an evidence write from Ascend. Idempotent on its reference; if the
 * layer cannot be reached, the write is queued in Ascend's database and
 * retried until it lands. A write the layer *rejects* is not retried — it
 * broke a rule, and trying again would break it again.
 */
export async function recordEvidence(input: EvidenceInput): Promise<{ queued: boolean; error?: string }> {
  try {
    await ensureSeeded();
    await writeEvidence(ASCEND, input);
    return { queued: false };
  } catch (error) {
    if (error instanceof LayerError) return { queued: false, error: error.message };
    await queue(input, error);
    return { queued: true };
  }
}

async function queue(input: EvidenceInput, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[skills] evidence write queued:", message);
  if (!dbConfigured("ascend")) return;
  await (await db("ascend")).query("INSERT INTO evidence_outbox (payload, last_error) VALUES ($1, $2)", [JSON.stringify(input), message]);
}

/** Retries queued writes. Run on a timer and whenever health is checked. */
export async function flushOutbox(): Promise<{ sent: number; waiting: number }> {
  if (!dbConfigured("ascend") || !dbConfigured("skills")) return { sent: 0, waiting: 0 };
  const q = await db("ascend");
  const rows = await q.query<{ id: string; payload: EvidenceInput }>(
    "SELECT id, payload FROM evidence_outbox WHERE done_at IS NULL ORDER BY id LIMIT 200",
  );
  let sent = 0;
  for (const r of rows) {
    try {
      await writeEvidence(ASCEND, r.payload);
      await q.query("UPDATE evidence_outbox SET done_at = now(), attempts = attempts + 1 WHERE id = $1", [r.id]);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A rule rejection is final: recorded and closed, not retried for ever.
      const done = error instanceof LayerError;
      await q.query(
        `UPDATE evidence_outbox SET attempts = attempts + 1, last_error = $2, done_at = CASE WHEN $3 THEN now() ELSE NULL END WHERE id = $1`,
        [r.id, message, done],
      );
    }
  }
  const waiting = await q.one<{ n: string }>("SELECT count(*) AS n FROM evidence_outbox WHERE done_at IS NULL");
  return { sent, waiting: Number(waiting?.n ?? 0) };
}

const gt = globalThis as unknown as { __outboxTimer?: NodeJS.Timeout };
if (!gt.__outboxTimer && typeof setInterval === "function") {
  gt.__outboxTimer = setInterval(() => void flushOutbox().catch(() => {}), 60_000);
  gt.__outboxTimer.unref?.();
}

/* Daily upkeep: decay lands on its date (S-22) and time in role is added (S-16). */
const gm = globalThis as unknown as { __skillsUpkeep?: NodeJS.Timeout };
if (!gm.__skillsUpkeep && typeof setInterval === "function" && dbConfigured("skills")) {
  const run = () =>
    import("./service")
      .then(({ runMaintenance }) => runMaintenance())
      .then((r) => console.log(`[skills] upkeep: ${r.recomputed} profiles, ${r.changed} changed, ${r.timeInRole} time-in-role`))
      .catch((error) => console.error("[skills] upkeep failed:", error instanceof Error ? error.message : error));
  setTimeout(run, 10 * 60_000).unref?.();
  gm.__skillsUpkeep = setInterval(run, 24 * 3600_000);
  gm.__skillsUpkeep.unref?.();
}
