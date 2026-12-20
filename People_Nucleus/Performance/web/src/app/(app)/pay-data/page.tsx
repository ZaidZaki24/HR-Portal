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

import { LoadBenchmark, LoadCommission } from "./pay-data-forms";
import { BenchmarkTable, CommissionTable } from "./versions-table";

/**
 * Pay data (plan R3-1C; A-172): the market benchmark and the sales-commission
 * population that the salary review and the bonus will read, each loaded by
 * Rewards and approved by a second Rewards person. Rewards, the CPO and the
 * Group CEO see it (A-168); the backend decides, this page shows what it
 * returns. The commission lists' plan year is in the URL (?year=).
 */
export default async function PayDataPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { year } = await props.searchParams;
  const planYear = Number(Array.isArray(year) ? year[0] : year) || undefined;
  const api = await apiClient();
  const [benchmarks, commission] = await Promise.all([
    api.GET("/api/v1/pay-data/benchmarks"),
    api.GET("/api/v1/pay-data/commission", {
      params: { query: { plan_year: planYear } },
    }),
  ]);
  if (
    benchmarks.response.status === 403 ||
    commission.response.status === 403
  ) {
    return <NoAccess />;
  }

  return (
    <>
      <PageHeader
        title="Pay data"
        description="The reference files pay is worked out from. Each counts once a second Rewards person approves it."
      />

      <section
        aria-labelledby="benchmark-heading"
        className="flex flex-col gap-4"
      >
        <h2 id="benchmark-heading" className="title-section">
          Market benchmark
        </h2>
        {!benchmarks.data ? (
          <LoadError title="The benchmark could not be loaded" />
        ) : benchmarks.data.versions.length === 0 ? (
          <EmptyState title="No benchmark yet" scene="inbox">
            {benchmarks.data.can_load
              ? "Load the survey file below. A second Rewards person approves it."
              : "Rewards loads the market survey here."}
          </EmptyState>
        ) : (
          <BenchmarkTable
            rows={benchmarks.data.versions}
            maxAgeMonths={benchmarks.data.max_age_months}
            limitYear={benchmarks.data.max_age_plan_year}
          />
        )}
        {benchmarks.data?.can_load ? <LoadBenchmark /> : null}
      </section>

      <section
        aria-labelledby="commission-heading"
        className="mt-12 flex flex-col gap-4"
      >
        <h2 id="commission-heading" className="title-section">
          Sales-commission population
        </h2>
        {!commission.data ? (
          <LoadError title="The commission lists could not be loaded" />
        ) : (
          <>
            <YearSwitch year={commission.data.plan_year} />
            {commission.data.lists.length === 0 ? (
              <EmptyState
                title={`No commission list for ${commission.data.plan_year}`}
                scene="inbox"
              >
                People on a monthly sales-commission plan are left out of the
                bonus. Rewards loads each quarter&apos;s full list.
              </EmptyState>
            ) : (
              <CommissionTable rows={commission.data.lists} />
            )}
            {commission.data.can_load ? (
              <LoadCommission planYear={commission.data.plan_year} />
            ) : null}
          </>
        )}
      </section>
    </>
  );
}

function YearSwitch({ year }: { year: number }) {
  const link =
    "text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm outline-none focus-visible:ring-3 md:min-h-8";
  return (
    <nav aria-label="Plan year" className="flex items-center gap-1">
      <Link href={`/pay-data?year=${year - 1}`} className={link}>
        <ChevronLeft aria-hidden className="size-4" />
        {year - 1}
      </Link>
      <span
        aria-current="page"
        className="bg-brand-tint text-brand-strong rounded-full px-2.5 py-1 text-sm font-medium tabular-nums"
      >
        Plan year {year}
      </span>
      <Link href={`/pay-data?year=${year + 1}`} className={link}>
        {year + 1}
        <ChevronRight aria-hidden className="size-4" />
      </Link>
    </nav>
  );
}
