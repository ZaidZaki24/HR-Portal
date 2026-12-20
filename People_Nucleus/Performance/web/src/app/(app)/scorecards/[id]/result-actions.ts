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
import {
  RESTATE_FIELDS,
  RESULT_FIELDS,
  TEMPLATE_TYPE,
  UNDERPIN_FIELDS,
  type RestateField,
  type ResultField,
  type UnderpinField,
} from "@/lib/results";

import type { ActionResult } from "../actions";

/**
 * Scorecard results (plan R2-3A). Who may enter, load or check a number, and
 * every rule, are the backend's; these send the answers with an
 * Idempotency-Key (T-14) and turn a refusal into messages. On success the
 * page is refreshed so the lines, the score and the queue show what the
 * backend now holds. Plan R2-3B adds the Group CFO's lock, restatements and
 * the underpin penalty.
 */

export type ResultFormState = FormState<Record<ResultField, string>>;
export type UploadFormState = FormState<{ file: string }>;
export type ReasonFormState = FormState<{ reason: string }>;
export type RestateFormState = FormState<Record<RestateField, string>>;
export type UnderpinFormState = FormState<Record<UnderpinField, string>>;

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

/** One number typed by Finance (A-127); it waits for a second Finance person. */
export async function enterResult(
  target: { scorecardId: string; lineId: string },
  previous: ResultFormState,
  formData: FormData,
): Promise<ResultFormState> {
  const values = readValues(formData, RESULT_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/lines/{line_id}/results",
      {
        params: {
          path: { scorecard_id: target.scorecardId, line_id: target.lineId },
          header: key(),
        },
        body: {
          period_start: values.period_start,
          period_end: values.period_end,
          basis: values.basis as "period" | "ytd",
          value: values.value,
          tier: values.tier as "provisional" | "closed",
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      values,
      "Entered. It counts once a second Finance person approves it.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/**
 * The filled-in template (A-120, A-124): its bytes go to the backend as the
 * request body, the file name URL-encoded in a header. The backend checks
 * every row; its errors name each row and column.
 */
export async function uploadResults(
  scorecardId: string,
  previous: UploadFormState,
  formData: FormData,
): Promise<UploadFormState> {
  const values = { file: "" };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return {
      status: "error",
      message: "Some answers need changing.",
      fieldErrors: { file: ["Choose the filled-in .xlsx template."] },
      values,
      attempt: previous.attempt + 1,
    };
  }
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/results/upload",
      {
        params: {
          path: { scorecard_id: scorecardId },
          header: { ...key(), "x-file-name": encodeURIComponent(file.name) },
        },
        body: (await file.arrayBuffer()) as unknown as string,
        bodySerializer: (body) => body as unknown as BodyInit,
        headers: { "Content-Type": TEMPLATE_TYPE },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    const count = data.upload.row_count;
    return formSuccess(
      previous,
      values,
      `Loaded ${count} ${count === 1 ? "result" : "results"} from ${data.upload.file_name}. Each counts once a second Finance person approves it.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The blank template, as base64, for the browser to save as a file. */
export async function downloadTemplate(
  scorecardId: string,
): Promise<
  | { ok: true; fileName: string; base64: string }
  | (ActionResult & { ok: false })
> {
  try {
    const api = await apiClient();
    const { data, error, response } = await api.GET(
      "/api/v1/scorecards/{scorecard_id}/results/template",
      {
        params: { path: { scorecard_id: scorecardId } },
        parseAs: "arrayBuffer",
      },
    );
    if (!data) return { ...refusal(error), ok: false };
    const disposition = response.headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    return {
      ok: true,
      fileName: encoded ? decodeURIComponent(encoded) : "Results template.xlsx",
      base64: Buffer.from(data).toString("base64"),
    };
  } catch {
    return { ...UNREACHABLE, ok: false };
  }
}

/** Approve every number given at once: all of them or none. */
export async function approveResults(
  scorecardId: string,
  resultIds: string[],
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/results/approve",
      {
        params: { path: { scorecard_id: scorecardId }, header: key() },
        body: { result_ids: resultIds },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return {
      ok: true,
      message: `Approved ${data.length} ${data.length === 1 ? "result" : "results"}. They now count.`,
    };
  } catch {
    return UNREACHABLE;
  }
}

/** Reject one number with a reason; its maker is told. */
export async function rejectResult(
  resultId: string,
  previous: ReasonFormState,
  formData: FormData,
): Promise<ReasonFormState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/results/{result_id}/reject",
      {
        params: { path: { result_id: resultId }, header: key() },
        body: { reason: values.reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Rejected. Its maker has been told.");
  } catch {
    return formUnreachable(previous, values);
  }
}

// ---- the lock, restatements and the underpin (plan R2-3B) --------------------------------

/** The Group CFO's year-end lock (A-128): no unlock afterwards. */
export async function lockScorecard(
  scorecardId: string,
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/lock",
      { params: { path: { scorecard_id: scorecardId }, header: key() } },
    );
    if (!data) return refusal(error);
    refresh();
    return {
      ok: true,
      message:
        "Results locked. From now on a change is a restatement, approved by the Group CFO.",
    };
  } catch {
    return UNREACHABLE;
  }
}

/** Finance restates a locked line's year result with a reason (A-131). */
export async function restateResult(
  target: { scorecardId: string; lineId: string },
  previous: RestateFormState,
  formData: FormData,
): Promise<RestateFormState> {
  const values = readValues(formData, RESTATE_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/lines/{line_id}/restatements",
      {
        params: {
          path: { scorecard_id: target.scorecardId, line_id: target.lineId },
          header: key(),
        },
        body: { value: values.value, reason: values.reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      values,
      "Restatement entered. It counts once the Group CFO approves it.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The underpin penalty in force from now (F38; A-133). */
export async function recordUnderpin(
  scorecardId: string,
  previous: UnderpinFormState,
  formData: FormData,
): Promise<UnderpinFormState> {
  const values = readValues(formData, UNDERPIN_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/underpin",
      {
        params: { path: { scorecard_id: scorecardId }, header: key() },
        body: {
          penalty_percent: values.penalty_percent,
          reason: values.reason,
          approved_by: values.approved_by,
          approval_reference: values.approval_reference,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Underpin recorded.");
  } catch {
    return formUnreachable(previous, values);
  }
}
