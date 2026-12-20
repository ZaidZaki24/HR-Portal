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
  AcknowledgeValues,
  AdjustValues,
  ApproveValues,
  PromotionValues,
  SendBackValues,
  SignOffScope,
  SignOffValues,
  WithdrawValues,
} from "@/lib/pay-review";

import type { ActionResult } from "../scorecards/actions";

/**
 * Pay review writes (plan R3-4B; A-254 to A-258). Who may open the desk,
 * change an increase, submit, approve, send back, check a unit, sign off,
 * record a promotion or acknowledge a letter, and every rule of each (the
 * limit, the window, the order of the steps), are the backend's: these send
 * the answers with an Idempotency-Key (T-14) and turn a refusal into
 * messages. Every change to an increase carries its reason.
 */

export type AdjustState = FormState<AdjustValues>;
export type ApproveState = FormState<ApproveValues>;
export type SendBackState = FormState<SendBackValues>;
export type SignOffState = FormState<SignOffValues>;
export type PromotionState = FormState<PromotionValues>;
export type WithdrawState = FormState<WithdrawValues>;
export type AcknowledgeState = FormState<AcknowledgeValues>;

type Sheet = { year: number; sheetId: string };

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

const UNREACHABLE: ActionResult = {
  ok: false,
  message: "The service is not responding. Try again in a few minutes.",
};

function refusal(error: unknown): ActionResult {
  const problem = error as
    { detail?: string | null; title?: string } | undefined;
  return {
    ok: false,
    message: problem?.detail || problem?.title || "That could not be done.",
  };
}

function blankToNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/** Rewards applies the approved matrices person by person (ASR-05 *). */
export async function openPayReview(year: number): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/desk",
      { params: { path: { plan_year: year }, header: key() } },
    );
    if (!data?.desk) return refusal(error);
    refresh();
    return {
      ok: true,
      message: `Desk ${data.desk.desk_no} opened: ${data.desk.people} people on ${data.desk.sheets} sheets. Each manager has been told.`,
    };
  } catch {
    return UNREACHABLE;
  }
}

/** The manager sets one person's final increase, with a reason (A-254). */
export async function adjustIncrease(
  target: { year: number; personRef: string },
  previous: AdjustState,
  formData: FormData,
): Promise<AdjustState> {
  const values = readValues(formData, ["percent", "reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT(
      "/api/v1/pay/salary-review/{plan_year}/desk/people/{person_ref}/increase",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { percent: values.percent.trim(), reason: values.reason.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Saved.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The manager submits their sheet (A-255). */
export async function submitSheet(sheet: Sheet): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/submit",
      {
        params: {
          path: { plan_year: sheet.year, sheet_id: sheet.sheetId },
          header: key(),
        },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: `Submitted. ${data.next_words}.` };
  } catch {
    return UNREACHABLE;
  }
}

/** The skip-level or the unit CXO approves the sheet (A-255). */
export async function approveSheet(
  sheet: Sheet,
  previous: ApproveState,
  formData: FormData,
): Promise<ApproveState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/approve",
      {
        params: {
          path: { plan_year: sheet.year, sheet_id: sheet.sheetId },
          header: key(),
        },
        body: { reason: blankToNull(values.reason) },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "" },
      `Approved. ${data.next_words}.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Whoever's step it is, or Rewards, sends the sheet back with a reason (A-255). */
export async function sendBackSheet(
  sheet: Sheet,
  previous: SendBackState,
  formData: FormData,
): Promise<SendBackState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/send-back",
      {
        params: {
          path: { plan_year: sheet.year, sheet_id: sheet.sheetId },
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
      `Sent back to ${data.manager.display_name}, who has been told.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Rewards checks a unit whose sheets are all approved (A-255). */
export async function checkUnit(target: {
  year: number;
  unitRef: string | null;
}): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/desk/check",
      {
        params: { path: { plan_year: target.year }, header: key() },
        body: { unit_ref: target.unitRef },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "Checked." };
  } catch {
    return UNREACHABLE;
  }
}

/** The CPO signs off the year; the Group CEO the ELT members' increases (A-255). */
export async function signOffReview(
  target: { year: number; scope: SignOffScope },
  previous: SignOffState,
  formData: FormData,
): Promise<SignOffState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/desk/sign-off",
      {
        params: { path: { plan_year: target.year }, header: key() },
        body: { scope: target.scope, reason: blankToNull(values.reason) },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "" },
      data.signed_off
        ? "Signed off. Every increase is final; Rewards has been told."
        : "Signed off.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Rewards records a promotion before the final build (A-257). */
export async function recordPromotion(
  year: number,
  previous: PromotionState,
  formData: FormData,
): Promise<PromotionState> {
  const values = readValues(formData, [
    "person_ref",
    "new_grade",
    "increase_percent",
    "reason",
  ] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/promotions",
      {
        params: { path: { plan_year: year }, header: key() },
        body: {
          person_ref: values.person_ref.trim(),
          new_grade: values.new_grade.trim(),
          increase_percent: values.increase_percent.trim(),
          reason: values.reason.trim(),
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { person_ref: "", new_grade: "", increase_percent: "", reason: "" },
      "Promotion recorded. It counts from the next final build.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Rewards withdraws a promotion, with a reason. */
export async function withdrawPromotion(
  target: { year: number; personRef: string },
  previous: WithdrawState,
  formData: FormData,
): Promise<WithdrawState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/promotions/{person_ref}/withdraw",
      {
        params: {
          path: { plan_year: target.year, person_ref: target.personRef },
          header: key(),
        },
        body: { reason: values.reason.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { reason: "" }, "Promotion withdrawn.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The person acknowledges their salary letter once (A-258). */
export async function acknowledgeSalaryLetter(
  year: number,
  previous: AcknowledgeState,
  formData: FormData,
): Promise<AcknowledgeState> {
  const values = readValues(formData, ["response"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/letter/acknowledge",
      {
        params: { path: { plan_year: year }, header: key() },
        body: { response: blankToNull(values.response) },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { response: "" }, "Acknowledged.");
  } catch {
    return formUnreachable(previous, values);
  }
}
