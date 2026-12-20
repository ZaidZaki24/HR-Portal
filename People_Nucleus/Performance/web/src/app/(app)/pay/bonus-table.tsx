"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  bonusHref,
  differenceText,
  salariesText,
  statusLabel,
  tierLabel,
  type BonusRow,
} from "@/lib/bonus";
import { formatMoney } from "@/lib/format";

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/**
 * The people whose bonus this person may see (section 12; A-211), as the
 * shown run has them, or their place in the snapshot before a run. Every
 * row was logged by the backend when it was sent; the browser filters
 * nothing.
 */
export function BonusTable({
  rows,
  year,
  run,
  selected,
}: {
  rows: BonusRow[];
  year: number;
  run?: number;
  selected?: string;
}) {
  const router = useRouter();
  const open = (ref: string) => bonusHref(year, { person: ref, run });
  const showsBlocks = rows.some((row) => row.blocks.length > 0);
  // A restatement run (plan R3-3C): each person's difference, as the API worked it out.
  const showsDifference = rows.some((row) => row.difference_minor !== null);
  const columns: DataTableColumn<BonusRow>[] = [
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
      cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
    },
    {
      id: "tier",
      accessorFn: (row) => tierLabel(row.tier_code),
      header: "Tier",
      meta: { hideOnPhone: true },
    },
    {
      id: "status",
      accessorFn: (row) => statusLabel(row.status),
      header: "State",
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span
            className={
              row.original.status === "waiting" ||
              row.original.status === "stopped"
                ? "text-brand-strong font-medium"
                : undefined
            }
          >
            {statusLabel(row.original.status)}
          </span>
          {row.original.reasons.length ? (
            <span className="text-muted-foreground max-w-72 text-xs whitespace-normal">
              {row.original.reasons.map((r) => r.words).join("; ")}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "rating",
      accessorFn: (row) => row.rating ?? "",
      header: "Rating",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="font-mono text-xs">{getValue<string>()}</span>
      ),
    },
    {
      id: "salaries",
      accessorFn: (row) => row.salaries ?? "",
      header: "Salaries",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => (
        <span className="whitespace-nowrap tabular-nums">
          {row.original.salaries ?? ""}
        </span>
      ),
    },
    {
      id: "payout",
      accessorFn: (row) => row.payout_minor ?? -1,
      header: "Bonus",
      meta: { numeric: true },
      cell: ({ row }) =>
        row.original.payout_minor !== null && row.original.currency ? (
          <span className="flex flex-col items-end">
            <span className="whitespace-nowrap tabular-nums">
              {formatMoney(row.original.payout_minor, row.original.currency)}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums md:hidden">
              {salariesText(row.original.salaries)}
            </span>
          </span>
        ) : null,
    },
  ];
  if (showsDifference) {
    columns.push({
      id: "difference",
      accessorFn: (row) => row.difference_minor ?? 0,
      header: "Difference",
      meta: { numeric: true },
      cell: ({ row }) => (
        <span className="whitespace-nowrap tabular-nums">
          {differenceText(row.original.difference_minor, row.original.currency)}
        </span>
      ),
    });
  }
  if (showsBlocks) {
    columns.push({
      id: "blocks",
      accessorFn: (row) => row.blocks.map((b) => b.words).join("; "),
      header: "Kept from release",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="text-brand-strong block max-w-60 text-xs whitespace-normal">
          {getValue<string>()}
        </span>
      ),
    });
  }
  columns.push({
    id: "seen_as",
    accessorFn: (row) => row.seen_as,
    header: "You see it as",
    meta: { hideOnPhone: true },
    cell: ({ getValue }) => (
      <span className="text-muted-foreground text-xs">
        {getValue<string>()}
      </span>
    ),
  });
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Bonus by person"
      searchLabel="Search people"
      emptyMessage="Nobody to show."
      getRowId={(row) => row.person.person_ref}
      chips={{ label: "State", value: (row) => statusLabel(row.status) }}
      onRowClick={(row) => router.push(open(row.person.person_ref))}
      selectedRowId={selected}
    />
  );
}
