"use client";

import { useActionState } from "react";

import {
  ActionForm,
  ChoiceField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { initialFormState } from "@/lib/forms";

import { checkSampleForm } from "./actions";
import {
  KPI_TYPES,
  SAMPLE_FIELDS,
  SAMPLE_LABELS,
  SAMPLE_SCHEMA,
  type SampleValues,
} from "./fields";

const EMPTY = initialFormState(
  Object.fromEntries(SAMPLE_FIELDS.map((name) => [name, ""])) as SampleValues,
);

export function SampleForm() {
  const [state, action, pending] = useActionState(checkSampleForm, EMPTY);

  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={SAMPLE_SCHEMA}
      labels={SAMPLE_LABELS}
      submitLabel="Check answers"
      aria-label="Sample form"
    >
      <TextField
        name="name"
        required
        maxLength={200}
        dir="auto"
        autoComplete="off"
        description="As people will read it in lists. English or Urdu."
      />
      <ChoiceField name="kpi_type" required choices={KPI_TYPES} />
      <TextField
        name="target"
        inputMode="decimal"
        autoComplete="off"
        description="A number, such as 12.5."
      />
      <TextField
        name="weight_percent"
        required
        inputMode="decimal"
        autoComplete="off"
        description="Between 5 and 40. Try 45 to see a rule error."
      />
      <TextField name="due_date" type="date" />
      <TextareaField
        name="reason"
        required
        maxLength={2000}
        description="Actions that need a note take one like this. It is kept with the change."
      />
    </ActionForm>
  );
}
