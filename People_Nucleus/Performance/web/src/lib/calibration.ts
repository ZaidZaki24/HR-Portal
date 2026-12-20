import type { components } from "@/lib/api/schema";

import { formatMoney } from "./format";
import { peopleText } from "./ratings";

/**
 * Ratings > Calibration (plan R3-2B; plain BRD section 8; Developer BRD
 * UX-05 *; D-A). Every count, percentage, target, difference and flag is the
 * backend's, as sent: these helpers only put them in words. The one thing
 * worked out here is where to draw the curve's cuts, from the API's
 * percentages: drawing, never a figure anyone reads.
 */

export type CalibrationRoom = components["schemas"]["CalibrationRoom"];
export type CalibrationRow = components["schemas"]["CalibrationRow"];
export type CalibrationShare = components["schemas"]["CalibrationShare"];
export type CalibrationDistribution =
  components["schemas"]["CalibrationDistribution"];
export type CalibrationGroup = components["schemas"]["CalibrationGroupOut"];
export type CalibrationCurve = components["schemas"]["CalibrationCurve"];
export type CostRow = components["schemas"]["CostRowOut"];
export type RatingCode = CalibrationShare["code"];
export type Segment = NonNullable<CalibrationRoom["rating"]>;

/** Lowest to highest, left to right on the curve and the slider. */
export const LOW_TO_HIGH: readonly RatingCode[] = ["U", "NI", "ME", "EE"];
export const REASON_MAX = 1000;

/** The rating's colour token (a diverging pair around ME's grey). */
export function ratingColour(code: RatingCode): string {
  return `var(--rating-${code.toLowerCase()})`;
}

/** The tab's address for a group, a department and the people of a rating. */
export function calibrationHref(
  year: number,
  {
    group,
    department,
    rating,
  }: { group?: string; department?: string | null; rating?: string | null },
): string {
  const parts = ["tab=calibration", `year=${year}`];
  if (group) parts.push(`group=${encodeURIComponent(group)}`);
  if (department) parts.push(`department=${encodeURIComponent(department)}`);
  if (rating) parts.push(`rating=${encodeURIComponent(rating)}`);
  return `/ratings?${parts.join("&")}`;
}

/** "JazzCash, under Usman Tariq": the group and department shown. */
export function groupTitle(
  room: Pick<CalibrationRoom, "groups" | "group" | "department">,
): string {
  const group = room.groups.find((g) => g.key === room.group);
  if (!group) return room.group;
  const department = group.departments.find(
    (d) => d.hod_ref === room.department,
  );
  return department
    ? `${group.name}, under ${department.head.display_name}`
    : group.name;
}

/** The ratings shown on the curve: U only when the curve gives it a share
 * or someone holds it (the API sends all four). */
export function shownShares(
  distribution: CalibrationDistribution,
): CalibrationShare[] {
  return LOW_TO_HIGH.map((code) =>
    distribution.shares.find((s) => s.code === code),
  ).filter(
    (s): s is CalibrationShare =>
      s !== undefined &&
      (s.code !== "U" || s.count > 0 || Number(s.target ?? 0) > 0),
  );
}

/** "100.0%", or "None yet" before anyone has a rating. */
export function shareText(share: CalibrationShare): string {
  return share.percent === null ? "None yet" : `${share.percent}%`;
}

/**
 * The tile's second line: where the share sits against the curve, the sign
 * as a word and the figures the API's.
 */
export function againstText(share: CalibrationShare): string {
  if (share.target === null) return "No curve set";
  const target = `${share.target}%`;
  if (share.flag === null || share.difference === null) {
    return `Curve ${target}`;
  }
  const points = share.difference.replace(/^-/, "");
  if (Number(share.difference) === 0) return `${share.flag_words}: ${target}`;
  const side = share.difference.startsWith("-") ? "under" : "over";
  return `${share.flag_words}: ${points} points ${side} ${target}`;
}

/** Whether the group is measured against the curve, in words. */
export function measuredText(distribution: CalibrationDistribution): string {
  if (!distribution.curve_set) return "No curve in this year's rules";
  if (!distribution.applies) {
    return `Too few to measure: ${distribution.with_rating} with a rating, of at least ${distribution.min_people}`;
  }
  return distribution.within
    ? `On the curve, within ${distribution.tolerance_points} points`
    : `Off the curve by more than ${distribution.tolerance_points} points`;
}

/** "24 people, 3 waiting for a proposal". */
export function groupMeta(distribution: CalibrationDistribution): string {
  const waiting = distribution.not_proposed
    ? `, ${distribution.not_proposed} waiting for a proposal`
    : "";
  return `${peopleText(distribution.rated)} rated${waiting}`;
}

/** The pool's estimate for the staged changes, the sign as a word. */
export function costText(
  row: Pick<CostRow, "difference_minor" | "currency">,
): string {
  if (row.difference_minor === 0) return "No change to the bonus";
  const side = row.difference_minor > 0 ? "more" : "less";
  return `${formatMoney(Math.abs(row.difference_minor), row.currency)} ${side}`;
}

// ---- the curve's drawing ------------------------------------------------------------

/** Acklam's inverse of the standard normal distribution: where on the bell
 * a share of the area ends. Drawing only. */
export function inverseNormal(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269,
    -30.66479806614716, 2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866,
    66.80131188771972, -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    0.007784695709041462, 0.3224671290700398, 2.445134137142996,
    3.754408661907416,
  ];
  const low = 0.02425;
  const tail = (q: number) =>
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < low) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - low) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) *
      q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

export const Z_MAX = 3.2;

function clampZ(z: number): number {
  return Math.max(-Z_MAX, Math.min(Z_MAX, z));
}

/**
 * Where each rating's area starts and ends on the bell, lowest first, from
 * the shares as the API rounded them (each 0 to 100). Shares that do not add
 * up to 100 after rounding are drawn to fit.
 */
export function cutsFor(
  shares: readonly { code: RatingCode; value: number }[],
): { code: RatingCode; from: number; to: number }[] {
  const total = shares.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  if (total <= 0) return shares.map((s) => ({ code: s.code, from: 0, to: 0 }));
  let before = 0;
  return shares.map((s, index) => {
    const start = before;
    before += Math.max(0, s.value) / total;
    const last = index === shares.length - 1;
    return {
      code: s.code,
      from: index === 0 ? -Z_MAX : clampZ(inverseNormal(start)),
      to: last ? Z_MAX : clampZ(inverseNormal(before)),
    };
  });
}
