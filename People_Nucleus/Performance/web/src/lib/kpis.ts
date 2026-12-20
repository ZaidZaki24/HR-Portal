import { z } from "zod";

import type { Choice, ChoiceGroup } from "@/components/forms/form";
import type { components } from "@/lib/api/schema";

import {
  apiSchema,
  optionalDate,
  optionalNumber,
  optionalText,
  passThrough,
  requiredChoice,
  requiredText,
} from "./form-rules";
import {
  EVIDENCE_MAX,
  KPI_TYPES,
  NAME_MAX,
  UNIT_MAX,
  type ParentOption,
} from "./team-kpis";

/**
 * The individual KPI screens' data side (plan 2B). Who may do what, the KPI
 * content rules, the parent rule and the weight limits and total (P-01,
 * DM-07; run-time settings) are the backend's; the browser checks only
 * required fields, number and date format, and length.
 */

export type Kpi = components["schemas"]["KpiOut"];
export type KpiDetail = components["schemas"]["KpiDetail"];
export type KpiVersion = components["schemas"]["VersionOut"];
export type KpiMove = components["schemas"]["MoveOut"];
export type KpiProgress = components["schemas"]["ProgressOut"];
export type WeightSummary = components["schemas"]["WeightSummary"];
type Body = components["schemas"]["KpiBody"];
type ParentRef = components["schemas"]["ParentRef"];

// ---- words for states -------------------------------------------------------

/** The KPI's state as words (never colour alone), for whoever is looking. */
export function stateText(
  kpi: Pick<Kpi, "status" | "in_force" | "last_move" | "closed_reason">,
): string {
  switch (kpi.status) {
    case "drafted":
      return kpi.last_move?.from_state === "submitted" ? "Sent back" : "Draft";
    case "submitted":
      return kpi.in_force
        ? "Change waiting for agreement"
        : "Waiting for agreement";
    case "agreed":
    case "active":
      return "Active";
    default:
      return kpi.closed_reason === "discarded" ? "Discarded" : "Closed";
  }
}

const VERSION_STATE_TEXT: Record<KpiVersion["state"], string> = {
  in_force: "In force",
  superseded: "Replaced",
  pending: "Waiting",
  not_agreed: "Not agreed",
};

export function versionStateText(state: KpiVersion["state"]): string {
  return VERSION_STATE_TEXT[state];
}

const STATE_NAMES: Record<string, string> = {
  drafted: "Draft",
  submitted: "Submitted",
  agreed: "Agreed",
  active: "Active",
  closed: "Closed",
};

/** "Draft to Submitted", or "Created as Draft" for the first move. */
export function moveText(move: Pick<KpiMove, "from_state" | "to_state">) {
  const to = STATE_NAMES[move.to_state] ?? move.to_state;
  if (move.from_state === null || move.from_state === undefined) {
    return `Created as ${to}`;
  }
  return `${STATE_NAMES[move.from_state] ?? move.from_state} to ${to}`;
}

const CONFIDENCE = ["on_track", "at_risk", "off_track"] as const;

export const CONFIDENCE_CHOICES: readonly Choice[] = [
  { value: "on_track", label: "On track" },
  { value: "at_risk", label: "At risk" },
  { value: "off_track", label: "Off track" },
];

export function confidenceText(confidence: string): string {
  return (
    CONFIDENCE_CHOICES.find((c) => c.value === confidence)?.label ?? confidence
  );
}

/** "400 merchants", or "" when there is no value. Shown as the API sent it. */
export function measureText(
  value: string | null | undefined,
  unit: string | null | undefined,
): string {
  if (value === null || value === undefined || value === "") return "";
  return unit ? `${value} ${unit}` : value;
}

/** "65% allocated, 35% unallocated, 10% in drafts." The API's own figures. */
export function weightText(weights: WeightSummary): string {
  const parts = [
    `${weights.allocated_percent}% allocated`,
    `${weights.unallocated_percent}% unallocated`,
  ];
  if (weights.drafted_percent !== "0") {
    parts.push(`${weights.drafted_percent}% in drafts`);
  }
  return `${parts.join(", ")}.`;
}

export function weightLimitsText(weights: WeightSummary): string {
  return `Each KPI takes between ${weights.min_each_percent}% and ${weights.max_each_percent}%.`;
}

// ---- parents ----------------------------------------------------------------

/**
 * A parent as one select value: "scorecard_line:<id>", "team_kpi:<id>" or
 * "kpi:<id>" (a goal of the person's manager, A-105).
 */
export function parentValue(
  parent: Pick<ParentRef, "type" | "id"> | null | undefined,
): string {
  return parent ? `${parent.type}:${parent.id}` : "";
}

const PARENT_TYPES: ParentRef["type"][] = ["scorecard_line", "team_kpi", "kpi"];

export function parentRef(value: string | undefined): ParentRef | undefined {
  const [type, id] = (value ?? "").split(":");
  const known = PARENT_TYPES.find((t) => t === type);
  if (!known || !id) {
    return undefined;
  }
  return { type: known, id };
}

/** The group the API puts a manager's goals in (A-105). */
const MANAGER_GOALS = "Your manager's goals";

/**
 * The manager's goals first (A-105), then scorecard lines grouped by
 * scorecard, then the team KPIs the person may link to.
 */
export function parentGroups(parents: ParentOption[]): ChoiceGroup[] {
  const managers: Choice[] = [];
  const groups = new Map<string, Choice[]>();
  const teams: Choice[] = [];
  for (const parent of parents) {
    if (parent.type === "kpi" || parent.path[0] === MANAGER_GOALS) {
      managers.push({ value: parentValue(parent), label: parent.name });
      continue;
    }
    if (parent.type === "team_kpi") {
      const line = parent.path[1];
      teams.push({
        value: parentValue(parent),
        label: line ? `${parent.name} (${line})` : parent.name,
      });
      continue;
    }
    const scorecard = parent.path[0] ?? "";
    const list = groups.get(scorecard) ?? [];
    list.push({ value: parentValue(parent), label: parent.name });
    groups.set(scorecard, list);
  }
  const found = [...groups].map(([label, choices]) => ({ label, choices }));
  return [
    ...(managers.length > 0
      ? [{ label: MANAGER_GOALS, choices: managers }]
      : []),
    ...found,
    ...(teams.length > 0 ? [{ label: "Team KPIs", choices: teams }] : []),
  ];
}

// ---- the KPI form -----------------------------------------------------------

export const KPI_FIELDS = [
  "content.kpi_type",
  "content.name",
  "content.parent",
  "content.weight_percent",
  "content.unit",
  "content.baseline",
  "content.threshold",
  "content.target",
  "content.stretch",
  "content.due_date",
  "content.evidence_source",
  "reason",
] as const;

export type KpiField = (typeof KPI_FIELDS)[number];
export type KpiValues = Record<KpiField, string>;

export const KPI_LABELS: Record<KpiField, string> = {
  "content.kpi_type": "Kind of KPI",
  "content.name": "KPI",
  "content.parent": "Links to",
  "content.weight_percent": "Weight (%)",
  "content.unit": "Unit",
  "content.baseline": "Baseline",
  "content.threshold": "Threshold",
  "content.target": "Target",
  "content.stretch": "Stretch",
  "content.due_date": "Due date",
  "content.evidence_source": "Evidence",
  reason: "Reason for the change",
};

export const REASON_MAX = 1000;

const contentSchema = apiSchema<Body>()(
  z.object({
    kpi_type: requiredChoice(KPI_TYPES),
    name: requiredText(NAME_MAX),
    parent: passThrough().transform(parentRef),
    weight_percent: optionalNumber(),
    unit: optionalText(UNIT_MAX),
    baseline: optionalNumber(),
    threshold: optionalNumber(),
    target: optionalNumber(),
    stretch: optionalNumber(),
    due_date: optionalDate(),
    evidence_source: optionalText(EVIDENCE_MAX),
  }),
);

/** A draft may be incomplete; what a submitted KPI needs is the backend's to say. */
export const kpiSchema = z.object({
  content: contentSchema,
  reason: optionalText(REASON_MAX),
});

/** The request's content: blank answers left out, so the backend reports what is missing. */
export function kpiContent(values: KpiValues): Body {
  const content: Record<string, unknown> = {};
  for (const field of KPI_FIELDS) {
    if (!field.startsWith("content.")) continue;
    const value = values[field];
    if (value.trim() === "") continue;
    const name = field.slice("content.".length);
    content[name] = name === "parent" ? parentRef(value) : value;
  }
  return content as unknown as Body;
}

/** The form's starting answers, from the version being edited. */
export function kpiDefaults(version?: KpiVersion): Record<string, unknown> {
  const c = version?.content;
  return {
    content: {
      kpi_type: c?.kpi_type ?? "quant_up",
      name: c?.name ?? "",
      parent: parentValue(version?.parent),
      weight_percent: version?.weight_percent ?? "",
      unit: c?.unit ?? "",
      baseline: c?.baseline ?? "",
      threshold: c?.threshold ?? "",
      target: c?.target ?? "",
      stretch: c?.stretch ?? "",
      due_date: c?.due_date ?? "",
      evidence_source: c?.evidence_source ?? "",
    },
    reason: "",
  };
}

// ---- notes and progress -----------------------------------------------------

export const reasonSchema = z.object({ reason: requiredText(REASON_MAX) });

export const PROGRESS_FIELDS = [
  "period",
  "actual",
  "confidence",
  "evidence_url",
] as const;

export type ProgressValues = Record<(typeof PROGRESS_FIELDS)[number], string>;

export const PROGRESS_LABELS: Record<(typeof PROGRESS_FIELDS)[number], string> =
  {
    period: "Month",
    actual: "Actual",
    confidence: "Confidence",
    evidence_url: "Evidence link",
  };

export const EVIDENCE_URL_MAX = 2000;

export const progressSchema = z.object({
  period: requiredText(10),
  actual: optionalNumber(),
  confidence: requiredChoice(CONFIDENCE),
  evidence_url: optionalText(EVIDENCE_URL_MAX),
});

const MONTH = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

/** "January 2027" for "2027-01-01". */
export function monthText(period: string): string {
  return MONTH.format(new Date(`${period}T00:00:00Z`));
}

/** The twelve months of a plan year, as the progress form's choices. */
export function monthChoices(planYear: number): Choice[] {
  return Array.from({ length: 12 }, (_, index) => {
    const value = `${planYear}-${String(index + 1).padStart(2, "0")}-01`;
    return { value, label: monthText(value) };
  });
}
