"use client";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatMoney } from "@/lib/format";
import type { Member, Rate } from "@/lib/pay-data";

function money(row: Rate, value: number | null | undefined) {
  return value === null || value === undefined
    ? ""
    : formatMoney(value, row.currency);
}

const RATE_COLUMNS: DataTableColumn<Rate>[] = [
  {
    id: "job",
    accessorFn: (row) => `${row.job_code} ${row.job_title}`,
    header: "Job",
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span className="font-medium" dir="auto">
          {row.original.job_title}
        </span>
        <span className="text-muted-foreground font-mono text-xs">
          {row.original.job_code}
        </span>
      </span>
    ),
  },
  { accessorKey: "grade", header: "Grade" },
  ...(["p25", "p50", "p75"] as const).map((key): DataTableColumn<Rate> => ({
    id: key,
    accessorFn: (row) => row[key],
    header: key.toUpperCase(),
    meta: { numeric: true, hideOnPhone: key !== "p50" },
    cell: ({ row }) => (
      <span className="tabular-nums">
        {money(row.original, row.original[key])}
      </span>
    ),
  })),
  {
    id: "range",
    accessorFn: (row) => row.range_mid ?? 0,
    header: "Range midpoint",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ row }) => (
      <span className="tabular-nums">
        {money(row.original, row.original.range_mid)}
      </span>
    ),
  },
];

/** One benchmark version's rows: annual base salary, as the file gave it. */
export function RatesTable({ rows }: { rows: Rate[] }) {
  return (
    <DataTable
      columns={RATE_COLUMNS}
      data={rows}
      caption="Benchmark rows"
      searchLabel="Search jobs"
      emptyMessage="No rows."
      getRowId={(row) => `${row.job_code}/${row.grade}`}
      chips={{ label: "Grade", value: (row) => row.grade }}
    />
  );
}

const MEMBER_COLUMNS: DataTableColumn<Member>[] = [
  {
    id: "person",
    accessorFn: (row) => row.person.display_name,
    header: "Person",
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span className="font-medium" dir="auto">
          {row.original.person.display_name}
        </span>
        <span className="text-muted-foreground font-mono text-xs">
          {row.original.person.person_ref}
        </span>
      </span>
    ),
  },
  {
    id: "unit",
    accessorFn: (row) => row.unit_name ?? "",
    header: "Unit",
    meta: { hideOnPhone: true },
  },
  {
    accessorKey: "plan_name",
    header: "Commission plan",
    cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
  },
];

/** The people on one commission list. */
export function MembersTable({ rows }: { rows: Member[] }) {
  return (
    <DataTable
      columns={MEMBER_COLUMNS}
      data={rows}
      caption="People on the commission list"
      searchLabel="Search people"
      emptyMessage="No one."
      getRowId={(row) => row.person.person_ref}
    />
  );
}
