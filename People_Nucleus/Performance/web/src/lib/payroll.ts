import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { peopleText } from "./bonus";
import { formatMoney } from "./format";
import { chosenFile, optionalText, requiredText } from "./form-rules";

/**
 * Pay > Payroll: the payroll file and its reconciliation (plan R3-5A; plain
 * BRD section 9; Developer BRD 6.10 *; owner's answers A-270 to A-281).
 * Rewards makes each element's files from the approved numbers, a second
 * Rewards person checks the control totals, Rewards downloads the approved
 * file, uploads the payroll return and explains each break; the CPO closes
 * the plan year once everyone is settled. Every amount, count, total and
 * hash is the backend's, as sent: nothing here adds or rounds a figure.
 */

export type Payroll = components["schemas"]["PayrollOut"];
export type PayrollFile = components["schemas"]["PayrollFileOut"];
export type PayrollFileDetail = components["schemas"]["PayrollFileDetail"];
export type PayrollElement = components["schemas"]["PayrollElementOut"];
export type PayrollLine = components["schemas"]["PayrollLineOut"];
export type PayrollBreak = components["schemas"]["PayrollBreakOut"];
export type PayrollReturn = components["schemas"]["PayrollReturnOut"];
export type PayrollElementKind = PayrollElement["element"];

export const REASON_MAX = 1000;
/** A-120: an uploaded file's size limit, a fixed rule. */
const XLSX_MAX_BYTES = 1_000_000;

export const ELEMENT_LABELS: Record<PayrollElementKind, string> = {
  bonus: "Bonus",
  merit: "Merit increase",
  promotion: "Promotion increase",
};

export const KIND_LABELS: Record<PayrollFile["kind"], string> = {
  main: "First file",
  supplementary: "Supplementary",
  restatement: "Restatement",
};

export const STATE_LABELS: Record<PayrollFile["state"], string> = {
  waiting: "Waiting for its check",
  approved: "Approved",
  rejected: "Rejected",
};

export const BASIS_LABELS: Record<PayrollLine["basis"], string> = {
  payment: "Payment",
  top_up: "Top-up",
  recovery: "Recovery",
};

export const BREAK_LABELS: Record<PayrollBreak["kind"], string> = {
  missing: "Missing from the return",
  extra: "Not in the file",
  amount_differs: "Amount differs",
};

export const YEAR_STATUS_LABELS: Record<Payroll["status"], string> = {
  draft: "Draft",
  approved: "Approved",
  closed: "Closed",
};

/** The tab's address, with the file to show. */
export function payrollHref(year: number, file?: string): string {
  const parts = [`tab=payroll`, `year=${year}`];
  if (file) parts.push(`file=${file}`);
  return `/pay?${parts.join("&")}`;
}

/** "Bonus file 2 (PKR)". */
export function fileTitle(
  file: Pick<PayrollFile, "element" | "file_no" | "currency">,
): string {
  return `${ELEMENT_LABELS[file.element]} file ${file.file_no} (${file.currency})`;
}

/** Where the file stands against its payroll return, in words. */
export function reconciliationText(
  file: Pick<
    PayrollFile,
    "state" | "returns" | "breaks" | "unexplained" | "reconciled"
  >,
): string {
  if (file.state !== "approved") return "Not sent to payroll";
  if (file.returns === 0) return "No return yet";
  if (file.unexplained > 0) {
    return `${file.unexplained} of ${file.breaks} ${file.breaks === 1 ? "break" : "breaks"} to explain`;
  }
  if (file.breaks > 0) {
    return `Reconciled: ${file.breaks} ${file.breaks === 1 ? "break" : "breaks"} explained`;
  }
  return "Reconciled: every line matched";
}

/** "PKR 1,200 for 21 people; USD 400 for 1 person", or nothing owed. */
export function owedText(element: Pick<PayrollElement, "owed">): string {
  if (!element.owed.length) return "Nobody is owed outside a file.";
  return element.owed
    .map(
      (o) =>
        `${formatMoney(o.total_minor, o.currency)} for ${peopleText(o.people)}`,
    )
    .join("; ");
}

/** A break's two amounts, as the API gave them. */
export function breakAmounts(row: PayrollBreak, currency: string): string {
  const expected =
    row.expected_minor === null || row.expected_minor === undefined
      ? "none"
      : formatMoney(row.expected_minor, currency);
  const paid =
    row.paid_minor === null || row.paid_minor === undefined
      ? "none"
      : formatMoney(row.paid_minor, currency);
  return `In the file: ${expected}. Paid: ${paid}.`;
}

// ---- forms ----------------------------------------------------------------

export const REJECT_LABELS = { reason: "Why it is rejected" } as const;
export type RejectValues = Record<keyof typeof REJECT_LABELS, string>;
export const rejectSchema = z.object({ reason: requiredText(REASON_MAX) });

export const EXPLAIN_LABELS = { reason: "Explanation" } as const;
export type ExplainValues = Record<keyof typeof EXPLAIN_LABELS, string>;
export const explainSchema = z.object({ reason: requiredText(REASON_MAX) });

export const CLOSE_LABELS = { reason: "Comment" } as const;
export type CloseValues = Record<keyof typeof CLOSE_LABELS, string>;
export const closeSchema = z.object({ reason: optionalText(REASON_MAX) });

/** The file is the request body, not a field of one (as for pay data). */
export const RETURN_LABELS = { return_file: "Payroll return" } as const;
export type ReturnValues = Record<keyof typeof RETURN_LABELS, string>;
export const returnSchema = z.object({
  return_file: chosenFile(
    [".xlsx"],
    XLSX_MAX_BYTES,
    "Choose the payroll return (.xlsx).",
    "The file is larger than 1 MB.",
  ),
});
