import { z } from "zod";

import type { Choice } from "@/components/forms/form";
import type { components } from "@/lib/api/schema";

import { requiredText } from "./form-rules";

/**
 * The Reward rules screens' data side (plan R3-1A; F53; A-155 to A-164).
 *
 * Each rule kind is shown and edited through one spec: its single values and
 * its lists of rows, each column with a label and a kind of control. The
 * browser sends what was typed, as text, at the path the backend reads it
 * from ("content.rows.2.target_percent"), so the backend's error for a cell
 * lands beside that cell. Every rule (ranges, sums to 100%, which values are
 * still missing) is the backend's; nothing here calculates with a value.
 */

export type PlanYear = components["schemas"]["PlanYearOut"];
export type PlanYearSummary = components["schemas"]["PlanYearSummary"];
export type Rule = components["schemas"]["RuleOut"];
export type RuleKind = Rule["kind"];
export type RuleVersion = components["schemas"]["RuleVersionOut"];
export type Approval = components["schemas"]["ApprovalOut"];
export type Gate = components["schemas"]["GateOut"];
export type ReplayRun = components["schemas"]["ReplayRunOut"];
export type Calculation = components["schemas"]["CalculationOut"];

export const REASON_MAX = 1000;
export const REFERENCE_MAX = 500;

export const STATUS_LABELS: Record<PlanYear["status"], string> = {
  draft: "Draft",
  approved: "Approved",
  closed: "Closed",
};

export const APPROVAL_STATE_LABELS: Record<Approval["state"], string> = {
  recorded: "Recorded",
  out_of_date: "Out of date",
  missing: "Not recorded",
};

export const BODIES: readonly Choice[] = [
  { value: "people_committee", label: "People Committee" },
  { value: "cpo", label: "CPO" },
  { value: "cfo", label: "CFO" },
];

export const ITEMS: readonly Choice[] = [
  { value: "bonus_framework", label: "Bonus framework" },
  { value: "scorecards", label: "Scorecards" },
  { value: "salary_review_budget", label: "Salary-review budget" },
];

export function bodyLabel(body: string | null | undefined): string {
  return BODIES.find((b) => b.value === body)?.label ?? "";
}

const GATE_LABELS: Record<Gate["checks"][number]["name"], string> = {
  plan_year: "Plan year approved",
  scorecards: "Scorecards locked",
  ratings: "Ratings locked",
};

export function gateLabel(name: Gate["checks"][number]["name"]): string {
  return GATE_LABELS[name];
}

// ---- the specs --------------------------------------------------------------

type ColumnKind = "text" | "number" | "choice" | "list" | "parts";

export type Column = {
  key: string;
  label: string;
  kind: ColumnKind;
  choices?: readonly Choice[];
  /** Shown for a blank cell in the read view. */
  blank?: string;
  /**
   * The backend's schema needs it (no default), so the editor drops
   * "(optional)"; in a list, within a row that is kept. Mirrors
   * `app/reward/rules.py`; the backend's check is the one that counts.
   */
  required?: true;
};

export type ListSpec = { path: string; title: string; columns: Column[] };
export type ScalarSpec = Column;
export type RuleSpec = { scalars: ScalarSpec[]; lists: ListSpec[] };

const RATINGS: readonly Choice[] = ["EE", "ME", "NI", "U"].map((v) => ({
  value: v,
  label: v,
}));
const TIERS: readonly Choice[] = [
  { value: "PRES", label: "CXO / President" },
  { value: "CFO", label: "CFO" },
  { value: "ELT", label: "Rest of the ELT" },
  { value: "ENTITY_ELT", label: "Unit leadership team" },
  { value: "L5", label: "L5" },
  { value: "L4", label: "L4" },
  { value: "L1_3", label: "L1–L3" },
];
const YES_NO: readonly Choice[] = [
  { value: "true", label: "Yes" },
  { value: "false", label: "No" },
];

/** The parts of a bonus mix, in the words of section 9. */
const PARTS: Record<string, string> = {
  JW: "JazzWorld",
  SBU: "Unit",
  FUNCTION: "Function",
  VEON_HQ: "VEON Group",
  INDIVIDUAL: "Individual",
};

export const SPECS: Record<RuleKind, RuleSpec> = {
  rating_scale: {
    scalars: [],
    lists: [
      {
        path: "rows",
        title: "Ratings",
        columns: [
          {
            key: "code",
            required: true,
            label: "Rating",
            kind: "choice",
            choices: RATINGS,
          },
          {
            key: "order",
            required: true,
            label: "Order (1 highest)",
            kind: "number",
          },
          {
            key: "sti_multiplier_percent",
            label: "Bonus individual part (%)",
            kind: "number",
            blank: "—",
          },
          {
            key: "sti_flat_min_salaries",
            label: "Flat from (salaries)",
            kind: "number",
            blank: "—",
          },
          {
            key: "sti_flat_max_salaries",
            label: "Flat to (salaries)",
            kind: "number",
            blank: "—",
          },
          {
            key: "asr_eligible",
            required: true,
            label: "Salary review",
            kind: "choice",
            choices: YES_NO,
          },
        ],
      },
    ],
  },
  sti_tiers: {
    scalars: [],
    lists: [
      {
        path: "rows",
        title: "Targets",
        columns: [
          {
            key: "entity_ref",
            label: "Entity",
            kind: "text",
            blank: "Every entity",
          },
          {
            key: "tier_code",
            required: true,
            label: "Tier",
            kind: "choice",
            choices: TIERS,
          },
          {
            key: "target_percent",
            required: true,
            label: "Target (% of annual base)",
            kind: "number",
          },
          {
            key: "grades",
            label: "Grades",
            kind: "list",
            blank: "Not given (I-2)",
          },
        ],
      },
    ],
  },
  sti_mix: {
    scalars: [],
    lists: [
      {
        path: "rows",
        title: "Mixes",
        columns: [
          {
            key: "tier_code",
            required: true,
            label: "Tier",
            kind: "choice",
            choices: TIERS,
          },
          {
            key: "unit_kind",
            required: true,
            label: "Where",
            kind: "choice",
            choices: [
              { value: "business_unit", label: "Business unit" },
              { value: "corporate_function", label: "Corporate function" },
              { value: "any", label: "Anywhere" },
            ],
          },
          {
            key: "components",
            required: true,
            label: "Parts (e.g. SBU 75, JW 25)",
            kind: "parts",
          },
        ],
      },
    ],
  },
  // Plan R3-3A (A-203, A-205, A-206): who is in the bonus, and NI's amount.
  sti_eligibility: {
    scalars: [
      {
        key: "joiner_cutoff_month",
        label: "Joiners in if they joined by (month)",
        kind: "number",
      },
      { key: "joiner_cutoff_day", label: "Day of that month", kind: "number" },
      {
        key: "leaver_treatment",
        label: "Leavers",
        kind: "choice",
        choices: [
          {
            value: "good_leavers_pro_rata",
            label: "Good leavers pro rata, resignations nothing",
          },
          { value: "all_pro_rata", label: "Every leaver pro rata" },
          { value: "none", label: "No leaver is paid" },
        ],
      },
    ],
    lists: [
      {
        path: "ni_amounts",
        title: "NI's flat amount",
        columns: [
          {
            key: "tier_code",
            required: true,
            label: "Tier",
            kind: "choice",
            choices: TIERS,
          },
          {
            key: "salaries",
            required: true,
            label: "Salaries",
            kind: "number",
          },
        ],
      },
    ],
  },
  // Plan R3-4A (A-243): who is in the salary review. The day the increases
  // start has no default (IN-05) and blocks approval until set.
  asr_eligibility: {
    scalars: [
      {
        key: "effective_month",
        label: "Increases start in (month of the next year)",
        kind: "number",
        blank: "Not set (IN-05)",
      },
      { key: "effective_day", label: "Day of that month", kind: "number" },
      {
        key: "joiner_cutoff_month",
        label: "Joiners in if they joined by (month)",
        kind: "number",
      },
      { key: "joiner_cutoff_day", label: "Day of that month", kind: "number" },
      {
        key: "excluded_entities",
        label: "Entities with their own review",
        kind: "list",
        blank: "None",
      },
      {
        key: "floor_exempt_year",
        label: "No minimum increase for joiners in",
        kind: "choice",
        choices: [
          { value: "year_before", label: "The year before the plan year" },
          { value: "plan_year", label: "The plan year" },
        ],
      },
      {
        key: "floor_exempt_from_month",
        label: "From (month)",
        kind: "number",
      },
      { key: "floor_exempt_from_day", label: "From (day)", kind: "number" },
      { key: "floor_exempt_to_month", label: "To (month)", kind: "number" },
      { key: "floor_exempt_to_day", label: "To (day)", kind: "number" },
    ],
    lists: [],
  },
  payout_curve: {
    scalars: [
      {
        key: "below_threshold",
        required: true,
        label: "Below threshold (%)",
        kind: "number",
      },
      {
        key: "at_threshold",
        required: true,
        label: "At threshold (%)",
        kind: "number",
      },
      {
        key: "at_target",
        required: true,
        label: "At target (%)",
        kind: "number",
      },
      {
        key: "at_stretch",
        required: true,
        label: "At stretch, the cap (%)",
        kind: "number",
      },
    ],
    lists: [],
  },
  matrix_design: {
    scalars: [
      {
        key: "cr_reference",
        label: "Compa-ratio against",
        kind: "choice",
        choices: [
          { value: "market_median", label: "Market median" },
          { value: "range_midpoint", label: "Internal range midpoint" },
        ],
        blank: "Not chosen (X-18)",
      },
      {
        key: "band_edges",
        label: "A value on a band edge falls in",
        kind: "choice",
        choices: [
          { value: "lower_inclusive", label: "The higher band" },
          { value: "upper_inclusive", label: "The lower band" },
        ],
      },
      {
        key: "benchmark_max_age_months",
        label: "Benchmark at most (months old)",
        kind: "number",
      },
      {
        // Plan R3-4B (A-254): the manager's change, ± points on the recommendation.
        key: "adjustment_points",
        label: "Manager may move an increase by (points)",
        kind: "number",
      },
      {
        key: "floor_exceptions",
        label: "No minimum increase for",
        kind: "text",
        blank: "—",
      },
    ],
    lists: [
      {
        path: "grade_bands",
        title: "Grade bands",
        columns: [
          { key: "code", required: true, label: "Band", kind: "text" },
          { key: "grades", required: true, label: "Grades", kind: "list" },
        ],
      },
      {
        path: "cr_bands",
        title: "Compa-ratio bands",
        columns: [
          { key: "code", required: true, label: "Band", kind: "text" },
          {
            key: "from_cr",
            label: "From",
            kind: "number",
            blank: "No lower end",
          },
          { key: "to_cr", label: "To", kind: "number", blank: "No upper end" },
        ],
      },
      {
        path: "floors",
        title: "Minimum increases",
        columns: [
          { key: "grade", required: true, label: "Grade", kind: "text" },
          {
            key: "rating",
            required: true,
            label: "Rating",
            kind: "choice",
            choices: RATINGS,
          },
          {
            key: "min_increase_percent",
            required: true,
            label: "At least (%)",
            kind: "number",
          },
          {
            key: "applies_below_cr",
            required: true,
            label: "Below compa-ratio",
            kind: "number",
          },
        ],
      },
      {
        path: "band_budget_split",
        title: "Budget split",
        columns: [
          { key: "grade_band", required: true, label: "Band", kind: "text" },
          {
            key: "share_percent",
            required: true,
            label: "Share (%)",
            kind: "number",
          },
        ],
      },
    ],
  },
  budgets: {
    scalars: [],
    lists: [
      {
        path: "rows",
        title: "Budgets",
        columns: [
          { key: "entity_ref", required: true, label: "Entity", kind: "text" },
          {
            key: "type",
            required: true,
            label: "Budget",
            kind: "choice",
            choices: [
              { value: "ASR", label: "Salary review" },
              { value: "STI", label: "Bonus pool at target" },
            ],
          },
          {
            key: "currency",
            required: true,
            label: "Currency",
            kind: "choice",
            choices: [
              { value: "PKR", label: "PKR" },
              { value: "USD", label: "USD" },
            ],
          },
          {
            key: "amount_minor",
            required: true,
            label: "Amount (paisa or cents)",
            kind: "number",
          },
        ],
      },
    ],
  },
  rounding: {
    scalars: [
      {
        key: "mode",
        label: "Rounding",
        kind: "choice",
        choices: [{ value: "half_up", label: "Half up, at the end" }],
      },
      { key: "pkr_places", label: "PKR decimal places", kind: "number" },
      { key: "usd_places", label: "USD decimal places", kind: "number" },
      {
        key: "increment_percent_places",
        label: "Increment % decimal places",
        kind: "number",
      },
    ],
    lists: [],
  },
  // Plan R3-2A (A-191): the "how", worded as Rewards sets it; three levels.
  manifesto_criteria: {
    scalars: [],
    lists: [
      {
        path: "criteria",
        title: "Manifesto criteria",
        columns: [
          { key: "code", required: true, label: "Code", kind: "text" },
          { key: "name", required: true, label: "Name", kind: "text" },
          { key: "description", label: "Description", kind: "text" },
        ],
      },
      {
        path: "levels",
        title: "Levels, lowest first",
        columns: [
          { key: "code", required: true, label: "Code", kind: "text" },
          { key: "name", required: true, label: "Name", kind: "text" },
        ],
      },
    ],
  },
  // Plan R3-2C (A-251): what the Calibration Agent flags; proposed values
  // until Rewards sets real ones.
  calibration_flags: {
    scalars: [
      {
        key: "band_margin_points",
        label: "Flagged beyond the band by (points)",
        kind: "number",
      },
      {
        key: "min_feedback",
        label: "Fewest confirmed feedback items before a flag",
        kind: "number",
      },
      {
        key: "repeat_years",
        label: "Same rating flagged after (years running)",
        kind: "number",
      },
      {
        key: "service_bands_years",
        label: "Length-of-service bands start at (years)",
        kind: "list",
      },
    ],
    lists: [
      {
        path: "bands",
        title: "What score each rating expects",
        columns: [
          {
            key: "code",
            required: true,
            label: "Rating",
            kind: "choice",
            choices: RATINGS,
          },
          { key: "what_from", label: "From", kind: "number", blank: "—" },
          { key: "what_to", label: "To below", kind: "number", blank: "—" },
        ],
      },
    ],
  },
  // Plan R3-4C (A-263, A-267): the Increment Agent's pay-equity flags;
  // proposed values until Rewards sets real ones. Not needed for approval.
  increment_flags: {
    scalars: [
      {
        key: "cr_gap_points",
        label:
          "Same job, grade and rating flagged when compa-ratios differ by more than (points)",
        kind: "number",
      },
      {
        key: "min_group",
        label: "Fewest people in a group before it is compared",
        kind: "number",
      },
      {
        key: "low_cr_line",
        label: "Flagged under the compa-ratio of",
        kind: "number",
      },
      {
        key: "low_cr_ratings",
        label: "Ratings flagged under that compa-ratio",
        kind: "list",
      },
    ],
    lists: [],
  },
};

/** Blank rows an editor offers below the rows already set. */
export const SPARE_ROWS = 2;

// ---- reading content -------------------------------------------------------

type Json = unknown;

function asRecord(value: Json): Record<string, Json> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : {};
}

function asList(value: Json): Json[] {
  return Array.isArray(value) ? value : [];
}

function choiceLabel(column: Column, value: string): string {
  return column.choices?.find((c) => c.value === value)?.label ?? value;
}

/** A cell as the read view shows it: the value as set, in words. */
export function cellText(column: Column, value: Json): string {
  if (value === null || value === undefined || value === "") {
    return column.blank ?? "";
  }
  if (column.kind === "list") {
    const items = asList(value).map(String);
    return items.length ? items.join(", ") : (column.blank ?? "");
  }
  if (column.kind === "parts") {
    return asList(value)
      .map((part) => {
        const p = asRecord(part);
        return `${PARTS[String(p.component)] ?? String(p.component)} ${String(p.weight_percent)}%`;
      })
      .join(" · ");
  }
  if (column.kind === "choice") return choiceLabel(column, String(value));
  return String(value);
}

/** A cell as the editor's text field holds it. */
export function cellInput(column: Column, value: Json): string {
  if (value === null || value === undefined) return "";
  if (column.kind === "list") return asList(value).map(String).join(", ");
  if (column.kind === "parts") {
    return asList(value)
      .map((part) => {
        const p = asRecord(part);
        return `${String(p.component)} ${String(p.weight_percent)}`;
      })
      .join(", ");
  }
  return String(value);
}

export function rowsOf(content: Json, list: ListSpec): Record<string, Json>[] {
  return asList(asRecord(content)[list.path]).map(asRecord);
}

export function scalarOf(content: Json, key: string): Json {
  return asRecord(content)[key];
}

/** "PKR 2,249,932,930" from minor units: digits moved, never divided. */
export function formatMinor(minor: Json, currency: string): string {
  const digits = String(minor ?? "");
  if (!/^\d+$/.test(digits)) return digits;
  const padded = digits.padStart(3, "0");
  const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = padded.slice(-2);
  return `${currency} ${whole}${cents === "00" ? "" : `.${cents}`}`;
}

// ---- the editor ----------------------------------------------------------------

/** The editor's fields and labels, in order (ActionForm's `labels`). */
export function editorLabels(
  kind: RuleKind,
  rowCounts: Record<string, number>,
): Record<string, string> {
  const spec = SPECS[kind];
  const labels: Record<string, string> = {};
  for (const scalar of spec.scalars) {
    labels[`content.${scalar.key}`] = scalar.label;
  }
  for (const list of spec.lists) {
    for (let i = 0; i < (rowCounts[list.path] ?? 0); i++) {
      for (const column of list.columns) {
        labels[`content.${list.path}.${i}.${column.key}`] =
          `${list.title}, row ${i + 1}: ${column.label}`;
      }
    }
  }
  labels.reason = "Reason";
  return labels;
}

/** The editor's starting values: the version in force, plus blank rows. */
export function editorDefaults(
  kind: RuleKind,
  content: Json,
  rowCounts: Record<string, number>,
): Record<string, unknown> {
  const spec = SPECS[kind];
  const values: Record<string, unknown> = {};
  for (const scalar of spec.scalars) {
    values[scalar.key] = cellInput(scalar, scalarOf(content, scalar.key));
  }
  for (const list of spec.lists) {
    const rows = rowsOf(content, list);
    values[list.path] = Array.from(
      { length: rowCounts[list.path] ?? 0 },
      (_, i) =>
        Object.fromEntries(
          list.columns.map((c) => [c.key, cellInput(c, rows[i]?.[c.key])]),
        ),
    );
  }
  return { content: values, reason: "" };
}

/** How many rows each list starts with: those set, plus spare blank ones. */
export function startingRowCounts(
  kind: RuleKind,
  content: Json,
): Record<string, number> {
  return Object.fromEntries(
    SPECS[kind].lists.map((list) => [
      list.path,
      rowsOf(content, list).length + SPARE_ROWS,
    ]),
  );
}

/** The fixed rules the browser checks: a reason. The backend checks the rest. */
export const editorSchema = z.object({
  content: z.unknown(),
  reason: requiredText(REASON_MAX),
});

type Read = { get: (name: string) => string };

function cellValue(column: Column, typed: string): Json {
  const text = typed.trim();
  if (column.kind === "list") {
    return text
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "");
  }
  if (column.kind === "parts") {
    // "SBU 75, JW 25" -> [{component: "SBU", weight_percent: "75"}, ...]
    return text
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map((part) => {
        const [component = "", weight = ""] = part.split(/\s+/);
        return { component: component.toUpperCase(), weight_percent: weight };
      });
  }
  return text;
}

/**
 * The rule's content from the form as submitted. Values go as typed, as
 * text; a blank cell is left out (not set), and a row with every cell blank
 * is dropped, which is how a row is removed.
 */
export function contentFromForm(
  kind: RuleKind,
  read: Read,
  rowCounts: Record<string, number>,
): Record<string, Json> {
  const spec = SPECS[kind];
  const content: Record<string, Json> = {};
  for (const scalar of spec.scalars) {
    const typed = read.get(`content.${scalar.key}`);
    if (typed.trim() !== "") content[scalar.key] = cellValue(scalar, typed);
  }
  for (const list of spec.lists) {
    const rows: Record<string, Json>[] = [];
    for (let i = 0; i < (rowCounts[list.path] ?? 0); i++) {
      const row: Record<string, Json> = {};
      for (const column of list.columns) {
        const typed = read.get(`content.${list.path}.${i}.${column.key}`);
        if (typed.trim() !== "") row[column.key] = cellValue(column, typed);
      }
      if (Object.keys(row).length) rows.push(row);
    }
    content[list.path] = rows;
  }
  return content;
}

/**
 * Where a backend error belongs on the editor. Rows were sent without the
 * blank ones, so the backend's row number is turned back into the editor's;
 * an error inside a cell's own list ("components.1.weight_percent") lands on
 * that cell; one about a whole row lands on its first cell.
 */
export function editorField(
  kind: RuleKind,
  field: string,
  sentRows: Record<string, number[]>,
): string {
  const parts = field.split(".");
  if (parts[0] !== "content") return field;
  const list = SPECS[kind].lists.find((l) => l.path === parts[1]);
  if (!list || parts.length < 3) return field;
  const sent = Number(parts[2]);
  const row = sentRows[list.path]?.[sent];
  if (row === undefined) return `content.${list.path}`;
  const column =
    list.columns.find((c) => c.key === parts[3]) ?? list.columns[0];
  return `content.${list.path}.${row}.${column.key}`;
}

/** Which editor rows were sent, in order, per list (blank ones dropped). */
export function sentRowIndexes(
  kind: RuleKind,
  read: Read,
  rowCounts: Record<string, number>,
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const list of SPECS[kind].lists) {
    out[list.path] = [];
    for (let i = 0; i < (rowCounts[list.path] ?? 0); i++) {
      const anything = list.columns.some(
        (c) => read.get(`content.${list.path}.${i}.${c.key}`).trim() !== "",
      );
      if (anything) out[list.path].push(i);
    }
  }
  return out;
}
