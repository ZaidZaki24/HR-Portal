import { z } from "zod";

import type { Choice } from "@/components/forms/form";
import type { components } from "@/lib/api/schema";
import {
  apiSchema,
  checkedValues,
  dateLines,
  optionalDate,
  passThrough,
  requiredChoice,
  requiredNumber,
  requiredText,
} from "./form-rules";

/**
 * The Settings screen's data side. Which control a setting gets comes from
 * the backend (`input`); every rule about values (ranges, one limit below the
 * other) is the backend's. Nothing here calculates with a value.
 */

export type SettingRow = components["schemas"]["SettingRow"];
export type SettingInput = SettingRow["input"];
export type SettingChangeRecord = components["schemas"]["SettingChangeRecord"];
type Body = components["schemas"]["SettingChange"];

export const REASON_MAX = 2000;

export const WEEKDAYS: readonly Choice[] = [
  { value: "mon", label: "Monday" },
  { value: "tue", label: "Tuesday" },
  { value: "wed", label: "Wednesday" },
  { value: "thu", label: "Thursday" },
  { value: "fri", label: "Friday" },
  { value: "sat", label: "Saturday" },
  { value: "sun", label: "Sunday" },
];

export const ON_OFF: readonly Choice[] = [
  { value: "true", label: "On" },
  { value: "false", label: "Off" },
];

/** A row's place in the URL (?open=), so an open setting can be linked to. */
export function rowId(row: Pick<SettingRow, "key" | "scope_ref">): string {
  return row.scope_ref ? `${row.key}:${row.scope_ref}` : row.key;
}

/** "Goal Agent: JazzCash" for a per-entity row, the label otherwise. */
export function rowTitle(row: SettingRow): string {
  return row.scope_name ? `${row.label}: ${row.scope_name}` : row.label;
}

export type SettingGroup = SettingRow["group"];

const GROUP_LABELS: Record<SettingGroup, string> = {
  general: "General",
  ai_agents: "AI agents",
};

/** The chip a setting is listed under: the AI agents' switches together (A-45). */
export function groupLabel(group: string): string {
  return GROUP_LABELS[group as SettingGroup] ?? group;
}

/** The change form's fields and labels, in order (ActionForm's `labels`). */
export function settingLabels(row: SettingRow): Record<string, string> {
  const value: Record<string, string> =
    row.input === "date_range"
      ? { "value.opens": "Opens", "value.closes": "Closes" }
      : { value: row.unit ? `${row.label} (${row.unit})` : row.label };
  return { ...value, reason: "Reason" };
}

/** The form's starting values: the value in force, shaped for its control. */
export function settingDefaults(row: SettingRow): Record<string, unknown> {
  const v = row.value as unknown;
  const value =
    row.input === "date_range"
      ? {
          opens: (v as { opens?: string } | null)?.opens ?? "",
          closes: (v as { closes?: string } | null)?.closes ?? "",
        }
      : row.input === "weekdays"
        ? (v as string[])
        : row.input === "dates"
          ? (v as string[]).join("\n")
          : String(v);
  return { value, scope_ref: row.scope_ref ?? "", reason: "" };
}

/** The fixed rules for one setting's form (form-rules.ts). */
export function settingSchema(input: SettingInput) {
  const value = {
    date_range: z.object({ opens: optionalDate(), closes: optionalDate() }),
    percent: requiredNumber(),
    number: requiredNumber(),
    weekdays: checkedValues(),
    dates: dateLines(),
    on_off: requiredChoice(["true", "false"]),
  }[input];
  return apiSchema<Body>()(
    z.object({
      value,
      scope_ref: passThrough(),
      reason: requiredText(REASON_MAX),
    }),
  );
}

type Read = {
  get: (name: string) => string;
  getAll: (name: string) => string[];
};

/**
 * The request body from the form as submitted. Values go as typed (the
 * backend converts and checks them); lists are read from their controls.
 * A date range left wholly blank clears the setting.
 */
export function settingBody(
  input: SettingInput,
  scopeRef: string | null,
  read: Read,
): Body {
  let value: Body["value"];
  if (input === "date_range") {
    const opens = read.get("value.opens").trim();
    const closes = read.get("value.closes").trim();
    value =
      opens === "" && closes === ""
        ? null
        : {
            ...(opens ? { opens } : {}),
            ...(closes ? { closes } : {}),
          };
  } else if (input === "weekdays") {
    value = read.getAll("value");
  } else if (input === "dates") {
    value = read
      .get("value")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
  } else {
    value = read.get("value");
  }
  return { value, scope_ref: scopeRef, reason: read.get("reason") };
}

/** Reads a FormData the way settingBody expects. */
export function readForm(formData: FormData): Read {
  return {
    get: (name) => {
      const v = formData.get(name);
      return typeof v === "string" ? v : "";
    },
    getAll: (name) =>
      formData.getAll(name).filter((v): v is string => typeof v === "string"),
  };
}
