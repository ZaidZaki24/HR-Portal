"use client";

import { useActionState, useState, useTransition } from "react";

import {
  ActionForm,
  ChoiceField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import {
  ACKNOWLEDGEMENT_LABELS,
  DECISIONS,
  DECISION_CHOICE_LABELS,
  DECISION_LABELS,
  EFFECTS,
  EFFECT_CHOICE_LABELS,
  EXCEPTION_LABELS,
  LEAVER_CHOICE_LABELS,
  LEAVER_KINDS,
  LEAVER_LABELS,
  RECOVERIES,
  RECOVERY_CHOICE_LABELS,
  RECOVERY_LABELS,
  TARGET_LABELS,
  acknowledgementSchema,
  decisionSchema,
  exceptionSchema,
  leaverSchema,
  recoverySchema,
  targetSchema,
  type AcknowledgementValues,
  type DecisionValues,
  type ExceptionValues,
  type LeaverValues,
  type RecoveryValues,
  type RunMode,
  type TargetValues,
} from "@/lib/bonus";
import { initialFormState } from "@/lib/forms";
import { cn } from "@/lib/utils";

import type { ActionResult } from "../scorecards/actions";
import {
  acknowledgeBonusLetter,
  decideBonusRecovery,
  decideBonusRun,
  markBonusLeaver,
  runBonus,
  setBonusException,
  setBonusTarget,
  takeBonusSnapshot,
  type AcknowledgementState,
  type DecisionState,
  type ExceptionState,
  type LeaverState,
  type RecoveryState,
  type TargetState,
} from "./bonus-actions";

/**
 * Bonus forms (plan R3-3A). Each is offered only where the API's `can_*`
 * says so; every change to a person's bonus asks for its reason, and the
 * backend's checks are the ones that count.
 */

/**
 * Rewards' snapshot or a run: a button with an in-page confirmation that
 * says what it does. A final run waits for the pay gate; the backend says
 * so if it is still closed.
 */
export function BonusStep({
  year,
  step,
  label,
  confirmText,
  confirmLabel,
  primary = false,
}: {
  year: number;
  step: "snapshot" | RunMode;
  label: string;
  confirmText: string;
  confirmLabel: string;
  primary?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function go() {
    startTransition(async () => {
      const answer =
        step === "snapshot"
          ? await takeBonusSnapshot(year)
          : await runBonus(year, step);
      setOutcome(answer);
      if (answer.ok) setConfirming(false);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">{confirmText}</p>
          <div className="flex flex-wrap gap-2">
            <Button className="h-11 md:h-9" disabled={pending} onClick={go}>
              {pending ? "Working…" : confirmLabel}
            </Button>
            <Button
              variant="outline"
              className="h-11 md:h-9"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              Not now
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant={primary ? "default" : "outline"}
          className="h-11 self-start md:h-9"
          onClick={() => {
            setOutcome(null);
            setConfirming(true);
          }}
        >
          {label}
        </Button>
      )}
      <p
        role={outcome && !outcome.ok ? "alert" : "status"}
        className={cn(
          "text-sm empty:hidden",
          outcome && !outcome.ok && "text-destructive",
        )}
      >
        {outcome?.message ?? ""}
      </p>
    </div>
  );
}

/** The HRBP brings the person in, leaves them out, or undoes it (A-208). */
export function ExceptionForm({
  year,
  personRef,
}: {
  year: number;
  personRef: string;
}) {
  const [state, action, pending] = useActionState(
    setBonusException.bind(null, { year, personRef }),
    initialFormState({
      effect: "",
      reason: "",
    } satisfies ExceptionValues) as ExceptionState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={exceptionSchema}
      labels={EXCEPTION_LABELS}
      idScope="exception"
      submitLabel="Save the exception"
      pendingLabel="Saving…"
      aria-label="Bring in or leave out of the bonus"
    >
      <ChoiceField
        name="effect"
        required
        choices={EFFECTS.map((value) => ({
          value,
          label: EFFECT_CHOICE_LABELS[value],
        }))}
      />
      <TextareaField
        name="reason"
        required
        essential
        description="Kept with the exception. Rewards sees it; it counts from the next snapshot."
      />
    </ActionForm>
  );
}

/** The HRBP marks a leaver a good leaver or resigned (A-206). */
export function LeaverForm({
  year,
  personRef,
}: {
  year: number;
  personRef: string;
}) {
  const [state, action, pending] = useActionState(
    markBonusLeaver.bind(null, { year, personRef }),
    initialFormState({
      kind: "",
      reason: "",
    } satisfies LeaverValues) as LeaverState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={leaverSchema}
      labels={LEAVER_LABELS}
      idScope="leaver"
      submitLabel="Mark the leaver"
      pendingLabel="Saving…"
      aria-label="Mark the leaver"
    >
      <ChoiceField
        name="kind"
        required
        choices={LEAVER_KINDS.map((value) => ({
          value,
          label: LEAVER_CHOICE_LABELS[value],
        }))}
      />
      <TextareaField name="reason" required />
    </ActionForm>
  );
}

/** Rewards sets the person's own target, or clears it (A-201). */
export function TargetForm({
  year,
  personRef,
}: {
  year: number;
  personRef: string;
}) {
  const [state, action, pending] = useActionState(
    setBonusTarget.bind(null, { year, personRef }),
    initialFormState({
      target_percent: "",
      reason: "",
    } satisfies TargetValues) as TargetState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={targetSchema}
      labels={TARGET_LABELS}
      idScope="target"
      submitLabel="Save the target"
      pendingLabel="Saving…"
      aria-label="Set their own bonus target"
    >
      <TextField
        name="target_percent"
        inputMode="decimal"
        className="sm:max-w-48"
        essential
        description="As the tiers are set: 40 is 4.8 salaries. Leave it empty to put them back on the tier's target."
      />
      <TextareaField name="reason" required />
    </ActionForm>
  );
}

/** A People Committee member approves or rejects the run that waits (A-247). */
export function DecisionForm({ year, runNo }: { year: number; runNo: number }) {
  const [state, action, pending] = useActionState(
    decideBonusRun.bind(null, { year, runNo }),
    initialFormState({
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
      idScope="decision"
      submitLabel="Record the decision"
      pendingLabel="Saving…"
      aria-label="The People Committee's decision"
    >
      <ChoiceField
        name="decision"
        required
        choices={DECISIONS.map((value) => ({
          value,
          label: DECISION_CHOICE_LABELS[value],
        }))}
      />
      <TextareaField
        name="reason"
        required
        essential
        description="Kept with the decision; Rewards and the CPO are told."
      />
    </ActionForm>
  );
}

/** The CPO decides whether an overpaid amount is recovered (A-249, D-I). */
export function RecoveryForm({
  year,
  runNo,
  personRef,
}: {
  year: number;
  runNo: number;
  personRef: string;
}) {
  const [state, action, pending] = useActionState(
    decideBonusRecovery.bind(null, { year, runNo, personRef }),
    initialFormState({
      decision: "",
      reason: "",
    } satisfies RecoveryValues) as RecoveryState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={recoverySchema}
      labels={RECOVERY_LABELS}
      idScope={`recovery-${personRef}`}
      submitLabel="Save the decision"
      pendingLabel="Saving…"
      aria-label="Recover the overpaid amount or not"
    >
      <ChoiceField
        name="decision"
        required
        choices={RECOVERIES.map((value) => ({
          value,
          label: RECOVERY_CHOICE_LABELS[value],
        }))}
      />
      <TextareaField name="reason" required />
    </ActionForm>
  );
}

/** The person acknowledges their letter once, with an optional response (A-248). */
export function AcknowledgeLetterForm({ year }: { year: number }) {
  const [state, action, pending] = useActionState(
    acknowledgeBonusLetter.bind(null, year),
    initialFormState({
      response: "",
    } satisfies AcknowledgementValues) as AcknowledgementState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={acknowledgementSchema}
      labels={ACKNOWLEDGEMENT_LABELS}
      idScope="letter"
      submitLabel="Acknowledge"
      pendingLabel="Saving…"
      aria-label="Acknowledge your bonus letter"
    >
      <TextareaField
        name="response"
        description="Kept with your acknowledgement."
      />
    </ActionForm>
  );
}
