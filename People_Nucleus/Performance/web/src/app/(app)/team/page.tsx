import { Flame, Plus, Timer } from "lucide-react";
import Link from "next/link";

import {
  EmptyState,
  LoadError,
  NoAccess,
  PageHeader,
} from "@/components/states";
import { buttonVariants } from "@/components/ui/button";
import { apiClient } from "@/lib/api/server";
import { canSee } from "@/lib/nav";
import { getSession } from "@/lib/session";

import { ToAgreeTable } from "../kpis/kpi-lists";
import { TeamList } from "./team-list";
import { TeamKpiTable } from "./team-kpis/team-kpi-table";

export default async function TeamPage(props: PageProps<"/team">) {
  const session = await getSession();
  if (
    session.state !== "signed-in" ||
    !canSee("team", session.me, session.devPeople !== null)
  ) {
    return <NoAccess />;
  }
  const { year } = await props.searchParams;
  const planYear = Number(Array.isArray(year) ? year[0] : year) || undefined;
  const api = await apiClient();
  const query = { params: { query: { plan_year: planYear } } };
  const [{ data: teamKpis }, { data: toAgree }, { data: people }] =
    await Promise.all([
      api.GET("/api/v1/perf/team-kpis", query),
      api.GET("/api/v1/perf/kpis/to-agree"),
      api.GET("/api/v1/perf/team", query),
    ]);
  const roles = session.me.roles;
  const manages = roles.includes("line_manager");
  // Where these views are offered; the backend decides what each one shows.
  const seesHeatMap = manages || roles.includes("cpo");
  const seesTimes = roles.includes("cpo");
  const yearQuery = people ? `?year=${people.plan_year}` : "";

  return (
    <>
      <PageHeader
        title="Team"
        description="One row per person whose goals you can see"
      />
      {seesHeatMap || seesTimes ? (
        <nav
          aria-label="Team views"
          className="-mt-3 mb-8 flex flex-wrap gap-2"
        >
          {seesHeatMap ? (
            <Link
              href={`/team/stretch${yearQuery}`}
              className={buttonVariants({
                variant: "outline",
                className: "h-11 md:h-9",
              })}
            >
              <Flame aria-hidden />
              Stretch heat map
            </Link>
          ) : null}
          {seesTimes ? (
            <Link
              href="/team/entry-times"
              className={buttonVariants({
                variant: "outline",
                className: "h-11 md:h-9",
              })}
            >
              <Timer aria-hidden />
              Time to enter a KPI
            </Link>
          ) : null}
        </nav>
      ) : null}

      {manages ? (
        <section
          aria-labelledby="to-agree-heading"
          data-tour="team-waiting"
          className="mb-10"
        >
          <h2 id="to-agree-heading" className="title-section">
            Waiting for you
          </h2>
          {!toAgree ? (
            <LoadError title="This list could not be loaded" />
          ) : toAgree.kpis.length > 0 ? (
            <ToAgreeTable rows={toAgree.kpis} />
          ) : (
            <EmptyState title="Nothing is waiting for you" scene="check">
              KPIs your direct reports submit show here.
            </EmptyState>
          )}
        </section>
      ) : null}

      <section
        aria-labelledby="team-kpis-heading"
        data-tour="team-kpis"
        className="mb-10"
      >
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="team-kpis-heading" className="title-section">
              Team KPIs{teamKpis ? ` for ${teamKpis.plan_year}` : ""}
            </h2>
          </div>
          {teamKpis && teamKpis.can_create.length > 0 ? (
            <Link
              href={`/team/team-kpis/new?year=${teamKpis.plan_year}`}
              className={buttonVariants({ className: "h-11 md:h-9" })}
            >
              <Plus aria-hidden />
              New team KPI
            </Link>
          ) : null}
        </div>
        {!teamKpis ? (
          <LoadError title="Team KPIs could not be loaded" />
        ) : teamKpis.team_kpis.length > 0 ? (
          <TeamKpiTable rows={teamKpis.team_kpis} />
        ) : (
          <EmptyState title="No team KPIs yet" scene="cascade">
            {teamKpis.can_create.length > 0
              ? "Create one under a published scorecard line, then give it to the people it is for."
              : "Team KPIs from your managers show here once they are given."}
          </EmptyState>
        )}
      </section>

      <section aria-labelledby="team-list-heading" data-tour="team-people">
        <h2 id="team-list-heading" className="title-section">
          People{people ? ` for ${people.plan_year}` : ""}
        </h2>
        {!people ? (
          <LoadError title="The team list could not be loaded" />
        ) : (
          <TeamList rows={people.people} planYear={people.plan_year} />
        )}
      </section>
    </>
  );
}
