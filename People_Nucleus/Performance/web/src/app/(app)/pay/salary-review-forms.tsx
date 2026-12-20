"use client";

import { useActionState } from "react";

import {
  ActionForm,
  ChoiceField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { initialFormState } from "@/lib/forms";
import {
  APPROVE_LABELS,
  MODES,
  MODE_CHOICE_LABELS,
  OPTIONS,
  approveSchema,
  buildDefaults,
  buildLabels,
  buildSchema,
  crBandLabel,
  type ApproveValues,
  type SalaryReviewDefault,
} from "@/lib/salary-review";

import {
  approveSalaryReviewMatrix,
  buildSalaryReview,
  type ApproveState,
  type BuildState,
} from "./salary-review-actions";

/**
 * Salary review forms (plan R3-4A). Each is offered only where the API's
 * `can_build` or `can_approve` says so; the backend checks every weight,
 * the budget, the pay gate and the benchmark, and its answer counts.
 */

/** Rewards builds options A, B and C for each budget (A-241, A-242). */
export function BuildForm({
  year,
  defaults,
  ratings,
  crBands,
  gateOpen,
}: {
  year: number;
  defaults: readonly SalaryReviewDefault[];
  /** The ratings and compa-ratio bands in the year's order, as the API gave them. */
  ratings: readonly string[];
  crBands: readonly string[];
  gateOpen: boolean;
}) {
  const [state, action, pending] = useActionState(
    buildSalaryReview.bind(null, year),
    initialFormState({}) as BuildState,
  );
  const modes = gateOpen ? MODES : (["what_if"] as const);
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={buildSchema}
      defaultValues={buildDefaults(defaults, gateOpen)}
      labels={buildLabels()}
      idScope="salary-review-build"
      submitLabel="Build the options"
      pendingLabel="Building…"
      aria-label="Build the merit matrix"
      className="max-w-3xl"
    >
      <ChoiceField
        name="mode"
        required
        essential
        description={
          gateOpen
            ? undefined
            : "A final build waits for the pay gate; what-if builds can be made now."
        }
        choices={modes.map((value) => ({
          value,
          label: MODE_CHOICE_LABELS[value],
        }))}
      />
      <TextField
        name="budget_percent"
        inputMode="decimal"
        className="sm:max-w-48"
        essential
        description="Only for a what-if: the budget as this percentage of the pay of the people in the matrix. Left blank, the year's budget is used."
      />
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Weights</p>
        <p className="text-muted-foreground text-sm">
          A code and its weight, separated by commas. Ratings:{" "}
          {ratings.join(", ")}. Compa-ratio bands, lowest first:{" "}
          {crBands.map((code) => `${code} (${crBandLabel(code)})`).join(", ")}.
          Clear both boxes of an option to leave it out.
        </p>
      </div>
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        {OPTIONS.map((option, i) => (
          <div key={option} className="contents">
            <TextField
              name={`options.${i}.rating_weights`}
              autoComplete="off"
              spellCheck={false}
            />
            <TextField
              name={`options.${i}.cr_weights`}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        ))}
      </div>
    </ActionForm>
  );
}

/** The CPO approves one option for its budget (A-244). */
export function ApproveForm({
  year,
  matrixId,
  option,
}: {
  year: number;
  matrixId: string;
  option: string;
}) {
  const [state, action, pending] = useActionState(
    approveSalaryReviewMatrix.bind(null, { year, matrixId, option }),
    initialFormState({ reason: "" } satisfies ApproveValues) as ApproveState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={approveSchema}
      labels={APPROVE_LABELS}
      idScope={`approve-${matrixId}`}
      submitLabel={`Approve option ${option}`}
      pendingLabel="Approving…"
      aria-label={`Approve option ${option}`}
    >
      <TextareaField name="reason" rows={2} />
    </ActionForm>
  );
}
