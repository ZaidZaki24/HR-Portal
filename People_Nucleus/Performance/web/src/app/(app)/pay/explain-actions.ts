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
import { QUESTION_FIELDS, type QuestionValues } from "@/lib/pay-explain";

/**
 * Asking the Pay Explainer (plan R3-5B). Whether the person may ask, whether
 * the agent is on, what it will not answer and every figure in an answer are
 * the backend's: this sends the question with an Idempotency-Key (T-14) and
 * turns a refusal into messages. The answer is then read back from the log
 * when the page refreshes, so what is shown is what was kept.
 */

export type QuestionState = FormState<QuestionValues>;

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

export async function askPayExplainer(
  year: number,
  previous: QuestionState,
  formData: FormData,
): Promise<QuestionState> {
  const values = readValues(formData, QUESTION_FIELDS);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/pay/explain/{plan_year}", {
      params: { path: { plan_year: year }, header: key() },
      body: { question: values.question.trim() },
    });
    if (!data) return formFailure(previous, values, error);
    refresh();
    return formSuccess(
      previous,
      { question: "" },
      data.kind === "refused"
        ? "The Pay Explainer does not answer that. See below."
        : "Answered below.",
    );
  } catch {
    return formUnreachable(previous, values);
  }
}
