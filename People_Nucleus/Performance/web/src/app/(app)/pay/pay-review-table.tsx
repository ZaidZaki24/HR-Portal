"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatPercent } from "@/lib/format";
import {
  payReviewHref,
  rangeText,
  type PayReviewPerson,
} from "@/lib/pay-review";

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/**
 * UX-06 *: one row per person on a manager's sheet: rating, compa-ratio,
 * matrix cell, minimum, recommended, the range the manager may set, the
 * final increase and its reason. Every figure is the API's; every row was
 * logged by the backend when it was sent, and the browser filters nothing.
 */
export function PayReviewTable({
  rows,
  year,
  sheetId,
  selected,
}: {
  rows: PayReviewPerson[];
  year: number;
  sheetId: string;
  selected?: string;
}) {
  const router = useRouter();
  const open = (ref: string) =>
    payReviewHref(year, { sheet: sheetId, person: ref });
  const percent = (value: string | null) => (
    <span className="whitespace-nowrap tabular-nums">
      {formatPercent(value)}
    </span>
  );
  const columns: DataTableColumn<PayReviewPerson>[] = [
    {
      id: "person",
      accessorFn: (row) => row.person.display_name,
      header: "Person",
      cell: ({ row }) => (
        <span className="flex min-w-0 flex-col">
          <Link
            href={open(row.original.person.person_ref)}
            onClick={(event) => event.stopPropagation()}
            className={`${LINK} break-words`}
            dir="auto"
          >
            {row.original.person.display_name}
          </Link>
          <span className="text-muted-foreground text-xs">
            {row.original.grade}
            {row.original.promotion_percent
              ? `, promoted ${formatPercent(row.original.promotion_percent)}`
              : ""}
          </span>
        </span>
      ),
    },
    {
      id: "rating",
      accessorFn: (row) => row.rating,
      header: "Rating",
      cell: ({ getValue }) => (
        <span className="font-mono text-xs">{getValue<string>()}</span>
      ),
    },
    {
      id: "cr",
      accessorFn: (row) => row.cr,
      header: "Compa-ratio",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="tabular-nums">{getValue<string>()}</span>
      ),
    },
    {
      id: "cell",
      accessorFn: (row) => row.cell_percent ?? "",
      header: "Matrix",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => percent(row.original.cell_percent),
    },
    {
      id: "floor",
      accessorFn: (row) => row.floor_percent ?? "",
      header: "Minimum",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => percent(row.original.floor_percent),
    },
    {
      id: "recommended",
      accessorFn: (row) => row.recommended_percent,
      header: "Recommended",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => percent(row.original.recommended_percent),
    },
    {
      id: "range",
      accessorFn: (row) => rangeText(row),
      header: "May set",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="text-muted-foreground whitespace-nowrap tabular-nums">
          {getValue<string>()}
        </span>
      ),
    },
    {
      id: "final",
      accessorFn: (row) => row.final_percent,
      header: "Final",
      meta: { numeric: true },
      cell: ({ row }) => (
        <span className="flex flex-col items-end">
          <span className="font-medium whitespace-nowrap tabular-nums">
            {formatPercent(row.original.final_percent)}
          </span>
          <span className="text-muted-foreground text-xs">
            {row.original.changed ? "Changed" : "As recommended"}
          </span>
        </span>
      ),
    },
    {
      id: "reason",
      accessorFn: (row) => row.reason ?? "",
      header: "Reason",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="max-w-72 text-sm whitespace-normal" dir="auto">
          {getValue<string>()}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="The people on this sheet"
      searchLabel="Search people"
      emptyMessage="Nobody on this sheet whose pay you may see now."
      getRowId={(row) => row.person.person_ref}
      onRowClick={(row) =>
        router.push(open(row.person.person_ref), { scroll: false })
      }
      selectedRowId={selected}
    />
  );
}
