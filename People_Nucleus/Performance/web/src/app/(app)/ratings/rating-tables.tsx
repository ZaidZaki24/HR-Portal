"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { formatDateTime, formatDay, formatPercent } from "@/lib/format";
import {
  disputeStatusLabel,
  timeBoxStateLabel,
  type Dispute,
  type RatingRow,
  type RatingTotal,
  type TimeBox,
} from "@/lib/ratings";

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

function PersonCell({
  name,
  personRef,
  href,
}: {
  name: string;
  personRef: string;
  href: string;
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <Link
        href={href}
        onClick={(event) => event.stopPropagation()}
        className={`${LINK} break-words`}
        dir="auto"
      >
        {name}
      </Link>
      <span className="text-muted-foreground font-mono text-xs">
        {personRef}
      </span>
    </span>
  );
}

function personHref(year: number, ref: string): string {
  return `/ratings?tab=people&year=${year}&person=${encodeURIComponent(ref)}`;
}

/**
 * The people whose ratings this person may see (section 12). Every row was
 * logged by the backend when it was sent; the browser filters nothing.
 */
export function RatingPeopleTable({
  year,
  rows,
  selected,
}: {
  year: number;
  rows: RatingRow[];
  selected?: string;
}) {
  const router = useRouter();
  const columns: DataTableColumn<RatingRow>[] = [
    {
      id: "person",
      accessorFn: (row) => row.person.display_name,
      header: "Person",
      cell: ({ row }) => (
        <PersonCell
          name={row.original.person.display_name}
          personRef={row.original.person.person_ref}
          href={personHref(year, row.original.person.person_ref)}
        />
      ),
    },
    {
      id: "code",
      accessorFn: (row) => row.code ?? "",
      header: "Rating",
      cell: ({ getValue }) => (
        <span className="font-semibold">{getValue<string>()}</span>
      ),
    },
    {
      id: "stage",
      accessorFn: (row) => row.stage_words,
      header: "Stage",
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span>{row.original.stage_words}</span>
          {row.original.open_dispute ? (
            <span className="text-brand-strong text-xs font-medium">
              Disputed
            </span>
          ) : null}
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
      id: "manager",
      accessorFn: (row) => row.manager?.display_name ?? "",
      header: "Manager",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
    },
    {
      id: "what",
      accessorFn: (row) => row.what_score ?? "",
      header: "What score",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatPercent(row.original.what_score)}
        </span>
      ),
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
      caption={`Ratings ${year}`}
      searchLabel="Search people"
      emptyMessage="No ratings."
      getRowId={(row) => row.person.person_ref}
      chips={{ label: "Stage", value: (row) => row.stage_words }}
      onRowClick={(row) => router.push(personHref(year, row.person.person_ref))}
      selectedRowId={selected}
    />
  );
}

/** The disputes the caller may read, newest first (A-197, A-321); the row
 * opens the person's rating. The manager's rows hold no reason (the API's
 * statement-only view). */
export function DisputesTable({
  year,
  rows,
}: {
  year: number;
  rows: Dispute[];
}) {
  const router = useRouter();
  const columns: DataTableColumn<Dispute>[] = [
    {
      id: "person",
      accessorFn: (row) => row.person.display_name,
      header: "Person",
      cell: ({ row }) => (
        <PersonCell
          name={row.original.person.display_name}
          personRef={row.original.person.person_ref}
          href={personHref(year, row.original.person.person_ref)}
        />
      ),
    },
    {
      id: "state",
      accessorFn: (row) => disputeStatusLabel(row),
      header: "State",
      cell: ({ row }) => (
        <span
          className={
            row.original.is_open
              ? "text-brand-strong font-medium"
              : "text-muted-foreground"
          }
        >
          {disputeStatusLabel(row.original)}
        </span>
      ),
    },
    {
      id: "raised",
      accessorFn: (row) => row.raised_at,
      header: "Raised",
      meta: { hideOnPhone: true },
      cell: ({ row }) => (
        <span className="tabular-nums">
          {formatDateTime(row.original.raised_at)}
        </span>
      ),
    },
    {
      id: "due",
      accessorFn: (row) => (row.is_open ? row.outcome_by : ""),
      header: "Outcome due by",
      meta: { hideOnPhone: true },
      cell: ({ row }) =>
        row.original.is_open ? (
          <span className="tabular-nums">
            {formatDay(row.original.outcome_by)}
          </span>
        ) : (
          <span className="text-muted-foreground">Decided</span>
        ),
    },
    {
      id: "reason",
      accessorFn: (row) => row.reason ?? "",
      header: "Why",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => (
        <span
          className="line-clamp-2 max-w-[40ch] [overflow-wrap:anywhere] break-words whitespace-normal"
          dir="auto"
        >
          {getValue<string>()}
        </span>
      ),
    },
  ];
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption={`Rating disputes ${year}`}
      searchLabel="Search disputes"
      emptyMessage="No disputes."
      getRowId={(row) => row.person.person_ref}
      chips={{ label: "State", value: (row) => disputeStatusLabel(row) }}
      onRowClick={(row) => router.push(personHref(year, row.person.person_ref))}
    />
  );
}

const TOTAL_COLUMNS: DataTableColumn<RatingTotal>[] = [
  {
    id: "unit",
    accessorFn: (row) => row.unit_name ?? "",
    header: "Unit",
    cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
  },
  ...(
    [
      ["ee", "EE"],
      ["me", "ME"],
      ["ni", "NI"],
      ["u", "U"],
      ["none", "No rating yet"],
    ] as const
  ).map(([key, header]): DataTableColumn<RatingTotal> => ({
    id: key,
    accessorFn: (row) => row[key],
    header,
    meta: { numeric: true },
    cell: ({ getValue }) => (
      <span className="tabular-nums">{getValue<number>()}</span>
    ),
  })),
];

/** How many of each rating by unit: counts, never a name (A-194). */
export function RatingTotalsTable({
  year,
  rows,
}: {
  year: number;
  rows: RatingTotal[];
}) {
  return (
    <DataTable
      columns={TOTAL_COLUMNS}
      data={rows}
      caption={`Ratings ${year} by unit`}
      searchLabel="Search units"
      emptyMessage="No counts."
      getRowId={(row) => row.unit_name ?? "none"}
    />
  );
}

const TIME_BOX_COLUMNS: DataTableColumn<TimeBox>[] = [
  {
    id: "stage",
    accessorFn: (row) => row.stage_words,
    header: "Stage",
    cell: ({ row }) => (
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{row.original.stage_words}</span>
        <span className="text-muted-foreground text-xs break-words" dir="auto">
          {row.original.scope_words}
        </span>
      </span>
    ),
  },
  {
    id: "owners",
    accessorFn: (row) => row.owners.map((o) => o.display_name).join(", "),
    header: "With",
    meta: { hideOnPhone: true },
    cell: ({ getValue }) => (
      <span className="break-words whitespace-normal" dir="auto">
        {getValue<string>()}
      </span>
    ),
  },
  {
    id: "due",
    accessorFn: (row) => row.due_on,
    header: "Due by",
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span className="tabular-nums">{formatDay(row.original.due_on)}</span>
        <span className="text-muted-foreground text-xs tabular-nums">
          {row.original.working_days} working{" "}
          {row.original.working_days === 1 ? "day" : "days"}
        </span>
      </span>
    ),
  },
  {
    id: "waiting",
    accessorFn: (row) => row.waiting,
    header: "Waiting",
    meta: { numeric: true, hideOnPhone: true },
    cell: ({ getValue }) => (
      <span className="tabular-nums">{getValue<number>()}</span>
    ),
  },
  {
    id: "state",
    accessorFn: (row) => timeBoxStateLabel(row),
    header: "State",
    cell: ({ row }) => (
      <span
        className={
          row.original.state === "on_time"
            ? "text-muted-foreground"
            : "text-brand-strong font-medium whitespace-normal"
        }
      >
        {timeBoxStateLabel(row.original)}
      </span>
    ),
  },
];

/** Each stage's clock the caller owns or answers for (A-319): late never
 * blocks; the owner is told, then the next level and the CPO. */
export function TimeBoxesTable({
  year,
  rows,
}: {
  year: number;
  rows: TimeBox[];
}) {
  return (
    <DataTable
      columns={TIME_BOX_COLUMNS}
      data={rows}
      caption={`Time-boxes ${year}`}
      searchLabel="Search time-boxes"
      emptyMessage="No stage is running."
      getRowId={(row) => `${row.stage}|${row.scope_words}|${row.started_on}`}
      chips={{ label: "State", value: (row) => timeBoxStateLabel(row) }}
    />
  );
}
