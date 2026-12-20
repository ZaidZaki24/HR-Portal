import { formatDateTime, formatDay, formatPercent } from "@/lib/format";
import {
  KPI_LEVEL_LABELS,
  OUTCOME_LABELS,
  disputeStatusLabel,
  kpiStatusLabel,
  scoreText,
  type Assessment,
  type Dispute,
  type Handover,
  type Leave,
  type RatingVersion,
  type WhatScore,
} from "@/lib/ratings";
import { kpiTypeLabel } from "@/lib/team-kpis";

import { KpiLevelForm, WithdrawLeaveForm } from "./rating-forms";

/**
 * The read-only parts of a rating (plan R3-2A), shared by My rating and a
 * person's rating: each shows what the API sent, in words, and nothing the
 * API left out. Every number is the backend's, as sent.
 */

export const PANEL = "glass flex flex-col gap-5 rounded-[14px] p-5";

export function Fact({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

/** The rating's versions, newest first: who changed it, at which step, why. */
export function VersionList({ versions }: { versions: RatingVersion[] }) {
  if (versions.length === 0) {
    return <p className="text-muted-foreground text-sm">No rating yet.</p>;
  }
  return (
    <ol className="flex flex-col gap-3 text-sm" aria-label="Versions">
      {versions.map((v) => (
        <li
          key={v.version_no}
          className="border-border flex flex-col gap-0.5 border-l-2 pl-3"
        >
          <span>
            <span className="font-semibold">{v.code}</span>
            <span className="text-muted-foreground">
              {" "}
              · version {v.version_no} · {v.step_words}
              {v.reason_code_words ? ` · ${v.reason_code_words}` : null}
            </span>
          </span>
          <span className="text-muted-foreground text-xs">
            <span dir="auto">{v.changed_by.display_name}</span>,{" "}
            <span className="tabular-nums">{formatDateTime(v.changed_at)}</span>
            {v.what_score ? (
              <span className="tabular-nums">
                {" "}
                · what score {formatPercent(v.what_score)}
              </span>
            ) : null}
          </span>
          <span className="break-words whitespace-pre-line" dir="auto">
            {v.reason}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * The "what" score from the person's KPIs (A-190): each KPI's credit and
 * what it was read from, worked out by the backend. A qualitative KPI waits
 * for its manager's level, set here by whoever the API lets.
 */
export function WhatTable({
  what,
  year,
  personRef,
}: {
  what: WhatScore;
  year: number;
  personRef?: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        <span className="font-semibold tabular-nums">
          {scoreText(what.score)}
        </span>
        {what.weight_total && what.kpis.length ? (
          <span className="text-muted-foreground">
            {" "}
            · weights total {formatPercent(what.weight_total)}
          </span>
        ) : null}
        {what.curve_version ? (
          <span className="text-muted-foreground">
            {" "}
            · payout curve version {what.curve_version}
          </span>
        ) : null}
      </p>
      {what.note ? (
        <p className="text-muted-foreground text-sm">{what.note}</p>
      ) : null}
      {what.kpis.length === 0 ? null : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <caption className="sr-only">
              The KPIs behind the what score
            </caption>
            <thead className="text-muted-foreground text-left text-xs">
              <tr className="border-border border-b">
                <th scope="col" className="py-2 pr-3 font-medium">
                  KPI
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Weight
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  State
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Credit
                </th>
                <th scope="col" className="py-2 font-medium">
                  Read from
                </th>
              </tr>
            </thead>
            <tbody>
              {what.kpis.map((kpi) => (
                <tr
                  key={kpi.kpi_id}
                  className="border-border border-b align-top last:border-0"
                >
                  <td className="py-2 pr-3">
                    <span className="block break-words" dir="auto">
                      {kpi.name}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {kpiTypeLabel(kpi.kpi_type)}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatPercent(kpi.weight)}
                  </td>
                  <td className="py-2 pr-3">{kpiStatusLabel(kpi)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatPercent(kpi.credit)}
                  </td>
                  <td className="py-2">
                    <span className="block break-words" dir="auto">
                      {kpi.basis ??
                        (kpi.level ? KPI_LEVEL_LABELS[kpi.level] : "")}
                    </span>
                    {kpi.level_reason ? (
                      <span
                        className="text-muted-foreground block text-xs break-words"
                        dir="auto"
                      >
                        {kpi.level_reason}
                      </span>
                    ) : null}
                    {kpi.can_level && personRef ? (
                      <details className="mt-1">
                        <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-8">
                          {kpi.level ? "Change the level" : "Set the level"}
                        </summary>
                        <div className="mt-2">
                          <KpiLevelForm
                            year={year}
                            personRef={personRef}
                            kpiId={kpi.kpi_id}
                            kpiName={kpi.name}
                          />
                        </div>
                      </details>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** A saved "how": each criterion's level and comment (A-191). */
export function AssessmentView({
  title,
  assessment,
}: {
  title: string;
  assessment: Assessment;
}) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-muted-foreground text-xs">
        <span dir="auto">{assessment.author.display_name}</span>,{" "}
        <span className="tabular-nums">
          {formatDateTime(assessment.saved_at)}
        </span>
      </p>
      <dl className="flex flex-col gap-2 text-sm">
        {assessment.answers.map((a) => (
          <div key={a.criterion}>
            <dt>
              <span dir="auto">{a.criterion_name}</span>:{" "}
              <span className="font-medium">{a.level_name}</span>
            </dt>
            <dd
              className="text-muted-foreground break-words whitespace-pre-line"
              dir="auto"
            >
              {a.comment}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A dispute's path so far (A-197, A-321): raised, the panel, the
 * manager's statement, the outcome. The manager's view holds only the state
 * and their own statement: the API leaves the rest out. */
export function DisputeFacts({ dispute }: { dispute: Dispute }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <Fact label="State">{disputeStatusLabel(dispute)}</Fact>
      <Fact label="Raised">
        <span className="tabular-nums">
          {formatDateTime(dispute.raised_at)}
        </span>
      </Fact>
      {dispute.is_open ? (
        <Fact label="Outcome due by">
          <span className="tabular-nums">{formatDay(dispute.outcome_by)}</span>
        </Fact>
      ) : null}
      {dispute.decided_by_group_ceo ? (
        <Fact label="Decided by">The Group CEO</Fact>
      ) : null}
      {dispute.reason ? (
        <Fact label="Why" wide>
          <span className="whitespace-pre-line" dir="auto">
            {dispute.reason}
          </span>
        </Fact>
      ) : null}
      {dispute.panel_hrbp && dispute.panel_leader ? (
        <Fact label="Panel" wide>
          <span dir="auto">{dispute.panel_hrbp.display_name}</span> (HRBP) and{" "}
          <span dir="auto">{dispute.panel_leader.display_name}</span>
          {dispute.panel_appointed_at ? (
            <span className="text-muted-foreground block text-xs">
              Appointed
              {dispute.panel_appointed_by ? (
                <>
                  {" "}
                  by{" "}
                  <span dir="auto">
                    {dispute.panel_appointed_by.display_name}
                  </span>
                </>
              ) : null}
              ,{" "}
              <span className="tabular-nums">
                {formatDateTime(dispute.panel_appointed_at)}
              </span>
            </span>
          ) : null}
        </Fact>
      ) : null}
      {dispute.statement ? (
        <Fact label="The manager's statement" wide>
          <span className="whitespace-pre-line" dir="auto">
            {dispute.statement}
          </span>
          {dispute.statement_by && dispute.statement_at ? (
            <span className="text-muted-foreground block text-xs">
              <span dir="auto">{dispute.statement_by.display_name}</span>,{" "}
              <span className="tabular-nums">
                {formatDateTime(dispute.statement_at)}
              </span>
            </span>
          ) : null}
        </Fact>
      ) : null}
      {dispute.decided_at && dispute.outcome ? (
        <Fact label="The HRBP's decision" wide>
          {OUTCOME_LABELS[dispute.outcome]}:{" "}
          <span className="whitespace-pre-line" dir="auto">
            {dispute.decision_reason}
          </span>
          <span className="text-muted-foreground block text-xs">
            Recorded by{" "}
            <span dir="auto">{dispute.decided_by?.display_name}</span>
            {dispute.skip_level ? (
              <>
                {" "}
                with <span dir="auto">{dispute.skip_level.display_name}</span>
              </>
            ) : null}
            ,{" "}
            <span className="tabular-nums">
              {formatDateTime(dispute.decided_at)}
            </span>
          </span>
        </Fact>
      ) : null}
      {dispute.escalated_at && dispute.escalation_reason ? (
        <Fact label="Taken to the CPO" wide>
          <span className="whitespace-pre-line" dir="auto">
            {dispute.escalation_reason}
          </span>
          <span className="text-muted-foreground block text-xs tabular-nums">
            {formatDateTime(dispute.escalated_at)}
          </span>
        </Fact>
      ) : null}
      {dispute.final_at && dispute.final_outcome ? (
        <Fact label="Outcome" wide>
          {OUTCOME_LABELS[dispute.final_outcome]}
          {dispute.final_reason ? (
            <>
              :{" "}
              <span className="whitespace-pre-line" dir="auto">
                {dispute.final_reason}
              </span>
            </>
          ) : null}
          <span className="text-muted-foreground block text-xs">
            {dispute.final_by ? (
              <>
                <span dir="auto">{dispute.final_by.display_name}</span>,{" "}
              </>
            ) : null}
            <span className="tabular-nums">
              {formatDateTime(dispute.final_at)}
            </span>
            . Final.
          </span>
        </Fact>
      ) : null}
    </dl>
  );
}

/** Hand-over notes from a former manager, read as the rating is (A-198). */
export function HandoverList({ handovers }: { handovers: Handover[] }) {
  return (
    <ul className="flex flex-col gap-3 text-sm">
      {handovers.map((h) => (
        <li key={h.id} className="flex flex-col gap-0.5">
          <span className="text-muted-foreground text-xs">
            From <span dir="auto">{h.writer.display_name}</span>
            {h.written_at ? (
              <>
                ,{" "}
                <span className="tabular-nums">
                  {formatDateTime(h.written_at)}
                </span>
              </>
            ) : null}
          </span>
          <span className="break-words whitespace-pre-line" dir="auto">
            {h.note ?? "Not written yet."}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Long leave recorded for the year (A-199); its rule waits for Legal. */
export function LeaveList({ leave }: { leave: Leave[] }) {
  return (
    <ul className="flex flex-col gap-3 text-sm">
      {leave.map((row) => (
        <li key={row.id} className="flex flex-col gap-1">
          <span>
            <span className="font-medium">{row.kind_words}</span>
            <span className="tabular-nums">
              {", "}
              {formatDay(row.starts_on)} to {formatDay(row.ends_on)}
            </span>
            {row.withdrawn ? (
              <span className="text-muted-foreground"> · withdrawn</span>
            ) : null}
          </span>
          {row.note ? (
            <span className="break-words whitespace-pre-line" dir="auto">
              {row.note}
            </span>
          ) : null}
          <span className="text-muted-foreground text-xs">
            Recorded by <span dir="auto">{row.recorded_by.display_name}</span>,{" "}
            <span className="tabular-nums">
              {formatDateTime(row.recorded_at)}
            </span>
            {row.withdraw_reason ? (
              <>
                {" "}
                · withdrawn: <span dir="auto">{row.withdraw_reason}</span>
              </>
            ) : null}
          </span>
          {row.can_withdraw && !row.withdrawn ? (
            <details>
              <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-8">
                Withdraw it
              </summary>
              <div className="mt-2">
                <WithdrawLeaveForm leaveId={row.id} />
              </div>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
