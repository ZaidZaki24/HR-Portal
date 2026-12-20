"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatDateTime, formatMoney } from "@/lib/format";
import {
  APPLIES_LABELS,
  HOLD_TYPE_LABELS,
  holdStateLabel,
  segmentsText,
  type Hold,
  type PayPerson,
  type PayTotal,
} from "@/lib/pay";

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

function PersonCell({
  name,
  personRef,
  href,
}: {
  name: string;
  personRef: string;
  href?: string;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      {href ? (
        <Link
          href={href}
          onClick={(event) => event.stopPropagation()}
          className={`${LINK} break-words`}
          dir="auto"
        >
          {name}
        </Link>
      ) : (
        <span className="font-medium break-words" dir="auto">
          {name}
        </span>
      )}
      <span className="text-muted-foreground font-mono text-xs">
        {personRef}
      </span>
    </span>
  );
}

/**
 * The people whose pay this person may see (section 12). Every row was
 * logged by the backend when it was sent; the browser filters nothing.
 */
export function PeopleTable({
  rows,
  selected,
}: {
  rows: PayPerson[];
  selected?: string;
}) {
  const router = useRouter();
  const open = (ref: string) =>
    `/pay?tab=people&person=${encodeURIComponent(ref)}`;
  const columns: DataTableColumn<PayPerson>[] = [
    {
      id: "person",
      accessorFn: (row) => row.person.display_name,
      header: "Person",
      cell: ({ row }) => (
        <PersonCell
          name={row.original.person.display_name}
          personRef={row.original.person.person_ref}
          href={open(row.original.person.person_ref)}
        />
      ),
    },
    {
      id: "unit",
      accessorFn: (row) => row.unit_name ?? "",
      header: "Unit",
      meta: { hideOnPhone: true },
    },
    { accessorKey: "grade", header: "Grade", meta: { hideOnPhone: true } },
    {
      id: "monthly_base",
      accessorFn: (row) => row.monthly_base,
      header: "Monthly base salary",
      meta: { numeric: true },
      cell: ({ row }) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatMoney(row.original.monthly_base, row.original.currency)}
        </span>
      ),
    },
    {
      id: "fte",
      accessorFn: (row) => row.fte,
      header: "FTE",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="tabular-nums">{getValue<string>()}</span>
      ),
    },
    {
      id: "segments",
      accessorFn: (row) => row.segments,
      header: "Segments",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => segmentsText(getValue<number>()),
    },
    {
      id: "seen_as",
      accessorFn: (row) => row.seen_as,
      header: "You see it as",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="text-muted-foreground text-xs">
          {getValue<string>()}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Pay records"
      searchLabel="Search people"
      emptyMessage="No pay records."
      getRowId={(row) => row.person.person_ref}
      chips={{ label: "Unit", value: (row) => row.unit_name ?? "No unit" }}
      onRowClick={(row) => router.push(open(row.person.person_ref))}
      selectedRowId={selected}
    />
  );
}

const TOTAL_COLUMNS: DataTableColumn<PayTotal>[] = [
  {
    id: "unit",
    accessorFn: (row) => row.unit_name ?? "",
    header: "Unit",
    cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
  },
  { accessorKey: "currency", header: "Currency" },
  {
    id: "people",
    accessorFn: (row) => row.people,
    header: "People",
    meta: { numeric: true },
    cell: ({ getValue }) => (
      <span className="tabular-nums">{getValue<number>()}</span>
    ),
  },
  {
    id: "monthly_base",
    accessorFn: (row) => row.monthly_base,
    header: "Monthly base salaries",
    meta: { numeric: true },
    cell: ({ row }) => (
      <span className="whitespace-nowrap tabular-nums">
        {formatMoney(row.original.monthly_base, row.original.currency)}
      </span>
    ),
  },
];

/** Counts and sums by unit and currency, never a name (A-186). */
export function TotalsTable({ rows }: { rows: PayTotal[] }) {
  return (
    <DataTable
      columns={TOTAL_COLUMNS}
      data={rows}
      caption="Pay totals by unit and currency"
      searchLabel="Search units"
      emptyMessage="No totals."
      getRowId={(row) => `${row.unit_name}/${row.currency}`}
    />
  );
}

/** Pay holds, open first (A-182 to A-184); the row opens its case. */
export function HoldsTable({
  rows,
  selected,
}: {
  rows: Hold[];
  selected?: string;
}) {
  const router = useRouter();
  const open = (id: string) => `/pay?tab=holds&hold=${id}`;
  const columns: DataTableColumn<Hold>[] = [
    {
      id: "person",
      accessorFn: (row) => row.person.display_name,
      header: "Person",
      cell: ({ row }) => (
        <PersonCell
          name={row.original.person.display_name}
          personRef={row.original.person.person_ref}
          href={open(row.original.id)}
        />
      ),
    },
    {
      id: "applies_to",
      accessorFn: (row) => APPLIES_LABELS[row.applies_to],
      header: "Holds",
    },
    {
      id: "case",
      accessorFn: (row) => row.case_reference,
      header: "Case",
      meta: { hideOnPhone: true },
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="font-mono text-xs break-all" dir="auto">
            {row.original.case_reference}
          </span>
          <span className="text-muted-foreground text-xs">
            {HOLD_TYPE_LABELS[row.original.hold_type]}
          </span>
        </span>
      ),
    },
    {
      id: "state",
      accessorFn: (row) => holdStateLabel(row),
      header: "State",
      cell: ({ row }) => (
        <span
          className={
            row.original.status === "raised"
              ? "text-brand-strong font-medium"
              : "text-muted-foreground"
          }
        >
          {holdStateLabel(row.original)}
        </span>
      ),
    },
    {
      id: "raised",
      accessorFn: (row) => row.raised_at,
      header: "Raised",
      meta: { hideOnPhone: true },
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span dir="auto">{row.original.raised_by.display_name}</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {formatDateTime(row.original.raised_at)}
          </span>
        </span>
      ),
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Pay holds"
      searchLabel="Search holds"
      emptyMessage="No pay holds."
      getRowId={(row) => row.id}
      chips={{ label: "State", value: (row) => holdStateLabel(row) }}
      onRowClick={(row) => router.push(open(row.id))}
      selectedRowId={selected}
    />
  );
}
