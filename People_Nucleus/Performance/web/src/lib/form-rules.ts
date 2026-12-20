import { z } from "zod";

/**
 * The fixed rules a form checks in the browser before sending (T-13, owner,
 * 7 Oct 2026): required, number and date format, length and choices. They
 * catch a slip without a round trip; the backend checks everything again and
 * its answer is the one that counts.
 *
 * Two rules keep the two sides from disagreeing:
 * - The browser never refuses an answer the backend would accept. Where the
 *   backend is more lenient (numbers in Urdu digits, "1e2"), so is this.
 *   Rules the browser cannot match exactly (decimal places, total digits)
 *   are left to the backend.
 * - Limits that are run-time settings (weight 5–40%, the goal-setting window)
 *   are never checked here, so the browser cannot hold an out-of-date limit.
 *
 * Messages are the backend's own (backend/app/platform/problems.py,
 * _FIELD_MESSAGES), so an error reads the same whichever side caught it.
 */

/** The form's message when the browser check fails; the backend's own words. */
export const CLIENT_CHECK_MESSAGE = "Some answers need changing.";

export const MESSAGES = {
  required: "Required.",
  number: "Enter a number.",
  date: "Enter a date.",
  choice: "Choose one of the options.",
  tooLong: (max: number) => `Too long: at most ${max} characters.`,
} as const;

/**
 * What the backend's decimal parser accepts: any Unicode digits and an
 * exponent. It drops every "_" first, wherever it is ("1_000", "_1"), so this
 * does too.
 */
const NUMBER =
  /^[+-]?(?:\p{Nd}+(?:\.\p{Nd}*)?|\.\p{Nd}+)(?:[eE][+-]?\p{Nd}+)?$/u;

function isNumber(text: string): boolean {
  return NUMBER.test(text.replaceAll("_", ""));
}

/** Characters as the backend counts them (an emoji is one, not two). */
function length(text: string): number {
  return [...text].length;
}

function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = text.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** A blank answer to an optional field is "not given", as `bodyFrom` sends it. */
function blankToUndefined(text: string): string | undefined {
  return text.trim() === "" ? undefined : text;
}

// Every field arrives as the text typed (or "" when untouched).
const answer = z.string().catch("");

/** Required text, trimmed, at most `max` characters. */
export function requiredText(max: number) {
  return answer
    .transform((text) => text.trim())
    .refine((text) => text !== "", MESSAGES.required)
    .refine((text) => length(text) <= max, MESSAGES.tooLong(max));
}

/** Optional text, trimmed, at most `max` characters. */
export function optionalText(max: number) {
  return answer
    .transform((text) => blankToUndefined(text)?.trim())
    .refine(
      (text) => text === undefined || length(text) <= max,
      MESSAGES.tooLong(max),
    );
}

/** A required number, sent as typed (decimals travel as strings). */
export function requiredNumber() {
  return answer
    .transform((text) => text.trim())
    .refine((text) => text !== "", MESSAGES.required)
    .refine((text) => text === "" || isNumber(text), MESSAGES.number);
}

export function optionalNumber() {
  return answer
    .transform((text) => blankToUndefined(text)?.trim())
    .refine((text) => text === undefined || isNumber(text), MESSAGES.number);
}

/** A required date from <input type="date">: YYYY-MM-DD. */
export function requiredDate() {
  return answer
    .refine((text) => text.trim() !== "", MESSAGES.required)
    .refine((text) => text.trim() === "" || isDate(text), MESSAGES.date);
}

/** A date from <input type="date">: YYYY-MM-DD. */
export function optionalDate() {
  return answer
    .transform(blankToUndefined)
    .refine((text) => text === undefined || isDate(text), MESSAGES.date);
}

/** One of a closed list, as radio buttons send it. */
export function requiredChoice<const T extends readonly [string, ...string[]]>(
  values: T,
) {
  return answer
    .refine((text) => text !== "", MESSAGES.required)
    .refine((text) => text === "" || values.includes(text), MESSAGES.choice)
    .transform((text) => text as T[number]);
}

/**
 * Dates typed one per line (YYYY-MM-DD), as a list. Blank lines are ignored;
 * an error names its line, as the backend's does ("Line 2: Enter a date.").
 */
export function dateLines() {
  return answer
    .transform((text) =>
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== ""),
    )
    .superRefine((lines, context) => {
      lines.forEach((line, index) => {
        if (!isDate(line)) {
          context.addIssue({
            code: "custom",
            message: `Line ${index + 1}: ${MESSAGES.date}`,
          });
        }
      });
    });
}

/** The values of a group of checkboxes, as a list (none ticked is an empty list). */
export function checkedValues() {
  return z
    .unknown()
    .transform((value): string[] =>
      Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : typeof value === "string" && value !== ""
          ? [value]
          : [],
    );
}

/**
 * One chosen file (FileField), as the browser holds it: a FileList. The fixed
 * rules only: a file is chosen, its name ends in one of `extensions`, and it
 * is no larger than `maxBytes`. What is inside is the backend's to check.
 */
export function chosenFile(
  extensions: readonly string[],
  maxBytes: number,
  wrongType: string,
  tooLarge: string,
) {
  const first = (value: unknown): File | undefined => {
    const list = value as { length?: number; 0?: File } | undefined;
    return list && typeof list.length === "number" && list.length > 0
      ? list[0]
      : undefined;
  };
  return z
    .unknown()
    .refine((value) => first(value) !== undefined, MESSAGES.required)
    .refine((value) => {
      const file = first(value);
      return (
        !file || extensions.some((ext) => file.name.toLowerCase().endsWith(ext))
      );
    }, wrongType)
    .refine((value) => {
      const file = first(value);
      return !file || file.size <= maxBytes;
    }, tooLarge);
}

/** A value the form carries without asking for it, sent as is. */
export function passThrough() {
  return answer.transform(blankToUndefined);
}

type SameKeys<A, B> = [
  Exclude<keyof A, keyof B>,
  Exclude<keyof B, keyof A>,
] extends [never, never]
  ? true
  : false;

/**
 * Ties a form's schema to the request body the API expects, from the
 * generated types. If the backend adds, removes or retypes a field, the form
 * stops type-checking (`npm run typecheck`) until the schema is changed too:
 *
 *   const schema = apiSchema<Body>()(z.object({ ... }));
 */
export function apiSchema<Body>() {
  return <S extends z.ZodType<Body, Record<string, unknown>>>(
    schema: S &
      (SameKeys<z.output<S>, Body> extends true
        ? unknown
        : { error: "The schema's fields differ from the API's request body" }),
  ): S => schema;
}
