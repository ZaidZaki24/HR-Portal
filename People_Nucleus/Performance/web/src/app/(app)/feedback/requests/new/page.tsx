import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";

import { EmptyState, NoAccess, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/server";
import { stateText } from "@/lib/kpis";
import { getSession } from "@/lib/session";

import { BackLink } from "../../../kpis/back-link";
import { AskForm } from "./ask-form";

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/**
 * Ask named people for feedback on a KPI (section 6; F23): find them, tick
 * them, add a message. The KPI's owner or their line manager may ask (A-34);
 * the backend checks.
 */
export default async function AskForFeedbackPage(
  props: PageProps<"/feedback/requests/new">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const params = await props.searchParams;
  const kpiId = first(params.kpi);
  const q = first(params.q).trim();
  const api = await apiClient();
  const [{ data: kpi }, { data: found }] = await Promise.all([
    kpiId
      ? api.GET("/api/v1/perf/kpis/{kpi_id}", {
          params: { path: { kpi_id: kpiId } },
        })
      : Promise.resolve({ data: undefined }),
    q
      ? api.GET("/api/v1/perf/feedback/people", { params: { query: { q } } })
      : Promise.resolve({ data: [] }),
  ]);
  // Opened without a KPI (from the Feedback page): requests are always on a
  // KPI (F23), so choose one of yours first.
  if (!kpiId) {
    const { data: mine } = await api.GET("/api/v1/perf/kpis", {
      params: { query: { plan_year: Number(first(params.year)) || undefined } },
    });
    const askable = (mine?.kpis ?? []).filter((k) =>
      k.allowed_actions.includes("ask_feedback"),
    );
    return (
      <>
        <BackLink href="/feedback" label="Feedback" />
        <PageHeader
          title="Ask for feedback"
          description="Feedback is asked for on one of your KPIs. Choose the KPI, then the people to ask."
        />
        {askable.length === 0 ? (
          <EmptyState title="No KPI to ask about yet" scene="cascade">
            {mine
              ? `You can ask for feedback once you have a KPI for ${mine.plan_year}.`
              : "Your KPIs could not be loaded. Try again in a few minutes."}
          </EmptyState>
        ) : (
          <ul
            className="divide-border border-border max-w-xl divide-y border-y"
            aria-label="Your KPIs"
          >
            {askable.map((k) => (
              <li key={k.id}>
                <Link
                  href={`/feedback/requests/new?kpi=${k.id}`}
                  className="hover:bg-muted/50 focus-visible:ring-ring/50 -mx-2 flex min-h-12 items-center justify-between gap-3 rounded-md px-2 py-2 outline-none focus-visible:ring-3"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium" dir="auto">
                      {k.current.content.name}
                    </span>
                    <span className="text-muted-foreground text-xs" dir="auto">
                      {k.current.parent
                        ? k.current.parent.path.join(" › ")
                        : stateText(k)}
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
        )}
      </>
    );
  }
  if (!kpi) return <NoAccess />;
  const name = kpi.current.content.name;

  return (
    <>
      <BackLink href={`/kpis/${kpi.id}`} label={name} />
      <PageHeader
        title="Ask for feedback"
        description={`On ${kpi.owner.display_name}'s KPI “${name}”. The people you ask see the KPI's name and your message, nothing else.`}
      />
      <form
        method="get"
        role="search"
        aria-label="Find people to ask"
        className="mb-6 flex max-w-xl flex-col gap-2"
      >
        <input type="hidden" name="kpi" value={kpi.id} />
        <Label htmlFor="person-search">Find people to ask</Label>
        <div className="flex gap-2">
          <Input
            id="person-search"
            name="q"
            type="search"
            defaultValue={q}
            autoComplete="off"
            placeholder="Name"
            className="h-11 md:h-9"
          />
          <Button type="submit" variant="outline" className="h-11 md:h-9">
            <Search aria-hidden />
            Find
          </Button>
        </div>
      </form>
      {!q ? null : !found || found.length === 0 ? (
        <EmptyState title={`Nobody found for “${q}”`} scene="search">
          Try part of their name.
        </EmptyState>
      ) : (
        <AskForm
          kpiId={kpi.id}
          people={found.filter((p) => p.person_ref !== kpi.owner.person_ref)}
        />
      )}
    </>
  );
}
