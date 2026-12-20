import { z } from "zod";

import type { Choice } from "@/components/forms/form";
import type { components } from "@/lib/api/schema";
import {
  apiSchema,
  optionalDate,
  optionalNumber,
  requiredChoice,
  requiredNumber,
  requiredText,
} from "@/lib/form-rules";

/** The sample form's fields, in order, with their labels. */
export const SAMPLE_LABELS = {
  name: "Name",
  kpi_type: "Type",
  target: "Target",
  weight_percent: "Weight (%)",
  due_date: "Due date",
  reason: "Reason",
} as const;

export type SampleField = keyof typeof SAMPLE_LABELS;
export type SampleValues = Record<SampleField, string>;

export const SAMPLE_FIELDS = Object.keys(SAMPLE_LABELS) as SampleField[];

/** The four KPI types (BRD section 5). */
export const KPI_TYPES: readonly Choice[] = [
  { value: "quant_up", label: "Higher is better" },
  { value: "quant_down", label: "Lower is better" },
  { value: "milestone", label: "Milestone" },
  { value: "qualitative", label: "Qualitative" },
];

type Body = components["schemas"]["DevFormCheck-Input"];

/**
 * The fixed rules the browser checks before sending, tied to the API's
 * request body. The weight's 5–40% limit is left to the backend, as every
 * limit that is a run-time setting will be.
 */
export const SAMPLE_SCHEMA = apiSchema<Body>()(
  z.object({
    name: requiredText(200),
    kpi_type: requiredChoice([
      "quant_up",
      "quant_down",
      "milestone",
      "qualitative",
    ]),
    target: optionalNumber(),
    weight_percent: requiredNumber(),
    due_date: optionalDate(),
    reason: requiredText(2000),
  }),
);
