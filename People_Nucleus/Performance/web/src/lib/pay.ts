import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { formatDay } from "./format";
import {
  apiSchema,
  requiredChoice,
  requiredDate,
  requiredText,
} from "./form-rules";

/**
 * Pay access, exports, holds and release dates (plan R3-1B; plain BRD
 * sections 4, 9 and 12; A-174 to A-188). Who sees whose pay, the
 * salary-review window, the release dates and every rule of a hold are the
 * backend's: these screens show what the API returns (`sees_*`, `can_*`,
 * `allowed_actions`), and the forms check fixed rules only.
 */

export type PayOverview = components["schemas"]["PayOverview"];
export type PayPerson = components["schemas"]["PayPersonOut"];
export type PayRecord = components["schemas"]["PayRecordOut"];
export type PayTotal = components["schemas"]["TotalOut"];
export type Hold = components["schemas"]["HoldOut"];
export type HoldCandidate = components["schemas"]["HoldCandidate"];
export type ReleaseDates = components["schemas"]["ReleaseDates"];
export type ReleaseDate = components["schemas"]["ReleaseDateOut"];
type ExportBody = components["schemas"]["ExportIn"];
type HoldBody = components["schemas"]["HoldIn"];
type LiftBody = components["schemas"]["LiftIn"];
type ReleaseBody = components["schemas"]["ReleaseDateIn"];

export const REASON_MAX = 1000;
export const CASE_MAX = 200;

export const PAY_TABS = [
  { id: "people", label: "People" },
  { id: "totals", label: "Totals" },
  { id: "holds", label: "Holds" },
  { id: "bonus", label: "Bonus" },
  { id: "salary-review", label: "Salary review" },
  { id: "pay-review", label: "Pay review" },
  { id: "payroll", label: "Payroll" },
  { id: "disputes", label: "Disputes" },
  { id: "packs", label: "Committee packs" },
] as const;
export type PayTab = (typeof PAY_TABS)[number]["id"];

/** The tabs this person may open, from the API's overview. */
export function tabsFor(overview: PayOverview): PayTab[] {
  const tabs: PayTab[] = [];
  if (overview.sees_people) tabs.push("people");
  if (overview.sees_totals) tabs.push("totals");
  if (overview.sees_holds) tabs.push("holds");
  if (overview.sees_bonus) tabs.push("bonus");
  if (overview.sees_salary_review) tabs.push("salary-review");
  if (overview.sees_pay_review) tabs.push("pay-review");
  if (overview.sees_payroll) tabs.push("payroll");
  if (overview.sees_disputes) tabs.push("disputes");
  if (overview.sees_packs) tabs.push("packs");
  return tabs;
}

/** The salary-review window in words; its state comes from the API. */
export function windowText(overview: PayOverview): string {
  const window = overview.review_window;
  if (!window) return "The salary-review window is not set.";
  const dates = `${formatDay(window.opens)} to ${formatDay(window.closes)}`;
  return overview.review_window_open
    ? `Salary-review window open: ${dates}.`
    : `Salary-review window closed (${dates}).`;
}

export const HOLD_TYPES = ["compliance", "disciplinary", "other"] as const;
export const HOLD_APPLIES = ["bonus", "increment", "both"] as const;
export const HOLD_TYPE_LABELS: Record<Hold["hold_type"], string> = {
  compliance: "Compliance",
  disciplinary: "Disciplinary",
  other: "Other",
};
export const APPLIES_LABELS: Record<Hold["applies_to"], string> = {
  bonus: "Bonus",
  increment: "Increment",
  both: "Bonus and increment",
};
const HOLD_STATE_LABELS: Record<Hold["status"], string> = {
  raised: "On hold",
  lifted: "Lifted",
};

/** A hold's state as text, never colour alone. */
export function holdStateLabel(hold: Hold): string {
  return HOLD_STATE_LABELS[hold.status];
}

export const RELEASE_KINDS = ["ratings", "pay"] as const;
export const RELEASE_KIND_LABELS: Record<ReleaseDate["kind"], string> = {
  ratings: "Ratings",
  pay: "Pay",
};

/** "15 Mar 2027, released" or "15 Mar 2027" or "Not set". */
export function releaseText(
  row: ReleaseDate | null | undefined,
  released: boolean,
): string {
  if (!row) return "Not set";
  return released
    ? `${formatDay(row.release_on)}, released`
    : formatDay(row.release_on);
}

/** "2 segments" for the list; the detail shows each one. */
export function segmentsText(count: number): string {
  return count === 1 ? "1 segment" : `${count} segments`;
}

// ---- forms ----------------------------------------------------------------

export const exportSchema = apiSchema<ExportBody>()(
  z.object({ reason: requiredText(REASON_MAX) }),
);
export const EXPORT_LABELS = { reason: "Why you are exporting" } as const;

export const HOLD_FIELDS = [
  "person_ref",
  "hold_type",
  "applies_to",
  "case_reference",
  "reason",
] as const;
export type HoldValues = Record<(typeof HOLD_FIELDS)[number], string>;
export const HOLD_LABELS: Record<keyof HoldValues, string> = {
  person_ref: "Person",
  hold_type: "Type of case",
  applies_to: "What it holds",
  case_reference: "Case reference",
  reason: "Reason",
};
export const holdSchema = apiSchema<HoldBody>()(
  z.object({
    person_ref: requiredText(64),
    hold_type: requiredChoice(HOLD_TYPES),
    applies_to: requiredChoice(HOLD_APPLIES),
    case_reference: requiredText(CASE_MAX),
    reason: requiredText(REASON_MAX),
  }),
);

export const liftSchema = apiSchema<LiftBody>()(
  z.object({ reason: requiredText(REASON_MAX) }),
);
export const LIFT_LABELS = { reason: "Why it is lifted" } as const;

export const RELEASE_FIELDS = ["kind", "release_on", "reason"] as const;
export type ReleaseValues = Record<(typeof RELEASE_FIELDS)[number], string>;
export const RELEASE_LABELS: Record<keyof ReleaseValues, string> = {
  kind: "Which release",
  release_on: "Release date",
  reason: "Reason",
};
export const releaseSchema = apiSchema<ReleaseBody>()(
  z.object({
    kind: requiredChoice(RELEASE_KINDS),
    release_on: requiredDate(),
    reason: requiredText(REASON_MAX),
  }),
);
