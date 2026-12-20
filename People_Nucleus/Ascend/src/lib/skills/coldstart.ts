import "server-only";
import { randomUUID } from "node:crypto";
import { db, tx } from "@/lib/server/pg";
import { clusterTitles, draftRequirements, proposeMerges, writeDescriptors, type DraftRequirement } from "./ai";
import { jdFor } from "./talent-stub";
import { LayerError, listClusters, listRoles, listSkills, saveRole, saveSkill, setRequirements, slug } from "./service";
import type { Actor, Level } from "./types";
import { MAX_SKILL_LEVEL } from "./types";

/* ==================================================================== *
 * Cold start (Skills Layer BRD §7, S-37 to S-43).
 *
 * Builds the list and role profiles from the people record:
 *
 *   export → cluster titles → approve roles → draft requirements →
 *   merge pass → descriptors → review → load
 *
 * AI proposes at every step and nothing is created until the load, after a
 * person has approved each piece. A run's working set lives in one JSON
 * document so it can be resumed, reviewed and audited as a whole.
 * ==================================================================== */

export type Stage = "export" | "roles" | "requirements" | "merge" | "review" | "loaded";

export interface Proposal {
  id: string;
  name: string;
  department: string;
  titles: string[];
  people: number;
  status: "proposed" | "approved" | "rejected";
  /** An existing role these titles already land on. */
  existingRoleId?: string | null;
}

export interface DraftLine extends DraftRequirement {
  keep: boolean;
}

export interface NewSkill {
  name: string;
  clusterId: string | null;
  summary: string;
  subSkills: string[];
  descriptors: Record<string, string>;
  aliases: string[];
  keep: boolean;
}

export interface Merge {
  keep: string;
  merge: string[];
  why: string;
  status: "proposed" | "accepted" | "rejected";
}

export interface RunData {
  departments: string[];
  titles: { department: string; title: string; people: number }[];
  proposals: Proposal[];
  drafts: Record<string, DraftLine[]>;
  merges: Merge[];
  newSkills: NewSkill[];
  loaded?: { roles: number; skills: number; people: number; at: string };
  log: { at: string; step: string; detail: string }[];
}

export interface Run {
  id: string;
  tenantId: string;
  stage: Stage;
  data: RunData;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

const isAdmin = (a: Actor) => a.kind === "person" && a.adminTenants !== undefined;
function guard(a: Actor, tenantId: string) {
  if (!isAdmin(a)) throw new LayerError("Cold start is run by a skills administrator.", 403, "S-48");
  const scope = a.kind === "person" ? a.adminTenants : undefined;
  if (scope && !scope.includes(tenantId)) throw new LayerError("That tenant is outside your administration.", 403);
}

const toRun = (r: Record<string, unknown>): Run => ({
  id: String(r.id),
  tenantId: String(r.tenant_id),
  stage: r.stage as Stage,
  data: r.data as RunData,
  createdBy: String(r.created_by),
  createdAt: (r.created_at as Date).toISOString(),
  updatedAt: (r.updated_at as Date).toISOString(),
});

export async function listRuns(a: Actor) {
  if (!isAdmin(a)) throw new LayerError("Not allowed.", 403);
  const scope = a.kind === "person" ? a.adminTenants : null;
  const rows = await (await db("skills")).query(
    "SELECT * FROM coldstart_run WHERE ($1::text[] IS NULL OR tenant_id = ANY($1)) ORDER BY created_at DESC LIMIT 20",
    [scope ?? null],
  );
  return rows.map(toRun);
}

export async function getRun(a: Actor, id: string): Promise<Run> {
  const r = await (await db("skills")).one("SELECT * FROM coldstart_run WHERE id = $1", [id]);
  if (!r) throw new LayerError("No such run.", 404);
  const run = toRun(r);
  guard(a, run.tenantId);
  return run;
}

async function save(run: Run, stage: Stage, step: string, detail: string) {
  run.stage = stage;
  run.data.log = [...(run.data.log ?? []), { at: new Date().toISOString(), step, detail }].slice(-60);
  await (await db("skills")).query("UPDATE coldstart_run SET stage = $2, data = $3, updated_at = now() WHERE id = $1", [
    run.id,
    stage,
    JSON.stringify(run.data),
  ]);
  return run;
}

/** Departments and headcounts in a tenant, to choose a run's scope from. */
export async function departments(a: Actor, tenantId: string) {
  guard(a, tenantId);
  return (await db("skills")).query<{ department: string; people: string; titles: string }>(
    `SELECT department, count(*) AS people, count(DISTINCT lower(title)) AS titles FROM person
      WHERE tenant_id = $1 AND active AND title <> '' GROUP BY department ORDER BY count(*) DESC`,
    [tenantId],
  );
}

/** S-37: export every active person's title in scope, counted — the size of the work is counted, not guessed. */
export async function startRun(a: Actor, tenantId: string, depts: string[]): Promise<Run> {
  guard(a, tenantId);
  if (!depts.length) throw new LayerError("Choose at least one department.", 400);
  const rows = await (await db("skills")).query<{ department: string; title: string; people: string }>(
    `SELECT department, min(title) AS title, count(*) AS people FROM person
      WHERE tenant_id = $1 AND active AND title <> '' AND department = ANY($2)
      GROUP BY department, lower(title) ORDER BY department, count(*) DESC`,
    [tenantId, depts],
  );
  const run: Run = {
    id: `cs-${randomUUID().slice(0, 8)}`,
    tenantId,
    stage: "export",
    data: {
      departments: depts,
      titles: rows.map((r) => ({ department: r.department, title: r.title, people: Number(r.people) })),
      proposals: [],
      drafts: {},
      merges: [],
      newSkills: [],
      log: [],
    },
    createdBy: a.kind === "person" ? a.personId : a.system,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await (await db("skills")).query(
    "INSERT INTO coldstart_run (id, tenant_id, stage, data, created_by) VALUES ($1, $2, 'export', $3, $4)",
    [run.id, tenantId, JSON.stringify(run.data), run.createdBy],
  );
  return save(run, "export", "export", `${run.data.titles.length} distinct titles, ${rows.reduce((s, r) => s + Number(r.people), 0)} people`);
}

/** S-38: AI groups titles into proposed roles, per department. Titles already on a role are marked. */
export async function clusterRun(a: Actor, id: string): Promise<Run> {
  const run = await getRun(a, id);
  const roles = await listRoles({ tenantIds: [run.tenantId], status: ["active"] });
  const mapped = new Map<string, string>();
  for (const r of roles) for (const t of r.titles) mapped.set(t.toLowerCase(), r.id);

  const proposals: Proposal[] = [];
  for (const dept of run.data.departments) {
    const titles = run.data.titles.filter((t) => t.department === dept);
    for (let i = 0; i < titles.length; i += 150) {
      const groups = await clusterTitles(dept, titles.slice(i, i + 150).map((t) => ({ title: t.title, people: t.people })), run.tenantId);
      for (const g of groups) {
        const existing = g.titles.map((t) => mapped.get(t.toLowerCase())).find(Boolean) ?? null;
        proposals.push({ id: randomUUID().slice(0, 8), ...g, status: existing ? "rejected" : "proposed", existingRoleId: existing });
      }
    }
  }
  run.data.proposals = proposals;
  return save(run, "roles", "cluster", `${proposals.length} proposed roles`);
}

/** The HRBP's one screen (S-38): approve, rename, reject, merge two proposals or split titles off. */
export async function reviewRoles(
  a: Actor,
  id: string,
  edits: { id: string; name?: string; status?: Proposal["status"]; mergeInto?: string; splitTitles?: string[] }[],
): Promise<Run> {
  const run = await getRun(a, id);
  for (const e of edits) {
    const p = run.data.proposals.find((x) => x.id === e.id);
    if (!p) continue;
    if (e.name?.trim()) p.name = e.name.trim();
    if (e.status) p.status = e.status;
    if (e.mergeInto) {
      const into = run.data.proposals.find((x) => x.id === e.mergeInto);
      if (into && into !== p) {
        into.titles.push(...p.titles);
        into.people += p.people;
        run.data.proposals = run.data.proposals.filter((x) => x !== p);
      }
    }
    if (e.splitTitles?.length) {
      const moving = p.titles.filter((t) => e.splitTitles!.includes(t));
      if (moving.length && moving.length < p.titles.length) {
        p.titles = p.titles.filter((t) => !moving.includes(t));
        const count = (t: string) => run.data.titles.find((x) => x.title === t && x.department === p.department)?.people ?? 0;
        const moved = moving.reduce((s, t) => s + count(t), 0);
        p.people -= moved;
        run.data.proposals.push({ id: randomUUID().slice(0, 8), name: moving[0], department: p.department, titles: moving, people: moved, status: "proposed" });
      }
    }
  }
  return save(run, "roles", "review roles", `${run.data.proposals.filter((p) => p.status === "approved").length} approved`);
}

/** S-39: draft 6–12 requirements per approved role, matched to the list where it can be. */
export async function draftRun(a: Actor, id: string): Promise<Run> {
  const run = await getRun(a, id);
  const approved = run.data.proposals.filter((p) => p.status === "approved");
  if (!approved.length) throw new LayerError("Approve at least one role first.", 400);
  const list = (await listSkills({ status: ["active"] })).map((s) => ({ id: s.id, name: s.name, aliases: s.aliases }));
  for (const p of approved) {
    if (run.data.drafts[p.id]?.length) continue;
    const drafts = await draftRequirements({ name: p.name, department: p.department, titles: p.titles }, jdFor(p.name), list, run.tenantId);
    run.data.drafts[p.id] = drafts.map((d) => ({ ...d, keep: true }));
  }
  return save(run, "requirements", "draft requirements", `${approved.length} roles drafted`);
}

/** Edits to a role's draft lines before the merge pass. */
export async function editDrafts(a: Actor, id: string, proposalId: string, lines: DraftLine[]): Promise<Run> {
  const run = await getRun(a, id);
  run.data.drafts[proposalId] = lines.slice(0, 15).map((l) => ({ ...l, targetLevel: Math.max(1, Math.min(MAX_SKILL_LEVEL, l.targetLevel)) as Level }));
  return save(run, run.stage, "edit draft", proposalId);
}

/** S-40 / S-41: merge proposals across the new names, then descriptors for each new canonical skill. */
export async function mergeRun(a: Actor, id: string): Promise<Run> {
  const run = await getRun(a, id);
  const newNames = Object.values(run.data.drafts).flat().filter((d) => d.keep && !d.existingSkillId).map((d) => d.skillName);
  const existing = (await listSkills({ status: ["active"] })).map((s) => s.name);
  const merges = await proposeMerges([...newNames, ...existing], run.tenantId);
  // Only merges that touch a new name concern this run; existing skills are not re-merged here.
  const newSet = new Set(newNames);
  run.data.merges = merges
    .filter((m) => newSet.has(m.keep) || m.merge.some((x) => newSet.has(x)))
    .map((m) => ({ ...m, status: "proposed" as const }));
  return save(run, "merge", "merge pass", `${run.data.merges.length} merge proposals`);
}

export async function decideMerges(a: Actor, id: string, decisions: { index: number; status: Merge["status"] }[]): Promise<Run> {
  const run = await getRun(a, id);
  for (const d of decisions) if (run.data.merges[d.index]) run.data.merges[d.index].status = d.status;
  return save(run, "merge", "decide merges", `${decisions.length} decided`);
}

/** Canonical name for a draft skill name after the accepted merges. */
function canonical(run: Run, name: string) {
  for (const m of run.data.merges) if (m.status === "accepted" && m.merge.includes(name)) return m.keep;
  return name;
}

const CLUSTER_HINTS: [RegExp, string][] = [
  [/learning|model|ai\b|llm|neural|nlp|vision/i, "ai-ml"],
  [/data|sql|analytic|pipeline|bi\b|report/i, "data"],
  [/cloud|kubernetes|platform|infra|devops|network/i, "cloud-platforms"],
  [/code|software|engineer|testing|security|api/i, "software-engineering"],
  [/customer|service|complaint|retention/i, "customer-experience"],
  [/sales|negotiat|account|commercial|market/i, "commercial"],
];

/** S-41: descriptors for every new canonical skill; owners edit them in review. */
export async function describeRun(a: Actor, id: string): Promise<Run> {
  const run = await getRun(a, id);
  const existing = await listSkills({ status: ["active"] });
  const byName = new Map(existing.map((s) => [s.name.toLowerCase(), s.id]));
  const clusters = new Set((await listClusters()).map((c) => c.id));
  const names = new Set<string>();
  for (const d of Object.values(run.data.drafts).flat()) {
    if (!d.keep || d.existingSkillId) continue;
    const name = canonical(run, d.skillName);
    if (!byName.has(name.toLowerCase())) names.add(name);
  }
  const out: NewSkill[] = [];
  for (const name of names) {
    const prior = run.data.newSkills.find((s) => s.name === name);
    if (prior) {
      out.push(prior);
      continue;
    }
    const why = Object.values(run.data.drafts).flat().find((d) => d.skillName === name)?.why ?? "";
    const d = await writeDescriptors(name, why, run.tenantId);
    const hint = CLUSTER_HINTS.find(([re]) => re.test(name))?.[1] ?? "ways-of-working";
    out.push({
      name,
      clusterId: clusters.has(hint) ? hint : null,
      summary: d.summary,
      subSkills: d.subSkills.slice(0, 5),
      descriptors: d.descriptors,
      aliases: run.data.merges.filter((m) => m.status === "accepted" && m.keep === name).flatMap((m) => m.merge),
      keep: true,
    });
  }
  run.data.newSkills = out;
  return save(run, "review", "descriptors", `${out.length} new skills described`);
}

export async function editNewSkill(a: Actor, id: string, name: string, patch: Partial<NewSkill>): Promise<Run> {
  const run = await getRun(a, id);
  const s = run.data.newSkills.find((x) => x.name === name);
  if (!s) throw new LayerError("No such skill in this run.", 404);
  Object.assign(s, { ...patch, name: s.name });
  return save(run, "review", "edit skill", name);
}

/**
 * S-43: load. New skills go active, approved roles go active with their
 * requirements dated now, and everyone holding a mapped title lands on the
 * role — their profile then shows the role's skills with no level (S-16).
 */
export async function loadRun(a: Actor, id: string): Promise<Run> {
  const run = await getRun(a, id);
  if (run.stage === "loaded") throw new LayerError("This run is already loaded.", 409);
  const created = new Map<string, string>();
  for (const s of run.data.newSkills.filter((x) => x.keep)) {
    const skill = await saveSkill(a, {
      name: s.name,
      aliases: s.aliases,
      clusterId: s.clusterId,
      summary: s.summary,
      subSkills: s.subSkills,
      descriptors: s.descriptors,
      status: "active",
    });
    created.set(s.name.toLowerCase(), skill.id);
  }
  const all = await listSkills({ status: ["active"] });
  const idFor = (name: string) =>
    created.get(name.toLowerCase()) ??
    all.find((s) => s.name.toLowerCase() === name.toLowerCase() || s.aliases.some((x) => x.toLowerCase() === name.toLowerCase()))?.id;

  let roles = 0;
  let people = 0;
  for (const p of run.data.proposals.filter((x) => x.status === "approved")) {
    const role = await saveRole(a, {
      id: `${run.tenantId}-${slug(p.name)}`,
      tenantId: run.tenantId,
      name: p.name,
      department: p.department,
      titles: p.titles,
      status: "active",
      description: `Loaded by cold start ${run.id}.`,
    });
    const reqs = new Map<string, { skillId: string; targetLevel: number; critical: boolean }>();
    for (const d of (run.data.drafts[p.id] ?? []).filter((x) => x.keep)) {
      const skillId = d.existingSkillId ?? idFor(canonical(run, d.skillName));
      if (skillId && !reqs.has(skillId)) reqs.set(skillId, { skillId, targetLevel: d.targetLevel, critical: d.critical });
    }
    await setRequirements(a, role.id, [...reqs.values()].slice(0, 15), { reason: `cold start ${run.id}` });
    roles++;
    people += await tx("skills", async (q) => {
      const rows = await q.query(
        `UPDATE person SET role_id = $1, role_since = current_date
          WHERE tenant_id = $2 AND active AND role_id IS NULL AND lower(title) = ANY($3) RETURNING id`,
        [role.id, run.tenantId, p.titles.map((t) => t.toLowerCase())],
      );
      return rows.length;
    });
  }
  run.data.loaded = { roles, skills: created.size, people, at: new Date().toISOString() };
  return save(run, "loaded", "load", `${roles} roles, ${created.size} skills, ${people} people placed`);
}
