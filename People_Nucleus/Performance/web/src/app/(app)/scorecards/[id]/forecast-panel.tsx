"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { ActionForm, TextareaField } from "@/components/forms/form";
import { VoluteLoader } from "@/components/loaders/volute-loader";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  bandLabel,
  bandTone,
  countedText,
  errorText,
  monthLabel,
  neededText,
  NOTE_LABELS,
  NOTE_MAX,
  noteSchema,
  patternText,
  projectedText,
  rangeText,
  REFERENCE_TEXT,
  trackOutcome,
  unitText,
  type Forecast,
  type LineForecast,
  type NoteDraft,
  type TrackRow,
} from "@/lib/forecast";
import { formatDateTime, formatPercent } from "@/lib/format";
import { initialFormState } from "@/lib/forms";
import { confidenceText, providerText } from "@/lib/goal-agent";
import type { ScorecardDetail } from "@/lib/scorecards";
import { cn } from "@/lib/utils";

import {
  draftNote,
  rejectNoteDraft,
  sendNote,
  type NoteFormState,
} from "./forecast-actions";

/**
 * The Scorecard Forecast Agent on a scorecard (plan R2-3C; plain BRD section
 * 7; UX-07 *: forecast range and required run-rate). Every figure is the
 * API's, shown as sent; the band is always in words. Off for the person's
 * entity (A-146), only its track record shows. Finance drafts and sends the
 * ELT note for JazzWorld where `allowed_actions` says so (A-143).
 */
export function ForecastPanel({
  card,
  forecast,
}: {
  card: ScorecardDetail;
  forecast: Forecast;
}) {
  const [open, setOpen] = useState<LineForecast | null>(null);
  const month =
    forecast.as_of_month > 0
      ? monthLabel(forecast.as_of_month, forecast.plan_year)
      : null;

  // Rebuilt each render; the React Compiler keeps it stable between them.
  const columns: DataTableColumn<LineForecast>[] = [
    {
      id: "measure",
      accessorFn: (row) => row.kpi_name,
      header: "Measure",
      cell: ({ row }) => (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            setOpen(row.original);
          }}
          className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
          dir="auto"
        >
          {row.original.kpi_name}
        </button>
      ),
    },
    {
      id: "likely",
      accessorFn: (row) => row.likely,
      header: "Likely for the year",
      meta: { numeric: true },
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="tabular-nums" dir="auto">
            {unitText(row.original.likely, row.original.unit)}
          </span>
          <span
            className="text-muted-foreground text-xs tabular-nums"
            dir="auto"
          >
            Range {rangeText(row.original)}
          </span>
        </span>
      ),
    },
    {
      id: "band",
      accessorFn: (row) => bandLabel(row.band),
      header: "Band",
      enableSorting: false,
      cell: ({ row }) => <BandLabel band={row.original.band} />,
    },
    {
      id: "needed",
      accessorFn: (row) => row.needed?.target ?? "",
      header: "Needed for target",
      meta: { numeric: true, hideOnPhone: true },
      enableSorting: false,
      cell: ({ row }) =>
        row.original.needed?.target ? (
          <span className="tabular-nums" dir="auto">
            {neededText(row.original.needed.target, row.original)}
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">None</span>
        ),
    },
  ];

  return (
    <section
      id="forecast"
      aria-labelledby="forecast-heading"
      className="mt-10 flex flex-col gap-4"
      data-testid="forecast"
    >
      <div className="flex flex-col gap-1">
        <h2 id="forecast-heading" className="title-section">
          Forecast
        </h2>
        <p className="text-muted-foreground text-xs">
          {month ? `After the ${month} close · ` : ""}
          Forecast method version {forecast.method_version} · Payout curve
          version {forecast.rule_version}
        </p>
      </div>

      {forecast.available ? (
        <>
          <p className="text-sm" data-testid="projected-score">
            <span className="text-muted-foreground">Projected score </span>
            <span className="font-semibold tabular-nums">
              {projectedText(forecast)}
            </span>
          </p>
          <p className="text-muted-foreground max-w-2xl text-xs">
            {REFERENCE_TEXT}
          </p>
          <DataTable
            columns={columns}
            data={forecast.lines}
            caption={`Where each line of ${card.name} is forecast to land`}
            emptyMessage="No line is forecast yet."
            getRowId={(row) => row.line_id}
            onRowClick={(row) => setOpen(row)}
            selectedRowId={open?.line_id}
          />
        </>
      ) : (
        <p className="text-muted-foreground max-w-2xl text-sm">
          {forecast.message}
        </p>
      )}

      {forecast.note_sent_id && month ? (
        <p role="status" className="text-sm">
          The ELT note for {month} has been sent.{" "}
          <Link
            href={`/scorecards/forecast-notes/${forecast.note_sent_id}`}
            className="underline underline-offset-4"
          >
            Read the note
          </Link>
        </p>
      ) : null}
      {forecast.allowed_actions.includes("send_note") && month ? (
        <NoteSection
          scorecardId={card.id}
          month={forecast.as_of_month}
          monthText={month}
          canDraft={forecast.allowed_actions.includes("draft_note")}
        />
      ) : null}

      <TrackRecord rows={forecast.track_record} planYear={forecast.plan_year} />

      <Sheet
        open={open !== null}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          {open ? <LineDetail line={open} month={month} /> : null}
        </SheetContent>
      </Sheet>
    </section>
  );
}

const TONES = {
  success: "bg-success-tint text-success",
  warning: "bg-warning-tint text-warning",
  danger: "bg-danger-tint text-danger",
  muted: "bg-secondary text-secondary-foreground",
} as const;

/** A band (A-142) in words, with its tone beside them. */
function BandLabel({ band }: { band: LineForecast["band"] }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        TONES[bandTone(band)],
      )}
    >
      {bandLabel(band)}
    </span>
  );
}

function LineDetail({
  line,
  month,
}: {
  line: LineForecast;
  month: string | null;
}) {
  const facts: [string, string][] = [
    ["Likely for the year", unitText(line.likely, line.unit)],
    ["Range", rangeText(line)],
    ["Achievement", formatPercent(line.likely_achievement_percent)],
    ["Credit", formatPercent(line.likely_credit_percent)],
    ["Band", bandLabel(line.band)],
    ["Needed for threshold", neededText(line.needed?.threshold ?? null, line)],
    ["Needed for target", neededText(line.needed?.target ?? null, line)],
    ["Needed for stretch", neededText(line.needed?.stretch ?? null, line)],
    ["Year counted as", countedText(line.year_counted)],
    ["Pattern", patternText(line)],
    ["Closed months used", String(line.months_used)],
  ];
  return (
    <>
      <SheetHeader>
        <SheetTitle dir="auto">{line.kpi_name}</SheetTitle>
        <SheetDescription>
          {month ? `Forecast after the ${month} close. ` : ""}
          {REFERENCE_TEXT}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-6 px-4 pb-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums" dir="auto">
                {value || <span className="text-muted-foreground">None</span>}
              </dd>
            </div>
          ))}
        </dl>
        <details open>
          <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
            Sources and confidence
          </summary>
          <dl className="mt-1 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <div className="contents">
              <dt className="text-muted-foreground">Confidence</dt>
              <dd>{confidenceText(line.confidence)}</dd>
            </div>
            {line.sources.map((source) => (
              <div key={source.part} className="contents">
                <dt className="text-muted-foreground">{source.part}</dt>
                <dd>
                  {source.source}
                  {source.rule_version ? (
                    <span className="text-muted-foreground">
                      {" "}
                      ({source.rule_version})
                    </span>
                  ) : null}
                </dd>
              </div>
            ))}
            <div className="contents">
              <dt className="text-muted-foreground">Worked out by</dt>
              <dd>Written rules in this system, not an AI model.</dd>
            </div>
          </dl>
        </details>
      </div>
    </>
  );
}

/** The agent's own published accuracy (A-145, A-149): never hidden. */
function TrackRecord({
  rows,
  planYear,
}: {
  rows: TrackRow[];
  planYear: number;
}) {
  const columns: DataTableColumn<TrackRow>[] = [
    {
      id: "month",
      accessorFn: (row) => row.as_of_month,
      header: "Forecast after",
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span>{monthLabel(row.original.as_of_month, planYear)}</span>
          <span className="text-muted-foreground text-xs">
            Kept {formatDateTime(row.original.made_at)}
          </span>
        </span>
      ),
    },
    {
      id: "projected",
      accessorFn: (row) => row.likely_percent ?? "",
      header: "Projected score",
      meta: { numeric: true },
      enableSorting: false,
      cell: ({ row }) =>
        row.original.likely_percent !== null ? (
          <span className="flex flex-col">
            <span className="tabular-nums">
              {formatPercent(row.original.likely_percent)}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums">
              Range {formatPercent(row.original.low_percent)} to{" "}
              {formatPercent(row.original.high_percent)}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground text-xs">None</span>
        ),
    },
    {
      id: "final",
      accessorFn: (row) => row.final_percent ?? "",
      header: "Final score",
      meta: { numeric: true, hideOnPhone: true },
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="tabular-nums">
            {formatPercent(row.original.final_percent)}
          </span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {errorText(row.original)}
          </span>
        </span>
      ),
    },
    {
      id: "outcome",
      accessorFn: (row) => trackOutcome(row),
      header: "Outcome",
      enableSorting: false,
      cell: ({ getValue }) => (
        <span className="text-sm">{getValue<string>()}</span>
      ),
    },
  ];
  return (
    <div className="mt-4 flex flex-col gap-3" data-testid="track-record">
      <h3 className="title-sub">Track record ({rows.length})</h3>
      <DataTable
        columns={columns}
        data={rows}
        caption="Each month's forecast beside the final score, January first"
        emptyMessage="No forecast kept yet: one is kept after each month-end close."
        getRowId={(row) => String(row.as_of_month)}
      />
    </div>
  );
}

/**
 * The ELT note for the month (A-143). The agent drafts it on request (the
 * stand-in's written rules for now, A-144); the draft fills the form, marked
 * as a draft. The Finance person changes anything, then sends, or discards
 * it, or writes the note by hand.
 */
function NoteSection({
  scorecardId,
  month,
  monthText,
  canDraft,
}: {
  scorecardId: string;
  month: number;
  monthText: string;
  canDraft: boolean;
}) {
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [error, setError] = useState("");
  const [discarded, setDiscarded] = useState(false);
  const [working, startWorking] = useTransition();

  function ask() {
    setError("");
    setDiscarded(false);
    startWorking(async () => {
      const answer = await draftNote(scorecardId);
      if (answer.draft) setDraft(answer.draft);
      setError(answer.error ?? "");
    });
  }

  function discard(current: NoteDraft) {
    setError("");
    startWorking(async () => {
      if (await rejectNoteDraft(scorecardId, current.suggestion_id)) {
        setDraft(null);
        setDiscarded(true);
      } else {
        setError("The draft could not be discarded just now. Try again.");
      }
    });
  }

  return (
    <section
      aria-labelledby="note-heading"
      className="border-border mt-4 flex max-w-2xl flex-col gap-3 border-t pt-6"
      data-testid="elt-note"
    >
      <h3 id="note-heading" className="title-sub">
        ELT note for {monthText}
      </h3>
      <p className="text-muted-foreground text-sm">
        One page to the ELT, the Group CEO and the CPO after the month-end
        close.
      </p>
      {canDraft ? (
        <div>
          <Button
            type="button"
            variant="outline"
            className="h-11 px-4 md:h-9"
            disabled={working}
            onClick={ask}
          >
            {draft ? "Draft again" : "Draft the note"}
          </Button>
        </div>
      ) : null}
      {working ? (
        <p className="text-muted-foreground">
          <VoluteLoader label="The Forecast Agent is working" />
        </p>
      ) : null}
      <p
        role="status"
        className="text-sm empty:hidden"
        data-testid="note-status"
      >
        {working
          ? ""
          : error ||
            (discarded
              ? "Draft discarded. Draft again, or write the note yourself."
              : "")}
      </p>
      {draft && !working ? (
        <div
          className="agent-panel animate-rise rounded-2xl px-4 py-4"
          data-testid="note-draft"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-medium">
              Draft from the Scorecard Forecast Agent
            </h4>
            <span className="border-border rounded-full border px-2 py-0.5 text-xs font-medium">
              Draft
            </span>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            It is in the form below. Read it before you send it; nothing is sent
            until you do.
          </p>
          <details className="mt-2">
            <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
              Sources and confidence
            </summary>
            <dl className="mt-1 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              <div className="contents">
                <dt className="text-muted-foreground">Confidence</dt>
                <dd>{confidenceText(draft.confidence)}</dd>
              </div>
              {draft.sources.map((source) => (
                <div key={source.part} className="contents">
                  <dt className="text-muted-foreground">{source.part}</dt>
                  <dd>{source.source}</dd>
                </div>
              ))}
              <div className="contents">
                <dt className="text-muted-foreground">Drafted by</dt>
                <dd>
                  {providerText({ provider: draft.provider, model: null })}
                </dd>
              </div>
            </dl>
          </details>
          <Button
            type="button"
            variant="outline"
            className="mt-3 h-11 px-4 md:h-9"
            onClick={() => discard(draft)}
          >
            Discard the draft
          </Button>
        </div>
      ) : null}
      <NoteForm
        // A new draft, or none, starts the form again from its text.
        key={draft?.suggestion_id ?? "own"}
        scorecardId={scorecardId}
        month={month}
        draft={draft}
      />
    </section>
  );
}

function NoteForm({
  scorecardId,
  month,
  draft,
}: {
  scorecardId: string;
  month: number;
  draft: NoteDraft | null;
}) {
  const [state, action, pending] = useActionState(
    sendNote.bind(null, scorecardId, month, draft?.suggestion_id ?? null),
    initialFormState({ text: draft?.text ?? "" }) as NoteFormState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={noteSchema}
      labels={NOTE_LABELS}
      defaultValues={{ text: draft?.text ?? "" }}
      submitLabel="Send to the ELT"
      pendingLabel="Sending…"
      aria-label="ELT note"
    >
      <TextareaField
        name="text"
        required
        maxLength={NOTE_MAX}
        rows={12}
        description="Plain words; every figure as the forecast gives it."
      />
    </ActionForm>
  );
}
