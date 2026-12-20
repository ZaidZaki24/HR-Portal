"use server";

import { redirect } from "next/navigation";

import { apiClient } from "@/lib/api/server";
import { GIVE_FIELDS, giveBody, type GiveValues } from "@/lib/feedback";
import { isToneReview, type ToneReview } from "@/lib/feedback-agent";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";

/**
 * Feedback writes (plan R2-2A). The backend decides who may give or ask and
 * checks every rule; these send the answers with an Idempotency-Key (T-14)
 * and turn a refusal into messages beside the fields.
 */

/** `review`: the Feedback Agent has a suggestion; nothing was sent (A-66). */
export type GiveState = FormState<GiveValues> & { review?: ToneReview };
export type AskState = FormState<{
  kpi_id: string;
  person_refs: string;
  message: string;
}>;

function key() {
  return { "idempotency-key": crypto.randomUUID() };
}

/**
 * Give feedback, then go where it can be seen: the person's list, or one's
 * own. If the Feedback Agent has something to suggest about the tone (F32),
 * the backend saves nothing and the form shows the suggestion; the next send
 * carries its id and goes through as it stands.
 */
export async function giveFeedback(
  returnTo: string,
  previous: GiveState,
  formData: FormData,
): Promise<GiveState> {
  const values = readValues(formData, GIVE_FIELDS);
  const seen = formData.get("tone_suggestion_id");
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/perf/feedback", {
      params: { header: key() },
      body: {
        ...giveBody(values),
        tone_suggestion_id: typeof seen === "string" && seen ? seen : null,
      },
    });
    // A refusal keeps the suggestion already shown, so it is not asked for again.
    if (!data) {
      return {
        ...formFailure(previous, values, error),
        review: previous.review,
      };
    }
    if (isToneReview(data)) {
      return {
        ...formSuccess(
          previous,
          values,
          "The Feedback Agent has a suggestion. Nothing is sent yet.",
        ),
        review: data,
      };
    }
  } catch {
    return formUnreachable(previous, values);
  }
  // A bound argument comes back from the browser: only a page of this app.
  redirect(/^\/(?![/\\])/.test(returnTo) ? returnTo : "/feedback");
}

/** Ask named people for feedback on a KPI (A-34). */
export async function askForFeedback(
  previous: AskState,
  formData: FormData,
): Promise<AskState> {
  const people = formData
    .getAll("person_refs")
    .filter((v): v is string => typeof v === "string" && v !== "");
  const values = {
    ...readValues(formData, ["kpi_id", "message"]),
    person_refs: people.join(","),
  };
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/perf/feedback-requests", {
      params: { header: key() },
      body: {
        kpi_id: values.kpi_id,
        person_refs: people,
        message: values.message.trim() || null,
      },
    });
    if (!data) return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
  redirect("/feedback?tab=requests&done=asked");
}
