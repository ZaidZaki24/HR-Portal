/**
 * Pure formatting helpers.
 *
 * These deliberately live outside the component modules: several of those are
 * client components, and a plain function exported from a "use client" module
 * cannot be called from a server component.
 */

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function formatHours(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export const formatPKR = (amount: number) => `PKR ${amount.toLocaleString("en-PK")}`;

/* ------------------------------------------------------------------ *
 * Rationale copy repair.
 *
 * `planner.ts` builds an activity rationale by embedding a sub-skill phrase
 * into a sentence: `Closes the knowledge gap on ${subSkill.toLowerCase()}
 * before you apply it.` It takes that phrase from `CompetencyResult.gaps[0]`,
 * which is documented as a gap description — and both the assessment scorer
 * and the demo seeder put a *full sentence* there, not a noun phrase. The
 * result reaches the learner as:
 *
 *   "Closes the knowledge gap on operating at proficient against an expected
 *    proficient. before you apply it."
 *
 * Two producers disagree about the contract of one field. The generator is
 * plan-generation logic and out of scope to change, so this repairs the copy
 * at the point of display: a rationale that has swallowed a sentence is
 * replaced with clean copy built from the same underlying facts.
 * ------------------------------------------------------------------ */

/**
 * Repairs prose that has swallowed a gap *sentence* where a noun phrase was
 * expected. The same `CompetencyResult.gaps[0]` value is interpolated into
 * activity rationales, week milestones and the plan rationale, so all three
 * carry the same defect and all three are repaired the same way.
 */
export function repairGapProse(text: string): string {
  if (!text) return text;
  let out = text;

  // "Operating at Developing against an expected Advanced." embedded mid-sentence.
  out = out.replace(
    /\b[Oo]perating at (\w+) against an expected (\w+)\.?/g,
    (_m, from: string, to: string) =>
      from.toLowerCase() === to.toLowerCase()
        ? `holding ${from.toLowerCase()} level`
        : `moving from ${from.toLowerCase()} to ${to.toLowerCase()}`,
  );

  // A stray full stop left mid-sentence by the interpolation.
  out = out.replace(/\.\s+(and|before|then|which|so)\b/g, " $1");
  // Doubled terminal punctuation.
  out = out.replace(/\.{2,}/g, ".");
  // A lower-case clause orphaned after a sentence break.
  out = out.replace(/\.\s+([a-z])/g, (_m, c: string) => `. ${c.toUpperCase()}`);

  return out.trim();
}

/** True when an embedded phrase has broken the sentence it was placed into. */
function rationaleIsMalformed(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  // A sentence break followed by more lower-case prose means a full sentence
  // was interpolated into the middle of the template.
  if (/\.\s+[a-z]/.test(trimmed)) return true;
  // The degenerate case: measured level equals expected level, so the clause
  // asserts nothing.
  if (/\bat (\w+) against an expected \1\b/i.test(trimmed)) return true;
  return false;
}

/**
 * A rationale fit to show a learner. Falls back to copy derived from the
 * activity's own competency and level band when the generated string is
 * malformed.
 */
export function activityRationale(
  raw: string | undefined,
  context: { competencyName?: string; from?: number; to?: number; phase?: string },
): string {
  if (raw) {
    const repaired = repairGapProse(raw);
    if (!rationaleIsMalformed(repaired)) return repaired;
  }

  const { competencyName, from, to } = context;
  const subject = competencyName ? competencyName.toLowerCase() : "this competency";

  if (from !== undefined && to !== undefined && to > from) {
    return `Builds the ${subject} you need to move from level ${from} to level ${to}.`;
  }
  if (context.phase === "application") {
    return `Puts ${subject} into practice on your own work, which is where it sticks.`;
  }
  if (context.phase === "demonstration") {
    return `Gives you something concrete to show for your ${subject}.`;
  }
  return `Part of closing your ${subject} gap.`;
}
