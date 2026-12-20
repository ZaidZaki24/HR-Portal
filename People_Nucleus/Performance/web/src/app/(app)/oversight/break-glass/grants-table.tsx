"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { stateLabel, untilText, type Grant } from "@/lib/break-glass";
import { formatDateTime } from "@/lib/format";

/** Break-glass requests: whose goals, by whom, until when, and their state. */
export function GrantsTable({
  rows,
  showRequester,
}: {
  rows: Grant[];
  showRequester: boolean;
}) {
  const router = useRouter();
  const columns = useMemo(() => {
    const all: DataTableColumn<Grant>[] = [
      {
        id: "subject",
        accessorFn: (row) => row.subject.display_name,
        header: "Person",
        cell: ({ row, getValue }) => (
          <span className="flex min-w-0 flex-col">
            <Link
              href={`/oversight/break-glass/${row.original.id}`}
              onClick={(event) => event.stopPropagation()}
              className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
              dir="auto"
            >
              {getValue<string>()}
            </Link>
            {row.original.subject_unit_name ? (
              <span className="text-muted-foreground text-xs">
                {row.original.subject_unit_name}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "state",
        accessorFn: (row) => stateLabel(row.state),
        header: "State",
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            <span
              className={
                row.original.state === "requested" ||
                row.original.state === "active"
                  ? "text-brand-strong font-medium"
                  : undefined
              }
            >
              {getValue<string>()}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums">
              {untilText(row.original)}
            </span>
          </span>
        ),
      },
      {
        id: "requester",
        accessorFn: (row) => row.requester.display_name,
        header: "Asked by",
        cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
      },
      {
        accessorKey: "created_at",
        header: "Asked",
        cell: ({ getValue }) => (
          <span className="tabular-nums">
            {formatDateTime(getValue<string>())}
          </span>
        ),
      },
    ];
    return all.filter((column) => showRequester || column.id !== "requester");
  }, [showRequester]);
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Break-glass requests"
      searchLabel="Search requests"
      emptyMessage="No requests."
      getRowId={(row) => row.id}
      chips={{ label: "State", value: (row) => row.state, format: stateLabel }}
      onRowClick={(row) => router.push(`/oversight/break-glass/${row.id}`)}
    />
  );
}
