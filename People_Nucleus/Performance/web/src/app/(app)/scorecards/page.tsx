import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import {
  EmptyState,
  LoadError,
  NoAccess,
  PageHeader,
} from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";

import { LoadVeon } from "../pay-data/pay-data-forms";
import { ScorecardTable } from "./scorecard-table";
import { StartScorecard } from "./start-scorecard";
import { SummaryCards } from "./summary-cards";

/**
 * Scorecards (plan 2A; plain BRD sections 4, 7 and 12): the ones the person
 * may see for a plan year, and, for the Group CEO and unit CXOs, the ones
 * they may start (R-04, DM-02). Above them, where JazzWorld and the person's
 * own unit stand (plan R2-3A, A-122). Finance loads the VEON Group
 * scorecard from VEON's file below them (plan R3-1C, A-169). The year is in
 * the URL (?year=). No access where no scorecard is in the person's scope
 * (A-239), rather than an empty list that says none exist. The navigation
 * shows Scorecards only once one exists (A-240); this page keeps the scope.
 */
export default async function ScorecardsPage(props: PageProps<"/scorecards">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  // The scope, not whether a card exists yet (A-240): a CEO or CXO with no
  // card reaches this page from My performance to start one.
  if (!session.me.sees_scorecards) {
    return <NoAccess />;
  }
  const { year } = await props.searchParams;
  const planYear = Number(Array.isArray(year) ? year[0] : year) || undefined;

  const api = await apiClient();
  // The ELT notes (plan R2-3C): the API answers only their readers (A-143).
  const [{ data }, { data: summary }, { data: notes }, { data: veon }] =
    await Promise.all([
      api.GET("/api/v1/scorecards", {
        params: { query: { plan_year: planYear } },
      }),
      api.GET("/api/v1/scorecards/summary", {
        params: { query: { plan_year: planYear } },
      }),
      api.GET("/api/v1/forecast/notes", {
        params: { query: { plan_year: planYear } },
      }),
      api.GET("/api/v1/scorecards/veon", {
        params: { query: { plan_year: planYear } },
      }),
    ]);
  if (!data) {
    return <LoadError title="Scorecards could not be loaded" />;
  }

  return (
    <>
      <PageHeader
        title="Scorecards"
        description="The JazzWorld scorecard and the ones your role covers. Their lines are what KPIs link to."
        actions={
          notes ? (
            <Link
              href={`/scorecards/forecast-notes?year=${data.plan_year}`}
              className="text-sm underline underline-offset-4"
            >
              ELT notes ({notes.notes.length})
            </Link>
          ) : undefined
        }
      />
      <YearSwitch year={data.plan_year} />
      {summary ? <SummaryCards summary={summary} /> : null}

      {data.can_create.length > 0 ? (
        <StartScorecard planYear={data.plan_year} options={data.can_create} />
      ) : null}

      {data.scorecards.length > 0 ? (
        <ScorecardTable rows={data.scorecards} />
      ) : (
        <EmptyState
          title={`No scorecards for ${data.plan_year} yet`}
          scene="cascade"
        >
          The CEO enters the JazzWorld scorecard and each CXO enters their
          unit&apos;s. They show here once published.
        </EmptyState>
      )}

      {veon?.loads_it ? (
        <div className="mt-10">
          <LoadVeon
            planYear={data.plan_year}
            canLoad={veon.can_load}
            scorecardId={veon.scorecard_id ?? null}
          />
        </div>
      ) : null}
    </>
  );
}

function YearSwitch({ year }: { year: number }) {
  const link =
    "text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm outline-none focus-visible:ring-3 md:min-h-8";
  return (
    <nav aria-label="Plan year" className="-mt-3 mb-6 flex items-center gap-1">
      <Link href={`/scorecards?year=${year - 1}`} className={link}>
        <ChevronLeft aria-hidden className="size-4" />
        {year - 1}
      </Link>
      <span
        aria-current="page"
        className="bg-brand-tint text-brand-strong rounded-full px-2.5 py-1 text-sm font-medium tabular-nums"
      >
        Plan year {year}
      </span>
      <Link href={`/scorecards?year=${year + 1}`} className={link}>
        {year + 1}
        <ChevronRight aria-hidden className="size-4" />
      </Link>
    </nav>
  );
}
