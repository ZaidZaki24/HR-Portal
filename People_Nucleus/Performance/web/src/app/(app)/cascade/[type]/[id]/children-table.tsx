"use client";

import Link from "next/link";
import { useMemo } from "react";

import { useNavigate } from "@/components/app-shell/nav-link";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { NODE_LABELS, statusText, treeHref, type TreeNode } from "@/lib/views";

/** Where a row goes: deeper into the tree, or a KPI's own page (it has nothing below). */
function target(node: TreeNode): string {
  return node.type === "kpi"
    ? `/kpis/${node.id}`
    : treeHref(node.type, node.id);
}

export function ChildrenTable({ rows }: { rows: TreeNode[] }) {
  const navigate = useNavigate();
  const columns: DataTableColumn<TreeNode>[] = useMemo(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            <Link
              href={target(row.original)}
              onClick={(event) => event.stopPropagation()}
              className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
              dir="auto"
            >
              {getValue<string>()}
            </Link>
            <span className="text-muted-foreground text-xs">
              {NODE_LABELS[row.original.type]}
            </span>
          </span>
        ),
      },
      {
        id: "owner",
        accessorFn: (row) => row.owner?.display_name ?? "",
        header: "Owner",
        cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
      },
      {
        id: "state",
        accessorFn: (row) => statusText(row.status),
        header: "State",
      },
      {
        accessorKey: "weight_percent",
        header: "Weight",
        meta: { numeric: true },
        cell: ({ getValue }) =>
          getValue<string | null>() ? (
            <span className="tabular-nums">{getValue<string>()}%</span>
          ) : null,
      },
      {
        accessorKey: "children_count",
        header: "Below it",
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.type === "kpi" ? null : (
            <span className="tabular-nums">{row.original.children_count}</span>
          ),
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="What links to it"
      searchLabel={rows.length > 10 ? "Search" : undefined}
      emptyMessage="Nothing you can see links to it yet."
      getRowId={(row) => `${row.type}-${row.id}`}
      chips={
        new Set(rows.map((r) => r.type)).size > 1
          ? { label: "Show", value: (row) => NODE_LABELS[row.type] }
          : undefined
      }
      onRowClick={(row) => navigate(target(row))}
    />
  );
}
