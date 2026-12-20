import type { components } from "@/lib/api/schema";
import { peopleText } from "./bonus";

/**
 * The Increment Agent on Pay > Salary review (plan R3-4C, slice 1; plain BRD
 * section 11; owner's answers A-262 to A-268): its comparison of a build's
 * options in plain words, and the year's pay-equity flags as counts per
 * grade band. Every sentence and count is the backend's, as sent; these
 * helpers only group and label them. Nothing here works out a figure.
 */

export type IncrementExplanation =
  components["schemas"]["IncrementExplanationOut"];
export type IncrementBudget = components["schemas"]["IncrementBudgetOut"];
export type IncrementSentence = components["schemas"]["IncrementSentenceOut"];
export type IncrementBandFlags = components["schemas"]["IncrementBandFlagsOut"];
export type IncrementFlagRules = components["schemas"]["IncrementFlagRulesOut"];

/** The key a budget's options and its explanation share: entity and currency. */
export function budgetKey(budget: {
  entity_ref: string;
  currency: string;
}): string {
  return `${budget.entity_ref}|${budget.currency}`;
}

export type SentenceGroup = { heading: string; sentences: IncrementSentence[] };

/**
 * The sentences in the order they read: each option's facts, then how the
 * others differ from the first, then what the CPO approved.
 */
export function sentenceGroups(budget: IncrementBudget): SentenceGroup[] {
  const groups: SentenceGroup[] = [];
  const facts = budget.sentences.filter((s) => s.kind === "facts");
  const options = [...new Set(facts.map((s) => s.option))];
  for (const option of options) {
    groups.push({
      heading: `Option ${option}`,
      sentences: facts.filter((s) => s.option === option),
    });
  }
  const differences = budget.sentences.filter((s) => s.kind === "difference");
  if (differences.length) {
    groups.push({ heading: "How they differ", sentences: differences });
  }
  const approved = budget.sentences.filter((s) => s.kind === "approved");
  if (approved.length)
    groups.push({ heading: "Approved", sentences: approved });
  return groups;
}

/** Where the sentences were copied from, each once, in the order first used. */
export function sourcesOf(budget: IncrementBudget): string[] {
  return [...new Set(budget.sentences.map((s) => s.source).filter(Boolean))];
}

/** The year's two flags in words, from the rules as Rewards set them. */
export function flagRuleTexts(rules: IncrementFlagRules): {
  farApart: string;
  underLine: string;
} {
  return {
    farApart: `Same job, grade and rating, with compa-ratios more than ${rules.cr_gap_points} points apart (groups of ${rules.min_group} or more)`,
    underLine: `Rated ${rules.low_cr_ratings.join(" or ")}, with a compa-ratio under ${rules.low_cr_line}`,
  };
}

/** "1 group, 3 people", or "None". */
export function farApartText(flags: IncrementBandFlags): string {
  if (!flags.cr_gap_groups) return "None";
  const groups =
    flags.cr_gap_groups === 1 ? "1 group" : `${flags.cr_gap_groups} groups`;
  return `${groups}, ${peopleText(flags.cr_gap_people)}`;
}

/** "3 people", or "None". */
export function underLineText(flags: IncrementBandFlags): string {
  return flags.low_cr_people ? peopleText(flags.low_cr_people) : "None";
}

/** Whether a budget has any flag at all. */
export function anyFlag(flags: IncrementBandFlags[]): boolean {
  return flags.some((f) => f.cr_gap_groups > 0 || f.low_cr_people > 0);
}

/** What the flags were worked out on (A-266). */
export function basisText(
  basis: IncrementExplanation["flags_basis"],
): string | null {
  if (basis === "locked")
    return "On the locked ratings, as the review stands today.";
  if (basis === "as_it_stands") {
    return "Not final: on the ratings as they stand today, before the CPO's lock.";
  }
  return null;
}
