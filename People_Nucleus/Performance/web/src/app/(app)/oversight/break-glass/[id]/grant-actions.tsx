"use client";

import { useActionState } from "react";

import { ActionForm, TextareaField, TextField } from "@/components/forms/form";
import {
  APPROVE_LABELS,
  approveSchema,
  DECLINE_LABELS,
  declineSchema,
  END_LABELS,
  endSchema,
  REASON_MAX,
} from "@/lib/break-glass";
import { formatDay } from "@/lib/format";
import { initialFormState } from "@/lib/forms";

import {
  approveBreakGlass,
  declineBreakGlass,
  endBreakGlass,
  type ApproveState,
  type ReasonState,
} from "../../actions";

/** The CPO approves, as asked or to an earlier day. */
export function ApproveForm({
  grantId,
  requestedUntil,
}: {
  grantId: string;
  requestedUntil: string;
}) {
  const [state, action, pending] = useActionState(
    approveBreakGlass.bind(null, grantId),
    initialFormState({ ends_on: requestedUntil, reason: "" }) as ApproveState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={approveSchema}
      labels={APPROVE_LABELS}
      submitLabel="Approve"
      pendingLabel="Approving…"
      aria-label="Approve access"
    >
      <TextField
        name="ends_on"
        type="date"
        className="sm:max-w-48"
        description={`${formatDay(requestedUntil)} was asked for; you may choose an earlier day.`}
      />
      <TextareaField name="reason" maxLength={REASON_MAX} rows={2} />
    </ActionForm>
  );
}

/** The CPO declines, with a reason the requester sees. */
export function DeclineForm({ grantId }: { grantId: string }) {
  const [state, action, pending] = useActionState(
    declineBreakGlass.bind(null, grantId),
    initialFormState({ reason: "" }) as ReasonState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={declineSchema}
      labels={DECLINE_LABELS}
      submitLabel="Decline"
      pendingLabel="Declining…"
      aria-label="Decline access"
    >
      <TextareaField
        name="reason"
        required
        maxLength={REASON_MAX}
        description="Goes to the person who asked."
      />
    </ActionForm>
  );
}

/** The requester or the CPO ends access before its last day. */
export function EndForm({ grantId }: { grantId: string }) {
  const [state, action, pending] = useActionState(
    endBreakGlass.bind(null, grantId),
    initialFormState({ reason: "" }) as ReasonState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={endSchema}
      labels={END_LABELS}
      submitLabel="End access"
      pendingLabel="Ending…"
      aria-label="End access"
      className="max-w-xl"
    >
      <TextareaField name="reason" maxLength={REASON_MAX} rows={2} />
    </ActionForm>
  );
}
