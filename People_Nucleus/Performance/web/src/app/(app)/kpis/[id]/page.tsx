import Link from "next/link";
import { ViewTransition } from "react";

import { StatePill } from "@/components/kpis/state-pill";
import { BreakGlassNotice } from "@/components/oversight/break-glass-notice";
import { ProgressRing } from "@/components/visuals/progress-ring";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiClient, found } from "@/lib/api/server";
import { formatDateTime, formatDay, formatPercent } from "@/lib/format";
import {
  measureText,
  monthChoices,
  stateText,
  type KpiDetail,
  type KpiVersion,
} from "@/lib/kpis";
import { getSession } from "@/lib/session";
import { kpiTypeLabel } from "@/lib/team-kpis";

import { BackLink } from "../back-link";
import {
  DiscardButton,
  ProgressForm,
  SendBackForm,
  StepButton,
} from "../kpi-actions";
import { HistoryTable, ProgressTable, VersionsTable } from "../kpi-lists";

/** A version's facts, as label and value; empty values are left out. */
function facts(version: KpiVersion): [string, string][] {
  const c = version.content;
  const rows: [string, string | null | undefined][] = [
    ["Kind", kpiTypeLabel(c.kpi_type)],
    ["Links to", version.parent?.path.join(" › ")],
    ["Weight", formatPercent(version.weight_percent) || null],
    ["Baseline", measureText(c.baseline, c.unit)],
    ["Threshold", measureText(c.threshold, c.unit)],
    ["Target", measureText(c.target, c.unit)],
    ["Stretch", measureText(c.stretch, c.unit)],
    ["Due date", c.due_date ? formatDay(c.due_date) : null],
    ["Evidence", c.evidence_source],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/** The note that came with the last move, when it still matters. */
function note(kpi: KpiDetail): { title: string; text: string } | null {
  const move = kpi.last_move;
  if (!move?.reason || kpi.status === "closed") return null;
  const who = move.actor?.display_name ?? "System";
  const text = `${who}, ${formatDateTime(move.acted_at)}`;
  if (kpi.status === "drafted") {
    return { title: "Sent back with a note", text };
  }
  if (kpi.status === "submitted") {
    return { title: "Reason for the change", text };
  }
  return { title: "The proposed change was declined", text };
}

/**
 * The month the progress form starts on: the one after the latest recorded,
 * never past this month; this month when nothing is recorded yet. Only a
 * starting choice: the person can pick any month and the backend decides.
 */
function nextMonth(planYear: number, rows: { period: string }[]): string {
  const now = new Date();
  const current =
    now.getFullYear() === planYear
      ? now.getMonth() + 1
      : now.getFullYear() > planYear
        ? 12
        : 1;
  const latest = rows.reduce(
    (max, row) => (row.period > max ? row.period : max),
    "",
  );
  const after = latest ? Number(latest.slice(5, 7)) + 1 : current;
  const month = Math.min(after, current, 12);
  return `${planYear}-${String(month).padStart(2, "0")}-01`;
}

// Each part sits on glass, never straight on the aurora (A-83).
const SECTION = "glass mb-6 rounded-2xl border p-5";
const SECTION_TITLE = "title-section mb-3";
const DISCLOSURE =
  "focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 font-medium outline-none focus-visible:ring-3 md:min-h-9";

/**
 * One KPI: what it says, its state, and what this person may do next. The
 * backend's `allowed_actions` decides every control shown here; versions and
 * history are folded away below.
 */
export default async function KpiPage(props: PageProps<"/kpis/[id]">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;
  const api = await apiClient();
  const kpi = found(
    await api.GET("/api/v1/perf/kpis/{kpi_id}", {
      params: { path: { kpi_id: id } },
    }),
  );

  const own = kpi.owner.person_ref === session.me.person_ref;
  const can = (action: string) => kpi.allowed_actions.includes(action);
  const change = kpi.status === "submitted" && kpi.in_force && kpi.pending;
  const current = kpi.current;
  const sentBack = note(kpi);
  const mayAgree = can("agree") || can("agree_change");
  const maySendBack = can("request_change") || can("decline_change");
  const unit = (kpi.in_force ?? current).content.unit ?? null;

  return (
    <>
      <BackLink
        href={
          own
            ? `/?year=${kpi.plan_year}`
            : `/?owner=${encodeURIComponent(kpi.owner.person_ref)}&year=${kpi.plan_year}`
        }
        label={own ? "My performance" : `${kpi.owner.display_name}'s KPIs`}
      />
      <header
        className="relative mb-8 flex items-start gap-5 rounded-2xl"
        data-seal
      >
        <span aria-hidden className="seal-sweep" />
        <div className="min-w-0 flex-1">
          <span
            aria-hidden
            className="bg-primary mb-3 block h-0.5 w-8 rounded-full"
          />
          <h1
            className="title-page text-balance [overflow-wrap:anywhere]"
            dir="auto"
          >
            <ViewTransition
              name={`kpi-name-${kpi.id}`}
              share="morph"
              default="none"
            >
              <span>{current.content.name}</span>
            </ViewTransition>
          </h1>
          <p className="text-muted-foreground mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <StatePill status={kpi.status} label={stateText(kpi)} />
            <span>
              KPI for {kpi.plan_year}
              {own ? "" : ", "}
              {own ? null : <span dir="auto">{kpi.owner.display_name}</span>}
            </span>
          </p>
        </div>
        {/* Progress only means something once the KPI is in force. */}
        {kpi.in_force ? (
          <div className="glass hidden shrink-0 flex-col items-center gap-1 rounded-2xl border px-4 py-3 sm:flex">
            {/* The ring of its card on My performance flies here (A-102). */}
            <ViewTransition
              name={`kpi-ring-${kpi.id}`}
              share="morph"
              default="none"
            >
              <span className="inline-flex">
                <ProgressRing
                  value={kpi.progress_percent}
                  size={84}
                  thickness={4.5}
                  label="Progress"
                />
              </span>
            </ViewTransition>
            <span className="text-ink-3 text-xs font-semibold">
              Latest against target
            </span>
          </div>
        ) : null}
      </header>

      {kpi.via_break_glass ? <BreakGlassNotice /> : null}

      {own && kpi.status === "submitted" ? (
        <div
          role="status"
          className="glass border-l-primary mb-6 max-w-2xl rounded-2xl border border-l-4 px-4 py-3"
          data-testid="kpi-next"
        >
          <p className="text-sm font-medium">
            {change
              ? "Your change is with your line manager"
              : "Sent to your line manager"}
          </p>
          {change ? null : (
            <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <Link
                href={`/kpis/new?year=${kpi.plan_year}`}
                className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 md:min-h-0"
              >
                Add another KPI
              </Link>
              <Link
                href={`/?year=${kpi.plan_year}`}
                className="inline-flex min-h-11 items-center underline underline-offset-4 md:min-h-0"
              >
                Back to My performance
              </Link>
            </p>
          )}
        </div>
      ) : null}

      {sentBack ? (
        <div
          className="glass border-l-warning mb-6 max-w-2xl rounded-2xl border border-l-4 px-4 py-3"
          data-testid="kpi-note"
        >
          <p className="text-sm font-medium">{sentBack.title}</p>
          <p
            className="mt-1 text-sm [overflow-wrap:anywhere] whitespace-pre-line"
            dir="auto"
          >
            {kpi.last_move?.reason}
          </p>
          <p className="text-muted-foreground mt-1 text-xs">{sentBack.text}</p>
        </div>
      ) : null}

      {change && kpi.in_force && kpi.pending ? (
        <Comparison inForce={kpi.in_force} proposed={kpi.pending} />
      ) : (
        <dl className="glass mb-10 grid max-w-2xl grid-cols-[auto_minmax(0,1fr)] gap-x-8 gap-y-2.5 rounded-2xl border p-5 text-sm">
          {facts(current).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="[overflow-wrap:anywhere] tabular-nums" dir="auto">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="-mt-6 mb-10 flex flex-wrap gap-x-6 gap-y-2">
        <Link
          href={`/cascade/kpi/${kpi.id}`}
          className="text-sm underline underline-offset-4"
        >
          Where it fits in the cascade
        </Link>
        {/* Feedback "from a KPI row" (section 6); what may be given is the backend's. */}
        <Link
          href={`/feedback/new?about=${encodeURIComponent(kpi.owner.person_ref)}&kpi=${kpi.id}${own ? "&kind=self_reflection" : ""}`}
          className="text-sm underline underline-offset-4"
        >
          {own ? "Write a self-reflection on it" : "Give feedback on it"}
        </Link>
        {can("ask_feedback") ? (
          <Link
            href={`/feedback/requests/new?kpi=${kpi.id}`}
            className="text-sm underline underline-offset-4"
          >
            Ask for feedback
          </Link>
        ) : null}
      </p>

      {kpi.check_ins.length > 0 ? (
        <section aria-labelledby="evidence-heading" className={SECTION}>
          <h2 id="evidence-heading" className={SECTION_TITLE}>
            Evidence from check-ins
          </h2>
          <ul className="divide-border max-w-2xl divide-y text-sm">
            {kpi.check_ins.map((evidence) => (
              <li
                key={evidence.check_in_id}
                className="flex flex-col gap-1 py-3"
              >
                <Link
                  href={`/check-ins/${evidence.check_in_id}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  Check-in with {evidence.manager.display_name}
                  {evidence.confirmed_at
                    ? `, confirmed ${formatDateTime(evidence.confirmed_at)}`
                    : ""}
                </Link>
                <span className="[overflow-wrap:anywhere]" dir="auto">
                  {evidence.went_well}
                </span>
                <span
                  className="text-muted-foreground [overflow-wrap:anywhere]"
                  dir="auto"
                >
                  To improve: {evidence.to_improve}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {can("edit") || can("submit") || can("discard") ? (
        <section aria-labelledby="draft-heading" className={SECTION}>
          <h2 id="draft-heading" className={SECTION_TITLE}>
            Your draft
          </h2>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            {can("submit") ? (
              <StepButton
                kpiId={kpi.id}
                step="submit"
                label="Submit to manager"
                pendingLabel="Sending…"
              />
            ) : null}
            {can("edit") ? (
              <Link
                href={`/kpis/${kpi.id}/edit`}
                className={buttonVariants({
                  variant: "outline",
                  className: "h-11 px-4 md:h-9",
                })}
              >
                Edit
              </Link>
            ) : null}
            {can("discard") ? <DiscardButton kpiId={kpi.id} /> : null}
          </div>
        </section>
      ) : null}

      {mayAgree || maySendBack ? (
        <section aria-labelledby="agree-heading" className={SECTION}>
          <h2 id="agree-heading" className={SECTION_TITLE}>
            {change ? "Agree or decline the change" : "Agree this KPI"}
          </h2>
          {mayAgree ? (
            <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start">
              <StepButton
                kpiId={kpi.id}
                step="agree"
                label={change ? "Agree the change" : "Agree"}
                pendingLabel="Agreeing…"
              />
              <Link
                href={`/kpis/${kpi.id}/edit?as=agree`}
                className={buttonVariants({
                  variant: "outline",
                  className: "h-11 px-4 md:h-9",
                })}
              >
                Edit and agree
              </Link>
            </div>
          ) : null}
          {maySendBack ? (
            <>
              {mayAgree ? (
                <h3 className="border-border title-sub mb-3 border-t pt-5">
                  {change
                    ? "Or decline it, with a note"
                    : "Or send it back, with a note"}
                </h3>
              ) : null}
              <SendBackForm kpiId={kpi.id} change={Boolean(change)} />
            </>
          ) : null}
        </section>
      ) : null}

      {kpi.in_force ? (
        <section aria-labelledby="progress-heading" className={SECTION}>
          <h2 id="progress-heading" className={SECTION_TITLE}>
            Monthly progress
          </h2>
          <ProgressTable rows={kpi.progress} unit={unit} />
          {can("record_progress") ? (
            <details className="mt-4" open={own}>
              <summary className={DISCLOSURE}>Record a month</summary>
              <div className="mt-4">
                <ProgressForm
                  kpiId={kpi.id}
                  months={monthChoices(kpi.plan_year)}
                  month={nextMonth(kpi.plan_year, kpi.progress)}
                  unit={unit}
                />
              </div>
            </details>
          ) : null}
        </section>
      ) : null}

      {can("propose_change") ? (
        <section aria-labelledby="change-heading" className={SECTION}>
          <h2 id="change-heading" className={SECTION_TITLE}>
            Mid-year change
          </h2>
          <Link
            href={`/kpis/${kpi.id}/edit?as=change`}
            className={buttonVariants({
              variant: "outline",
              className: "h-11 px-4 md:h-9",
            })}
          >
            Propose a change
          </Link>
        </section>
      ) : null}

      <section aria-label="Versions and history" className={SECTION}>
        <details>
          <summary className={DISCLOSURE}>
            Versions ({kpi.versions.length})
          </summary>
          <div className="mt-3 mb-6">
            <VersionsTable rows={kpi.versions} />
          </div>
        </details>
        <details data-tour="kpi-history">
          <summary className={DISCLOSURE}>
            History ({kpi.history.length})
          </summary>
          <div className="mt-3">
            <HistoryTable rows={kpi.history} />
          </div>
        </details>
      </section>
    </>
  );
}

/** A proposed mid-year change beside the version in force: every field, both values. */
function Comparison({
  inForce,
  proposed,
}: {
  inForce: KpiVersion;
  proposed: KpiVersion;
}) {
  const now = new Map(facts(inForce));
  const next = new Map(facts(proposed));
  const labels = [...new Set([...now.keys(), ...next.keys()])];
  const rows: [string, string, string][] = [
    ["KPI", inForce.content.name, proposed.content.name],
    ...labels.map(
      (label) =>
        [label, now.get(label) ?? "", next.get(label) ?? ""] as [
          string,
          string,
          string,
        ],
    ),
  ];
  return (
    <div className="mb-10 max-w-3xl">
      <Table>
        <TableCaption className="sr-only">
          The version in force and the proposed change
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Field</TableHead>
            <TableHead scope="col">In force</TableHead>
            <TableHead scope="col">Proposed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(([label, before, after]) => (
            <TableRow key={label}>
              <TableHead scope="row" className="text-muted-foreground">
                {label}
              </TableHead>
              <TableCell className="whitespace-normal tabular-nums" dir="auto">
                {before}
              </TableCell>
              <TableCell className="whitespace-normal tabular-nums" dir="auto">
                {after}
                {before !== after ? (
                  <span className="text-brand-strong ml-2 text-xs font-medium">
                    Changed
                  </span>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
