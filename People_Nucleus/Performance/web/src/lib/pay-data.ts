import { z } from "zod";

import type { components } from "@/lib/api/schema";
import {
  apiSchema,
  chosenFile,
  requiredChoice,
  requiredDate,
  requiredText,
} from "./form-rules";
import { formatDay } from "./format";

/**
 * Reference files for pay (plan R3-1C; A-165 to A-173): the market
 * benchmark and the sales-commission population, each a checked Excel file
 * that Rewards loads and a second Rewards person approves; and the VEON Group
 * scorecard's file, which Finance loads. Who may do what and every check of
 * a file's rows are the backend's: the screens show `allowed_actions` and
 * `can_load`, and the forms check fixed rules only.
 */

export type Upload = components["schemas"]["PayDataUploadOut"];
export type BenchmarkList = components["schemas"]["BenchmarkList"];
export type BenchmarkDetail = components["schemas"]["BenchmarkDetail"];
export type Rate = components["schemas"]["RateOut"];
export type CommissionList = components["schemas"]["CommissionList"];
export type CommissionDetail = components["schemas"]["CommissionDetail"];
export type Member = components["schemas"]["MemberOut"];
export type VeonState = components["schemas"]["VeonState"];
type RejectBody = components["schemas"]["PayDataRejectIn"];

export const XLSX_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** A-120: a file's size limit, a fixed rule (not a run-time setting). */
const XLSX_MAX_BYTES = 1_000_000;
export const SURVEY_NAME_MAX = 200;
export const REASON_MAX = 1000;
export const QUARTERS = ["1", "2", "3", "4"] as const;

const CHECK_LABELS: Record<Upload["check_state"], string> = {
  waiting: "Waiting for a check",
  approved: "Approved",
  rejected: "Rejected",
};

/** The state a row shows as text (never colour alone): in force wins. */
export function stateLabel(upload: Upload): string {
  if (upload.in_force) return "In force";
  if (upload.check_state === "approved") return "Approved, replaced";
  return CHECK_LABELS[upload.check_state];
}

/** "Q2 2027" for a commission list. */
export function quarterLabel(upload: Pick<Upload, "plan_year" | "quarter">) {
  return upload.quarter && upload.plan_year
    ? `Q${upload.quarter} ${upload.plan_year}`
    : "";
}

/** "Mercer TRS, 1 May 2026": the survey a benchmark version comes from. */
export function surveyLabel(upload: Upload): string {
  return upload.survey_date
    ? `${upload.survey_name ?? ""}, ${formatDay(upload.survey_date)}`
    : (upload.survey_name ?? "");
}

/** "8 months old", or the API's warning past the age limit (section 15, A-333). */
export function ageLabel(
  upload: Upload,
  maxAgeMonths: number,
  limitYear: number | null = null,
): string {
  if (upload.age_months === null || upload.age_months === undefined) return "";
  if (upload.older_than_limit) {
    // Whose rule set the limit; none means the BRD's own 18 months.
    return limitYear
      ? `Older than ${maxAgeMonths} months (plan year ${limitYear}'s limit)`
      : `Older than ${maxAgeMonths} months`;
  }
  const months = upload.age_months;
  return months === 1 ? "1 month old" : `${months} months old`;
}

// ---- forms ----------------------------------------------------------------

const file = chosenFile(
  [".xlsx"],
  XLSX_MAX_BYTES,
  "Choose the filled-in .xlsx file.",
  "The file is larger than 1 MB.",
);

/**
 * The file is the request body, not a field of one; the survey travels in
 * headers. Two forms share the Pay data page, so each file field has its own
 * name (field ids come from names; CONTRIBUTING, "Check-ins").
 */
export const benchmarkUploadSchema = z.object({
  benchmark_file: file,
  survey_name: requiredText(SURVEY_NAME_MAX),
  survey_date: requiredDate(),
});
export const BENCHMARK_UPLOAD_LABELS = {
  benchmark_file: "Filled-in benchmark file",
  survey_name: "Survey",
  survey_date: "Survey date",
} as const;

export const commissionUploadSchema = z.object({
  commission_file: file,
  quarter: requiredChoice(QUARTERS),
});
export const COMMISSION_UPLOAD_LABELS = {
  commission_file: "Filled-in commission list",
  quarter: "Quarter",
} as const;

export const veonUploadSchema = z.object({ file });
export const VEON_UPLOAD_LABELS = {
  file: "Filled-in VEON Group scorecard",
} as const;

export const rejectSchema = apiSchema<RejectBody>()(
  z.object({ reason: requiredText(REASON_MAX) }),
);
export const REJECT_LABELS = { reason: "Why it is rejected" } as const;
