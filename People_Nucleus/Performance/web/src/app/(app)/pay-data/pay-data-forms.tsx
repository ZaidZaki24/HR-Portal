"use client";

import { Download } from "lucide-react";
import Link from "next/link";
import { useActionState, useState, useTransition } from "react";

import {
  ActionForm,
  ChoiceField,
  FileField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { initialFormState } from "@/lib/forms";
import {
  BENCHMARK_UPLOAD_LABELS,
  benchmarkUploadSchema,
  COMMISSION_UPLOAD_LABELS,
  commissionUploadSchema,
  QUARTERS,
  REASON_MAX,
  REJECT_LABELS,
  rejectSchema,
  SURVEY_NAME_MAX,
  VEON_UPLOAD_LABELS,
  veonUploadSchema,
  XLSX_TYPE,
} from "@/lib/pay-data";
import { cn } from "@/lib/utils";

import type { ActionResult } from "../scorecards/actions";
import {
  approveUpload,
  downloadTemplate,
  rejectUpload,
  uploadBenchmark,
  uploadCommission,
  uploadVeon,
  type BenchmarkFormState,
  type CommissionFormState,
  type FileFormState,
  type ReasonFormState,
} from "./actions";

type Template = Parameters<typeof downloadTemplate>[0];

/** The blank file, saved by the browser; its message says what happened. */
function DownloadTemplate({
  template,
  label,
}: {
  template: Template;
  label: string;
}) {
  const [answer, setAnswer] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    startTransition(async () => {
      const found = await downloadTemplate(template);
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
    <div className="flex flex-wrap items-center gap-3">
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

function Panel({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="glass flex max-w-xl flex-col gap-4 rounded-2xl border p-5 sm:p-6"
    >
      <h2 id={id} className="title-section">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Rewards loads a new benchmark version (A-170). */
export function LoadBenchmark() {
  const [state, action, pending] = useActionState(
    uploadBenchmark,
    initialFormState({
      benchmark_file: "",
      survey_name: "",
      survey_date: "",
    }) as BenchmarkFormState,
  );
  return (
    <Panel id="load-benchmark" title="Load a benchmark">
      <DownloadTemplate
        template={{ kind: "benchmark" }}
        label="Download the template"
      />
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={benchmarkUploadSchema}
        defaultValues={{
          benchmark_file: undefined,
          survey_name: "",
          survey_date: "",
        }}
        labels={BENCHMARK_UPLOAD_LABELS}
        submitLabel="Load benchmark"
        pendingLabel="Checking every row…"
        aria-label="Load a benchmark"
      >
        <TextField name="survey_name" required maxLength={SURVEY_NAME_MAX} />
        <TextField name="survey_date" type="date" required />
        <FileField name="benchmark_file" required accept=".xlsx" />
      </ActionForm>
    </Panel>
  );
}

/** Rewards loads a quarter's commission list (A-171). */
export function LoadCommission({ planYear }: { planYear: number }) {
  const [state, action, pending] = useActionState(
    uploadCommission.bind(null, planYear),
    initialFormState({
      commission_file: "",
      quarter: "",
    }) as CommissionFormState,
  );
  const [quarter, setQuarter] = useState(1);
  return (
    <Panel
      id="load-commission"
      title={`Load a commission list for ${planYear}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="template-quarter" className="text-sm">
          Template for
        </label>
        <select
          id="template-quarter"
          className="border-input bg-background h-11 rounded-lg border px-2 text-sm md:h-9"
          value={quarter}
          onChange={(event) => setQuarter(Number(event.target.value))}
        >
          {QUARTERS.map((q) => (
            <option key={q} value={q}>
              Q{q} {planYear}
            </option>
          ))}
        </select>
      </div>
      <DownloadTemplate
        template={{ kind: "commission", planYear, quarter }}
        label="Download the template"
      />
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={commissionUploadSchema}
        defaultValues={{ commission_file: undefined, quarter: "" }}
        labels={COMMISSION_UPLOAD_LABELS}
        submitLabel="Load list"
        pendingLabel="Checking every row…"
        aria-label="Load a commission list"
      >
        <ChoiceField
          name="quarter"
          required
          choices={QUARTERS.map((q) => ({ value: q, label: `Q${q}` }))}
        />
        <FileField name="commission_file" required accept=".xlsx" />
      </ActionForm>
    </Panel>
  );
}

/**
 * Finance loads the VEON Group scorecard from VEON's file (A-169). It stays
 * for Finance once loaded, so the answer to a load still shows; the form goes
 * once the scorecard has results, when further numbers come through its own
 * results template.
 */
export function LoadVeon({
  planYear,
  canLoad,
  scorecardId,
}: {
  planYear: number;
  canLoad: boolean;
  scorecardId: string | null;
}) {
  const [state, action, pending] = useActionState(
    uploadVeon.bind(null, planYear),
    initialFormState({ file: "" }) as FileFormState,
  );
  const loaded = scorecardId !== null;
  return (
    <Panel id="load-veon" title={`VEON Group scorecard ${planYear}`}>
      {canLoad ? (
        <>
          <p className="text-muted-foreground text-sm">
            {loaded
              ? "A new file replaces the lines while the scorecard has no results."
              : "Load it as VEON sent it. Year results in the file wait for a second Finance person."}
          </p>
          <DownloadTemplate
            template={{ kind: "veon", planYear }}
            label="Download the template"
          />
          <ActionForm
            action={action}
            state={state}
            pending={pending}
            schema={veonUploadSchema}
            defaultValues={{ file: undefined }}
            labels={VEON_UPLOAD_LABELS}
            submitLabel="Load scorecard"
            pendingLabel="Checking every row…"
            aria-label="Load the VEON Group scorecard"
          >
            <FileField name="file" required accept=".xlsx" />
          </ActionForm>
        </>
      ) : (
        <>
          <p
            role="status"
            className="text-sm empty:hidden"
            data-testid="veon-loaded"
          >
            {state.status === "success" ? state.message : ""}
          </p>
          <p className="text-muted-foreground text-sm">
            {loaded
              ? "It has results, so its lines stay. Load further numbers on the scorecard's own page."
              : "It is locked for this year."}
          </p>
          {scorecardId ? (
            <Link
              href={`/scorecards/${scorecardId}`}
              className={buttonVariants({
                variant: "outline",
                className: "h-11 self-start md:h-9",
              })}
            >
              Open the scorecard
            </Link>
          ) : null}
        </>
      )}
    </Panel>
  );
}

/** A second Rewards person approves or rejects a file (A-167). */
export function CheckUpload({
  uploadId,
  what,
}: {
  uploadId: string;
  what: string;
}) {
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [pending, startTransition] = useTransition();
  const [state, action, rejectPending] = useActionState(
    rejectUpload.bind(null, uploadId),
    initialFormState({ reason: "" }) as ReasonFormState,
  );

  return (
    <section
      aria-labelledby="check-heading"
      className="glass flex max-w-xl flex-col gap-4 rounded-2xl border p-5 sm:p-6"
    >
      <h2 id="check-heading" className="title-section">
        Check this file
      </h2>
      <p className="text-muted-foreground text-sm">
        Approve it if the rows match what was sent. It is then in force, unless
        a newer file is.
      </p>
      {state.status !== "success" ? (
        <div className="flex flex-wrap gap-2">
          <Button
            className="h-11 md:h-9"
            disabled={pending || outcome?.ok === true}
            onClick={() =>
              startTransition(async () =>
                setOutcome(await approveUpload(uploadId)),
              )
            }
          >
            {pending ? "Approving…" : `Approve ${what}`}
          </Button>
          {!rejecting && outcome?.ok !== true ? (
            <Button
              variant="outline"
              className="h-11 md:h-9"
              onClick={() => setRejecting(true)}
            >
              Reject
            </Button>
          ) : null}
        </div>
      ) : null}
      <p
        role={outcome && !outcome.ok ? "alert" : "status"}
        className={cn(
          "text-sm empty:hidden",
          outcome && !outcome.ok && "text-destructive",
        )}
      >
        {outcome?.message ?? ""}
      </p>
      {rejecting ? (
        <ActionForm
          action={action}
          state={state}
          pending={rejectPending}
          schema={rejectSchema}
          defaultValues={{ reason: "" }}
          labels={REJECT_LABELS}
          submitLabel="Reject file"
          pendingLabel="Rejecting…"
          aria-label={`Reject ${what}`}
        >
          <TextareaField
            name="reason"
            required
            maxLength={REASON_MAX}
            rows={3}
          />
        </ActionForm>
      ) : null}
    </section>
  );
}
