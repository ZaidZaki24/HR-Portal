"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { apiClient } from "@/lib/api/server";
import {
  BOOK_FIELDS,
  bookBody,
  pakistanTime,
  summaryBody,
  type BookValues,
} from "@/lib/check-ins";
import type { Slots, SummaryDraft } from "@/lib/feedback-agent";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  problemToFormErrors,
  readValues,
  UNREACHABLE_MESSAGE,
  type FormState,
} from "@/lib/forms";
import { readForm } from "@/lib/settings";

/**
 * Check-in writes (plan R2-2B). The backend decides who may make each move
 * and checks every rule; these send the answers with an Idempotency-Key
 * (T-14) and turn a refusal into messages. The Feedback Agent's slots and
 * summary draft (plan R2-2C) are asked for here too: it suggests, the
 * manager decides.
 */

export type BookState = FormState<BookValues>;
export type StepState = FormState<Record<string, never>>;
export type TimesState = FormState<{ day: string; start: string; end: string }>;
export type AnswerState = FormState<{ comment: string; reason: string }>;
export type SummaryState = FormState<Record<string, string>>;

function key() {
  return { "idempotency-key": crypto.randomUUID() };
}

/** Book a check-in with a direct report (R-02); it starts as proposed. */
export async function bookCheckIn(
  previous: BookState,
  formData: FormData,
): Promise<BookState> {
  const values = readValues(formData, BOOK_FIELDS);
  let id: string | undefined;
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/perf/check-ins", {
      params: { header: key() },
      body: bookBody(values),
    });
    if (!data) return formFailure(previous, values, error);
    id = data.id;
  } catch {
    return formUnreachable(previous, values);
  }
  redirect(`/check-ins/${id}`);
}

const STEP_DONE = {
  schedule: "Scheduled. The Teams invite has gone out with the agenda.",
  held: "Marked as held.",
  notes_only: "Notes only: nothing is recorded.",
  record: "Set to record, once you both agree.",
  consent: "You agreed to the recording.",
  withdraw: "You stopped the recording.",
} as const;
export type Step = keyof typeof STEP_DONE;

/** One-press moves: schedule, mark held, choose the mode, give or withdraw consent. */
export async function stepCheckIn(
  id: string,
  step: Step,
  previous: StepState,
): Promise<StepState> {
  try {
    const api = await apiClient();
    const params = { path: { check_in_id: id }, header: key() };
    const { data, error } =
      step === "schedule"
        ? await api.POST("/api/v1/perf/check-ins/{check_in_id}/schedule", {
            params,
          })
        : step === "held"
          ? await api.POST("/api/v1/perf/check-ins/{check_in_id}/held", {
              params,
            })
          : step === "notes_only" || step === "record"
            ? await api.POST("/api/v1/perf/check-ins/{check_in_id}/mode", {
                params,
                body: { mode: step },
              })
            : await api.POST("/api/v1/perf/check-ins/{check_in_id}/consent", {
                params,
                body: { give: step === "consent" },
              });
    if (!data) return formFailure(previous, {}, error);
  } catch {
    return formUnreachable(previous, {});
  }
  refresh();
  return formSuccess(previous, {}, STEP_DONE[step]);
}

/** Move a scheduled check-in to another time (FBK-04 *). */
export async function rescheduleCheckIn(
  id: string,
  previous: TimesState,
  formData: FormData,
): Promise<TimesState> {
  const values = readValues(formData, ["day", "start", "end"]);
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/perf/check-ins/{check_in_id}/reschedule",
      {
        params: { path: { check_in_id: id }, header: key() },
        body: {
          starts_at: pakistanTime(values.day, values.start),
          ends_at: pakistanTime(values.day, values.end),
        },
      },
    );
    if (!data) return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
  refresh();
  return formSuccess(previous, values, "Moved. The invite has moved too.");
}

export type SlotsAnswer = { slots?: Slots; error?: string };
export type DraftAnswer = { draft?: SummaryDraft; error?: string };

/** Times when both are free, from the Feedback Agent (A-73). */
export async function suggestSlots(
  employeeRef: string,
  fromDay: string,
): Promise<SlotsAnswer> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST("/api/v1/perf/check-ins/slots", {
      params: { header: key() },
      body: { employee_ref: employeeRef, from_day: fromDay },
    });
    return data
      ? { slots: data }
      : { error: problemToFormErrors(error).message };
  } catch {
    return { error: UNREACHABLE_MESSAGE };
  }
}

/** The Feedback Agent's draft of the summary, from the transcript (A-75). */
export async function draftSummary(id: string): Promise<DraftAnswer> {
  try {
    const api = await apiClient();
    const { data, error } = await api.POST(
      "/api/v1/perf/check-ins/{check_in_id}/summary-draft",
      { params: { path: { check_in_id: id }, header: key() } },
    );
    return data
      ? { draft: data }
      : { error: problemToFormErrors(error).message };
  } catch {
    return { error: UNREACHABLE_MESSAGE };
  }
}

/** The manager discards the draft; true once the backend has recorded it. */
export async function rejectSummaryDraft(
  id: string,
  suggestionId: string,
): Promise<boolean> {
  try {
    const api = await apiClient();
    const { data } = await api.POST(
      "/api/v1/perf/check-ins/{check_in_id}/summary-draft/{suggestion_id}/reject",
      {
        params: {
          path: { check_in_id: id, suggestion_id: suggestionId },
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
 * The organiser sends the summary, or sends it again after a comment (A-32).
 * `suggestionId`: it started from the Feedback Agent's draft.
 */
export async function sendSummary(
  id: string,
  people: { employee: string; manager: string },
  suggestionId: string | null,
  previous: SummaryState,
  formData: FormData,
): Promise<SummaryState> {
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT(
      "/api/v1/perf/check-ins/{check_in_id}/summary",
      {
        params: { path: { check_in_id: id }, header: key() },
        body: {
          ...summaryBody(readForm(formData), people),
          agent_suggestion_id: suggestionId,
        },
      },
    );
    if (!data) return formFailure(previous, {}, error);
  } catch {
    return formUnreachable(previous, {});
  }
  refresh();
  return formSuccess(previous, {}, "Sent. They are asked to confirm it.");
}

/**
 * The employee confirms (optionally with a comment) or comments without
 * confirming. The two forms sit on one page, so their boxes have their own
 * names, the backend's: `comment` and `reason`.
 */
export async function answerSummary(
  id: string,
  kind: "confirm" | "comment",
  previous: AnswerState,
  formData: FormData,
): Promise<AnswerState> {
  const values = readValues(formData, ["comment", "reason"]);
  try {
    const api = await apiClient();
    const params = { path: { check_in_id: id }, header: key() };
    const { data, error } =
      kind === "confirm"
        ? await api.POST("/api/v1/perf/check-ins/{check_in_id}/confirm", {
            params,
            body: { comment: values.comment.trim() || null },
          })
        : await api.POST("/api/v1/perf/check-ins/{check_in_id}/comment", {
            params,
            body: { reason: values.reason },
          });
    if (!data) return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
  refresh();
  return formSuccess(
    previous,
    { comment: "", reason: "" },
    kind === "confirm" ? "Confirmed." : "Sent to your manager.",
  );
}
