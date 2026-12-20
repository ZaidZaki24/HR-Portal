import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { requiredText } from "./form-rules";
import { formatDay } from "./format";

/**
 * Pay > Disputes (plan R3-5B, second half; plain BRD section 13; owner's
 * answers A-282, A-283, A-288 to A-291). A person disputes one element of
 * their released letters; Rewards checks the inputs; the HRBP covering the
 * person decides; the person may take it to the CPO, whose decision is final.
 * Which moves each person may make, every deadline and whether a dispute
 * holds a payroll line are the backend's: this only words them.
 */

export type PayDispute = components["schemas"]["PayDisputeOut"];
export type PayDisputeMine = components["schemas"]["PayDisputeMineOut"];
export type PayDisputeElement = PayDispute["element"];
export type PayDisputeOutcome = NonNullable<PayDispute["outcome"]>;

export const REASON_MAX = 2000;

export const ELEMENT_LABELS: Record<PayDisputeElement, string> = {
  bonus: "Bonus",
  merit: "Merit increase",
  promotion: "Promotion increase",
};

export const STATUS_LABELS: Record<PayDispute["status"], string> = {
  raised: "Waiting for Rewards' check",
  checked: "Waiting for the HRBP's decision",
  decided: "Decided by the HRBP",
  escalated: "With the CPO",
  closed: "Closed by the CPO",
};

export const OUTCOME_LABELS: Record<PayDisputeOutcome, string> = {
  stands: "The figure stands",
  recalculated: "The figure is recalculated",
};

/** Where a dispute stands, in one line, from the API's fields. */
export function standing(dispute: PayDispute): string {
  if (dispute.final === "recalculated" && dispute.is_open) {
    return "Recalculated: waiting for Rewards' correction";
  }
  if (dispute.final) return `${OUTCOME_LABELS[dispute.final]} (final)`;
  return STATUS_LABELS[dispute.status];
}

/** What the open dispute does to pay, from `is_open` (A-283). */
export function holdText(dispute: PayDispute): string | null {
  if (!dispute.is_open) return null;
  return `The ${ELEMENT_LABELS[dispute.element].toLowerCase()} line stays out of the payroll file until this ends. The letter still shows.`;
}

/** The deadline to dispute, in words; null when it has passed. */
export function deadlineText(mine: PayDisputeMine): string | null {
  if (!mine.dispute_by || mine.can_dispute.length === 0) return null;
  return `You may dispute until ${formatDay(mine.dispute_by)} (${mine.dispute_days} working days after the pay release date).`;
}

export const RAISE_LABELS = {
  element: "What you dispute",
  reason: "Why",
} as const;
export type RaiseValues = Record<keyof typeof RAISE_LABELS, string>;
export const raiseSchema = z.object({
  element: requiredText(16),
  reason: requiredText(REASON_MAX),
});

export const ESCALATE_LABELS = {
  reason: "Why you take it to the CPO",
} as const;
export type EscalateValues = Record<keyof typeof ESCALATE_LABELS, string>;
export const escalateSchema = z.object({ reason: requiredText(REASON_MAX) });

export const CHECK_LABELS = { note: "What you found" } as const;
export type CheckValues = Record<keyof typeof CHECK_LABELS, string>;
export const checkSchema = z.object({ note: requiredText(REASON_MAX) });

export const DECISION_LABELS = {
  outcome: "Decision",
  reason: "Reason",
} as const;
export type DecisionValues = Record<keyof typeof DECISION_LABELS, string>;
export const decisionSchema = z.object({
  outcome: requiredText(16),
  reason: requiredText(REASON_MAX),
});

export const OUTCOME_CHOICES = (
  Object.keys(OUTCOME_LABELS) as PayDisputeOutcome[]
).map((value) => ({ value, label: OUTCOME_LABELS[value] }));

export type PayCorrection = PayDispute["corrections"][number];

export const CORRECTION_STATUS_LABELS: Record<PayCorrection["status"], string> =
  {
    waiting: "Waiting for the CPO",
    approved: "Approved",
    rejected: "Rejected",
  };

/** Where a dispute was settled, in one line, from the API's fields (A-288). */
export function settledText(dispute: PayDispute): string | null {
  if (!dispute.settled_at || !dispute.settled_by) return null;
  const how =
    dispute.settled_run_no !== null
      ? `by bonus restatement ${dispute.settled_run_no}`
      : "by the CPO's approval of the correction";
  return `Settled ${how} (${dispute.settled_by.display_name}).`;
}

export const SETTLE_LABELS = {
  run_no: "Restatement number",
  note: "What was corrected",
} as const;
export type SettleValues = Record<keyof typeof SETTLE_LABELS, string>;
export const settleSchema = z.object({
  run_no: z
    .string()
    .trim()
    .regex(/^\d{1,4}$/, "Give the restatement's number."),
  note: requiredText(REASON_MAX),
});

export const CORRECTION_LABELS = {
  reason: "What was fixed in the records",
  promotion_grade: "Corrected new grade",
  promotion_percent: "Corrected promotion increase (%)",
} as const;
export type CorrectionValues = Record<keyof typeof CORRECTION_LABELS, string>;
export const correctionSchema = z.object({
  reason: requiredText(REASON_MAX),
  promotion_grade: z.string().trim().max(32),
  promotion_percent: z
    .string()
    .trim()
    .regex(/^(\d{1,3}(\.\d)?)?$/, "A percentage to one decimal."),
});

export const CORRECTION_DECISION_LABELS = {
  decision: "Decision",
  overpaid: "If anything was overpaid",
  reason: "Reason",
} as const;
export type CorrectionDecisionValues = Record<
  keyof typeof CORRECTION_DECISION_LABELS,
  string
>;
export const correctionDecisionSchema = z.object({
  decision: requiredText(16),
  overpaid: z.string(),
  reason: requiredText(REASON_MAX),
});
export const CORRECTION_DECISION_CHOICES = [
  { value: "approved", label: "Approve: this is the increase from now on" },
  { value: "rejected", label: "Reject: Rewards may correct it again" },
];
export const OVERPAID_CHOICES = [
  { value: "recover", label: "Recover it" },
  { value: "waive", label: "Waive it" },
];
