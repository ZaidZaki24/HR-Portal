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
  CREATE_FIELDS,
  createBody,
  type CreateValues,
  type GiveResult,
} from "@/lib/team-kpis";

/**
 * Team KPI changes (plan 2A, R-01). The backend decides who may create and
 * give one and checks every rule; these send the answers with an
 * Idempotency-Key (T-14) and turn a refusal into messages.
 */

export type CreateFormState = FormState<CreateValues>;
export type GiveFormState = FormState<{ weight_percent: string }> & {
  result?: GiveResult;
};

function key() {
  return { "idempotency-key": crypto.randomUUID() };
}

export async function createTeamKpi(
  planYear: number,
  previous: CreateFormState,
  formData: FormData,
): Promise<CreateFormState> {
  const values = readValues(formData, CREATE_FIELDS);
  let id: string | undefined;
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/perf/team-kpis", {
      params: { header: key() },
      body: createBody(planYear, values),
    });
    if (!data) return formFailure(previous, values, error);
    id = data.id;
  } catch {
    return formUnreachable(previous, values);
  }
  redirect(`/team/team-kpis/${id}`);
}

/**
 * Give the team KPI to the people ticked. The answer lists who got it and
 * who could not, with the reason; nothing typed is lost either way.
 */
export async function giveTeamKpi(
  teamKpiId: string,
  previous: GiveFormState,
  formData: FormData,
): Promise<GiveFormState> {
  const values = readValues(formData, ["weight_percent"]);
  const people = formData
    .getAll("person_refs")
    .filter((v): v is string => typeof v === "string");
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/perf/team-kpis/{team_kpi_id}/give",
      {
        params: { path: { team_kpi_id: teamKpiId }, header: key() },
        body: { person_refs: people, weight_percent: values.weight_percent },
      },
    );
    if (!data) return formFailure(previous, values, error);
    refresh();
    const given = data.created.length;
    const message =
      given === 0
        ? "Nobody new got it."
        : `Given to ${given} ${given === 1 ? "person" : "people"}. Each one's line manager agrees it with them.`;
    return { ...formSuccess(previous, values, message), result: data };
  } catch {
    return formUnreachable(previous, values);
  }
}
