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

import { TimesTable } from "./times-table";

/**
 * The 3-minute measure (plain BRD section 5; plan 3A): how long entering and
 * agreeing a KPI take, month by month. CPO only, and nobody's name: it
 * measures the product, not people (owner, 9 Oct 2026).
 */
export default async function EntryTimesPage() {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const api = await apiClient();
  const { data, response } = await api.GET("/api/v1/perf/entry-times", {
    params: { query: { months: 12 } },
  });
  if (response.status === 404) return <NoAccess />;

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
        title="Time to enter a KPI"
        description="The target is under three minutes. Entering: from opening Add a KPI to submitting it. Agreeing: from a manager opening a submitted KPI to agreeing it. Medians per month; nobody's name is kept."
      />
      {!data ? (
        <LoadError title="The times could not be loaded" />
      ) : data.months.length === 0 ? (
        <EmptyState title="Nothing timed yet" scene="inbox">
          Times appear once people submit and agree KPIs.
        </EmptyState>
      ) : (
        <TimesTable data={data} />
      )}
    </>
  );
}
