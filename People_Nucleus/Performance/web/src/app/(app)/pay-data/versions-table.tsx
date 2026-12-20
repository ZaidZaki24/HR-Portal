"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatDateTime } from "@/lib/format";
import {
  ageLabel,
  quarterLabel,
  stateLabel,
  surveyLabel,
  type Upload,
} from "@/lib/pay-data";

function StateCell({ upload }: { upload: Upload }) {
  return (
    <span className="flex flex-col">
      <span
        className={
          upload.in_force || upload.check_state === "waiting"
            ? "text-brand-strong font-medium"
            : undefined
        }
      >
        {stateLabel(upload)}
      </span>
      {upload.allowed_actions.includes("approve") ? (
        <span className="text-muted-foreground text-xs">
          Waiting for your check
        </span>
      ) : null}
    </span>
  );
}

function LoadedCell({ upload }: { upload: Upload }) {
  return (
    <span className="flex flex-col">
      <span dir="auto">{upload.maker.display_name}</span>
      <span className="text-muted-foreground text-xs tabular-nums">
        {formatDateTime(upload.uploaded_at)}
      </span>
    </span>
  );
}

/** Benchmark versions, newest first (A-170): the survey, its age and the state. */
export function BenchmarkTable({
  rows,
  maxAgeMonths,
  limitYear,
}: {
  rows: Upload[];
  maxAgeMonths: number;
  /** The plan year whose rule sets the limit (A-333); null: the BRD's 18. */
  limitYear: number | null;
}) {
  const router = useRouter();
  const columns: DataTableColumn<Upload>[] = [
    {
      id: "version",
      accessorFn: (row) => row.version_no ?? 0,
      header: "Version",
      meta: { numeric: true },
      cell: ({ row, getValue }) => (
        <Link
          href={`/pay-data/benchmarks/${row.original.id}`}
          onClick={(event) => event.stopPropagation()}
          className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-3"
          aria-label={`Benchmark version ${getValue<number>()}`}
        >
          {getValue<number>()}
        </Link>
      ),
    },
    {
      id: "survey",
      accessorFn: (row) => surveyLabel(row),
      header: "Survey",
      cell: ({ row, getValue }) => (
        <span className="flex flex-col">
          <span dir="auto">{getValue<string>()}</span>
          <span
            className={
              row.original.older_than_limit
                ? "text-destructive text-xs font-medium"
                : "text-muted-foreground text-xs"
            }
          >
            {ageLabel(row.original, maxAgeMonths, limitYear)}
          </span>
        </span>
      ),
    },
    {
      id: "rows",
      accessorFn: (row) => row.row_count,
      header: "Jobs and grades",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="tabular-nums">{getValue<number>()}</span>
      ),
    },
    {
      id: "state",
      accessorFn: (row) => stateLabel(row),
      header: "State",
      cell: ({ row }) => <StateCell upload={row.original} />,
    },
    {
      id: "loaded",
      accessorFn: (row) => row.uploaded_at,
      header: "Loaded by",
      meta: { hideOnPhone: true },
      cell: ({ row }) => <LoadedCell upload={row.original} />,
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Benchmark versions"
      emptyMessage="No benchmark loaded yet."
      getRowId={(row) => row.id}
      onRowClick={(row) => router.push(`/pay-data/benchmarks/${row.id}`)}
    />
  );
}

/** A plan year's commission lists by quarter (A-171). */
export function CommissionTable({ rows }: { rows: Upload[] }) {
  const router = useRouter();
  const columns: DataTableColumn<Upload>[] = [
    {
      id: "quarter",
      accessorFn: (row) => quarterLabel(row),
      header: "Quarter",
      cell: ({ row, getValue }) => (
        <Link
          href={`/pay-data/commission/${row.original.id}`}
          onClick={(event) => event.stopPropagation()}
          className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
        >
          {getValue<string>()}
        </Link>
      ),
    },
    {
      id: "people",
      accessorFn: (row) => row.row_count,
      header: "People",
      meta: { numeric: true },
      cell: ({ getValue }) => (
        <span className="tabular-nums">{getValue<number>()}</span>
      ),
    },
    {
      id: "state",
      accessorFn: (row) => stateLabel(row),
      header: "State",
      cell: ({ row }) => <StateCell upload={row.original} />,
    },
    {
      id: "loaded",
      accessorFn: (row) => row.uploaded_at,
      header: "Loaded by",
      meta: { hideOnPhone: true },
      cell: ({ row }) => <LoadedCell upload={row.original} />,
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Commission lists"
      emptyMessage="No commission list loaded for this year."
      getRowId={(row) => row.id}
      chips={{ label: "Quarter", value: (row) => quarterLabel(row) }}
      onRowClick={(row) => router.push(`/pay-data/commission/${row.id}`)}
    />
  );
}
