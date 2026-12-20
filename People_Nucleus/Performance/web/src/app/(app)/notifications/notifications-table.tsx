"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import type { components } from "@/lib/api/schema";
import { formatDateTime } from "@/lib/format";

import { markRead } from "./actions";

type Notification = components["schemas"]["NotificationOut"];

export function NotificationsTable({ items }: { items: Notification[] }) {
  const columns: DataTableColumn<Notification>[] = useMemo(
    () => [
      {
        id: "notification",
        accessorFn: (n) => `${n.title} ${n.body}`,
        header: "Notification",
        cell: ({ row }) => {
          const n = row.original;
          return (
            // English sentences from the backend with a name inside: left to
            // right always, so one starting with an Urdu name stays in place.
            <span className="flex min-w-0 flex-col gap-0.5">
              {n.link_path ? (
                <Link
                  href={n.link_path}
                  // Opening it is reading it: no second tap on "Mark read".
                  onClick={() => {
                    if (!n.read_at) void markRead(n.id);
                  }}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {n.title}
                </Link>
              ) : (
                <span className="font-medium">{n.title}</span>
              )}
              <span className="text-muted-foreground whitespace-normal">
                {n.body}
              </span>
            </span>
          );
        },
      },
      {
        id: "received",
        accessorKey: "created_at",
        header: "Received",
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular-nums">
            {formatDateTime(row.original.created_at)}
          </span>
        ),
      },
      {
        id: "status",
        accessorFn: (n) => (n.read_at ? "Read" : "Unread"),
        header: "Status",
        cell: ({ row }) => <Status notification={row.original} />,
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={items}
      caption="Your notifications"
      emptyMessage="Nothing here."
      getRowId={(n) => n.id}
      chips={{
        label: "Filter by status",
        value: (n) => (n.read_at ? "Read" : "Unread"),
      }}
    />
  );
}

/** "Unread" with a button to mark it read; "Read" once it is. State as text, not colour. */
function Status({ notification }: { notification: Notification }) {
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  if (notification.read_at) {
    return <span className="text-muted-foreground">Read</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="font-medium">Unread</span>
      <Button
        variant="outline"
        size="sm"
        className="h-11 sm:h-8"
        disabled={pending}
        aria-label={`Mark read: ${notification.title}`}
        onClick={() =>
          startTransition(async () => {
            const { ok } = await markRead(notification.id);
            setFailed(!ok);
          })
        }
      >
        {pending ? "Marking…" : "Mark read"}
      </Button>
      {failed ? (
        <span role="status" className="text-destructive text-xs">
          Not saved. Try again.
        </span>
      ) : null}
    </span>
  );
}
