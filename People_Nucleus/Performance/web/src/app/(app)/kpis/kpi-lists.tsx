"use client";

import { ViewTransition } from "react";

import { NavLink, useNavigate } from "@/components/app-shell/nav-link";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatDateTime, formatPercent } from "@/lib/format";
import {
  confidenceText,
  measureText,
  monthText,
  moveText,
  versionStateText,
  type Kpi,
  type KpiMove,
  type KpiProgress,
  type KpiVersion,
} from "@/lib/kpis";

const NAME_LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/** The class for a line shown only on phones, where the other columns are off-screen. */
export const PHONE_LINE = "text-ink-2 text-xs sm:hidden";

export function NameCell({
  kpi,
  phoneLine,
}: {
  kpi: Kpi;
  /** The row's other columns in words, shown under the name on phones. */
  phoneLine?: string;
}) {
  const version = kpi.current;
  return (
    <span className="flex min-w-40 flex-col">
      <NavLink
        href={`/kpis/${kpi.id}`}
        onClick={(event) => event.stopPropagation()}
        className={NAME_LINK}
        dir="auto"
      >
        {/* The name morphs into the KPI page's title (A-79). */}
        <ViewTransition
          name={`kpi-name-${kpi.id}`}
          share="morph"
          default="none"
        >
          <span>{version.content.name}</span>
        </ViewTransition>
      </NavLink>
      <span className="text-muted-foreground text-xs" dir="auto">
        {version.parent ? version.parent.path.join(" › ") : "No parent yet"}
      </span>
      {phoneLine ? (
        <span className={PHONE_LINE} dir="auto">
          {phoneLine}
        </span>
      ) : null}
    </span>
  );
}

export function progressText(kpi: Kpi): string {
  const latest = kpi.latest_progress;
  if (!latest) return "";
  const actual = measureText(latest.actual, kpi.current.content.unit);
  const confidence = confidenceText(latest.confidence);
  return actual ? `${actual}, ${confidence}` : confidence;
}

const WEIGHT: DataTableColumn<Kpi> = {
  id: "weight",
  accessorFn: (row) => row.current.weight_percent ?? "",
  header: "Weight",
  meta: { numeric: true },
  cell: ({ getValue }) => (
    <span className="tabular-nums">{formatPercent(getValue<string>())}</span>
  ),
};

const TO_AGREE_COLUMNS: DataTableColumn<Kpi>[] = [
  {
    id: "name",
    accessorFn: (row) => row.current.content.name,
    header: "KPI",
    cell: ({ row }) => {
      const kpi = row.original;
      const weight = kpi.current.weight_percent;
      return (
        <NameCell
          kpi={kpi}
          phoneLine={[
            kpi.owner.display_name,
            kpi.in_force ? "Mid-year change" : "New KPI",
            formatPercent(weight),
            String(kpi.plan_year),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      );
    },
  },
  {
    id: "owner",
    accessorFn: (row) => row.owner.display_name,
    header: "From",
    meta: { hideOnPhone: true },
    cell: ({ row, getValue }) => (
      <NavLink
        href={`/?owner=${encodeURIComponent(row.original.owner.person_ref)}&year=${row.original.plan_year}`}
        onClick={(event) => event.stopPropagation()}
        className={NAME_LINK.replace("font-medium", "")}
        dir="auto"
      >
        {getValue<string>()}
      </NavLink>
    ),
  },
  {
    id: "kind",
    accessorFn: (row) => (row.in_force ? "Mid-year change" : "New KPI"),
    header: "What",
    meta: { hideOnPhone: true },
  },
  { ...WEIGHT, meta: { numeric: true, hideOnPhone: true } },
  {
    accessorKey: "plan_year",
    header: "Plan year",
    meta: { hideOnPhone: true },
  },
];

/** Submitted KPIs and proposed changes waiting for this line manager. */
export function ToAgreeTable({ rows }: { rows: Kpi[] }) {
  const navigate = useNavigate();
  return (
    <DataTable
      columns={TO_AGREE_COLUMNS}
      data={rows}
      caption="KPIs waiting for you to agree"
      searchLabel={rows.length > 10 ? "Search KPIs to agree" : undefined}
      emptyMessage="Nothing is waiting for you."
      getRowId={(row) => row.id}
      onRowClick={(row) => navigate(`/kpis/${row.id}`)}
    />
  );
}

// ---- on a KPI's own page ------------------------------------------------------

type ProgressRow = KpiProgress & { unit: string | null };

const PROGRESS_COLUMNS: DataTableColumn<ProgressRow>[] = [
  {
    accessorKey: "period",
    header: "Month",
    cell: ({ getValue }) => monthText(getValue<string>()),
  },
  {
    id: "actual",
    accessorFn: (row) => measureText(row.actual, row.unit),
    header: "Actual",
    meta: { numeric: true },
    cell: ({ getValue }) => (
      <span className="tabular-nums" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: "confidence",
    accessorFn: (row) => confidenceText(row.confidence),
    header: "Confidence",
  },
  {
    id: "evidence",
    accessorFn: (row) => row.evidence_url ?? "",
    header: "Evidence",
    enableSorting: false,
    cell: ({ row, getValue }) =>
      getValue<string>() ? (
        <a
          href={getValue<string>()}
          target="_blank"
          rel="noreferrer noopener"
          className="focus-visible:ring-ring/50 rounded-sm underline underline-offset-4 outline-none focus-visible:ring-3"
        >
          Open link
          <span className="sr-only"> for {monthText(row.original.period)}</span>
        </a>
      ) : null,
  },
  {
    id: "entered",
    accessorFn: (row) => row.entered_at,
    header: "Entered",
    cell: ({ row }) => (
      <span className="text-muted-foreground text-xs">
        <span dir="auto">{row.original.entered_by.display_name}</span>,{" "}
        {formatDateTime(row.original.entered_at)}
      </span>
    ),
  },
];

export function ProgressTable({
  rows,
  unit,
}: {
  rows: KpiProgress[];
  unit: string | null;
}) {
  return (
    <DataTable
      columns={PROGRESS_COLUMNS}
      data={rows.map((row) => ({ ...row, unit }))}
      caption="Monthly progress"
      emptyMessage="No progress recorded yet."
      getRowId={(row) => row.period}
    />
  );
}

const VERSION_COLUMNS: DataTableColumn<KpiVersion>[] = [
  { accessorKey: "version_no", header: "Version" },
  {
    id: "state",
    accessorFn: (row) => versionStateText(row.state),
    header: "State",
  },
  {
    id: "name",
    accessorFn: (row) => row.content.name,
    header: "KPI",
    cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
  },
  {
    id: "target",
    accessorFn: (row) => measureText(row.content.target, row.content.unit),
    header: "Target",
    meta: { numeric: true },
    cell: ({ getValue }) => (
      <span className="tabular-nums" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: "weight",
    accessorFn: (row) => row.weight_percent ?? "",
    header: "Weight",
    meta: { numeric: true },
    cell: ({ getValue }) => (
      <span className="tabular-nums">{formatPercent(getValue<string>())}</span>
    ),
  },
  {
    id: "written",
    accessorFn: (row) => row.created_by.display_name,
    header: "Written by",
    cell: ({ row, getValue }) => (
      <span className="flex flex-col">
        <span dir="auto">{getValue<string>()}</span>
        {row.original.from_agent ? (
          <span className="text-muted-foreground text-xs">
            From a Goal Agent draft
          </span>
        ) : null}
      </span>
    ),
  },
  {
    id: "agreed",
    accessorFn: (row) => row.agreed_by?.display_name ?? "",
    header: "Agreed by",
    cell: ({ row, getValue }) =>
      row.original.agreed_at ? (
        <span className="text-muted-foreground text-xs">
          <span dir="auto">{getValue<string>()}</span>,{" "}
          {formatDateTime(row.original.agreed_at)}
        </span>
      ) : null,
  },
];

/** Every version, oldest first: old and new values are both kept (section 5). */
export function VersionsTable({ rows }: { rows: KpiVersion[] }) {
  return (
    <DataTable
      columns={VERSION_COLUMNS}
      data={rows}
      caption="Versions of this KPI"
      emptyMessage="No versions."
      getRowId={(row) => String(row.version_no)}
    />
  );
}

type MoveRow = KpiMove & { index: number };

const HISTORY_COLUMNS: DataTableColumn<MoveRow>[] = [
  {
    accessorKey: "acted_at",
    header: "When",
    cell: ({ getValue }) => (
      <span className="tabular-nums">{formatDateTime(getValue<string>())}</span>
    ),
  },
  { id: "move", accessorFn: moveText, header: "Change" },
  {
    id: "actor",
    accessorFn: (row) => row.actor?.display_name ?? "System",
    header: "By",
    cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
  },
  {
    id: "reason",
    accessorFn: (row) => row.reason ?? "",
    header: "Note",
    enableSorting: false,
    cell: ({ getValue }) => (
      <span className="whitespace-normal" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
];

/** Every state change: who, when and why. */
export function HistoryTable({ rows }: { rows: KpiMove[] }) {
  return (
    <DataTable
      columns={HISTORY_COLUMNS}
      data={rows.map((row, index) => ({ ...row, index }))}
      caption="History of this KPI"
      emptyMessage="No history."
      getRowId={(row) => String(row.index)}
    />
  );
}
