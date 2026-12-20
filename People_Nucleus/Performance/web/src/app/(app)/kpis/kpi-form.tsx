"use client";

import { useActionState, useEffect } from "react";
import { useFormContext } from "react-hook-form";

import { ElapsedField } from "@/components/forms/elapsed-field";
import {
  ActionForm,
  ChoiceField,
  SelectField,
  TextareaField,
  TextField,
  type ChoiceGroup,
} from "@/components/forms/form";
import { initialFormState } from "@/lib/forms";
import type { UsedDraft } from "@/lib/goal-agent";
import {
  KPI_FIELDS,
  KPI_LABELS,
  kpiDefaults,
  kpiSchema,
  REASON_MAX,
  type KpiValues,
  type KpiVersion,
} from "@/lib/kpis";
import {
  EVIDENCE_MAX,
  KPI_TYPE_CHOICES,
  NAME_MAX,
  UNIT_MAX,
} from "@/lib/team-kpis";

import { saveKpi, type KpiFormMode, type KpiFormState } from "./actions";

const BLANK = Object.fromEntries(KPI_FIELDS.map((f) => [f, ""])) as KpiValues;

const BUTTONS: Record<
  KpiFormMode["kind"],
  { submit: string; pending: string; draft: boolean }
> = {
  create: { submit: "Submit to manager", pending: "Sending…", draft: true },
  edit: { submit: "Submit to manager", pending: "Sending…", draft: true },
  agree: { submit: "Save edit and agree", pending: "Agreeing…", draft: false },
  change: { submit: "Propose change", pending: "Sending…", draft: false },
};

/**
 * Puts the Goal Agent's draft into the form when the person chooses to use
 * it. Every field stays editable; the weight is left as the person had it.
 */
function DraftFiller({ draft }: { draft: UsedDraft | null }) {
  const { setValue, getValues, setFocus } = useFormContext();
  useEffect(() => {
    if (!draft) return;
    for (const [name, value] of Object.entries(draft.values)) {
      setValue(name, value);
    }
    // The agent suggests no weight: take the person to the field still to
    // fill, or to the name when the weight is already there.
    const weight = getValues("content.weight_percent");
    setFocus(weight ? "content.name" : "content.weight_percent");
  }, [draft, setValue, getValues, setFocus]);
  return (
    <input
      type="hidden"
      name="agent_suggestion_id"
      value={draft?.suggestionId ?? ""}
      readOnly
    />
  );
}

/**
 * The one KPI form: a new KPI or a draft (submit, or save as a draft), the
 * line manager's edit before agreeing, and a mid-year change with its reason.
 * `weights` is the backend's own sentence about the person's weights, shown
 * beside the weight field; nothing is added up here.
 */
export function KpiForm({
  mode,
  groups,
  weights,
  version,
  label,
  draft = null,
}: {
  mode: KpiFormMode;
  groups: ChoiceGroup[];
  weights: string;
  version?: KpiVersion;
  label: string;
  /** The Goal Agent's draft the person chose to use (new KPIs only). */
  draft?: UsedDraft | null;
}) {
  const [state, action, pending] = useActionState(
    saveKpi.bind(null, mode),
    initialFormState(BLANK) as KpiFormState,
  );
  const buttons = BUTTONS[mode.kind];
  const { reason: reasonLabel, ...contentLabels } = KPI_LABELS;
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={kpiSchema}
      defaultValues={kpiDefaults(version)}
      labels={
        (mode.kind === "change"
          ? { ...contentLabels, reason: reasonLabel }
          : contentLabels) as typeof KPI_LABELS
      }
      submitLabel={buttons.submit}
      pendingLabel={buttons.pending}
      secondary={
        buttons.draft ? { label: "Save as draft", value: "draft" } : undefined
      }
      aria-label={label}
    >
      {mode.kind === "create" ? <DraftFiller draft={draft} /> : null}
      {mode.kind !== "change" ? <ElapsedField /> : null}
      <ChoiceField
        name="content.kpi_type"
        required
        choices={KPI_TYPE_CHOICES}
      />
      <TextField
        name="content.name"
        required
        maxLength={NAME_MAX}
        autoComplete="off"
        dir="auto"
        description="Specific and measurable, for example “Sign up 400 new merchants in Lahore”."
      />
      <SelectField
        name="content.parent"
        groups={groups}
        description="The goal above yours that this supports. Needed to submit."
        essential
      />
      <TextField
        name="content.weight_percent"
        inputMode="decimal"
        autoComplete="off"
        className="sm:max-w-32"
        description={weights}
        essential
      />
      <div className="grid gap-6 sm:grid-cols-2">
        <TextField
          name="content.unit"
          maxLength={UNIT_MAX}
          autoComplete="off"
          dir="auto"
        />
        <TextField
          name="content.baseline"
          inputMode="decimal"
          autoComplete="off"
        />
      </div>
      <div className="grid gap-6 sm:grid-cols-3">
        <TextField
          name="content.threshold"
          inputMode="decimal"
          autoComplete="off"
        />
        <TextField
          name="content.target"
          inputMode="decimal"
          autoComplete="off"
        />
        <TextField
          name="content.stretch"
          inputMode="decimal"
          autoComplete="off"
        />
      </div>
      <TextField
        name="content.due_date"
        type="date"
        className="sm:max-w-48"
        description="Needed for a milestone."
        essential
      />
      <TextField
        name="content.evidence_source"
        maxLength={EVIDENCE_MAX}
        autoComplete="off"
        dir="auto"
        description="Where progress can be checked, for example a dashboard or a report."
      />
      {mode.kind === "change" ? (
        <TextareaField
          name="reason"
          required
          maxLength={REASON_MAX}
          description="Why the KPI should change. Kept with the old and the new version."
        />
      ) : null}
    </ActionForm>
  );
}
