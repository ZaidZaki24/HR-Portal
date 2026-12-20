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
  packTitle,
  type Committee,
  type DownloadValues,
  type MakeValues,
} from "@/lib/packs";

import type { ActionResult } from "../scorecards/actions";

/**
 * Committee pack writes (plan R3-5C; A-298 to A-306). Who may make or
 * download a pack, whether the year is ready (ratings and published
 * scorecards locked, A-300) and whether a pack's figures still match their
 * SHA-256 (A-301) are the backend's: these send the answers with an
 * Idempotency-Key (T-14) and turn a refusal into messages. A download asks
 * its reason first and is logged as an export.
 */

/** Once made, the new pack to open. */
export type MakeState = FormState<MakeValues> & { packId?: string };
/** Once a download is recorded, the file to fetch (as a pay export). */
export type DownloadState = FormState<DownloadValues> & {
  downloadId?: string;
};

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

/**
 * A refusal naming the year's checks (`pack_not_ready`) has no form field to
 * sit under: its messages join the form's message.
 */
function withChecks<S extends FormState<Record<string, string>>>(
  state: S,
  fields: readonly string[],
): S {
  const other = Object.entries(state.fieldErrors)
    .filter(([field]) => !fields.includes(field))
    .flatMap(([, messages]) => messages ?? []);
  return other.length
    ? { ...state, message: [state.message, ...other].join(" ") }
    : state;
}

/** Rewards or the CPO makes a pack, saying what it is for (A-300, A-306). */
export async function makeCommitteePack(
  year: number,
  previous: MakeState,
  formData: FormData,
): Promise<MakeState> {
  const values = readValues(formData, ["committee", "purpose"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/pay/packs/{plan_year}", {
      params: { path: { plan_year: year }, header: key() },
      body: {
        // The API checks the choice; the form already has (makeSchema).
        committee: values.committee as Committee,
        purpose: values.purpose.trim(),
      },
    });
    if (!data) {
      return withChecks(formFailure(previous, values, error), [
        "committee",
        "purpose",
      ]);
    }
    refresh();
    const told =
      data.committee === "people_committee"
        ? " The People Committee has been told."
        : "";
    return {
      ...formSuccess(
        previous,
        { committee: "", purpose: "" },
        `Made ${packTitle(data)}. Its figures are kept as they stand now.${told}`,
      ),
      packId: data.id,
    };
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Records a download with its reason, logged as an export (section 12). */
export async function downloadCommitteePack(
  target: { year: number; packId: string },
  previous: DownloadState,
  formData: FormData,
): Promise<DownloadState> {
  const values = readValues(formData, ["reason"] as const);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/pay/packs/{plan_year}/{pack_id}/downloads",
      {
        params: {
          path: { plan_year: target.year, pack_id: target.packId },
          header: key(),
        },
        body: { reason: values.reason.trim() },
      },
    );
    if (!data) return formFailure(previous, values, error);
    return {
      ...formSuccess(previous, { reason: "" }, `Saving ${data.file_name}…`),
      downloadId: data.download_id,
    };
  } catch {
    return formUnreachable(previous, values);
  }
}

/** The recorded download's workbook, for the browser to save. */
export async function fetchCommitteePackFile(
  downloadId: string,
): Promise<
  | { ok: true; fileName: string; base64: string }
  | (ActionResult & { ok: false })
> {
  try {
    const api = await apiClient();
    const { data, error, response } = await api.GET(
      "/api/v1/pay/packs/downloads/{download_id}",
      {
        params: { path: { download_id: downloadId } },
        parseAs: "arrayBuffer",
      },
    );
    if (!data) {
      const problem = error as { detail?: string | null } | undefined;
      return {
        ok: false,
        message:
          response.status === 410
            ? "This download has expired. Download again, with a reason."
            : problem?.detail || "The file could not be made.",
      };
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    return {
      ok: true,
      fileName: encoded ? decodeURIComponent(encoded) : "Committee pack.xlsx",
      base64: Buffer.from(data as ArrayBuffer).toString("base64"),
    };
  } catch {
    return {
      ok: false,
      message: "The service is not responding. Try again in a few minutes.",
    };
  }
}
