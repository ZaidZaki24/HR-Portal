"use client";

import { useActionState, useState } from "react";

import {
  ActionForm,
  ChoiceField,
  SelectField,
  TextareaField,
  TextField,
  type Choice,
} from "@/components/forms/form";
import { ElapsedField } from "@/components/forms/elapsed-field";
import { Button } from "@/components/ui/button";
import { initialFormState, type FormState } from "@/lib/forms";
import {
  CONFIDENCE_CHOICES,
  EVIDENCE_URL_MAX,
  PROGRESS_LABELS,
  progressSchema,
  REASON_MAX,
  reasonSchema,
  type ProgressValues,
} from "@/lib/kpis";

import {
  recordProgress,
  sendBackKpi,
  stepKpi,
  type ProgressState,
  type ReasonState,
  type StepState,
} from "./actions";

/** What the backend said, in one line: its message and each field's. */
function refusal(state: FormState): string {
  const fields = Object.values(state.fieldErrors).flat();
  return [state.message, ...fields].filter(Boolean).join(" ");
}

const NO_VALUES = initialFormState({}) as StepState;

/**
 * A move that needs no answers: submit a draft, or agree a KPI as it stands.
 * The backend's answer shows beside the button, whichever way it went.
 */
export function StepButton({
  kpiId,
  step,
  label,
  pendingLabel,
  variant = "default",
}: {
  kpiId: string;
  step: "submit" | "agree";
  label: string;
  pendingLabel: string;
  variant?: "default" | "outline";
}) {
  const [state, action, pending] = useActionState(
    stepKpi.bind(null, kpiId, step),
    NO_VALUES,
  );
  return (
    <form action={action} className="flex flex-col gap-2">
      {step === "agree" ? <ElapsedField /> : null}
      <Button
        type="submit"
        variant={variant}
        disabled={pending}
        className="h-11 px-4 sm:self-start md:h-9"
      >
        {pending ? pendingLabel : label}
      </Button>
      <p
        role="status"
        data-testid={`${step}-result`}
        className={
          state.status === "error" ? "text-destructive text-sm" : "text-sm"
        }
      >
        {state.status === "idle" ? "" : refusal(state)}
      </p>
    </form>
  );
}

/** Discard a draft never submitted: asks once more before it goes. */
export function DiscardButton({ kpiId }: { kpiId: string }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState(
    stepKpi.bind(null, kpiId, "discard"),
    NO_VALUES,
  );
  if (!asking) {
    return (
      <Button
        type="button"
        variant="ghost"
        className="h-11 px-4 sm:self-start md:h-9"
        onClick={() => setAsking(true)}
      >
        Discard draft
      </Button>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-2">
      <p className="text-sm">
        Discard this draft? It can&apos;t be brought back.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="destructive"
          disabled={pending}
          className="h-11 px-4 md:h-9"
        >
          {pending ? "Discarding…" : "Discard"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 px-4 md:h-9"
          onClick={() => setAsking(false)}
        >
          Keep it
        </Button>
      </div>
      <p role="status" className="text-destructive text-sm">
        {state.status === "error" ? refusal(state) : ""}
      </p>
    </form>
  );
}

/**
 * The manager's note: ask for a change to a submitted KPI, or decline a
 * proposed mid-year change. Either way the reason is required and kept.
 */
export function SendBackForm({
  kpiId,
  change,
}: {
  kpiId: string;
  change: boolean;
}) {
  const [state, action, pending] = useActionState(
    sendBackKpi.bind(null, kpiId),
    initialFormState({ reason: "" }) as ReasonState,
  );
  const label = change ? "Decline the change" : "Ask for a change";
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={reasonSchema}
      labels={{ reason: change ? "Why you are declining" : "What to change" }}
      submitLabel={label}
      pendingLabel="Sending…"
      aria-label={label}
    >
      <TextareaField
        name="reason"
        required
        maxLength={REASON_MAX}
        description={
          change
            ? "The version in force stays. Your note goes to the KPI's owner."
            : "The KPI goes back to its owner as a draft, with your note."
        }
      />
    </ActionForm>
  );
}

/** The month's progress: actual, confidence and an optional evidence link. */
export function ProgressForm({
  kpiId,
  months,
  unit,
  month = "",
}: {
  kpiId: string;
  months: Choice[];
  unit: string | null;
  /** The month to start on; the person may choose another. */
  month?: string;
}) {
  const [state, action, pending] = useActionState(
    recordProgress.bind(null, kpiId),
    initialFormState({
      period: month,
      actual: "",
      confidence: "",
      evidence_url: "",
    } satisfies ProgressValues) as ProgressState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={progressSchema}
      labels={PROGRESS_LABELS}
      submitLabel="Save progress"
      pendingLabel="Saving…"
      aria-label="Record progress"
    >
      <SelectField
        name="period"
        required
        groups={[{ label: "Month", choices: months }]}
        description="Saving a month again corrects it, until a later month is recorded."
      />
      <TextField
        name="actual"
        inputMode="decimal"
        autoComplete="off"
        className="sm:max-w-48"
        description={unit ? `In ${unit}.` : undefined}
        essential
      />
      <ChoiceField name="confidence" required choices={CONFIDENCE_CHOICES} />
      <TextField
        name="evidence_url"
        type="url"
        inputMode="url"
        maxLength={EVIDENCE_URL_MAX}
        autoComplete="off"
        description="A link starting with https://."
        essential
      />
    </ActionForm>
  );
}
