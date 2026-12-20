import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { NoAccess, PageHeader } from "@/components/states";
import { apiClient, found } from "@/lib/api/server";
import { formatDateTime } from "@/lib/format";
import { canSee } from "@/lib/nav";
import { SPECS, type RuleKind } from "@/lib/reward-rules";
import { getSession } from "@/lib/session";

import { StatusLabel } from "../status-label";
import { Approvals } from "./approvals";
import { PayGate } from "./pay-gate";
import { ReleaseDates } from "./release-dates";
import { RuleSection } from "./rule-section";
import { RuleSheet } from "./rule-sheet";
import { YearActions } from "./year-actions";

/**
 * One plan year (plan R3-1A; F53, F57): its status and what still stands in
 * the way of the CPO's approval, the three approvals (R-03), the pay gate,
 * and each rule the caller may read (A-155), as set, with its versions. The
 * open rule is in the URL (?open=), so its history is read here with the
 * year and both refresh together after a change.
 */
export default async function PlanYearPage(
  props: PageProps<"/reward-rules/[year]">,
) {
  const session = await getSession();
  if (
    session.state !== "signed-in" ||
    !canSee("reward-rules", session.me, session.devPeople !== null)
  ) {
    return <NoAccess />;
  }
  const { year: yearParam } = await props.params;
  const { open } = await props.searchParams;
  const year = Number(yearParam);
  const api = await apiClient();
  const py = found(
    await api.GET("/api/v1/reward/plan-years/{year}", {
      params: { path: { year } },
    }),
  );
  const openKind = py.rules.find((rule) => rule.kind === open)?.kind ?? null;
  const history = openKind
    ? ((
        await api.GET(
          "/api/v1/reward/plan-years/{year}/rules/{kind}/versions",
          {
            params: { path: { year, kind: openKind as RuleKind } },
          },
        )
      ).data ?? [])
    : [];
  const openRule = py.rules.find((rule) => rule.kind === openKind) ?? null;
  const { data: dates } = await api.GET(
    "/api/v1/pay/release-dates/{plan_year}",
    {
      params: { path: { plan_year: year } },
    },
  );

  return (
    <>
      <Link
        href="/reward-rules"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Reward rules
      </Link>
      <PageHeader title={`Plan year ${py.plan_year}`} />
      <p className="text-muted-foreground -mt-2 mb-6 flex flex-wrap items-center gap-2 text-sm">
        <StatusLabel status={py.status} />
        {py.approved_by && py.approved_at ? (
          <span>
            Approved by <span dir="auto">{py.approved_by.display_name}</span> on{" "}
            <span className="tabular-nums">
              {formatDateTime(py.approved_at)}
            </span>
          </span>
        ) : (
          <span>
            Started by <span dir="auto">{py.created_by.display_name}</span>
          </span>
        )}
      </p>

      <YearActions planYear={py} />

      {py.approvals ? <Approvals planYear={py} /> : null}

      <PayGate gate={py.gate} />

      {dates ? <ReleaseDates dates={dates} /> : null}

      <section aria-labelledby="rules-heading" className="mt-10">
        <h2 id="rules-heading" className="title-section mb-4">
          Rules
        </h2>
        <div className="flex flex-col gap-6">
          {py.rules.map((rule) =>
            SPECS[rule.kind] ? (
              <RuleSection key={rule.kind} year={py.plan_year} rule={rule} />
            ) : null,
          )}
        </div>
      </section>

      <RuleSheet year={py.plan_year} rule={openRule} history={history} />
    </>
  );
}
