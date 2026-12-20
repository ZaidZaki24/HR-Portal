"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { apiClient } from "@/lib/api/server";
import {
  bodyFrom,
  formFailure,
  formSuccess,
  formUnreachable,
  problemToFormErrors,
  readValues,
  type FormState,
} from "@/lib/forms";
import { readForm } from "@/lib/settings";
import {
  contentFromForm,
  editorField,
  sentRowIndexes,
  type RuleKind,
} from "@/lib/reward-rules";

/**
 * Reward rules (plan R3-1A). Who may do what (Rewards changes the rules and
 * records approvals; the CPO approves; R-03, A-155) and every rule about the
 * values are the backend's; these send the answers with an Idempotency-Key
 * (T-14) and turn a refusal into messages. On success the page is
 * refreshed, so it shows what the backend now holds.
 */

export type PlanFormState = FormState<Record<string, string>>;
export type ActionResult = { ok: boolean; message: string; details?: string[] };

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

const UNREACHABLE: ActionResult = {
  ok: false,
  message: "The service is not responding. Try again in a few minutes.",
};

function refusal(error: unknown): ActionResult {
  const { message, fieldErrors } = problemToFormErrors(error);
  return { ok: false, message, details: Object.values(fieldErrors).flat() };
}

const START_FIELDS = ["plan_year", "copy_from"] as const;

/** Rewards starts a plan year in draft, optionally from another year's rules. */
export async function startPlanYear(
  previous: PlanFormState,
  formData: FormData,
): Promise<PlanFormState> {
  const values = readValues(formData, START_FIELDS);
  let year: number | null = null;
  try {
    const api = await apiClient();
    const typed = bodyFrom(values);
    const { data, error } = await api.POST("/api/v1/reward/plan-years", {
      params: { header: key() },
      // Sent as typed; the backend reads the years and checks them.
      body: typed as unknown as { plan_year: number; copy_from?: number },
    });
    if (!data) return formFailure(previous, values, error);
    year = data.plan_year;
  } catch {
    return formUnreachable(previous, values);
  }
  redirect(`/reward-rules/${year}`);
}

export type RuleTarget = {
  year: number;
  kind: RuleKind;
  /** The version in force when the editor opened; a stale one is refused (412). */
  etag: string;
};

/** How many rows each list of the editor had (a hidden field it keeps). */
function rowCounts(formData: FormData): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(
      String(formData.get("row_counts") ?? "{}"),
    );
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, number] =>
          Number.isInteger(entry[1]) &&
          (entry[1] as number) >= 0 &&
          (entry[1] as number) <= 500,
      ),
    );
  } catch {
    return {};
  }
}

/** A new version of one rule, with a reason (Rewards; draft years only). */
export async function changeRule(
  target: RuleTarget,
  previous: PlanFormState,
  formData: FormData,
): Promise<PlanFormState> {
  const read = readForm(formData);
  const values: Record<string, string> = {};
  const counts = rowCounts(formData);
  const content = contentFromForm(target.kind, read, counts);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/reward/plan-years/{year}/rules/{kind}",
      {
        params: {
          path: { year: target.year, kind: target.kind },
          header: { ...key(), "if-match": target.etag },
        },
        body: { content, reason: read.get("reason") },
      },
    );
    if (data) {
      refresh();
      return formSuccess(
        previous,
        values,
        `Saved as version ${data.version_no}.`,
      );
    }
    const failed = formFailure(previous, values, error);
    // Each cell's message beside the cell it is about.
    const sent = sentRowIndexes(target.kind, read, counts);
    const fieldErrors: Record<string, string[]> = {};
    for (const [field, messages] of Object.entries(failed.fieldErrors)) {
      (fieldErrors[editorField(target.kind, field, sent)] ??= []).push(
        ...messages,
      );
    }
    return { ...failed, fieldErrors };
  } catch {
    return formUnreachable(previous, values);
  }
}

const APPROVAL_FIELDS = ["item", "body", "reference", "approved_on"] as const;

/** Rewards records who approved an item, as written (R-03). */
export async function recordApproval(
  year: number,
  previous: PlanFormState,
  formData: FormData,
): Promise<PlanFormState> {
  const values = readValues(formData, APPROVAL_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/reward/plan-years/{year}/approvals",
      {
        params: { path: { year }, header: key() },
        body: bodyFrom(values) as never,
      },
    );
    if (data) {
      refresh();
      return formSuccess(previous, values, "Approval recorded.");
    }
    return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO approves the year (R-03): its rules are then frozen. */
export async function approvePlanYear(year: number): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/reward/plan-years/{year}/approve",
      { params: { path: { year }, header: key() } },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: `Plan year ${year} is approved.` };
  } catch {
    return UNREACHABLE;
  }
}

/** Rewards reopens an approved year with a reason (A-156). */
export async function reopenPlanYear(
  year: number,
  previous: PlanFormState,
  formData: FormData,
): Promise<PlanFormState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/reward/plan-years/{year}/reopen",
      {
        params: { path: { year }, header: key() },
        body: { reason: values.reason },
      },
    );
    if (data) {
      refresh();
      return formSuccess(
        previous,
        values,
        "Reopened: back in draft. The approvals are needed again.",
      );
    }
    return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
}
