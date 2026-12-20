"use client";

import { useActionState } from "react";

import { ActionForm, ChoiceField, TextField } from "@/components/forms/form";
import { initialFormState } from "@/lib/forms";
import {
  CREATE_LABELS,
  createChoices,
  createSchema,
  NAME_MAX,
  type CreateOption,
} from "@/lib/scorecards";

import { createScorecard, type SimpleFormState } from "./actions";

/**
 * Start a scorecard as a draft (R-04, DM-02): only the scorecards this person
 * may enter and has not started appear. Opening it follows on success.
 */
export function StartScorecard({
  planYear,
  options,
}: {
  planYear: number;
  options: CreateOption[];
}) {
  const choices = createChoices(options);
  const first = choices[0];
  const [state, action, pending] = useActionState(
    createScorecard.bind(null, planYear),
    initialFormState({ scope: "", name: "" }) as SimpleFormState,
  );

  return (
    <section
      aria-labelledby="start-heading"
      className="border-border mb-10 rounded-lg border p-4 sm:p-6"
    >
      <h2 id="start-heading" className="title-section">
        Start a scorecard for {planYear}
      </h2>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={createSchema(choices)}
        defaultValues={{
          scope: choices.length === 1 ? first.value : "",
          name:
            choices.length === 1
              ? `${first.label.replace(/ \(.*\)$/, "")} ${planYear}`
              : "",
        }}
        labels={CREATE_LABELS}
        submitLabel="Start scorecard"
        pendingLabel="Starting…"
        aria-labelledby="start-heading"
      >
        <ChoiceField name="scope" required choices={choices} />
        <TextField
          name="name"
          required
          maxLength={NAME_MAX}
          autoComplete="off"
          dir="auto"
          description={`As people will see it, for example "JazzCash ${planYear}".`}
        />
      </ActionForm>
    </section>
  );
}
