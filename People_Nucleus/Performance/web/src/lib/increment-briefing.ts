import type { components } from "@/lib/api/schema";

import { peopleText } from "./bonus";

/**
 * The Increment Agent's briefing of a pay review sheet (plan R3-4C, slice 2;
 * plain BRD section 11; owner's answers A-307 to A-310): the sheet in plain
 * words, and the flags named for the people the reader may read. Every
 * sentence, name and figure is the backend's, as sent; these helpers only
 * group and label them. Nothing here works out a figure or decides who is
 * flagged.
 */

export type PayReviewBriefing = components["schemas"]["PayReviewBriefingOut"];
export type BriefingSentence = components["schemas"]["BriefingSentenceOut"];
export type BriefingFlag = components["schemas"]["BriefingFlagOut"];

/** A flag's kind in words, never by colour alone. */
export const FLAG_KIND_LABELS: Record<BriefingFlag["kind"], string> = {
  far_apart: "Far from peers",
  under_the_line: "Under the line",
  gets_less: "Gets less",
  gets_more: "Gets more",
};

/** The sentences of one kind, in the order they were written. */
export function sentencesOf(
  briefing: PayReviewBriefing,
  kind: BriefingSentence["kind"],
): BriefingSentence[] {
  return briefing.sentences.filter((s) => s.kind === kind);
}

/** Where the sentences were copied from, each once, in the order first used. */
export function sourcesOf(briefing: PayReviewBriefing): string[] {
  return [...new Set(briefing.sentences.map((s) => s.source).filter(Boolean))];
}

/**
 * The other side of an odd award, as the caller may see it (A-309): the
 * names the API gave, and the rest as people whose pay the caller may not
 * see. Null for the compa-ratio flags, which have no other side.
 */
export function othersText(flag: BriefingFlag): string | null {
  if (!flag.kind.startsWith("gets_") || flag.others_total === 0) return null;
  const named = flag.others.map((o) => o.display_name);
  const unseen = flag.others_total - named.length;
  if (!named.length) {
    const who =
      flag.others_total === 1 ? "someone" : peopleText(flag.others_total);
    return `Compared with ${who} whose pay you may not see`;
  }
  const names = named.join(", ");
  if (unseen <= 0) return `Compared with ${names}`;
  const rest = unseen === 1 ? "1 other" : `${unseen} others`;
  return `Compared with ${names} and ${rest} whose pay you may not see`;
}

/** People on the sheet the caller may not read, left out of everything. */
export function notCoveredText(briefing: PayReviewBriefing): string | null {
  if (!briefing.not_covered) return null;
  return `${peopleText(briefing.not_covered)} on this sheet whose pay you may not see, left out of the briefing.`;
}

/** The flags of one person, in the order the API sent them. */
export function flagsOf(
  briefing: PayReviewBriefing,
  personRef: string,
): BriefingFlag[] {
  return briefing.flags.filter((f) => f.person.person_ref === personRef);
}

/** Whether the sheet has any flagged person. */
export function anyFlagged(briefing: PayReviewBriefing): boolean {
  return briefing.flags.length > 0;
}
