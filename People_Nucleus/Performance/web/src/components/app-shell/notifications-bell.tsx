import { Bell } from "lucide-react";
import Link from "next/link";

/**
 * The way to the person's notifications, with how many are unread. The count
 * is read by the layout on every navigation (the backend's, never counted here).
 */
export function NotificationsBell({ unread }: { unread: number }) {
  const label =
    unread === 0 ? "Notifications" : `Notifications, ${unread} unread`;
  return (
    <Link
      href="/notifications"
      aria-label={label}
      data-testid="notifications-bell"
      className="hover:bg-secondary focus-visible:ring-ring/50 relative inline-flex size-11 shrink-0 items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-3 md:size-9"
    >
      <Bell aria-hidden className="size-5" />
      {unread > 0 ? (
        <span
          aria-hidden
          className="bg-primary text-primary-foreground absolute top-1 right-1 min-w-5 rounded-full px-1 text-center text-xs leading-5 font-medium tabular-nums md:top-0 md:right-0"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}
