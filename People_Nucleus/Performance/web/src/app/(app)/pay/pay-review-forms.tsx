"use client";

import { useActionState, useState, useTransition } from "react";

import { ActionForm, TextareaField, TextField } from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import { initialFormState } from "@/lib/forms";
import {
  ACKNOWLEDGE_LABELS,
  ADJUST_LABELS,
  APPROVE_LABELS,
  PROMOTION_LABELS,
  SEND_BACK_LABELS,
  SIGN_OFF_LABELS,
  WITHDRAW_LABELS,
  acknowledgeSchema,
  adjustSchema,
  approveSchema,
  promotionSchema,
  sendBackSchema,
  signOffSchema,
  withdrawSchema,
  type AcknowledgeValues,
  type AdjustValues,
  type ApproveValues,
  type PromotionValues,
  type SendBackValues,
  type SignOffScope,
  type SignOffValues,
  type WithdrawValues,
} from "@/lib/pay-review";
import { cn } from "@/lib/utils";

import type { ActionResult } from "../scorecards/actions";
import {
  acknowledgeSalaryLetter,
  adjustIncrease,
  approveSheet,
  checkUnit,
  openPayReview,
  recordPromotion,
  sendBackSheet,
  signOffReview,
  submitSheet,
  withdrawPromotion,
  type AcknowledgeState,
  type AdjustState,
  type ApproveState,
  type PromotionState,
  type SendBackState,
  type SignOffState,
  type WithdrawState,
} from "./pay-review-actions";

/**
 * Pay review forms (plan R3-4B). Each is offered only where the API's
 * `can_*` says so; every change to an increase asks for its reason, and the
 * backend's checks (the limit, the window, the order of the steps) are the
 * ones that count.
 */

/** A button with an in-page confirmation that says what it does. */
export function DeskStep({
  label,
  confirmText,
  confirmLabel,
  run,
  primary = false,
  testId,
}: {
  label: string;
  confirmText: string;
  confirmLabel: string;
  run: () => Promise<ActionResult>;
  primary?: boolean;
  testId?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function go() {
    startTransition(async () => {
      const answer = await run();
      setOutcome(answer);
      if (answer.ok) setConfirming(false);
    });
  }

  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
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

export function OpenDeskStep({ year }: { year: number }) {
  return (
    <DeskStep
      label="Open the pay review desk"
      confirmText="This applies the approved option to each person and gives every manager their sheet. Opening it again restarts every sheet."
      confirmLabel="Open the desk"
      run={() => openPayReview(year)}
      primary
    />
  );
}

export function SubmitSheetStep({
  year,
  sheetId,
}: {
  year: number;
  sheetId: string;
}) {
  return (
    <DeskStep
      label="Submit the sheet"
      confirmText="Once submitted, the numbers change only if the sheet is sent back to you."
      confirmLabel="Submit"
      run={() => submitSheet({ year, sheetId })}
      primary
    />
  );
}

export function CheckUnitStep({
  year,
  unitRef,
  unitName,
}: {
  year: number;
  unitRef: string | null;
  unitName: string;
}) {
  return (
    <DeskStep
      label="Mark checked"
      confirmText={`Mark every sheet of ${unitName} checked. The budgets and ordering flags shown are the ones you checked.`}
      confirmLabel="Mark checked"
      run={() => checkUnit({ year, unitRef })}
    />
  );
}

/** The manager's final increase for one person, within the range shown (A-254). */
export function AdjustForm({
  year,
  personRef,
  name,
  percent,
  range,
}: {
  year: number;
  personRef: string;
  name: string;
  percent: string;
  range: string;
}) {
  const [state, action, pending] = useActionState(
    adjustIncrease.bind(null, { year, personRef }),
    initialFormState({
      percent,
      reason: "",
    } satisfies AdjustValues) as AdjustState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={adjustSchema}
      labels={ADJUST_LABELS}
      idScope={`adjust-${personRef}`}
      submitLabel="Save"
      pendingLabel="Saving…"
      aria-label={`Change ${name}'s increase`}
      className="max-w-xl"
    >
      <TextField
        name="percent"
        inputMode="decimal"
        className="sm:max-w-40"
        required
        essential
        description={`Between ${range}, to one decimal.`}
      />
      <TextareaField name="reason" rows={2} required />
    </ActionForm>
  );
}

export function ApproveSheetForm({
  year,
  sheetId,
}: {
  year: number;
  sheetId: string;
}) {
  const [state, action, pending] = useActionState(
    approveSheet.bind(null, { year, sheetId }),
    initialFormState({ reason: "" } satisfies ApproveValues) as ApproveState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={approveSchema}
      labels={APPROVE_LABELS}
      idScope={`approve-${sheetId}`}
      submitLabel="Approve the sheet"
      pendingLabel="Approving…"
      aria-label="Approve the sheet"
    >
      <TextareaField name="reason" rows={2} />
    </ActionForm>
  );
}

export function SendBackForm({
  year,
  sheetId,
}: {
  year: number;
  sheetId: string;
}) {
  const [state, action, pending] = useActionState(
    sendBackSheet.bind(null, { year, sheetId }),
    initialFormState({ reason: "" } satisfies SendBackValues) as SendBackState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={sendBackSchema}
      labels={SEND_BACK_LABELS}
      idScope={`send-back-${sheetId}`}
      submitLabel="Send it back"
      pendingLabel="Sending…"
      aria-label="Send the sheet back"
    >
      <TextareaField
        name="reason"
        rows={2}
        required
        essential
        description="The manager sees this reason."
      />
    </ActionForm>
  );
}

export function SignOffForm({
  year,
  scope,
  label,
}: {
  year: number;
  scope: SignOffScope;
  label: string;
}) {
  const [state, action, pending] = useActionState(
    signOffReview.bind(null, { year, scope }),
    initialFormState({ reason: "" } satisfies SignOffValues) as SignOffState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={signOffSchema}
      labels={SIGN_OFF_LABELS}
      idScope={`sign-off-${scope}`}
      submitLabel={label}
      pendingLabel="Signing off…"
      aria-label={label}
    >
      <TextareaField name="reason" rows={2} />
    </ActionForm>
  );
}

export function PromotionForm({ year }: { year: number }) {
  const [state, action, pending] = useActionState(
    recordPromotion.bind(null, year),
    initialFormState({
      person_ref: "",
      new_grade: "",
      increase_percent: "",
      reason: "",
    } satisfies PromotionValues) as PromotionState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={promotionSchema}
      labels={PROMOTION_LABELS}
      idScope="promotion"
      submitLabel="Record the promotion"
      pendingLabel="Saving…"
      aria-label="Record a promotion"
      className="max-w-2xl"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          name="person_ref"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <TextField
          name="new_grade"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <TextField name="increase_percent" inputMode="decimal" required />
      </div>
      <TextareaField name="reason" rows={2} required />
    </ActionForm>
  );
}

export function WithdrawPromotionForm({
  year,
  personRef,
  name,
}: {
  year: number;
  personRef: string;
  name: string;
}) {
  const [state, action, pending] = useActionState(
    withdrawPromotion.bind(null, { year, personRef }),
    initialFormState({ reason: "" } satisfies WithdrawValues) as WithdrawState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={withdrawSchema}
      labels={WITHDRAW_LABELS}
      idScope={`withdraw-${personRef}`}
      submitLabel="Withdraw"
      pendingLabel="Withdrawing…"
      aria-label={`Withdraw ${name}'s promotion`}
    >
      <TextareaField name="reason" rows={2} required />
    </ActionForm>
  );
}

export function AcknowledgeSalaryLetterForm({ year }: { year: number }) {
  const [state, action, pending] = useActionState(
    acknowledgeSalaryLetter.bind(null, year),
    initialFormState({
      response: "",
    } satisfies AcknowledgeValues) as AcknowledgeState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={acknowledgeSchema}
      labels={ACKNOWLEDGE_LABELS}
      idScope="salary-letter"
      submitLabel="Acknowledge"
      pendingLabel="Saving…"
      aria-label="Acknowledge your salary letter"
    >
      <TextareaField
        name="response"
        description="Kept with your acknowledgement."
      />
    </ActionForm>
  );
}
