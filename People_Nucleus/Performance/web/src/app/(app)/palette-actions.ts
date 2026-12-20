"use server";

import { apiClient } from "@/lib/api/server";
import { stateText } from "@/lib/kpis";
import type { PaletteEntry } from "@/lib/palette";

/**
 * What the command palette fetches when it opens (A-79): the person's own
 * KPIs, and colleagues by name. Both are the backend's answers for this
 * person; nothing here widens what they may open.
 */
export async function paletteKpis(): Promise<PaletteEntry[]> {
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/perf/kpis", {
    params: { query: {} },
  });
  return (data?.kpis ?? []).map((kpi) => ({
    id: `kpi-${kpi.id}`,
    group: "Your KPIs",
    label: kpi.current.content.name,
    hint: `${stateText(kpi)} · ${kpi.plan_year}`,
    href: `/kpis/${kpi.id}`,
  }));
}

export async function palettePeople(query: string): Promise<PaletteEntry[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/perf/feedback/people", {
    params: { query: { q } },
  });
  return (data ?? []).map((person) => ({
    id: `person-${person.person_ref}`,
    group: "People",
    label: person.display_name,
    hint: person.unit_name
      ? `Give feedback · ${person.unit_name}`
      : "Give feedback",
    href: `/feedback/new?about=${encodeURIComponent(person.person_ref)}`,
    keywords: person.display_name,
  }));
}
