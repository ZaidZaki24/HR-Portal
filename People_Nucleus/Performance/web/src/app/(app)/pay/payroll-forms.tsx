"use client";

import { Download } from "lucide-react";
import { useActionState, useState, useTransition } from "react";

import { ActionForm, FileField, TextareaField } from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import { initialFormState } from "@/lib/forms";
import { XLSX_TYPE } from "@/lib/pay-data";
import {
  CLOSE_LABELS,
  ELEMENT_LABELS,
  EXPLAIN_LABELS,
  REJECT_LABELS,
  RETURN_LABELS,
  closeSchema,
  explainSchema,
  rejectSchema,
  returnSchema,
  type CloseValues,
  type ExplainValues,
  type PayrollElementKind,
  type RejectValues,
  type ReturnValues,
} from "@/lib/payroll";
import { cn } from "@/lib/utils";

import type { ActionResult } from "../scorecards/actions";
import { DeskStep } from "./pay-review-forms";
import {
  approvePayrollFile,
  closePlanYear,
  downloadPayrollFile,
  downloadReturnTemplate,
  explainPayrollBreak,
  makePayrollFiles,
  rejectPayrollFile,
  uploadPayrollReturn,
  type CloseState,
  type ExplainState,
  type RejectState,
  type ReturnState,
} from "./payroll-actions";

/**
 * Payroll forms (plan R3-5A). Each is offered only where the API's `can_*`
 * says so; a rejection and an explanation ask for their reason, and the
 * backend's checks (maker is not checker, the control totals, the exact
 * match) are the ones that count.
 */

export function MakeFilesStep({
  year,
  element,
  owed,
}: {
  year: number;
  element: PayrollElementKind;
  owed: string;
}) {
  const label = ELEMENT_LABELS[element].toLowerCase();
  return (
    <DeskStep
      label={`Make the ${label} files`}
      confirmText={`Make a file per currency of what is owed now: ${owed}. People who wait stay out until a later file.`}
      confirmLabel="Make the files"
      run={() => makePayrollFiles({ year, element })}
      primary
      testId={`make-${element}`}
    />
  );
}

export function ApproveFileStep({
  year,
  fileId,
}: {
  year: number;
  fileId: string;
}) {
  return (
    <DeskStep
      label="Approve the file"
      confirmText="Approve it only if the headcount and total above match what you checked. Once approved it may be downloaded and sent to payroll."
      confirmLabel="Approve"
      run={() => approvePayrollFile({ year, fileId })}
      primary
    />
  );
}

export function RejectFileForm({
  year,
  fileId,
}: {
  year: number;
  fileId: string;
}) {
  const [state, action, pending] = useActionState(
    rejectPayrollFile.bind(null, { year, fileId }),
    initialFormState({ reason: "" } satisfies RejectValues) as RejectState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={rejectSchema}
      labels={REJECT_LABELS}
      idScope={`reject-${fileId}`}
      submitLabel="Reject the file"
      pendingLabel="Rejecting…"
      aria-label="Reject the file"
      className="max-w-xl"
    >
      <TextareaField
        name="reason"
        rows={2}
        required
        essential
        description="The maker sees this reason."
      />
    </ActionForm>
  );
}

type Saved = Awaited<ReturnType<typeof downloadPayrollFile>>;

/** A file the browser saves; its message says what happened. */
function SaveButton({
  label,
  fetchFile,
  testId,
}: {
  label: string;
  fetchFile: () => Promise<Saved>;
  testId?: string;
}) {
  const [answer, setAnswer] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    startTransition(async () => {
      const found = await fetchFile();
      if (!found.ok) {
        setAnswer(found);
        return;
      }
      const bytes = Uint8Array.from(atob(found.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
      const link = document.createElement("a");
      link.href = url;
      link.download = found.fileName;
      link.click();
      URL.revokeObjectURL(url);
      setAnswer({ ok: true, message: `Downloaded ${found.fileName}.` });
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3" data-testid={testId}>
      <Button
        variant="outline"
        className="h-11 md:h-9"
        disabled={pending}
        onClick={save}
      >
        <Download aria-hidden />
        {pending ? "Preparing…" : label}
      </Button>
      <p
        role={answer && !answer.ok ? "alert" : "status"}
        className={cn("text-sm", answer && !answer.ok && "text-destructive")}
      >
        {answer?.message ?? ""}
      </p>
    </div>
  );
}

export function DownloadFileButton({
  year,
  fileId,
}: {
  year: number;
  fileId: string;
}) {
  return (
    <SaveButton
      label="Download the file"
      fetchFile={() => downloadPayrollFile({ year, fileId })}
      testId="download-payroll-file"
    />
  );
}

export function UploadReturnForm({
  year,
  fileId,
}: {
  year: number;
  fileId: string;
}) {
  const [state, action, pending] = useActionState(
    uploadPayrollReturn.bind(null, { year, fileId }),
    initialFormState({ return_file: "" } satisfies ReturnValues) as ReturnState,
  );
  return (
    <div className="flex flex-col gap-4">
      <SaveButton
        label="Download the return template"
        fetchFile={() => downloadReturnTemplate()}
      />
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={returnSchema}
        defaultValues={{ return_file: undefined }}
        labels={RETURN_LABELS}
        idScope={`return-${fileId}`}
        submitLabel="Load the return"
        pendingLabel="Matching every line…"
        aria-label="Load the payroll return"
        className="max-w-xl"
      >
        <FileField
          name="return_file"
          required
          essential
          accept=".xlsx"
          description="A corrected return replaces the one before; the newest counts."
        />
      </ActionForm>
    </div>
  );
}

export function ExplainBreakForm({
  year,
  breakId,
  name,
}: {
  year: number;
  breakId: string;
  name: string;
}) {
  const [state, action, pending] = useActionState(
    explainPayrollBreak.bind(null, { year, breakId }),
    initialFormState({ reason: "" } satisfies ExplainValues) as ExplainState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={explainSchema}
      labels={EXPLAIN_LABELS}
      idScope={`explain-${breakId}`}
      submitLabel="Explain"
      pendingLabel="Saving…"
      aria-label={`Explain the break for ${name}`}
      className="max-w-xl"
    >
      <TextareaField name="reason" rows={2} required />
    </ActionForm>
  );
}

export function CloseYearForm({ year }: { year: number }) {
  const [state, action, pending] = useActionState(
    closePlanYear.bind(null, year),
    initialFormState({ reason: "" } satisfies CloseValues) as CloseState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={closeSchema}
      labels={CLOSE_LABELS}
      idScope="close-year"
      submitLabel={`Close plan year ${year}`}
      pendingLabel="Closing…"
      aria-label={`Close plan year ${year}`}
      className="max-w-xl"
    >
      <TextareaField
        name="reason"
        rows={2}
        essential
        description="Closing is final: no file, return or explanation can be added after."
      />
    </ActionForm>
  );
}
