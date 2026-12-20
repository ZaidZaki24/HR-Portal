import Link from "next/link";

import { EmptyState, LoadError, PageHeader } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";

import { NotificationsTable } from "./notifications-table";

/**
 * The person's own notifications, newest first. Reminders and nudges start
 * arriving with the goals screens (plan 3B); Teams delivery comes with 4B.
 */
export default async function NotificationsPage(
  props: PageProps<"/notifications">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { cursor } = await props.searchParams;
  const api = await apiClient();
  const { data: page } = await api.GET("/api/v1/notifications", {
    params: {
      query: {
        limit: 200,
        cursor: typeof cursor === "string" ? cursor : undefined,
      },
    },
  });
  if (!page) {
    return <LoadError title="Notifications could not be loaded" />;
  }
  const unread = page.unread_count;

  return (
    <>
      <PageHeader
        title="Notifications"
        description={
          unread === 0
            ? "Nothing unread."
            : `${unread} unread ${unread === 1 ? "notification" : "notifications"}.`
        }
      />
      {page.items.length === 0 && !cursor ? (
        <EmptyState title="No notifications yet" scene="inbox">
          Reminders about KPIs waiting for you, and monthly progress reminders,
          will appear here.
        </EmptyState>
      ) : (
        <NotificationsTable items={page.items} />
      )}
      <nav aria-label="Older notifications" className="mt-4 flex gap-4 text-sm">
        {cursor ? (
          <Link href="/notifications" className="underline underline-offset-4">
            Newest
          </Link>
        ) : null}
        {page.next_cursor ? (
          <Link
            href={`/notifications?cursor=${encodeURIComponent(page.next_cursor)}`}
            className="underline underline-offset-4"
          >
            Older
          </Link>
        ) : null}
      </nav>
    </>
  );
}
