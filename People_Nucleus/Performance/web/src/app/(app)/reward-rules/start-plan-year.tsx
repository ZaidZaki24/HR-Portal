"use client";

import { useActionState } from "react";
import { z } from "zod";

import { ActionForm, SelectField, TextField } from "@/components/forms/form";
import { passThrough, requiredNumber } from "@/lib/form-rules";
import { initialFormState } from "@/lib/forms";

import { startPlanYear, type PlanFormState } from "./actions";

const INITIAL: PlanFormState = initialFormState({
  plan_year: "",
  copy_from: "",
});

const SCHEMA = z.object({
  plan_year: requiredNumber(),
  copy_from: passThrough(),
});

/** Rewards starts a plan year in draft, optionally from another year's rules. */
export function StartPlanYear({ years }: { years: number[] }) {
  const [state, action, pending] = useActionState(startPlanYear, INITIAL);
  return (
    <section aria-labelledby="start-heading" className="mt-10">
      <h2 id="start-heading" className="title-section mb-3">
        Start a plan year
      </h2>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={SCHEMA}
        labels={{ plan_year: "Plan year", copy_from: "Copy the rules of" }}
        submitLabel="Start plan year"
        pendingLabel="Starting…"
        aria-labelledby="start-heading"
      >
        <TextField
          name="plan_year"
          required
          inputMode="numeric"
          autoComplete="off"
          className="sm:max-w-32"
        />
        {years.length > 0 ? (
          <SelectField
            name="copy_from"
            placeholder="Start empty"
            groups={[
              {
                label: "Plan years",
                choices: years.map((y) => ({
                  value: String(y),
                  label: String(y),
                })),
              },
            ]}
            description="Its rules are copied in; its approvals are not."
          />
        ) : null}
      </ActionForm>
    </section>
  );
}
