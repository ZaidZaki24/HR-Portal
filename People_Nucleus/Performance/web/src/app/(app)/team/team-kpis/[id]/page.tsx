import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { apiClient, found } from "@/lib/api/server";
import { getSession } from "@/lib/session";
import { kpiTypeLabel, scopeText } from "@/lib/team-kpis";

import { GivenList, GivePanel } from "./give-panel";

/**
 * One team KPI: what it is, who has it, and, for its creator, giving it to
 * more people in one action (R-01, DM-04).
 */
export default async function TeamKpiPage(
  props: PageProps<"/team/team-kpis/[id]">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;
  const api = await apiClient();
  const team = found(
    await api.GET("/api/v1/perf/team-kpis/{team_kpi_id}", {
      params: { path: { team_kpi_id: id } },
    }),
  );
  const mayGive = team.allowed_actions.includes("give");
  const candidates = mayGive
    ? ((
        await api.GET("/api/v1/perf/team-kpis/{team_kpi_id}/candidates", {
          params: { path: { team_kpi_id: id } },
        })
      ).data ?? [])
    : [];
  const c = team.content;
  const facts: [string, string | null | undefined][] = [
    ["Kind", kpiTypeLabel(c.kpi_type)],
    ["Supports", team.parent_path.join(" › ")],
    ["For", scopeText(team)],
    ["From", team.owner.display_name],
    ["Unit", c.unit],
    ["Baseline", c.baseline],
    ["Threshold", c.threshold],
    ["Target", c.target],
    ["Stretch", c.stretch],
    ["Due date", c.due_date],
    ["Evidence", c.evidence_source],
  ];

  return (
    <>
      <Link
        href="/team"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Team
      </Link>
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight" dir="auto">
          {c.name}
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Team KPI for {team.plan_year}.{" "}
          <Link
            href={`/cascade/team_kpi/${team.id}`}
            className="text-foreground underline underline-offset-4"
          >
            Where it fits in the cascade
          </Link>
        </p>
      </header>

      <dl className="mb-10 grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums" dir="auto">
                {value}
              </dd>
            </div>
          ))}
      </dl>

      {mayGive ? (
        <GivePanel teamKpiId={team.id} candidates={candidates} />
      ) : null}

      <GivenList given={team.given} />
    </>
  );
}
