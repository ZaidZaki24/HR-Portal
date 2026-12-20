import { z } from "zod";

import type { Choice, ChoiceGroup } from "@/components/forms/form";
import type { components } from "@/lib/api/schema";

import {
  apiSchema,
  optionalDate,
  optionalNumber,
  optionalText,
  requiredChoice,
  requiredNumber,
  requiredText,
} from "./form-rules";

/**
 * The team KPI screens' data side (plan 2A, R-01). Who may create and give
 * one, the KPI content rules (target required, threshold below target …)
 * and the weight limits (P-01, run-time settings) are the backend's; the
 * browser checks only required fields, number and date format, and length.
 */

export type TeamKpiList = components["schemas"]["TeamKpiList"];
export type TeamKpi = components["schemas"]["TeamKpiOut"];
export type TeamKpiDetail = components["schemas"]["TeamKpiDetail"];
export type CreateScope = components["schemas"]["CreateScope"];
export type ParentOption = components["schemas"]["ParentOption"];
export type Candidate = components["schemas"]["Candidate"];
export type GiveResult = components["schemas"]["GiveResult"];
type Content = components["schemas"]["KpiContent-Input"];
type CreateBody = components["schemas"]["TeamKpiCreate"];

export const KPI_TYPES = [
  "quant_up",
  "quant_down",
  "milestone",
  "qualitative",
] as const;

export const KPI_TYPE_CHOICES: readonly Choice[] = [
  { value: "quant_up", label: "Higher is better" },
  { value: "quant_down", label: "Lower is better" },
  { value: "milestone", label: "Milestone (done by a date)" },
  { value: "qualitative", label: "Qualitative, with evidence" },
];

export function kpiTypeLabel(type: string): string {
  return KPI_TYPE_CHOICES.find((c) => c.value === type)?.label ?? type;
}

/** "Your line" or "Across JazzCash". */
export function scopeText(
  team: Pick<TeamKpi, "assign_scope" | "unit_name">,
): string {
  return team.assign_scope === "line"
    ? "Your line"
    : `Across ${team.unit_name ?? "the unit"}`;
}

/** "For your line" / "For everyone in JazzCash" choices, from what the person may create. */
export function scopeChoices(scopes: CreateScope[]): Choice[] {
  return scopes.map((scope) => ({
    value: scope.unit_ref ? `unit:${scope.unit_ref}` : "line",
    label:
      scope.assign_scope === "line"
        ? "People in your line"
        : `Everyone in ${scope.unit_name ?? scope.unit_ref}`,
  }));
}

/** Scorecard lines, grouped by scorecard, for the parent select. */
export function parentGroups(parents: ParentOption[]): ChoiceGroup[] {
  const groups = new Map<string, Choice[]>();
  for (const parent of parents) {
    if (parent.type !== "scorecard_line") continue;
    const scorecard = parent.path[0] ?? "";
    const list = groups.get(scorecard) ?? [];
    list.push({ value: parent.id, label: parent.name });
    groups.set(scorecard, list);
  }
  return [...groups].map(([label, choices]) => ({ label, choices }));
}

export const CREATE_FIELDS = [
  "scope",
  "parent_line_id",
  "content.kpi_type",
  "content.name",
  "content.unit",
  "content.baseline",
  "content.threshold",
  "content.target",
  "content.stretch",
  "content.due_date",
  "content.evidence_source",
] as const;

export type CreateValues = Record<(typeof CREATE_FIELDS)[number], string>;

export const CREATE_LABELS: Record<(typeof CREATE_FIELDS)[number], string> = {
  scope: "Given to",
  parent_line_id: "Scorecard line it supports",
  "content.kpi_type": "Kind of KPI",
  "content.name": "KPI",
  "content.unit": "Unit",
  "content.baseline": "Baseline",
  "content.threshold": "Threshold",
  "content.target": "Target",
  "content.stretch": "Stretch",
  "content.due_date": "Due date",
  "content.evidence_source": "Evidence",
};

export const NAME_MAX = 300;
export const UNIT_MAX = 50;
export const EVIDENCE_MAX = 500;

const contentSchema = apiSchema<Content>()(
  z.object({
    kpi_type: requiredChoice(KPI_TYPES),
    name: requiredText(NAME_MAX),
    unit: optionalText(UNIT_MAX),
    baseline: optionalNumber(),
    threshold: optionalNumber(),
    target: optionalNumber(),
    stretch: optionalNumber(),
    due_date: optionalDate(),
    evidence_source: optionalText(EVIDENCE_MAX),
  }),
);

export function createSchema(scopes: readonly Choice[]) {
  return z.object({
    scope: requiredChoice(
      scopes.map((s) => s.value) as unknown as readonly [string, ...string[]],
    ),
    parent_line_id: requiredText(64),
    content: contentSchema,
  });
}

/** The request body: blank answers left out, so the backend reports what is missing. */
export function createBody(planYear: number, values: CreateValues): CreateBody {
  const content: Record<string, string> = {};
  for (const field of CREATE_FIELDS) {
    if (!field.startsWith("content.")) continue;
    const value = values[field];
    if (value.trim() !== "") content[field.slice("content.".length)] = value;
  }
  const unit = values.scope.startsWith("unit:")
    ? values.scope.slice("unit:".length)
    : null;
  return {
    plan_year: planYear,
    assign_scope: unit ? "unit" : "line",
    unit_ref: unit,
    parent_line_id: values.parent_line_id,
    content: content as unknown as Content,
  };
}

export const GIVE_LABELS = {
  weight_percent: "Weight for each person (%)",
} as const;

export const giveSchema = z.object({ weight_percent: requiredNumber() });
