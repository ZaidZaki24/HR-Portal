"use client";

import { useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  shareText,
  type AcceptanceRow,
  type EntityRow,
  type ManagerRow,
} from "@/lib/oversight";
import { monthLabel } from "@/lib/views";

/** The figure columns every acceptance table shares, after its own first column. */
function figureColumns<T extends AcceptanceRow>(): DataTableColumn<T>[] {
  const number = (
    key: "drafts" | "no_outcome" | "could_not_answer",
    header: string,
  ) =>
    ({
      id: key,
      accessorFn: (row: T) => row[key],
      header,
      meta: { numeric: true },
      cell: ({ getValue }) => (
        <span className="tabular-nums">{getValue<number>()}</span>
      ),
    }) satisfies DataTableColumn<T>;
  const share = (
    key: "accepted" | "edited" | "rejected",
    header: string,
  ): DataTableColumn<T> => ({
    id: key,
    accessorFn: (row: T) => row[key],
    header,
    meta: { numeric: true },
    cell: ({ row }) => (
      <span className="flex flex-col tabular-nums">
        <span>{row.original[key]}</span>
        <span className="text-muted-foreground text-xs">
          {shareText(row.original[`${key}_percent`])}
        </span>
      </span>
    ),
  });
  return [
    number("drafts", "Drafts"),
    share("accepted", "Used as is"),
    share("edited", "Edited"),
    share("rejected", "Rejected"),
    number("no_outcome", "No outcome yet"),
    // A-44: calls whose provider failed or whose answer could not be shown.
    number("could_not_answer", "Could not answer"),
    {
      id: "acceptance",
      accessorFn: (row) => Number(row.acceptance_percent ?? -1),
      header: "Acceptance rate",
      meta: { numeric: true },
      cell: ({ row }) => (
        <span className="font-medium tabular-nums">
          {shareText(row.original.acceptance_percent)}
        </span>
      ),
    },
  ];
}

function monthColumn<T extends AcceptanceRow>(): DataTableColumn<T> {
  return {
    accessorKey: "month",
    header: "Month",
    cell: ({ getValue }) => monthLabel(getValue<string>()),
  } as DataTableColumn<T>;
}

/** Which agent a row is about (plan R2-1B: one row per built agent). */
function agentColumn<T extends AcceptanceRow>(): DataTableColumn<T> {
  return {
    id: "agent",
    accessorFn: (row: T) => row.agent_label,
    header: "Agent",
  } as DataTableColumn<T>;
}

/** The summary: one row per agent and month, newest first (every month in the window). */
export function MonthTable({ rows }: { rows: AcceptanceRow[] }) {
  const labels = useMemo(
    () =>
      new Map<string, string>(rows.map((row) => [row.agent, row.agent_label])),
    [rows],
  );
  const columns = useMemo(
    () => [
      monthColumn<AcceptanceRow>(),
      agentColumn<AcceptanceRow>(),
      ...figureColumns<AcceptanceRow>(),
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="AI agents' drafts and their outcomes, by month"
      emptyMessage="No months to show."
      getRowId={(row) => `${row.month}-${row.agent}`}
      chips={{
        label: "Agent",
        value: (row) => row.agent,
        format: (agent) => labels.get(agent) ?? agent,
      }}
    />
  );
}

export function EntityTable({ rows }: { rows: EntityRow[] }) {
  const columns = useMemo(
    () => [
      monthColumn<EntityRow>(),
      agentColumn<EntityRow>(),
      {
        id: "entity",
        accessorFn: (row: EntityRow) => row.entity_name ?? "Not known",
        header: "Entity",
      } satisfies DataTableColumn<EntityRow>,
      ...figureColumns<EntityRow>(),
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="AI agents' drafts and their outcomes, by month and entity"
      emptyMessage="No drafts yet."
      chips={{ label: "Month", value: (row) => row.month, format: monthLabel }}
    />
  );
}

export function ManagerTable({ rows }: { rows: ManagerRow[] }) {
  const columns = useMemo(
    () => [
      {
        id: "manager",
        accessorFn: (row: ManagerRow) => row.manager.display_name,
        header: "Manager",
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            <span className="font-medium" dir="auto">
              {getValue<string>()}
            </span>
            <span className="text-muted-foreground text-xs">
              {[monthLabel(row.original.month), row.original.unit_name]
                .filter(Boolean)
                .join(", ")}
            </span>
          </span>
        ),
      } satisfies DataTableColumn<ManagerRow>,
      agentColumn<ManagerRow>(),
      ...figureColumns<ManagerRow>(),
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="AI agents' drafts and their outcomes, by month and manager"
      searchLabel="Search managers"
      emptyMessage="No drafts by these managers' teams yet."
      chips={{ label: "Month", value: (row) => row.month, format: monthLabel }}
    />
  );
}
