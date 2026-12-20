import "server-only";
import { structured } from "@/lib/server/bedrock";
import { aiConfigured } from "@/lib/server/config";
import type { Level } from "./types";
import { MAX_SKILL_LEVEL } from "./types";

/* ==================================================================== *
 * Where AI is used in the layer (Skills Layer BRD §12), all on the
 * low-cost model: it drafts and proposes, a person decides, and nothing it
 * returns is ever a level, tier, confidence or count on a profile.
 *
 * Each function has a plain fallback so the layer works with AI switched
 * off — less helpful drafts, the same flow.
 * ==================================================================== */

const ctx = (purpose: string, tenantId = "jazz", userId?: string) => ({ tenantId, userId, purpose });
const clampLevel = (n: number) => Math.max(1, Math.min(MAX_SKILL_LEVEL, Math.round(n))) as Level;

const SCALE = "P1 Follow, P2 Assist, P3 Apply, P4 Enable, P5 Ensure, P6 Initiate, P7 Set strategy";

/* -------------------------- profile pre-fill ------------------------- */

export interface PrefillInput {
  person: { name: string; title: string; department: string };
  role: { name: string } | null;
  skills: { id: string; name: string; target: number | null; descriptors: Record<string, string> }[];
  history: string[];
  cv: string | null;
}

/**
 * S-15 / S-32 / C-37: a draft declaration from role requirements, the CV on
 * file and learning history. Marked as a draft; the person confirms each.
 */
export async function prefillDeclaration(input: PrefillInput, tenantId: string, userId: string) {
  const fallback = () =>
    input.skills.map((s) => ({
      skillId: s.id,
      level: clampLevel((s.target ?? 3) - 1),
      rationale: s.target ? `Set one below your role's target of P${s.target}; adjust it to what you do today.` : "Adjust to what you do today.",
    }));
  if (!aiConfigured() || !input.skills.length) return { items: fallback(), source: "rules" as const };
  try {
    const out = await structured<{ items: { skillId: string; level: number; rationale: string }[] }>(
      {
        light: true,
        effort: "low",
        maxTokens: 4000,
        system:
          `You draft a first-pass skills declaration for an employee to confirm or correct. The scale is ${SCALE}. ` +
          `Be conservative: without evidence of independent work, do not go above P2; without evidence of leading others, not above P3. ` +
          `Each rationale is one short sentence in second person, naming what in the inputs suggests the level.`,
        prompt: JSON.stringify({
          person: input.person,
          role: input.role?.name ?? null,
          cvOnFile: input.cv,
          learningHistory: input.history.slice(0, 40),
          skills: input.skills.map((s) => ({ id: s.id, name: s.name, roleTarget: s.target, levels: s.descriptors })),
        }),
        schema: {
          type: "object",
          properties: {
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  skillId: { type: "string" },
                  level: { type: "integer", minimum: 1, maximum: MAX_SKILL_LEVEL },
                  rationale: { type: "string" },
                },
                required: ["skillId", "level", "rationale"],
                additionalProperties: false,
              },
            },
          },
          required: ["items"],
          additionalProperties: false,
        },
      },
      ctx("skills.prefill", tenantId, userId),
    );
    const known = new Set(input.skills.map((s) => s.id));
    const items = out.items.filter((i) => known.has(i.skillId)).map((i) => ({ ...i, level: clampLevel(i.level) }));
    // Every required skill gets a line, even one the model skipped.
    for (const f of fallback()) if (!items.some((i) => i.skillId === f.skillId)) items.push(f);
    return { items, source: "ai" as const };
  } catch (error) {
    console.error("[skills] pre-fill fell back to rules:", error instanceof Error ? error.message : error);
    return { items: fallback(), source: "rules" as const };
  }
}

/* --------------------------- title clustering ------------------------ */

export interface ProposedRole {
  name: string;
  department: string;
  titles: string[];
  people: number;
}

const normaliseTitle = (t: string) =>
  t
    .toLowerCase()
    .replace(/\b(sr|snr)\.?\b/g, "senior")
    .replace(/\b(jr|jnr)\.?\b/g, "junior")
    .replace(/\b(senior|junior|lead|principal|associate|assistant|trainee|intern|i{1,3}|iv|[0-9]+)\b/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * S-38: titles that are the same job under different names become one
 * proposed role per distinct job. Nothing is created until a person approves.
 */
export async function clusterTitles(
  department: string,
  titles: { title: string; people: number }[],
  tenantId: string,
): Promise<ProposedRole[]> {
  const fallback = (): ProposedRole[] => {
    const groups = new Map<string, ProposedRole>();
    for (const t of titles) {
      const key = normaliseTitle(t.title) || t.title.toLowerCase();
      const g = groups.get(key) ?? { name: t.title, department, titles: [], people: 0 };
      g.titles.push(t.title);
      g.people += t.people;
      if (t.title.length < g.name.length) g.name = t.title;
      groups.set(key, g);
    }
    return [...groups.values()];
  };
  if (!aiConfigured() || titles.length < 2) return fallback();
  try {
    const out = await structured<{ roles: { name: string; titles: string[] }[] }>(
      {
        light: true,
        effort: "low",
        maxTokens: 8000,
        system:
          "Group job titles that are the same job under different names (seniority prefixes, abbreviations, " +
          "word order) into one role per distinct job. Keep genuinely different jobs apart even if they share a word. " +
          "Name each role plainly without seniority. Every input title must appear in exactly one role.",
        prompt: `Department: ${department}\nTitles (with headcount):\n${titles.map((t) => `- ${t.title} (${t.people})`).join("\n")}`,
        schema: {
          type: "object",
          properties: {
            roles: {
              type: "array",
              items: {
                type: "object",
                properties: { name: { type: "string" }, titles: { type: "array", items: { type: "string" } } },
                required: ["name", "titles"],
                additionalProperties: false,
              },
            },
          },
          required: ["roles"],
          additionalProperties: false,
        },
      },
      ctx("skills.coldstart.cluster", tenantId),
    );
    const count = new Map(titles.map((t) => [t.title, t.people]));
    const used = new Set<string>();
    const roles: ProposedRole[] = [];
    for (const r of out.roles) {
      const ts = r.titles.filter((t) => count.has(t) && !used.has(t));
      ts.forEach((t) => used.add(t));
      if (ts.length) roles.push({ name: r.name.trim(), department, titles: ts, people: ts.reduce((s, t) => s + (count.get(t) ?? 0), 0) });
    }
    // Titles the model dropped are not lost; each becomes its own proposal.
    for (const t of titles) if (!used.has(t.title)) roles.push({ name: t.title, department, titles: [t.title], people: t.people });
    return roles;
  } catch (error) {
    console.error("[skills] clustering fell back to rules:", error instanceof Error ? error.message : error);
    return fallback();
  }
}

/* ------------------------- draft requirements ------------------------ */

export interface DraftRequirement {
  skillName: string;
  /** Set when the draft matched a skill already on the list. */
  existingSkillId: string | null;
  targetLevel: Level;
  critical: boolean;
  why: string;
}

/** S-39: 6 to 12 skills per role, with targets and critical flags — marked draft, never used until approved. */
export async function draftRequirements(
  role: { name: string; department: string; titles: string[] },
  jd: string | null,
  list: { id: string; name: string; aliases: string[] }[],
  tenantId: string,
): Promise<DraftRequirement[]> {
  if (!aiConfigured()) return [];
  try {
    const out = await structured<{ skills: { name: string; existingSkillId: string | null; targetLevel: number; critical: boolean; why: string }[] }>(
      {
        light: true,
        effort: "low",
        maxTokens: 6000,
        system:
          `Draft the skills a role requires: 6 to 12, each with a target level on the scale ${SCALE} and a critical flag ` +
          `for the few the job cannot be done without. Prefer skills already on the list (give their id); propose a new ` +
          `skill name only when nothing on the list fits. One short "why" each. Skill names are capabilities, not tools.`,
        prompt: JSON.stringify({ role, jobDescriptionOnFile: jd, existingSkills: list.map((s) => ({ id: s.id, name: s.name, aliases: s.aliases })) }),
        schema: {
          type: "object",
          properties: {
            skills: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  existingSkillId: { type: ["string", "null"] },
                  targetLevel: { type: "integer", minimum: 1, maximum: 5 },
                  critical: { type: "boolean" },
                  why: { type: "string" },
                },
                required: ["name", "existingSkillId", "targetLevel", "critical", "why"],
                additionalProperties: false,
              },
            },
          },
          required: ["skills"],
          additionalProperties: false,
        },
      },
      ctx("skills.coldstart.requirements", tenantId),
    );
    const ids = new Set(list.map((s) => s.id));
    return out.skills.slice(0, 12).map((s) => ({
      skillName: s.name.trim(),
      existingSkillId: s.existingSkillId && ids.has(s.existingSkillId) ? s.existingSkillId : null,
      targetLevel: clampLevel(s.targetLevel),
      critical: s.critical,
      why: s.why,
    }));
  } catch (error) {
    console.error("[skills] draft requirements failed:", error instanceof Error ? error.message : error);
    return [];
  }
}

/* ----------------------------- merge pass ---------------------------- */

export interface MergeProposal {
  keep: string;
  merge: string[];
  why: string;
}

/** S-40: synonyms across roles proposed as one canonical skill with aliases. Each is accepted by a person. */
export async function proposeMerges(names: string[], tenantId: string): Promise<MergeProposal[]> {
  const unique = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  const fallback = () => {
    const by = new Map<string, string[]>();
    for (const n of unique) {
      const key = n.toLowerCase().replace(/&/g, "and").replace(/[^a-z]+/g, "");
      by.set(key, [...(by.get(key) ?? []), n]);
    }
    return [...by.values()].filter((g) => g.length > 1).map((g) => ({ keep: g[0], merge: g.slice(1), why: "Same name apart from punctuation." }));
  };
  if (!aiConfigured() || unique.length < 2) return fallback();
  try {
    const out = await structured<{ merges: MergeProposal[] }>(
      {
        light: true,
        effort: "low",
        maxTokens: 4000,
        system:
          "Find skill names that mean the same capability (synonyms, abbreviations, tool-versus-skill wording). " +
          "Propose one canonical name to keep and the names to fold into it as aliases. Leave distinct skills alone. " +
          "Only use names from the input.",
        prompt: unique.map((n) => `- ${n}`).join("\n"),
        schema: {
          type: "object",
          properties: {
            merges: {
              type: "array",
              items: {
                type: "object",
                properties: { keep: { type: "string" }, merge: { type: "array", items: { type: "string" } }, why: { type: "string" } },
                required: ["keep", "merge", "why"],
                additionalProperties: false,
              },
            },
          },
          required: ["merges"],
          additionalProperties: false,
        },
      },
      ctx("skills.coldstart.merge", tenantId),
    );
    const set = new Set(unique);
    return out.merges
      .map((m) => ({ ...m, merge: m.merge.filter((x) => set.has(x) && x !== m.keep) }))
      .filter((m) => set.has(m.keep) && m.merge.length);
  } catch {
    return fallback();
  }
}

/* ----------------------------- descriptors --------------------------- */

/** S-41: P1–P7 lines for a skill from the generic scale; the owner edits them in review. */
export async function writeDescriptors(name: string, summary: string, tenantId: string) {
  const generic = {
    "1": `Follows instructions to carry out routine ${name.toLowerCase()} tasks under close supervision.`,
    "2": `Assists with ${name.toLowerCase()} work, using established methods with guidance.`,
    "3": `Applies ${name.toLowerCase()} independently to typical problems and checks own results.`,
    "4": `Enables others: sets approach, reviews work and solves non-routine ${name.toLowerCase()} problems.`,
    "5": `Ensures ${name.toLowerCase()} is done well across a function and advises others on it.`,
    "6": `Initiates and influences ${name.toLowerCase()} across the organisation; accountable for significant outcomes.`,
    "7": `Sets the organisation's strategy for ${name.toLowerCase()}, inspires others and is accountable for direction.`,
  };
  if (!aiConfigured()) return { descriptors: generic, subSkills: [name], summary };
  try {
    return await structured<{ descriptors: Record<"1" | "2" | "3" | "4" | "5" | "6" | "7", string>; subSkills: string[]; summary: string }>(
      {
        light: true,
        effort: "low",
        maxTokens: 2000,
        system:
          `Write seven one-line level descriptors for a workplace skill on the scale ${SCALE}. Each line is an observable ` +
          `behaviour at that level, in the present tense, under 25 words, specific to the skill. Also 3–5 sub-skills an ` +
          `assessment could report on, and a one-sentence summary.`,
        prompt: `Skill: ${name}\nWhat it covers: ${summary || "(not given)"}`,
        schema: {
          type: "object",
          properties: {
            descriptors: {
              type: "object",
              properties: { "1": { type: "string" }, "2": { type: "string" }, "3": { type: "string" }, "4": { type: "string" }, "5": { type: "string" }, "6": { type: "string" }, "7": { type: "string" } },
              required: ["1", "2", "3", "4", "5", "6", "7"],
              additionalProperties: false,
            },
            subSkills: { type: "array", items: { type: "string" } },
            summary: { type: "string" },
          },
          required: ["descriptors", "subSkills", "summary"],
          additionalProperties: false,
        },
      },
      ctx("skills.descriptors", tenantId),
    );
  } catch {
    return { descriptors: generic, subSkills: [name], summary };
  }
}

/* --------------------------- skill requests -------------------------- */

/** S-10 / §12: the closest existing skill to a request, for the cluster owner to consider. */
export async function suggestForRequest(
  name: string,
  reason: string,
  list: { id: string; name: string; aliases: string[] }[],
  tenantId: string,
): Promise<string | null> {
  if (!aiConfigured() || !list.length) return null;
  try {
    const out = await structured<{ skillId: string | null }>(
      {
        light: true,
        effort: "low",
        maxTokens: 600,
        thinking: false,
        system: "Pick the existing skill that already covers the requested one, or null if none truly does.",
        prompt: JSON.stringify({ requested: name, reason, list: list.map((s) => ({ id: s.id, name: s.name, aliases: s.aliases })) }),
        schema: {
          type: "object",
          properties: { skillId: { type: ["string", "null"] } },
          required: ["skillId"],
          additionalProperties: false,
        },
      },
      ctx("skills.request.suggest", tenantId),
    );
    return out.skillId && list.some((s) => s.id === out.skillId) ? out.skillId : null;
  } catch {
    return null;
  }
}
