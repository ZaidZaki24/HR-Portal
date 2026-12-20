"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";
import type {
  CheckValues,
  CorrectionDecisionValues,
  CorrectionValues,
  DecisionValues,
  EscalateValues,
  PayDisputeElement,
  PayDisputeOutcome,
  RaiseValues,
  SettleValues,
} from "@/lib/pay-disputes";

/**
 * Pay dispute writes (plan R3-5B, second half; A-282, A-291). Who may raise,
 * check, decide or escalate, the deadlines and the order of the steps are the
 * backend's: these send the answers with an Idempotency-Key (T-14) and turn a
 * refusal into messages. Every step carries its reason.
 */

export type RaiseState = FormState<RaiseValues>;
export type EscalateState = FormState<EscalateValues>;
export type CheckState = FormState<CheckValues>;
export type DecisionState = FormState<DecisionValues>;

type Case = { year: number; person: string; element: PayDisputeElement };

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

/** The person disputes one element of their released letters (A-290). */
export async function raisePayDispute(
  year: number,
  previous: RaiseState,
  formData: FormData,
): Promise<RaiseState> {
  const values = readValues(formData, ["element", "reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/disputes/{plan_year}/mine",
      {
        params: { path: { plan_year: year }, header: key() },
        body: {
          element: values.element as PayDisputeElement,
          reason: values.reason.trim(),
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { element: "", reason: "" },
      "Disputed. Rewards checks the calculation's inputs first, then the HRBP decides with you.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The person takes the HRBP's decision to the CPO (A-282). */
export async function escalatePayDispute(
  target: { year: number; element: PayDisputeElement },
  previous: EscalateState,
  formData: FormData,
): Promise<EscalateState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/disputes/{plan_year}/mine/{element}/escalate",
      {
        params: {
          path: { plan_year: target.year, element: target.element },
          header: key(),
        },
        body: { reason: values.reason.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "" },
      "Taken to the CPO. Their decision is final.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Rewards records what it found checking the inputs (A-282). */
export async function checkPayDispute(
  target: Case,
  previous: CheckState,
  formData: FormData,
): Promise<CheckState> {
  const values = readValues(formData, ["note"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/disputes/{plan_year}/people/{person_ref}/{element}/check",
      {
        params: {
          path: {
            plan_year: target.year,
            person_ref: target.person,
            element: target.element,
          },
          header: key(),
        },
        body: { note: values.note.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { note: "" },
      "Checked. The HRBP has been told to decide.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The HRBP's decision, or the CPO's on an escalation (A-282). */
export async function decidePayDispute(
  target: Case & { final: boolean },
  previous: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const values = readValues(formData, ["outcome", "reason"] as const);
  const body = {
    outcome: values.outcome as PayDisputeOutcome,
    reason: values.reason.trim(),
  };
  const path = {
    plan_year: target.year,
    person_ref: target.person,
    element: target.element,
  };
  try {
    const api = await apiClient();
    const { data, error } = target.final
      ? await api.POST(
          "/api/v1/pay/disputes/{plan_year}/people/{person_ref}/{element}/decide-escalation",
          { params: { path, header: key() }, body },
        )
      : await api.POST(
          "/api/v1/pay/disputes/{plan_year}/people/{person_ref}/{element}/decide",
          { params: { path, header: key() }, body },
        );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { outcome: "", reason: "" },
      body.outcome === "recalculated"
        ? "Decided. Rewards has been told to correct the figure."
        : "Decided. The person has been told.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

export type SettleState = FormState<SettleValues>;
export type CorrectionState = FormState<CorrectionValues>;
export type CorrectionDecisionState = FormState<CorrectionDecisionValues>;

/** Rewards names the approved bonus restatement that settled it (A-288). */
export async function settleBonusDispute(
  target: { year: number; person: string },
  previous: SettleState,
  formData: FormData,
): Promise<SettleState> {
  const values = readValues(formData, ["run_no", "note"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/disputes/{plan_year}/people/{person_ref}/bonus/settle",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.person },
          header: key(),
        },
        body: { run_no: Number(values.run_no), note: values.note.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { run_no: "", note: "" }, "Settled.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Rewards asks the engine to recalculate from the records (A-293). */
export async function correctPayDispute(
  target: { year: number; person: string; element: "merit" | "promotion" },
  previous: CorrectionState,
  formData: FormData,
): Promise<CorrectionState> {
  const values = readValues(formData, [
    "reason",
    "promotion_grade",
    "promotion_percent",
  ] as const);
  const promotion = target.element === "promotion";
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/disputes/{plan_year}/people/{person_ref}/{element}/correction",
      {
        params: {
          path: {
            plan_year: target.year,
            person_ref: target.person,
            element: target.element,
          },
          header: key(),
        },
        body: {
          reason: values.reason.trim(),
          promotion_grade: promotion ? values.promotion_grade.trim() : null,
          promotion_percent: promotion
            ? values.promotion_percent.trim() || null
            : null,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "", promotion_grade: "", promotion_percent: "" },
      "Recalculated from the records. The correction waits for the CPO.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO approves or rejects the correction (A-288, A-294). */
export async function decidePayCorrection(
  target: { year: number; person: string; element: "merit" | "promotion" },
  previous: CorrectionDecisionState,
  formData: FormData,
): Promise<CorrectionDecisionState> {
  const values = readValues(formData, [
    "decision",
    "overpaid",
    "reason",
  ] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/disputes/{plan_year}/people/{person_ref}/{element}/correction/decide",
      {
        params: {
          path: {
            plan_year: target.year,
            person_ref: target.person,
            element: target.element,
          },
          header: key(),
        },
        body: {
          decision: values.decision as "approved" | "rejected",
          overpaid: (values.overpaid || null) as "recover" | "waive" | null,
          reason: values.reason.trim(),
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { decision: "", overpaid: "", reason: "" },
      values.decision === "approved"
        ? "Approved. The letter shows the corrected figure."
        : "Rejected. Rewards has been told.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}
