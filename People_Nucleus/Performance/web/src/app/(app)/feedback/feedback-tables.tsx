"use client";

import Link from "next/link";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  answeredText,
  excerpt,
  kindLabel,
  type AskedOfMe,
  type FeedbackItem,
  type FeedbackRequest,
} from "@/lib/feedback";
import { formatDateTime } from "@/lib/format";

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

function when(iso: string) {
  return (
    <span className="text-muted-foreground tabular-nums">
      {formatDateTime(iso)}
    </span>
  );
}

const ASKED_COLUMNS: DataTableColumn<AskedOfMe>[] = [
  {
    id: "about",
    accessorFn: (row) => row.about.display_name,
    header: "About",
    cell: ({ row, getValue }) => (
      <span className="flex flex-col">
        <span className="font-medium" dir="auto">
          {getValue<string>()}
        </span>
        <span className="text-muted-foreground text-xs" dir="auto">
          {row.original.kpi.name}
        </span>
      </span>
    ),
  },
  {
    id: "requester",
    accessorFn: (row) => row.requester.display_name,
    header: "Asked by",
    cell: ({ row, getValue }) => (
      <span className="flex flex-col">
        <span dir="auto">{getValue<string>()}</span>
        {row.original.message ? (
          <span className="text-muted-foreground text-xs" dir="auto">
            “{excerpt(row.original.message, 70)}”
          </span>
        ) : null}
      </span>
    ),
  },
  {
    id: "when",
    accessorKey: "created_at",
    header: "Asked",
    cell: ({ getValue }) => when(getValue<string>()),
  },
  {
    id: "answer",
    accessorFn: (row) => (row.answered ? "Answered" : "Waiting for you"),
    header: "Your answer",
    cell: ({ row, getValue }) =>
      row.original.answered ? (
        getValue<string>()
      ) : (
        <Link
          href={`/feedback/new?about=${encodeURIComponent(row.original.about.person_ref)}&request=${row.original.request_id}`}
          className={LINK}
        >
          Answer
        </Link>
      ),
  },
];

/** What the caller was asked (F23): answer opens Give feedback with the request. */
export function AskedTable({ rows }: { rows: AskedOfMe[] }) {
  return (
    <DataTable
      columns={ASKED_COLUMNS}
      data={rows}
      caption="Feedback you were asked for"
      emptyMessage="Nobody has asked you for feedback."
      getRowId={(row) => row.request_id}
      chips={{
        label: "Answered",
        value: (row) => (row.answered ? "Answered" : "Waiting for you"),
      }}
    />
  );
}

const REQUEST_COLUMNS: DataTableColumn<FeedbackRequest>[] = [
  {
    id: "about",
    accessorFn: (row) => row.about.display_name,
    header: "About",
    cell: ({ row, getValue }) => (
      <span className="flex flex-col">
        <span className="font-medium" dir="auto">
          {getValue<string>()}
        </span>
        <span className="text-muted-foreground text-xs" dir="auto">
          {row.original.kpi.name}
        </span>
        {row.original.message ? (
          <span className="text-muted-foreground text-xs" dir="auto">
            “{excerpt(row.original.message, 70)}”
          </span>
        ) : null}
      </span>
    ),
  },
  {
    id: "asked",
    accessorFn: (row) => row.asked.map((a) => a.person.display_name).join(", "),
    header: "Asked",
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span dir="auto">
          {row.original.asked
            .map(
              (a) =>
                `${a.person.display_name}${a.answered ? " (answered)" : ""}`,
            )
            .join(", ")}
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">
          {answeredText(row.original)}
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
    id: "when",
    accessorKey: "created_at",
    header: "When",
    cell: ({ getValue }) => when(getValue<string>()),
  },
];

/** Requests the caller made, about them, or about their team. */
export function RequestsTable({ rows }: { rows: FeedbackRequest[] }) {
  return (
    <DataTable
      columns={REQUEST_COLUMNS}
      data={rows}
      caption="Requests for feedback"
      emptyMessage="No requests yet. Ask from a KPI's page."
      getRowId={(row) => row.id}
    />
  );
}

const GIVEN_COLUMNS: DataTableColumn<FeedbackItem>[] = [
  {
    id: "about",
    accessorFn: (row) => row.about.display_name,
    header: "About",
    cell: ({ row, getValue }) => (
      <span className="flex flex-col">
        <span className="font-medium" dir="auto">
          {getValue<string>()}
        </span>
        <span className="text-muted-foreground text-xs">
          {kindLabel(row.original.kind)}
          {row.original.kind === "peer" && !row.original.show_name
            ? ", name not shown to them"
            : ""}
        </span>
      </span>
    ),
  },
  {
    id: "text",
    accessorKey: "text",
    header: "Feedback",
    cell: ({ row }) => (
      <span className="flex max-w-prose flex-col">
        <span dir="auto">{row.original.text}</span>
        {row.original.kpi ? (
          <span className="text-muted-foreground text-xs" dir="auto">
            KPI: {row.original.kpi.name}
          </span>
        ) : null}
      </span>
    ),
  },
  {
    id: "when",
    accessorKey: "created_at",
    header: "Given",
    cell: ({ getValue }) => when(getValue<string>()),
  },
];

/** Everything the caller gave, which they always see (A-31). */
export function GivenTable({ rows }: { rows: FeedbackItem[] }) {
  return (
    <DataTable
      columns={GIVEN_COLUMNS}
      data={rows}
      caption="Feedback you gave"
      searchLabel={rows.length > 10 ? "Search your feedback" : undefined}
      emptyMessage="You have not given any feedback yet."
      getRowId={(row) => row.id}
      chips={{ label: "Kind", value: (row) => row.kind, format: kindLabel }}
    />
  );
}
