"use client";

import { useActionState } from "react";

import {
  ActionForm,
  ChoicesField,
  HiddenField,
  TextareaField,
} from "@/components/forms/form";
import {
  ASK_LABELS,
  askSchema,
  MESSAGE_MAX,
  type PersonOption,
} from "@/lib/feedback";
import { initialFormState } from "@/lib/forms";

import { askForFeedback, type AskState } from "../../actions";

/** Ask the people ticked, with an optional message (F23; A-34). */
export function AskForm({
  kpiId,
  people,
}: {
  kpiId: string;
  people: PersonOption[];
}) {
  const [state, action, pending] = useActionState(
    askForFeedback,
    initialFormState({
      kpi_id: kpiId,
      person_refs: "",
      message: "",
    }) as AskState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={askSchema}
      labels={ASK_LABELS}
      submitLabel="Ask for feedback"
      pendingLabel="Asking…"
      aria-label="Ask for feedback"
      className="max-w-xl"
    >
      <HiddenField name="kpi_id" />
      <ChoicesField
        name="person_refs"
        description="They are reminded after 5 and 10 working days if they have not answered."
        choices={people.map((p) => ({
          value: p.person_ref,
          label: p.unit_name
            ? `${p.display_name}, ${p.unit_name}`
            : p.display_name,
        }))}
      />
      <TextareaField name="message" maxLength={MESSAGE_MAX} />
    </ActionForm>
  );
}
