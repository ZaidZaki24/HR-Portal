import { EmptyState } from "@/components/states";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiClient } from "@/lib/api/server";
import { runLabel } from "@/lib/bonus";
import {
  hasRemainder,
  moneyOrNone,
  movementLines,
  poolPeopleText,
  projectionBasisText,
  quarterLabel,
  remainingLine,
  scoreText,
  sourceText,
  versionText,
  type Accrual,
  type AccrualsOverview,
  type PoolDecision,
  type PoolOverview,
  type PoolProjection,
} from "@/lib/bonus-pool";
import { formatDateTime, formatMoney, formatPercent } from "@/lib/format";

import { AccrualForm, DecisionForm } from "./pool-forms";

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";
const NUMBER = "text-right tabular-nums";

/**
 * Pay > Bonus > the pool (plan R3-3B; plain BRD section 9; A-228 to A-231).
 * The pool a run draws from, what remains and what the CPO decided about it
 * are read by Rewards, the CPO, the Group CEO, Finance and the People
 * Committee; the projection and the quarterly accrual by the CFO, the CPO,
 * Finance and the ELT. Each part shows only if the API returns it, and every
 * figure is the API's, in the currency it is in.
 */
export async function PoolSection({
  year,
  run,
  newestFinalRun,
}: {
  year: number;
  run?: number;
  /** The newest final run, which a decision about the remainder concerns. */
  newestFinalRun?: number;
}) {
  const api = await apiClient();
  const path = { plan_year: year };
  const [pool, projection, accruals] = await Promise.all([
    api.GET("/api/v1/pay/bonus/{plan_year}/pool", {
      params: { path, query: run ? { run } : {} },
    }),
    api.GET("/api/v1/pay/bonus/{plan_year}/pool/projection", {
      params: { path },
    }),
    api.GET("/api/v1/pay/bonus/{plan_year}/pool/accruals", {
      params: { path },
    }),
  ]);
  if (!pool.data && !projection.data && !accruals.data) return null;
  return (
    <div className="flex flex-col gap-6" data-testid="bonus-pool">
      {pool.data ? (
        <PoolPanel
          pool={pool.data}
          year={year}
          newestFinalRun={newestFinalRun}
        />
      ) : null}
      {projection.data ? (
        <ProjectionPanel projection={projection.data} />
      ) : null}
      {accruals.data ? (
        <AccrualPanel accruals={accruals.data} year={year} />
      ) : null}
    </div>
  );
}

function PoolPanel({
  pool,
  year,
  newestFinalRun,
}: {
  pool: PoolOverview;
  year: number;
  newestFinalRun?: number;
}) {
  const shown = pool.run;
  const remainders = pool.pools.filter(hasRemainder);
  const decidable =
    pool.can_decide &&
    shown?.mode === "final" &&
    shown.run_no === newestFinalRun &&
    remainders.length > 0;
  return (
    <section aria-labelledby="bonus-pool-heading" className={PANEL}>
      <div className="flex flex-col gap-1">
        <h2 id="bonus-pool-heading" className="title-section">
          Bonus pool
        </h2>
        <p className="text-muted-foreground text-sm">
          {shown
            ? `${runLabel(shown)}: everyone's target at the JazzWorld score, and what the payouts used.`
            : "The pool is worked out with each run of the bonus."}
        </p>
      </div>

      {pool.pools.length === 0 ? (
        <EmptyState title="No pool yet" scene="inbox">
          Rewards runs the bonus first; the pool is worked out with the run.
        </EmptyState>
      ) : (
        <Table data-testid="pool-figures">
          <TableCaption className="sr-only">
            The bonus pool by currency
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">
                <span className="sr-only">Figure</span>
              </TableHead>
              {pool.pools.map((p) => (
                <TableHead key={p.currency} scope="col" className="text-right">
                  {p.currency}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <Row label="People counted">
              {pool.pools.map((p) => (
                <TableCell key={p.currency} className={NUMBER}>
                  {poolPeopleText(p)}
                </TableCell>
              ))}
            </Row>
            <Row label="Pool at target">
              {pool.pools.map((p) => (
                <TableCell key={p.currency} className={NUMBER}>
                  {formatMoney(p.pool_at_target_minor, p.currency)}
                </TableCell>
              ))}
            </Row>
            <Row label="JazzWorld score">
              {pool.pools.map((p) => (
                <TableCell key={p.currency} className={NUMBER}>
                  {scoreText(p.jw_score_percent)}
                </TableCell>
              ))}
            </Row>
            <Row label="Funded pool">
              {pool.pools.map((p) => (
                <TableCell key={p.currency} className={NUMBER}>
                  {moneyOrNone(p.funded_minor, p.currency)}
                </TableCell>
              ))}
            </Row>
            <Row label="Used by the payouts">
              {pool.pools.map((p) => (
                <TableCell key={p.currency} className={NUMBER}>
                  {formatMoney(p.utilised_minor, p.currency)}
                  <span className="text-muted-foreground block text-xs">
                    {p.calculated === 1
                      ? "1 payout"
                      : `${p.calculated} payouts`}
                  </span>
                </TableCell>
              ))}
            </Row>
            <Row label="Remaining">
              {pool.pools.map((p) => {
                const left = remainingLine(p);
                return (
                  <TableCell key={p.currency} className={NUMBER}>
                    {left.label === "Overspent by"
                      ? `Overspent by ${left.value}`
                      : left.value}
                  </TableCell>
                );
              })}
            </Row>
          </TableBody>
        </Table>
      )}

      {pool.pools.length ? (
        <div
          className="flex flex-col gap-2 text-sm"
          data-testid="pool-decisions"
        >
          <h3 className="font-medium">What is decided about what remains</h3>
          <ul className="flex flex-col gap-2">
            {pool.pools.map((p) => (
              <li key={p.currency}>
                {p.decision ? (
                  <Decision decision={p.decision} />
                ) : hasRemainder(p) ? (
                  <span className="text-muted-foreground">
                    {p.currency}: nothing decided yet. The engine never gives
                    the remainder to anyone; the CPO decides.
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    {p.currency}: nothing remains to decide.
                  </span>
                )}
              </li>
            ))}
          </ul>
          {pool.decisions.length > 1 ? (
            <details>
              <summary className="cursor-pointer">
                All decisions ({pool.decisions.length})
              </summary>
              <ul className="mt-2 flex flex-col gap-2">
                {pool.decisions.map((d) => (
                  <li key={`${d.currency}-${d.decided_at}`}>
                    <Decision decision={d} />
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      {decidable ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            Decide what to do with what remains
          </h3>
          <DecisionForm
            year={year}
            currencies={remainders.map((p) => p.currency)}
          />
        </div>
      ) : null}
    </section>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <TableRow>
      <TableHead scope="row" className="text-foreground h-auto py-2.5 text-sm">
        {label}
      </TableHead>
      {children}
    </TableRow>
  );
}

/** One decision: what, by whom and when, and why. */
function Decision({ decision }: { decision: PoolDecision }) {
  return (
    <span className="flex flex-col">
      <span>
        <span className="font-medium">{decision.currency}:</span>{" "}
        <span dir="auto" className="break-words">
          {decision.decision}
        </span>
      </span>
      <span className="text-muted-foreground">
        Decided by <span dir="auto">{decision.decided_by.display_name}</span>,{" "}
        <span className="tabular-nums">
          {formatDateTime(decision.decided_at)}
        </span>
        , about{" "}
        <span className="tabular-nums">
          {formatMoney(decision.remaining_minor, decision.currency)}
        </span>{" "}
        remaining in run {decision.run_no}. Reason:{" "}
        <span dir="auto" className="break-words whitespace-pre-line">
          {decision.reason}
        </span>
      </span>
    </span>
  );
}

function ProjectionPanel({ projection }: { projection: PoolProjection }) {
  return (
    <section
      aria-labelledby="bonus-projection-heading"
      className={PANEL}
      data-testid="pool-projection"
    >
      <div className="flex flex-col gap-1">
        <h2 id="bonus-projection-heading" className="title-section">
          Projected pool
        </h2>
        <p className="text-muted-foreground text-sm">
          A projection for planning and the books. It is never used to pay
          anyone.
        </p>
      </div>
      <p className="text-sm">{projectionBasisText(projection)}</p>
      {projection.pools.length ? (
        <Table>
          <TableCaption className="sr-only">
            The projected bonus pool by currency
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Currency</TableHead>
              <TableHead scope="col" className="text-right">
                Pool at target
              </TableHead>
              <TableHead scope="col" className="text-right">
                At the likely score
              </TableHead>
              <TableHead scope="col" className="text-right">
                Range
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {projection.pools.map((p) => (
              <TableRow key={p.currency}>
                <TableHead
                  scope="row"
                  className="text-foreground h-auto py-2.5 text-sm"
                >
                  {p.currency}
                  <span className="text-muted-foreground block text-xs font-normal">
                    {poolPeopleText(p)}
                  </span>
                </TableHead>
                <TableCell className={NUMBER}>
                  {formatMoney(p.pool_at_target_minor, p.currency)}
                </TableCell>
                <TableCell className={NUMBER}>
                  {moneyOrNone(p.likely_minor, p.currency)}
                </TableCell>
                <TableCell className={NUMBER}>
                  {p.low_minor === null || p.high_minor === null
                    ? "None yet"
                    : p.low_minor === p.high_minor
                      ? "Known"
                      : `${formatMoney(p.low_minor, p.currency)} to ${formatMoney(p.high_minor, p.currency)}`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
    </section>
  );
}

function AccrualPanel({
  accruals,
  year,
}: {
  accruals: AccrualsOverview;
  year: number;
}) {
  return (
    <section
      aria-labelledby="bonus-accrual-heading"
      className={PANEL}
      data-testid="pool-accruals"
    >
      <div className="flex flex-col gap-1">
        <h2 id="bonus-accrual-heading" className="title-section">
          Quarterly accrual
        </h2>
        <p className="text-muted-foreground text-sm">
          What Finance books each quarter: the projected pool for the share of
          the year gone, and how it moved since the quarter before.
        </p>
      </div>

      {accruals.accruals.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No quarter has been booked yet.
        </p>
      ) : (
        <Table>
          <TableCaption className="sr-only">
            The bonus accrual by quarter and currency
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Quarter</TableHead>
              <TableHead scope="col">Booked on</TableHead>
              <TableHead scope="col" className="text-right">
                Accrued so far
              </TableHead>
              <TableHead scope="col" className="text-right">
                This quarter
              </TableHead>
              <TableHead scope="col">How it moved</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accruals.accruals.flatMap((a) =>
              a.amounts.map((amount, index) => (
                <TableRow key={`${a.quarter}-${amount.currency}`}>
                  <TableCell className="align-top">
                    {index === 0 ? (
                      <AccrualHead accrual={a} />
                    ) : (
                      <span className="sr-only">{quarterLabel(a.quarter)}</span>
                    )}
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    {index === 0 ? (
                      <span className="flex flex-col">
                        <span>{sourceText(a)}</span>
                        {a.reason ? (
                          <span
                            className="text-muted-foreground text-xs break-words"
                            dir="auto"
                          >
                            {a.reason}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className={`${NUMBER} align-top`}>
                    {formatMoney(amount.accrued_ytd_minor, amount.currency)}
                  </TableCell>
                  <TableCell className={`${NUMBER} align-top`}>
                    {formatMoney(amount.charge_minor, amount.currency)}
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    {amount.movement ? (
                      <details>
                        <summary className="cursor-pointer">
                          {amount.currency}: what changed
                        </summary>
                        <ul className="mt-1 flex flex-col gap-1 text-xs">
                          {movementLines(amount).map((line) => (
                            <li key={line} className="tabular-nums">
                              {line}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : (
                      <span className="text-muted-foreground text-xs">
                        {amount.currency}: the first accrual, nothing to compare
                        with.
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              )),
            )}
          </TableBody>
        </Table>
      )}

      {accruals.can_accrue ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Book a quarter</h3>
          <AccrualForm
            year={year}
            forecastText={
              accruals.forecast_likely
                ? `${formatPercent(accruals.forecast_likely)}${accruals.forecast_label ? ` from ${accruals.forecast_label}` : ""}`
                : null
            }
          />
        </div>
      ) : null}
    </section>
  );
}

function AccrualHead({ accrual }: { accrual: Accrual }) {
  const version = versionText(accrual);
  return (
    <span className="flex flex-col">
      <span className="font-medium">{quarterLabel(accrual.quarter)}</span>
      <span className="text-muted-foreground text-xs">
        Booked by <span dir="auto">{accrual.made_by.display_name}</span>,{" "}
        <span className="tabular-nums">{formatDateTime(accrual.made_at)}</span>
        {version ? `. ${version}.` : "."}
      </span>
    </span>
  );
}
