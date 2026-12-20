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
import {
  fileTitle,
  type CloseValues,
  type ExplainValues,
  type PayrollElementKind,
  type RejectValues,
  type ReturnValues,
} from "@/lib/payroll";

import type { ActionResult } from "../scorecards/actions";

/**
 * Payroll writes (plan R3-5A; A-270 to A-281). Who may make, check,
 * download, upload a return, explain a break or close the year, and every
 * check of each (the maker is not the checker, the control totals, the exact
 * match of each line), are the backend's: these send the answers with an
 * Idempotency-Key (T-14) and turn a refusal into messages. A rejection and
 * an explanation carry their reason.
 */

export type RejectState = FormState<RejectValues>;
export type ExplainState = FormState<ExplainValues>;
export type CloseState = FormState<CloseValues>;
export type ReturnState = FormState<ReturnValues>;

type FileRef = { year: number; fileId: string };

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

const asBody = {
  bodySerializer: (body: unknown) => body as BodyInit,
  headers: { "Content-Type": XLSX_TYPE },
};

type Saved =
  | { ok: true; fileName: string; base64: string }
  | (ActionResult & { ok: false });

/** Rewards makes an element's files from what is owed now (A-270 to A-272). */
export async function makePayrollFiles(target: {
  year: number;
  element: PayrollElementKind;
}): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/payroll/{plan_year}/files",
      {
        params: { path: { plan_year: target.year }, header: key() },
        body: { element: target.element },
      },
    );
    if (!data) return refusal(error);
    refresh();
    const names = data.files.map(fileTitle).join(", ");
    return {
      ok: true,
      message: `Made ${names}. Each waits for a second Rewards person to check it.`,
    };
  } catch {
    return UNREACHABLE;
  }
}

/** A second Rewards person approves the file's control totals (A-271). */
export async function approvePayrollFile(file: FileRef): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/payroll/{plan_year}/files/{file_id}/check",
      {
        params: {
          path: { plan_year: file.year, file_id: file.fileId },
          header: key(),
        },
        body: { decision: "approved" },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return {
      ok: true,
      message: "Approved. It may now be downloaded and sent to payroll.",
    };
  } catch {
    return UNREACHABLE;
  }
}

/** The checker rejects the file, with a reason; it counts for nothing (A-271). */
export async function rejectPayrollFile(
  file: FileRef,
  previous: RejectState,
  formData: FormData,
): Promise<RejectState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/payroll/{plan_year}/files/{file_id}/check",
      {
        params: {
          path: { plan_year: file.year, file_id: file.fileId },
          header: key(),
        },
        body: { decision: "rejected", reason: values.reason.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "" },
      "Rejected. Its people are owed again; the maker has been told.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

function savedName(response: Response, fallback: string): string {
  const disposition = response.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  return encoded ? decodeURIComponent(encoded) : fallback;
}

/** An approved file as .xlsx, for Rewards; the download is logged (A-276). */
export async function downloadPayrollFile(file: FileRef): Promise<Saved> {
  try {
    const api = await apiClient();
    const { data, error, response } = await api.GET(
      "/api/v1/pay/payroll/{plan_year}/files/{file_id}/download",
      {
        params: { path: { plan_year: file.year, file_id: file.fileId } },
        parseAs: "arrayBuffer",
      },
    );
    if (!data) return { ...refusal(error), ok: false };
    return {
      ok: true,
      fileName: savedName(response, "Payroll file.xlsx"),
      base64: Buffer.from(data as ArrayBuffer).toString("base64"),
    };
  } catch {
    return { ...UNREACHABLE, ok: false };
  }
}

/** The blank payroll return (made up until X-01 to X-03). */
export async function downloadReturnTemplate(): Promise<Saved> {
  try {
    const api = await apiClient();
    const { data, error, response } = await api.GET(
      "/api/v1/pay/payroll/return-template",
      { parseAs: "arrayBuffer" },
    );
    if (!data) return { ...refusal(error), ok: false };
    return {
      ok: true,
      fileName: savedName(response, "Payroll return.xlsx"),
      base64: Buffer.from(data as ArrayBuffer).toString("base64"),
    };
  } catch {
    return { ...UNREACHABLE, ok: false };
  }
}

/** Rewards uploads the payroll return; the newest counts (A-280). */
export async function uploadPayrollReturn(
  file: FileRef,
  previous: ReturnState,
  formData: FormData,
): Promise<ReturnState> {
  const values = { return_file: "" };
  const chosen = formData.get("return_file");
  if (!(chosen instanceof Blob) || chosen.size === 0) {
    return {
      status: "error",
      message: "Some answers need changing.",
      fieldErrors: { return_file: ["Choose the payroll return (.xlsx)."] },
      values,
      attempt: previous.attempt + 1,
    };
  }
  const name = chosen instanceof File ? chosen.name : "return.xlsx";
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/payroll/{plan_year}/files/{file_id}/returns",
      {
        params: {
          path: { plan_year: file.year, file_id: file.fileId },
          header: { ...key(), "x-file-name": encodeURIComponent(name) },
        },
        body: (await chosen.arrayBuffer()) as unknown as string,
        ...asBody,
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    const returned = data.newest_return;
    const breaks = returned?.breaks.length ?? 0;
    return formSuccess(
      previous,
      values,
      breaks === 0
        ? "Loaded. Every line matched."
        : `Loaded. ${breaks} ${breaks === 1 ? "break" : "breaks"} to explain.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Rewards explains a break, with a reason (A-273). */
export async function explainPayrollBreak(
  target: { year: number; breakId: string },
  previous: ExplainState,
  formData: FormData,
): Promise<ExplainState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/payroll/{plan_year}/breaks/{break_id}/explain",
      {
        params: {
          path: { plan_year: target.year, break_id: target.breakId },
          header: key(),
        },
        body: { reason: values.reason.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { reason: "" }, "Explained.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO closes the plan year once everyone is settled (A-281). */
export async function closePlanYear(
  year: number,
  previous: CloseState,
  formData: FormData,
): Promise<CloseState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/payroll/{plan_year}/close",
      {
        params: { path: { plan_year: year }, header: key() },
        body: { reason: blankToNull(values.reason) },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { reason: "" },
      `Plan year ${year} is closed. Rewards has been told.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}
