"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";
import type { NoteDraft } from "@/lib/forecast";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  problemToFormErrors,
  readValues,
  UNREACHABLE_MESSAGE,
  type FormState,
} from "@/lib/forms";

/**
 * The ELT note (plan R2-3C; A-143). The Forecast Agent drafts it on
 * request; a Finance person edits it and sends it, or writes it by hand.
 * Who may do either, and every rule, are the backend's; these send the
 * answers with an Idempotency-Key (T-14) and turn a refusal into messages.
 */

export type NoteFormState = FormState<{ text: string }>;

function key() {
  // A repeat of this request (a retried connection) is done once.
  return { "idempotency-key": crypto.randomUUID() };
}

type DraftAnswer = { draft?: NoteDraft; error?: string };

/** The agent's draft of this month's note; nothing is sent. */
export async function draftNote(scorecardId: string): Promise<DraftAnswer> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/forecast/note-draft",
      { params: { path: { scorecard_id: scorecardId }, header: key() } },
    );
    return data
      ? { draft: data }
      : { error: problemToFormErrors(error).message };
  } catch {
    return { error: UNREACHABLE_MESSAGE };
  }
}

/** The Finance person discards the draft; true once the backend has recorded it. */
export async function rejectNoteDraft(
  scorecardId: string,
  suggestionId: string,
): Promise<boolean> {
  try {
    const api = await apiClient();
    const { data } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/forecast/note-draft/{suggestion_id}/reject",
      {
        params: {
          path: { scorecard_id: scorecardId, suggestion_id: suggestionId },
          header: key(),
        },
      },
    );
    return Boolean(data);
  } catch {
    return false;
  }
}

/**
 * Send the note for a closed month to the ELT, the Group CEO and the CPO.
 * `suggestionId`: it started from the agent's draft.
 */
export async function sendNote(
  scorecardId: string,
  month: number,
  suggestionId: string | null,
  previous: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  const values = readValues(formData, ["text"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/scorecards/{scorecard_id}/forecast/notes",
      {
        params: { path: { scorecard_id: scorecardId }, header: key() },
        body: {
          as_of_month: month,
          text: values.text,
          agent_suggestion_id: suggestionId,
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
  refresh();
  return formSuccess(
    previous,
    values,
    "Sent to the ELT, the Group CEO and the CPO.",
  );
}
