import "server-only";
import { dbConfigured } from "@/lib/server/pg";
import { NX, nucleusDbConfigured, nxQuery } from "@/lib/server/nucleus-db";
import { NUCLEUS_SYSTEM, nucleusLinked, nucleusTenant } from "./link";
import { listRoles, listSkills, retireSkill, saveCluster, saveRole, saveSkill, setRequirements } from "./service";
import type { Actor } from "./types";

/* ==================================================================== *
 * Ascend ← Nucleus (NUCLEUS_LINK=true).
 *
 * Skills, roles and which skills each role needs come from the Nucleus
 * skills taxonomy, read straight from the Nucleus database (@/lib/server/nucleus-db):
 *
 *   skills_taxonomy_skill       → skill + its P1–P7 descriptors   (id "nx-<n>")
 *   skills_taxonomy_role        → role (tenant NUCLEUS_TENANT)     (id "nx-<n>")
 *   skills_taxonomy_role_skill  → the role's requirements, level 1–7
 *
 * written through the layer's own service as the "nucleus" system actor, so
 * history, audit and change events work as for any edit. Only what changed is
 * written; anything not in Nucleus — gone from it, or Ascend's own earlier
 * (demo) skills and roles — is retired (never deleted, so evidence and learner
 * history keep their links).
 *
 * People come from HR EmpBase (current employees) + Nucleus hires:
 * see syncPeopleFromNucleus in @/lib/people.
 * ==================================================================== */

export const NUCLEUS: Actor = { kind: "system", system: NUCLEUS_SYSTEM };
const CLUSTER_ID = "nucleus";

interface NxSkill { id: string; name: string; version: number; level_descriptions: (string | null)[] }
interface NxRole { id: string; name: string; division: string; job_family: string; grade: string }
interface NxReq { role_id: string; skill_id: string; level: number }

export interface TaxonomySyncResult {
  skills: { total: number; written: number; retired: number };
  roles: { total: number; written: number; retired: number; requirementsChanged: number };
  problems: string[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Pull the Nucleus skills taxonomy into the layer. Safe to run any time. */
export async function syncTaxonomyFromNucleus(): Promise<TaxonomySyncResult> {
  const out: TaxonomySyncResult = {
    skills: { total: 0, written: 0, retired: 0 },
    roles: { total: 0, written: 0, retired: 0, requirementsChanged: 0 },
    problems: [],
  };
  if (!nucleusLinked() || !dbConfigured("skills") || !nucleusDbConfigured()) return out;
  const [nxSkills, nxRoles, nxReqs] = await Promise.all([
    nxQuery<NxSkill>(`SELECT id, name, version, level_descriptions FROM ${NX.skill} ORDER BY nucleus_skill_id`),
    nxQuery<NxRole>(`SELECT id, name, division, job_family, grade FROM ${NX.role} ORDER BY nucleus_role_id`),
    nxQuery<NxReq>(`SELECT role_id, skill_id, level FROM ${NX.roleSkill}`),
  ]);
  out.skills.total = nxSkills.length;
  out.roles.total = nxRoles.length;

  await saveCluster(NUCLEUS, {
    id: CLUSTER_ID,
    name: "Nucleus skills taxonomy",
    description: "Skills and roles from the Nucleus skills taxonomy (read-only in Ascend).",
  }).catch((e) => out.problems.push(`cluster: ${e.message}`));

  // ── skills ──────────────────────────────────────────────────────────────
  // The taxonomy may hold the same skill name twice (one row per version of
  // its level text); the layer needs unique names, so later ones get "(v2)".
  const seen = new Map<string, number>();
  const named = nxSkills.map((s) => {
    const key = s.name.trim().toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...s, display: n === 1 ? s.name.trim() : `${s.name.trim()} (v${s.version > 1 ? s.version : n})` };
  });
  const existing = new Map(
    (await listSkills({ status: ["draft", "active", "retired", "merged"] })).map((s) => [s.id, s]),
  );
  for (const s of named) {
    const descriptors: Record<string, string> = {};
    (s.level_descriptions ?? []).forEach((text, i) => {
      if (text && text.trim()) descriptors[String(i + 1)] = text.trim();
    });
    const before = existing.get(s.id);
    if (
      before &&
      before.status === "active" &&
      before.name === s.display &&
      same(before.descriptors ?? {}, descriptors)
    ) continue;
    if (before && ["retired", "merged"].includes(before.status)) {
      out.problems.push(`skill ${s.display}: retired in Ascend earlier, not revived automatically`);
      continue;
    }
    try {
      await saveSkill(NUCLEUS, {
        id: s.id,
        name: s.display,
        clusterId: CLUSTER_ID,
        status: "active",
        subSkills: [s.display],
        descriptors,
      });
      out.skills.written++;
    } catch (e) {
      out.problems.push(`skill ${s.display}: ${(e as Error).message}`);
    }
  }
  const inNucleus = new Set(nxSkills.map((s) => s.id));
  for (const [id, s] of existing) {
    // Gone from Nucleus — or never from it (Ascend's own earlier skills): retired.
    if (!inNucleus.has(id) && s.status === "active") {
      try {
        await retireSkill(NUCLEUS, id);
        out.skills.retired++;
      } catch (e) {
        out.problems.push(`retire skill ${s.name}: ${(e as Error).message}`);
      }
    }
  }

  // ── roles and requirements ─────────────────────────────────────────────
  const tenantId = nucleusTenant();
  const roles = new Map((await listRoles({ status: ["draft", "active", "retired"] })).map((r) => [r.id, r]));
  const reqsByRole = new Map<string, { skillId: string; targetLevel: number }[]>();
  for (const r of nxReqs) {
    const list = reqsByRole.get(r.role_id) ?? [];
    list.push({ skillId: r.skill_id, targetLevel: r.level });
    reqsByRole.set(r.role_id, list);
  }
  for (const r of nxRoles) {
    const details = {
      id: r.id,
      tenantId,
      name: r.name,
      division: r.division ?? "",
      department: r.division ?? "",
      jobFamily: r.job_family ?? "",
      gradeBand: r.grade ?? "",
      status: "active" as const,
      description: [r.job_family, r.grade].filter(Boolean).join(" · "),
    };
    const before = roles.get(r.id);
    try {
      if (
        !before ||
        before.status !== "active" ||
        before.name !== details.name ||
        before.division !== details.division ||
        before.jobFamily !== details.jobFamily ||
        before.gradeBand !== details.gradeBand
      ) {
        await saveRole(NUCLEUS, details);
        out.roles.written++;
      }
      const want = (reqsByRole.get(r.id) ?? [])
        .filter((x) => inNucleus.has(x.skillId))
        .sort((a, b) => a.skillId.localeCompare(b.skillId));
      const have = (before?.requirements ?? [])
        .map((x) => ({ skillId: x.skillId, targetLevel: x.targetLevel }))
        .sort((a, b) => a.skillId.localeCompare(b.skillId));
      if (!same(want, have)) {
        await setRequirements(
          NUCLEUS,
          r.id,
          want.map((x) => ({ skillId: x.skillId, targetLevel: x.targetLevel, critical: false, weight: 1 })),
          { reason: "Nucleus skills taxonomy" },
        );
        out.roles.requirementsChanged++;
      }
    } catch (e) {
      out.problems.push(`role ${r.name} (${r.grade}): ${(e as Error).message}`);
    }
  }
  const rolesInNucleus = new Set(nxRoles.map((r) => r.id));
  for (const [id, r] of roles) {
    if (!rolesInNucleus.has(id) && r.status === "active") {
      try {
        await saveRole(NUCLEUS, { ...r, status: "retired" });
        out.roles.retired++;
      } catch (e) {
        out.problems.push(`retire role ${r.name}: ${(e as Error).message}`);
      }
    }
  }

  const { invalidateSkillsCache } = await import("./adapter");
  invalidateSkillsCache();
  return out;
}

/** Skills + people from Nucleus, logged. */
export async function syncFromNucleus() {
  if (!nucleusLinked()) return null;
  let taxonomy = await syncTaxonomyFromNucleus();
  const { syncPeopleFromNucleus } = await import("@/lib/people");
  const people = await syncPeopleFromNucleus();
  // An old role still held by someone can only retire once the people sync
  // has moved them off it: one more pass then.
  if (taxonomy.problems.some((p) => p.startsWith("retire role"))) taxonomy = await syncTaxonomyFromNucleus();
  const { setProfilesFromRoles } = await import("./service");
  await setProfilesFromRoles().catch((e) => console.error("[nucleus] profiles not set:", e instanceof Error ? e.message : e));
  console.log(
    `[nucleus] skills ${taxonomy.skills.written}/${taxonomy.skills.total} written, ${taxonomy.skills.retired} retired; ` +
      `roles ${taxonomy.roles.written}/${taxonomy.roles.total} written, ${taxonomy.roles.requirementsChanged} requirement sets, ` +
      `${taxonomy.roles.retired} retired; people +${people.added} ~${people.updated} -${people.deactivated}` +
      (people.roles ? `; job roles ${JSON.stringify(people.roles)}` : "") +
      (taxonomy.problems.length ? `; ${taxonomy.problems.length} problems: ${taxonomy.problems.slice(0, 5).join(" | ")}` : ""),
  );
  return { taxonomy, people };
}

// Keep in step: shortly after start, then every NUCLEUS_SYNC_MINUTES (default 15).
const g = globalThis as unknown as { __nucleusTimer?: NodeJS.Timeout };
if (!g.__nucleusTimer && nucleusLinked() && typeof setInterval === "function") {
  const run = () => void syncFromNucleus().catch((e) => console.error("[nucleus] sync failed:", e instanceof Error ? e.message : e));
  setTimeout(run, 20_000).unref?.();
  const minutes = Math.max(5, Number(process.env.NUCLEUS_SYNC_MINUTES || 15));
  g.__nucleusTimer = setInterval(run, minutes * 60_000);
  g.__nucleusTimer.unref?.();
}
