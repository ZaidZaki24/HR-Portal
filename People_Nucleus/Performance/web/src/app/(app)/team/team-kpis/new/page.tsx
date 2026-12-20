import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import {
  EmptyState,
  LoadError,
  NoAccess,
  PageHeader,
} from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";
import { parentGroups, scopeChoices } from "@/lib/team-kpis";

import { NewTeamKpiForm } from "./new-team-kpi-form";

/**
 * Create a team KPI (R-01): a line manager for their line, a unit CXO for a
 * unit they lead. Its parent is a published scorecard line (DM-03, DM-05).
 */
export default async function NewTeamKpiPage(
  props: PageProps<"/team/team-kpis/new">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { year } = await props.searchParams;
  const planYear = Number(Array.isArray(year) ? year[0] : year) || undefined;
  const api = await apiClient();
  const query = { query: { plan_year: planYear } };
  const [{ data: list }, { data: parents }] = await Promise.all([
    api.GET("/api/v1/perf/team-kpis", { params: query }),
    api.GET("/api/v1/perf/parents", { params: query }),
  ]);
  if (!list || !parents) {
    return <LoadError title="This page could not be loaded" />;
  }
  if (list.can_create.length === 0) return <NoAccess />;
  const groups = parentGroups(parents.parents);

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
        title="New team KPI"
        description={`For ${list.plan_year}. Nobody has it until you give it to them on the next step.`}
      />
      {groups.length === 0 ? (
        <EmptyState title="No published scorecard lines yet" scene="cascade">
          A team KPI supports a line on a published scorecard. Once the CEO or
          your CXO publishes one,{" "}
          <Link href="/scorecards" className="underline underline-offset-4">
            its lines
          </Link>{" "}
          show here.
        </EmptyState>
      ) : (
        <NewTeamKpiForm
          planYear={list.plan_year}
          scopes={scopeChoices(list.can_create)}
          groups={groups}
        />
      )}
    </>
  );
}
