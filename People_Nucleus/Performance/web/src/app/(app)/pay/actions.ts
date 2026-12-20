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
import type { components } from "@/lib/api/schema";
import { HOLD_FIELDS, RELEASE_FIELDS, type HoldValues } from "@/lib/pay";

import type { ActionResult } from "../scorecards/actions";

/**
 * Pay writes (plan R3-1B). Who may export, raise or lift a hold, or set a
 * release date, and every rule of each, are the backend's: these send the
 * answers with an Idempotency-Key (T-14) and turn a refusal into messages.
 */

type HoldBody = components["schemas"]["HoldIn"];
type ReleaseBody = components["schemas"]["ReleaseDateIn"];

export type ReasonState = FormState<{ reason: string }>;
/** An export: once recorded, the id of the file to fetch (A-181). */
export type ExportState = ReasonState & { exportId?: string };
export type HoldState = FormState<HoldValues>;
export type ReleaseState = FormState<
  Record<(typeof RELEASE_FIELDS)[number], string>
>;

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

/** Section 12: an export carries who and when, and needs a reason. */
export async function exportPay(
  previous: ExportState,
  formData: FormData,
): Promise<ExportState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/pay/exports", {
      params: { header: key() },
      body: { reason: values.reason },
    });
    if (!data) return formFailure(previous, values, error);
    const rows = data.rows === 1 ? "1 person" : `${data.rows} people`;
    return {
      ...formSuccess(
        previous,
        { reason: "" },
        `Exported ${rows}. Saving ${data.file_name}…`,
      ),
      exportId: data.id,
    };
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The export's file, for the browser to save; only its maker gets it. */
export async function downloadPayExport(
  exportId: string,
): Promise<
  | { ok: true; fileName: string; base64: string }
  | (ActionResult & { ok: false })
> {
  try {
    const api = await apiClient();
    const { data, response } = await api.GET(
      "/api/v1/pay/exports/{export_id}/file",
      { params: { path: { export_id: exportId } }, parseAs: "arrayBuffer" },
    );
    if (!data) {
      return {
        ok: false,
        message:
          response.status === 410
            ? "This export has expired. Export again, with a reason."
            : "The file could not be made.",
      };
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    return {
      ok: true,
      fileName: encoded ? decodeURIComponent(encoded) : "Pay records.xlsx",
      base64: Buffer.from(data as ArrayBuffer).toString("base64"),
    };
  } catch {
    return {
      ok: false,
      message: "The service is not responding. Try again in a few minutes.",
    };
  }
}

/** Compliance puts a person's bonus, increment or both on hold (A-182). */
export async function raiseHold(
  previous: HoldState,
  formData: FormData,
): Promise<HoldState> {
  const values = readValues(formData, HOLD_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/pay/holds", {
      params: { header: key() },
      body: {
        person_ref: values.person_ref,
        hold_type: values.hold_type as HoldBody["hold_type"],
        applies_to: values.applies_to as HoldBody["applies_to"],
        case_reference: values.case_reference,
        reason: values.reason,
      },
    });
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { ...values, case_reference: "", reason: "" },
      `${data.person.display_name}'s pay is on hold. Rewards and the CPO have been told.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Compliance lifts a hold, with a reason (A-183). */
export async function liftHold(
  holdId: string,
  previous: ReasonState,
  formData: FormData,
): Promise<ReasonState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/pay/holds/{hold_id}/lift", {
      params: { path: { hold_id: holdId }, header: key() },
      body: { reason: values.reason },
    });
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, { reason: "" }, "Lifted.");
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The CPO sets or moves a plan year's ratings or pay release date (A-179). */
export async function setReleaseDate(
  planYear: number,
  previous: ReleaseState,
  formData: FormData,
): Promise<ReleaseState> {
  const values = readValues(formData, RELEASE_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/release-dates/{plan_year}",
      {
        params: { path: { plan_year: planYear }, header: key() },
        body: {
          kind: values.kind as ReleaseBody["kind"],
          release_on: values.release_on,
          reason: values.reason,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { kind: values.kind, release_on: "", reason: "" },
      "Saved. Everyone can see the date; nothing is released before it.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}
