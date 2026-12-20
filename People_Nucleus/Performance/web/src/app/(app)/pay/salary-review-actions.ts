"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { apiClient } from "@/lib/api/server";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";
import {
  buildBody,
  salaryReviewHref,
  type ApproveValues,
} from "@/lib/salary-review";

/**
 * Salary review writes (plan R3-4A; A-241 to A-245). Who may build the
 * matrix (Rewards) or approve an option (the CPO), and every rule of each,
 * are the backend's: these send the answers with an Idempotency-Key (T-14)
 * and turn a refusal into messages.
 */

export type BuildState = FormState;
export type ApproveState = FormState<ApproveValues>;

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

/** Rewards builds options A, B and C for each budget (A-241, A-242). */
export async function buildSalaryReview(
  year: number,
  previous: BuildState,
  formData: FormData,
): Promise<BuildState> {
  const body = buildBody({ get: (name) => String(formData.get(name) ?? "") });
  let built: number;
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/builds",
      { params: { path: { plan_year: year }, header: key() }, body },
    );
    if (!data) return formFailure(previous, previous.values, error);
    built = data.build_no;
  } catch {
    return formUnreachable(previous, previous.values);
  }
  // Show the new build (outside the try: a redirect is thrown).
  redirect(salaryReviewHref(year, { build: built }));
}

/** The CPO approves one option for its budget (A-244). */
export async function approveSalaryReviewMatrix(
  target: { year: number; matrixId: string; option: string },
  previous: ApproveState,
  formData: FormData,
): Promise<ApproveState> {
  const values = readValues(formData, ["reason"] as const);
  const reason = values.reason.trim();
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/salary-review/{plan_year}/matrices/{matrix_id}/approve",
      {
        params: {
          path: { plan_year: target.year, matrix_id: target.matrixId },
          header: key(),
        },
        body: { reason: reason === "" ? null : reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "" },
      `Option ${target.option} approved. Rewards has been told.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}
