"use client";

import Link from "next/link";
import { useMemo } from "react";

import { useNavigate } from "@/components/app-shell/nav-link";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  scopeLabel,
  statusLabel,
  typeLabel,
  type ScorecardSummary,
} from "@/lib/scorecards";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

const WAITING: DataTableColumn<ScorecardSummary> = {
  id: "waiting",
  accessorFn: (row) => row.waiting_count ?? 0,
  header: "Waiting for check",
  meta: { numeric: true },
  cell: ({ row }) => (
    <span className="tabular-nums">{row.original.waiting_count ?? 0}</span>
  ),
};

/** The scorecards the person may see: one row each, opening the scorecard. */
export function ScorecardTable({ rows }: { rows: ScorecardSummary[] }) {
  const navigate = useNavigate();
  const columns: DataTableColumn<ScorecardSummary>[] = useMemo(
    () => [
      {
        accessorKey: "name",
        header: "Scorecard",
        cell: ({ row, getValue }) => (
          <Link
            href={`/scorecards/${row.original.id}`}
            onClick={(event) => event.stopPropagation()}
            className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
            dir="auto"
          >
            {getValue<string>()}
          </Link>
        ),
      },
      {
        id: "scope",
        accessorFn: (row) => scopeLabel(row),
        header: "For",
      },
      {
        id: "type",
        accessorFn: (row) => typeLabel(row.type),
        header: "Type",
        cell: ({ getValue }) => (
          <span className="text-muted-foreground">{getValue<string>()}</span>
        ),
      },
      {
        id: "status",
        accessorFn: (row) =>
          row.locked_at ? "Locked" : statusLabel(row.status),
        header: "Status",
        cell: ({ row }) =>
          row.original.locked_at ? (
            <LockedLabel />
          ) : (
            <StatusLabel
              status={row.original.status}
              text={statusLabel(row.original.status)}
            />
          ),
      },
      {
        accessorKey: "line_count",
        header: "Lines",
        meta: { numeric: true },
        cell: ({ getValue }) => (
          <span className="tabular-nums">{getValue<number>()}</span>
        ),
      },
      {
        accessorKey: "weight_total_percent",
        header: "Weights",
        meta: { numeric: true, hideOnPhone: true },
        cell: ({ getValue }) => (
          <span className="tabular-nums">{getValue<string>()}%</span>
        ),
      },
      {
        // The score once every line is scored (plan R2-3A; A-121).
        id: "score",
        accessorFn: (row) => row.score_percent ?? "",
        header: "Score",
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.score_percent !== null ? (
            <span className="tabular-nums">
              {formatPercent(row.original.score_percent)}
            </span>
          ) : (
            <span className="text-muted-foreground text-xs">
              {row.original.status === "published"
                ? `${row.original.scored_lines} of ${row.original.line_count} lines scored`
                : "Not published"}
            </span>
          ),
      },
      // Finance: numbers waiting for a check (A-119); nobody else gets the count.
      ...(rows.some((row) => row.waiting_count !== null) ? [WAITING] : []),
    ],
    [rows],
  );

  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Scorecards"
      emptyMessage="No scorecards."
      getRowId={(row) => row.id}
      chips={
        rows.length > 4
          ? { label: "Filter by type", value: (row) => typeLabel(row.type) }
          : undefined
      }
      onRowClick={(row) => navigate(`/scorecards/${row.id}`)}
    />
  );
}

/** "Draft" or "Published" as words; colour only adds to them. */
export function StatusLabel({
  status,
  text,
}: {
  status: ScorecardSummary["status"];
  text: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        status === "published"
          ? "bg-brand-purple-tint text-brand-purple"
          : "bg-secondary text-secondary-foreground",
      )}
    >
      {text}
    </span>
  );
}

/** "Results locked": the Group CFO's year-end lock (plan R2-3B), in words. */
export function LockedLabel() {
  return (
    <span className="bg-secondary text-foreground inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium">
      Results locked
    </span>
  );
}
