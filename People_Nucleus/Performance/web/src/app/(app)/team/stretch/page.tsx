import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { EmptyState, LoadError, PageHeader } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";

import { HeatTable } from "./heat-table";

/**
 * Stretch heat map (F8; plain BRD section 5): for each line manager's team,
 * how much of its KPI weight is on KPIs with a stretch level, so it shows
 * whether stretch is shared or carried by a few (owner, 9 Oct 2026). Managers
 * see their own team and those below them; the CPO sees every team.
 */
export default async function StretchPage(props: PageProps<"/team/stretch">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { year } = await props.searchParams;
  const planYear = Number(Array.isArray(year) ? year[0] : year) || undefined;
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/perf/heat-map", {
    params: { query: { plan_year: planYear } },
  });

  return (
    <>
      <Link
        href="/team"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Team
      </Link>
      <PageHeader
        title="Stretch heat map"
        description={`Share of each team's KPI weight on KPIs with a stretch level${data ? `, ${data.plan_year}` : ""}. Submitted and agreed KPIs count; drafts do not.`}
      />
      {!data ? (
        <LoadError title="The heat map could not be loaded" />
      ) : data.teams.length === 0 ? (
        <EmptyState title="No teams to show" scene="search">
          The heat map shows the teams of line managers: your own and those
          below you.
        </EmptyState>
      ) : (
        <HeatTable teams={data.teams} />
      )}
    </>
  );
}
