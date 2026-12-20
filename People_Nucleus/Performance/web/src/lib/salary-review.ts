import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { peopleText } from "./bonus";
import { formatDay, formatMoney, formatPercent } from "./format";
import { optionalNumber, optionalText, requiredChoice } from "./form-rules";

/**
 * Pay > Salary review: the merit matrix (plan R3-4A; plain BRD section 10;
 * owner's answers A-241 to A-245). Rewards builds options A, B and C for each
 * salary-review budget; the CPO approves one. Every percentage, amount and
 * check is the backend's, as sent (cells and spreads already rounded to one
 * decimal for showing): nothing here adds, scales or rounds a figure. These
 * helpers only put them in words, and the build form checks fixed rules only.
 */

export type SalaryReview = components["schemas"]["SalaryReviewOut"];
export type SalaryReviewBuild = components["schemas"]["SalaryReviewBuildOut"];
export type SalaryReviewBuildSummary =
  components["schemas"]["SalaryReviewBuildSummary"];
export type SalaryReviewMatrix = components["schemas"]["SalaryReviewMatrixOut"];
export type SalaryReviewCell = components["schemas"]["SalaryReviewCell"];
export type SalaryReviewBand = components["schemas"]["SalaryReviewBand"];
export type SalaryReviewApproved =
  components["schemas"]["SalaryReviewApproved"];
export type SalaryReviewDefault =
  components["schemas"]["SalaryReviewDefaultOption"];
export type SalaryReviewMode = SalaryReviewBuildSummary["mode"];
export type SalaryReviewOption = SalaryReviewMatrix["option"];

export const REASON_MAX = 1000;
const WEIGHTS_MAX = 500;

/** The tab's address, with the build and the option to show. */
export function salaryReviewHref(
  year: number,
  { build, option }: { build?: number; option?: string } = {},
): string {
  const parts = [`tab=salary-review`, `year=${year}`];
  if (build) parts.push(`build=${build}`);
  if (option) parts.push(`option=${option}`);
  return `/pay?${parts.join("&")}`;
}

export const MODE_LABELS: Record<SalaryReviewMode, string> = {
  final: "Final",
  what_if: "What-if",
};

/** "Build 3, what-if". */
export function buildLabel(build: {
  build_no: number;
  mode: SalaryReviewMode;
}): string {
  return `Build ${build.build_no}, ${MODE_LABELS[build.mode].toLowerCase()}`;
}

/** "17 of 25 people in the matrix". */
export function inMatrixText(build: {
  in_matrix: number;
  people: number;
}): string {
  return `${build.in_matrix} of ${peopleText(build.people)} in the matrix`;
}

/** "Jazz Mobile, PKR": the budget a matrix spends. */
export function budgetName(matrix: {
  entity_name: string;
  currency: string;
}): string {
  return `${matrix.entity_name}, ${matrix.currency}`;
}

/** The market benchmark a build used, in words. */
export function benchmarkText(
  benchmark: SalaryReviewBuild["benchmark"],
): string {
  const name = benchmark.survey_name ?? "Market benchmark";
  const version = benchmark.version_no
    ? `, version ${benchmark.version_no}`
    : "";
  const date = benchmark.survey_date
    ? `, surveyed ${formatDay(benchmark.survey_date)}`
    : "";
  return `${name}${version}${date}`;
}

/**
 * Spend against budget as a labelled pair, so the sign is a word and not a
 * colour: the API's difference (spend less budget), never worked out here.
 */
export function differenceLine(matrix: SalaryReviewMatrix): {
  label: string;
  value: string;
} {
  const minor = matrix.difference_minor;
  if (minor > 0) {
    return {
      label: "Over budget by",
      value: formatMoney(minor, matrix.currency),
    };
  }
  if (minor < 0) {
    return {
      label: "Under budget by",
      value: formatMoney(-minor, matrix.currency),
    };
  }
  return { label: "Difference", value: "None" };
}

/** Whether the option spends its budget, within the design's tolerance. */
export function toleranceText(matrix: SalaryReviewMatrix): string {
  return matrix.within_tolerance ? "Spends the budget" : "Off budget";
}

/** An ordering check's result in words. */
export function checkText(passed: boolean): string {
  return passed ? "passed" : "failed";
}

/** "2.0% to 18.5%, average 9.8%", or that nobody is in the matrix. */
export function spreadText(spread: SalaryReviewMatrix["spread"]): string {
  if (!spread) return "Nobody in the matrix";
  return `${formatPercent(spread.min)} to ${formatPercent(spread.max)}, average ${formatPercent(spread.average)}`;
}

/** A cell's increase as shown: "12.3%", "No increase", or none. */
export function cellText(cell: SalaryReviewCell): string {
  if (cell.zero) return "No increase";
  return cell.percent_shown === null
    ? "None"
    : formatPercent(cell.percent_shown);
}

/** The cells of one grade band, by rating then compa-ratio band. */
export function bandCells(
  matrix: SalaryReviewMatrix,
  gradeBand: string,
): Map<string, SalaryReviewCell> {
  return new Map(
    matrix.cells
      .filter((cell) => cell.grade_band === gradeBand)
      .map((cell) => [`${cell.rating}|${cell.cr_band}`, cell]),
  );
}

/** "below_70" -> "Below 70", "70_90" -> "70 to 90": a band code for a heading. */
export function crBandLabel(code: string): string {
  const below = /^below_(\d+)$/.exec(code);
  if (below) return `Below ${below[1]}`;
  const above = /^above_(\d+)$/.exec(code);
  if (above) return `Above ${above[1]}`;
  const between = /^(\d+)_(\d+)$/.exec(code);
  if (between) return `${between[1]} to ${between[2]}`;
  return code;
}

/** "EE 1.5, ME 1, NI 0.4" in the order given, as the build form holds them. */
export function weightsText(
  weights: Record<string, string>,
  order: readonly string[],
): string {
  return order
    .filter((code) => code in weights)
    .map((code) => `${code} ${weights[code]}`)
    .join(", ");
}

/**
 * "EE 1.5, ME 1, NI 0.4" -> {EE: "1.5", ME: "1", NI: "0.4"}, as typed. The
 * backend checks every code and weight; a piece with no weight goes as "".
 */
export function weightsFrom(text: string): Record<string, string> {
  const weights: Record<string, string> = {};
  for (const piece of text.split(",")) {
    const [code = "", weight = ""] = piece.trim().split(/\s+/);
    if (code !== "") weights[code] = weight;
  }
  return weights;
}

// ---- forms ----------------------------------------------------------------

export const OPTIONS = ["A", "B", "C"] as const;
export const MODES = ["what_if", "final"] as const;
export const MODE_CHOICE_LABELS: Record<SalaryReviewMode, string> = {
  what_if: "What-if: try options; nobody is told and nothing is approved",
  final: "Final: on locked ratings, for the CPO to approve",
};

/** The build form's fields, in order, and their labels. */
export function buildLabels(): Record<string, string> {
  const labels: Record<string, string> = {
    mode: "Kind of build",
    budget_percent: "Budget as % of pay (what-if only)",
  };
  OPTIONS.forEach((option, i) => {
    labels[`options.${i}.rating_weights`] = `Option ${option}: rating weights`;
    labels[`options.${i}.cr_weights`] = `Option ${option}: compa-ratio weights`;
  });
  return labels;
}

export type BuildDefaults = {
  mode: string;
  budget_percent: string;
  options: { rating_weights: string; cr_weights: string }[];
};

/** The form's starting answers: the year's default options A, B and C. */
export function buildDefaults(
  defaults: readonly SalaryReviewDefault[],
  gateOpen: boolean,
): BuildDefaults {
  return {
    mode: gateOpen ? "" : "what_if",
    budget_percent: "",
    options: OPTIONS.map((option) => {
      const found = defaults.find((d) => d.option === option);
      return {
        rating_weights: found
          ? weightsText(found.rating_weights, Object.keys(found.rating_weights))
          : "",
        cr_weights: found
          ? weightsText(found.cr_weights, Object.keys(found.cr_weights))
          : "",
      };
    }),
  };
}

/** The fixed rules the browser checks. The backend checks every weight. */
export const buildSchema = z.object({
  mode: requiredChoice(MODES),
  budget_percent: optionalNumber(),
  options: z.array(
    z.object({
      rating_weights: optionalText(WEIGHTS_MAX),
      cr_weights: optionalText(WEIGHTS_MAX),
    }),
  ),
});

type BuildBody = components["schemas"]["SalaryReviewBuildIn"];

/**
 * The request body from the form as sent. An option with both boxes left
 * blank is not built; everything else goes as typed for the backend to check.
 */
export function buildBody(read: { get: (name: string) => string }): BuildBody {
  const budget = read.get("budget_percent").trim();
  const options: NonNullable<BuildBody["options"]> = [];
  OPTIONS.forEach((option, i) => {
    const ratings = read.get(`options.${i}.rating_weights`).trim();
    const crs = read.get(`options.${i}.cr_weights`).trim();
    if (ratings === "" && crs === "") return;
    options.push({
      option,
      rating_weights: weightsFrom(ratings),
      cr_weights: weightsFrom(crs),
    });
  });
  return {
    mode: read.get("mode") as SalaryReviewMode,
    budget_percent: budget === "" ? null : budget,
    options,
  };
}

export const APPROVE_LABELS = { reason: "Reason" } as const;
export type ApproveValues = Record<keyof typeof APPROVE_LABELS, string>;
export const approveSchema = z.object({ reason: optionalText(REASON_MAX) });
