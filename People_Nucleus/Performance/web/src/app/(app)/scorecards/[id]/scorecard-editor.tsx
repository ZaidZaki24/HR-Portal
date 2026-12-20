"use client";

import { Pencil, Plus } from "lucide-react";
import Link from "next/link";
import {
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { useFormContext } from "react-hook-form";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  ActionForm,
  ChoiceField,
  type ChoiceGroup,
  SelectField,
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
import { initialFormState } from "@/lib/forms";
import type { GoalAgentStatus, UsedDraft } from "@/lib/goal-agent";
import type {
  LineResults,
  ScorecardResults,
  ScoreVersion,
} from "@/lib/results";
import {
  BETTER_CHOICES,
  YEAR_COUNTED_CHOICES,
  levels,
  LINE_LABELS,
  lineDefaults,
  lineSchema,
  NAME_MAX,
  percent,
  RENAME_LABELS,
  renameSchema,
  SHORT_MAX,
  UNIT_MAX,
  type ScorecardDetail,
  type ScorecardLine,
} from "@/lib/scorecards";

import {
  deleteLine,
  publishScorecard,
  renameScorecard,
  saveLine,
  type ActionResult,
  type LineFormState,
  type SimpleFormState,
} from "../actions";
import { GoalAgentBox } from "../../kpis/goal-agent";
import {
  LineResultsSection,
  LockResults,
  resultColumns,
  ScoreLine,
  ScoreVersions,
  UnderpinSection,
  UploadResults,
  WaitingResults,
} from "./scorecard-results";

type Panel =
  { kind: "line"; id: string } | { kind: "new" } | { kind: "rename" };

export function ScorecardEditor({
  card,
  supports = [],
  agent,
  results,
  versions = [],
}: {
  card: ScorecardDetail;
  /** This year's JazzWorld lines, for a unit or function line (A-105). */
  supports?: ChoiceGroup[];
  /** The Goal Agent's switch: when on, it drafts a new line (A-107). */
  agent?: GoalAgentStatus;
  /** Results and the score, once the scorecard is published (plan R2-3A). */
  results?: ScorecardResults;
  /** The locked score's versions, newest first (plan R2-3B). */
  versions?: ScoreVersion[];
}) {
  const editable = card.allowed_actions.includes("add_line");
  // A locked scorecard can still be renamed, but takes no new lines (A-130).
  const renamable = card.allowed_actions.includes("rename");
  const byLine = useMemo(
    () =>
      new Map<string, LineResults>(
        (results?.lines ?? []).map((found) => [found.line_id, found]),
      ),
    [results],
  );
  const [panel, setPanel] = useState<Panel | null>(null);
  const [publishResult, setPublishResult] = useState<ActionResult | null>(null);
  // Where focus goes back to when the panel closes.
  const opener = useRef<HTMLElement | null>(null);

  function openPanel(next: Panel, from: HTMLElement | null) {
    opener.current = from;
    setPanel(next);
  }

  const columns: DataTableColumn<ScorecardLine>[] = useMemo(
    () => [
      {
        accessorKey: "position",
        header: "#",
        cell: ({ getValue }) => (
          <span className="text-muted-foreground tabular-nums">
            {getValue<number>()}
          </span>
        ),
      },
      {
        accessorKey: "kpi_name",
        header: "Measure",
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                openPanel(
                  { kind: "line", id: row.original.id },
                  event.currentTarget,
                );
              }}
              className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
              dir="auto"
            >
              {getValue<string>()}
            </button>
            {row.original.category ? (
              <span className="text-muted-foreground text-xs" dir="auto">
                {row.original.category}
                {row.original.category_weight_percent
                  ? `, ${percent(row.original.category_weight_percent)}`
                  : ""}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        accessorKey: "weight_percent",
        header: "Weight",
        meta: { numeric: true },
        cell: ({ getValue }) => (
          <span className="tabular-nums">{percent(getValue<string>())}</span>
        ),
      },
      {
        id: "target",
        accessorFn: (row) => row.target_value ?? "",
        header: "Target",
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.target_value ? (
            <span className="tabular-nums" dir="auto">
              {row.original.target_value}
              {row.original.unit ? ` ${row.original.unit}` : ""}
            </span>
          ) : (
            <span className="text-muted-foreground">None</span>
          ),
      },
      {
        id: "levels",
        accessorFn: levels,
        header: "Threshold / target / stretch",
        meta: { hideOnPhone: true },
        enableSorting: false,
        cell: ({ getValue }) =>
          getValue<string>() ? (
            <span className="tabular-nums">{getValue<string>()}</span>
          ) : (
            <span className="text-muted-foreground">None</span>
          ),
      },
      ...(results ? resultColumns(byLine) : []),
      {
        id: "in_use",
        accessorFn: (row) => (row.in_use ? "KPIs link to it" : ""),
        header: "Linked",
        meta: { hideOnPhone: true },
        enableSorting: false,
        cell: ({ getValue }) => (
          <span className="text-muted-foreground text-xs">
            {getValue<string>()}
          </span>
        ),
      },
    ],
    [results, byLine],
  );

  const current =
    panel?.kind === "line"
      ? (card.lines.find((l) => l.id === panel.id) ?? null)
      : null;

  return (
    <>
      {results ? <ScoreLine results={results} /> : null}
      <WeightTotal card={card} />

      {editable || renamable ? (
        <div className="mb-4 flex flex-wrap gap-2">
          {editable ? (
            <Button
              className="h-11 md:h-9"
              onClick={(event) =>
                openPanel({ kind: "new" }, event.currentTarget)
              }
            >
              <Plus aria-hidden />
              Add a line
            </Button>
          ) : null}
          {renamable ? (
            <Button
              variant="outline"
              className="h-11 md:h-9"
              onClick={(event) =>
                openPanel({ kind: "rename" }, event.currentTarget)
              }
            >
              <Pencil aria-hidden />
              Rename
            </Button>
          ) : null}
        </div>
      ) : null}

      <div data-tour="scorecard-lines">
        <DataTable
          columns={columns}
          data={card.lines}
          caption={`Lines of ${card.name}`}
          searchLabel={card.lines.length > 10 ? "Search lines" : undefined}
          emptyMessage={
            editable
              ? "No lines yet. Add the scorecard's measures, with weights totalling 100%."
              : "This scorecard has no lines yet."
          }
          getRowId={(row) => row.id}
          onRowClick={(row) => openPanel({ kind: "line", id: row.id }, null)}
          selectedRowId={panel?.kind === "line" ? panel.id : undefined}
        />
      </div>

      {results?.allowed_actions.includes("upload") ? (
        <UploadResults card={card} />
      ) : null}
      {results && results.waiting_count !== null ? (
        <WaitingResults card={card} results={results} />
      ) : null}
      {results ? <LockResults card={card} results={results} /> : null}
      {results ? <UnderpinSection card={card} results={results} /> : null}
      <ScoreVersions card={card} versions={versions} />

      {card.allowed_actions.includes("publish") ? (
        <PublishSection
          scorecardId={card.id}
          onResult={setPublishResult}
          refused={publishResult !== null && !publishResult.ok}
        />
      ) : null}
      {/* Outside the publish section: once published, the refreshed page no
          longer offers publishing and the section goes, but this status
          stays, so the confirmation is seen and announced. */}
      <p
        role={publishResult && !publishResult.ok ? "alert" : "status"}
        className={
          publishResult && !publishResult.ok
            ? "text-destructive mt-3 max-w-xl text-sm empty:mt-0"
            : "mt-3 max-w-xl text-sm empty:mt-0"
        }
        id="publish-result"
        data-testid="publish-result"
      >
        {publishResult?.message ?? ""}
      </p>

      <Sheet
        open={panel !== null}
        onOpenChange={(open) => !open && setPanel(null)}
      >
        <SheetContent
          className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
          onCloseAutoFocus={(event) => {
            if (opener.current?.isConnected) {
              event.preventDefault();
              opener.current.focus();
            }
          }}
        >
          {panel?.kind === "new" ? (
            <LinePanel
              key="new"
              card={card}
              line={null}
              editable
              supports={supports}
              agent={agent}
            />
          ) : panel?.kind === "rename" ? (
            <RenamePanel card={card} />
          ) : current ? (
            <LinePanel
              key={current.id}
              card={card}
              line={current}
              editable={current.allowed_actions.includes("edit")}
              supports={supports}
              onRemoved={() => setPanel(null)}
              found={byLine.get(current.id)}
              canEnter={results?.allowed_actions.includes("enter") ?? false}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}

/** "Line weights total 60% of 100%", with a bar. The total is the backend's. */
function WeightTotal({ card }: { card: ScorecardDetail }) {
  const total = Number(card.weight_total_percent);
  const filled = Number.isFinite(total) ? Math.min(total, 100) : 0;
  return (
    <section
      aria-label="Line weights"
      data-tour="scorecard-weights"
      className="mb-6 max-w-md"
    >
      <p className="mb-1.5 text-sm" data-testid="weight-total">
        Line weights total{" "}
        <span className="font-medium tabular-nums">
          {card.weight_total_percent}%
        </span>{" "}
        of 100%
      </p>
      <div
        aria-hidden
        className="bg-secondary h-1.5 overflow-hidden rounded-full"
      >
        {/* Grows with transform, not width, so a change never relays out. */}
        <div
          className="bg-brand h-full w-full origin-left rounded-full transition-transform duration-200 ease-(--ease-out) motion-reduce:transition-none"
          style={{ transform: `scaleX(${filled / 100})` }}
        />
      </div>
    </section>
  );
}

function PublishSection({
  scorecardId,
  onResult,
  refused,
}: {
  scorecardId: string;
  onResult: (result: ActionResult) => void;
  refused: boolean;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <section
      aria-labelledby="publish-heading"
      className="glass mt-10 max-w-xl rounded-2xl border p-5 sm:p-6"
    >
      <h2 id="publish-heading" className="title-section">
        Publish
      </h2>
      <Button
        className="h-11 md:h-9"
        disabled={pending}
        aria-describedby={refused ? "publish-result" : undefined}
        onClick={() =>
          startTransition(async () =>
            onResult(await publishScorecard(scorecardId)),
          )
        }
      >
        {pending ? "Publishing…" : "Publish scorecard"}
      </Button>
    </section>
  );
}

/**
 * Puts the Goal Agent's draft into a new line (A-107): its name, target and
 * unit. Everything stays editable; the weight is the person's own.
 */
function LineDraftFiller({ draft }: { draft: UsedDraft | null }) {
  const { setValue, getValues, setFocus } = useFormContext();
  useEffect(() => {
    if (!draft) return;
    setValue("kpi_name", draft.values["content.name"] ?? "");
    setValue("target_value", draft.values["content.target"] ?? "");
    setValue("unit", draft.values["content.unit"] ?? "");
    setFocus(getValues("weight_percent") ? "kpi_name" : "weight_percent");
  }, [draft, setValue, getValues, setFocus]);
  return null;
}

function LinePanel({
  card,
  line,
  editable,
  supports,
  agent,
  onRemoved,
  found,
  canEnter = false,
}: {
  card: ScorecardDetail;
  line: ScorecardLine | null;
  editable: boolean;
  supports: ChoiceGroup[];
  agent?: GoalAgentStatus;
  onRemoved?: () => void;
  /** This line's results, for whoever may see them (plan R2-3A). */
  found?: LineResults;
  /** Finance: "Add a result" (A-127). */
  canEnter?: boolean;
}) {
  const [draft, setDraft] = useState<UsedDraft | null>(null);
  const [state, action, pending] = useActionState(
    saveLine.bind(null, { scorecardId: card.id, lineId: line?.id ?? null }),
    initialFormState(lineDefaults(line ?? undefined)) as LineFormState,
  );
  const title = line ? line.kpi_name : "Add a line";

  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle className="text-lg" dir="auto">
          {title}
        </SheetTitle>
        <SheetDescription>
          {line
            ? `Line ${line.position} of ${card.name}.`
            : `A new measure at the end of ${card.name}.`}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-8 overflow-y-auto px-4 pb-8">
        {/* A new goal on the scorecard starts from the person's own words
            (owner, 20 Oct 2026, A-107); a line links to nothing above. */}
        {editable && !line && agent?.enabled ? (
          <GoalAgentBox
            planYear={card.plan_year}
            onUse={setDraft}
            showParents={false}
          />
        ) : null}
        {editable ? (
          <ActionForm
            // A saved line starts a fresh form from what the backend holds.
            key={line ? JSON.stringify(lineDefaults(line)) : "new"}
            action={action}
            state={state}
            pending={pending}
            schema={lineSchema}
            defaultValues={lineDefaults(line ?? undefined)}
            labels={LINE_LABELS}
            submitLabel={line ? "Save line" : "Add line"}
            pendingLabel="Saving…"
            aria-label={line ? "Edit line" : "Add a line"}
          >
            {line ? null : <LineDraftFiller draft={draft} />}
            <TextField
              name="kpi_name"
              required
              maxLength={NAME_MAX}
              autoComplete="off"
              dir="auto"
            />
            <TextField
              name="weight_percent"
              required
              inputMode="decimal"
              autoComplete="off"
              className="sm:max-w-32"
              description="Share of this scorecard. All lines together make 100%."
            />
            <div className="grid gap-6 sm:grid-cols-2">
              <TextField
                name="category"
                maxLength={SHORT_MAX}
                autoComplete="off"
                dir="auto"
              />
              <TextField
                name="category_weight_percent"
                inputMode="decimal"
                autoComplete="off"
              />
            </div>
            <div className="grid gap-6 sm:grid-cols-2">
              <TextField
                name="target_value"
                inputMode="decimal"
                autoComplete="off"
              />
              <TextField
                name="unit"
                maxLength={UNIT_MAX}
                autoComplete="off"
                dir="auto"
              />
            </div>
            <div className="grid gap-6 sm:grid-cols-3">
              <TextField
                name="threshold_percent"
                inputMode="decimal"
                autoComplete="off"
              />
              <TextField
                name="target_percent"
                inputMode="decimal"
                autoComplete="off"
              />
              <TextField
                name="stretch_percent"
                inputMode="decimal"
                autoComplete="off"
              />
            </div>
            <TextField
              name="source_system"
              maxLength={SHORT_MAX}
              autoComplete="off"
            />
            <ChoiceField
              name="better"
              choices={BETTER_CHOICES}
              required
              description="For a cost, choose Lower."
              essential
            />
            <ChoiceField
              name="year_counted"
              choices={YEAR_COUNTED_CHOICES}
              required
              description="For a score or a percentage, such as NPS, choose Average."
              essential
            />
            {supports.length > 0 ? (
              <SelectField
                name="supports_line_id"
                groups={supports}
                placeholder="None"
                description="The line of the CEO's scorecard this one serves."
                essential
              />
            ) : null}
          </ActionForm>
        ) : line ? (
          <LineFacts line={line} />
        ) : null}

        {line ? (
          <LineResultsSection
            card={card}
            line={line}
            found={found}
            canEnter={canEnter}
          />
        ) : null}

        {line && card.status === "published" ? (
          <Link
            href={`/cascade/scorecard_line/${line.id}`}
            className="text-sm underline underline-offset-4"
          >
            What links to this line
          </Link>
        ) : null}

        {line && editable ? (
          <RemoveLine card={card} line={line} onRemoved={onRemoved} />
        ) : null}
      </div>
    </>
  );
}

function LineFacts({ line }: { line: ScorecardLine }) {
  const facts: [string, string][] = [
    ["Weight", percent(line.weight_percent)],
    [
      "Category",
      [line.category, percent(line.category_weight_percent)]
        .filter(Boolean)
        .join(", "),
    ],
    ["Target value", [line.target_value, line.unit].filter(Boolean).join(" ")],
    ["Threshold / target / stretch", levels(line)],
    ["Better when", line.better === "lower" ? "Lower" : "Higher"],
    [
      "Year counted as",
      line.year_counted === "average"
        ? "Average of the months"
        : "Sum of the months",
    ],
    ["Results come from", line.source_system ?? ""],
    ...(line.supports
      ? ([["Supports JazzWorld line", line.supports]] as [string, string][])
      : []),
  ];
  return (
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
  );
}

function RemoveLine({
  card,
  line,
  onRemoved,
}: {
  card: ScorecardDetail;
  line: ScorecardLine;
  onRemoved?: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  if (!line.allowed_actions.includes("delete")) {
    return (
      <p className="text-muted-foreground border-border border-t pt-6 text-sm">
        KPIs link to this line, so it can&apos;t be removed. You can still
        change it.
      </p>
    );
  }
  return (
    <section
      aria-label="Remove this line"
      className="border-border border-t pt-6"
    >
      {asking ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            Remove &ldquo;<span dir="auto">{line.kpi_name}</span>&rdquo; from{" "}
            {card.name}?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              className="h-11 md:h-9"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const answer = await deleteLine(card.id, line.id);
                  setResult(answer);
                  if (answer.ok) onRemoved?.();
                })
              }
            >
              {pending ? "Removing…" : "Remove line"}
            </Button>
            <Button
              variant="outline"
              className="h-11 md:h-9"
              onClick={() => setAsking(false)}
            >
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="ghost"
          className="text-destructive h-11 md:h-9"
          onClick={() => setAsking(true)}
        >
          Remove this line
        </Button>
      )}
      {result && !result.ok ? (
        <p role="alert" className="text-destructive mt-3 text-sm">
          {result.message}
        </p>
      ) : null}
    </section>
  );
}

function RenamePanel({ card }: { card: ScorecardDetail }) {
  const [state, action, pending] = useActionState(
    renameScorecard.bind(null, card.id),
    initialFormState({ name: card.name }) as SimpleFormState,
  );
  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle className="text-lg">Rename scorecard</SheetTitle>
        <SheetDescription>
          As people will see it in lists and on KPIs.
        </SheetDescription>
      </SheetHeader>
      <div className="px-4 pb-8">
        <ActionForm
          action={action}
          state={state}
          pending={pending}
          schema={renameSchema}
          defaultValues={{ name: card.name }}
          labels={RENAME_LABELS}
          submitLabel="Save name"
          pendingLabel="Saving…"
          aria-label="Rename scorecard"
        >
          <TextField
            name="name"
            required
            maxLength={NAME_MAX}
            autoComplete="off"
            dir="auto"
          />
        </ActionForm>
      </div>
    </>
  );
}
