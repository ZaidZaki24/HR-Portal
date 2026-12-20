"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";
import type { components } from "@/lib/api/schema";
import {
  ACCRUAL_FIELDS,
  DECISION_FIELDS,
  quarterLabel,
  type AccrualValues,
  type DecisionValues,
} from "@/lib/bonus-pool";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";

/**
 * Bonus pool writes (plan R3-3B; A-229 to A-231). Who may record a decision
 * about what remains (the CPO) or book an accrual (Finance), and every rule of
 * each, are the backend's: these send the answers with an Idempotency-Key
 * (T-14) and turn a refusal into messages.
 */

type DecisionBody = components["schemas"]["PoolDecisionIn"];
type AccrualBody = components["schemas"]["AccrualIn"];

export type DecisionState = FormState<DecisionValues>;
export type AccrualState = FormState<AccrualValues>;

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

/** The CPO records what is to be done with what remains of a pool (A-231). */
export async function decideBonusPool(
  year: number,
  previous: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const values = readValues(formData, DECISION_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/pool/decisions",
      {
        params: { path: { plan_year: year }, header: key() },
        body: {
          currency: values.currency as DecisionBody["currency"],
          decision: values.decision,
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { currency: "", decision: "", reason: "" },
      "Recorded. It moves no money; it is the record of what was decided.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Finance books the quarter's accrual on the forecast or its own estimate (A-229, A-230). */
export async function accrueBonus(
  year: number,
  previous: AccrualState,
  formData: FormData,
): Promise<AccrualState> {
  const values = readValues(formData, ACCRUAL_FIELDS);
  const estimate = values.estimate_percent.trim();
  const reason = values.reason.trim();
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/bonus/{plan_year}/pool/accruals",
      {
        params: { path: { plan_year: year }, header: key() },
        body: {
          quarter: Number(values.quarter),
          source: values.source as AccrualBody["source"],
          estimate_percent: estimate === "" ? null : estimate,
          reason: reason === "" ? null : reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { quarter: "", source: "", estimate_percent: "", reason: "" },
      `${quarterLabel(data.quarter)} booked${data.version_no > 1 ? `, version ${data.version_no}` : ""}.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}
