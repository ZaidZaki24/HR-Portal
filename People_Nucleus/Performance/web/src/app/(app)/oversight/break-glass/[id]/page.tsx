import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { apiClient, found } from "@/lib/api/server";
import { opensText, stateLabel, type GrantDetail } from "@/lib/break-glass";
import { formatDateTime, formatDay } from "@/lib/format";
import { getSession } from "@/lib/session";

import { BackLink } from "../../../kpis/back-link";
import { ApproveForm, DeclineForm, EndForm } from "./grant-actions";
import { ReadsTable } from "./reads-table";

const SECTION = "border-border mb-10 border-t pt-6";

/** The request's facts, as label and value; empty values are left out. */
function facts(grant: GrantDetail): [string, string][] {
  const rows: [string, string | null | undefined][] = [
    ["Person", grant.subject.display_name],
    ["Unit", grant.subject_unit_name],
    // A-185: what the grant opens.
    ["Opens", opensText(grant.opens)],
    [
      "Asked by",
      `${grant.requester.display_name}, ${formatDateTime(grant.created_at)}`,
    ],
    ["Reason", grant.reason],
    ["Asked until", formatDay(grant.requested_until)],
    [
      grant.state === "declined" ? "Declined by" : "Approved by",
      grant.decided_by && grant.decided_at
        ? `${grant.decided_by.display_name}, ${formatDateTime(grant.decided_at)}`
        : null,
    ],
    [grant.state === "declined" ? "Why" : "Note", grant.decision_reason],
    [
      "Access until",
      grant.ends_on ? `End of ${formatDay(grant.ends_on)}` : null,
    ],
    [
      "Ended by",
      grant.ended_by && grant.ended_at
        ? `${grant.ended_by.display_name}, ${formatDateTime(grant.ended_at)}`
        : null,
    ],
    ["Why it ended", grant.end_reason],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/**
 * One break-glass request (A-22): its facts, what this person may do next
 * (`allowed_actions`), and for the CPO every view made under it.
 */
export default async function BreakGlassGrantPage(
  props: PageProps<"/oversight/break-glass/[id]">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;
  const api = await apiClient();
  const grant = found(
    await api.GET("/api/v1/break-glass/{grant_id}", {
      params: { path: { grant_id: id } },
    }),
  );
  const can = (action: string) => grant.allowed_actions.includes(action);

  return (
    <>
      <BackLink href="/oversight/break-glass" label="Break-glass access" />
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight" dir="auto">
          Access to {grant.subject.display_name}&apos;s {opensText(grant.opens)}
        </h1>
        <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span
            className="border-border text-foreground rounded-full border px-2 py-0.5 text-xs font-medium"
            data-testid="grant-state"
          >
            {stateLabel(grant.state)}
          </span>
          <span>Break-glass request</span>
        </p>
      </header>

      <dl className="mb-10 grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {facts(grant).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd
              className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-line tabular-nums"
              dir="auto"
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {can("open_goals") || can("open_pay") ? (
        <p className="-mt-4 mb-10 flex flex-wrap gap-3">
          {can("open_goals") ? (
            <Link
              href={`/?owner=${encodeURIComponent(grant.subject.person_ref)}`}
              className={buttonVariants({ className: "h-11 px-4 md:h-9" })}
            >
              Open their goals
              <ArrowRight aria-hidden />
            </Link>
          ) : null}
          {can("open_pay") ? (
            <Link
              href={`/pay?tab=people&person=${encodeURIComponent(grant.subject.person_ref)}`}
              className={buttonVariants({ className: "h-11 px-4 md:h-9" })}
            >
              Open their pay
              <ArrowRight aria-hidden />
            </Link>
          ) : null}
        </p>
      ) : null}

      {can("approve") ? (
        <section aria-labelledby="answer-heading" className={SECTION}>
          <h2 id="answer-heading" className="title-section">
            Approve or decline
          </h2>
          <p className="text-muted-foreground mt-1 mb-4 max-w-prose text-sm">
            Approving gives {grant.requester.display_name} read-only access to
            this person&apos;s {opensText(grant.opens)} until the end of the day
            you choose. The person is not told.
          </p>
          <div className="grid max-w-3xl gap-8 md:grid-cols-2">
            <ApproveForm
              grantId={grant.id}
              requestedUntil={grant.requested_until}
            />
            <DeclineForm grantId={grant.id} />
          </div>
        </section>
      ) : null}

      {can("end") ? (
        <section aria-labelledby="end-heading" className={SECTION}>
          <h2 id="end-heading" className="title-section">
            End access now
          </h2>
          <EndForm grantId={grant.id} />
        </section>
      ) : null}

      {grant.reads ? (
        <section aria-labelledby="reads-heading" className={SECTION}>
          <h2 id="reads-heading" className="title-section">
            Views under this access
          </h2>
          <ReadsTable rows={grant.reads} />
        </section>
      ) : null}
    </>
  );
}
