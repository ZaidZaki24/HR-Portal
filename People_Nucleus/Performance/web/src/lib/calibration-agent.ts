import type { components } from "@/lib/api/schema";

import { peopleText } from "./ratings";

/**
 * The Calibration Agent and the fairness test (plan R3-2C; plain BRD
 * sections 8, 11 and 13; A-250 to A-253). The evidence pack, its flags, the
 * skew of a group and the four-fifths report are the backend's, every count
 * and percentage as sent: these helpers only put them in words. Nothing here
 * decides who sees what, and no flag or question ever names a rating to give.
 */

export type EvidencePack = components["schemas"]["EvidencePackOut"];
export type EvidenceFlag = components["schemas"]["EvidenceFlagOut"];
export type EvidencePrompt = components["schemas"]["EvidencePromptOut"];
export type FlagRecord = components["schemas"]["EvidenceFlagRecordOut"];
export type CalibrationSkew = components["schemas"]["CalibrationSkew"];
export type SkewPart = components["schemas"]["CalibrationSkewOut"];
export type FairnessOut = components["schemas"]["FairnessOut"];
export type FairnessReport = components["schemas"]["FairnessReportOut"];
export type FairnessDimension = components["schemas"]["FairnessDimensionOut"];
export type FairnessGroup = components["schemas"]["FairnessGroupOut"];
// Shown live at S3 and S4, never kept (plan R3-2D slice 3, A-320).
export type FairnessLive = components["schemas"]["FairnessLiveOut"];

/** What the words of a report, or of the live test, depend on. */
export type FairnessBasis = Pick<
  FairnessReport,
  "kind" | "top_code" | "median_percent"
>;

/** The live test is always on the ratings. */
export function liveBasis(live: FairnessLive): FairnessBasis {
  return { kind: "ratings", top_code: live.top_code, median_percent: null };
}

function peopleWords(count: number): string {
  return `${count} ${count === 1 ? "person" : "people"}`;
}

function items(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "2 confirmed feedback items and 1 confirmed check-in this year". */
export function countsText(
  pack: Pick<EvidencePack, "feedback_count" | "check_in_count">,
): string {
  return `${items(pack.feedback_count, "confirmed feedback item", "confirmed feedback items")} and ${items(pack.check_in_count, "confirmed check-in", "confirmed check-ins")} this year`;
}

/** The pack's flags in one line, or why there are none. */
export function flagsHeadline(
  pack: Pick<EvidencePack, "plan_year" | "rules_version" | "flags">,
): string {
  if (pack.rules_version === null) {
    return `No calibration flags: ${pack.plan_year} has no flag rules yet.`;
  }
  if (pack.flags.length === 0) return "No flags on this rating.";
  return pack.flags.length === 1
    ? "1 flag to discuss."
    : `${pack.flags.length} flags to discuss.`;
}

/** A flag record's line under its words (plan R3-2D slice 2): who closed
 * it and how, or that its facts no longer hold. */
export function flagRecordText(record: FlagRecord): string {
  if (record.status === "open")
    return "Open: closed by whoever holds the stage";
  if (record.status === "cleared") return record.status_words;
  return `${record.status_words} by ${record.closed_by?.display_name ?? "someone"}`;
}

/** A part of the group off the curve: "EE 0.0%, curve 20%". */
export function skewShareText(share: SkewPart["shares"][number]): string {
  const now = share.percent === null ? "none yet" : `${share.percent}%`;
  const curve = share.target === null ? "" : `, curve ${share.target}%`;
  return `${share.code} ${now}${curve}`;
}

/** Why a room shows no skew, or null when it has some to show. */
export function skewNote(skew: CalibrationSkew): string | null {
  if (!skew.flags_on) return skew.off_message;
  if (skew.rules_version === null) {
    return `No calibration flag rules for ${skew.plan_year} yet.`;
  }
  if (!skew.curve_set) return "No agreed curve in this year's rules.";
  if (skew.skew.length === 0) {
    return "No manager, unit, grade or length-of-service group large enough to measure is off the curve.";
  }
  return null;
}

/** Whether the dimension fails the top test: the API's `failed` covers
 * both tests where the bottom one ran (A-320). */
function failsTop(d: FairnessDimension): boolean {
  if (d.bottom_failed === undefined || d.bottom_failed === null)
    return d.failed;
  return d.groups.some((g) => g.status === "fail");
}

/** The result in one line, by the dimensions that failed each test. */
export function fairnessHeadline(report: {
  dimensions: FairnessDimension[];
  bottom_limit_percent?: string | null;
}): string {
  const top = report.dimensions.filter(failsTop);
  const bottom = report.dimensions.filter((d) => d.bottom_failed);
  const both = Boolean(report.bottom_limit_percent);
  if (top.length === 0 && bottom.length === 0) {
    return both
      ? "Every group large enough to test passes both tests."
      : "Every group large enough to test passes the four-fifths rule.";
  }
  const names = (found: FairnessDimension[]) =>
    found.map((d) => d.dimension_words).join(", ");
  const parts = [];
  if (top.length) parts.push(`Below four-fifths by ${names(top)}.`);
  if (bottom.length) {
    parts.push(
      `NI and U above ${report.bottom_limit_percent}% of the lowest group by ${names(bottom)}.`,
    );
  }
  return parts.join(" ");
}

/** What a report counts as top: EE ratings, or, for the increases (plan
 * R3-4B, A-259), an increase at or above the median the API worked out. */
export function topWords(report: FairnessBasis): string {
  if (report.kind === "increments") {
    return report.median_percent
      ? `increases at or above the median of ${report.median_percent}%`
      : "increases at or above the median";
  }
  return `${report.top_code ?? "top"} ratings`;
}

/** The rate column's heading. */
export function rateHeading(report: FairnessBasis): string {
  return report.kind === "increments"
    ? "At or above the median"
    : `${report.top_code ?? "Top"} rate`;
}

/** "3 of 10 rated EE (30.0%)", or "3 of 10 at or above the median (30.0%)". */
export function groupRateText(
  group: FairnessGroup,
  report: FairnessBasis,
): string {
  // A ratings group too small to conclude shows its size only (A-320).
  if (group.top === null || group.rate === null)
    return peopleWords(group.people);
  const what =
    report.kind === "increments"
      ? "at or above the median"
      : `rated ${report.top_code ?? "top"}`;
  return `${group.top} of ${group.people} ${what} (${group.rate}%)`;
}

/** "2 of 10 rated NI or U (20.0%)" (A-320), or the group's size only. */
export function bottomRateText(group: FairnessGroup): string {
  if (
    group.bottom === null ||
    group.bottom === undefined ||
    group.bottom_rate === null ||
    group.bottom_rate === undefined
  ) {
    return peopleWords(group.people);
  }
  return `${group.bottom} of ${group.people} rated NI or U (${group.bottom_rate}%)`;
}

/** The group against the lowest NI and U rate, or why it is not compared. */
export function bottomRatioText(group: FairnessGroup): string {
  if (group.bottom_status === "too_few") return "Not compared";
  if (group.bottom_ratio === null || group.bottom_ratio === undefined) {
    return group.bottom ? "The lowest group has none" : "None rated NI or U";
  }
  return `${group.bottom_ratio}% of the lowest`;
}

/** Whether any group in the dimensions carries the bottom test. */
export function testsBottom(dimensions: FairnessDimension[]): boolean {
  return dimensions.some((d) =>
    d.groups.some(
      (g) => g.bottom_status !== null && g.bottom_status !== undefined,
    ),
  );
}

/** "at the lock", "at the sign-off" or "on request". */
export function triggerText(report: FairnessReport): string {
  if (report.trigger === "lock") return "at the lock";
  if (report.trigger === "sign_off") return "at the sign-off";
  return "on request";
}

/** "Ratings" or "Increases": which the report tested. */
export function kindLabel(report: FairnessReport): string {
  return report.kind === "increments" ? "Increases" : "Ratings";
}

/** The group against the highest rate, or why it is not compared. */
export function ratioText(group: FairnessGroup): string {
  if (group.status === "too_few") return "Not compared";
  if (group.ratio === null) return "Nobody rated top";
  return `${group.ratio}% of the highest`;
}

/** "26 people, 2 not recorded". */
export function dimensionMeta(
  dimension: FairnessDimension,
  report: { people: number },
): string {
  const recorded = dimension.not_recorded
    ? `, ${dimension.not_recorded} not recorded`
    : "";
  return `${peopleText(report.people)}${recorded}`;
}
