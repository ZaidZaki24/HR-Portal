"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatDay, formatMoney } from "@/lib/format";
import {
  BASIS_LABELS,
  KIND_LABELS,
  STATE_LABELS,
  fileTitle,
  payrollHref,
  reconciliationText,
  type PayrollFile,
  type PayrollLine,
} from "@/lib/payroll";

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

function money(minor: number | null | undefined, currency: string) {
  return minor === null || minor === undefined ? (
    ""
  ) : (
    <span className="whitespace-nowrap tabular-nums">
      {formatMoney(minor, currency)}
    </span>
  );
}

/**
 * The year's payroll files: control totals, the check and the
 * reconciliation, as the API sends them. Finance reads the same rows but
 * opens none (A-276).
 */
export function PayrollFilesTable({
  rows,
  year,
  opens,
  selected,
}: {
  rows: PayrollFile[];
  year: number;
  opens: boolean;
  selected?: string;
}) {
  const router = useRouter();
  const columns: DataTableColumn<PayrollFile>[] = [
    {
      id: "file",
      accessorFn: (row) => fileTitle(row),
      header: "File",
      cell: ({ row }) => (
        <span className="flex min-w-0 flex-col">
          {opens ? (
            <Link
              href={payrollHref(year, row.original.id)}
              onClick={(event) => event.stopPropagation()}
              className={LINK}
              scroll={false}
            >
              {fileTitle(row.original)}
            </Link>
          ) : (
            <span className="font-medium">{fileTitle(row.original)}</span>
          )}
          <span className="text-muted-foreground text-xs">
            {KIND_LABELS[row.original.kind]}
          </span>
        </span>
      ),
    },
    {
      id: "headcount",
      accessorFn: (row) => row.headcount,
      header: "People",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="tabular-nums">{getValue<number>()}</span>
      ),
    },
    {
      id: "total",
      accessorFn: (row) => row.total_minor,
      header: "Total",
      meta: { numeric: true },
      cell: ({ row }) => money(row.original.total_minor, row.original.currency),
    },
    {
      id: "state",
      accessorFn: (row) => STATE_LABELS[row.state],
      header: "Check",
      cell: ({ getValue }) => (
        <span className="text-sm">{getValue<string>()}</span>
      ),
    },
    {
      id: "reconciliation",
      accessorFn: (row) => reconciliationText(row),
      header: "Return",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="text-muted-foreground text-sm">
          {getValue<string>()}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="The year's payroll files"
      emptyMessage="No payroll file yet."
      getRowId={(row) => row.id}
      onRowClick={
        opens
          ? (row) => router.push(payrollHref(year, row.id), { scroll: false })
          : undefined
      }
      selectedRowId={selected}
    />
  );
}

/** One file's lines: each person and amount as the API sends them. */
export function PayrollLinesTable({
  rows,
  currency,
  increases,
}: {
  rows: PayrollLine[];
  currency: string;
  increases: boolean;
}) {
  const columns: DataTableColumn<PayrollLine>[] = [
    {
      id: "person",
      accessorFn: (row) => row.person.display_name,
      header: "Person",
      cell: ({ row }) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium break-words" dir="auto">
            {row.original.person.display_name}
          </span>
          <span className="text-muted-foreground font-mono text-xs">
            {row.original.person.person_ref}
          </span>
        </span>
      ),
    },
    {
      id: "basis",
      accessorFn: (row) => BASIS_LABELS[row.basis],
      header: "Line",
      cell: ({ getValue }) => (
        <span className="text-sm">{getValue<string>()}</span>
      ),
    },
    {
      id: "amount",
      accessorFn: (row) => row.amount_minor,
      header: "Amount",
      meta: { numeric: true },
      cell: ({ row }) => money(row.original.amount_minor, currency),
    },
    {
      id: "effective",
      accessorFn: (row) => row.effective_on ?? "",
      header: "Effective",
      meta: { hideOnPhone: true },
      cell: ({ row }) => (
        <span className="whitespace-nowrap tabular-nums">
          {row.original.effective_on
            ? formatDay(row.original.effective_on)
            : "Not set"}
        </span>
      ),
    },
    ...(increases
      ? ([
          {
            id: "old",
            accessorFn: (row) => row.old_base_minor ?? 0,
            header: "Monthly base before",
            meta: { numeric: true, hideOnPhone: true },
            cell: ({ row }) => money(row.original.old_base_minor, currency),
          },
          {
            id: "new",
            accessorFn: (row) => row.new_base_minor ?? 0,
            header: "Monthly base after",
            meta: { numeric: true, hideOnPhone: true },
            cell: ({ row }) => money(row.original.new_base_minor, currency),
          },
        ] satisfies DataTableColumn<PayrollLine>[])
      : []),
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="The file's lines"
      searchLabel="Search people"
      emptyMessage="No lines."
      getRowId={(row) => row.person.person_ref}
    />
  );
}
