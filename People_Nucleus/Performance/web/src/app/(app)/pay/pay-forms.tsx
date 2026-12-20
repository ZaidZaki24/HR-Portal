"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import {
  ActionForm,
  ChoiceField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { XLSX_TYPE } from "@/lib/pay-data";
import { initialFormState } from "@/lib/forms";
import {
  APPLIES_LABELS,
  EXPORT_LABELS,
  HOLD_APPLIES,
  HOLD_LABELS,
  HOLD_TYPE_LABELS,
  HOLD_TYPES,
  LIFT_LABELS,
  exportSchema,
  holdSchema,
  liftSchema,
  type HoldCandidate,
  type HoldValues,
} from "@/lib/pay";

import {
  downloadPayExport,
  exportPay,
  liftHold,
  raiseHold,
  type ExportState,
  type HoldState,
  type ReasonState,
} from "./actions";

/**
 * Export the pay records this person may see (R-06, A-181). The backend
 * records the export with its reason first; the browser then saves the
 * file, which is headed with who exported it, when and why.
 */
export function ExportForm() {
  const [state, action, pending] = useActionState(
    exportPay,
    initialFormState({ reason: "" }) as ExportState,
  );
  const [saved, setSaved] = useState<string | null>(null);
  const fetched = useRef<string | null>(null);
  useEffect(() => {
    const id = state.exportId;
    if (!id || fetched.current === id) return;
    fetched.current = id;
    void downloadPayExport(id).then((found) => {
      if (!found.ok) {
        setSaved(found.message);
        return;
      }
      const bytes = Uint8Array.from(atob(found.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
      const link = document.createElement("a");
      link.href = url;
      link.download = found.fileName;
      link.click();
      URL.revokeObjectURL(url);
      setSaved(`Saved ${found.fileName}.`);
    });
  }, [state.exportId]);
  return (
    <div className="flex flex-col gap-2">
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={exportSchema}
        labels={EXPORT_LABELS}
        submitLabel="Export to Excel"
        pendingLabel="Exporting…"
        aria-label="Export pay records"
        className="max-w-xl"
      >
        <TextareaField
          name="reason"
          required

          description="The file carries your name, the time and this reason, and the export is logged."
        />
      </ActionForm>
      {saved ? (
        <p role="status" className="text-muted-foreground text-sm">
          {saved}
        </p>
      ) : null}
    </div>
  );
}

/** Compliance puts a person's bonus, increment or both on hold (A-182). */
export function RaiseHoldForm({ candidates }: { candidates: HoldCandidate[] }) {
  const [state, action, pending] = useActionState(
    raiseHold,
    initialFormState({
      person_ref: candidates.length === 1 ? candidates[0].person_ref : "",
      hold_type: "",
      applies_to: "",
      case_reference: "",
      reason: "",
    } satisfies HoldValues) as HoldState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={holdSchema}
      labels={HOLD_LABELS}
      submitLabel="Put on hold"
      pendingLabel="Saving…"
      aria-label="Put pay on hold"
      className="max-w-xl"
    >
      <ChoiceField
        name="person_ref"
        required
        choices={candidates.map((c) => ({
          value: c.person_ref,
          label: c.unit_name
            ? `${c.display_name}, ${c.unit_name}`
            : c.display_name,
        }))}
      />
      <ChoiceField
        name="hold_type"
        required
        choices={HOLD_TYPES.map((value) => ({
          value,
          label: HOLD_TYPE_LABELS[value],
        }))}
      />
      <ChoiceField
        name="applies_to"
        required
        description="The numbers are still calculated; they are not released until the hold is lifted."
        choices={HOLD_APPLIES.map((value) => ({
          value,
          label: APPLIES_LABELS[value],
        }))}
      />
      <TextField name="case_reference" required className="sm:max-w-72" />
      <TextareaField
        name="reason"
        required

        description="Rewards and the CPO are told. The person, their managers and HRBPs are not."
      />
    </ActionForm>
  );
}

/** Compliance lifts a hold, with a reason (A-183). */
export function LiftHoldForm({ holdId }: { holdId: string }) {
  const [state, action, pending] = useActionState(
    liftHold.bind(null, holdId),
    initialFormState({ reason: "" }) as ReasonState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={liftSchema}
      labels={LIFT_LABELS}
      submitLabel="Lift the hold"
      pendingLabel="Lifting…"
      aria-label="Lift the hold"
      className="max-w-xl"
    >
      <TextareaField name="reason" required />
    </ActionForm>
  );
}
