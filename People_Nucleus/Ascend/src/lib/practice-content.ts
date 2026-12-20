import "server-only";
import { getResources, saveResources } from "@/lib/store";
import type { Competency, ProficiencyLevel, Resource } from "@/lib/types";

/* ==================================================================== *
 * A skill with no approved content still gets a plan.
 *
 * For each skill a plan needs that nothing in the content library covers,
 * Ascend adds two hosted tasks written from the skill's own level
 * descriptions (the Nucleus taxonomy): a guided practice task and an
 * on-the-job stretch task, agreed with the manager. They go into the content
 * library as internal items (provider "Ascend practice"), so administrators
 * see them and can add courses alongside or instead; real courses come from
 * Content discovery or a library upload.
 * ==================================================================== */

export const PRACTICE_PROVIDER = "Ascend practice";

const describe = (c: Competency, level: number) =>
  (c.levelDescriptors?.[String(level)] ?? "").trim();

function practiceFor(c: Competency, target: ProficiencyLevel): Resource[] {
  const at = describe(c, target);
  const next = describe(c, Math.min(7, target + 1));
  const expects = at ? `At P${target} your role expects you to: ${at}` : `Your role expects P${target} in ${c.name}.`;
  return [
    {
      id: `practice-${c.id}`,
      title: `${c.name}: guided practice`,
      provider: PRACTICE_PROVIDER,
      modality: "Practice",
      url: "",
      minutes: 45,
      competencyIds: [c.id],
      levelBand: [1, 7],
      summary: `A realistic task that exercises ${c.name} at the level your role expects.`,
      quality: 3,
      access: "Free",
      internal: true,
      brief: [
        expects,
        "",
        "1. Pick a real piece of your current work where this skill matters, or a recent one you can revisit.",
        `2. Do (or redo) it deliberately at that level. Write down the decisions you make and why.`,
        "3. Compare what you did with the description above: what met it, and what fell short?",
        next ? `4. Stretch: the next level up (P${Math.min(7, target + 1)}) means: ${next} Note one thing you would do differently to work at that level.` : "4. Note one thing you would do differently next time.",
        "",
        "Keep your notes: they are what you bring to your next checkpoint.",
      ].join("\n"),
    },
    {
      id: `onjob-${c.id}`,
      title: `${c.name}: on-the-job stretch task`,
      provider: PRACTICE_PROVIDER,
      modality: "On-the-job",
      url: "",
      minutes: 60,
      competencyIds: [c.id],
      levelBand: [1, 7],
      summary: `A real assignment, agreed with your manager, that needs ${c.name}.`,
      quality: 3,
      access: "Free",
      internal: true,
      brief: [
        expects,
        "",
        "1. Agree with your manager one real assignment in the next two weeks that needs this skill at that level.",
        "2. Agree what \"done well\" looks like before you start.",
        "3. Do the work, then ask your manager for two lines of feedback against the description above.",
        "4. Record what you learned and what you would change.",
      ].join("\n"),
    },
  ];
}

/**
 * Adds practice tasks for the given skills that have no content yet; returns
 * the library as it now stands. Existing items are never changed.
 */
export async function ensurePracticeContent(
  skillIds: string[],
  competencies: Competency[],
  targets: Record<string, ProficiencyLevel>,
): Promise<Resource[]> {
  const library = await getResources();
  const covered = new Set(library.flatMap((r) => r.competencyIds));
  const ids = new Set(library.map((r) => r.id));
  const byId = new Map(competencies.map((c) => [c.id, c]));
  const added = skillIds
    .filter((id) => !covered.has(id) && byId.has(id))
    .flatMap((id) => practiceFor(byId.get(id)!, targets[id] ?? 3))
    .filter((r) => !ids.has(r.id));
  if (!added.length) return library;
  const next = [...library, ...added];
  await saveResources(next);
  return next;
}
