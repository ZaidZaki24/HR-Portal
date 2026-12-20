import {
  differenceText,
  partsText,
  runLabel,
  salariesText,
  stepDays,
  stepText,
  tierLabel,
  totalsText,
  type BonusApproval,
  type BonusLetter,
  type BonusStep as Step,
} from "@/lib/bonus";
import { formatDateTime, formatDayOf, formatMoney } from "@/lib/format";

import {
  AcknowledgeLetterForm,
  BonusStep,
  DecisionForm,
  RecoveryForm,
} from "./bonus-forms";

/**
 * Plan R3-3C (plain BRD section 9; Developer BRD 6.9, STI-10, STI-11 and
 * UX-10 *; A-247 to A-249): the People Committee's approval, restatements,
 * the CPO's decisions on overpaid amounts, and the person's bonus letter.
 * Every figure, total and difference is the API's; which parts show is the
 * API's answer (`can_*`, and what it returns at all).
 */

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";

/** How a bonus was worked out, segment by segment, in the engine's figures. */
export function StepsList({ steps }: { steps: Step[] }) {
  return (
    <ol
      className="border-border divide-border divide-y border-y text-sm"
      data-testid="bonus-steps"
    >
      {steps.map((step) => (
        <li
          key={step.starts_on}
          className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:justify-between sm:gap-6"
        >
          <span className="flex flex-col gap-0.5">
            <span className="tabular-nums">{stepDays(step)}</span>
            <span className="text-muted-foreground">
              {tierLabel(step.tier_code)}: {stepText(step)}
            </span>
            {step.parts.length ? (
              <span className="text-muted-foreground">{partsText(step)}</span>
            ) : null}
          </span>
          <span className="font-medium whitespace-nowrap tabular-nums">
            {salariesText(step.salaries)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The person's own letter: the figure, the fixed wording, how it was worked out. */
export function LetterPanel({ letter }: { letter: BonusLetter }) {
  const year = letter.plan_year;
  const amount =
    letter.payout_minor !== null && letter.currency
      ? formatMoney(letter.payout_minor, letter.currency)
      : "None";
  const restated = letter.kind === "restatement";
  const before =
    letter.previous_minor !== null && letter.currency
      ? formatMoney(letter.previous_minor, letter.currency)
      : "none";
  return (
    <section
      aria-labelledby="bonus-letter-heading"
      className={PANEL}
      data-testid="bonus-letter"
    >
      <div className="flex flex-col gap-1">
        <h2 id="bonus-letter-heading" className="title-section">
          {restated
            ? `Your ${year} bonus, restated`
            : `Your ${year} bonus letter`}
        </h2>
        <p className="text-muted-foreground text-sm tabular-nums">
          Approved by the People Committee on {formatDayOf(letter.approved_at)}.
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <div className="col-span-2">
          <dt className="text-muted-foreground">Bonus</dt>
          <dd className="text-2xl font-semibold tabular-nums">{amount}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Monthly salaries</dt>
          <dd className="tabular-nums">{letter.salaries ?? "None"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Rating</dt>
          <dd className="font-mono">{letter.rating ?? "None"}</dd>
        </div>
        {restated ? (
          <>
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-muted-foreground">Before</dt>
              <dd className="tabular-nums">{before}</dd>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-muted-foreground">Difference</dt>
              <dd className="font-medium tabular-nums">
                {differenceText(letter.difference_minor, letter.currency)}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      <p className="max-w-[65ch] text-sm" dir="auto">
        {restated
          ? `Dear ${letter.person.display_name}, your ${year} bonus has been restated after a change to a scorecard result or a rating. It was ${before}; it is now ${amount}.`
          : `Dear ${letter.person.display_name}, your bonus for ${year} is ${amount}: ${salariesText(letter.salaries) || "no"} of your monthly base salary, worked out under the ${year} bonus rules from the scorecard scores and your rating.`}
      </p>
      {letter.result.steps.length ? (
        <details className="text-sm" open>
          <summary className="cursor-pointer font-medium">
            How this was calculated
          </summary>
          <div className="mt-2">
            {letter.result.monthly_base_minor !== null && letter.currency ? (
              <p className="text-muted-foreground mb-2 tabular-nums">
                Monthly base used:{" "}
                {formatMoney(letter.result.monthly_base_minor, letter.currency)}
              </p>
            ) : null}
            <StepsList steps={letter.result.steps} />
          </div>
        </details>
      ) : null}
      {letter.acknowledged_at ? (
        <div className="text-sm" data-testid="bonus-letter-acknowledged">
          <p className="tabular-nums">
            Acknowledged {formatDateTime(letter.acknowledged_at)}.
          </p>
          {letter.response ? (
            <p
              className="text-muted-foreground break-words whitespace-pre-line"
              dir="auto"
            >
              {letter.response}
            </p>
          ) : null}
        </div>
      ) : letter.can_acknowledge ? (
        <AcknowledgeLetterForm year={year} />
      ) : null}
    </section>
  );
}

/**
 * Where the year's bonus stands with the People Committee: the run in force,
 * the run that waits (and the committee member's decision on it), every
 * decision, and for Rewards, the CPO and the Group CEO a restatement, the
 * letters and the overpaid amounts.
 */
export function ApprovalPanel({ approval }: { approval: BonusApproval }) {
  const year = approval.plan_year;
  const inForce = approval.in_force;
  const waiting = approval.awaiting;
  const approvedOn = inForce
    ? approval.decisions.find((d) => d.run_no === inForce.run_no)?.decided_at
    : undefined;
  return (
    <section
      aria-labelledby="bonus-approval-heading"
      className={PANEL}
      data-testid="bonus-approval"
    >
      <h2 id="bonus-approval-heading" className="title-section">
        People Committee
      </h2>
      <div className="flex flex-col gap-3 text-sm">
        {inForce ? (
          <div data-testid="bonus-in-force">
            <p className="font-medium tabular-nums">
              In force: {runLabel(inForce)}, approved
              {approvedOn ? ` on ${formatDayOf(approvedOn)}` : ""}.
            </p>
            <ul className="text-muted-foreground tabular-nums">
              {approval.in_force_totals.map((t) => (
                <li key={t.currency}>{totalsText(t)}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {waiting ? (
          <div data-testid="bonus-awaiting">
            <p className="font-medium">
              {runLabel(waiting)} waits for the People Committee
              {waiting.restates_run_no
                ? `: it restates run ${waiting.restates_run_no}`
                : ""}
              .
            </p>
            <ul className="text-muted-foreground tabular-nums">
              {approval.awaiting_totals.map((t) => (
                <li key={t.currency}>{totalsText(t)}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {!inForce && !waiting ? (
          <p className="text-muted-foreground">
            No final run has been put to the People Committee yet.
          </p>
        ) : null}
      </div>
      {waiting && approval.can_decide ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            Decide {runLabel(waiting).toLowerCase()}
          </h3>
          <DecisionForm year={year} runNo={waiting.run_no} />
        </div>
      ) : null}
      {approval.can_restate ? (
        <BonusStep
          year={year}
          step="restatement"
          label="Run a restatement"
          confirmText={`Recalculates everyone with the people and rules of ${inForce ? runLabel(inForce).toLowerCase() : "the run in force"}, and the scores and ratings as they now stand. Each person's difference is kept, the original too; the People Committee approves it before it counts.`}
          confirmLabel="Run the restatement"
        />
      ) : null}
      {approval.letters ? (
        <p className="text-sm tabular-nums" data-testid="bonus-letters">
          {approval.letters.released
            ? `Letters: ${approval.letters.shown} of ${approval.letters.letters} showing, ${approval.letters.kept_back} kept back by a hold or an open dispute, ${approval.letters.acknowledged} acknowledged.`
            : `${approval.letters.letters} letters show on the CPO's pay release date, which has not passed.`}
        </p>
      ) : null}
      {approval.overpaid && approval.overpaid.length ? (
        <div className="flex flex-col gap-2" data-testid="bonus-overpaid">
          <h3 className="text-sm font-medium">Overpaid after a restatement</h3>
          <ul className="border-border divide-border divide-y border-y text-sm">
            {approval.overpaid.map((o) => (
              <li
                key={`${o.run_no}-${o.person.person_ref}`}
                className="flex flex-col gap-2 py-3"
              >
                <span>
                  <span className="font-medium" dir="auto">
                    {o.person.display_name}
                  </span>
                  , restatement run {o.run_no}:{" "}
                  <span className="tabular-nums">
                    {formatMoney(o.overpaid_minor, o.currency)}
                  </span>{" "}
                  overpaid.{" "}
                  {o.recovery ? (
                    <span>
                      {o.recovery.decision === "recover"
                        ? "To be recovered"
                        : "Not to be recovered"}
                      ,{" "}
                      <span dir="auto">
                        {o.recovery.decided_by.display_name}
                      </span>
                      ,{" "}
                      <span className="tabular-nums">
                        {formatDayOf(o.recovery.decided_at)}
                      </span>
                      :{" "}
                      <span className="text-muted-foreground" dir="auto">
                        {o.recovery.reason}
                      </span>
                    </span>
                  ) : (
                    <span className="text-brand-strong font-medium">
                      Waiting for the CPO.
                    </span>
                  )}
                </span>
                {o.can_decide ? (
                  <RecoveryForm
                    year={year}
                    runNo={o.run_no}
                    personRef={o.person.person_ref}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {approval.decisions.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            Decisions ({approval.decisions.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {approval.decisions.map((d) => (
              <li key={`${d.run_no}-${d.decided_at}`} className="flex flex-col">
                <span>
                  Run {d.run_no}:{" "}
                  {d.decision === "approved" ? "approved" : "rejected"},{" "}
                  <span dir="auto">{d.decided_by.display_name}</span>,{" "}
                  <span className="tabular-nums">
                    {formatDateTime(d.decided_at)}
                  </span>
                </span>
                <span
                  className="text-muted-foreground break-words whitespace-pre-line"
                  dir="auto"
                >
                  {d.reason}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
