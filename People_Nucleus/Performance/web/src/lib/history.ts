import type { components } from "@/lib/api/schema";

/**
 * Past years from ENABLE (I-12; owner's answers A-218 to A-221): goals,
 * team goals, the mid-year and year-end reviews and the final rating of
 * 2024 to 2026, before this system. Read only. Which sections a person sees
 * is the backend's (goals as goals, reviews and ratings as ratings): a
 * section the API leaves null is not shown. Words and weights are ENABLE's,
 * as written; EE, ME, NI and U are never expanded here (ENABLE's own label
 * is shown as ENABLE wrote it).
 */

export type HistoryPerson = components["schemas"]["HistoryPersonOut"];
export type HistoryYear = components["schemas"]["HistoryYearOut"];
export type HistoryGoal = components["schemas"]["HistoryGoalOut"];
export type HistoryLink = components["schemas"]["HistoryLinkOut"];
export type HistoryReview = components["schemas"]["HistoryReviewOut"];
export type HistoryCompetency = components["schemas"]["HistoryCompetencyOut"];

const GOAL_STATUS: Record<NonNullable<HistoryGoal["status"]>, string> = {
  approved: "Approved",
  submitted: "Submitted, not approved",
  saved: "Saved as a draft",
  rejected: "Rejected",
};

/** A goal's or team goal's state in ENABLE, as a text label. */
export function goalStatusLabel(status: HistoryGoal["status"]): string {
  return status ? GOAL_STATUS[status] : "No status";
}

const HALF: Record<HistoryReview["half"], string> = {
  H1: "Mid-year review (H1)",
  H2: "Year-end review (H2)",
};

export function reviewTitle(half: HistoryReview["half"]): string {
  return HALF[half];
}

const REVIEW_STATUS: Record<NonNullable<HistoryReview["status"]>, string> = {
  closed: "Closed",
  submitted_by_employee: "Submitted by the employee",
  saved_by_employee: "Saved by the employee",
};

export function reviewStatusLabel(status: HistoryReview["status"]): string {
  return status ? REVIEW_STATUS[status] : "Not started";
}

const COMPETENCY_SET: Record<HistoryCompetency["competency_set"], string> = {
  individual: "Core",
  people_manager: "People manager",
  flt: "FLT",
};

export function competencySetLabel(
  set: HistoryCompetency["competency_set"],
): string {
  return COMPETENCY_SET[set];
}

/**
 * "25" for "25.00", "12.5" for "12.50": ENABLE's weight with its trailing
 * zeros dropped as text. Display only; nothing is rounded or added up.
 */
export function plainWeight(weight: string | null): string | null {
  if (weight === null || weight === "") return null;
  return weight.includes(".") ? weight.replace(/\.?0+$/, "") : weight;
}

/** "HR Business Partner, L3, People & Organization" as ENABLE had it then. */
export function jobThen(year: HistoryYear): string {
  return [year.designation, year.grade, year.department]
    .filter(Boolean)
    .join(", ");
}

/** "6" or "Not scored" for one 0 to 8 competency score. */
export function scoreText(score: number | null): string {
  return score === null ? "Not scored" : String(score);
}

/** Whether a year holds anything the reader may see. */
export function yearHasContent(year: HistoryYear): boolean {
  return Boolean(
    year.goals?.length ||
    year.links_received?.length ||
    year.links_given?.length ||
    year.reviews?.length ||
    year.rating,
  );
}
