import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { PageHeader } from "@/components/states";
import { apiClient, found } from "@/lib/api/server";
import { REFERENCE_TEXT, monthLabel } from "@/lib/forecast";
import { formatDateTime } from "@/lib/format";
import { getSession } from "@/lib/session";

/**
 * One ELT note, as the Finance person sent it (plan R2-3C; A-143): from the
 * Forecast Agent's draft or written by hand. Read by the ELT, the Group CEO,
 * the CPO and Finance; anyone else gets the API's 404.
 */
export default async function ForecastNotePage(
  props: PageProps<"/scorecards/forecast-notes/[id]">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;

  const api = await apiClient();
  const note = found(
    await api.GET("/api/v1/forecast/notes/{note_id}", {
      params: { path: { note_id: id } },
    }),
  );
  const month = monthLabel(note.as_of_month, note.plan_year);

  return (
    <>
      <Link
        href={`/scorecards/forecast-notes?year=${note.plan_year}`}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        ELT notes {note.plan_year}
      </Link>
      <PageHeader
        title={`${note.scorecard_name}: after the ${month} close`}
        description={`Sent by ${note.sent_by.display_name} on ${formatDateTime(note.sent_at)}${note.from_draft ? ", from the Scorecard Forecast Agent's draft" : ""}.`}
      />
      <article
        className="glass max-w-2xl rounded-2xl px-5 py-5 text-sm leading-relaxed whitespace-pre-line"
        dir="auto"
        data-testid="elt-note-text"
      >
        {note.text}
      </article>
      <p className="text-muted-foreground mt-4 max-w-2xl text-xs">
        {REFERENCE_TEXT}{" "}
        <Link
          href={`/scorecards/${note.scorecard_id}#forecast`}
          className="underline underline-offset-4"
        >
          The forecast and its track record
        </Link>
      </p>
    </>
  );
}
