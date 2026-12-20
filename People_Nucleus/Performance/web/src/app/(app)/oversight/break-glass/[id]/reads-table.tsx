"use client";

import { useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import type { GrantDetail } from "@/lib/break-glass";
import { formatDateTime } from "@/lib/format";

type Read = NonNullable<GrantDetail["reads"]>[number];

/** Every view made under one break-glass grant, oldest first (A-22). */
export function ReadsTable({ rows }: { rows: Read[] }) {
  const columns: DataTableColumn<Read>[] = useMemo(
    () => [
      {
        accessorKey: "at",
        header: "When",
        cell: ({ getValue }) => (
          <span className="tabular-nums">
            {formatDateTime(getValue<string>())}
          </span>
        ),
      },
      {
        id: "by",
        accessorFn: (row) => row.by.display_name,
        header: "Who",
        cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
      },
      { accessorKey: "page", header: "What they opened" },
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Views made under this break-glass access"
      emptyMessage="Nothing has been opened with this access yet."
    />
  );
}
