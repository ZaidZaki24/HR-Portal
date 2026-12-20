import { z } from "zod";

import type { Choice } from "@/components/forms/form";
import type { components } from "@/lib/api/schema";

import {
  apiSchema,
  optionalNumber,
  optionalText,
  requiredChoice,
  requiredNumber,
  requiredText,
} from "./form-rules";
import { formatPercent } from "./format";

/**
 * The Scorecards screens' data side (plan 2A). Who may enter which scorecard,
 * the 100% rule and every limit are the backend's; the browser checks only
 * the fixed rules (required, number format, length). Weights and levels
 * travel as percentages ("25" is 25%), as typed.
 */

export type ScorecardList = components["schemas"]["ScorecardList"];
export type ScorecardSummary = components["schemas"]["ScorecardOut"];
export type ScorecardDetail = components["schemas"]["ScorecardDetail"];
export type ScorecardLine = components["schemas"]["LineOut"];
export type CreateOption = components["schemas"]["CreateOption"];
type LineBody = components["schemas"]["LineIn"];
type CreateBody = components["schemas"]["ScorecardCreate"];

export const NAME_MAX = 200;
export const SHORT_MAX = 100;
export const UNIT_MAX = 50;

const TYPE_LABELS: Record<ScorecardSummary["type"], string> = {
  JW: "JazzWorld",
  SBU: "SBU",
  FUNCTION: "Function",
  VEON_HQ: "VEON Group",
};

export function typeLabel(type: ScorecardSummary["type"]): string {
  return TYPE_LABELS[type];
}

/** "JazzWorld" for the company scorecard, the unit's name otherwise. */
export function scopeLabel(card: {
  type: ScorecardSummary["type"];
  unit_name: string | null;
}): string {
  return card.type === "JW" ? "JazzWorld" : (card.unit_name ?? "");
}

/** The record's state as a text label, never colour alone (CLAUDE.md section 11). */
export function statusLabel(status: ScorecardSummary["status"]): string {
  return status === "published" ? "Published" : "Draft";
}

/** "25" -> "25%"; empty for none (the shared helper, kept under its old name). */
export const percent = formatPercent;

/** The levels of a line in one phrase: "90% / 100% / 115%", or "" if none. */
export function levels(line: ScorecardLine): string {
  const parts = [
    line.threshold_percent,
    line.target_percent,
    line.stretch_percent,
  ];
  return parts.every((p) => p === null)
    ? ""
    : parts.map((p) => percent(p) || "–").join(" / ");
}

// ---- starting a scorecard -------------------------------------------------------------

/** Each scorecard the person may start, as a choice: "JazzWorld" or "JazzCash (SBU)". */
export function createChoices(options: CreateOption[]): Choice[] {
  return options.map((option) => ({
    value: optionValue(option),
    label:
      option.type === "JW"
        ? "JazzWorld"
        : `${option.unit_name ?? option.owner_unit_ref} (${typeLabel(option.type)})`,
  }));
}

function optionValue(option: CreateOption): string {
  return option.owner_unit_ref
    ? `${option.type}:${option.owner_unit_ref}`
    : option.type;
}

export const CREATE_LABELS = { scope: "Scorecard", name: "Name" } as const;

export function createSchema(choices: readonly Choice[]) {
  return z.object({
    scope: z
      .string()
      .catch("")
      .refine((v) => v !== "", "Required.")
      .refine(
        (v) => v === "" || choices.some((c) => c.value === v),
        "Choose one of the options.",
      ),
    name: requiredText(NAME_MAX),
  });
}

export function createBody(
  planYear: number,
  scope: string,
  name: string,
): CreateBody {
  const [type, unit] = scope.split(":");
  return {
    plan_year: planYear,
    type: type as CreateBody["type"],
    owner_unit_ref: unit ?? null,
    name,
  };
}

// ---- lines ------------------------------------------------------------------------------

export const LINE_FIELDS = [
  "kpi_name",
  "weight_percent",
  "category",
  "category_weight_percent",
  "unit",
  "target_value",
  "threshold_percent",
  "target_percent",
  "stretch_percent",
  "source_system",
  "supports_line_id",
  "better",
  "year_counted",
] as const;

export type LineField = (typeof LINE_FIELDS)[number];

export const LINE_LABELS: Record<LineField, string> = {
  kpi_name: "Measure",
  weight_percent: "Weight (%)",
  category: "Category",
  category_weight_percent: "Category weight (%)",
  unit: "Unit",
  target_value: "Target value",
  threshold_percent: "Threshold (%)",
  target_percent: "Target (%)",
  stretch_percent: "Stretch (%)",
  source_system: "Results come from",
  supports_line_id: "Supports JazzWorld line",
  better: "Better when",
  year_counted: "How the year is counted",
};

/** Whether a measure is better higher or lower (A-69): the slider reads it. */
export const BETTER_CHOICES: readonly Choice[] = [
  { value: "higher", label: "Higher" },
  { value: "lower", label: "Lower" },
];

/** How a line's year is counted from its months (A-139): the forecast reads it. */
export const YEAR_COUNTED_CHOICES: readonly Choice[] = [
  { value: "sum", label: "Sum of the months" },
  { value: "average", label: "Average of the months" },
];

/** Scorecards whose lines name the JazzWorld line they support (A-105). */
export const SUPPORTING_TYPES: readonly string[] = ["SBU", "FUNCTION"];

export const lineSchema = apiSchema<LineBody>()(
  z.object({
    kpi_name: requiredText(NAME_MAX),
    weight_percent: requiredNumber(),
    category: optionalText(SHORT_MAX),
    category_weight_percent: optionalNumber(),
    unit: optionalText(UNIT_MAX),
    target_value: optionalNumber(),
    threshold_percent: optionalNumber(),
    target_percent: optionalNumber(),
    stretch_percent: optionalNumber(),
    source_system: optionalText(SHORT_MAX),
    supports_line_id: optionalText(64),
    better: requiredChoice(["higher", "lower"]),
    year_counted: requiredChoice(["sum", "average"]),
  }),
);

/** A new measure starts as "higher is better" (A-69) and a sum of its months (A-139). */
const NEW_LINE: Partial<Record<LineField, string>> = {
  better: "higher",
  year_counted: "sum",
};

/** The line form's starting values: the line's own, or blank for a new one. */
export function lineDefaults(line?: ScorecardLine): Record<LineField, string> {
  return Object.fromEntries(
    LINE_FIELDS.map((field) => [
      field,
      line ? (line[field] ?? "") : (NEW_LINE[field] ?? ""),
    ]),
  ) as Record<LineField, string>;
}

/**
 * The request body for a new line: blank answers left out. For an edit,
 * every field is sent and a blank optional one is cleared (null).
 */
export function lineBody(
  values: Record<LineField, string>,
  mode: "add" | "edit",
): Record<string, string | null> {
  const body: Record<string, string | null> = {};
  for (const field of LINE_FIELDS) {
    const value = values[field];
    if (value.trim() !== "") body[field] = value;
    else if (mode === "edit") body[field] = null;
  }
  return body;
}

export const RENAME_LABELS = { name: "Name" } as const;

export const renameSchema = apiSchema<
  components["schemas"]["ScorecardRename"]
>()(z.object({ name: requiredText(NAME_MAX) }));
