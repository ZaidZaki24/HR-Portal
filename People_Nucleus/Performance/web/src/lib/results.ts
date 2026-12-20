import { z } from "zod";

import type { Choice } from "@/components/forms/form";
import type { components } from "@/lib/api/schema";

import {
  apiSchema,
  chosenFile,
  requiredChoice,
  requiredDate,
  requiredNumber,
  requiredText,
} from "./form-rules";
import { formatDay, formatPercent } from "./format";

/**
 * Scorecard results' data side (plan R2-3A; plain BRD section 7). Every
 * figure (the value, achievement, credit, the score, the share reached) is
 * the API's, shown as sent: nothing here adds, rounds or scores. Who may
 * enter, check or see a number is the backend's too (`allowed_actions`;
 * numbers waiting for a check reach Finance only, A-119).
 */

export type ScorecardResults = components["schemas"]["ScorecardResults"];
export type LineResults = components["schemas"]["LineResultsOut"];
export type Result = components["schemas"]["ResultOut"];
export type Score = components["schemas"]["ScoreOut"];
export type SummaryCard = components["schemas"]["SummaryCard"];
export type ScorecardSummary = components["schemas"]["ScorecardSummary"];
export type ParentProgress = components["schemas"]["ParentProgress"];
export type Lock = components["schemas"]["LockOut"];
export type LockBlockers = components["schemas"]["LockBlockers"];
export type Underpin = components["schemas"]["UnderpinOut"];
export type ScoreVersion = components["schemas"]["ScoreVersionOut"];
export type VersionLine = components["schemas"]["VersionLineOut"];
type ResultBody = components["schemas"]["ResultIn"];

/** Each number shows its kind (section 7), in words. */
const TIER_LABELS: Record<Result["tier"], string> = {
  provisional: "Provisional",
  closed: "Closed",
  locked: "Locked",
  restated: "Restated",
};

const SOURCE_LABELS: Record<Result["source"], string> = {
  data_warehouse: "Data warehouse",
  finance: "Finance",
  manual_template: "Excel template",
};

const CHECK_LABELS: Record<Result["check_state"], string> = {
  not_needed: "Counts",
  waiting: "Waiting for check",
  approved: "Approved",
  rejected: "Rejected",
};

/** A line's state as text (A-70), never colour alone. */
const STATUS_LABELS: Record<LineResults["status"], string> = {
  scored: "Scored",
  levels_missing: "Not scored: levels missing",
  no_full_year: "No full-year result yet",
  no_result: "No result yet",
};

export function tierLabel(tier: Result["tier"]): string {
  return TIER_LABELS[tier];
}

export function sourceLabel(source: Result["source"]): string {
  return SOURCE_LABELS[source];
}

export function checkLabel(state: Result["check_state"]): string {
  return CHECK_LABELS[state];
}

export function lineStatusLabel(status: LineResults["status"]): string {
  return STATUS_LABELS[status];
}

/** "Year to date, to 30 Jun 2027" or "1 Jun 2027 to 30 Jun 2027". */
export function periodLabel(
  result: Pick<Result, "basis" | "period_start" | "period_end">,
): string {
  return result.basis === "ytd"
    ? `Year to date, to ${formatDay(result.period_end)}`
    : `${formatDay(result.period_start)} to ${formatDay(result.period_end)}`;
}

/** "95 PKR m", or the value alone without a unit. */
export function valueText(value: string, unit: string | null): string {
  return unit ? `${value} ${unit}` : value;
}

/**
 * The scorecard's score, or how far it is from one (A-121): "98.67%", or
 * "Not scored yet: 3 of 8 lines".
 */
export function scoreText(
  score: Pick<Score, "score_percent" | "scored_lines" | "line_count">,
): string {
  if (score.score_percent !== null) return formatPercent(score.score_percent);
  if (score.line_count === 0) return "Not scored yet: no lines";
  return `Not scored yet: ${score.scored_lines} of ${score.line_count} lines`;
}

/** The Goal Agent's parent: "62% of the year's target so far · Closed, to 30 Jun 2027". */
export function progressText(progress: ParentProgress): string {
  const kind = `${tierLabel(progress.tier)}, to ${formatDay(progress.period_end)}`;
  if (progress.reached_percent !== null) {
    return `${formatPercent(progress.reached_percent)} of the year's target so far · ${kind}`;
  }
  return `Latest: ${valueText(progress.value, progress.unit)} · ${kind}`;
}

// ---- entering one number (A-127) ---------------------------------------------------------

export const RESULT_FIELDS = [
  "period_start",
  "period_end",
  "basis",
  "value",
  "tier",
] as const;

export type ResultField = (typeof RESULT_FIELDS)[number];

export const RESULT_LABELS: Record<ResultField, string> = {
  period_start: "Period start",
  period_end: "Period end",
  basis: "Basis",
  value: "Value",
  tier: "Kind",
};

export const BASIS_CHOICES: readonly Choice[] = [
  { value: "ytd", label: "Year to date" },
  { value: "period", label: "This period only" },
];

export const TIER_CHOICES: readonly Choice[] = [
  { value: "closed", label: "Closed" },
  { value: "provisional", label: "Provisional" },
];

export const resultSchema = apiSchema<ResultBody>()(
  z.object({
    period_start: requiredDate(),
    period_end: requiredDate(),
    basis: requiredChoice(["period", "ytd"]),
    value: requiredNumber(),
    tier: requiredChoice(["provisional", "closed"]),
  }),
);

/** A new number starts on 1 January of the plan year, year to date, closed. */
export function resultDefaults(planYear: number): Record<ResultField, string> {
  return {
    period_start: `${planYear}-01-01`,
    period_end: "",
    basis: "ytd",
    value: "",
    tier: "closed",
  };
}

// ---- checking (section 7: a second Finance person) ---------------------------------------

export const REASON_MAX = 1000;
export const REJECT_LABELS = { reason: "Why it is rejected" } as const;

export const rejectSchema = apiSchema<components["schemas"]["RejectIn"]>()(
  z.object({ reason: requiredText(REASON_MAX) }),
);

/** Every number waiting for a check that the caller may approve, newest first. */
export function waitingFor(results: ScorecardResults): Result[] {
  return results.lines
    .flatMap((line) => line.history)
    .filter(
      (result) =>
        result.check_state === "waiting" &&
        result.allowed_actions.includes("approve"),
    );
}

// ---- the Excel template (A-120, A-124) ----------------------------------------------------

export const TEMPLATE_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** A-120: the file's size limit, a fixed rule (not a run-time setting). */
const TEMPLATE_MAX_BYTES = 1_000_000;

export const UPLOAD_LABELS = { file: "Filled-in template" } as const;

/** The file is the request body, not a field of one, so no `apiSchema` here. */
export const uploadSchema = z.object({
  file: chosenFile(
    [".xlsx"],
    TEMPLATE_MAX_BYTES,
    "Choose the filled-in .xlsx template.",
    "The file is larger than 1 MB.",
  ),
});

// ---- the lock, restatements and the underpin (plan R2-3B) --------------------------------

/** "Locked 31 Jan 2028 by Sana Qureshi"; the time is the API's. */
export function lockedText(
  lock: Pick<Lock, "locked_by">,
  when: string,
): string {
  return `Locked ${when} by ${lock.locked_by.display_name}`;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Why the Group CFO can't lock yet (A-129, A-136), in words:
 * "1 line has no approved closed number for the year; 2 numbers wait for a check."
 */
export function blockersText(blockers: LockBlockers): string {
  const parts: string[] = [];
  if (blockers.lines_without_closed_year > 0) {
    parts.push(
      `${count(blockers.lines_without_closed_year, "line has", "lines have")} no approved closed number for the year`,
    );
  }
  if (blockers.lines_without_levels > 0) {
    parts.push(
      `${count(blockers.lines_without_levels, "line has", "lines have")} no target, threshold and stretch`,
    );
  }
  if (blockers.waiting > 0) {
    parts.push(
      `${count(blockers.waiting, "number waits", "numbers wait")} for a check`,
    );
  }
  return parts.length ? `${parts.join("; ")}.` : "";
}

const VERSION_KIND_LABELS: Record<ScoreVersion["kind"], string> = {
  lock: "Lock",
  restatement: "Restatement",
  underpin: "Underpin",
};

export function versionKindLabel(kind: ScoreVersion["kind"]): string {
  return VERSION_KIND_LABELS[kind];
}

/** "103 → 101 PKR m", "101 PKR m" when unchanged; values are the API's. */
export function changeText(line: VersionLine, unit: string | null): string {
  const now = line.value === null ? "None" : valueText(line.value, unit);
  if (!line.changed || line.previous_value === null) return now;
  return `${valueText(line.previous_value, unit)} → ${now}`;
}

export const RESTATE_FIELDS = ["value", "reason"] as const;
export type RestateField = (typeof RESTATE_FIELDS)[number];

export const RESTATE_LABELS: Record<RestateField, string> = {
  value: "Restated value for the year",
  reason: "Why it is restated",
};

export const restateSchema = apiSchema<components["schemas"]["RestateIn"]>()(
  z.object({ value: requiredNumber(), reason: requiredText(REASON_MAX) }),
);

/** Field lengths are the API's fixed limits (UnderpinIn). */
export const UNDERPIN_TEXT_MAX = 200;

export const UNDERPIN_FIELDS = [
  "penalty_percent",
  "reason",
  "approved_by",
  "approval_reference",
] as const;
export type UnderpinField = (typeof UNDERPIN_FIELDS)[number];

export const UNDERPIN_LABELS: Record<UnderpinField, string> = {
  penalty_percent: "Penalty (%)",
  reason: "Reason",
  approved_by: "Approved by",
  approval_reference: "Approval reference",
};

export const underpinSchema = apiSchema<components["schemas"]["UnderpinIn"]>()(
  z.object({
    penalty_percent: requiredNumber(),
    reason: requiredText(REASON_MAX),
    approved_by: requiredText(UNDERPIN_TEXT_MAX),
    approval_reference: requiredText(UNDERPIN_TEXT_MAX),
  }),
);
