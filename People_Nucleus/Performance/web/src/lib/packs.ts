import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { apiSchema, requiredChoice, requiredText } from "./form-rules";

/**
 * Pay > Committee packs (plan R3-5C; plain BRD section 14, item 18;
 * Developer BRD UX-08 and ASR-11 *; owner's answers A-298 to A-306).
 * Rewards or the CPO makes a pack for the Board, the People Committee or
 * VEON RemCo once the year's ratings and published scorecards are locked;
 * its figures are stored as they stood then, with their SHA-256, and the
 * workbook is built from them on each download, which asks a reason. Who
 * reads which pack, and every figure, status and word, are the API's: this
 * module only names them.
 */

export type Packs = components["schemas"]["PacksOut"];
export type PackSummary = components["schemas"]["PackSummary"];
export type PackDetail = components["schemas"]["PackDetail"];
export type PackFigures = components["schemas"]["PackFigures"];
export type PackDistribution = components["schemas"]["PackDistribution"];
export type PackShare = components["schemas"]["PackShare"];
export type PackBudget = components["schemas"]["PackBudget"];
export type PackCell = components["schemas"]["PackCell"];
export type PackOption = components["schemas"]["PackOption"];
export type PackFairnessItem = components["schemas"]["PackFairnessItem"];
export type PackCompCurrency = components["schemas"]["PackCompCurrency"];
export type PackCompPerson = components["schemas"]["PackCompPerson"];
export type PackCompGroup = components["schemas"]["PackCompGroup"];
export type PackLetterCounts = components["schemas"]["PackLetterCounts"];
export type Committee = PackSummary["committee"];
export type SectionKey = keyof PackFigures;
export type SectionStatus = PackSummary["statuses"][string];
type MakeBody = components["schemas"]["PackMakeIn"];
type DownloadBody = components["schemas"]["PackDownloadIn"];

export const PURPOSE_MAX = 200;
export const REASON_MAX = 1000;

export const COMMITTEES = [
  "board",
  "people_committee",
  "veon_remco",
] as const satisfies readonly Committee[];

export const COMMITTEE_LABELS: Record<Committee, string> = {
  board: "Board",
  people_committee: "People Committee",
  veon_remco: "VEON RemCo",
};

/** What a committee's pack holds by name (A-299). */
export const COMMITTEE_NOTES: Record<Committee, string> = {
  board: "Sums only: nobody by name.",
  people_committee: "ELT members by name; everyone else as sums.",
  veon_remco: "ELT members by name; everyone else as sums.",
};

/** The sections every pack carries, in order (A-299, UX-08 *). */
export const SECTION_KEYS = [
  "bonus_pool",
  "ratings",
  "merit_matrix",
  "fairness",
  "cycle",
  "total_compensation",
] as const satisfies readonly SectionKey[];

export const SECTION_TITLES: Record<SectionKey, string> = {
  bonus_pool: "Bonus pool",
  ratings: "Rating distribution",
  merit_matrix: "Merit matrix",
  fairness: "Fairness test",
  cycle: "Cycle figures",
  total_compensation: "Total compensation",
};

export const STATUS_LABELS: Record<SectionStatus, string> = {
  final: "Final",
  not_final: "Not final",
  missing: "Not yet",
};

export const FLAG_LABELS: Record<NonNullable<PackShare["flag"]>, string> = {
  on: "Within tolerance",
  above: "Above the curve",
  below: "Below the curve",
};

export const GROUP_STATUS_LABELS: Record<
  components["schemas"]["PackFairnessGroup"]["status"],
  string
> = {
  pass: "Passes",
  fail: "Below four-fifths",
  too_few: "Too few to test",
};

const DIMENSION_LABELS: Record<string, string> = {
  gender: "Gender",
  age_band: "Age band",
  entity: "Entity",
  location: "Location",
};

export const ELEMENT_LABELS: Record<
  components["schemas"]["PackPayrollCounts"]["element"],
  string
> = {
  bonus: "Bonus",
  merit: "Merit increase",
  promotion: "Promotion increase",
};

/** A fairness dimension's name; one the screen does not know is shown as sent. */
export function dimensionLabel(dimension: string): string {
  return DIMENSION_LABELS[dimension] ?? dimension;
}

/** The tab's address, with the year and the pack to show. */
export function packsHref(year: number, pack?: string): string {
  const parts = ["tab=packs", `year=${year}`];
  if (pack) parts.push(`pack=${pack}`);
  return `/pay?${parts.join("&")}`;
}

/** "People Committee pack 2". */
export function packTitle(
  pack: Pick<PackSummary, "committee" | "pack_no">,
): string {
  return `${COMMITTEE_LABELS[pack.committee]} pack ${pack.pack_no}`;
}

/** The sections, in order, with the status the API stored for each. */
export function sectionStatuses(
  statuses: PackSummary["statuses"],
): { key: SectionKey; title: string; status: SectionStatus }[] {
  return SECTION_KEYS.map((key) => ({
    key,
    title: SECTION_TITLES[key],
    status: statuses[key] ?? "missing",
  }));
}

/** "Every section final", or which are not, in the pack's order. */
export function statusesText(statuses: PackSummary["statuses"]): string {
  const open = sectionStatuses(statuses).filter((s) => s.status !== "final");
  if (!open.length) return "Every section final";
  const notFinal = open.filter((s) => s.status === "not_final");
  const missing = open.filter((s) => s.status === "missing");
  const parts = [];
  if (notFinal.length) {
    parts.push(`Not final: ${notFinal.map((s) => s.title).join(", ")}`);
  }
  if (missing.length) {
    parts.push(`Not yet: ${missing.map((s) => s.title).join(", ")}`);
  }
  return parts.join(". ");
}

/** "Everyone rated", or the unit's name, else its reference. */
export function groupLabel(group: {
  unit_name?: string | null;
  unit_ref?: string;
}): string {
  return group.unit_name || group.unit_ref || "Everyone rated";
}

// ---- forms ----------------------------------------------------------------

export const MAKE_LABELS = {
  committee: "Committee",
  purpose: "What it is for",
} as const;
export type MakeValues = Record<keyof typeof MAKE_LABELS, string>;
export const makeSchema = apiSchema<MakeBody>()(
  z.object({
    committee: requiredChoice(COMMITTEES),
    purpose: requiredText(PURPOSE_MAX),
  }),
);

export const DOWNLOAD_LABELS = { reason: "Why you are downloading" } as const;
export type DownloadValues = Record<keyof typeof DOWNLOAD_LABELS, string>;
export const downloadSchema = apiSchema<DownloadBody>()(
  z.object({ reason: requiredText(REASON_MAX) }),
);
