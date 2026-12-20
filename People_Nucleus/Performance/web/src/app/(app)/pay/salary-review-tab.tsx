import { Check, X } from "lucide-react";
import Link from "next/link";

import { EmptyState, LoadError } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { peopleText } from "@/lib/bonus";
import { formatDateTime, formatMoney, formatPercent } from "@/lib/format";
import { budgetKey, type IncrementExplanation } from "@/lib/increment-agent";
import { gateLabel, type Gate } from "@/lib/reward-rules";
import {
  bandCells,
  benchmarkText,
  budgetName,
  buildLabel,
  cellText,
  checkText,
  crBandLabel,
  differenceLine,
  inMatrixText,
  salaryReviewHref,
  spreadText,
  toleranceText,
  weightsText,
  type SalaryReview,
  type SalaryReviewApproved,
  type SalaryReviewBuild,
  type SalaryReviewMatrix,
} from "@/lib/salary-review";
import { cn } from "@/lib/utils";

import { IncrementOff, IncrementPanel } from "./increment-panel";
import { ApproveForm, BuildForm } from "./salary-review-forms";

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";
const CHIP =
  "focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-full border px-3 text-sm outline-none focus-visible:ring-3 md:min-h-8";

function Chip({
  href,
  current,
  children,
}: {
  href: string;
  current: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        CHIP,
        current
          ? "border-brand text-foreground font-medium"
          : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

/**
 * Pay > Salary review (plan R3-4A; plain BRD section 10; UX-09 *; A-241 to
 * A-245). Rewards builds the merit matrix, options A, B and C for each
 * salary-review budget, what-if at any time and final once the pay gate
 * opens; the CPO approves one option per budget. Rewards, the CPO, the Group
 * CEO and the People Committee read every build; Finance reads the approved
 * totals. Cells count people and never name them, and every figure is the
 * API's.
 */
export async function SalaryReviewTab({
  year,
  build,
  option,
}: {
  year: number;
  build?: number;
  option?: string;
}) {
  const api = await apiClient();
  const { data: review } = await api.GET(
    "/api/v1/pay/salary-review/{plan_year}",
    {
      params: { path: { plan_year: year } },
    },
  );
  if (!review) {
    return (
      <LoadError title="The salary review could not be loaded">
        That plan year is not there, or not yours to see.
      </LoadError>
    );
  }
  const chosen =
    review.builds.find((b) => b.build_no === build) ?? review.builds[0];
  const { data: shown } = chosen
    ? await api.GET("/api/v1/pay/salary-review/{plan_year}/builds/{build_id}", {
        params: { path: { plan_year: year, build_id: chosen.id } },
      })
    : { data: undefined };
  // Plan R3-4C (A-264): the Increment Agent, for the matrix's readers only.
  const { data: explanation } =
    shown && review.full
      ? await api.GET(
          "/api/v1/pay/salary-review/{plan_year}/builds/{build_id}/explanation",
          { params: { path: { plan_year: year, build_id: shown.id } } },
        )
      : { data: undefined };
  return (
    <div className="flex flex-col gap-6">
      <YearChips review={review} />
      {review.full ? <RewardsDesk review={review} /> : null}
      {review.approved.length ? (
        <ApprovedTable rows={review.approved} full={review.full} />
      ) : review.full ? null : (
        <EmptyState title="No option approved yet" scene="inbox">
          The approved totals show here once the CPO approves an option.
        </EmptyState>
      )}
      {review.full && review.builds.length > 1 ? (
        <nav aria-label="Build" className="flex flex-wrap gap-2">
          {review.builds.map((b) => (
            <Chip
              key={b.id}
              href={salaryReviewHref(year, { build: b.build_no })}
              current={b.id === chosen?.id}
            >
              {buildLabel(b)}
            </Chip>
          ))}
        </nav>
      ) : null}
      {review.full && !chosen ? (
        <EmptyState title="No build yet" scene="inbox">
          {review.can_build
            ? "Build the options to see the matrix."
            : "The options show here once Rewards builds the matrix."}
        </EmptyState>
      ) : null}
      {chosen && !shown ? (
        <LoadError title="That build could not be loaded" />
      ) : null}
      {shown ? (
        <BuildView build={shown} option={option} explanation={explanation} />
      ) : null}
    </div>
  );
}

function YearChips({ review }: { review: SalaryReview }) {
  return review.years.length > 1 ? (
    <nav aria-label="Plan year" className="flex flex-wrap gap-2">
      {review.years.map((y) => (
        <Chip
          key={y}
          href={salaryReviewHref(y)}
          current={y === review.plan_year}
        >
          {y}
        </Chip>
      ))}
    </nav>
  ) : (
    <p className="text-muted-foreground text-sm">
      Plan year {review.plan_year}
    </p>
  );
}

/** The pay gate, what the year's rules still lack, and the build form. */
function RewardsDesk({ review }: { review: SalaryReview }) {
  const gateOpen = review.gate.every((check) => check.passed);
  const first = review.default_options[0];
  return (
    <section aria-labelledby="asr-desk-heading" className={PANEL}>
      <h2 id="asr-desk-heading" className="title-section">
        Pay gate: {gateOpen ? "open" : "closed"}
      </h2>
      <ul
        className="border-border divide-border max-w-2xl divide-y border-y text-sm"
        data-testid="salary-review-gate"
      >
        {review.gate.map((check) => (
          <li key={check.name} className="flex items-start gap-3 py-2.5">
            {check.passed ? (
              <Check aria-hidden className="mt-0.5 size-4 shrink-0" />
            ) : (
              <X
                aria-hidden
                className="text-muted-foreground mt-0.5 size-4 shrink-0"
              />
            )}
            <span className="flex flex-col">
              <span className="font-medium">
                {gateLabel(check.name as Gate["checks"][number]["name"]) ??
                  check.name}
                : {check.passed ? "passed" : "not yet"}
              </span>
              <span className="text-muted-foreground">{check.message}</span>
            </span>
          </li>
        ))}
      </ul>
      {review.rules_ready ? null : (
        <div className="flex flex-col gap-1 text-sm" role="status">
          <p className="font-medium">
            The year&apos;s rules are not ready for the salary review:
          </p>
          <ul className="text-muted-foreground list-disc pl-5">
            {review.rules_problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      {review.can_build && review.rules_ready && first ? (
        <div className="border-border flex flex-col gap-3 border-t pt-4">
          <h3 className="text-sm font-medium">Build the options</h3>
          <BuildForm
            year={review.plan_year}
            defaults={review.default_options}
            ratings={Object.keys(first.rating_weights)}
            crBands={Object.keys(first.cr_weights)}
            gateOpen={gateOpen}
          />
        </div>
      ) : null}
    </section>
  );
}

/** One build: who was assessed and left out, then each budget's options. */
function BuildView({
  build,
  option,
  explanation,
}: {
  build: SalaryReviewBuild;
  option?: string;
  explanation?: IncrementExplanation;
}) {
  const explained = new Map(
    (explanation?.budgets ?? []).map((b) => [budgetKey(b), b]),
  );
  const budgets = new Map<string, SalaryReviewMatrix[]>();
  for (const matrix of build.matrices) {
    const name = budgetName(matrix);
    budgets.set(name, [...(budgets.get(name) ?? []), matrix]);
  }
  return (
    <div className="flex flex-col gap-6" data-testid="salary-review-build">
      <section aria-labelledby="asr-build-heading" className={PANEL}>
        <div className="flex flex-col gap-1">
          <h2 id="asr-build-heading" className="title-section">
            {buildLabel(build)}
            {build.newest_final ? " (newest final)" : ""}
          </h2>
          <p className="text-muted-foreground text-sm">
            By <span dir="auto">{build.built_by.display_name}</span>,{" "}
            <span className="tabular-nums">
              {formatDateTime(build.built_at)}
            </span>
            . {inMatrixText(build)}.
          </p>
          <p className="text-muted-foreground text-sm">
            Benchmark: {benchmarkText(build.benchmark)}
            {build.budget_percent
              ? `. Budget for this what-if: ${formatPercent(build.budget_percent)} of the pay in the matrix`
              : ""}
            .
          </p>
        </div>
        {build.left_out.length ? (
          <details>
            <summary className="cursor-pointer text-sm">
              Who is left out of the matrix, and why
            </summary>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {build.left_out.map((r) => (
                <li key={r.reason} className="tabular-nums">
                  {r.words}: {peopleText(r.people)}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {explanation && !explanation.enabled && explanation.off_message ? (
          <IncrementOff message={explanation.off_message} />
        ) : null}
      </section>
      {[...budgets.entries()].map(([name, matrices]) => {
        const first = matrices[0];
        const agent = first ? explained.get(budgetKey(first)) : undefined;
        return (
          <BudgetOptions
            key={name}
            name={name}
            matrices={matrices}
            year={build.plan_year}
            buildNo={build.build_no}
            option={option}
            agent={
              agent && explanation ? (
                <IncrementPanel budget={agent} explanation={explanation} />
              ) : null
            }
          />
        );
      })}
    </div>
  );
}

/** UX-09 *: one budget's options side by side, then the chosen option's cells. */
function BudgetOptions({
  name,
  matrices,
  year,
  buildNo,
  option,
  agent,
}: {
  name: string;
  matrices: SalaryReviewMatrix[];
  year: number;
  buildNo: number;
  option?: string;
  agent?: React.ReactNode;
}) {
  const open =
    matrices.find((m) => m.option === option) ??
    matrices.find((m) => m.in_force) ??
    matrices[0];
  const headingId = `asr-budget-${matrices[0]?.id}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="title-section" dir="auto">
        {name}
      </h2>
      {agent}
      <div className="grid gap-4 lg:grid-cols-3">
        {matrices.map((matrix) => (
          <OptionCard
            key={matrix.id}
            matrix={matrix}
            year={year}
            href={salaryReviewHref(year, {
              build: buildNo,
              option: matrix.option,
            })}
            open={matrix.id === open?.id}
          />
        ))}
      </div>
      {open ? <MatrixCells matrix={open} /> : null}
    </section>
  );
}

function OptionCard({
  matrix,
  year,
  href,
  open,
}: {
  matrix: SalaryReviewMatrix;
  year: number;
  href: string;
  open: boolean;
}) {
  const difference = differenceLine(matrix);
  return (
    <article
      className={cn(PANEL, open && "ring-brand ring-1")}
      data-testid={`salary-review-option-${matrix.option}`}
      aria-label={`Option ${matrix.option}`}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-base font-medium">Option {matrix.option}</h3>
        <span className="text-muted-foreground text-sm">
          {matrix.in_force ? "Approved, in force" : toleranceText(matrix)}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Budget</dt>
        <dd className="text-right tabular-nums">
          {formatMoney(matrix.budget_minor, matrix.currency)}
        </dd>
        <dt className="text-muted-foreground">Cost</dt>
        <dd className="text-right tabular-nums">
          {formatMoney(matrix.spend_minor, matrix.currency)}
        </dd>
        <dt className="text-muted-foreground">{difference.label}</dt>
        <dd className="text-right tabular-nums">{difference.value}</dd>
        <dt className="text-muted-foreground">People</dt>
        <dd className="text-right tabular-nums">{matrix.people}</dd>
        <dt className="text-muted-foreground">Lifted by minimums</dt>
        <dd className="text-right tabular-nums">{matrix.lifted_by_floor}</dd>
        <dt className="text-muted-foreground">Increases</dt>
        <dd className="text-right tabular-nums">{spreadText(matrix.spread)}</dd>
        <dt className="text-muted-foreground">Higher rating never less</dt>
        <dd className="text-right">{checkText(matrix.rating_order)}</dd>
        <dt className="text-muted-foreground">Lower compa-ratio never less</dt>
        <dd className="text-right">{checkText(matrix.cr_order)}</dd>
      </dl>
      <p className="text-muted-foreground text-xs break-words">
        Weights: {weightsText(matrix.rating_weights, matrix.ratings)};{" "}
        {weightsText(matrix.cr_weights, matrix.cr_bands)}
      </p>
      {open ? null : (
        <Link
          href={href}
          scroll={false}
          className="text-sm underline underline-offset-4"
        >
          Show option {matrix.option}&apos;s cells
        </Link>
      )}
      {matrix.can_approve && !matrix.in_force ? (
        <div className="border-border border-t pt-4">
          <ApproveForm
            year={year}
            matrixId={matrix.id}
            option={matrix.option}
          />
        </div>
      ) : null}
    </article>
  );
}

/** The chosen option's cells, one table per grade band: rating by compa-ratio. */
function MatrixCells({ matrix }: { matrix: SalaryReviewMatrix }) {
  return (
    <div className={PANEL} data-testid="salary-review-cells">
      <h3 className="text-base font-medium">Option {matrix.option}: cells</h3>
      {matrix.bands.map((band) => {
        const cells = bandCells(matrix, band.grade_band);
        return (
          <div key={band.grade_band} className="flex flex-col gap-2">
            <p className="text-sm">
              <span className="font-medium">{band.grade_band}</span>
              <span className="text-muted-foreground">
                {" "}
                · {formatPercent(band.share_percent)} of the budget ·{" "}
                {formatMoney(band.budget_minor, matrix.currency)} budget,{" "}
                {formatMoney(band.spend_minor, matrix.currency)} cost ·{" "}
                {peopleText(band.people)}
                {band.lifted_by_floor
                  ? `, ${band.lifted_by_floor} lifted by minimums`
                  : ""}
              </span>
            </p>
            {band.problem_words ? (
              <p className="text-sm" role="status">
                {band.problem_words}.
              </p>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <caption className="sr-only">
                  {band.grade_band}: increase by rating and compa-ratio, with
                  the number of people
                </caption>
                <thead>
                  <tr className="border-border border-b">
                    <th scope="col" className="py-2 pr-3 text-left font-medium">
                      Rating
                    </th>
                    {matrix.cr_bands.map((code) => (
                      <th
                        key={code}
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        CR {crBandLabel(code)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {matrix.ratings.map((rating) => (
                    <tr key={rating}>
                      <th
                        scope="row"
                        className="py-2 pr-3 text-left font-medium"
                      >
                        {rating}
                      </th>
                      {matrix.cr_bands.map((code) => {
                        const cell = cells.get(`${rating}|${code}`);
                        return (
                          <td
                            key={code}
                            className="px-3 py-2 text-right tabular-nums"
                          >
                            {cell ? (
                              <span className="flex flex-col items-end">
                                <span>{cellText(cell)}</span>
                                <span className="text-muted-foreground text-xs">
                                  {peopleText(cell.people)}
                                </span>
                              </span>
                            ) : (
                              "None"
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The options the CPO approved, one per budget. */
function ApprovedTable({
  rows,
  full,
}: {
  rows: SalaryReviewApproved[];
  full: boolean;
}) {
  return (
    <section
      aria-labelledby="asr-approved-heading"
      className="flex flex-col gap-3"
      data-testid="salary-review-approved"
    >
      <h2 id="asr-approved-heading" className="title-section">
        Approved
      </h2>
      <div className="glass overflow-x-auto rounded-[14px]">
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-border border-b">
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Budget
              </th>
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Option
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Budget amount
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Cost
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                People
              </th>
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Approved
              </th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {rows.map((row) => (
              <tr key={`${row.entity_ref}-${row.currency}`}>
                <td className="px-4 py-2" dir="auto">
                  {budgetName(row)}
                </td>
                <td className="px-4 py-2">
                  {row.option} (build {row.build_no})
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatMoney(row.budget_minor, row.currency)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatMoney(row.spend_minor, row.currency)}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {row.people}
                </td>
                <td className="px-4 py-2">
                  <span dir="auto">{row.approved_by.display_name}</span>,{" "}
                  <span className="tabular-nums">
                    {formatDateTime(row.approved_at)}
                  </span>
                  {full && row.reason ? (
                    <span
                      className="text-muted-foreground block break-words"
                      dir="auto"
                    >
                      {row.reason}
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
