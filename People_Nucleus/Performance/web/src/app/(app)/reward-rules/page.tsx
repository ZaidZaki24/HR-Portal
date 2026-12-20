import Link from "next/link";

import {
  EmptyState,
  LoadError,
  NoAccess,
  PageHeader,
} from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { canSee } from "@/lib/nav";
import { getSession } from "@/lib/session";

import { PlanYearTable } from "./plan-year-table";
import { StartPlanYear } from "./start-plan-year";

/**
 * Reward rules (plan R3-1A; F53; A-164): the plan years, each with its
 * status, approvals and pay gate. Rewards starts a year here; opening one
 * shows its rules. What each role sees is the backend's (A-155).
 */
export default async function RewardRulesPage() {
  const session = await getSession();
  if (
    session.state !== "signed-in" ||
    !canSee("reward-rules", session.me, session.devPeople !== null)
  ) {
    return <NoAccess />;
  }
  const api = await apiClient();
  const { data: list } = await api.GET("/api/v1/reward/plan-years");
  if (!list) {
    return <LoadError title="Reward rules could not be loaded" />;
  }
  const checks = session.me.roles.some((r) => r === "rewards" || r === "cpo");

  return (
    <>
      <PageHeader
        title="Reward rules"
        description="Each plan year's bonus and salary-review rules. Rewards sets them; the CPO approves the year; nothing about pay is calculated until ratings and results are locked."
        actions={
          checks ? (
            <Link
              href="/reward-rules/checks"
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-md px-1 text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 md:min-h-8"
            >
              Calculation checks
            </Link>
          ) : null
        }
      />
      {list.items.length > 0 ? (
        <PlanYearTable rows={list.items} />
      ) : (
        <EmptyState title="No plan years yet">
          Rewards starts a plan year and sets its rules.
        </EmptyState>
      )}
      {list.allowed_actions.includes("create") ? (
        <StartPlanYear years={list.items.map((row) => row.plan_year)} />
      ) : null}
    </>
  );
}
