import { Check, X } from "lucide-react";
import Link from "next/link";

import { EmptyState, LoadError } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import {
  bonusHref,
  changeText,
  daysOutText,
  differenceText,
  runCounts,
  runLabel,
  snapshotText,
  statusLabel,
  tierLabel,
  type BonusOverview,
  type BonusPerson,
  type BonusStatus,
} from "@/lib/bonus";
import { formatDateTime, formatDay, formatMoney } from "@/lib/format";
import { gateLabel, type Gate } from "@/lib/reward-rules";
import { cn } from "@/lib/utils";

import { ApprovalPanel, LetterPanel, StepsList } from "./bonus-approval";
import { PayExplainerPanel } from "./explain-panel";
import {
  BonusStep,
  ExceptionForm,
  LeaverForm,
  TargetForm,
} from "./bonus-forms";
import { BonusTable } from "./bonus-table";
import { PoolSection } from "./pool-section";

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
 * Pay > Bonus (plan R3-3A; plain BRD section 9; A-201 to A-212). Rewards
 * takes the eligibility snapshot and runs the bonus, what-if at any time,
 * final once the pay gate opens; the HRBP brings people in, leaves them out
 * and marks leavers; Rewards sets an own target. Everyone else sees the
 * newest final run for the people section 12 lets them see. Every figure is
 * the API's, and every look at someone else's bonus is logged by the backend.
 *
 * Plan R3-3C (A-247 to A-249): the People Committee approves the run that
 * waits, after which the run in force is what others see; Rewards restates
 * it, the CPO decides about overpaid amounts, and each person reads and
 * acknowledges their letter from the CPO's pay release date.
 */
export async function BonusTab({
  year,
  run,
  person,
}: {
  year: number;
  run?: number;
  person: string;
}) {
  const api = await apiClient();
  const query = run ? { run } : {};
  const [{ data: overview }, detail, { data: approval }, { data: letter }] =
    await Promise.all([
      api.GET("/api/v1/pay/bonus/{plan_year}", {
        params: { path: { plan_year: year }, query },
      }),
      person
        ? api.GET("/api/v1/pay/bonus/{plan_year}/people/{person_ref}", {
            params: { path: { plan_year: year, person_ref: person }, query },
          })
        : Promise.resolve(null),
      // 404 for anyone who does not read the approval, or has no letter showing.
      api.GET("/api/v1/pay/bonus/{plan_year}/approval", {
        params: { path: { plan_year: year } },
      }),
      api.GET("/api/v1/pay/bonus/{plan_year}/letter", {
        params: { path: { plan_year: year } },
      }),
    ]);
  if (!overview) {
    return (
      <LoadError title="The bonus could not be loaded">
        That plan year or run is not there, or not yours to see.
      </LoadError>
    );
  }
  const shownRun = overview.shown?.run_no;
  const chosen = detail?.data;
  return (
    <div className="flex flex-col gap-6">
      <Pickers overview={overview} />
      {letter ? <LetterPanel letter={letter} /> : null}
      {letter ? (
        <PayExplainerPanel year={letter.plan_year} scope="bonus" />
      ) : null}
      {overview.sees_runs ? (
        <RewardsDesk
          overview={overview}
          approved={Boolean(approval?.in_force)}
        />
      ) : null}
      {approval ? <ApprovalPanel approval={approval} /> : null}
      {/* Plan R3-3B: the pool, the projection and the accrual, each only where the API returns it. */}
      <PoolSection
        year={year}
        run={run}
        newestFinalRun={overview.runs.find((r) => r.mode === "final")?.run_no}
      />
      {person && !chosen ? (
        <p role="status" className="text-muted-foreground text-sm">
          That person&apos;s bonus is not yours to see, or there is none.
        </p>
      ) : null}
      {chosen ? <PersonPanel person={chosen} run={run} /> : null}
      <section
        aria-labelledby="bonus-people-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="bonus-people-heading" className="title-section">
          {overview.shown
            ? `${runLabel(overview.shown)}, ${formatDateTime(overview.shown.run_at)}`
            : overview.snapshot
              ? "Who is in the bonus"
              : "Bonus"}
        </h2>
        {overview.people.length === 0 ? (
          <EmptyState title="Nothing to show yet" scene="inbox">
            {overview.sees_runs
              ? "Take the snapshot to see who is in the bonus."
              : "The bonus shows here once Rewards has run it and you may see the people in it."}
          </EmptyState>
        ) : (
          <BonusTable
            rows={overview.people}
            year={overview.plan_year}
            run={run ?? (overview.sees_runs ? shownRun : undefined)}
            selected={chosen?.person.person_ref}
          />
        )}
      </section>
    </div>
  );
}

/** The plan year, and for those who see runs, which run. */
function Pickers({ overview }: { overview: BonusOverview }) {
  const year = overview.plan_year;
  return (
    <div className="flex flex-col gap-3">
      {overview.years.length > 1 ? (
        <nav aria-label="Plan year" className="flex flex-wrap gap-2">
          {overview.years.map((y) => (
            <Chip key={y} href={bonusHref(y)} current={y === year}>
              {y}
            </Chip>
          ))}
        </nav>
      ) : (
        <p className="text-muted-foreground text-sm">Plan year {year}</p>
      )}
      {overview.sees_runs && overview.runs.length > 1 ? (
        <nav aria-label="Run" className="flex flex-wrap gap-2">
          {overview.runs.map((r) => (
            <Chip
              key={r.run_no}
              href={bonusHref(year, { run: r.run_no })}
              current={r.run_no === overview.shown?.run_no}
            >
              {runLabel(r)}
            </Chip>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

/** Rewards, the CPO and the Group CEO: the gate, the snapshot and the runs. */
function RewardsDesk({
  overview,
  approved,
}: {
  overview: BonusOverview;
  approved: boolean;
}) {
  const year = overview.plan_year;
  const gateOpen = (overview.gate ?? []).every((check) => check.passed);
  const snapshot = overview.snapshot;
  return (
    <section aria-labelledby="bonus-desk-heading" className={PANEL}>
      <h2 id="bonus-desk-heading" className="title-section">
        Pay gate: {gateOpen ? "open" : "closed"}
      </h2>
      <ul
        className="border-border divide-border max-w-2xl divide-y border-y text-sm"
        data-testid="bonus-gate"
      >
        {(overview.gate ?? []).map((check) => (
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
      <div className="flex flex-col gap-1 text-sm" data-testid="bonus-snapshot">
        {snapshot ? (
          <>
            <p className="font-medium">{snapshotText(snapshot)}</p>
            <p className="text-muted-foreground">
              Taken by <span dir="auto">{snapshot.taken_by.display_name}</span>,{" "}
              <span className="tabular-nums">
                {formatDateTime(snapshot.taken_at)}
              </span>
              .
            </p>
            {snapshot.changes.length ? (
              <details className="mt-1">
                <summary className="cursor-pointer">
                  {snapshot.changes.length === 1
                    ? "1 change since the snapshot before"
                    : `${snapshot.changes.length} changes since the snapshot before`}
                </summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {snapshot.changes.map((c) => (
                    <li key={c.person.person_ref}>
                      <span dir="auto">{c.person.display_name}</span>:{" "}
                      {c.before ? statusLabel(c.before as BonusStatus) : "new"}{" "}
                      to{" "}
                      {c.after ? statusLabel(c.after as BonusStatus) : "gone"}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground">No snapshot yet.</p>
        )}
        {overview.shown ? (
          <p className="text-muted-foreground">
            {runLabel(overview.shown)} by{" "}
            <span dir="auto">{overview.shown.run_by.display_name}</span>:{" "}
            {runCounts(overview.shown)}
          </p>
        ) : null}
      </div>
      {overview.can_run ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap">
          <BonusStep
            year={year}
            step="snapshot"
            label={snapshot ? "Take a new snapshot" : "Take the snapshot"}
            confirmText="Who is in the bonus, as the people records, the rules, the HRBP's marks and the commission list stand now. Runs use the newest snapshot."
            confirmLabel="Take it"
          />
          {snapshot ? (
            <BonusStep
              year={year}
              step="what_if"
              label="Run what-if"
              confirmText="Works out everyone's bonus with the scores and ratings as they stand. Only Rewards, the CPO and the Group CEO see it; nothing is paid from it."
              confirmLabel="Run what-if"
            />
          ) : null}
          {snapshot && gateOpen && !approved ? (
            <BonusStep
              year={year}
              step="final"
              primary
              label="Run final"
              confirmText="Works out everyone's bonus from the locked scores and ratings. Each person's managers and HRBP see the newest final run; the person sees theirs after the CPO's pay release date."
              confirmLabel="Run final"
            />
          ) : null}
        </div>
      ) : null}
      {overview.can_run && snapshot && !gateOpen && !approved ? (
        <p className="text-muted-foreground text-sm">
          A final run waits for the pay gate.
        </p>
      ) : null}
    </section>
  );
}

/** One person's place in the snapshot and their result, step by step. */
function PersonPanel({ person, run }: { person: BonusPerson; run?: number }) {
  const year = person.plan_year;
  const eligibility = person.eligibility;
  const result = person.result;
  return (
    <section
      aria-labelledby="bonus-person-heading"
      className={PANEL}
      data-testid="bonus-person"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="bonus-person-heading"
            className="title-section break-words"
            dir="auto"
          >
            {person.person.display_name}
          </h2>
          <p className="text-muted-foreground text-sm break-words" dir="auto">
            {[person.unit_name, person.seen_as].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Link
          href={bonusHref(year, { run })}
          aria-label="Close the bonus"
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex size-11 items-center justify-center rounded-md outline-none focus-visible:ring-3 md:size-8"
        >
          <X aria-hidden className="size-4" />
        </Link>
      </div>

      {result ? (
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">{runLabel(result)}</dt>
              <dd className="font-medium">{statusLabel(result.status)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Bonus</dt>
              <dd className="font-medium tabular-nums">
                {result.payout_minor !== null && result.currency
                  ? formatMoney(result.payout_minor, result.currency)
                  : "None"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Monthly salaries</dt>
              <dd className="tabular-nums">{result.salaries ?? "None"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Rating</dt>
              <dd className="font-mono">{result.rating ?? "None"}</dd>
            </div>
            {result.difference_minor !== null && result.currency ? (
              <>
                <div>
                  <dt className="text-muted-foreground">Before</dt>
                  <dd className="tabular-nums">
                    {result.previous_minor !== null
                      ? formatMoney(result.previous_minor, result.currency)
                      : "None"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Difference</dt>
                  <dd className="font-medium tabular-nums">
                    {differenceText(result.difference_minor, result.currency)}
                  </dd>
                </div>
              </>
            ) : null}
            {result.monthly_base_minor !== null && result.currency ? (
              <div className="col-span-2">
                <dt className="text-muted-foreground">Monthly base used</dt>
                <dd className="tabular-nums">
                  {formatMoney(result.monthly_base_minor, result.currency)}
                </dd>
              </div>
            ) : null}
          </dl>
          {result.reasons.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {result.reasons.map((r) => (
                <li key={r.code}>{r.words}</li>
              ))}
            </ul>
          ) : null}
          {result.steps.length ? (
            <div>
              <h3 className="mb-2 text-sm font-medium">
                How it was worked out
              </h3>
              <StepsList steps={result.steps} />
            </div>
          ) : null}
        </div>
      ) : null}

      {person.blocks.length ? (
        <div className="text-sm">
          <h3 className="mb-1 font-medium">Kept from release</h3>
          <ul className="flex flex-col gap-1">
            {person.blocks.map((b) => (
              <li key={b.code}>{b.words}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {eligibility ? (
        <div className="flex flex-col gap-2 text-sm">
          <h3 className="font-medium">
            Snapshot {eligibility.snapshot_no}:{" "}
            {statusLabel(eligibility.status)}
          </h3>
          {eligibility.reasons.length ? (
            <ul className="flex flex-col gap-1">
              {eligibility.reasons.map((r) => (
                <li key={r.code}>{r.words}</li>
              ))}
            </ul>
          ) : null}
          <p className="text-muted-foreground tabular-nums">
            {[
              eligibility.joined_on
                ? `Joined ${formatDay(eligibility.joined_on)}`
                : "",
              eligibility.left_on
                ? `Left ${formatDay(eligibility.left_on)}`
                : "",
              eligibility.fte ? `FTE ${eligibility.fte}` : "",
            ]
              .filter(Boolean)
              .join(". ")}
          </p>
          {eligibility.segments.length ? (
            <ul className="flex flex-col gap-1" data-testid="bonus-segments">
              {eligibility.segments.map((s) => (
                <li key={s.starts_on} className="tabular-nums">
                  {formatDay(s.starts_on)} to {formatDay(s.ends_on)}, {s.days}{" "}
                  days: <span dir="auto">{s.unit_name}</span>, {s.grade},{" "}
                  {tierLabel(s.tier_code)}
                  {daysOutText(s) ? (
                    <span className="text-muted-foreground">
                      {" "}
                      ({daysOutText(s)})
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Not in a snapshot yet.</p>
      )}

      {person.own_target_percent ? (
        <p className="text-sm">
          Own target: {person.own_target_percent}% of annual base, set by
          Rewards.
        </p>
      ) : null}

      {person.history.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            Changes ({person.history.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {person.history.map((c) => (
              <li key={`${c.what}-${c.set_at}`} className="flex flex-col">
                <span>
                  {changeText(c)},{" "}
                  <span dir="auto">{c.set_by.display_name}</span>,{" "}
                  <span className="tabular-nums">
                    {formatDateTime(c.set_at)}
                  </span>
                </span>
                <span
                  className="text-muted-foreground break-words whitespace-pre-line"
                  dir="auto"
                >
                  {c.reason}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {person.can_mark_leaver ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Mark the leaver</h3>
          <LeaverForm year={year} personRef={person.person.person_ref} />
        </div>
      ) : null}
      {person.can_set_exception ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Bring in or leave out</h3>
          <ExceptionForm year={year} personRef={person.person.person_ref} />
        </div>
      ) : null}
      {person.can_set_target ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Own target</h3>
          <TargetForm year={year} personRef={person.person.person_ref} />
        </div>
      ) : null}
    </section>
  );
}
