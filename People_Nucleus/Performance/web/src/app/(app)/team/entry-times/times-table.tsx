"use client";

import { useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { duration, monthLabel, type EntryTimes } from "@/lib/views";

type Month = EntryTimes["months"][number];
type Times = Month["enter"];

function Cell({ times }: { times: Times }) {
  if (!times) return <span className="text-muted-foreground">None</span>;
  return (
    <span className="flex flex-col">
      <span className="font-medium tabular-nums">
        {duration(times.median_seconds)}
      </span>
      <span className="text-muted-foreground text-xs tabular-nums">
        {times.within_target_percent}% within 3 minutes, of {times.count}
      </span>
    </span>
  );
}

/** Median time to enter and to agree a KPI, newest month first. */
export function TimesTable({ data }: { data: EntryTimes }) {
  const columns: DataTableColumn<Month>[] = useMemo(
    () => [
      {
        accessorKey: "month",
        header: "Month",
        cell: ({ getValue }) => monthLabel(getValue<string>()),
      },
      {
        id: "enter",
        accessorFn: (row) => row.enter?.median_seconds ?? -1,
        header: "Entering (median)",
        cell: ({ row }) => <Cell times={row.original.enter} />,
      },
      {
        id: "agree",
        accessorFn: (row) => row.agree?.median_seconds ?? -1,
        header: "Agreeing (median)",
        cell: ({ row }) => <Cell times={row.original.agree} />,
      },
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={data.months}
      caption="Median time to enter and to agree a KPI, by month"
      emptyMessage="Nothing timed yet."
      getRowId={(row) => row.month}
    />
  );
}
