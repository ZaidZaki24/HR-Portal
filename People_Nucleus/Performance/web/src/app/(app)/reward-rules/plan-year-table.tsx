"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { STATUS_LABELS, type PlanYearSummary } from "@/lib/reward-rules";

import { StatusLabel } from "./status-label";

/** The plan years, newest first; a row opens its year. */
export function PlanYearTable({ rows }: { rows: PlanYearSummary[] }) {
  const router = useRouter();
  const columns: DataTableColumn<PlanYearSummary>[] = useMemo(
    () => [
      {
        id: "year",
        accessorKey: "plan_year",
        header: "Plan year",
        cell: ({ row }) => (
          <a
            href={`/reward-rules/${row.original.plan_year}`}
            onClick={(event) => event.stopPropagation()}
            className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-3"
          >
            {row.original.plan_year}
          </a>
        ),
      },
      {
        id: "status",
        accessorFn: (row) => STATUS_LABELS[row.status],
        header: "Status",
        cell: ({ row }) => <StatusLabel status={row.original.status} />,
      },
      {
        id: "approvals",
        accessorFn: (row) => row.approvals_done,
        header: "Approvals",
        meta: { numeric: true },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.approvals_done} of {row.original.approvals_needed}
          </span>
        ),
      },
      {
        id: "gate",
        accessorFn: (row) => (row.gate_ready ? "Open" : "Closed"),
        header: "Pay gate",
        meta: { hideOnPhone: true },
      },
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Plan years"
      searchLabel="Search plan years"
      emptyMessage="No plan years match."
      getRowId={(row) => String(row.plan_year)}
      onRowClick={(row) => router.push(`/reward-rules/${row.plan_year}`)}
    />
  );
}
