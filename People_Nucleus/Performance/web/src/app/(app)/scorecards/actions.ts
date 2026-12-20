"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import type { components } from "@/lib/api/schema";
import { apiClient } from "@/lib/api/server";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";
import {
  createBody,
  LINE_FIELDS,
  lineBody,
  type LineField,
} from "@/lib/scorecards";

/**
 * Scorecard changes (plan 2A). Who may make them and every rule are the
 * backend's; these send the answers with an Idempotency-Key (T-14) and turn
 * a refusal into messages. On success the page is refreshed so the list,
 * the lines and the weight total show what the backend now holds.
 */

type LineValues = Record<LineField, string>;
export type LineFormState = FormState<LineValues>;
export type SimpleFormState = FormState<Record<string, string>>;

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

export async function createScorecard(
  planYear: number,
  previous: SimpleFormState,
  formData: FormData,
): Promise<SimpleFormState> {
  const values = readValues(formData, ["scope", "name"]);
  let id: string | undefined;
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/scorecards", {
      params: { header: key() },
      body: createBody(planYear, values.scope, values.name),
    });
    if (!data) return formFailure(previous, values, error);
    id = data.id;
  } catch {
    return formUnreachable(previous, values);
  }
  redirect(`/scorecards/${id}`);
}

export async function renameScorecard(
  scorecardId: string,
  previous: SimpleFormState,
  formData: FormData,
): Promise<SimpleFormState> {
  const values = readValues(formData, ["name"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.PATCH(
      "/api/v1/scorecards/{scorecard_id}",
      {
        params: { path: { scorecard_id: scorecardId }, header: key() },
        body: { name: values.name },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(previous, values, "Renamed.");
  } catch {
    return formUnreachable(previous, values);
  }
}

export async function saveLine(
  target: { scorecardId: string; lineId: string | null },
  previous: LineFormState,
  formData: FormData,
): Promise<LineFormState> {
  const values = readValues(formData, LINE_FIELDS);
  try {
    const api = await apiClient();
    const result = target.lineId
      ? await api.PATCH("/api/v1/scorecards/{scorecard_id}/lines/{line_id}", {
          params: {
            path: { scorecard_id: target.scorecardId, line_id: target.lineId },
            header: key(),
          },
          body: lineBody(values, "edit") as components["schemas"]["LinePatch"],
        })
      : await api.POST("/api/v1/scorecards/{scorecard_id}/lines", {
          params: { path: { scorecard_id: target.scorecardId }, header: key() },
          body: lineBody(values, "add") as components["schemas"]["LineIn"],
        });
    if (!result.data) return formFailure(previous, values, result.error);
    refresh();
    return formSuccess(
      previous,
      values,
      target.lineId
        ? "Saved."
        : `Added. Line weights now total ${result.data.weight_total_percent}%.`,
    );
  } catch {
    return formUnreachable(previous, values);
  }
}

export type ActionResult = { ok: boolean; message: string };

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

export async function deleteLine(
  scorecardId: string,
  lineId: string,
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.DELETE(
      "/api/v1/scorecards/{scorecard_id}/lines/{line_id}",
      {
        params: {
          path: { scorecard_id: scorecardId, line_id: lineId },
          header: key(),
        },
      },
    );
    if (!data) return refusal(error);
    refresh();
    return { ok: true, message: "Line removed." };
  } catch {
    return UNREACHABLE;
  }
}

export async function publishScorecard(
  scorecardId: string,
): Promise<ActionResult> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/publish",
      { params: { path: { scorecard_id: scorecardId }, header: key() } },
    );
    if (!data) return refusal(error);
    refresh();
    return {
      ok: true,
      message: "Published. Its lines are now parents KPIs can link to.",
    };
  } catch {
    return UNREACHABLE;
  }
}
