"use server";

import { refresh } from "next/cache";

import { apiClient } from "@/lib/api/server";
import {
  formFailure,
  formSuccess,
  formUnreachable,
  type FormState,
} from "@/lib/forms";
import { readForm, settingBody, type SettingInput } from "@/lib/settings";

export type SettingTarget = {
  key: string;
  scopeRef: string | null;
  /** The value in force when the form opened; a stale one is refused (412). */
  etag: string;
  input: SettingInput;
};

export type SettingFormState = FormState<Record<string, string>>;

/**
 * Change one setting. Who may (the CPO) and every rule about the value are
 * the backend's; this sends the answers and turns a refusal into messages.
 * On success the page is refreshed, so the list and the history show the
 * new value.
 */
export async function changeSetting(
  target: SettingTarget,
  previous: SettingFormState,
  formData: FormData,
): Promise<SettingFormState> {
  const values: Record<string, string> = {};
  try {
    const api = await apiClient();
    const { data, error } = await api.PUT("/api/v1/settings/{key}", {
      params: {
        path: { key: target.key },
        header: {
          // A repeat of this request (a retried connection) is done once.
          "idempotency-key": crypto.randomUUID(),
          "if-match": target.etag,
        },
      },
      body: settingBody(target.input, target.scopeRef, readForm(formData)),
    });
    if (data) {
      refresh();
      return formSuccess(
        previous,
        values,
        `Saved. ${data.display} is in force now.`,
      );
    }
    return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
}
