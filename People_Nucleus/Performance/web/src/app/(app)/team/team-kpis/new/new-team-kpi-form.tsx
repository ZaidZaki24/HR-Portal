"use client";

import { useActionState } from "react";

import {
  ActionForm,
  ChoiceField,
  SelectField,
  TextField,
  type Choice,
  type ChoiceGroup,
} from "@/components/forms/form";
import { initialFormState } from "@/lib/forms";
import {
  CREATE_FIELDS,
  CREATE_LABELS,
  createSchema,
  EVIDENCE_MAX,
  KPI_TYPE_CHOICES,
  NAME_MAX,
  UNIT_MAX,
  type CreateValues,
} from "@/lib/team-kpis";

import { createTeamKpi, type CreateFormState } from "../actions";

const BLANK = Object.fromEntries(
  CREATE_FIELDS.map((f) => [f, ""]),
) as CreateValues;

export function NewTeamKpiForm({
  planYear,
  scopes,
  groups,
}: {
  planYear: number;
  scopes: Choice[];
  groups: ChoiceGroup[];
}) {
  const [state, action, pending] = useActionState(
    createTeamKpi.bind(null, planYear),
    initialFormState(BLANK) as CreateFormState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={createSchema(scopes)}
      defaultValues={{
        scope: scopes.length === 1 ? scopes[0].value : "",
        parent_line_id: "",
        content: {
          kpi_type: "quant_up",
          name: "",
          unit: "",
          baseline: "",
          threshold: "",
          target: "",
          stretch: "",
          due_date: "",
          evidence_source: "",
        },
      }}
      labels={CREATE_LABELS}
      submitLabel="Create team KPI"
      pendingLabel="Creating…"
      aria-label="New team KPI"
    >
      <ChoiceField name="scope" required choices={scopes} />
      <SelectField
        name="parent_line_id"
        required
        groups={groups}
        description="Published scorecard lines you can see."
      />
      <ChoiceField
        name="content.kpi_type"
        required
        choices={KPI_TYPE_CHOICES}
      />
      <TextField
        name="content.name"
        required
        maxLength={NAME_MAX}
        autoComplete="off"
        dir="auto"
        description="Specific and measurable, for example “Grow active merchants in Lahore to 1,200”."
      />
      <div className="grid gap-6 sm:grid-cols-2">
        <TextField
          name="content.unit"
          maxLength={UNIT_MAX}
          autoComplete="off"
          dir="auto"
        />
        <TextField
          name="content.baseline"
          inputMode="decimal"
          autoComplete="off"
        />
      </div>
      <div className="grid gap-6 sm:grid-cols-3">
        <TextField
          name="content.threshold"
          inputMode="decimal"
          autoComplete="off"
        />
        <TextField
          name="content.target"
          inputMode="decimal"
          autoComplete="off"
        />
        <TextField
          name="content.stretch"
          inputMode="decimal"
          autoComplete="off"
        />
      </div>
      <TextField
        name="content.due_date"
        type="date"
        className="sm:max-w-48"
        description="Needed for a milestone."
      />
      <TextField
        name="content.evidence_source"
        maxLength={EVIDENCE_MAX}
        autoComplete="off"
        dir="auto"
        description="Where progress can be checked, for example a dashboard or a report."
      />
    </ActionForm>
  );
}
