import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { EmptyState, PageHeader } from "@/components/states";
import { apiClient, found } from "@/lib/api/server";
import { REFERENCE_TEXT, monthLabel } from "@/lib/forecast";
import { formatDateTime } from "@/lib/format";
import { getSession } from "@/lib/session";

/**
 * The ELT notes of a plan year (plan R2-3C; plain BRD section 7: "a one-page
 * note to the ELT after each month-end close"; A-143). For the ELT, the Group
 * CEO, the CPO and Finance; anyone else gets the API's 404. The year is in the
 * URL (?year=).
 */
export default async function ForecastNotesPage(
  props: PageProps<"/scorecards/forecast-notes">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { year } = await props.searchParams;
  const planYear = Number(Array.isArray(year) ? year[0] : year) || undefined;

  const api = await apiClient();
  const list = found(
    await api.GET("/api/v1/forecast/notes", {
      params: { query: { plan_year: planYear } },
    }),
  );

  return (
    <>
      <Link
        href={`/scorecards?year=${list.plan_year}`}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Scorecards {list.plan_year}
      </Link>
      <PageHeader
        title={`ELT notes ${list.plan_year}`}
        description={REFERENCE_TEXT}
      />
      {list.notes.length > 0 ? (
        <ul
          aria-label={`ELT notes for ${list.plan_year}, newest first`}
          className="divide-border border-border max-w-2xl divide-y border-y"
        >
          {list.notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-0.5 py-3">
              <Link
                href={`/scorecards/forecast-notes/${note.id}`}
                className="focus-visible:ring-ring/50 -mx-1 self-start rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
                dir="auto"
              >
                {note.scorecard_name} after the{" "}
                {monthLabel(note.as_of_month, note.plan_year)} close
              </Link>
              <span className="text-muted-foreground text-xs">
                Sent by <span dir="auto">{note.sent_by.display_name}</span> on{" "}
                {formatDateTime(note.sent_at)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={`No ELT notes for ${list.plan_year} yet`}>
          Finance sends one after each month-end close, from March.
        </EmptyState>
      )}
    </>
  );
}
