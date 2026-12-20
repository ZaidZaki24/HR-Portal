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
import { XLSX_TYPE } from "@/lib/pay-data";

import type { ActionResult } from "../scorecards/actions";

/**
 * Reference files for pay (plan R3-1C). Who may load or check a file, and
 * every check of its rows, are the backend's; these send the file as the
 * request body (as for scorecard results, A-124) with an Idempotency-Key
 * (T-14) and turn a refusal into messages. On success the page is refreshed
 * so the versions show what the backend now holds.
 */

export type BenchmarkFormState = FormState<{
  benchmark_file: string;
  survey_name: string;
  survey_date: string;
}>;
export type CommissionFormState = FormState<{
  commission_file: string;
  quarter: string;
}>;
export type FileFormState = FormState<{ file: string }>;
export type ReasonFormState = FormState<{ reason: string }>;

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

function chosen(formData: FormData, name = "file"): File | null {
  const file = formData.get(name);
  return file instanceof File && file.size > 0 ? file : null;
}

function noFile<V extends Record<string, string>>(
  previous: FormState<V>,
  values: V,
  name = "file",
): FormState<V> {
  return {
    status: "error",
    message: "Some answers need changing.",
    fieldErrors: { [name]: ["Choose the filled-in .xlsx file."] },
    values,
    attempt: previous.attempt + 1,
  };
}

const asBody = {
  bodySerializer: (body: unknown) => body as BodyInit,
  headers: { "Content-Type": XLSX_TYPE },
};

/** A new benchmark version (A-170); it waits for a second Rewards person. */
export async function uploadBenchmark(
  previous: BenchmarkFormState,
  formData: FormData,
): Promise<BenchmarkFormState> {
  const values = {
    benchmark_file: "",
    ...readValues(formData, ["survey_name", "survey_date"]),
  };
  const file = chosen(formData, "benchmark_file");
  if (!file) return noFile(previous, values, "benchmark_file");
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay-data/benchmarks/upload",
      {
        params: {
          header: {
            ...key(),
            "x-file-name": encodeURIComponent(file.name),
            "x-survey-name": encodeURIComponent(values.survey_name),
            "x-survey-date": encodeURIComponent(values.survey_date),
          },
        },
        body: (await file.arrayBuffer()) as unknown as string,
        ...asBody,
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      values,
      `Loaded version ${data.version_no} with ${data.row_count} ${data.row_count === 1 ? "row" : "rows"}. It is in force once a second Rewards person approves it.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** A quarter's full commission list (A-171); it waits for a second Rewards person. */
export async function uploadCommission(
  planYear: number,
  previous: CommissionFormState,
  formData: FormData,
): Promise<CommissionFormState> {
  const values = {
    commission_file: "",
    ...readValues(formData, ["quarter"]),
  };
  const file = chosen(formData, "commission_file");
  if (!file) return noFile(previous, values, "commission_file");
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay-data/commission/upload",
      {
        params: {
          query: { plan_year: planYear, quarter: Number(values.quarter) },
          header: { ...key(), "x-file-name": encodeURIComponent(file.name) },
        },
        body: (await file.arrayBuffer()) as unknown as string,
        ...asBody,
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      values,
      `Loaded the Q${data.quarter} ${data.plan_year} list of ${data.row_count} ${data.row_count === 1 ? "person" : "people"}. It is in force once a second Rewards person approves it.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The VEON Group scorecard from VEON's file (A-169); Finance only. */
export async function uploadVeon(
  planYear: number,
  previous: FileFormState,
  formData: FormData,
): Promise<FileFormState> {
  const values = { file: "" };
  const file = chosen(formData);
  if (!file) return noFile(previous, values);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/scorecards/veon/upload", {
      params: {
        query: { plan_year: planYear },
        header: { ...key(), "x-file-name": encodeURIComponent(file.name) },
      },
      body: (await file.arrayBuffer()) as unknown as string,
      ...asBody,
    });
    if (!data) return formFailure(previous, values, error);
    refresh();
    const results =
      data.results_waiting > 0
        ? ` ${data.results_waiting} year ${data.results_waiting === 1 ? "result waits" : "results wait"} for a second Finance person.`
        : "";
    return formSuccess(
      previous,
      values,
      `${data.replaced ? "Replaced the lines of" : "Loaded"} ${data.name}: ${data.line_count} ${data.line_count === 1 ? "line" : "lines"}.${results}`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Approve a file: it is in force unless a newer one is. */
export async function approveUpload(uploadId: string): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay-data/uploads/{upload_id}/approve",
      { params: { path: { upload_id: uploadId }, header: key() } },
    );
    if (!data) return refusal(error);
    refresh();
    return {
      ok: true,
      message: data.in_force
        ? "Approved. It is now in force."
        : "Approved. A newer file stays in force.",
    };
  } catch {
    return UNREACHABLE;
  }
}

/** Reject a file with a reason; it never counts and its maker is told. */
export async function rejectUpload(
  uploadId: string,
  previous: ReasonFormState,
  formData: FormData,
): Promise<ReasonFormState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay-data/uploads/{upload_id}/reject",
      {
        params: { path: { upload_id: uploadId }, header: key() },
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

type Template =
  | { kind: "benchmark" }
  | { kind: "commission"; planYear: number; quarter: number }
  | { kind: "veon"; planYear: number };

/** A blank file, as base64, for the browser to save. */
export async function downloadTemplate(
  template: Template,
): Promise<
  | { ok: true; fileName: string; base64: string }
  | (ActionResult & { ok: false })
> {
  try {
    const api = await apiClient();
    const answer =
      template.kind === "benchmark"
        ? await api.GET("/api/v1/pay-data/benchmarks/template", {
            parseAs: "arrayBuffer",
          })
        : template.kind === "commission"
          ? await api.GET("/api/v1/pay-data/commission/template", {
              params: {
                query: {
                  plan_year: template.planYear,
                  quarter: template.quarter,
                },
              },
              parseAs: "arrayBuffer",
            })
          : await api.GET("/api/v1/scorecards/veon/template", {
              params: { query: { plan_year: template.planYear } },
              parseAs: "arrayBuffer",
            });
    const { data, error, response } = answer;
    if (!data) return { ...refusal(error), ok: false };
    const disposition = response.headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    return {
      ok: true,
      fileName: encoded ? decodeURIComponent(encoded) : "Template.xlsx",
      base64: Buffer.from(data as ArrayBuffer).toString("base64"),
    };
  } catch {
    return { ...UNREACHABLE, ok: false };
  }
}
