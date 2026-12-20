import { NoAccess, PageHeader } from "@/components/states";
import { apiClient, found } from "@/lib/api/server";
import { parentGroups, weightLimitsText, weightText } from "@/lib/kpis";
import { getSession } from "@/lib/session";

import { BackLink } from "../../back-link";
import { KpiForm } from "../../kpi-form";

const PAGES = {
  edit: {
    action: "edit",
    title: "Edit KPI",
    description: "Save it as a draft, or submit it to your line manager.",
  },
  agree: {
    action: "agree",
    title: "Edit and agree",
    description:
      "Your edit is kept as a new version and agreed in one step. The version sent to you is kept too.",
  },
  change: {
    action: "propose_change",
    title: "Propose a mid-year change",
    description:
      "The agreed version stays in force until the line manager agrees the new one. Both are kept.",
  },
} as const;

/**
 * The KPI form on an existing KPI: the owner's draft, the line manager's edit
 * before agreeing, or a mid-year change. `?as=` says which; the backend's
 * `allowed_actions` decides whether this person may.
 */
export default async function EditKpiPage(props: PageProps<"/kpis/[id]/edit">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;
  const { as } = await props.searchParams;
  const wanted = Array.isArray(as) ? as[0] : as;
  const kind = wanted === "agree" || wanted === "change" ? wanted : "edit";
  const page = PAGES[kind];

  const api = await apiClient();
  const kpi = found(
    await api.GET("/api/v1/perf/kpis/{kpi_id}", {
      params: { path: { kpi_id: id } },
    }),
  );
  const allowed =
    kind === "agree"
      ? kpi.allowed_actions.some((a) => a === "agree" || a === "agree_change")
      : kpi.allowed_actions.includes(page.action);
  if (!allowed) return <NoAccess />;

  const [{ data: weights }, { data: parents }] = await Promise.all([
    api.GET("/api/v1/perf/weights", {
      params: {
        query: { owner: kpi.owner.person_ref, plan_year: kpi.plan_year },
      },
    }),
    api.GET("/api/v1/perf/parents", {
      params: { query: { plan_year: kpi.plan_year } },
    }),
  ]);

  return (
    <>
      <BackLink href={`/kpis/${kpi.id}`} label="Back to the KPI" />
      <PageHeader title={page.title} description={page.description} />
      <KpiForm
        mode={{ kind, id: kpi.id }}
        groups={parentGroups(parents?.parents ?? [])}
        weights={
          weights
            ? `${weightText(weights)} ${weightLimitsText(weights)}`
            : "The limits in force apply."
        }
        version={kpi.current}
        label={page.title}
      />
    </>
  );
}
