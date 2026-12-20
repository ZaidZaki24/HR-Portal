import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { EmptyState, PageHeader } from "@/components/states";
import { apiClient, found } from "@/lib/api/server";
import { formatDateTime } from "@/lib/format";
import { getSession } from "@/lib/session";

/**
 * The calculation checks (F72; NFR-09 *; A-162): each night a sample of the
 * stored calculations is run again and must give the same result. For
 * Rewards and the CPO; anyone else gets the API's 404. A record opened from
 * a difference (?calc=) shows its inputs, rule versions, steps and output.
 */
export default async function CalculationChecksPage(
  props: PageProps<"/reward-rules/checks">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { calc } = await props.searchParams;
  const api = await apiClient();
  const checks = found(await api.GET("/api/v1/reward/calculation-checks"));
  const calcId = Array.isArray(calc) ? calc[0] : calc;
  const record = calcId
    ? found(
        await api.GET("/api/v1/reward/calculations/{calculation_id}", {
          params: { path: { calculation_id: calcId } },
        }),
      )
    : null;

  return (
    <>
      <Link
        href="/reward-rules"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mb-3 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm outline-none focus-visible:ring-3 md:min-h-8"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Reward rules
      </Link>
      <PageHeader
        title="Calculation checks"
        description={`Every night a sample of the ${checks.calculations} stored calculations is run again with the rule versions it used, and must give the same result.`}
      />
      {checks.runs.length === 0 ? (
        <EmptyState title="No checks have run yet">
          The first runs tonight at 03:00 Pakistan time.
        </EmptyState>
      ) : (
        <ul
          aria-label="Calculation checks, newest first"
          className="border-border divide-border max-w-2xl divide-y border-y text-sm"
          data-testid="calculation-checks"
        >
          {checks.runs.map((run) => (
            <li key={run.id} className="flex flex-col gap-0.5 py-2.5">
              <span className="font-medium">
                {run.differed.length > 0
                  ? `${run.differed.length} gave a different result`
                  : "All matched"}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {formatDateTime(run.started_at)} ·{" "}
                {run.run_by ? (
                  <span dir="auto">{run.run_by.display_name}</span>
                ) : (
                  "Nightly"
                )}{" "}
                · {run.sampled} replayed, {run.matched} matched
                {run.skipped.length
                  ? `, ${run.skipped.length} could not be replayed`
                  : ""}
              </span>
              {run.differed.map((d) => (
                <Link
                  key={d.calculation_id}
                  href={`/reward-rules/checks?calc=${d.calculation_id}`}
                  className="self-start text-xs underline underline-offset-4"
                >
                  Open the calculation that differed ({d.kind})
                </Link>
              ))}
            </li>
          ))}
        </ul>
      )}
      {record ? (
        <section
          aria-labelledby="record-heading"
          className="glass mt-10 max-w-2xl rounded-2xl border p-5 sm:p-6"
        >
          <h2 id="record-heading" className="title-section mb-3">
            Calculation {record.kind}, version {record.calculator_version}
          </h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Made</dt>
            <dd className="tabular-nums">
              {formatDateTime(record.created_at)}
            </dd>
            <dt className="text-muted-foreground">Rule versions</dt>
            <dd className="font-mono text-xs">
              {JSON.stringify(record.rule_versions)}
            </dd>
            <dt className="text-muted-foreground">Input hash</dt>
            <dd className="font-mono text-xs break-all">{record.input_hash}</dd>
            <dt className="text-muted-foreground">Output hash</dt>
            <dd className="font-mono text-xs break-all">
              {record.output_hash}
            </dd>
          </dl>
          {(
            [
              ["Inputs", record.inputs],
              ["Steps", record.steps],
              ["Output", record.output],
            ] as const
          ).map(([title, value]) => (
            <details key={title} className="mt-4">
              <summary className="cursor-pointer text-sm font-medium">
                {title}
              </summary>
              <pre className="bg-secondary mt-2 overflow-x-auto rounded-lg p-3 text-xs">
                {JSON.stringify(value, null, 2)}
              </pre>
            </details>
          ))}
        </section>
      ) : null}
    </>
  );
}
