import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { formatMoney, formatPercent } from "./format";
import { optionalText, requiredNumber, requiredText } from "./form-rules";

/**
 * Pay > Pay review: the pay review desk (plan R3-4B; plain BRD section 10;
 * UX-06 and UX-10 *; owner's answers A-254 to A-258). Rewards applies the
 * approved matrix person by person; each manager sets their people's final
 * increases within the limit and submits the sheet; the skip-level and the
 * unit CXO approve it, Rewards checks the unit, the CPO signs off the year
 * and the Group CEO the ELT. Every percentage, amount, range, budget and
 * share is the backend's, as sent: nothing here adds, scales or rounds a
 * figure. The forms check fixed rules only (required, a number, length);
 * the limit is a run-time rule, so the API says whether a number fits.
 */

export type PayReview = components["schemas"]["PayReviewOut"];
export type PayReviewSheet = components["schemas"]["PayReviewSheetOut"];
export type PayReviewSheetSummary =
  components["schemas"]["PayReviewSheetSummary"];
export type PayReviewPerson = components["schemas"]["PayReviewPerson"];
export type PayReviewBar = components["schemas"]["PayReviewBar"];
export type PayReviewBandBar = components["schemas"]["PayReviewBandBar"];
export type PayReviewUnit = components["schemas"]["PayReviewUnit"];
export type PayReviewLetter = components["schemas"]["PayReviewLetter"];
export type PayReviewPromotion = components["schemas"]["PayReviewPromotion"];
export type SignOffScope = components["schemas"]["PayReviewSignOff"]["scope"];

export const REASON_MAX = 1000;

/** The tab's address, with the sheet and the person on it to show. */
export function payReviewHref(
  year: number,
  { sheet, person }: { sheet?: string; person?: string } = {},
): string {
  const parts = [`tab=pay-review`, `year=${year}`];
  if (sheet) parts.push(`sheet=${sheet}`);
  if (sheet && person) parts.push(`person=${person}`);
  return `/pay?${parts.join("&")}`;
}

/** "PKR 1,200 of PKR 1,000": the final increases' cost against the budget. */
export function barText(bar: PayReviewBar): string {
  return `${formatMoney(bar.spend_minor, bar.currency)} of ${formatMoney(bar.budget_minor, bar.currency)}`;
}

/** The bar's state in words, never colour alone. */
export function barState(bar: PayReviewBar): string {
  return bar.over ? "Over budget" : "Within budget";
}

/**
 * How much of the track to fill: the API's share of the budget, held to the
 * track (a share over 100% fills it and says "Over budget" beside it).
 */
export function barFill(bar: PayReviewBar): number {
  const used = Number(bar.used_percent ?? 0);
  if (!Number.isFinite(used) || used < 0) return 0;
  return Math.min(used, 100);
}

/** "2.8% to 6.8%": the range the manager may set, as the API gave it. */
export function rangeText(row: {
  low_percent: string;
  high_percent: string;
}): string {
  return `${formatPercent(row.low_percent)} to ${formatPercent(row.high_percent)}`;
}

export const SCOPE_LABELS: Record<SignOffScope, string> = {
  year: "The year",
  elt: "The ELT members' increases",
};

/** "Waiting for Usman Tariq", or the step in words when nobody is named. */
export function waitingText(sheet: PayReviewSheetSummary): string {
  const names = sheet.waiting_for.map((p) => p.display_name);
  if (sheet.next === "rewards" || sheet.next === "done" || !names.length) {
    return sheet.next_words;
  }
  return `${sheet.next_words}: ${names.join(", ")}`;
}

// ---- forms ------------------------------------------------------------------

export const ADJUST_LABELS = {
  percent: "Final increase (%)",
  reason: "Reason",
} as const;
export type AdjustValues = Record<keyof typeof ADJUST_LABELS, string>;
export const adjustSchema = z.object({
  percent: requiredNumber(),
  reason: requiredText(REASON_MAX),
});

export const APPROVE_LABELS = { reason: "Comment" } as const;
export type ApproveValues = Record<keyof typeof APPROVE_LABELS, string>;
export const approveSchema = z.object({ reason: optionalText(REASON_MAX) });

export const SEND_BACK_LABELS = { reason: "Why it goes back" } as const;
export type SendBackValues = Record<keyof typeof SEND_BACK_LABELS, string>;
export const sendBackSchema = z.object({ reason: requiredText(REASON_MAX) });

export const SIGN_OFF_LABELS = { reason: "Comment" } as const;
export type SignOffValues = Record<keyof typeof SIGN_OFF_LABELS, string>;
export const signOffSchema = approveSchema;

export const PROMOTION_LABELS = {
  person_ref: "Person (employee reference)",
  new_grade: "New grade",
  increase_percent: "Promotion increase (%)",
  reason: "Reason",
} as const;
export type PromotionValues = Record<keyof typeof PROMOTION_LABELS, string>;
export const promotionSchema = z.object({
  person_ref: requiredText(64),
  new_grade: requiredText(16),
  increase_percent: requiredNumber(),
  reason: requiredText(REASON_MAX),
});

export const WITHDRAW_LABELS = { reason: "Why it is withdrawn" } as const;
export type WithdrawValues = Record<keyof typeof WITHDRAW_LABELS, string>;
export const withdrawSchema = sendBackSchema;

export const ACKNOWLEDGE_LABELS = {
  response: "Your response",
} as const;
export type AcknowledgeValues = Record<keyof typeof ACKNOWLEDGE_LABELS, string>;
export const acknowledgeSchema = z.object({
  response: optionalText(REASON_MAX),
});
