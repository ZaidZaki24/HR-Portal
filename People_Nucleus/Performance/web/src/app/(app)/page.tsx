import { ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ViewTransition } from "react";

import { HomeHero } from "@/components/home/home-hero";
import { KpiCards } from "@/components/home/kpi-cards";
import { PastYears } from "@/components/history/past-years";
import { BreakGlassNotice } from "@/components/oversight/break-glass-notice";
import { PersonAvatar } from "@/components/people/person-avatar";
import { EmptyState, LoadError, PageHeader } from "@/components/states";
import { buttonVariants } from "@/components/ui/button";
import { apiClient } from "@/lib/api/server";
import { dutiesFor } from "@/lib/duties";
import { weightLimitsText, weightText } from "@/lib/kpis";
import { getSession } from "@/lib/session";
import { goalsAreScorecard, topGoalsHref } from "@/lib/top-goals";

import { BackLink } from "./kpis/back-link";
import { PerformanceList } from "./kpis/performance-list";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The hero's figures: counts as the API gave them (the weight has its ring). */
function heroFigures(
  list: { kpis: { status: string }[] },
  feedbackCount: number,
  checkInCount: number,
) {
  const open = list.kpis.filter((kpi) => kpi.status !== "closed").length;
  return [
    { label: open === 1 ? "KPI" : "KPIs", value: String(open) },
    {
      label: "Feedback",
      value: String(feedbackCount),
    },
    {
      label: checkInCount === 1 ? "Check-in" : "Check-ins",
      value: String(checkInCount),
    },
  ];
}

/**
 * My performance (UX-01 *): the person's KPIs, check-ins and the feedback
 * about them as one list, filtered by chips (A-59), with how much of their 100% is taken. With `?owner=`, the same list for someone whose goals
 * the caller may see (section 12), read-only; the backend decides.
 */
export default async function MyPerformancePage(props: PageProps<"/">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { me } = session;
  const params = await props.searchParams;
  const planYear = Number(first(params.year)) || undefined;
  const owner = first(params.owner) || undefined;
  // The CEO's own goals are the JazzWorld scorecard (A-107) and a unit CXO's
  // their unit scorecard (A-116): their own page opens it. Someone else's
  // goals, with ?owner=, open as for anyone.
  if (!owner && goalsAreScorecard(me))
    redirect(await topGoalsHref(planYear, me));

  const api = await apiClient();
  const { data: list, response } = await api.GET("/api/v1/perf/kpis", {
    params: { query: { plan_year: planYear, owner } },
  });
  if (!list && response.status === 404) notFound();
  // Feedback about this person that the caller may read (section 6; plan
  // R2-2A), given in the plan year shown, as the team list counts it (A-58).
  const { data: feedback } = list
    ? await api.GET("/api/v1/perf/feedback", {
        params: {
          query: { about: owner ?? me.person_ref, plan_year: list.plan_year },
        },
      })
    : { data: undefined };
  const items = (feedback?.items ?? []).filter(
    (i) => !i.given_by_me || i.kind === "self_reflection",
  );
  // Check-ins this person took part in that the caller may see (plan R2-2B).
  const { data: checkInList } = list
    ? await api.GET("/api/v1/perf/check-ins", {
        params: {
          query: { person: owner ?? me.person_ref, plan_year: list.plan_year },
        },
      })
    : { data: undefined };
  const checkIns = checkInList?.check_ins ?? [];
  const mine = !list || list.is_self;
  // Past years from ENABLE (A-220, A-221): the sections the caller may see;
  // none at all (404) when the person's goals and ratings are not theirs.
  const { data: history } = !list
    ? { data: undefined }
    : mine
      ? await api.GET("/api/v1/history/me")
      : await api.GET("/api/v1/history/people/{person_ref}", {
          params: { path: { person_ref: list.owner.person_ref } },
        });
  const duties = mine ? dutiesFor(me.roles) : [];
  const empty =
    list !== undefined &&
    list.kpis.length + items.length + checkIns.length === 0;
  const addKpi = list?.allowed_actions.includes("create") ? (
    <Link
      href={`/kpis/new?year=${list.plan_year}`}
      className={buttonVariants({ className: "h-11 md:h-9" })}
    >
      <Plus aria-hidden />
      Add a KPI
    </Link>
  ) : null;

  return (
    <>
      {mine ? null : list.via_break_glass ? (
        <BackLink href="/oversight/break-glass" label="Break-glass access" />
      ) : (
        <BackLink href="/team" label="Team" />
      )}
      {mine && list ? (
        <HomeHero
          eyebrow={`Plan year ${list.plan_year}`}
          title="My performance"
          description={`KPIs and progress for ${me.display_name}, plan year ${list.plan_year}`}
          figures={heroFigures(list, items.length, checkIns.length)}
          weights={list.weights}
        />
      ) : (
        <PageHeader
          leading={
            mine ? undefined : (
              // Their avatar in the team list flies here (A-102).
              <ViewTransition
                name={`person-${list.owner.person_ref}`}
                share="morph"
                default="none"
              >
                <span className="inline-flex">
                  <PersonAvatar name={list.owner.display_name} size="lg" />
                </span>
              </ViewTransition>
            )
          }
          title={mine ? "My performance" : `${list.owner.display_name}'s KPIs`}
          description={
            mine
              ? `KPIs and progress for ${me.display_name}`
              : `KPIs and progress for ${list.plan_year}`
          }
        />
      )}
      {list?.via_break_glass ? <BreakGlassNotice /> : null}
      {mine && list ? <KpiCards kpis={list.kpis} /> : null}

      <section
        id="kpis"
        aria-labelledby="kpis-heading"
        data-tour="home-list"
        className="mb-10 scroll-mt-20"
      >
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="kpis-heading" className="title-section">
              {mine ? "Your KPIs" : "KPIs"}
              {list ? ` for ${list.plan_year}` : ""}
            </h2>
            {list ? (
              <p
                className="text-muted-foreground mt-1 max-w-prose text-sm tabular-nums"
                data-testid="weight-summary"
              >
                Weights: {weightText(list.weights)}{" "}
                {weightLimitsText(list.weights)}
              </p>
            ) : null}
          </div>
          {empty ? null : addKpi}
        </div>
        {!list ? (
          <LoadError title="KPIs could not be loaded" />
        ) : list.kpis.length + items.length + checkIns.length > 0 ? (
          <PerformanceList
            kpis={list.kpis}
            feedback={items}
            checkIns={checkIns}
            viewerRef={me.person_ref}
          />
        ) : (
          <EmptyState title="No KPIs yet" scene="cascade" actions={addKpi}>
            {mine
              ? "Add a KPI, link it to a scorecard line or a team KPI, give it a weight and submit it to your line manager."
              : "Nothing has been drafted for this plan year."}
          </EmptyState>
        )}
      </section>

      {history ? <PastYears history={history} mine={mine} /> : null}

      {duties.length > 0 ? (
        <section
          aria-labelledby="duties-heading"
          className="glass rounded-2xl border px-5 pt-4 pb-2"
        >
          <h2 id="duties-heading" className="title-section mb-1">
            Your part in goal setting
          </h2>
          <ul className="divide-border divide-y">
            {duties.map((duty) => (
              <li key={duty.id}>
                <Link
                  href={duty.href}
                  className="group hover:bg-muted/50 focus-visible:ring-ring/50 -mx-2 flex min-h-14 items-center gap-3 rounded-md px-2 py-2.5 transition-colors outline-none focus-visible:ring-3"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-medium">{duty.title}</span>
                    <span className="text-muted-foreground text-sm">
                      {duty.detail}
                    </span>
                  </span>
                  <ChevronRight
                    aria-hidden
                    className="text-muted-foreground group-hover:text-brand size-4 shrink-0 transition-transform duration-150 ease-out group-hover:translate-x-0.5 motion-reduce:transition-none"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
