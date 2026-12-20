import Link from "next/link";
import { redirect } from "next/navigation";

import { LoadError, PageHeader } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { parentGroups, weightLimitsText, weightText } from "@/lib/kpis";
import { getSession } from "@/lib/session";
import { goalsAreScorecard, topGoalsHref } from "@/lib/top-goals";

import { BackLink } from "../back-link";
import { AddKpi } from "./add-kpi";

/**
 * Add a KPI (plan 2B): the employee, for themselves. It can be saved as a
 * draft without a parent or a weight; submitting needs both (section 5,
 * DM-05, P-01, DM-07), and the backend says what is missing.
 */
export default async function NewKpiPage(props: PageProps<"/kpis/new">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { year, words } = await props.searchParams;
  // The voice assistant opens this page with the person's words (A-87).
  const spoken = (Array.isArray(words) ? words[0] : words)?.slice(0, 2000);
  const planYear = Number(Array.isArray(year) ? year[0] : year) || undefined;
  const api = await apiClient();
  // The CEO and the unit CXOs add no KPIs: their goals are the scorecard
  // they enter (A-107, A-116).
  if (goalsAreScorecard(session.me))
    redirect(await topGoalsHref(planYear, session.me));
  const query = { query: { plan_year: planYear } };
  const [{ data: list }, { data: parents }, { data: agent }] =
    await Promise.all([
      api.GET("/api/v1/perf/kpis", { params: query }),
      api.GET("/api/v1/perf/parents", { params: query }),
      api.GET("/api/v1/agents/goal"),
    ]);
  if (!list || !parents) {
    return <LoadError title="This page could not be loaded" />;
  }
  const groups = parentGroups(parents.parents);

  return (
    <>
      <BackLink href={`/?year=${list.plan_year}`} label="My performance" />
      <PageHeader
        title="Add a KPI"
        description={`For ${list.plan_year}. Your line manager agrees it once you submit it.`}
      />
      {/* UX-02 *: the weight left to 100% in view from the start, not only
          beside the weight field further down. The sentence is the backend's. */}
      <p
        className="text-muted-foreground -mt-4 mb-6 max-w-xl text-sm tabular-nums"
        data-testid="weight-remaining"
      >
        Weights: {weightText(list.weights)}
      </p>
      {groups.length === 0 ? (
        <p className="glass mb-6 max-w-xl rounded-2xl border px-4 py-3 text-sm">
          No scorecard is published for {list.plan_year} yet, so there is
          nothing to link this KPI to. You can save it as a draft now and submit
          it once{" "}
          <Link href="/scorecards" className="underline underline-offset-4">
            a scorecard
          </Link>{" "}
          is published.
        </p>
      ) : null}
      <AddKpi
        planYear={list.plan_year}
        groups={groups}
        weights={`${weightText(list.weights)} ${weightLimitsText(list.weights)}`}
        agent={agent}
        words={spoken}
      />
    </>
  );
}
