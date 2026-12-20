import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { peopleText } from "./bonus";
import { formatMoney, formatPercent } from "./format";
import {
  apiSchema,
  optionalNumber,
  optionalText,
  requiredChoice,
  requiredText,
} from "./form-rules";

/**
 * The bonus pool (plan R3-3B; plain BRD section 9; A-228 to A-231). The pool a
 * run draws from, what remains of it, the projection and the quarterly
 * accrual are the backend's figures in integer minor units: nothing here adds,
 * multiplies or rounds them. These helpers only put them in words, and the
 * forms check fixed rules only (required, format, length, choices).
 */

export type PoolOverview = components["schemas"]["PoolOut"];
export type PoolCurrency = components["schemas"]["PoolCurrencyOut"];
export type PoolDecision = components["schemas"]["PoolDecisionOut"];
export type PoolProjection = components["schemas"]["ProjectionOut"];
export type ProjectedPool = components["schemas"]["ProjectedPoolOut"];
export type AccrualsOverview = components["schemas"]["AccrualsOut"];
export type Accrual = components["schemas"]["AccrualOut"];
export type AccrualAmount = components["schemas"]["AccrualAmountOut"];
type DecisionBody = components["schemas"]["PoolDecisionIn"];
type AccrualBody = components["schemas"]["AccrualIn"];

export const REASON_MAX = 1000;

/** A score as the engine sent it, or "None yet" (no score, no funded pool). */
export function scoreText(percent: string | null | undefined): string {
  return percent ? formatPercent(percent) : "None yet";
}

/** An amount in its currency, or "None yet" where the API sent none. */
export function moneyOrNone(
  minor: number | null | undefined,
  currency: string,
): string {
  return minor === null || minor === undefined
    ? "None yet"
    : formatMoney(minor, currency);
}

/**
 * What remains of a pool, as a labelled pair so the sign is a word and not a
 * colour: "Remaining" for zero or more, "Overspent by" for less than zero.
 */
export function remainingLine(pool: PoolCurrency): {
  label: string;
  value: string;
} {
  if (pool.remaining_minor === null) {
    return { label: "Remaining", value: "None yet" };
  }
  if (pool.remaining_minor < 0) {
    return {
      label: "Overspent by",
      value: formatMoney(-pool.remaining_minor, pool.currency),
    };
  }
  return {
    label: "Remaining",
    value: formatMoney(pool.remaining_minor, pool.currency),
  };
}

/** "24 people", with the ones whose tier lists no target named apart. */
export function poolPeopleText(pool: PoolCurrency | ProjectedPool): string {
  const base = peopleText(pool.people);
  return pool.without_target
    ? `${base}, ${pool.without_target} without a target`
    : base;
}

/** Whether a currency still has something the CPO may decide about. */
export function hasRemainder(pool: PoolCurrency): boolean {
  return pool.remaining_minor !== null && pool.remaining_minor !== 0;
}

/** "Hold it for mid-year" with who and when are shown by the screen. */
export function decisionAbout(decision: PoolDecision): string {
  return `${decision.currency}: ${decision.decision}`;
}

/** What the projection is funded at, in words. */
export function projectionBasisText(projection: PoolProjection): string {
  if (projection.basis === "locked") {
    return `At the locked JazzWorld score of ${scoreText(projection.likely)}.`;
  }
  if (projection.basis === "forecast") {
    return `At the Forecast Agent's likely score of ${scoreText(projection.likely)} from ${projection.as_of_label}, within a range of ${scoreText(projection.low)} to ${scoreText(projection.high)}.`;
  }
  return projection.message ?? "There is no score to project at yet.";
}

const QUARTER_ENDS = [
  "31 March",
  "30 June",
  "30 September",
  "31 December",
] as const;

/** "Quarter 2 (to 30 June)". */
export function quarterLabel(quarter: number): string {
  const end = QUARTER_ENDS[quarter - 1];
  return end ? `Quarter ${quarter} (to ${end})` : `Quarter ${quarter}`;
}

/** Where an accrual's score came from, with its month or its reason. */
export function sourceText(accrual: Accrual): string {
  const score = scoreText(accrual.score_percent);
  if (accrual.source === "forecast") {
    const from = accrual.forecast_month_label
      ? ` from ${accrual.forecast_month_label}`
      : "";
    return `The Forecast Agent's likely score, ${score}${from}`;
  }
  return `Finance's estimate, ${score}`;
}

/** "Version 2" for a quarter done again; empty for the first. */
export function versionText(accrual: Accrual): string {
  return accrual.version_no > 1 ? `Version ${accrual.version_no}` : "";
}

/** The accrual's movement against the one before, one line each, in the API's figures. */
export function movementLines(amount: AccrualAmount): string[] {
  return (amount.movement ?? []).map(
    (m) => `${m.words}: ${formatMoney(m.minor, amount.currency)}`,
  );
}

// ---- forms ----------------------------------------------------------------

export const CURRENCIES = ["PKR", "USD"] as const;
export const DECISION_FIELDS = ["currency", "decision", "reason"] as const;
export type DecisionValues = Record<(typeof DECISION_FIELDS)[number], string>;
export const DECISION_LABELS: Record<keyof DecisionValues, string> = {
  currency: "Pool",
  decision: "What is decided",
  reason: "Reason",
};
export const decisionSchema = apiSchema<DecisionBody>()(
  z.object({
    currency: requiredChoice(CURRENCIES),
    decision: requiredText(REASON_MAX),
    reason: requiredText(REASON_MAX),
  }),
);

export const QUARTERS = ["1", "2", "3", "4"] as const;
export const QUARTER_CHOICES = QUARTERS.map((value) => ({
  value,
  label: quarterLabel(Number(value)),
}));

export const SOURCES = ["forecast", "estimate"] as const;
export const SOURCE_CHOICE_LABELS: Record<(typeof SOURCES)[number], string> = {
  forecast: "The Forecast Agent's likely score",
  estimate: "My own estimate",
};
export const ACCRUAL_FIELDS = [
  "quarter",
  "source",
  "estimate_percent",
  "reason",
] as const;
export type AccrualValues = Record<(typeof ACCRUAL_FIELDS)[number], string>;
export const ACCRUAL_LABELS: Record<keyof AccrualValues, string> = {
  quarter: "Quarter",
  source: "Book on",
  estimate_percent: "Your estimate (% of target)",
  reason: "Reason for your estimate",
};
export const accrualSchema = apiSchema<AccrualBody>()(
  z.object({
    quarter: requiredChoice(QUARTERS).transform(Number),
    source: requiredChoice(SOURCES),
    estimate_percent: optionalNumber(),
    reason: optionalText(REASON_MAX),
  }),
);
