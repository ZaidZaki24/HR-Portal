import "server-only";

import { apiClient } from "@/lib/api/server";

type Leader = { manager_ref: string | null; leads_units?: string[] };

/**
 * Whether this person's goals are a scorecard rather than KPIs: the CEO's
 * are the JazzWorld scorecard (owner, 20 Oct 2026, A-107) and a unit CXO's
 * their unit scorecard (owner, 21 Oct 2026, A-116).
 */
export function goalsAreScorecard(me: Leader): boolean {
  return me.manager_ref === null || (me.leads_units ?? []).length > 0;
}

/**
 * Where such a person keeps their goals, so their own "My performance" and
 * "Add a KPI" open it: the scorecard's page when it exists for the plan
 * year, otherwise the Scorecards screen for that year, where it is started.
 */
export async function topGoalsHref(
  planYear: number | undefined,
  me: Leader,
): Promise<string> {
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/scorecards", {
    params: { query: { plan_year: planYear } },
  });
  const own = ownScorecard(data?.scorecards ?? [], me);
  if (own) return `/scorecards/${own.id}`;
  return `/scorecards?year=${data?.plan_year ?? planYear ?? ""}`;
}

/** Of the year's scorecards, the one that is this person's goals, if any. */
export function ownScorecard<
  Card extends { type: string; owner_unit_ref?: string | null },
>(cards: Card[], me: Leader): Card | undefined {
  if (me.manager_ref === null) return cards.find((card) => card.type === "JW");
  const units = me.leads_units ?? [];
  return cards.find(
    (card) => !!card.owner_unit_ref && units.includes(card.owner_unit_ref),
  );
}
