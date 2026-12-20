import { MessageSquarePlus, Plus } from "lucide-react";
import Link from "next/link";

import { TabTransition } from "@/components/app-shell/page-transition";
import { LoadError, PageHeader } from "@/components/states";
import { buttonVariants } from "@/components/ui/button";
import { apiClient } from "@/lib/api/server";
import { formatDay } from "@/lib/format";
import { upwardStatusText } from "@/lib/feedback";
import { getSession } from "@/lib/session";
import { cn } from "@/lib/utils";

import { AskedTable, GivenTable, RequestsTable } from "./feedback-tables";

const TABS = [
  { id: "asked", label: "Asked of you" },
  { id: "requests", label: "Requests" },
  { id: "given", label: "Given by you" },
  { id: "upward", label: "Upward" },
] as const;
type TabId = (typeof TABS)[number]["id"];

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

const DONE: Record<string, string | undefined> = {
  sent: "Feedback sent. It is listed below.",
  asked: "Asked. They get a notification, and your request is listed below.",
};

const LINK =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/**
 * Feedback (plan R2-2A; section 6): what you were asked for, the requests
 * you made or that are about you and your team, what you gave (A-31), and the
 * twice-yearly upward pulse (A-46, A-47). Feedback about you is in My
 * performance (A-59).
 */
export default async function FeedbackPage(props: PageProps<"/feedback">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { me } = session;
  const params = await props.searchParams;
  const asked = first(params.tab) as TabId;
  // Set by the give and ask forms on their way here, to say it went.
  const done = DONE[first(params.done)];
  const tab: TabId = TABS.some((t) => t.id === asked) ? asked : "asked";
  const api = await apiClient();

  let body: React.ReactNode = null;
  if (tab === "asked" || tab === "requests") {
    const { data } = await api.GET("/api/v1/perf/feedback-requests");
    if (!data) {
      body = <LoadError title="Requests could not be loaded" />;
    } else if (tab === "asked") {
      body = <AskedTable rows={data.asked_of_me} />;
    } else {
      const rows = [...data.made, ...data.about_me, ...data.about_my_team];
      body = (
        <RequestsTable
          rows={[...new Map(rows.map((r) => [r.id, r])).values()]}
        />
      );
    }
  } else if (tab === "given") {
    const { data } = await api.GET("/api/v1/perf/feedback");
    body = data ? (
      <GivenTable rows={data.items.filter((i) => i.given_by_me)} />
    ) : (
      <LoadError title="Your feedback could not be loaded" />
    );
  } else {
    const isManager = me.roles.includes("line_manager");
    const [{ data: forManager }, { data: mine }] = await Promise.all([
      me.manager_ref
        ? api.GET("/api/v1/perf/feedback/options", {
            params: { query: { about: me.manager_ref } },
          })
        : Promise.resolve({ data: undefined }),
      isManager
        ? api.GET("/api/v1/perf/feedback/upward/{manager_ref}", {
            params: { path: { manager_ref: me.person_ref } },
          })
        : Promise.resolve({ data: undefined }),
    ]);
    const round = forManager?.open_round ?? mine?.open_round ?? null;
    body = (
      <div className="flex flex-col gap-6">
        <section
          aria-labelledby="give-upward-heading"
          className="glass rounded-2xl border p-5"
        >
          <h2 id="give-upward-heading" className="title-section mb-2">
            About your manager
          </h2>
          {!forManager ? (
            <p className="text-muted-foreground text-sm">
              You have no manager in the system.
            </p>
          ) : !round ? (
            <p className="text-muted-foreground max-w-prose text-sm">
              No upward feedback round is open.
            </p>
          ) : forManager.answered_round ? (
            <p className="max-w-prose text-sm">
              You have answered this round ({round.id}), open until{" "}
              {formatDay(round.closes)}.
            </p>
          ) : (
            <p className="max-w-prose text-sm">
              Round {round.id} is open until {formatDay(round.closes)}.{" "}
              <Link
                href={`/feedback/new?about=${encodeURIComponent(forManager.about.person_ref)}&kind=upward`}
                className={LINK}
              >
                Give upward feedback about {forManager.about.display_name}
              </Link>
              . They see answers only together, without names, once three or
              more people have answered.
            </p>
          )}
        </section>
        {mine ? (
          <section
            aria-labelledby="my-upward-heading"
            className="glass rounded-2xl border p-5"
          >
            <h2 id="my-upward-heading" className="title-section mb-2">
              About you, from your team
            </h2>
            <p
              className="text-muted-foreground mb-4 max-w-prose text-sm"
              data-testid="upward-status"
            >
              {upwardStatusText(mine)}
            </p>
            {mine.texts ? (
              <ul
                className="divide-border max-w-prose divide-y"
                aria-label="Your team's answers"
              >
                {mine.texts.map((text, index) => (
                  <li
                    key={index}
                    className="py-3 text-sm [overflow-wrap:anywhere]"
                    dir="auto"
                  >
                    {text}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader
          title="Feedback"
          description="Feedback about you is in My performance. Here: what you were asked for, your requests, what you gave, and the upward pulse."
        />
        <div className="mb-6 flex flex-wrap gap-2">
          <Link
            href="/feedback/requests/new"
            className={cn(
              buttonVariants({ variant: "outline" }),
              "h-11 md:h-9",
            )}
          >
            <MessageSquarePlus aria-hidden />
            Ask for feedback
          </Link>
          <Link
            href="/feedback/new"
            className={cn(buttonVariants(), "h-11 md:h-9")}
          >
            <Plus aria-hidden />
            Give feedback
          </Link>
        </div>
      </div>
      {done ? (
        <p
          role="status"
          className="border-success/40 bg-success-tint text-success mb-6 max-w-2xl rounded-2xl border px-4 py-3 text-sm font-medium"
          data-testid="feedback-done"
        >
          {done}
        </p>
      ) : null}
      <nav
        aria-label="Feedback"
        className="border-border mb-6 flex gap-1 overflow-x-auto border-b"
      >
        {TABS.map((t, index) => (
          <Link
            key={t.id}
            href={`/feedback?tab=${t.id}`}
            // The content slides from the side of the tab chosen (A-102).
            transitionTypes={[
              index > TABS.findIndex((other) => other.id === tab)
                ? "nav-lateral-right"
                : "nav-lateral-left",
            ]}
            aria-current={t.id === tab ? "page" : undefined}
            className={cn(
              "focus-visible:ring-ring/50 -mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm outline-none focus-visible:ring-3 md:min-h-9",
              t.id === tab
                ? "border-brand text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground border-transparent",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <TabTransition tab={tab}>{body}</TabTransition>
    </>
  );
}
