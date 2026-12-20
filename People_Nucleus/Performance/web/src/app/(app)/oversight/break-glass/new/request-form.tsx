"use client";

import { useActionState } from "react";

import {
  ActionForm,
  ChoiceField,
  ChoicesField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import {
  OPENS,
  OPENS_LABELS,
  REASON_MAX,
  REQUEST_LABELS,
  requestSchema,
  type Candidate,
  type RequestValues,
} from "@/lib/break-glass";
import { initialFormState } from "@/lib/forms";

import { requestBreakGlass, type RequestState } from "../../actions";

/** Whose goals, until when, and why. The backend checks every rule. */
export function RequestForm({
  candidates,
  longest,
}: {
  candidates: Candidate[];
  longest: string | null;
}) {
  const [state, action, pending] = useActionState(
    requestBreakGlass,
    initialFormState({
      subject_person_ref:
        candidates.length === 1 ? candidates[0].person_ref : "",
      opens: "goals",
      ends_on: "",
      reason: "",
    } satisfies RequestValues) as RequestState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={requestSchema}
      labels={REQUEST_LABELS}
      submitLabel="Send to the CPO"
      pendingLabel="Sending…"
      aria-label="Request break-glass access"
      className="max-w-xl"
    >
      <ChoiceField
        name="subject_person_ref"
        required
        choices={candidates.map((c) => ({
          value: c.person_ref,
          label: c.unit_name
            ? `${c.display_name}, ${c.unit_name}`
            : c.display_name,
        }))}
      />
      <ChoicesField
        name="opens"
        description="Only what you tick opens, for this one person, read only."
        choices={OPENS.map((value) => ({ value, label: OPENS_LABELS[value] }))}
      />
      <TextField
        name="ends_on"
        type="date"
        required
        className="sm:max-w-48"
        description={`Access stops at the end of this day${longest ? `, at most ${longest} from today` : ""}. The CPO may approve an earlier day.`}
      />
      <TextareaField
        name="reason"
        required
        maxLength={REASON_MAX}
        description="The investigation and why it needs this person's goals. The CPO reads it, and it is kept with every view."
      />
    </ActionForm>
  );
}
