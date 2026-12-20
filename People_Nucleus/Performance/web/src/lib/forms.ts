import type { components } from "@/lib/api/schema";

/**
 * The form pattern's data side (CONTRIBUTING.md, "Forms").
 *
 * The backend checks every answer and owns every rule; the web app never
 * repeats a rule. A Server Action sends the answers, and when the backend
 * refuses them its problem details (docs/api_contract.md, "Errors") become a
 * FormState: one message for the form and messages per field. The answers
 * travel back in the state so the form shows them again.
 */

export type Problem = components["schemas"]["Problem"];

/** What a form sends, by field name. Every value is the text as typed. */
export type FormValues = Record<string, string>;

/** Messages per field, by the field's path in the request body ("content.target"). */
export type FieldErrors = Record<string, string[]>;

export type FormState<V extends FormValues = FormValues> = {
  status: "idle" | "error" | "success";
  /** For the whole form: what went wrong, or what happened on success. */
  message?: string;
  fieldErrors: FieldErrors;
  values: V;
  /** Increases on every answer, so the form can react to each one (focus, announce). */
  attempt: number;
};

export function initialFormState<V extends FormValues>(
  values: V,
): FormState<V> {
  return { status: "idle", fieldErrors: {}, values, attempt: 0 };
}

export const UNREACHABLE_MESSAGE =
  "The service is not responding. Your answers are kept; try again in a few minutes.";

const GENERIC_MESSAGE =
  "Something went wrong. Your answers are kept; try again.";

/** 5xx codes whose `detail` the backend wrote for the person to read. */
const WORDED_FOR_PEOPLE = new Set(["agent_unavailable"]);

export function isProblem(value: unknown): value is Problem {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.code === "string" &&
    typeof v.status === "number" &&
    typeof v.title === "string"
  );
}

/**
 * Turn whatever the backend answered into messages for a form. Anything that
 * is not a problem (an HTML error page from a proxy, say) gets a general
 * message; nothing from it is shown.
 */
export function problemToFormErrors(error: unknown): {
  message: string;
  fieldErrors: FieldErrors;
} {
  if (!isProblem(error)) {
    return { message: GENERIC_MESSAGE, fieldErrors: {} };
  }
  const fieldErrors: FieldErrors = {};
  for (const { field, message } of error.errors ?? []) {
    (fieldErrors[field] ??= []).push(message);
  }
  if (error.status === 401) {
    return {
      message:
        "You are no longer signed in. Sign in again; your answers are kept.",
      fieldErrors,
    };
  }
  // A server error reveals nothing, except where the backend has worded the
  // answer for the person (the Goal Agent's provider could not answer).
  if (error.status >= 500 && !WORDED_FOR_PEOPLE.has(error.code)) {
    return { message: GENERIC_MESSAGE, fieldErrors };
  }
  return { message: error.detail || error.title, fieldErrors };
}

export function formFailure<V extends FormValues>(
  previous: FormState<V>,
  values: V,
  error: unknown,
): FormState<V> {
  return {
    status: "error",
    ...problemToFormErrors(error),
    values,
    attempt: previous.attempt + 1,
  };
}

export function formUnreachable<V extends FormValues>(
  previous: FormState<V>,
  values: V,
): FormState<V> {
  return {
    status: "error",
    message: UNREACHABLE_MESSAGE,
    fieldErrors: {},
    values,
    attempt: previous.attempt + 1,
  };
}

export function formSuccess<V extends FormValues>(
  previous: FormState<V>,
  values: V,
  message: string,
): FormState<V> {
  return {
    status: "success",
    message,
    fieldErrors: {},
    values,
    attempt: previous.attempt + 1,
  };
}

/** The named fields as typed, "" for a missing one. Files are ignored. */
export function readValues<K extends string>(
  formData: FormData,
  names: readonly K[],
): Record<K, string> {
  const values = {} as Record<K, string>;
  for (const name of names) {
    const value = formData.get(name);
    values[name] = typeof value === "string" ? value : "";
  }
  return values;
}

/**
 * The request body for the backend: blank answers are left out, so the
 * backend reports a required one as missing and treats an optional one as
 * not given. Nothing is trimmed or converted here; the backend does that.
 */
export function bodyFrom(values: FormValues): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value.trim() !== ""),
  );
}

export type SummaryItem = {
  /** Link target: the field's input, when the field is on the form. */
  href?: string;
  text: string;
};

/**
 * The error summary's lines, in the form's field order: "Weight: Must be
 * between 5% and 40%." linking to the field. Errors for fields the form does
 * not show come last, as plain text.
 */
export function summaryItems(
  fieldErrors: FieldErrors,
  labels: Readonly<Record<string, string>>,
  scope?: string,
): SummaryItem[] {
  const onForm = Object.keys(labels).flatMap((field) =>
    (fieldErrors[field] ?? []).map((message) => ({
      href: `#${fieldId(field, scope)}`,
      text: `${labels[field]}: ${message}`,
    })),
  );
  const elsewhere = Object.entries(fieldErrors)
    .filter(([field]) => !(field in labels))
    .flatMap(([, messages]) => messages.map((text) => ({ text })));
  return [...onForm, ...elsewhere];
}

/**
 * The id of a field's input, so the error summary can link to it. `scope`
 * keeps two forms on one screen with a field of the same name ("reason")
 * from sharing an id.
 */
export function fieldId(name: string, scope?: string): string {
  const safe = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, "-");
  return scope ? `field-${safe(scope)}-${safe(name)}` : `field-${safe(name)}`;
}

/**
 * The seconds an ElapsedField added to a form (the 3-minute measure, plan
 * 3A), if any and sensible; the backend checks it again.
 */
export function elapsedFrom(formData: FormData): number | undefined {
  const value = Number(formData.get("elapsed_seconds"));
  return Number.isInteger(value) && value >= 1 && value <= 86_400
    ? value
    : undefined;
}
