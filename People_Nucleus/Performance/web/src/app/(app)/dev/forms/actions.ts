"use server";

import type { components } from "@/lib/api/schema";
import { apiClient } from "@/lib/api/server";
import {
  bodyFrom,
  formFailure,
  formSuccess,
  formUnreachable,
  readValues,
  type FormState,
} from "@/lib/forms";

import { SAMPLE_FIELDS, type SampleValues } from "./fields";

type Body = components["schemas"]["DevFormCheck-Input"];

/**
 * Sends the sample form to the backend's dev form check, which checks it and
 * stores nothing. The pattern every form's action follows: read the answers,
 * send them, turn a refusal into messages. Who may do this is decided by the
 * backend on the call itself (sign-in and access), not here.
 */
export async function checkSampleForm(
  previous: FormState<SampleValues>,
  formData: FormData,
): Promise<FormState<SampleValues>> {
  const values = readValues(formData, SAMPLE_FIELDS);
  try {
    const api = await apiClient();
    // Blank answers are left out; the backend reports what is missing.
    const { data, error } = await api.POST("/api/v1/dev/form-check", {
      body: bodyFrom(values) as Body,
    });
    if (data) {
      return formSuccess(
        previous,
        values,
        "The backend accepted these answers. Nothing was saved.",
      );
    }
    return formFailure(previous, values, error);
  } catch {
    return formUnreachable(previous, values);
  }
}
