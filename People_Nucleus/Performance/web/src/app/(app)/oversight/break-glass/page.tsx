import { Plus } from "lucide-react";
import Link from "next/link";

import {
  EmptyState,
  LoadError,
  NoAccess,
  PageHeader,
} from "@/components/states";
import { buttonVariants } from "@/components/ui/button";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";

import { BackLink } from "../../kpis/back-link";
import { GrantsTable } from "./grants-table";

/**
 * Break-glass access (section 12; R-08; A-19 to A-22): one's own requests,
 * or every request for the CPO, waiting ones first.
 */
export default async function BreakGlassPage() {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/break-glass");
  const cpo = session.me.roles.includes("cpo");
  if (data && !data.can_request && !cpo && data.grants.length === 0) {
    return <NoAccess />;
  }

  return (
    <>
      <BackLink href="/oversight" label="Oversight" />
      <PageHeader
        title="Break-glass access"
        description="Time-limited access to one person's goals for an investigation. The CPO approves each request; every view is logged, and the person is not told."
      />
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="title-section">
          {cpo ? "All requests" : "Your requests"}
        </h2>
        {data?.can_request ? (
          <Link
            href="/oversight/break-glass/new"
            className={buttonVariants({ className: "h-11 md:h-9" })}
          >
            <Plus aria-hidden />
            Request access
          </Link>
        ) : null}
      </div>
      {!data ? (
        <LoadError title="Requests could not be loaded" />
      ) : data.grants.length === 0 ? (
        <EmptyState title="No requests yet" scene="inbox">
          {data.can_request
            ? "Ask for access when an investigation needs to see someone's goals."
            : "Requests from HRBPs and Compliance show here for you to approve."}
        </EmptyState>
      ) : (
        <GrantsTable rows={data.grants} showRequester={cpo} />
      )}
    </>
  );
}
