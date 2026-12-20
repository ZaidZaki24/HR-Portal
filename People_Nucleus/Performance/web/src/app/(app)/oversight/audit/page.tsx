import { LoadError, NoAccess, PageHeader } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { formatDateTime } from "@/lib/format";
import { auditVerdict } from "@/lib/oversight";
import { getSession } from "@/lib/session";

import { BackLink } from "../../kpis/back-link";
import { AuditTable, RunCheckButton } from "./audit-table";

/**
 * The audit log's daily check (section 13: tamper-evident; A-27, A-28):
 * every entry is chained to the one before, and each night the whole chain
 * is walked. The CPO only.
 */
export default async function AuditPage() {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const api = await apiClient();
  const { data, response } = await api.GET("/api/v1/audit/checks", {
    params: { query: { limit: 60 } },
  });
  if (response.status === 404) return <NoAccess />;
  const latest = data?.latest;

  return (
    <>
      <BackLink href="/oversight" label="Oversight" />
      <PageHeader
        title="Audit log"
        description="Every change, approval and sensitive view is written to a chained log that cannot be edited. Each night at 04:00 the whole chain is checked, so a changed or removed entry is found."
      />
      {!data ? (
        <LoadError title="The checks could not be loaded" />
      ) : (
        <>
          <section aria-labelledby="latest-heading" className="mb-10">
            <h2 id="latest-heading" className="title-section">
              Latest check
            </h2>
            {latest ? (
              <p
                className={
                  latest.ok
                    ? "mt-1 text-sm"
                    : "text-destructive mt-1 text-sm font-medium"
                }
                data-testid="audit-latest"
              >
                {auditVerdict(latest)}, {formatDateTime(latest.finished_at)}.
                {latest.ok
                  ? ""
                  : " Tell the technology team; entries before it are still whole."}
              </p>
            ) : (
              <p className="text-muted-foreground mt-1 text-sm">
                No check has run yet.
              </p>
            )}
            {session.devPeople !== null ? <RunCheckButton /> : null}
          </section>
          {data.runs.length > 0 ? (
            <section
              aria-labelledby="runs-heading"
              className="border-border border-t pt-6"
            >
              <h2 id="runs-heading" className="title-section mb-3">
                Recent checks
              </h2>
              <AuditTable rows={data.runs} />
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
