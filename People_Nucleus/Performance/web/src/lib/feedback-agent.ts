import type { components } from "@/lib/api/schema";
import { type Summary } from "@/lib/check-ins";

/**
 * The Feedback Agent on the screens (plan R2-2C; plain BRD sections 6 and
 * 11): suggested slots, the summary draft and the tone check. It suggests;
 * the person decides. Everything shown here is what the backend returned.
 */

export type Slots = components["schemas"]["SlotsOut"];
export type Slot = components["schemas"]["SlotOut"];
export type SummaryDraft = components["schemas"]["SummaryDraftOut"];
export type ToneReview = components["schemas"]["ToneReview"];

const PAKISTAN_PARTS = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Karachi",
});

function parts(moment: string): { day: string; clock: string } {
  const found = Object.fromEntries(
    PAKISTAN_PARTS.formatToParts(new Date(moment)).map((p) => [
      p.type,
      p.value,
    ]),
  );
  return {
    day: `${found.year}-${found.month}-${found.day}`,
    clock: `${found.hour}:${found.minute}`,
  };
}

/** A suggested slot as the booking form's answers, in Pakistan time. */
export function slotValues(slot: Slot): {
  day: string;
  start: string;
  end: string;
} {
  const start = parts(slot.starts_at);
  return { day: start.day, start: start.clock, end: parts(slot.ends_at).clock };
}

/** The first day to look for a slot: the day chosen, or today in Pakistan. */
export function slotsFrom(day: string, now: Date = new Date()): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : parts(now.toISOString()).day;
}

/**
 * The draft in the shape the summary form starts from. Where the draft has
 * more than one passage of a person's words, they are kept together.
 */
export function draftAsSummary(
  draft: SummaryDraft,
): Pick<Summary, "went_well" | "to_improve" | "actions" | "disagreements"> {
  const people = new Map<string, SummaryDraft["disagreements"][number]>();
  for (const d of draft.disagreements) {
    const earlier = people.get(d.person.person_ref);
    people.set(
      d.person.person_ref,
      earlier ? { ...earlier, words: `${earlier.words}\n${d.words}` } : d,
    );
  }
  return {
    went_well: draft.went_well,
    to_improve: draft.to_improve,
    actions: draft.actions,
    disagreements: [...people.values()],
  };
}

const FINDING_LABELS: Record<string, string> = {
  tone: "Tone",
  specificity: "How specific it is",
};

export function findingLabel(about: string): string {
  return FINDING_LABELS[about] ?? about;
}

/** Whether the backend answered with a tone review instead of saving. */
export function isToneReview(answer: unknown): answer is ToneReview {
  return (
    typeof answer === "object" &&
    answer !== null &&
    (answer as { needs_review?: unknown }).needs_review === true
  );
}
