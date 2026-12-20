"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { apiClient } from "@/lib/api/server";
import {
  elapsedFrom,
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";
import type { GoalDraft } from "@/lib/goal-agent";
import {
  KPI_FIELDS,
  kpiContent,
  PROGRESS_FIELDS,
  type KpiValues,
  type ProgressValues,
} from "@/lib/kpis";

/**
 * KPI changes (plan 2B). The backend decides who may make each one and checks
 * every rule (parent, weight limits and total, content, reasons); these send
 * the answers with an Idempotency-Key (T-14) and turn a refusal into messages.
 */

export type KpiFormState = FormState<KpiValues>;
export type StepState = FormState<Record<string, never>>;
export type ReasonState = FormState<{ reason: string }>;
export type ProgressState = FormState<ProgressValues>;
export type GoalState = FormState<{ text: string }> & { draft?: GoalDraft };

/** What the KPI form is for: a new KPI, a draft, the manager's edit, or a mid-year change. */
export type KpiFormMode =
  | { kind: "create"; planYear: number }
  | { kind: "edit" | "agree" | "change"; id: string };

function key() {
  return { "idempotency-key": crypto.randomUUID() };
}

export async function saveKpi(
  mode: KpiFormMode,
  previous: KpiFormState,
  formData: FormData,
): Promise<KpiFormState> {
  const values = readValues(formData, KPI_FIELDS);
  // The form's second button saves a draft without sending it to the manager.
  const submit = formData.get("intent") !== "draft";
  const content = kpiContent(values);
  // Set when the person used the Goal Agent's draft as the starting point.
  const suggestion = formData.get("agent_suggestion_id");
  const agent_suggestion_id =
    typeof suggestion === "string" && suggestion !== "" ? suggestion : null;
  // How long the form took, for the 3-minute measure (plan 3A).
  const elapsed_seconds = elapsedFrom(formData);
  let id: string | undefined;
  try {
    const api = await apiClient();
    const header = key();
    const result =
      mode.kind === "create"
        ? await api.POST("/api/v1/perf/kpis", {
            params: { header },
            body: {
              plan_year: mode.planYear,
              content,
              submit,
              agent_suggestion_id,
              elapsed_seconds,
            },
          })
        : mode.kind === "edit"
          ? await api.PATCH("/api/v1/perf/kpis/{kpi_id}", {
              params: { path: { kpi_id: mode.id }, header },
              body: { content, submit, elapsed_seconds },
            })
          : mode.kind === "agree"
            ? await api.POST("/api/v1/perf/kpis/{kpi_id}/agree", {
                params: { path: { kpi_id: mode.id }, header },
                body: { content, elapsed_seconds },
              })
            : await api.POST("/api/v1/perf/kpis/{kpi_id}/changes", {
                params: { path: { kpi_id: mode.id }, header },
                body: { content, reason: values.reason },
              });
    if (!result.data) return formFailure(previous, values, result.error);
    id = result.data.id;
  } catch {
    return formUnreachable(previous, values);
  }
  redirect(`/kpis/${id}`);
}

const STEP_PATH = {
  submit: "/api/v1/perf/kpis/{kpi_id}/submit",
  discard: "/api/v1/perf/kpis/{kpi_id}/discard",
} as const;

const STEP_DONE = {
  submit: "Sent to your line manager.",
  discard: "Discarded.",
  agree: "Agreed. It is now active.",
} as const;

/** One-press moves: submit a draft, discard it, or agree as it stands. */
export async function stepKpi(
  id: string,
  step: keyof typeof STEP_DONE,
  previous: StepState,
  formData?: FormData,
): Promise<StepState> {
  try {
    const api = await apiClient();
    const params = { path: { kpi_id: id }, header: key() };
    const { data, error } =
      step === "agree"
        ? await api.POST("/api/v1/perf/kpis/{kpi_id}/agree", {
            params,
            body: {
              elapsed_seconds: formData ? elapsedFrom(formData) : undefined,
            },
          })
        : await api.POST(STEP_PATH[step], { params });
    if (!data) return formFailure(previous, {}, error);
  } catch {
    return formUnreachable(previous, {});
  }
  if (step === "discard") redirect("/");
  refresh();
  return formSuccess(previous, {}, STEP_DONE[step]);
}

/** Ask for a change with a note, or decline a proposed mid-year change. */
export async function sendBackKpi(
  id: string,
  previous: ReasonState,
  formData: FormData,
): Promise<ReasonState> {
  const values = readValues(formData, ["reason"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/perf/kpis/{kpi_id}/request-change",
      {
        params: { path: { kpi_id: id }, header: key() },
        body: { reason: values.reason },
      },
    );
    if (!data) return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
  refresh();
  return formSuccess(previous, { reason: "" }, "Sent with your note.");
}

export async function recordProgress(
  id: string,
  previous: ProgressState,
  formData: FormData,
): Promise<ProgressState> {
  const values = readValues(formData, PROGRESS_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT(
      "/api/v1/perf/kpis/{kpi_id}/progress/{period}",
      {
        params: { path: { kpi_id: id, period: values.period }, header: key() },
        body: {
          actual: values.actual.trim() === "" ? null : values.actual,
          confidence: values.confidence as "on_track",
          evidence_url:
            values.evidence_url.trim() === "" ? null : values.evidence_url,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
  refresh();
  return formSuccess(previous, values, "Saved.");
}

/**
 * Ask the Goal Agent for a draft from the person's own words (plan 2C). The
 * answer is a suggestion: nothing is saved as a KPI until the person saves
 * the form.
 */
export async function draftGoal(
  planYear: number,
  previous: GoalState,
  formData: FormData,
): Promise<GoalState> {
  const values = readValues(formData, ["text"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/agents/goal/drafts", {
      params: { header: key() },
      body: { plan_year: planYear, text: values.text },
    });
    if (!data) return formFailure(previous, values, error);
    return { ...formSuccess(previous, values, "Drafted."), draft: data };
  } catch {
    return formUnreachable(previous, values);
  }
}

/** Record that the person rejected the draft. True when it was recorded. */
export async function rejectGoalDraft(suggestionId: string): Promise<boolean> {
  try {
    const api = await apiClient();
    const { data } = await api.POST(
      "/api/v1/agents/goal/drafts/{suggestion_id}/reject",
      { params: { path: { suggestion_id: suggestionId }, header: key() } },
    );
    return Boolean(data);
  } catch {
    return false;
  }
}
