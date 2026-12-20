"use client";

import { useActionState } from "react";

import {
  ActionForm,
  ChoiceField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import {
  ACCRUAL_LABELS,
  DECISION_LABELS,
  QUARTER_CHOICES,
  SOURCES,
  SOURCE_CHOICE_LABELS,
  accrualSchema,
  decisionSchema,
  type AccrualValues,
  type DecisionValues,
} from "@/lib/bonus-pool";
import { initialFormState } from "@/lib/forms";

import {
  accrueBonus,
  decideBonusPool,
  type AccrualState,
  type DecisionState,
} from "./pool-actions";

/**
 * Bonus pool forms (plan R3-3B). Each is offered only where the API's
 * `can_decide` or `can_accrue` says so; every decision and every estimate asks
 * for its reason, and the backend's checks are the ones that count.
 */

/** The CPO's decision about what remains of a pool (A-231). */
export function DecisionForm({
  year,
  currencies,
}: {
  year: number;
  currencies: readonly string[];
}) {
  const [state, action, pending] = useActionState(
    decideBonusPool.bind(null, year),
    initialFormState({
      currency: "",
      decision: "",
      reason: "",
    } satisfies DecisionValues) as DecisionState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={decisionSchema}
      labels={DECISION_LABELS}
      idScope="pool-decision"
      submitLabel="Record the decision"
      pendingLabel="Recording…"
      aria-label="Decide what to do with what remains of the pool"
    >
      <ChoiceField
        name="currency"
        required
        choices={currencies.map((value) => ({ value, label: value }))}
      />
      <TextareaField
        name="decision"
        required
        essential
        description="What is to be done with what remains. The engine never gives it to anyone; this is the record of your decision."
      />
      <TextareaField name="reason" required />
    </ActionForm>
  );
}

/** Finance's accrual for a quarter: on the forecast, or on its own estimate (A-229, A-230). */
export function AccrualForm({
  year,
  forecastText,
}: {
  year: number;
  /** What choosing the forecast would book on now, as the API gave it. */
  forecastText: string | null;
}) {
  const [state, action, pending] = useActionState(
    accrueBonus.bind(null, year),
    initialFormState({
      quarter: "",
      source: "",
      estimate_percent: "",
      reason: "",
    } satisfies AccrualValues) as AccrualState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={accrualSchema}
      labels={ACCRUAL_LABELS}
      idScope="pool-accrual"
      submitLabel="Book the accrual"
      pendingLabel="Booking…"
      aria-label="Book the quarter's accrual"
    >
      <ChoiceField name="quarter" required choices={QUARTER_CHOICES} />
      <ChoiceField
        name="source"
        required
        essential
        description={
          forecastText
            ? `The forecast now says ${forecastText}.`
            : "The Forecast Agent has no likely score yet: book on your own estimate."
        }
        choices={SOURCES.map((value) => ({
          value,
          label: SOURCE_CHOICE_LABELS[value],
        }))}
      />
      <TextField
        name="estimate_percent"
        inputMode="decimal"
        className="sm:max-w-48"
        essential
        description="Only for your own estimate: the JazzWorld score to book on, from 0 to 150."
      />
      <TextareaField
        name="reason"
        description="Required for your own estimate. It is kept with the accrual."
      />
    </ActionForm>
  );
}
