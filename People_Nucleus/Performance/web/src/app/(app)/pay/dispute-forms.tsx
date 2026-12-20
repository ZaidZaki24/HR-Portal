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
  CORRECTION_DECISION_CHOICES,
  CORRECTION_DECISION_LABELS,
  CORRECTION_LABELS,
  OVERPAID_CHOICES,
  SETTLE_LABELS,
  correctionDecisionSchema,
  correctionSchema,
  settleSchema,
  type CorrectionDecisionValues,
  type CorrectionValues,
  type SettleValues,
  CHECK_LABELS,
  DECISION_LABELS,
  ELEMENT_LABELS,
  ESCALATE_LABELS,
  OUTCOME_CHOICES,
  RAISE_LABELS,
  checkSchema,
  decisionSchema,
  escalateSchema,
  raiseSchema,
  type CheckValues,
  type DecisionValues,
  type EscalateValues,
  type PayDisputeElement,
  type RaiseValues,
} from "@/lib/pay-disputes";

import {
  correctPayDispute,
  decidePayCorrection,
  settleBonusDispute,
  type CorrectionDecisionState,
  type CorrectionState,
  type SettleState,
  checkPayDispute,
  decidePayDispute,
  escalatePayDispute,
  raisePayDispute,
  type CheckState,
  type DecisionState,
  type EscalateState,
  type RaiseState,
} from "./dispute-actions";

/**
 * Pay dispute forms (plan R3-5B, second half). Each is offered only where
 * the API says the move is the caller's; every step asks for its reason, and
 * the backend's checks (the deadline, the order, who decides) are the ones
 * that count.
 */

export function RaiseDisputeForm({
  year,
  elements,
}: {
  year: number;
  elements: PayDisputeElement[];
}) {
  const [state, action, pending] = useActionState(
    raisePayDispute.bind(null, year),
    initialFormState({
      element: elements.length === 1 ? elements[0] : "",
      reason: "",
    } satisfies RaiseValues) as RaiseState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={raiseSchema}
      labels={RAISE_LABELS}
      idScope="raise-pay-dispute"
      submitLabel="Dispute"
      pendingLabel="Sending…"
      aria-label="Dispute a pay letter"
      className="max-w-xl"
    >
      <ChoiceField
        name="element"
        required
        choices={elements.map((e) => ({ value: e, label: ELEMENT_LABELS[e] }))}
      />
      <TextareaField
        name="reason"
        rows={3}
        required
        essential
        description="Say what you think is wrong. Rewards, the HRBP covering you and the CPO read it."
      />
    </ActionForm>
  );
}

export function EscalateDisputeForm({
  year,
  element,
}: {
  year: number;
  element: PayDisputeElement;
}) {
  const [state, action, pending] = useActionState(
    escalatePayDispute.bind(null, { year, element }),
    initialFormState({ reason: "" } satisfies EscalateValues) as EscalateState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={escalateSchema}
      labels={ESCALATE_LABELS}
      idScope={`escalate-${element}`}
      submitLabel="Take it to the CPO"
      pendingLabel="Sending…"
      aria-label="Take the decision to the CPO"
      className="max-w-xl"
    >
      <TextareaField
        name="reason"
        rows={2}
        required
        essential
        description="The CPO's decision is final."
      />
    </ActionForm>
  );
}

export function CheckDisputeForm({
  year,
  person,
  element,
}: {
  year: number;
  person: string;
  element: PayDisputeElement;
}) {
  const [state, action, pending] = useActionState(
    checkPayDispute.bind(null, { year, person, element }),
    initialFormState({ note: "" } satisfies CheckValues) as CheckState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={checkSchema}
      labels={CHECK_LABELS}
      idScope={`check-${person}-${element}`}
      submitLabel="Record the check"
      pendingLabel="Recording…"
      aria-label="Record Rewards' check"
      className="max-w-xl"
    >
      <TextareaField
        name="note"
        rows={2}
        required
        essential
        description="What the calculation's inputs show against the record. The HRBP decides after reading it."
      />
    </ActionForm>
  );
}

export function DecideDisputeForm({
  year,
  person,
  element,
  final,
}: {
  year: number;
  person: string;
  element: PayDisputeElement;
  final: boolean;
}) {
  const [state, action, pending] = useActionState(
    decidePayDispute.bind(null, { year, person, element, final }),
    initialFormState({
      outcome: "",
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
      idScope={`decide-${person}-${element}`}
      submitLabel={final ? "Record the final decision" : "Record the decision"}
      pendingLabel="Recording…"
      aria-label={final ? "The CPO's decision" : "The HRBP's decision"}
      className="max-w-xl"
    >
      <ChoiceField name="outcome" required choices={OUTCOME_CHOICES} />
      <TextareaField
        name="reason"
        rows={2}
        required
        essential
        description={
          final
            ? "Final. A recalculated figure goes to Rewards to correct."
            : "The person may take it to the CPO. A recalculated figure goes to Rewards to correct."
        }
      />
    </ActionForm>
  );
}

export function SettleBonusForm({
  year,
  person,
}: {
  year: number;
  person: string;
}) {
  const [state, action, pending] = useActionState(
    settleBonusDispute.bind(null, { year, person }),
    initialFormState({
      run_no: "",
      note: "",
    } satisfies SettleValues) as SettleState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={settleSchema}
      labels={SETTLE_LABELS}
      idScope={`settle-${person}`}
      submitLabel="Settle the dispute"
      pendingLabel="Settling…"
      aria-label="Settle by a bonus restatement"
      className="max-w-xl"
    >
      <TextField
        name="run_no"
        required
        inputMode="numeric"
        description="Fix the input on the Bonus tab, run a restatement and have the People Committee approve it; then name it here."
        essential
      />
      <TextareaField name="note" rows={2} required />
    </ActionForm>
  );
}

export function CorrectionForm({
  year,
  person,
  element,
}: {
  year: number;
  person: string;
  element: "merit" | "promotion";
}) {
  const [state, action, pending] = useActionState(
    correctPayDispute.bind(null, { year, person, element }),
    initialFormState({
      reason: "",
      promotion_grade: "",
      promotion_percent: "",
    } satisfies CorrectionValues) as CorrectionState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={correctionSchema}
      labels={CORRECTION_LABELS}
      idScope={`correct-${person}-${element}`}
      submitLabel="Recalculate from the records"
      pendingLabel="Recalculating…"
      aria-label="Correct the increase"
      className="max-w-xl"
    >
      <TextareaField
        name="reason"
        rows={2}
        required
        essential
        description="Fix the source first (the salary in the people source, the rating, the benchmark). The engine re-reads everything for this person against the approved matrix; nobody types a figure."
      />
      {element === "promotion" ? (
        <>
          <TextField name="promotion_grade" required />
          <TextField name="promotion_percent" required inputMode="decimal" />
        </>
      ) : null}
    </ActionForm>
  );
}

export function DecideCorrectionForm({
  year,
  person,
  element,
  lowered,
}: {
  year: number;
  person: string;
  element: "merit" | "promotion";
  lowered: boolean;
}) {
  const [state, action, pending] = useActionState(
    decidePayCorrection.bind(null, { year, person, element }),
    initialFormState({
      decision: "",
      overpaid: "",
      reason: "",
    } satisfies CorrectionDecisionValues) as CorrectionDecisionState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={correctionDecisionSchema}
      labels={CORRECTION_DECISION_LABELS}
      idScope={`decide-correction-${person}-${element}`}
      submitLabel="Record the decision"
      pendingLabel="Recording…"
      aria-label="The CPO's decision on the correction"
      className="max-w-xl"
    >
      <ChoiceField
        name="decision"
        required
        choices={CORRECTION_DECISION_CHOICES}
      />
      {lowered ? (
        <ChoiceField
          name="overpaid"
          required
          essential
          description="The corrected figure is lower. Where it was already paid, recover the difference or waive it."
          choices={OVERPAID_CHOICES}
        />
      ) : null}
      <TextareaField name="reason" rows={2} required />
    </ActionForm>
  );
}
