import "server-only";
import { db, tx, type Q } from "@/lib/server/pg";
import { computeProfile, declaredLevel, CONFIDENCE_DELTA, MIN_SCORED_FOR_LEVEL } from "./rules";
import { NUCLEUS_SYSTEM, nucleusLinked } from "./link";
import {
  DEFAULT_SETTINGS,
  KIND_TIER,
  LayerError,
  MAX_SKILL_LEVEL,
  SKILL_LEVELS,
  TIERS,
  actorLabel,
  type Actor,
  type Cluster,
  type DeclarationDraft,
  type Evidence,
  type EvidenceKind,
  type Level,
  type Person,
  type PersonProfile,
  type ProfileLine,
  type ProfileRow,
  type Requirement,
  type Role,
  type Skill,
  type SkillRequest,
  type Tenant,
  type TenantSettings,
  type Tier,
} from "./types";

/* ==================================================================== *
 * The Skills Intelligence Layer's service.
 *
 * Every consumer — Ascend's screens, the HTTP API, Jazzy, Moxiv — reaches
 * the record through these functions and nothing else, and every function
 * takes the Actor it is acting for and decides access itself (S-29): a
 * surface's own check is never trusted. Writes are typed evidence or
 * console configuration; no function here accepts a level to store.
 * ==================================================================== */

export const MAX_ACTIVE_SKILLS = 500; // S-03
export const MAX_ROLE_SKILLS = 15; // S-07

/* ------------------------------ mapping ------------------------------ */

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

type Row = Record<string, unknown>;

const toTenant = (r: Row): Tenant => ({
  id: String(r.id),
  name: String(r.name),
  emailDomains: (r.email_domains as string[]) ?? [],
  mobility: Boolean(r.mobility),
  settings: { ...DEFAULT_SETTINGS, ...((r.settings as Partial<TenantSettings>) ?? {}) },
});

const toPerson = (r: Row): Person => ({
  id: String(r.id),
  tenantId: String(r.tenant_id),
  email: String(r.email),
  name: String(r.name),
  title: String(r.title ?? ""),
  department: String(r.department ?? ""),
  office: String(r.office ?? ""),
  managerId: (r.manager_id as string) ?? null,
  roleId: (r.role_id as string) ?? null,
  roleSince: r.role_since ? iso(r.role_since)!.slice(0, 10) : null,
  active: Boolean(r.active),
  profileConfirmedAt: iso(r.profile_confirmed_at),
});

const toEvidence = (r: Row): Evidence => ({
  id: Number(r.id),
  tenantId: String(r.tenant_id),
  personId: String(r.person_id),
  skillId: String(r.skill_id),
  kind: r.kind as EvidenceKind,
  tier: r.tier as Evidence["tier"],
  level: (r.level as Level) ?? null,
  confidenceDelta: Number(r.confidence_delta ?? 0),
  sourceSystem: String(r.source_system),
  actor: String(r.actor),
  actorName: (r.actor_name as string) ?? undefined,
  reference: String(r.reference),
  reason: (r.reason as string) ?? null,
  note: (r.note as string) ?? null,
  detail: (r.detail as Record<string, unknown>) ?? {},
  observedAt: iso(r.observed_at)!,
  expiresAt: iso(r.expires_at),
  supersededBy: r.superseded_by === null || r.superseded_by === undefined ? null : Number(r.superseded_by),
});

const toProfile = (r: Row): ProfileRow => ({
  personId: String(r.person_id),
  skillId: String(r.skill_id),
  level: (r.level as Level) ?? null,
  tier: (r.tier as Tier) ?? null,
  confidence: Number(r.confidence ?? 0),
  lastEvidenceAt: iso(r.last_evidence_at),
  decayAt: iso(r.decay_at),
  remeasureDue: Boolean(r.remeasure_due),
});

const toRequest = (r: Row): SkillRequest => ({
  id: Number(r.id),
  tenantId: String(r.tenant_id),
  requesterId: String(r.requester_id),
  requesterName: (r.requester_name as string) ?? undefined,
  name: String(r.name),
  reason: String(r.reason),
  clusterId: (r.cluster_id as string) ?? null,
  suggestedSkillId: (r.suggested_skill_id as string) ?? null,
  status: r.status as SkillRequest["status"],
  decidedBy: (r.decided_by as string) ?? null,
  reply: (r.reply as string) ?? null,
  resolvedSkillId: (r.resolved_skill_id as string) ?? null,
  createdAt: iso(r.created_at)!,
  decidedAt: iso(r.decided_at),
});

export const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "item";

/* ------------------------------ access ------------------------------- */

/** The Nucleus taxonomy sync (see ./nucleus.ts). */
const isNucleus = (a: Actor) => a.kind === "system" && a.system === NUCLEUS_SYSTEM;

const isAdmin = (a: Actor) => (a.kind === "person" && a.adminTenants !== undefined) || isNucleus(a);

/** When linked to Nucleus, skills and roles change only through the Nucleus sync. */
function refuseWhenLinked(a: Actor) {
  if (nucleusLinked() && !isNucleus(a)) {
    throw new LayerError("Skills and roles come from the Nucleus skills taxonomy. Change them there.", 409, "NX-01");
  }
}

/** Administrator scope: null means every tenant. */
const adminScope = (a: Actor): string[] | null | undefined => (a.kind === "person" ? a.adminTenants : undefined);

function requireAdmin(a: Actor, tenantId?: string | null) {
  if (!isAdmin(a)) throw new LayerError("This needs a skills administrator.", 403, "S-50");
  const scope = adminScope(a);
  if (tenantId && scope && !scope.includes(tenantId)) {
    throw new LayerError("That tenant is outside your administration.", 403, "S-50");
  }
}

/** Systems that may read across the organisation, and which tiers (S-26). */
const SYSTEM_READ: Record<string, Tier[]> = {
  ascend: TIERS,
  people: TIERS,
  ats: TIERS, // declared rows come back marked as claims
  bench: TIERS,
  moxiv: TIERS,
};

interface ReadAccess {
  tiers: Tier[];
  /** Read only: skip-level managers (M-07) and systems. */
  readOnly: boolean;
  relation: "self" | "manager" | "skip" | "admin" | "system";
}

async function readAccess(q: Q, a: Actor, person: Person): Promise<ReadAccess | null> {
  if (a.kind === "system") {
    const tiers = SYSTEM_READ[a.system];
    return tiers ? { tiers, readOnly: true, relation: "system" } : null;
  }
  if (a.personId === person.id) return { tiers: TIERS, readOnly: false, relation: "self" };
  if (person.managerId === a.personId) return { tiers: TIERS, readOnly: false, relation: "manager" };
  if (person.managerId) {
    const mgr = await q.one<{ manager_id: string | null }>("SELECT manager_id FROM person WHERE id = $1", [person.managerId]);
    if (mgr?.manager_id === a.personId) return { tiers: TIERS, readOnly: true, relation: "skip" };
  }
  const scope = adminScope(a);
  if (scope === null || (scope && scope.includes(person.tenantId))) return { tiers: TIERS, readOnly: false, relation: "admin" };
  return null;
}

/* ------------------------------- audit ------------------------------- */

async function audit(
  q: Q,
  a: Actor,
  entity: string,
  entityId: string,
  action: string,
  before: unknown,
  after: unknown,
  tenantId?: string | null,
) {
  await q.query(
    "INSERT INTO audit_log (actor, tenant_id, entity, entity_id, action, before, after) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [actorLabel(a), tenantId ?? null, entity, entityId, action, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after)],
  );
}

export async function auditTrail(a: Actor, entity: string, entityId: string) {
  requireAdmin(a);
  return (await db("skills")).query(
    "SELECT id, at, actor, action, before, after FROM audit_log WHERE entity = $1 AND entity_id = $2 ORDER BY at DESC LIMIT 100",
    [entity, entityId],
  );
}

/* ------------------------------- events ------------------------------ */

export type LayerEvent = { id: number; at: string; type: string; tenantId: string | null; payload: Record<string, unknown> };
type Handler = (e: LayerEvent) => void | Promise<void>;
const gh = globalThis as unknown as { __layerHandlers?: Map<string, Set<Handler>> };
gh.__layerHandlers ??= new Map();

/** In-process subscription, for Ascend running alongside the layer. */
export function onEvent(type: string, handler: Handler) {
  const set = gh.__layerHandlers!.get(type) ?? new Set<Handler>();
  set.add(handler);
  gh.__layerHandlers!.set(type, set);
}

async function emit(q: Q, type: string, tenantId: string | null, payload: Record<string, unknown>, after: LayerEvent[]) {
  const row = await q.one<{ id: string; at: Date }>(
    "INSERT INTO event (type, tenant_id, payload) VALUES ($1, $2, $3) RETURNING id, at",
    [type, tenantId, JSON.stringify(payload)],
  );
  after.push({ id: Number(row!.id), at: iso(row!.at)!, type, tenantId, payload });
}

/** Delivered after commit, so a subscriber never sees a change that rolled back. */
function deliver(events: LayerEvent[]) {
  for (const e of events) {
    for (const h of gh.__layerHandlers!.get(e.type) ?? []) {
      Promise.resolve(h(e)).catch((error) => console.error(`[skills] ${e.type} handler failed:`, error));
    }
    for (const h of gh.__layerHandlers!.get("*") ?? []) {
      Promise.resolve(h(e)).catch(() => {});
    }
  }
  if (events.length) void pushWebhooks(events);
}

async function pushWebhooks(events: LayerEvent[]) {
  try {
    const subs = await (await db("skills")).query<{ url: string; event_type: string; tenant_id: string | null }>(
      "SELECT url, event_type, tenant_id FROM subscription WHERE url IS NOT NULL",
    );
    for (const e of events) {
      for (const s of subs.filter((x) => (x.event_type === e.type || x.event_type === "*") && (!x.tenant_id || x.tenant_id === e.tenantId))) {
        fetch(s.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(e) }).catch(() => {});
      }
    }
  } catch {
    // Pull consumers read the outbox; a failed push loses nothing.
  }
}

/** S-55: consumers read events after the last id they saw. */
export async function listEvents(a: Actor, opts: { after?: number; types?: string[]; tenantId?: string; limit?: number }) {
  if (a.kind !== "system" && !isAdmin(a)) throw new LayerError("Events are for systems and administrators.", 403);
  const rows = await (await db("skills")).query(
    `SELECT id, at, type, tenant_id, payload FROM event
      WHERE id > $1 AND ($2::text[] IS NULL OR type = ANY($2)) AND ($3::text IS NULL OR tenant_id = $3)
      ORDER BY id LIMIT $4`,
    [opts.after ?? 0, opts.types?.length ? opts.types : null, opts.tenantId ?? null, Math.min(opts.limit ?? 200, 1000)],
  );
  return rows.map((r) => ({ id: Number(r.id), at: iso(r.at), type: r.type, tenantId: r.tenant_id, payload: r.payload }));
}

export async function subscribe(a: Actor, input: { eventType: string; tenantId?: string | null; url?: string | null }) {
  if (a.kind !== "system") requireAdmin(a);
  const consumer = a.kind === "system" ? a.system : actorLabel(a);
  await (await db("skills")).query(
    `INSERT INTO subscription (consumer, event_type, tenant_id, url) VALUES ($1, $2, $3, $4)
     ON CONFLICT (consumer, event_type, tenant_id) DO UPDATE SET url = EXCLUDED.url`,
    [consumer, input.eventType, input.tenantId ?? null, input.url ?? null],
  );
}

/* ------------------------------ tenants ------------------------------ */

export async function listTenants(): Promise<Tenant[]> {
  return (await (await db("skills")).query("SELECT * FROM tenant ORDER BY name")).map(toTenant);
}

export async function saveTenant(a: Actor, t: { id?: string; name: string; emailDomains: string[]; mobility: boolean; settings?: Partial<TenantSettings> }) {
  requireAdmin(a, null);
  if (adminScope(a)) throw new LayerError("Only a group-wide administrator can add or change tenants.", 403);
  const id = t.id || slug(t.name);
  return tx("skills", async (q) => {
    const before = await q.one("SELECT * FROM tenant WHERE id = $1", [id]);
    const row = await q.one(
      `INSERT INTO tenant (id, name, email_domains, mobility, settings) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email_domains = EXCLUDED.email_domains,
         mobility = EXCLUDED.mobility, settings = EXCLUDED.settings
       RETURNING *`,
      [id, t.name.trim(), t.emailDomains.map((d) => d.trim().toLowerCase()).filter(Boolean), t.mobility, JSON.stringify({ ...DEFAULT_SETTINGS, ...(t.settings ?? {}) })],
    );
    await audit(q, a, "tenant", id, before ? "update" : "create", before, row, id);
    return toTenant(row!);
  });
}

/** Which tenant a directory account belongs to, by its mailbox domain. */
export function tenantForEmail(tenants: Tenant[], email: string): string | null {
  const domain = email.split("@")[1]?.toLowerCase();
  return tenants.find((t) => t.emailDomains.includes(domain ?? ""))?.id ?? null;
}

/* ------------------------------ clusters ----------------------------- */

export async function listClusters(): Promise<Cluster[]> {
  const rows = await (await db("skills")).query("SELECT * FROM cluster ORDER BY name");
  return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, ownerEmail: r.owner_email }));
}

export async function saveCluster(a: Actor, c: { id?: string; name: string; description?: string; ownerEmail?: string | null }) {
  requireAdmin(a);
  const id = c.id || slug(c.name);
  return tx("skills", async (q) => {
    const before = await q.one("SELECT * FROM cluster WHERE id = $1", [id]);
    const row = await q.one(
      `INSERT INTO cluster (id, name, description, owner_email) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, owner_email = EXCLUDED.owner_email
       RETURNING *`,
      [id, c.name.trim(), c.description ?? "", c.ownerEmail ?? null],
    );
    await audit(q, a, "cluster", id, before ? "update" : "create", before, row);
    return { id, name: row!.name, description: row!.description, ownerEmail: row!.owner_email } as Cluster;
  });
}

/* ------------------------------- skills ------------------------------ */

async function descriptorsAsOf(q: Q, skillIds: string[], asOf: Date) {
  const rows = await q.query<{ skill_id: string; level: number; text: string }>(
    `SELECT DISTINCT ON (skill_id, level) skill_id, level, text
       FROM skill_descriptor
      WHERE skill_id = ANY($1) AND effective_from <= $2
      ORDER BY skill_id, level, effective_from DESC`,
    [skillIds, asOf],
  );
  const out = new Map<string, Record<string, string>>();
  for (const r of rows) {
    const d = out.get(r.skill_id) ?? {};
    d[String(r.level)] = r.text;
    out.set(r.skill_id, d);
  }
  return out;
}

function toSkill(r: Row, descriptors: Record<string, string> = {}): Skill {
  return {
    id: String(r.id),
    name: String(r.name),
    aliases: (r.aliases as string[]) ?? [],
    clusterId: (r.cluster_id as string) ?? null,
    type: r.type as Skill["type"],
    tenants: (r.tenants as string[]) ?? [],
    status: r.status as Skill["status"],
    mergedInto: (r.merged_into as string) ?? null,
    ownerEmail: (r.owner_email as string) ?? null,
    version: Number(r.version),
    summary: String(r.summary ?? ""),
    subSkills: (r.sub_skills as string[]) ?? [],
    hoursPerLevel: Number(r.hours_per_level ?? 12),
    descriptors,
    updatedAt: iso(r.updated_at)!,
  };
}

/** S-51: the list, with descriptors as of a date (S-12). Reading needs no special access. */
export async function listSkills(opts: { q?: string; clusterId?: string; status?: Skill["status"][]; asOf?: Date; tenantId?: string } = {}): Promise<Skill[]> {
  const q = await db("skills");
  const rows = await q.query(
    `SELECT * FROM skill
      WHERE ($1::text[] IS NULL OR status = ANY($1))
        AND ($2::text IS NULL OR cluster_id = $2)
        AND ($3::text IS NULL OR cardinality(tenants) = 0 OR $3 = ANY(tenants))
        AND ($4::text IS NULL OR lower(name) LIKE '%' || lower($4) || '%'
             OR EXISTS (SELECT 1 FROM unnest(aliases) al WHERE lower(al) LIKE '%' || lower($4) || '%'))
      ORDER BY name`,
    [opts.status?.length ? opts.status : null, opts.clusterId ?? null, opts.tenantId ?? null, opts.q?.trim() || null],
  );
  const d = await descriptorsAsOf(q, rows.map((r) => r.id), opts.asOf ?? new Date());
  return rows.map((r) => toSkill(r, d.get(r.id)));
}

export async function getSkill(id: string, asOf = new Date()): Promise<Skill | null> {
  const q = await db("skills");
  const r = await q.one("SELECT * FROM skill WHERE id = $1", [id]);
  if (!r) return null;
  return toSkill(r, (await descriptorsAsOf(q, [id], asOf)).get(id));
}

/** S-04: a name or alias resolves to the canonical skill, following merges. */
export async function resolveSkill(name: string): Promise<Skill | null> {
  const q = await db("skills");
  const needle = name.trim().toLowerCase();
  if (!needle) return null;
  let r = await q.one(
    `SELECT * FROM skill
      WHERE status IN ('active', 'merged', 'draft')
        AND (lower(name) = $1 OR EXISTS (SELECT 1 FROM unnest(aliases) al WHERE lower(al) = $1))
      ORDER BY (status = 'active') DESC LIMIT 1`,
    [needle],
  );
  for (let hops = 0; r && r.status === "merged" && r.merged_into && hops < 5; hops++) {
    r = await q.one("SELECT * FROM skill WHERE id = $1", [r.merged_into]);
  }
  return r ? getSkill(String(r.id)) : null;
}

export interface SkillInput {
  id?: string;
  name: string;
  aliases?: string[];
  clusterId?: string | null;
  type?: Skill["type"];
  tenants?: string[];
  status?: "draft" | "active";
  ownerEmail?: string | null;
  summary?: string;
  subSkills?: string[];
  hoursPerLevel?: number;
  descriptors?: Record<string, string>;
}

/** S-45: create or edit a skill. Descriptor changes are new dated rows; the old text stays readable (S-05). */
export async function saveSkill(a: Actor, input: SkillInput, effectiveFrom = new Date()): Promise<Skill> {
  refuseWhenLinked(a);
  requireAdmin(a);
  const name = input.name?.trim();
  if (!name) throw new LayerError("A skill needs a name.", 400, "S-01");
  const after: LayerEvent[] = [];
  const id = await tx("skills", async (q) => {
    const id = input.id || (await uniqueSkillId(q, name));
    const before = await q.one("SELECT * FROM skill WHERE id = $1", [id]);
    if (before && ["retired", "merged"].includes(String(before.status))) {
      throw new LayerError("A retired or merged skill cannot be edited.", 409, "S-09");
    }
    const status = input.status ?? (before?.status as string) ?? "active";
    // The cap governs hand-edited lists; the Nucleus taxonomy is the authority when linked.
    if (status === "active" && before?.status !== "active" && !isNucleus(a)) {
      const { n } = (await q.one<{ n: string }>("SELECT count(*) AS n FROM skill WHERE status = 'active'"))!;
      if (Number(n) >= MAX_ACTIVE_SKILLS) {
        throw new LayerError(`The list is at its cap of ${MAX_ACTIVE_SKILLS} active skills. Merge or retire one first.`, 409, "S-03");
      }
    }
    const clash = await q.one(
      "SELECT id FROM skill WHERE lower(name) = lower($1) AND id <> $2 AND status IN ('draft', 'active')",
      [name, id],
    );
    if (clash) throw new LayerError(`"${name}" is already on the list.`, 409, "S-04");

    const aliases = [...new Set((input.aliases ?? (before?.aliases as string[]) ?? []).map((x) => x.trim()).filter(Boolean))];
    const row = await q.one(
      `INSERT INTO skill (id, name, aliases, cluster_id, type, tenants, status, owner_email, summary, sub_skills, hours_per_level)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, aliases = EXCLUDED.aliases, cluster_id = EXCLUDED.cluster_id,
         type = EXCLUDED.type, tenants = EXCLUDED.tenants, status = EXCLUDED.status, owner_email = EXCLUDED.owner_email,
         summary = EXCLUDED.summary, sub_skills = EXCLUDED.sub_skills, hours_per_level = EXCLUDED.hours_per_level,
         version = skill.version + 1, updated_at = now()
       RETURNING *`,
      [
        id,
        name,
        aliases,
        input.clusterId ?? (before?.cluster_id as string) ?? null,
        input.type ?? (before?.type as string) ?? "technical",
        input.tenants ?? (before?.tenants as string[]) ?? [],
        status,
        input.ownerEmail ?? (before?.owner_email as string) ?? null,
        input.summary ?? (before?.summary as string) ?? "",
        input.subSkills ?? (before?.sub_skills as string[]) ?? [],
        input.hoursPerLevel ?? Number(before?.hours_per_level ?? 12),
      ],
    );
    if (input.descriptors) {
      const current = (await descriptorsAsOf(q, [id], new Date())).get(id) ?? {};
      for (const level of SKILL_LEVELS.map(String)) {
        const text = input.descriptors[level]?.trim();
        if (text && text !== current[level]) {
          await q.query(
            "INSERT INTO skill_descriptor (skill_id, level, text, effective_from, actor) VALUES ($1, $2, $3, $4, $5)",
            [id, Number(level), text, effectiveFrom, actorLabel(a)],
          );
        }
      }
    }
    await audit(q, a, "skill", id, before ? "update" : "create", before, { ...row, descriptors: input.descriptors });
    await emit(q, "skill.changed", null, { skillId: id, version: row!.version }, after);
    return id;
  });
  deliver(after);
  return (await getSkill(id))!;
}

async function uniqueSkillId(q: Q, name: string) {
  const base = slug(name);
  for (let i = 0; i < 50; i++) {
    const id = i ? `${base}-${i + 1}` : base;
    if (!(await q.one("SELECT 1 FROM skill WHERE id = $1", [id]))) return id;
  }
  return `${base}-${Date.now()}`;
}

/**
 * S-09: merging moves every piece of evidence to the surviving id. Evidence
 * is append-only, so "moves" is a copy on the survivor plus the original
 * superseded — which is also what makes the merge reversible from history.
 */
export async function mergeSkill(a: Actor, fromId: string, intoId: string) {
  refuseWhenLinked(a);
  requireAdmin(a);
  if (fromId === intoId) throw new LayerError("A skill cannot be merged into itself.", 400);
  const after: LayerEvent[] = [];
  const touched = await tx("skills", async (q) => {
    const from = await q.one("SELECT * FROM skill WHERE id = $1 FOR UPDATE", [fromId]);
    const into = await q.one("SELECT * FROM skill WHERE id = $1 FOR UPDATE", [intoId]);
    if (!from || !into) throw new LayerError("Both skills must exist.", 404);
    if (into.status !== "active") throw new LayerError("Merge into an active skill.", 409, "S-09");
    if (from.status === "merged") throw new LayerError("That skill is already merged.", 409, "S-09");

    const rows = await q.query("SELECT * FROM evidence WHERE skill_id = $1 AND superseded_by IS NULL ORDER BY id", [fromId]);
    const copies: number[] = [];
    for (const r of rows) {
      const copy = await q.one<{ id: string }>(
        `INSERT INTO evidence (tenant_id, person_id, skill_id, kind, tier, level, confidence_delta, source_system, actor,
                               reference, reason, note, detail, observed_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (source_system, reference, skill_id, kind) DO NOTHING RETURNING id`,
        [r.tenant_id, r.person_id, intoId, r.kind, r.tier, r.level, r.confidence_delta, r.source_system, r.actor,
         `merge:${r.id}`, r.reason, r.note, JSON.stringify({ ...(r.detail as object), mergedFrom: fromId, originalId: Number(r.id) }), r.observed_at, r.expires_at],
      );
      if (copy) {
        copies.push(Number(copy.id));
        await q.query("UPDATE evidence SET superseded_by = $1, superseded_reason = 'merged' WHERE id = $2", [copy.id, r.id]);
      }
    }
    // Requirements on the retired id move to the survivor, unless the role already asks for it.
    const reqs = await q.query("SELECT * FROM role_requirement WHERE skill_id = $1 AND effective_to IS NULL", [fromId]);
    for (const r of reqs) {
      await q.query("UPDATE role_requirement SET effective_to = now() WHERE id = $1", [r.id]);
      const exists = await q.one("SELECT 1 FROM role_requirement WHERE role_id = $1 AND skill_id = $2 AND effective_to IS NULL", [r.role_id, intoId]);
      if (!exists) {
        await q.query(
          `INSERT INTO role_requirement (role_id, skill_id, target_level, critical, weight, actor, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [r.role_id, intoId, r.target_level, r.critical, r.weight, actorLabel(a), `merged from ${fromId}`],
        );
      }
    }
    await q.query("UPDATE skill SET status = 'merged', merged_into = $2, updated_at = now() WHERE id = $1", [fromId, intoId]);
    const aliases = [...new Set([...(into.aliases as string[]), String(from.name), ...(from.aliases as string[])])];
    await q.query("UPDATE skill SET aliases = $2, version = version + 1, updated_at = now() WHERE id = $1", [intoId, aliases]);
    await audit(q, a, "skill", fromId, "merge", from, { mergedInto: intoId, evidenceCopies: copies, aliasesBefore: into.aliases });
    await emit(q, "skill.merged", null, { from: fromId, into: intoId }, after);
    const people = [...new Set(rows.map((r) => String(r.person_id)))];
    for (const p of people) {
      await recompute(q, p, fromId, after);
      await recompute(q, p, intoId, after);
    }
    return people.length;
  });
  deliver(after);
  return { moved: touched };
}

/** Reverses a merge from its audit record (S-09). */
export async function unmergeSkill(a: Actor, fromId: string) {
  refuseWhenLinked(a);
  requireAdmin(a);
  const after: LayerEvent[] = [];
  await tx("skills", async (q) => {
    const from = await q.one("SELECT * FROM skill WHERE id = $1 FOR UPDATE", [fromId]);
    if (!from || from.status !== "merged") throw new LayerError("That skill is not merged.", 409);
    const log = await q.one<{ before: Row; after: { mergedInto: string; evidenceCopies: number[]; aliasesBefore: string[] } }>(
      "SELECT before, after FROM audit_log WHERE entity = 'skill' AND entity_id = $1 AND action = 'merge' ORDER BY at DESC LIMIT 1",
      [fromId],
    );
    if (!log) throw new LayerError("No merge on record to reverse.", 409);
    const intoId = log.after.mergedInto;
    const copies = log.after.evidenceCopies ?? [];
    if (copies.length) {
      const originals = await q.query("SELECT id FROM evidence WHERE superseded_by = ANY($1) AND skill_id = $2", [copies, fromId]);
      await q.query("UPDATE evidence SET superseded_by = NULL, superseded_reason = NULL WHERE id = ANY($1)", [originals.map((o) => o.id)]);
      for (const c of copies) {
        await q.query("UPDATE evidence SET superseded_by = $1, superseded_reason = 'merge reversed' WHERE id = $1", [c]);
      }
    }
    await q.query("UPDATE skill SET status = 'active', merged_into = NULL, updated_at = now() WHERE id = $1", [fromId]);
    await q.query("UPDATE skill SET aliases = $2, updated_at = now() WHERE id = $1", [intoId, log.after.aliasesBefore ?? []]);
    await audit(q, a, "skill", fromId, "unmerge", { mergedInto: intoId }, null);
    await emit(q, "skill.changed", null, { skillId: fromId, unmergedFrom: intoId }, after);
    const people = await q.query("SELECT DISTINCT person_id FROM evidence WHERE skill_id = ANY($1)", [[fromId, intoId]]);
    for (const p of people) {
      await recompute(q, p.person_id, fromId, after);
      await recompute(q, p.person_id, intoId, after);
    }
  });
  deliver(after);
}

/** S-09: retiring keeps all history and only stops the skill being added to requirements. */
export async function retireSkill(a: Actor, id: string) {
  refuseWhenLinked(a);
  requireAdmin(a);
  const after: LayerEvent[] = [];
  await tx("skills", async (q) => {
    const before = await q.one("SELECT * FROM skill WHERE id = $1 FOR UPDATE", [id]);
    if (!before) throw new LayerError("No such skill.", 404);
    await q.query("UPDATE skill SET status = 'retired', updated_at = now() WHERE id = $1", [id]);
    await audit(q, a, "skill", id, "retire", before, { status: "retired" });
    await emit(q, "skill.retired", null, { skillId: id }, after);
  });
  deliver(after);
}

/* ------------------------------- roles ------------------------------- */

async function requirementsAsOf(q: Q, roleIds: string[], asOf: Date) {
  const rows = await q.query(
    `SELECT role_id, skill_id, target_level, critical, weight, effective_from FROM role_requirement
      WHERE role_id = ANY($1) AND effective_from <= $2 AND (effective_to IS NULL OR effective_to > $2)
      ORDER BY critical DESC, weight DESC, skill_id`,
    [roleIds, asOf],
  );
  const out = new Map<string, Requirement[]>();
  for (const r of rows) {
    const list = out.get(r.role_id) ?? [];
    list.push({
      skillId: r.skill_id,
      targetLevel: r.target_level,
      critical: r.critical,
      weight: Number(r.weight),
      effectiveFrom: iso(r.effective_from)!,
    });
    out.set(r.role_id, list);
  }
  return out;
}

function toRole(r: Row, requirements: Requirement[] = [], holders?: number): Role {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    name: String(r.name),
    department: String(r.department ?? ""),
    division: String(r.division ?? ""),
    jobFamily: String(r.job_family ?? ""),
    gradeBand: String(r.grade_band ?? ""),
    ownerEmail: (r.owner_email as string) ?? null,
    status: r.status as Role["status"],
    titles: (r.titles as string[]) ?? [],
    description: String(r.description ?? ""),
    requirements,
    holders,
  };
}

/** S-51: roles and their requirements as of a date (S-12). */
export async function listRoles(opts: { tenantIds?: string[] | null; asOf?: Date; status?: Role["status"][] } = {}): Promise<Role[]> {
  const q = await db("skills");
  const rows = await q.query(
    `SELECT r.*, (SELECT count(*) FROM person p WHERE p.role_id = r.id AND p.active) AS holders
       FROM role r
      WHERE ($1::text[] IS NULL OR r.tenant_id = ANY($1)) AND ($2::text[] IS NULL OR r.status = ANY($2))
      ORDER BY r.name`,
    [opts.tenantIds ?? null, opts.status?.length ? opts.status : null],
  );
  const reqs = await requirementsAsOf(q, rows.map((r) => r.id), opts.asOf ?? new Date());
  return rows.map((r) => toRole(r, reqs.get(r.id), Number(r.holders)));
}

export async function getRole(id: string, asOf = new Date()): Promise<Role | null> {
  const q = await db("skills");
  const r = await q.one(
    "SELECT r.*, (SELECT count(*) FROM person p WHERE p.role_id = r.id AND p.active) AS holders FROM role r WHERE r.id = $1",
    [id],
  );
  if (!r) return null;
  return toRole(r, (await requirementsAsOf(q, [id], asOf)).get(id), Number(r.holders));
}

export interface RoleInput {
  id?: string;
  tenantId: string;
  name: string;
  department?: string;
  division?: string;
  jobFamily?: string;
  gradeBand?: string;
  ownerEmail?: string | null;
  status?: Role["status"];
  titles?: string[];
  description?: string;
}

/** S-47: a role's own details. Requirements change through setRequirements, which dates them. */
export async function saveRole(a: Actor, input: RoleInput): Promise<Role> {
  refuseWhenLinked(a);
  requireAdmin(a, input.tenantId);
  if (!input.name?.trim()) throw new LayerError("A role needs a name.", 400, "S-06");
  const after: LayerEvent[] = [];
  const id = await tx("skills", async (q) => {
    if (!(await q.one("SELECT 1 FROM tenant WHERE id = $1", [input.tenantId]))) throw new LayerError("Unknown tenant.", 400);
    let id = input.id;
    if (!id) {
      const base = `${input.tenantId}-${slug(input.name)}`;
      id = base;
      for (let i = 2; await q.one("SELECT 1 FROM role WHERE id = $1", [id]); i++) id = `${base}-${i}`;
    }
    const before = await q.one("SELECT * FROM role WHERE id = $1", [id]);
    if (before && before.tenant_id !== input.tenantId) throw new LayerError("A role cannot move tenant.", 409);
    const row = await q.one(
      `INSERT INTO role (id, tenant_id, name, department, division, job_family, grade_band, owner_email, status, titles, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, department = EXCLUDED.department, division = EXCLUDED.division,
         job_family = EXCLUDED.job_family, grade_band = EXCLUDED.grade_band, owner_email = EXCLUDED.owner_email,
         status = EXCLUDED.status, titles = EXCLUDED.titles, description = EXCLUDED.description, updated_at = now()
       RETURNING *`,
      [
        id,
        input.tenantId,
        input.name.trim(),
        input.department ?? (before?.department as string) ?? "",
        input.division ?? (before?.division as string) ?? "",
        input.jobFamily ?? (before?.job_family as string) ?? "",
        input.gradeBand ?? (before?.grade_band as string) ?? "",
        input.ownerEmail ?? (before?.owner_email as string) ?? null,
        input.status ?? (before?.status as string) ?? "active",
        [...new Set((input.titles ?? (before?.titles as string[]) ?? []).map((t) => t.trim()).filter(Boolean))],
        input.description ?? (before?.description as string) ?? "",
      ],
    );
    if (before?.status === "active" && row!.status === "retired") {
      const holders = await q.query("SELECT name FROM person WHERE role_id = $1 AND active ORDER BY name LIMIT 20", [id]);
      if (holders.length) {
        throw new LayerError(`People still hold this role: ${holders.map((h) => h.name).join(", ")}.`, 409, "S-07");
      }
    }
    await audit(q, a, "role", id, before ? "update" : "create", before, row, input.tenantId);
    await emit(q, "role.changed", input.tenantId, { roleId: id }, after);
    return id;
  });
  deliver(after);
  return (await getRole(id))!;
}

/** S-07: a role cannot be deleted while people hold it; the layer names who. */
export async function deleteRole(a: Actor, id: string) {
  refuseWhenLinked(a);
  const role = await getRole(id);
  if (!role) throw new LayerError("No such role.", 404);
  requireAdmin(a, role.tenantId);
  await tx("skills", async (q) => {
    const holders = await q.query("SELECT name FROM person WHERE role_id = $1 AND active ORDER BY name LIMIT 20", [id]);
    if (holders.length) {
      throw new LayerError(`People still hold this role: ${holders.map((h) => h.name).join(", ")}.`, 409, "S-07");
    }
    await q.query("UPDATE role SET status = 'retired', updated_at = now() WHERE id = $1", [id]);
    await q.query("UPDATE role_requirement SET effective_to = now() WHERE role_id = $1 AND effective_to IS NULL", [id]);
    await audit(q, a, "role", id, "retire", role, null, role.tenantId);
  });
}

export interface RequirementInput {
  skillId: string;
  targetLevel: number;
  critical?: boolean;
  weight?: number;
}

/**
 * S-07 / S-08: replaces a role's requirements, dated. Rows that did not
 * change are left alone; changed and removed ones are closed and new ones
 * opened at `effectiveFrom`, so the role can be read as of any date.
 */
export async function setRequirements(
  a: Actor,
  roleId: string,
  input: RequirementInput[],
  opts: { reason?: string; effectiveFrom?: Date } = {},
): Promise<Role> {
  refuseWhenLinked(a);
  const role = await getRole(roleId);
  if (!role) throw new LayerError("No such role.", 404);
  requireAdmin(a, role.tenantId);

  if (input.length > MAX_ROLE_SKILLS && !isNucleus(a)) throw new LayerError(`A role requires at most ${MAX_ROLE_SKILLS} skills.`, 400, "S-07");
  const ids = input.map((r) => r.skillId);
  if (new Set(ids).size !== ids.length) throw new LayerError("The same skill appears twice.", 400, "S-07");
  for (const r of input) {
    if (!Number.isInteger(r.targetLevel) || r.targetLevel < 1 || r.targetLevel > MAX_SKILL_LEVEL) {
      throw new LayerError("Target levels run from P1 to P7.", 400, "S-07");
    }
    if (r.weight !== undefined && (!(r.weight > 0) || r.weight > 10)) throw new LayerError("Weights run from 0.1 to 10.", 400, "S-07");
  }
  const when = opts.effectiveFrom ?? new Date();
  const after: LayerEvent[] = [];
  await tx("skills", async (q) => {
    const skills = await q.query<{ id: string; status: string }>("SELECT id, status FROM skill WHERE id = ANY($1)", [ids]);
    for (const id of ids) {
      const s = skills.find((x) => x.id === id);
      if (!s) throw new LayerError(`Skill ${id} does not exist.`, 400, "S-07");
      const isNew = !role.requirements.some((r) => r.skillId === id);
      if (isNew && s.status !== "active") throw new LayerError(`Skill ${id} is ${s.status} and cannot be added.`, 400, "S-09");
    }
    const current = await q.query("SELECT * FROM role_requirement WHERE role_id = $1 AND effective_to IS NULL FOR UPDATE", [roleId]);
    for (const c of current) {
      const next = input.find((r) => r.skillId === c.skill_id);
      const same =
        next &&
        next.targetLevel === c.target_level &&
        Boolean(next.critical) === c.critical &&
        Number(next.weight ?? 1) === Number(c.weight);
      if (!same) await q.query("UPDATE role_requirement SET effective_to = $2 WHERE id = $1", [c.id, when]);
    }
    for (const r of input) {
      const c = current.find((x) => x.skill_id === r.skillId);
      const same =
        c && r.targetLevel === c.target_level && Boolean(r.critical) === c.critical && Number(r.weight ?? 1) === Number(c.weight);
      if (same) continue;
      await q.query(
        `INSERT INTO role_requirement (role_id, skill_id, target_level, critical, weight, effective_from, actor, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [roleId, r.skillId, r.targetLevel, Boolean(r.critical), r.weight ?? 1, when, actorLabel(a), opts.reason ?? null],
      );
    }
    await audit(q, a, "role", roleId, "requirements", role.requirements, input, role.tenantId);
    await emit(q, "role.requirements_changed", role.tenantId, { roleId }, after);
  });
  deliver(after);
  return (await getRole(roleId))!;
}

/* ------------------------------- people ------------------------------ */

export interface PersonInput {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  title?: string;
  department?: string;
  office?: string;
  managerId?: string | null;
  roleId?: string | null;
  active?: boolean;
  externalId?: string | null;
  hiredAt?: string | null;
}

/**
 * The people record writes who exists (I-02). Leavers are deactivated,
 * never deleted. A role change restarts the time-in-role clock (S-16).
 * A title with a role mapped to it lands on that role (S-06).
 */
export async function upsertPeople(a: Actor, people: PersonInput[]): Promise<{ upserted: number }> {
  if (!(a.kind === "system" && ["people", "ascend"].includes(a.system)) && !isAdmin(a)) {
    throw new LayerError("Only the people record writes people.", 403);
  }
  if (!people.length) return { upserted: 0 };
  await tx("skills", async (q) => {
    const roles = await q.query<{ id: string; tenant_id: string; titles: string[] }>("SELECT id, tenant_id, titles FROM role WHERE status = 'active'");
    const byTitle = new Map<string, string>();
    for (const r of roles) for (const t of r.titles) byTitle.set(`${r.tenant_id}|${t.trim().toLowerCase()}`, r.id);
    const rows = people.map((p) => ({
      id: p.id,
      tenant_id: p.tenantId,
      email: p.email.toLowerCase(),
      name: p.name,
      title: p.title ?? "",
      department: p.department ?? "",
      office: p.office ?? "",
      manager_id: p.managerId ?? null,
      role_id: p.roleId === undefined ? byTitle.get(`${p.tenantId}|${(p.title ?? "").trim().toLowerCase()}`) ?? null : p.roleId,
      role_given: p.roleId !== undefined,
      active: p.active ?? true,
      external_id: p.externalId ?? null,
      hired_at: p.hiredAt ?? null,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      // A role given by the caller is set; otherwise a held role is kept and
      // an empty one takes whatever the title maps to.
      const nextRole = `CASE WHEN (SELECT x.role_given FROM x WHERE x.id = p.id) THEN EXCLUDED.role_id
                             ELSE COALESCE(p.role_id, EXCLUDED.role_id) END`;
      await q.query(
        `WITH x AS (
           SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(id text, tenant_id text, email text, name text, title text,
             department text, office text, manager_id text, role_id text, role_given boolean, active boolean,
             external_id text, hired_at text))
         INSERT INTO person AS p (id, tenant_id, email, name, title, department, office, manager_id, role_id, role_since,
                                  active, external_id, hired_at, synced_at)
         SELECT x.id, x.tenant_id, x.email, x.name, x.title, x.department, x.office, x.manager_id, x.role_id,
                CASE WHEN x.role_id IS NULL THEN NULL ELSE current_date END, x.active, x.external_id, x.hired_at::date, now()
           FROM x
         ON CONFLICT (id) DO UPDATE SET
           tenant_id = EXCLUDED.tenant_id, email = EXCLUDED.email, name = EXCLUDED.name, title = EXCLUDED.title,
           department = EXCLUDED.department, office = EXCLUDED.office, manager_id = EXCLUDED.manager_id,
           role_id = ${nextRole},
           role_since = CASE WHEN p.role_id IS DISTINCT FROM (${nextRole})
                             THEN CASE WHEN (${nextRole}) IS NULL THEN NULL ELSE current_date END
                             ELSE p.role_since END,
           active = EXCLUDED.active, external_id = COALESCE(EXCLUDED.external_id, p.external_id),
           hired_at = COALESCE(EXCLUDED.hired_at, p.hired_at), synced_at = now()`,
        [JSON.stringify(rows.slice(i, i + 500))],
      );
    }
    // Linked to Nucleus, a person's skills come from their role in company
    // data: there is nothing for them to confirm first (C-32 is waived).
    if (nucleusLinked()) {
      await q.query("UPDATE person SET profile_confirmed_at = now() WHERE profile_confirmed_at IS NULL AND id = ANY($1)", [
        rows.map((r) => r.id),
      ]);
    }
  });
  return { upserted: people.length };
}

/**
 * Linked to Nucleus: everyone's profile is set from their role (company
 * data), so nobody is asked to confirm their skills before using Ascend.
 * Levels still come only from evidence (assessment, manager, certificates).
 */
export async function setProfilesFromRoles(): Promise<number> {
  if (!nucleusLinked()) return 0;
  const rows = await (await db("skills")).query("UPDATE person SET profile_confirmed_at = now() WHERE profile_confirmed_at IS NULL RETURNING id");
  return rows.length;
}

export async function getPerson(id: string): Promise<Person | null> {
  const r = await (await db("skills")).one("SELECT * FROM person WHERE id = $1", [id]);
  return r ? toPerson(r) : null;
}

/** Direct reports (M-01), and the people one level further down for read-only views (M-07). */
export async function teamOf(managerId: string): Promise<{ direct: Person[]; skip: Person[] }> {
  const q = await db("skills");
  const direct = (await q.query("SELECT * FROM person WHERE manager_id = $1 AND active ORDER BY name", [managerId])).map(toPerson);
  const skip = direct.length
    ? (await q.query("SELECT * FROM person WHERE manager_id = ANY($1) AND active ORDER BY name", [direct.map((d) => d.id)])).map(toPerson)
    : [];
  return { direct, skip };
}

export async function isManager(personId: string): Promise<boolean> {
  return Boolean(await (await db("skills")).one("SELECT 1 FROM person WHERE manager_id = $1 AND active LIMIT 1", [personId]));
}

/* ----------------------------- profiles ------------------------------ */

async function settingsFor(q: Q, tenantId: string): Promise<TenantSettings> {
  const t = await q.one<{ settings: Partial<TenantSettings> }>("SELECT settings FROM tenant WHERE id = $1", [tenantId]);
  return { ...DEFAULT_SETTINGS, ...(t?.settings ?? {}) };
}

/** S-13: recompute one person-skill row; raises profile.changed when level or tier moved (S-28). */
async function recompute(q: Q, personId: string, skillId: string, after: LayerEvent[]): Promise<ProfileRow> {
  const person = await q.one<{ tenant_id: string }>("SELECT tenant_id FROM person WHERE id = $1", [personId]);
  if (!person) throw new LayerError("No such person.", 404);
  const evidence = (await q.query("SELECT * FROM evidence WHERE person_id = $1 AND skill_id = $2", [personId, skillId])).map(toEvidence);
  const next = computeProfile(personId, skillId, evidence, { settings: await settingsFor(q, person.tenant_id) });
  const before = await q.one("SELECT * FROM profile WHERE person_id = $1 AND skill_id = $2", [personId, skillId]);
  await q.query(
    `INSERT INTO profile (person_id, skill_id, tenant_id, level, tier, confidence, last_evidence_at, decay_at, remeasure_due, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (person_id, skill_id) DO UPDATE SET level = EXCLUDED.level, tier = EXCLUDED.tier, confidence = EXCLUDED.confidence,
       last_evidence_at = EXCLUDED.last_evidence_at, decay_at = EXCLUDED.decay_at, remeasure_due = EXCLUDED.remeasure_due,
       tenant_id = EXCLUDED.tenant_id, updated_at = now()`,
    [personId, skillId, person.tenant_id, next.level, next.tier, next.confidence, next.lastEvidenceAt, next.decayAt, next.remeasureDue],
  );
  const moved = !before || before.level !== next.level || before.tier !== next.tier || before.remeasure_due !== next.remeasureDue;
  if (moved) {
    await emit(
      q,
      "profile.changed",
      person.tenant_id,
      {
        personId,
        skillId,
        old: before ? { level: before.level, tier: before.tier } : null,
        new: { level: next.level, tier: next.tier },
        remeasureDue: next.remeasureDue,
      },
      after,
    );
  }
  return next;
}

/**
 * A person's profile: every skill their role requires (shown with no level
 * until evidence arrives, S-16) and every skill they hold evidence for.
 */
export async function getProfile(
  a: Actor,
  personId: string,
  opts: { withEvidence?: boolean; asOf?: Date; roleId?: string | null } = {},
): Promise<PersonProfile & { access: ReadAccess }> {
  const q = await db("skills");
  const pr = await q.one("SELECT * FROM person WHERE id = $1", [personId]);
  if (!pr) throw new LayerError("No such person.", 404);
  const person = toPerson(pr);
  const access = await readAccess(q, a, person);
  if (!access) throw new LayerError("You cannot see this person's profile.", 403, "S-26");

  const asOf = opts.asOf ?? new Date();
  const roleId = opts.roleId === undefined ? person.roleId : opts.roleId;
  const role = roleId ? await getRole(roleId, asOf) : null;
  if (role && opts.roleId && role.tenantId !== person.tenantId) {
    const t = await q.one<{ mobility: boolean }>("SELECT mobility FROM tenant WHERE id = $1", [role.tenantId]);
    if (!t?.mobility) throw new LayerError("That tenant does not allow mobility reads.", 403, "S-27");
  }
  const profile = (await q.query("SELECT * FROM profile WHERE person_id = $1", [personId])).map(toProfile);
  const evidence = (
    await q.query(
      `SELECT e.*, p.name AS actor_name FROM evidence e
         LEFT JOIN person p ON p.id = regexp_replace(e.actor, '^([a-z]+:)?', '')
        WHERE e.person_id = $1 ORDER BY e.observed_at DESC`,
      [personId],
    )
  ).map(toEvidence);

  const skillIds = [...new Set([...(role?.requirements ?? []).map((r) => r.skillId), ...profile.filter((p) => p.level !== null || p.remeasureDue).map((p) => p.skillId)])];
  const skills = skillIds.length ? await q.query("SELECT s.*, c.name AS cluster_name FROM skill s LEFT JOIN cluster c ON c.id = s.cluster_id WHERE s.id = ANY($1)", [skillIds]) : [];
  const descriptors = await descriptorsAsOf(q, skillIds, asOf);

  const lines: ProfileLine[] = skillIds.map((skillId) => {
    const s = skills.find((x) => x.id === skillId);
    const req = role?.requirements.find((r) => r.skillId === skillId);
    const row = profile.find((p) => p.skillId === skillId);
    const own = evidence.filter((e) => e.skillId === skillId);
    const visible = row && row.tier && access.tiers.includes(row.tier) ? row : null;
    const level = visible?.level ?? null;
    const target = (req?.targetLevel as Level) ?? null;
    return {
      personId,
      skillId,
      level,
      tier: visible?.tier ?? null,
      confidence: visible?.confidence ?? 0,
      lastEvidenceAt: row?.lastEvidenceAt ?? null,
      decayAt: visible?.decayAt ?? null,
      remeasureDue: row?.remeasureDue ?? false,
      skillName: String(s?.name ?? skillId),
      clusterName: String(s?.cluster_name ?? ""),
      target,
      critical: Boolean(req?.critical),
      gap: target ? Math.max(0, target - (level ?? 0)) : 0,
      required: Boolean(req),
      descriptors: descriptors.get(skillId) ?? {},
      subSkills: (s?.sub_skills as string[]) ?? [],
      declaredLevel: declaredLevel(own),
      evidence: opts.withEvidence ? own.filter((e) => e.tier === "confidence" || access.tiers.includes(e.tier as Tier)) : undefined,
    };
  });
  // Critical first, then by gap (C-36).
  lines.sort((x, y) => Number(y.critical) - Number(x.critical) || y.gap - x.gap || x.skillName.localeCompare(y.skillName));
  return { person, role, lines, visibleTiers: access.tiers, access };
}

/** Planning levels for many people at once — a system read, for Ascend's organisation views. */
export async function profilesFor(personIds: string[]): Promise<ProfileRow[]> {
  if (!personIds.length) return [];
  return (await (await db("skills")).query("SELECT * FROM profile WHERE person_id = ANY($1)", [personIds])).map(toProfile);
}

/** S-33: a skill's level distribution across the organisation, a role and a team, by validated/verified tier. */
export async function distribution(skillId: string, opts: { tenantId: string; roleId?: string | null; teamIds?: string[] }) {
  const q = await db("skills");
  const count = async (where: string, params: unknown[]) => {
    const rows = await q.query<{ level: number; n: string }>(
      `SELECT pr.level, count(*) AS n FROM profile pr JOIN person p ON p.id = pr.person_id
        WHERE pr.skill_id = $1 AND pr.tier IN ('validated', 'verified') AND pr.level IS NOT NULL AND p.active AND ${where}
        GROUP BY pr.level`,
      [skillId, ...params],
    );
    const out: Record<string, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const r of rows) out[String(r.level)] = Number(r.n);
    return out;
  };
  return {
    organisation: await count("p.tenant_id = $2", [opts.tenantId]),
    role: opts.roleId ? await count("p.role_id = $2", [opts.roleId]) : null,
    team: opts.teamIds?.length ? await count("p.id = ANY($2)", [opts.teamIds]) : null,
    target: opts.roleId
      ? ((await q.one<{ target_level: number }>(
          "SELECT target_level FROM role_requirement WHERE role_id = $1 AND skill_id = $2 AND effective_to IS NULL",
          [opts.roleId, skillId],
        ))?.target_level ?? null)
      : null,
  };
}

/* ------------------------------ evidence ----------------------------- */

export interface EvidenceInput {
  kind: EvidenceKind;
  personId: string;
  skillId: string;
  level?: number | null;
  reference: string;
  sourceSystem?: string;
  reason?: string | null;
  note?: string | null;
  detail?: Record<string, unknown>;
  observedAt?: string;
  expiresAt?: string | null;
}

export interface WriteResult {
  id: number;
  duplicate: boolean;
  profile: ProfileRow;
}

/**
 * S-52 / S-53: one typed write. Each kind is checked against its rule in
 * section 5 before it is accepted; a rejected write says which rule it
 * broke. A reference already recorded is acknowledged, not duplicated.
 */
export async function writeEvidence(a: Actor, input: EvidenceInput): Promise<WriteResult> {
  const after: LayerEvent[] = [];
  const result = await tx("skills", (q) => writeOne(q, a, input, after));
  deliver(after);
  return result;
}

/** Several writes in one transaction: all land or none do (M-02 saves many at once). */
export async function writeEvidenceBatch(a: Actor, inputs: EvidenceInput[]): Promise<WriteResult[]> {
  const after: LayerEvent[] = [];
  const results = await tx("skills", async (q) => {
    const out: WriteResult[] = [];
    for (const input of inputs) out.push(await writeOne(q, a, input, after));
    return out;
  });
  deliver(after);
  return results;
}

async function writeOne(q: Q, a: Actor, input: EvidenceInput, after: LayerEvent[]): Promise<WriteResult> {
  const kind = input.kind;
  const tier = KIND_TIER[kind];
  if (!tier) throw new LayerError(`Unknown evidence type "${kind}".`, 400, "S-52");
  if (!input.reference?.trim()) throw new LayerError("Every write carries a reference.", 400, "S-53");

  const pr = await q.one("SELECT * FROM person WHERE id = $1", [input.personId]);
  if (!pr) throw new LayerError("No such person.", 404);
  const person = toPerson(pr);
  if (!person.active) throw new LayerError("That person has left; their profile is closed to new evidence.", 409);
  const skill = await q.one<{ id: string; status: string; merged_into: string | null }>("SELECT id, status, merged_into FROM skill WHERE id = $1", [input.skillId]);
  if (!skill) throw new LayerError("A skill must exist on the list; free text is a skill request.", 400, "S-15");
  if (skill.status === "merged") throw new LayerError(`That skill was merged into ${skill.merged_into}; write to it instead.`, 409, "S-09");
  if (skill.status !== "active" && kind !== "kpi") throw new LayerError(`That skill is ${skill.status}.`, 409, "S-09");

  // S-53: a write already recorded is acknowledged before any rule runs, so a
  // retry of an accepted write never comes back as a rejection.
  const sourceSystem = a.kind === "system" ? a.system : input.sourceSystem ?? "ascend";
  const seen = await q.one<{ id: string }>(
    "SELECT id FROM evidence WHERE source_system = $1 AND reference = $2 AND skill_id = $3 AND kind = $4",
    [sourceSystem, input.reference.trim(), input.skillId, kind],
  );
  if (seen) {
    const profile = await q.one("SELECT * FROM profile WHERE person_id = $1 AND skill_id = $2", [person.id, input.skillId]);
    return { id: Number(seen.id), duplicate: true, profile: profile ? toProfile(profile) : computeProfile(person.id, input.skillId, []) };
  }

  const level = input.level ?? null;
  const needsLevel = tier !== "confidence";
  if (needsLevel && (!Number.isInteger(level) || level! < 1 || level! > MAX_SKILL_LEVEL)) {
    throw new LayerError("This evidence needs a level from P1 to P7.", 400, "S-52");
  }
  const source = a.kind === "system" ? a.system : input.sourceSystem ?? "ascend";
  const actorId = a.kind === "person" ? a.personId : `system:${a.system}`;
  const detail: Record<string, unknown> = { ...(input.detail ?? {}) };
  let confidenceDelta = 0;
  let expiresAt = input.expiresAt ?? null;
  let reason = input.reason?.trim() || null;

  const isSelf = a.kind === "person" && a.personId === person.id;
  const asSystem = (...systems: string[]) => a.kind === "system" && systems.includes(a.system);

  switch (kind) {
    case "declared": {
      // S-15: the person's own claim, from Ascend My skills or Jazzy acting as them.
      if (!isSelf) throw new LayerError("Only the person declares their own skills.", 403, "S-15");
      break;
    }
    case "peer": {
      // S-17.
      if (a.kind !== "person" || isSelf) throw new LayerError("A peer validates someone else.", 403, "S-17");
      const peer = await q.one("SELECT * FROM person WHERE id = $1", [a.personId]);
      const p = peer ? toPerson(peer) : null;
      const related = p && (
        (p.managerId && p.managerId === person.managerId) || (p.department && p.department === person.department)
      );
      if (!related) throw new LayerError("Peers must share a manager, department or project.", 403, "S-17");
      if (!input.note?.trim()) throw new LayerError("A peer writes one line of context.", 400, "S-17");
      const peerRow = await q.one<{ level: number; tier: string }>("SELECT level, tier FROM profile WHERE person_id = $1 AND skill_id = $2", [a.personId, input.skillId]);
      detail.peerVerifiedP4 = peerRow?.tier === "verified" && (peerRow.level ?? 0) >= 4;
      detail.observedLevel = level;
      break;
    }
    case "validated": {
      // S-18: the direct manager only; lowering below the declared level needs a reason.
      if (a.kind !== "person" || person.managerId !== a.personId) {
        throw new LayerError("Only the direct manager validates. Dotted-line managers cannot.", 403, "S-18");
      }
      const own = (await q.query("SELECT * FROM evidence WHERE person_id = $1 AND skill_id = $2", [person.id, input.skillId])).map(toEvidence);
      const declared = declaredLevel(own);
      if (declared && level! < declared && !reason) {
        throw new LayerError("Setting a level below the declared one needs a one-line reason the person will see.", 400, "S-18");
      }
      break;
    }
    case "verified_sitting": {
      // S-19: an Ascend sitting with at least three scored questions on the skill.
      if (!asSystem("ascend")) throw new LayerError("Sitting results come from Ascend.", 403, "S-19");
      if (Number(detail.scoredQuestions ?? 0) < MIN_SCORED_FOR_LEVEL) {
        throw new LayerError(`A level needs at least ${MIN_SCORED_FOR_LEVEL} scored questions on the skill.`, 400, "S-19");
      }
      break;
    }
    case "verified_checkpoint": {
      if (!asSystem("ascend")) throw new LayerError("Checkpoint results come from Ascend.", 403, "S-19");
      if (!detail.passed) throw new LayerError("Only a passed checkpoint writes verified evidence.", 400, "S-19");
      break;
    }
    case "verified_at_hire": {
      // S-19 / S-30: Moxiv, once, with an at-hire marker.
      if (!asSystem("moxiv")) throw new LayerError("At-hire evidence comes from Moxiv.", 403, "S-19");
      const prior = await q.one("SELECT 1 FROM evidence WHERE person_id = $1 AND skill_id = $2 AND kind = 'verified_at_hire'", [person.id, input.skillId]);
      if (prior) throw new LayerError("At-hire evidence is written once per skill.", 409, "S-19");
      detail.atHire = true;
      break;
    }
    case "certification": {
      // S-19: only from the approved list, at its mapped level, expiring on its own date.
      const certId = String(detail.certificationId ?? "");
      const cert = await q.one<{ skill_id: string; level: number; valid_months: number; name: string }>(
        "SELECT * FROM certification WHERE id = $1",
        [certId],
      );
      if (!cert || cert.skill_id !== input.skillId) throw new LayerError("That certification is not on the approved list for this skill.", 400, "S-19");
      if (level !== cert.level) throw new LayerError(`That certification counts at P${cert.level}.`, 400, "S-19");
      if (!isSelf && !isAdmin(a) && a.kind !== "system") throw new LayerError("Not allowed.", 403);
      const issued = input.observedAt ? Date.parse(input.observedAt) : Date.now();
      expiresAt ??= new Date(issued + cert.valid_months * 30.44 * 86400000).toISOString();
      detail.certificationName = cert.name;
      break;
    }
    case "completion": {
      // S-20: confidence only.
      if (!asSystem("ascend", "udemy")) throw new LayerError("Completions come from Ascend or Udemy.", 403, "S-20");
      confidenceDelta = CONFIDENCE_DELTA.completion;
      break;
    }
    case "tempo": {
      if (!asSystem("ascend")) throw new LayerError("Tempo checkpoints come from Ascend.", 403, "T-15");
      confidenceDelta = CONFIDENCE_DELTA.tempo;
      break;
    }
    case "kpi": {
      // S-21: met or not met, never the value.
      if (!asSystem("performance")) throw new LayerError("KPI outcomes come from the performance module.", 403, "S-21");
      const met = Boolean(detail.met);
      for (const k of Object.keys(detail)) if (!["met", "kpiId", "cycle"].includes(k)) delete detail[k];
      confidenceDelta = met ? CONFIDENCE_DELTA.kpi : 0;
      break;
    }
    case "time_in_role": {
      if (!asSystem("skills")) throw new LayerError("Time-in-role evidence is added by the layer itself.", 403, "S-16");
      break;
    }
  }
  if (!needsLevel) reason = reason ?? null;

  const inserted = await q.one<{ id: string }>(
    `INSERT INTO evidence (tenant_id, person_id, skill_id, kind, tier, level, confidence_delta, source_system, actor,
                           reference, reason, note, detail, observed_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, COALESCE($14::timestamptz, now()), $15)
     ON CONFLICT (source_system, reference, skill_id, kind) DO NOTHING
     RETURNING id`,
    [person.tenantId, person.id, input.skillId, kind, tier, needsLevel ? level : null, confidenceDelta, source, actorId,
     input.reference.trim(), reason, input.note?.trim() || null, JSON.stringify(detail), input.observedAt ?? null, expiresAt],
  );
  if (!inserted) {
    const existing = await q.one<{ id: string }>(
      "SELECT id FROM evidence WHERE source_system = $1 AND reference = $2 AND skill_id = $3 AND kind = $4",
      [source, input.reference.trim(), input.skillId, kind],
    );
    const profile = await q.one("SELECT * FROM profile WHERE person_id = $1 AND skill_id = $2", [person.id, input.skillId]);
    return {
      id: Number(existing?.id),
      duplicate: true,
      profile: profile ? toProfile(profile) : computeProfile(person.id, input.skillId, []),
    };
  }
  const profile = await recompute(q, person.id, input.skillId, after);
  return { id: Number(inserted.id), duplicate: false, profile };
}

/** A correction supersedes; the row stays in history (S-13, SP-06). */
export async function supersedeEvidence(a: Actor, evidenceId: number, reason: string) {
  if (!reason?.trim()) throw new LayerError("Say why the evidence is being corrected.", 400);
  const after: LayerEvent[] = [];
  await tx("skills", async (q) => {
    const row = await q.one("SELECT * FROM evidence WHERE id = $1 FOR UPDATE", [evidenceId]);
    if (!row) throw new LayerError("No such evidence.", 404);
    requireAdmin(a, String(row.tenant_id));
    if (row.superseded_by) throw new LayerError("Already superseded.", 409);
    await q.query("UPDATE evidence SET superseded_by = id, superseded_reason = $2 WHERE id = $1", [evidenceId, reason.trim()]);
    await audit(q, a, "evidence", String(evidenceId), "supersede", row, { reason }, String(row.tenant_id));
    await recompute(q, String(row.person_id), String(row.skill_id), after);
  });
  deliver(after);
}

/* ----------------------------- declaration --------------------------- */

export async function getDraft(personId: string): Promise<DeclarationDraft[]> {
  const rows = await (await db("skills")).query("SELECT * FROM declaration_draft WHERE person_id = $1", [personId]);
  return rows.map((r) => ({ skillId: r.skill_id, level: r.level, rationale: r.rationale, source: r.source }));
}

/** S-32: a pre-fill run replaces the person's draft. Nothing is evidence until they confirm. */
export async function saveDraft(personId: string, items: DeclarationDraft[]) {
  await tx("skills", async (q) => {
    await q.query("DELETE FROM declaration_draft WHERE person_id = $1", [personId]);
    for (const d of items) {
      await q.query(
        `INSERT INTO declaration_draft (person_id, skill_id, level, rationale, source)
         SELECT $1, $2, $3, $4, $5 WHERE EXISTS (SELECT 1 FROM skill WHERE id = $2 AND status = 'active')
         ON CONFLICT DO NOTHING`,
        [personId, d.skillId, d.level, d.rationale.slice(0, 400), d.source],
      );
    }
  });
}

/**
 * S-15 / C-37: the person confirms, edits or removes each skill. Each kept
 * skill writes declared evidence; the profile is marked confirmed.
 */
export async function confirmDeclaration(a: Actor, personId: string, items: { skillId: string; level: number | null }[]) {
  if (a.kind !== "person" || a.personId !== personId) throw new LayerError("Only the person confirms their own profile.", 403, "S-15");
  const stamp = new Date().toISOString();
  const kept = items.filter((i) => i.level !== null);
  const after: LayerEvent[] = [];
  await tx("skills", async (q) => {
    for (const i of kept) {
      await writeOne(
        q,
        a,
        { kind: "declared", personId, skillId: i.skillId, level: i.level, reference: `declaration:${personId}:${stamp}`, sourceSystem: a.via ?? "ascend" },
        after,
      );
    }
    await q.query("UPDATE person SET profile_confirmed_at = now() WHERE id = $1", [personId]);
    await q.query("DELETE FROM declaration_draft WHERE person_id = $1", [personId]);
  });
  deliver(after);
  return { declared: kept.length };
}

/* ------------------------------ requests ----------------------------- */

/** S-10: anyone can request a missing skill with a one-line reason. */
export async function createRequest(a: Actor, input: { name: string; reason: string; clusterId?: string | null; suggestedSkillId?: string | null }) {
  if (a.kind !== "person") throw new LayerError("A person makes a skill request.", 403);
  const name = input.name?.trim();
  const reason = input.reason?.trim();
  if (!name || !reason) throw new LayerError("Name the skill and give a one-line reason.", 400, "S-10");
  const person = await getPerson(a.personId);
  if (!person) throw new LayerError("No such person.", 404);
  const existing = await resolveSkill(name);
  const row = await (await db("skills")).one(
    `INSERT INTO skill_request (tenant_id, requester_id, source_system, name, reason, cluster_id, suggested_skill_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [person.tenantId, a.personId, a.via ?? "ascend", name.slice(0, 120), reason.slice(0, 300), input.clusterId ?? null, input.suggestedSkillId ?? existing?.id ?? null],
  );
  return toRequest(row!);
}

export async function listRequests(a: Actor, opts: { status?: SkillRequest["status"][]; mine?: boolean } = {}) {
  const q = await db("skills");
  if (opts.mine && a.kind === "person") {
    const rows = await q.query("SELECT * FROM skill_request WHERE requester_id = $1 ORDER BY created_at DESC", [a.personId]);
    return rows.map(toRequest);
  }
  requireAdmin(a);
  const scope = adminScope(a);
  const rows = await q.query(
    `SELECT r.*, p.name AS requester_name FROM skill_request r LEFT JOIN person p ON p.id = r.requester_id
      WHERE ($1::text[] IS NULL OR r.status = ANY($1)) AND ($2::text[] IS NULL OR r.tenant_id = ANY($2))
      ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 500`,
    [opts.status?.length ? opts.status : null, scope ?? null],
  );
  return rows.map(toRequest);
}

/** S-46: approve into the list, merge into an existing skill, or decline — with a reply the requester sees. */
export async function decideRequest(
  a: Actor,
  id: number,
  input: { decision: "approve" | "merge" | "decline"; reply: string; skillId?: string; clusterId?: string | null; name?: string },
) {
  const q0 = await db("skills");
  const req = await q0.one("SELECT * FROM skill_request WHERE id = $1", [id]);
  if (!req) throw new LayerError("No such request.", 404);
  requireAdmin(a, String(req.tenant_id));
  if (req.status !== "open") throw new LayerError("That request is already decided.", 409);
  if (!input.reply?.trim()) throw new LayerError("Write the reply the requester will see.", 400, "S-10");

  let resolved: string | null = null;
  if (input.decision === "approve") {
    const skill = await saveSkill(a, {
      name: input.name?.trim() || String(req.name),
      clusterId: input.clusterId ?? (req.cluster_id as string) ?? null,
      status: "active",
      summary: String(req.reason),
    });
    resolved = skill.id;
  } else if (input.decision === "merge") {
    const target = input.skillId ? await getSkill(input.skillId) : null;
    if (!target || target.status !== "active") throw new LayerError("Pick the active skill it is the same as.", 400);
    await saveSkill(a, { id: target.id, name: target.name, aliases: [...target.aliases, String(req.name)] });
    resolved = target.id;
  }
  await tx("skills", async (q) => {
    await q.query(
      `UPDATE skill_request SET status = $2, decided_by = $3, reply = $4, resolved_skill_id = $5, decided_at = now() WHERE id = $1`,
      [id, input.decision === "approve" ? "approved" : input.decision === "merge" ? "merged" : "declined", actorLabel(a), input.reply.trim(), resolved],
    );
    await audit(q, a, "skill_request", String(id), input.decision, req, { reply: input.reply, resolved }, String(req.tenant_id));
  });
}

/* ---------------------------- certifications ------------------------- */

export async function listCertifications() {
  const rows = await (await db("skills")).query("SELECT * FROM certification ORDER BY name");
  return rows.map((r) => ({ id: r.id, name: r.name, issuer: r.issuer, skillId: r.skill_id, level: r.level, validMonths: r.valid_months }));
}

/* ----------------------------- maintenance --------------------------- */

/**
 * Daily: recompute every profile so decay lands on its date (S-22), and add
 * time-in-role evidence after 24 months in a role (S-16).
 */
export async function runMaintenance(): Promise<{ recomputed: number; timeInRole: number; changed: number }> {
  const sys: Actor = { kind: "system", system: "skills" };
  const after: LayerEvent[] = [];
  let timeInRole = 0;
  const q = await db("skills");
  const due = await q.query<{ person_id: string; skill_id: string; target_level: number; role_id: string }>(
    `SELECT p.id AS person_id, rr.skill_id, rr.target_level, p.role_id FROM person p
       JOIN role_requirement rr ON rr.role_id = p.role_id AND rr.effective_to IS NULL
      WHERE p.active AND p.role_since IS NOT NULL AND p.role_since <= current_date - interval '24 months'`,
  );
  for (const d of due) {
    const r = await writeEvidence(sys, {
      kind: "time_in_role",
      personId: d.person_id,
      skillId: d.skill_id,
      level: d.target_level,
      reference: `time-in-role:${d.person_id}:${d.role_id}`,
      note: "24 months in the role; added at the role's target, marked as time in role.",
    }).catch(() => null);
    if (r && !r.duplicate) timeInRole++;
  }
  const rows = await q.query<{ person_id: string; skill_id: string }>("SELECT person_id, skill_id FROM profile");
  let changed = 0;
  for (const r of rows) {
    await tx("skills", async (t) => {
      const before = after.length;
      await recompute(t, r.person_id, r.skill_id, after);
      if (after.length > before) changed++;
    });
  }
  deliver(after);
  return { recomputed: rows.length, timeInRole, changed };
}

/* --------------------------- export / import ------------------------- */

/** S-11: the whole list as one file. */
export async function exportList(a: Actor) {
  requireAdmin(a);
  const [clusters, skills, roles] = await Promise.all([listClusters(), listSkills(), listRoles({ tenantIds: adminScope(a) ?? null })]);
  return { exportedAt: new Date().toISOString(), version: 1, clusters, skills, roles };
}

/** S-11: an import with missing names or broken links is rejected before anything is saved. */
export async function importList(a: Actor, file: { clusters?: Cluster[]; skills?: SkillInput[]; roles?: (RoleInput & { requirements?: RequirementInput[] })[] }) {
  refuseWhenLinked(a);
  requireAdmin(a);
  const problems: string[] = [];
  const clusterIds = new Set([...(await listClusters()).map((c) => c.id), ...(file.clusters ?? []).map((c) => c.id || slug(c.name))]);
  const skillIds = new Set([...(await listSkills()).map((s) => s.id), ...(file.skills ?? []).map((s) => s.id || slug(s.name))]);
  for (const c of file.clusters ?? []) if (!c.name?.trim()) problems.push(`A cluster has no name.`);
  for (const s of file.skills ?? []) {
    if (!s.name?.trim()) problems.push(`A skill has no name.`);
    if (s.clusterId && !clusterIds.has(s.clusterId)) problems.push(`Skill "${s.name}" points at missing cluster ${s.clusterId}.`);
  }
  const tenants = new Set((await listTenants()).map((t) => t.id));
  for (const r of file.roles ?? []) {
    if (!r.name?.trim()) problems.push(`A role has no name.`);
    if (!tenants.has(r.tenantId)) problems.push(`Role "${r.name}" points at missing tenant ${r.tenantId}.`);
    for (const req of r.requirements ?? []) {
      if (!skillIds.has(req.skillId)) problems.push(`Role "${r.name}" requires missing skill ${req.skillId}.`);
    }
    if ((r.requirements?.length ?? 0) > MAX_ROLE_SKILLS) problems.push(`Role "${r.name}" has more than ${MAX_ROLE_SKILLS} skills.`);
  }
  if (problems.length) throw new LayerError(`Nothing was imported:\n${problems.slice(0, 30).join("\n")}`, 400, "S-11");

  for (const c of file.clusters ?? []) await saveCluster(a, c);
  for (const s of file.skills ?? []) await saveSkill(a, s);
  for (const r of file.roles ?? []) {
    const role = await saveRole(a, r);
    if (r.requirements) await setRequirements(a, role.id, r.requirements, { reason: "import" });
  }
  return { clusters: file.clusters?.length ?? 0, skills: file.skills?.length ?? 0, roles: file.roles?.length ?? 0 };
}

/* ------------------------------ overview ----------------------------- */

/**
 * v2.0 A-36 / A-38, layer S-61: per tenant, how far people have got, and
 * the configuration problems that stop them getting further.
 */
export async function overviewFigures(tenantIds: string[] | null) {
  const q = await db("skills");
  const rows = await q.query<Record<string, string>>(
    `SELECT t.id AS tenant, t.name,
            count(p.id) FILTER (WHERE p.active) AS people,
            count(p.id) FILTER (WHERE p.active AND p.profile_confirmed_at IS NOT NULL) AS confirmed,
            count(p.id) FILTER (WHERE p.active AND EXISTS (SELECT 1 FROM profile pr WHERE pr.person_id = p.id AND pr.tier = 'validated')) AS with_validated,
            count(p.id) FILTER (WHERE p.active AND EXISTS (SELECT 1 FROM profile pr WHERE pr.person_id = p.id AND pr.tier = 'verified')) AS with_verified,
            count(p.id) FILTER (WHERE p.active AND p.role_id IS NULL) AS no_role
       FROM tenant t LEFT JOIN person p ON p.tenant_id = t.id
      WHERE ($1::text[] IS NULL OR t.id = ANY($1))
      GROUP BY t.id, t.name ORDER BY count(p.id) DESC`,
    [tenantIds],
  );
  const measured = await q.query<{ person_id: string; tenant_id: string }>(
    `SELECT DISTINCT person_id, tenant_id FROM evidence
      WHERE kind IN ('verified_sitting', 'verified_checkpoint', 'verified_at_hire') AND superseded_by IS NULL
        AND ($1::text[] IS NULL OR tenant_id = ANY($1))`,
    [tenantIds],
  );
  const confirmedIds = await q.query<{ id: string; tenant_id: string }>(
    `SELECT id, tenant_id FROM person WHERE active AND profile_confirmed_at IS NOT NULL AND ($1::text[] IS NULL OR tenant_id = ANY($1))`,
    [tenantIds],
  );
  const emptyRoles = await q.query<{ id: string; name: string; tenant_id: string }>(
    `SELECT r.id, r.name, r.tenant_id FROM role r
      WHERE r.status = 'active' AND ($1::text[] IS NULL OR r.tenant_id = ANY($1))
        AND NOT EXISTS (SELECT 1 FROM role_requirement q WHERE q.role_id = r.id AND q.effective_to IS NULL)`,
    [tenantIds],
  );
  const gaps = await q.query<{ skill_id: string; name: string; short: string; total_gap: string }>(
    `SELECT q.skill_id, s.name, count(*) AS short, sum(q.target_level - COALESCE(pr.level, 0)) AS total_gap
       FROM person p
       JOIN role_requirement q ON q.role_id = p.role_id AND q.effective_to IS NULL
       JOIN skill s ON s.id = q.skill_id
       LEFT JOIN profile pr ON pr.person_id = p.id AND pr.skill_id = q.skill_id AND pr.tier IN ('validated', 'verified')
      WHERE p.active AND ($1::text[] IS NULL OR p.tenant_id = ANY($1))
        AND COALESCE(pr.level, 0) < q.target_level
        AND EXISTS (SELECT 1 FROM profile x WHERE x.person_id = p.id AND x.tier IN ('validated', 'verified'))
      GROUP BY q.skill_id, s.name ORDER BY sum(q.target_level - COALESCE(pr.level, 0)) DESC LIMIT 8`,
    [tenantIds],
  );
  return {
    tenants: rows.map((r) => ({
      tenantId: r.tenant,
      name: r.name,
      people: Number(r.people),
      confirmed: Number(r.confirmed),
      withValidated: Number(r.with_validated),
      withVerified: Number(r.with_verified),
      noRole: Number(r.no_role),
    })),
    measuredIds: measured.map((m) => m.person_id),
    confirmedIds: confirmedIds.map((c) => c.id),
    emptyRoles,
    gaps: gaps.map((g) => ({ name: g.name, people: Number(g.short), totalGap: Number(g.total_gap) })),
  };
}

/* ------------------------------- health ------------------------------ */

/** S-58: storage, queued writes and the last people-record sync. */
export async function health() {
  const started = Date.now();
  const q = await db("skills");
  const counts = await q.one<Record<string, string>>(
    `SELECT (SELECT count(*) FROM skill WHERE status = 'active') AS skills,
            (SELECT count(*) FROM role WHERE status = 'active') AS roles,
            (SELECT count(*) FROM person WHERE active) AS people,
            (SELECT count(*) FROM evidence) AS evidence,
            (SELECT max(synced_at) FROM person) AS last_sync,
            (SELECT max(id) FROM event) AS last_event`,
  );
  return {
    ok: true,
    ms: Date.now() - started,
    skills: Number(counts?.skills ?? 0),
    roles: Number(counts?.roles ?? 0),
    people: Number(counts?.people ?? 0),
    evidence: Number(counts?.evidence ?? 0),
    lastPeopleSync: iso(counts?.last_sync),
    lastEventId: Number(counts?.last_event ?? 0),
  };
}

export { LayerError };
