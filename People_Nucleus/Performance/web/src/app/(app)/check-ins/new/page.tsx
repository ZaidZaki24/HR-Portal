import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { LoadError, NoAccess, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/server";
import { busyText } from "@/lib/check-ins";
import { slotsFrom } from "@/lib/feedback-agent";
import { formatDateTime, formatDay } from "@/lib/format";
import { getSession } from "@/lib/session";

import { BackLink } from "../../kpis/back-link";
import { BookPanel } from "./book-panel";

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/**
 * Book a check-in with a direct report (section 6; R-02). The manager picks
 * a day, sees both people's busy times from Microsoft 365, then picks the
 * time (A-61), or asks the Feedback Agent to suggest one (A-73).
 */
export default async function BookCheckInPage(
  props: PageProps<"/check-ins/new">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const params = await props.searchParams;
  const employee = first(params.employee);
  const day = first(params.day);
  const api = await apiClient();
  // Opened without a person (from the palette or a bookmark): choose one of
  // the people the backend says you may book with.
  if (!employee) {
    const { data: team } = await api.GET("/api/v1/perf/team", {
      params: { query: {} },
    });
    const bookable = (team?.people ?? []).filter((p) => p.can_book_check_in);
    if (bookable.length === 0) return <NoAccess />;
    return (
      <>
        <BackLink href="/team" label="Team" />
        <PageHeader
          title="Book a check-in"
          description="Choose who it is with. Then pick a day and a time."
        />
        <ul
          className="divide-border border-border max-w-xl divide-y border-y"
          aria-label="People you can book a check-in with"
        >
          {bookable.map((p) => (
            <li key={p.person.person_ref}>
              <Link
                href={`/check-ins/new?employee=${encodeURIComponent(p.person.person_ref)}`}
                className="hover:bg-muted/50 focus-visible:ring-ring/50 -mx-2 flex min-h-12 items-center justify-between gap-3 rounded-md px-2 py-2 outline-none focus-visible:ring-3"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium" dir="auto">
                    {p.person.display_name}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {p.last_check_in
                      ? `Last check-in ${formatDateTime(p.last_check_in)}`
                      : "No check-in yet"}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="text-muted-foreground size-4 shrink-0"
                />
              </Link>
            </li>
          ))}
        </ul>
      </>
    );
  }
  const { data: options } = await api.GET("/api/v1/perf/feedback/options", {
    params: { query: { about: employee } },
  });
  if (!options) return <NoAccess />;
  const { data: busy, response } = /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? await api.GET("/api/v1/perf/check-ins/busy", {
        params: { query: { employee, day } },
      })
    : { data: undefined, response: undefined };
  if (response?.status === 404) return <NoAccess />;
  const { data: agents } = await api.GET("/api/v1/agents");
  const agentOn = agents?.find((a) => a.agent === "feedback")?.enabled ?? false;

  return (
    <>
      <BackLink href="/team" label="Team" />
      <PageHeader
        title={`Book a check-in with ${options.about.display_name}`}
        description="Pick a day to see when you are both busy, then the time. It starts as proposed; the Teams invite goes out when you schedule it."
      />
      <form
        method="get"
        aria-label="Show busy times"
        className="mb-6 flex max-w-xl flex-col gap-2"
      >
        <input type="hidden" name="employee" value={employee} />
        <Label htmlFor="busy-day">Day</Label>
        <div className="flex gap-2">
          <Input
            id="busy-day"
            name="day"
            type="date"
            defaultValue={day}
            required
            className="h-11 sm:max-w-48 md:h-9"
          />
          <Button type="submit" variant="outline" className="h-11 md:h-9">
            Show busy times
          </Button>
        </div>
      </form>
      {day && !busy ? (
        <LoadError title="Calendars could not be read">
          You can still book a time below.
        </LoadError>
      ) : null}
      {busy ? (
        <section aria-labelledby="busy-heading" className="mb-8">
          <h2 id="busy-heading" className="title-section mb-2">
            Busy on {formatDay(day)} (Pakistan time)
          </h2>
          <dl className="grid max-w-2xl gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            {busy.map((b) => (
              <div key={b.person.person_ref} className="contents">
                <dt className="text-muted-foreground" dir="auto">
                  {b.person.display_name}
                </dt>
                <dd className="tabular-nums">{busyText(b)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      <BookPanel
        key={day}
        employeeRef={employee}
        day={day}
        fromDay={slotsFrom(day)}
        agentOn={agentOn}
      />
    </>
  );
}
