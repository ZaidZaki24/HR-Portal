import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { formatDay } from "./format";
import {
  apiSchema,
  checkedValues,
  optionalDate,
  optionalText,
  requiredDate,
  requiredText,
} from "./form-rules";

/**
 * Break-glass (plan 3C; plain BRD section 12; R-08; A-19 to A-22, A-185): an
 * HRBP or Compliance asks to read one person's goals, ratings or pay until a day, the CPO
 * approves or declines, and access stops by itself. Who may do what, the
 * longest a grant may last and every other rule are the backend's: the
 * screens show `allowed_actions` and the forms check fixed rules only.
 */

export type Grant = components["schemas"]["GrantOut"];
export type GrantDetail = components["schemas"]["GrantDetail"];
export type GrantList = components["schemas"]["GrantList"];
export type GrantState = Grant["state"];
export type Candidate = components["schemas"]["BreakGlassCandidate"];
type RequestBody = components["schemas"]["GrantRequest"];
type ApprovalBody = components["schemas"]["GrantApproval"];
type DeclineBody = components["schemas"]["GrantDecline"];
type EndBody = components["schemas"]["GrantEnd"];

export const REASON_MAX = 2000;

const STATE_LABELS: Record<GrantState, string> = {
  requested: "Waiting for the CPO",
  active: "Active",
  expired: "Expired",
  declined: "Declined",
  ended: "Ended",
};

export function stateLabel(state: string): string {
  return STATE_LABELS[state as GrantState] ?? state;
}

/** "Until 12 Oct 2026" once approved; the day asked for before then. */
export function untilText(grant: Grant): string {
  if (grant.ends_on) return `Until ${formatDay(grant.ends_on)}`;
  return `Asked until ${formatDay(grant.requested_until)}`;
}

export const BREAK_GLASS_NOTICE =
  "You are viewing this under break-glass access. Every view is logged.";

// ---- forms ----------------------------------------------------------------

export const REQUEST_FIELDS = [
  "subject_person_ref",
  "opens",
  "ends_on",
  "reason",
] as const;
/** A-185: what a grant may open; the requester ticks at least one. */
export const OPENS = ["goals", "ratings", "pay"] as const;
export const OPENS_LABELS: Record<(typeof OPENS)[number], string> = {
  goals: "Goals and progress",
  ratings: "Ratings",
  pay: "Pay",
};

/** "goals and pay": what a grant opens, in words. */
export function opensText(opens: readonly string[]): string {
  const words = OPENS.filter((o) => opens.includes(o));
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
export type RequestValues = Record<(typeof REQUEST_FIELDS)[number], string>;
export const REQUEST_LABELS: Record<keyof RequestValues, string> = {
  subject_person_ref: "Person",
  opens: "What it opens",
  ends_on: "Last day of access",
  reason: "Reason",
};

export const requestSchema = apiSchema<RequestBody>()(
  z.object({
    subject_person_ref: requiredText(64),
    opens: checkedValues()
      .refine((list) => list.length > 0, {
        message: "Choose what it opens.",
      })
      .transform((list) => list as (typeof OPENS)[number][]),
    ends_on: requiredDate(),
    reason: requiredText(REASON_MAX),
  }),
);

export const APPROVE_LABELS = { ends_on: "Last day of access", reason: "Note" };
export const approveSchema = apiSchema<ApprovalBody>()(
  z.object({ ends_on: optionalDate(), reason: optionalText(REASON_MAX) }),
);

export const DECLINE_LABELS = { reason: "Why you are declining" };
export const declineSchema = apiSchema<DeclineBody>()(
  z.object({ reason: requiredText(REASON_MAX) }),
);

export const END_LABELS = { reason: "Why it is ending now" };
export const endSchema = apiSchema<EndBody>()(
  z.object({ reason: optionalText(REASON_MAX) }),
);

/** Blank optional answers are left out, so the backend applies its defaults. */
export function optionalBody(
  values: Record<string, string>,
): Record<string, string> {
  const body: Record<string, string> = {};
  for (const [field, value] of Object.entries(values)) {
    if (value.trim() !== "") body[field] = value.trim();
  }
  return body;
}
