"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { apiClient } from "@/lib/api/server";
import {
  OPENS,
  optionalBody,
  REQUEST_FIELDS,
  type RequestValues,
} from "@/lib/break-glass";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";

/**
 * Oversight changes (plan 3C). The backend decides who may ask for, answer
 * or end break-glass access and checks every rule (the longest allowed, one
 * open request per person); these send the answers with an Idempotency-Key
 * (T-14) and turn a refusal into messages.
 */

export type RequestState = FormState<RequestValues>;
export type ApproveState = FormState<{ ends_on: string; reason: string }>;
export type ReasonState = FormState<{ reason: string }>;
export type CheckState = FormState<Record<string, never>>;

function key() {
  return { "idempotency-key": crypto.randomUUID() };
}

export async function requestBreakGlass(
  previous: RequestState,
  formData: FormData,
): Promise<RequestState> {
  const opens = formData
    .getAll("opens")
    .filter((v): v is (typeof OPENS)[number] =>
      (OPENS as readonly unknown[]).includes(v),
    );
  const values = {
    ...readValues(formData, REQUEST_FIELDS),
    opens: opens.join(","),
  };
  let id: string | undefined;
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/break-glass", {
      params: { header: key() },
      body: {
        subject_person_ref: values.subject_person_ref,
        opens,
        ends_on: values.ends_on,
        reason: values.reason,
      },
    });
    if (!data) return formFailure(previous, values, error);
    id = data.id;
  } catch {
    return formUnreachable(previous, values);
  }
  redirect(`/oversight/break-glass/${id}`);
}

export async function approveBreakGlass(
  grantId: string,
  previous: ApproveState,
  formData: FormData,
): Promise<ApproveState> {
  const values = readValues(formData, ["ends_on", "reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/break-glass/{grant_id}/approve",
      {
        params: { path: { grant_id: grantId }, header: key() },
        body: optionalBody(values),
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Approved.");
  } catch {
    return formUnreachable(previous, values);
  }
}

export async function declineBreakGlass(
  grantId: string,
  previous: ReasonState,
  formData: FormData,
): Promise<ReasonState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/break-glass/{grant_id}/decline",
      {
        params: { path: { grant_id: grantId }, header: key() },
        body: { reason: values.reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Declined.");
  } catch {
    return formUnreachable(previous, values);
  }
}

export async function endBreakGlass(
  grantId: string,
  previous: ReasonState,
  formData: FormData,
): Promise<ReasonState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/break-glass/{grant_id}/end",
      {
        params: { path: { grant_id: grantId }, header: key() },
        body: optionalBody(values),
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Access ended.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Development only: run the daily audit-chain check now. */
export async function runAuditCheck(previous: CheckState): Promise<CheckState> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/dev/audit-check", {
      params: { header: key() },
    });
    if (!data) return formFailure(previous, {}, error);
    refresh();
    return formSuccess(previous, {}, "Checked.");
  } catch {
    return formUnreachable(previous, {});
  }
}
