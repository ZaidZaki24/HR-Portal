"use client";

import { Download } from "lucide-react";
import { useActionState, useMemo, useState, useTransition } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  ActionForm,
  ChoiceField,
  FileField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatDateTime, formatDay, formatPercent } from "@/lib/format";
import { initialFormState } from "@/lib/forms";
import {
  BASIS_CHOICES,
  blockersText,
  changeText,
  checkLabel,
  lockedText,
  lineStatusLabel,
  periodLabel,
  REASON_MAX,
  REJECT_LABELS,
  rejectSchema,
  RESTATE_LABELS,
  restateSchema,
  RESULT_LABELS,
  resultDefaults,
  resultSchema,
  scoreText,
  sourceLabel,
  TEMPLATE_TYPE,
  TIER_CHOICES,
  tierLabel,
  UNDERPIN_LABELS,
  UNDERPIN_TEXT_MAX,
  underpinSchema,
  UPLOAD_LABELS,
  uploadSchema,
  valueText,
  versionKindLabel,
  waitingFor,
  type LineResults,
  type Result,
  type ScorecardResults,
  type ScoreVersion,
  type Underpin,
} from "@/lib/results";
import type { ScorecardDetail, ScorecardLine } from "@/lib/scorecards";
import { cn } from "@/lib/utils";

import type { ActionResult } from "../actions";
import {
  approveResults,
  downloadTemplate,
  enterResult,
  lockScorecard,
  recordUnderpin,
  rejectResult,
  restateResult,
  uploadResults,
  type ReasonFormState,
  type RestateFormState,
  type ResultFormState,
  type UnderpinFormState,
  type UploadFormState,
} from "./result-actions";

/**
 * Scorecard results (plan R2-3A; plain BRD section 7; UX-07 *). Every figure
 * is the API's, shown as sent; state is always in words. Finance's parts
 * (entering, loading the template, checking) show only where the API's
 * `allowed_actions` say so: numbers waiting for a check never reach anyone
 * else (A-119). Plan R2-3B adds the Group CFO's lock, restatements, the
 * underpin and the score versions; every figure there is the API's too.
 */

/**
 * The scorecard's score, or how far it is from one (A-121), with the rule it
 * used; the underpin and the final score after it (A-134); the lock.
 */
export function ScoreLine({ results }: { results: ScorecardResults }) {
  const { score, lock } = results;
  const penalised = score.underpin_percent !== null;
  return (
    <section
      aria-label="Score"
      className="mb-4 flex flex-col gap-1"
      data-testid="scorecard-score"
    >
      <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <span>
          <span className="text-muted-foreground">Score </span>
          <span
            className={cn(
              "tabular-nums",
              score.score_percent !== null &&
                !penalised &&
                "text-base font-semibold",
            )}
          >
            {scoreText(score)}
          </span>
        </span>
        {penalised ? (
          <>
            <span>
              <span className="text-muted-foreground">Underpin </span>
              <span className="tabular-nums">
                {formatPercent(score.underpin_percent)}
              </span>
            </span>
            {score.final_percent !== null ? (
              <span>
                <span className="text-muted-foreground">Final </span>
                <span className="text-base font-semibold tabular-nums">
                  {formatPercent(score.final_percent)}
                </span>
              </span>
            ) : null}
          </>
        ) : null}
      </p>
      <p className="text-muted-foreground text-xs">
        {lock ? (
          <>
            <span className="text-foreground font-medium" dir="auto">
              {lockedText(lock, formatDateTime(lock.locked_at))}
            </span>
            {` · Version ${lock.version_no} · `}
          </>
        ) : null}
        {results.latest_arrived_at
          ? `Latest result ${formatDateTime(results.latest_arrived_at)}`
          : "No results yet"}
        {` · Payout curve version ${score.rule_version}`}
      </p>
    </section>
  );
}

/** One number in a line of text: "48.5 PKR m · Closed · Year to date, to 30 Jun 2027". */
function ResultSummary({
  result,
  unit,
}: {
  result: Result;
  unit: string | null;
}) {
  return (
    <span className="flex flex-col">
      <span className="tabular-nums" dir="auto">
        {valueText(result.value, unit)}
      </span>
      <span className="text-muted-foreground text-xs">
        {tierLabel(result.tier)} · {periodLabel(result)}
      </span>
      {result.restatement_reason ? (
        <span className="text-xs" dir="auto">
          Why restated: {result.restatement_reason}
        </span>
      ) : null}
    </span>
  );
}

/** The line table's result columns (UX-07 *): result, achievement, credit. */
export function resultColumns(
  byLine: Map<string, LineResults>,
): DataTableColumn<ScorecardLine>[] {
  return [
    {
      id: "result",
      accessorFn: (row) => byLine.get(row.id)?.latest?.value ?? "",
      header: "Result",
      enableSorting: false,
      cell: ({ row }) => {
        const latest = byLine.get(row.original.id)?.latest;
        return latest ? (
          <ResultSummary result={latest} unit={row.original.unit} />
        ) : (
          <span className="text-muted-foreground">None yet</span>
        );
      },
    },
    {
      id: "achievement",
      accessorFn: (row) => byLine.get(row.id)?.achievement_percent ?? "",
      header: "Achievement",
      meta: { numeric: true, hideOnPhone: true },
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="tabular-nums">
          {formatPercent(getValue<string>())}
        </span>
      ),
    },
    {
      id: "credit",
      accessorFn: (row) => byLine.get(row.id)?.credit_percent ?? "",
      header: "Credit",
      meta: { numeric: true },
      enableSorting: false,
      cell: ({ row, getValue }) => {
        const found = byLine.get(row.original.id);
        return getValue<string>() ? (
          <span className="tabular-nums">
            {formatPercent(getValue<string>())}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">
            {found ? lineStatusLabel(found.status) : ""}
          </span>
        );
      },
    },
  ];
}

// ---- in the line panel -----------------------------------------------------------------

export function LineResultsSection({
  card,
  line,
  found,
  canEnter,
}: {
  card: ScorecardDetail;
  line: ScorecardLine;
  found: LineResults | undefined;
  canEnter: boolean;
}) {
  if (!found) return null;
  const facts: [string, string][] = [
    ["State", lineStatusLabel(found.status)],
    [
      "Year result",
      found.year_result ? valueText(found.year_result.value, line.unit) : "",
    ],
    ["Achievement", formatPercent(found.achievement_percent)],
    ["Credit", formatPercent(found.credit_percent)],
    [
      "Reached so far",
      found.reached_percent !== null && found.reached_as_of
        ? `${formatPercent(found.reached_percent)} of the year's target, to ${formatDay(found.reached_as_of)}`
        : "",
    ],
  ];
  return (
    <section
      aria-labelledby={`results-${line.id}`}
      className="border-border flex flex-col gap-4 border-t pt-6"
    >
      <h3 id={`results-${line.id}`} className="title-section">
        Results
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">
              {value || <span className="text-muted-foreground">None</span>}
            </dd>
          </div>
        ))}
      </dl>

      {found.history.length > 0 ? (
        <ul
          aria-label={`Every result for ${line.kpi_name}, newest first`}
          className="divide-border border-border divide-y border-y text-sm"
        >
          {found.history.map((result) => (
            <li key={result.id} className="flex flex-col gap-0.5 py-2.5">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium tabular-nums" dir="auto">
                  {valueText(result.value, line.unit)}
                </span>
                <CheckLabel state={result.check_state} />
              </span>
              <span className="text-muted-foreground text-xs">
                {tierLabel(result.tier)} · {sourceLabel(result.source)} ·{" "}
                {periodLabel(result)}
              </span>
              <span className="text-muted-foreground text-xs">
                Arrived {formatDateTime(result.arrived_at)}
                {result.maker ? (
                  <>
                    {" "}
                    from <span dir="auto">{result.maker.display_name}</span>
                  </>
                ) : null}
                {result.checker ? (
                  <>
                    ; checked by{" "}
                    <span dir="auto">{result.checker.display_name}</span>
                  </>
                ) : null}
              </span>
              {result.restatement_reason ? (
                <span className="text-xs" dir="auto">
                  Why restated: {result.restatement_reason}
                </span>
              ) : null}
              {result.check_reason ? (
                <span className="text-xs" dir="auto">
                  Reason: {result.check_reason}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {canEnter && card.status === "published" ? (
        <AddResult card={card} line={line} />
      ) : null}
      {found.allowed_actions.includes("restate") ? (
        <RestateResult card={card} line={line} />
      ) : null}
    </section>
  );
}

/** Finance restates a locked year result with a reason (section 4; A-131). */
function RestateResult({
  card,
  line,
}: {
  card: ScorecardDetail;
  line: ScorecardLine;
}) {
  const defaults = { value: "", reason: "" };
  const [state, action, pending] = useActionState(
    restateResult.bind(null, { scorecardId: card.id, lineId: line.id }),
    initialFormState(defaults) as RestateFormState,
  );
  return (
    <section
      aria-labelledby={`restate-${line.id}`}
      className="flex flex-col gap-3"
    >
      <h4 id={`restate-${line.id}`} className="text-sm font-medium">
        Restate this result
      </h4>
      <p className="text-muted-foreground text-sm">
        The locked number is kept. The new one counts once the Group CFO
        approves it, and makes a new version of the score.
      </p>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={restateSchema}
        defaultValues={defaults}
        labels={RESTATE_LABELS}
        submitLabel="Restate result"
        pendingLabel="Restating…"
        aria-label={`Restate ${line.kpi_name}`}
      >
        <TextField
          name="value"
          required
          inputMode="decimal"
          autoComplete="off"
          className="sm:max-w-48"
          description={line.unit ? `In ${line.unit}.` : undefined}
          essential
        />
        <TextareaField name="reason" required maxLength={REASON_MAX} rows={3} />
      </ActionForm>
    </section>
  );
}

function CheckLabel({ state }: { state: Result["check_state"] }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        state === "waiting"
          ? "bg-warning-tint text-warning"
          : state === "rejected"
            ? "bg-danger-tint text-danger"
            : "bg-secondary text-secondary-foreground",
      )}
    >
      {checkLabel(state)}
    </span>
  );
}

function AddResult({
  card,
  line,
}: {
  card: ScorecardDetail;
  line: ScorecardLine;
}) {
  const defaults = resultDefaults(card.plan_year);
  const [state, action, pending] = useActionState(
    enterResult.bind(null, { scorecardId: card.id, lineId: line.id }),
    initialFormState(defaults) as ResultFormState,
  );
  return (
    <section
      aria-labelledby={`add-result-${line.id}`}
      className="flex flex-col gap-3"
    >
      <h4 id={`add-result-${line.id}`} className="text-sm font-medium">
        Add a result
      </h4>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={resultSchema}
        defaultValues={defaults}
        labels={RESULT_LABELS}
        submitLabel="Add result"
        pendingLabel="Adding…"
        aria-label={`Add a result for ${line.kpi_name}`}
      >
        <div className="grid gap-6 sm:grid-cols-2">
          <TextField name="period_start" type="date" required />
          <TextField name="period_end" type="date" required />
        </div>
        <ChoiceField name="basis" choices={BASIS_CHOICES} required />
        <TextField
          name="value"
          required
          inputMode="decimal"
          autoComplete="off"
          className="sm:max-w-48"
          description={line.unit ? `In ${line.unit}.` : undefined}
          essential
        />
        <ChoiceField name="tier" choices={TIER_CHOICES} required />
      </ActionForm>
    </section>
  );
}

// ---- Finance's sections under the lines ---------------------------------------------------

/** Download the template and load a filled-in one (A-120). */
export function UploadResults({ card }: { card: ScorecardDetail }) {
  const [state, action, pending] = useActionState(
    uploadResults.bind(null, card.id),
    initialFormState({ file: "" }) as UploadFormState,
  );
  const [download, setDownload] = useState<ActionResult | null>(null);
  const [downloading, startDownload] = useTransition();

  function save() {
    startDownload(async () => {
      const answer = await downloadTemplate(card.id);
      if (!answer.ok) {
        setDownload(answer);
        return;
      }
      const bytes = Uint8Array.from(atob(answer.base64), (c) =>
        c.charCodeAt(0),
      );
      const url = URL.createObjectURL(
        new Blob([bytes], { type: TEMPLATE_TYPE }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = answer.fileName;
      link.click();
      URL.revokeObjectURL(url);
      setDownload({ ok: true, message: `Downloaded ${answer.fileName}.` });
    });
  }

  return (
    <section
      aria-labelledby="upload-heading"
      className="glass mt-10 flex max-w-xl flex-col gap-4 rounded-2xl border p-5 sm:p-6"
    >
      <h2 id="upload-heading" className="title-section">
        Load results from Excel
      </h2>
      <p className="text-muted-foreground text-sm">
        For lines with no feed. Fill one row per number; every number waits for
        a second Finance person.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          className="h-11 md:h-9"
          disabled={downloading}
          onClick={save}
        >
          <Download aria-hidden />
          {downloading ? "Preparing…" : "Download the template"}
        </Button>
        <p
          role={download && !download.ok ? "alert" : "status"}
          className={cn(
            "text-sm",
            download && !download.ok && "text-destructive",
          )}
        >
          {download?.message ?? ""}
        </p>
      </div>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={uploadSchema}
        defaultValues={{ file: undefined }}
        labels={UPLOAD_LABELS}
        submitLabel="Load results"
        pendingLabel="Checking every row…"
        aria-label="Load results from Excel"
      >
        <FileField name="file" required accept=".xlsx" />
      </ActionForm>
    </section>
  );
}

/** Numbers waiting for this person's check (section 7: maker-checker). */
export function WaitingResults({
  card,
  results,
}: {
  card: ScorecardDetail;
  results: ScorecardResults;
}) {
  const mine = waitingFor(results);
  const others = (results.waiting_count ?? 0) - mine.length;
  const lines = useMemo(
    () => new Map(card.lines.map((line) => [line.id, line])),
    [card.lines],
  );
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [rejecting, setRejecting] = useState<Result | null>(null);
  const [pending, startTransition] = useTransition();

  function approve(ids: string[]) {
    startTransition(async () => setOutcome(await approveResults(card.id, ids)));
  }

  // Rebuilt each render; the React Compiler keeps it stable between them.
  const columns: DataTableColumn<Result>[] = [
    {
      id: "line",
      accessorFn: (row) => lines.get(row.line_id)?.kpi_name ?? "",
      header: "Line",
      cell: ({ getValue }) => (
        <span className="font-medium" dir="auto">
          {getValue<string>()}
        </span>
      ),
    },
    {
      id: "value",
      accessorFn: (row) => row.value,
      header: "Value",
      enableSorting: false,
      cell: ({ row }) => (
        <ResultSummary
          result={row.original}
          unit={lines.get(row.original.line_id)?.unit ?? null}
        />
      ),
    },
    {
      id: "from",
      accessorFn: (row) =>
        row.maker ? row.maker.display_name : sourceLabel(row.source),
      header: "From",
      meta: { hideOnPhone: true },
      cell: ({ row, getValue }) => (
        <span className="flex flex-col">
          <span dir="auto">{getValue<string>()}</span>
          <span className="text-muted-foreground text-xs">
            {sourceLabel(row.original.source)},{" "}
            {formatDateTime(row.original.arrived_at)}
          </span>
        </span>
      ),
    },
    {
      id: "actions",
      header: "Check",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex flex-wrap gap-2">
          <Button
            size="sm"
            className="h-11 md:h-8"
            disabled={pending}
            onClick={(event) => {
              event.stopPropagation();
              approve([row.original.id]);
            }}
            aria-label={`Approve ${lines.get(row.original.line_id)?.kpi_name ?? "this result"}, ${periodLabel(row.original)}`}
          >
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-11 md:h-8"
            onClick={(event) => {
              event.stopPropagation();
              setRejecting(row.original);
            }}
            aria-label={`Reject ${lines.get(row.original.line_id)?.kpi_name ?? "this result"}, ${periodLabel(row.original)}`}
          >
            Reject
          </Button>
        </span>
      ),
    },
  ];

  // Kept while a reject form is open: its answer shows after the queue empties.
  if (mine.length === 0 && others <= 0 && !outcome && !rejecting) return null;

  return (
    <section
      aria-labelledby="waiting-heading"
      className="mt-10 flex flex-col gap-4"
      data-testid="waiting-results"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="waiting-heading" className="title-section">
          Waiting for your check ({mine.length})
        </h2>
        {mine.length > 1 ? (
          <Button
            className="h-11 md:h-9"
            disabled={pending}
            onClick={() => approve(mine.map((result) => result.id))}
          >
            {pending ? "Approving…" : `Approve all ${mine.length}`}
          </Button>
        ) : null}
      </div>
      {others > 0 ? (
        <p className="text-muted-foreground text-sm">
          {others} more {others === 1 ? "waits" : "wait"} for another Finance
          person: you entered {others === 1 ? "it" : "them"}.
        </p>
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
      {mine.length > 0 ? (
        <DataTable
          columns={columns}
          data={mine}
          caption={`Results waiting for your check on ${card.name}`}
          emptyMessage="Nothing waits for your check."
          getRowId={(row) => row.id}
        />
      ) : null}
      {rejecting ? (
        <RejectForm
          key={rejecting.id}
          result={rejecting}
          lineName={lines.get(rejecting.line_id)?.kpi_name ?? ""}
          onDone={() => setRejecting(null)}
        />
      ) : null}
    </section>
  );
}

function RejectForm({
  result,
  lineName,
  onDone,
}: {
  result: Result;
  lineName: string;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState(
    rejectResult.bind(null, result.id),
    initialFormState({ reason: "" }) as ReasonFormState,
  );
  return (
    <section
      aria-labelledby={`reject-${result.id}`}
      className="glass flex max-w-xl flex-col gap-3 rounded-2xl border p-5"
    >
      <h3 id={`reject-${result.id}`} className="text-sm font-medium">
        Reject <span dir="auto">{lineName}</span>, {periodLabel(result)}
      </h3>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={rejectSchema}
        defaultValues={{ reason: "" }}
        labels={REJECT_LABELS}
        submitLabel="Reject result"
        pendingLabel="Rejecting…"
        aria-label={`Reject ${lineName}`}
      >
        <TextareaField name="reason" required maxLength={REASON_MAX} rows={3} />
      </ActionForm>
      <Button
        variant="ghost"
        className="h-11 self-start md:h-9"
        onClick={onDone}
      >
        {state.status === "success" ? "Close" : "Keep it"}
      </Button>
    </section>
  );
}

// ---- the year-end lock (plan R2-3B; A-128, A-129, A-136) ----------------------------------

/**
 * The Group CFO's lock: why it can't happen yet, or the button, with an
 * in-page confirmation that says what the lock freezes. Shown only where the
 * API offers it.
 */
export function LockResults({
  card,
  results,
}: {
  card: ScorecardDetail;
  results: ScorecardResults;
}) {
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const canLock = results.allowed_actions.includes("lock");
  const blockers = results.lock_blockers;
  if (!canLock && !blockers && !outcome) return null;

  function lock() {
    startTransition(async () => {
      const answer = await lockScorecard(card.id);
      setOutcome(answer);
      if (answer.ok) setConfirming(false);
    });
  }

  return (
    <section
      aria-labelledby="lock-heading"
      className="glass mt-10 flex max-w-xl flex-col gap-3 rounded-2xl border p-5 sm:p-6"
      data-testid="lock-results"
    >
      <h2 id="lock-heading" className="title-section">
        Year-end lock
      </h2>
      {blockers ? (
        <p className="text-sm">Can&apos;t lock yet: {blockersText(blockers)}</p>
      ) : null}
      {canLock && !confirming ? (
        <>
          <p className="text-muted-foreground text-sm">
            Every line has its approved closed number for {card.plan_year}.
          </p>
          <Button
            className="h-11 self-start md:h-9"
            onClick={() => setConfirming(true)}
          >
            Lock results
          </Button>
        </>
      ) : null}
      {canLock && confirming ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            Locking freezes {card.name}: no new numbers and no changes to its
            lines. After it, a result changes only by a restatement the Group
            CFO approves. There is no unlock.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button className="h-11 md:h-9" disabled={pending} onClick={lock}>
              {pending ? "Locking…" : `Lock ${card.plan_year} results`}
            </Button>
            <Button
              variant="outline"
              className="h-11 md:h-9"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              Keep open
            </Button>
          </div>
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
    </section>
  );
}

// ---- the underpin (F38; A-132 to A-134) ---------------------------------------------------

function UnderpinFacts({ underpin }: { underpin: Underpin }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-medium tabular-nums">
        {formatPercent(underpin.penalty_percent)}
      </span>
      <span className="text-xs" dir="auto">
        {underpin.reason}
      </span>
      <span className="text-muted-foreground text-xs">
        Approved by <span dir="auto">{underpin.approved_by}</span> (
        <span dir="auto">{underpin.approval_reference}</span>); recorded by{" "}
        <span dir="auto">{underpin.entered_by.display_name}</span>,{" "}
        {formatDateTime(underpin.entered_at)}
      </span>
    </span>
  );
}

/**
 * The underpin penalty in force, its history, and the form for whoever I-19
 * names (nobody yet: the API offers `record_underpin` to no one, A-132).
 */
export function UnderpinSection({
  card,
  results,
}: {
  card: ScorecardDetail;
  results: ScorecardResults;
}) {
  const canRecord = results.allowed_actions.includes("record_underpin");
  const history = results.underpin_history;
  if (!canRecord && history.length === 0) return null;
  return (
    <section
      aria-labelledby="underpin-heading"
      className="mt-10 flex max-w-xl flex-col gap-4"
      data-testid="underpin"
    >
      <h2 id="underpin-heading" className="title-section">
        Underpin penalty
      </h2>
      {history.length > 0 ? (
        <ul
          aria-label="Underpin penalties recorded, newest first"
          className="divide-border border-border divide-y border-y text-sm"
        >
          {history.map((underpin, index) => (
            <li key={underpin.id} className="flex flex-col gap-1 py-2.5">
              <span className="text-muted-foreground text-xs">
                {index === 0 ? "In force" : "Earlier"}
              </span>
              <UnderpinFacts underpin={underpin} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">None recorded.</p>
      )}
      {canRecord ? <RecordUnderpin card={card} /> : null}
    </section>
  );
}

function RecordUnderpin({ card }: { card: ScorecardDetail }) {
  const defaults = {
    penalty_percent: "",
    reason: "",
    approved_by: "",
    approval_reference: "",
  };
  const [state, action, pending] = useActionState(
    recordUnderpin.bind(null, card.id),
    initialFormState(defaults) as UnderpinFormState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={underpinSchema}
      defaultValues={defaults}
      labels={UNDERPIN_LABELS}
      submitLabel="Record underpin"
      pendingLabel="Recording…"
      aria-label="Record the underpin penalty"
    >
      <TextField
        name="penalty_percent"
        required
        inputMode="decimal"
        autoComplete="off"
        className="sm:max-w-32"
        description="From 0 to 100. 0 removes the penalty."
        essential
      />
      <TextareaField name="reason" required maxLength={REASON_MAX} rows={3} />
      <TextField
        name="approved_by"
        required
        maxLength={UNDERPIN_TEXT_MAX}
        description="The body or person who approved it."
      />
      <TextField
        name="approval_reference"
        required
        maxLength={UNDERPIN_TEXT_MAX}
        description="For example, the minute number."
      />
    </ActionForm>
  );
}

// ---- score versions (section 4: "a new version", "keeps the original") --------------------

/** Every version of the locked score, newest first; a row opens its lines. */
export function ScoreVersions({
  card,
  versions,
}: {
  card: ScorecardDetail;
  versions: ScoreVersion[];
}) {
  const [open, setOpen] = useState<ScoreVersion | null>(null);
  const units = useMemo(
    () => new Map(card.lines.map((line) => [line.id, line.unit])),
    [card.lines],
  );
  if (versions.length === 0) return null;

  // Rebuilt each render; the React Compiler keeps it stable between them.
  const columns: DataTableColumn<ScoreVersion>[] = [
    {
      id: "version",
      accessorFn: (row) => row.version_no,
      header: "Version",
      meta: { numeric: true },
      cell: ({ row }) => (
        <span className="flex flex-col">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setOpen(row.original);
            }}
            className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 text-left font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-3"
          >
            Version {row.original.version_no}
          </button>
          <span className="text-muted-foreground text-xs">
            {versionKindLabel(row.original.kind)}
          </span>
        </span>
      ),
    },
    {
      id: "final",
      accessorFn: (row) => row.final_percent,
      header: "Final score",
      meta: { numeric: true },
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="tabular-nums">
            {formatPercent(row.original.final_percent)}
          </span>
          {row.original.underpin_percent !== null ? (
            <span className="text-muted-foreground text-xs tabular-nums">
              Score {formatPercent(row.original.score_percent)}, underpin{" "}
              {formatPercent(row.original.underpin_percent)}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "by",
      accessorFn: (row) => row.created_by.display_name,
      header: "By",
      meta: { hideOnPhone: true },
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span dir="auto">{row.original.created_by.display_name}</span>
          <span className="text-muted-foreground text-xs">
            {formatDateTime(row.original.created_at)}
          </span>
        </span>
      ),
    },
    {
      id: "reason",
      accessorFn: (row) => row.reason ?? "",
      header: "Reason",
      enableSorting: false,
      cell: ({ getValue }) =>
        getValue<string>() ? (
          <span className="text-sm" dir="auto">
            {getValue<string>()}
          </span>
        ) : (
          <span className="text-muted-foreground text-sm">The lock</span>
        ),
    },
  ];

  return (
    <section
      aria-labelledby="versions-heading"
      className="mt-10 flex flex-col gap-4"
      data-testid="score-versions"
    >
      <h2 id="versions-heading" className="title-section">
        Score versions ({versions.length})
      </h2>
      <DataTable
        columns={columns}
        data={versions}
        caption={`Versions of the locked score of ${card.name}, newest first`}
        emptyMessage="Not locked yet."
        getRowId={(row) => String(row.version_no)}
        onRowClick={(row) => setOpen(row)}
        selectedRowId={open ? String(open.version_no) : undefined}
      />
      <Sheet
        open={open !== null}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          {open ? (
            <>
              <SheetHeader>
                <SheetTitle>
                  Version {open.version_no}: {versionKindLabel(open.kind)}
                </SheetTitle>
                <SheetDescription>
                  Final score {formatPercent(open.final_percent)}
                  {open.previous_final_percent !== null
                    ? `, was ${formatPercent(open.previous_final_percent)}`
                    : ""}
                  . Payout curve version {open.rule_version}.
                </SheetDescription>
              </SheetHeader>
              <ul
                aria-label={`Lines in version ${open.version_no}`}
                className="divide-border border-border mx-4 divide-y border-y text-sm"
              >
                {open.lines.map((line) => (
                  <li
                    key={line.line_id}
                    className="flex flex-col gap-0.5 py-2.5"
                  >
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-medium" dir="auto">
                        {line.kpi_name}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {line.changed ? "Changed" : "Unchanged"}
                      </span>
                    </span>
                    <span className="tabular-nums" dir="auto">
                      {changeText(line, units.get(line.line_id) ?? null)}
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      Achievement{" "}
                      {formatPercent(line.achievement_percent) || "none"} ·
                      Credit {formatPercent(line.credit_percent)}
                      {line.changed && line.previous_credit_percent !== null
                        ? `, was ${formatPercent(line.previous_credit_percent)}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </section>
  );
}
