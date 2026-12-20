import { LoadError, NoAccess, PageHeader } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";

import { BackLink } from "../../kpis/back-link";
import { EntityTable, ManagerTable, MonthTable } from "./acceptance-tables";

/**
 * The monthly AI acceptance report (section 11; R-09; A-23 to A-26): how
 * often people accept, edit or reject each AI agent's drafts (one row per
 * agent that is built, plan R2-1B). The People
 * Committee sees the summary; the CPO, the Group CEO and HRBPs also see it
 * per manager (HRBPs for their own units).
 */
export default async function AcceptancePage() {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const api = await apiClient();
  const { data, response } = await api.GET("/api/v1/agents/acceptance", {
    params: { query: { months: 6 } },
  });
  if (response.status === 404) return <NoAccess />;

  return (
    <>
      <BackLink href="/oversight" label="Oversight" />
      <PageHeader
        title="AI acceptance"
        description="How often people use the AI agents' drafts as they are, edit them, or reject them. Shares are of the drafts with an outcome; the acceptance rate counts drafts used as they are or edited. A draft counts in the month it was made. Could not answer counts the times an agent was asked and could not give a draft that could be shown."
      />
      {!data ? (
        <LoadError title="The report could not be loaded" />
      ) : (
        <>
          <section aria-labelledby="months-heading" className="mb-10">
            <h2 id="months-heading" className="title-section mb-3">
              By month
            </h2>
            <MonthTable rows={data.months} />
          </section>

          {data.entities.length > 0 ? (
            <details className="border-border mb-10 border-t pt-6">
              <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 font-medium outline-none focus-visible:ring-3 md:min-h-9">
                By entity
              </summary>
              <div className="mt-3">
                <EntityTable rows={data.entities} />
              </div>
            </details>
          ) : null}

          {data.managers ? (
            <section
              aria-labelledby="managers-heading"
              className="border-border mb-10 border-t pt-6"
            >
              <h2 id="managers-heading" className="title-section">
                By manager
              </h2>
              <p className="text-muted-foreground mt-1 mb-3 max-w-prose text-sm">
                {data.scope === "unit_managers"
                  ? "Managers in the units you cover. "
                  : ""}
                A Goal Agent draft counts under the line manager of the person
                who drafted it.
              </p>
              <ManagerTable rows={data.managers} />
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
