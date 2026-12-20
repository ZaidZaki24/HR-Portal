import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { formatDay, formatMoney, formatPercent } from "./format";
import {
  apiSchema,
  optionalNumber,
  optionalText,
  requiredChoice,
  requiredText,
} from "./form-rules";

/**
 * The bonus (plan R3-3A; plain BRD section 9; A-201 to A-212). Who is in
 * it, every figure, which run a person may see and what keeps a result from
 * release are the backend's: these screens show what the API returns
 * (`sees_runs`, `can_*`), and the forms check fixed rules only. Salaries,
 * scores and money arrive worked out; nothing here calculates with them.
 */

export type BonusOverview = components["schemas"]["BonusOverview"];
export type BonusRow = components["schemas"]["BonusRowOut"];
export type BonusPerson = components["schemas"]["BonusPersonOut"];
export type BonusRun = components["schemas"]["BonusRunOut"];
export type BonusSnapshot = components["schemas"]["BonusSnapshotOut"];
export type BonusSegment = components["schemas"]["BonusSegmentOut"];
export type BonusStep = components["schemas"]["BonusStepOut"];
export type BonusChange = components["schemas"]["BonusChangeOut"];
type ExceptionBody = components["schemas"]["BonusExceptionIn"];
type LeaverBody = components["schemas"]["BonusLeaverIn"];
type TargetBody = components["schemas"]["BonusTargetIn"];
// Plan R3-3C (A-247 to A-249): the People Committee's approval, restatements,
// the CPO's decisions on overpaid amounts and the letter.
export type BonusApproval = components["schemas"]["BonusApprovalOut"];
export type BonusTotals = components["schemas"]["BonusTotalsOut"];
export type BonusDecision = components["schemas"]["BonusDecisionOut"];
export type BonusOverpaid = components["schemas"]["BonusOverpaidOut"];
export type BonusLetter = components["schemas"]["BonusLetterOut"];
type DecisionBody = components["schemas"]["BonusDecisionIn"];
type RecoveryBody = components["schemas"]["BonusRecoveryIn"];
type AcknowledgementBody = components["schemas"]["BonusAcknowledgementIn"];

export type BonusStatus = BonusRow["status"];
export type RunMode = BonusRun["mode"];

export const REASON_MAX = 1000;

const STATUS_LABELS: Record<BonusStatus, string> = {
  eligible: "In the bonus",
  not_eligible: "Not in the bonus",
  waiting: "Waiting for the HRBP",
  calculated: "Calculated",
  stopped: "Not calculated",
};

/** A person's place in the bonus as text, never colour alone. */
export function statusLabel(status: BonusStatus): string {
  return STATUS_LABELS[status];
}

const MODE_LABELS: Record<RunMode, string> = {
  final: "Final",
  what_if: "What-if",
  restatement: "Restatement",
};

/** "Final run 2", "What-if run 1" or "Restatement run 3". */
export function runLabel(run: Pick<BonusRun, "mode" | "run_no">): string {
  return `${MODE_LABELS[run.mode]} run ${run.run_no}`;
}

/** A difference the API worked out, in words: "PKR 2,500 more", "No change". */
export function differenceText(
  minor: number | null | undefined,
  currency: string | null | undefined,
): string {
  if (minor === null || minor === undefined || !currency) return "";
  if (minor === 0) return "No change";
  return `${formatMoney(Math.abs(minor), currency)} ${minor > 0 ? "more" : "less"}`;
}

/** "PKR 12,000,000 to 24 people", and a restatement's net difference. */
export function totalsText(totals: BonusTotals): string {
  const paid = `${formatMoney(totals.payout_minor, totals.currency)} to ${peopleText(totals.people)}`;
  if (totals.difference_minor === null) return paid;
  const moved = [
    totals.up ? `${totals.up} up` : "",
    totals.down ? `${totals.down} down` : "",
  ].filter(Boolean);
  const net = differenceText(totals.difference_minor, totals.currency);
  return `${paid}; ${net === "No change" ? "no change overall" : `${net} overall`}${moved.length ? ` (${moved.join(", ")})` : ""}`;
}

/** "24 calculated, 1 not calculated, over snapshot 3." */
export function runCounts(run: BonusRun): string {
  return `${run.calculated} calculated, ${run.stopped} not calculated, over snapshot ${run.snapshot_no}.`;
}

/** "1 person", "25 people". */
export function peopleText(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

/** "Snapshot 3: 25 people, 22 in the bonus, 1 waiting for the HRBP." */
export function snapshotText(snapshot: BonusSnapshot): string {
  const waiting = snapshot.waiting
    ? `, ${snapshot.waiting} waiting for the HRBP`
    : "";
  return `Snapshot ${snapshot.snapshot_no}: ${peopleText(snapshot.people)}, ${snapshot.eligible} in the bonus${waiting}.`;
}

/** "2.87 salaries", "1 salary" (the engine sends 1.00 as "1"); empty for none. */
export function salariesText(salaries: string | null | undefined): string {
  if (!salaries) return "";
  return Number(salaries) === 1 ? `${salaries} salary` : `${salaries} salaries`;
}

const TIER_LABELS: Record<string, string> = {
  PRES: "CXO / President",
  CFO: "CFO",
  ELT: "Rest of the ELT",
  ENTITY_ELT: "Unit leadership team",
  L5: "L5",
  L4: "L4",
  L1_3: "L1–L3",
};

/** A tier in the words of section 9; an unknown code as sent. */
export function tierLabel(code: string | null | undefined): string {
  if (!code) return "No tier";
  return TIER_LABELS[code] ?? code;
}

const PART_LABELS: Record<string, string> = {
  JW: "JazzWorld",
  SBU: "Unit",
  FUNCTION: "Function",
  VEON_HQ: "VEON Group",
  INDIVIDUAL: "Individual",
};

export function partLabel(component: string): string {
  return PART_LABELS[component] ?? component;
}

/** "Unit 50% at 91.3%, Individual 50% at 100%": weights and scores as sent. */
export function partsText(step: BonusStep): string {
  return step.parts
    .map(
      (p) =>
        `${partLabel(p.component)} ${formatPercent(p.weight)} at ${formatPercent(p.score)}`,
    )
    .join(", ");
}

/** How a segment's salaries were reached, in the API's figures. */
export function stepText(step: BonusStep): string {
  if (step.basis === "u_nothing") return "U: no bonus.";
  if (step.basis === "ni_flat") {
    return `NI: a flat ${salariesText(step.ni_salaries)} for the year.`;
  }
  const target =
    step.target_from === "person"
      ? `their own target, ${salariesText(step.target_salaries)}`
      : `the tier's target, ${salariesText(step.target_salaries)}`;
  return `${target}, at ${formatPercent(step.achievement)} achievement.`;
}

/** "1 Jan 2026 to 31 Mar 2026, 90 of 365 days". */
export function stepDays(step: BonusStep): string {
  return `${formatDay(step.starts_on)} to ${formatDay(step.ends_on)}, ${step.days} of ${step.days_in_year} days`;
}

/** "Days out: 26 unpaid leave, 91 on commission"; empty for none. */
export function daysOutText(segment: BonusSegment): string {
  const out = [
    segment.unpaid_leave_days
      ? `${segment.unpaid_leave_days} unpaid leave`
      : "",
    segment.commission_days ? `${segment.commission_days} on commission` : "",
  ].filter(Boolean);
  return out.length ? `Days out: ${out.join(", ")}` : "";
}

const LEAVER_KIND_LABELS: Record<LeaverKind, string> = {
  good_leaver: "Good leaver",
  resigned: "Resigned",
};

const EFFECT_LABELS: Record<ExceptionBody["effect"], string> = {
  include: "Brought in",
  exclude: "Left out",
  none: "Back to the rules",
};

/** One change in the person's history, in words: "Left out", "Own target 45%". */
export function changeText(change: BonusChange): string {
  if (change.what === "exception") {
    return EFFECT_LABELS[change.value as ExceptionBody["effect"]] ?? "";
  }
  if (change.what === "leaver") {
    return LEAVER_KIND_LABELS[change.value as LeaverKind] ?? "";
  }
  return change.value === null
    ? "Back to the tier's target"
    : `Own target ${formatPercent(change.value)} of annual base`;
}

/** Which year and run the page shows, as links carry them. */
export function bonusHref(
  year: number,
  options: { person?: string; run?: number } = {},
): string {
  const query = new URLSearchParams({ tab: "bonus", year: String(year) });
  if (options.run) query.set("run", String(options.run));
  if (options.person) query.set("person", options.person);
  return `/pay?${query.toString()}`;
}

// ---- forms ----------------------------------------------------------------

export const EFFECTS = ["include", "exclude", "none"] as const;
export const EFFECT_CHOICE_LABELS: Record<(typeof EFFECTS)[number], string> = {
  include: "Bring them into the bonus",
  exclude: "Leave them out of the bonus",
  none: "Undo: follow the rules again",
};
export const EXCEPTION_FIELDS = ["effect", "reason"] as const;
export type ExceptionValues = Record<(typeof EXCEPTION_FIELDS)[number], string>;
export const EXCEPTION_LABELS: Record<keyof ExceptionValues, string> = {
  effect: "Exception",
  reason: "Reason",
};
export const exceptionSchema = apiSchema<ExceptionBody>()(
  z.object({
    effect: requiredChoice(EFFECTS),
    reason: requiredText(REASON_MAX),
  }),
);

export const LEAVER_KINDS = ["good_leaver", "resigned"] as const;
export type LeaverKind = (typeof LEAVER_KINDS)[number];
export const LEAVER_CHOICE_LABELS: Record<LeaverKind, string> = {
  good_leaver: "Good leaver: paid pro rata",
  resigned: "Resigned before payout: nothing",
};
export const LEAVER_FIELDS = ["kind", "reason"] as const;
export type LeaverValues = Record<(typeof LEAVER_FIELDS)[number], string>;
export const LEAVER_LABELS: Record<keyof LeaverValues, string> = {
  kind: "Leaver",
  reason: "Reason",
};
export const leaverSchema = apiSchema<LeaverBody>()(
  z.object({
    kind: requiredChoice(LEAVER_KINDS),
    reason: requiredText(REASON_MAX),
  }),
);

export const TARGET_FIELDS = ["target_percent", "reason"] as const;
export type TargetValues = Record<(typeof TARGET_FIELDS)[number], string>;
export const TARGET_LABELS: Record<keyof TargetValues, string> = {
  target_percent: "Own target (% of annual base)",
  reason: "Reason",
};
export const targetSchema = apiSchema<TargetBody>()(
  z.object({
    target_percent: optionalNumber(),
    reason: requiredText(REASON_MAX),
  }),
);

// Plan R3-3C: the People Committee's decision, the CPO's decision on an
// overpaid amount, and the person's acknowledgement of their letter.

export const DECISIONS = ["approved", "rejected"] as const;
export const DECISION_CHOICE_LABELS: Record<
  (typeof DECISIONS)[number],
  string
> = {
  approved: "Approve: this run is the one paid",
  rejected: "Reject: Rewards runs it again",
};
export const DECISION_FIELDS = ["decision", "reason"] as const;
export type DecisionValues = Record<(typeof DECISION_FIELDS)[number], string>;
export const DECISION_LABELS: Record<keyof DecisionValues, string> = {
  decision: "Decision",
  reason: "Reason or minute reference",
};
export const decisionSchema = apiSchema<DecisionBody>()(
  z.object({
    decision: requiredChoice(DECISIONS),
    reason: requiredText(REASON_MAX),
  }),
);

export const RECOVERIES = ["recover", "waive"] as const;
export const RECOVERY_CHOICE_LABELS: Record<
  (typeof RECOVERIES)[number],
  string
> = {
  recover: "Recover the overpaid amount",
  waive: "Do not recover it",
};
export const RECOVERY_FIELDS = ["decision", "reason"] as const;
export type RecoveryValues = Record<(typeof RECOVERY_FIELDS)[number], string>;
export const RECOVERY_LABELS: Record<keyof RecoveryValues, string> = {
  decision: "Decision",
  reason: "Reason",
};
export const recoverySchema = apiSchema<RecoveryBody>()(
  z.object({
    decision: requiredChoice(RECOVERIES),
    reason: requiredText(REASON_MAX),
  }),
);

export const ACKNOWLEDGEMENT_FIELDS = ["response"] as const;
export type AcknowledgementValues = Record<
  (typeof ACKNOWLEDGEMENT_FIELDS)[number],
  string
>;
export const ACKNOWLEDGEMENT_LABELS: Record<
  keyof AcknowledgementValues,
  string
> = { response: "Your response" };
export const acknowledgementSchema = apiSchema<AcknowledgementBody>()(
  z.object({ response: optionalText(REASON_MAX) }),
);
