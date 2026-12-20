"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { scopeText, type TeamKpi } from "@/lib/team-kpis";

export function TeamKpiTable({ rows }: { rows: TeamKpi[] }) {
  const router = useRouter();
  const columns: DataTableColumn<TeamKpi>[] = useMemo(
    () => [
      {
        id: "name",
        accessorFn: (row) => row.content.name,
        header: "Team KPI",
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            <Link
              href={`/team/team-kpis/${row.original.id}`}
              onClick={(event) => event.stopPropagation()}
              className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
              dir="auto"
            >
              {getValue<string>()}
            </Link>
            <span className="text-muted-foreground text-xs" dir="auto">
              {row.original.parent_path.join(" › ")}
            </span>
          </span>
        ),
      },
      {
        id: "owner",
        accessorFn: (row) => row.owner.display_name,
        header: "From",
        cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
      },
      {
        id: "scope",
        accessorFn: (row) => scopeText(row),
        header: "For",
      },
      {
        accessorKey: "given_count",
        header: "Given to",
        cell: ({ getValue }) => (
          <span className="tabular-nums">
            {getValue<number>()}{" "}
            {getValue<number>() === 1 ? "person" : "people"}
          </span>
        ),
      },
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Team KPIs"
      searchLabel={rows.length > 10 ? "Search team KPIs" : undefined}
      emptyMessage="No team KPIs."
      getRowId={(row) => row.id}
      onRowClick={(row) => router.push(`/team/team-kpis/${row.id}`)}
    />
  );
}
