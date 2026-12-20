import { ChevronDown } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { EmptyState, LoadError } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { formatDateTime, formatMoney } from "@/lib/format";
import {
  COMMITTEES,
  COMMITTEE_NOTES,
  ELEMENT_LABELS,
  STATUS_LABELS,
  groupLabel,
  packTitle,
  packsHref,
  sectionStatuses,
  type PackDetail,
  type PackFigures,
  type PackLetterCounts,
  type Packs,
  type SectionStatus,
} from "@/lib/packs";
import { cn } from "@/lib/utils";

import { DownloadPackForm, MakePackForm } from "./packs-forms";
import {
  CellsTable,
  CompGroupsTable,
  CompPeopleTable,
  EltRatingsTable,
  FairnessTable,
  OptionsTable,
  PacksTable,
  PaidTable,
  PoolTable,
  SharesTable,
  fairnessRows,
  type ShareRow,
} from "./packs-table";

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";
const CHIP =
  "focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-full border px-3 text-sm outline-none focus-visible:ring-3 md:min-h-8";
const STATUS_TONE: Record<SectionStatus, string> = {
  final: "bg-success-tint text-success",
  not_final: "bg-warning-tint text-warning",
  missing: "bg-muted text-muted-foreground",
};

/**
 * Pay > Committee packs (plan R3-5C; plain BRD section 14, item 18;
 * Developer BRD UX-08 and ASR-11 *; A-298 to A-306). Rewards or the CPO
 * makes a pack for the Board, the People Committee or VEON RemCo once the
 * year's ratings and published scorecards are locked; Rewards, the CPO and
 * the Group CEO read every pack, the People Committee its own. Each pack
 * shows its figures as they stood when it was made, each section with its
 * status; a download asks a reason. Who sees which pack, and every figure,
 * are the API's.
 */
export async function PacksTab({
  year,
  pack,
}: {
  year: number;
  pack?: string;
}) {
  const api = await apiClient();
  const { data: packs } = await api.GET("/api/v1/pay/packs/{plan_year}", {
    params: { path: { plan_year: year } },
  });
  if (!packs) {
    return (
      <LoadError title="The committee packs could not be loaded">
        That plan year is not there, or not yours to see.
      </LoadError>
    );
  }
  const chosen = packs.packs.find((p) => p.id === pack)?.id;
  const { data: shown } = chosen
    ? await api.GET("/api/v1/pay/packs/{plan_year}/{pack_id}", {
        params: { path: { plan_year: year, pack_id: chosen } },
      })
    : { data: undefined };
  return (
    <div className="flex flex-col gap-6">
      <YearChips packs={packs} />
      {packs.can_make ? <MakePanel packs={packs} /> : null}
      <section aria-labelledby="packs-heading" className="flex flex-col gap-3">
        <h2 id="packs-heading" className="title-section">
          Packs for {packs.plan_year}
        </h2>
        {packs.packs.length ? (
          <PacksTable rows={packs.packs} year={year} selected={chosen} />
        ) : (
          <EmptyState
            title={`No pack for ${packs.plan_year} yet`}
            scene="inbox"
          >
            {packs.can_make
              ? "A pack is made here once the year's ratings and every published scorecard are locked."
              : "A pack shows here once Rewards or the CPO has made one for your committee."}
          </EmptyState>
        )}
      </section>
      {chosen && !shown ? (
        <LoadError title="That pack could not be loaded" />
      ) : null}
      {shown ? <PackPanel detail={shown} /> : null}
    </div>
  );
}

function YearChips({ packs }: { packs: Packs }) {
  return packs.years.length > 1 ? (
    <nav aria-label="Plan year" className="flex flex-wrap gap-2">
      {packs.years.map((y) => (
        <Link
          key={y}
          href={packsHref(y)}
          aria-current={y === packs.plan_year ? "page" : undefined}
          className={cn(
            CHIP,
            y === packs.plan_year
              ? "border-brand text-foreground font-medium"
              : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {y}
        </Link>
      ))}
    </nav>
  ) : null;
}

/** For Rewards and the CPO: what keeps a pack from being made, or the form. */
function MakePanel({ packs }: { packs: Packs }) {
  return (
    <section
      aria-labelledby="make-heading"
      className={PANEL}
      data-testid="make-pack"
    >
      <h2 id="make-heading" className="title-section">
        Make a pack
      </h2>
      {packs.not_ready.length ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            A pack is made once the year&apos;s ratings and every published
            scorecard are locked.
          </p>
          <ul
            className="text-muted-foreground flex list-disc flex-col gap-1 pl-5 text-sm"
            data-testid="pack-not-ready"
          >
            {packs.not_ready.map((b) => (
              <li key={b.check}>{b.message}</li>
            ))}
          </ul>
        </div>
      ) : (
        <MakePackForm year={packs.plan_year} committees={COMMITTEES} />
      )}
    </section>
  );
}

/** One pack: who made it and why, its six sections and the download. */
function PackPanel({ detail }: { detail: PackDetail }) {
  const figures = detail.figures;
  const bodies: Record<keyof PackFigures, ReactNode> = {
    bonus_pool: <BonusPool section={figures.bonus_pool} />,
    ratings: <Ratings section={figures.ratings} />,
    merit_matrix: <MeritMatrix section={figures.merit_matrix} />,
    fairness: <Fairness section={figures.fairness} />,
    cycle: <Cycle section={figures.cycle} />,
    total_compensation: (
      <TotalCompensation section={figures.total_compensation} />
    ),
  };
  return (
    <section
      id={`pack-${detail.id}`}
      aria-labelledby="pack-heading"
      className={PANEL}
      data-testid="pack-panel"
    >
      <div className="flex flex-col gap-1">
        <h2 id="pack-heading" className="title-section">
          {packTitle(detail)}, plan year {detail.plan_year}
        </h2>
        <p className="text-muted-foreground text-sm">
          {COMMITTEE_NOTES[detail.committee]} The figures are as they stood when
          the pack was made.
        </p>
      </div>
      {!detail.intact ? (
        <p
          role="alert"
          className="border-danger bg-danger-tint text-danger rounded-lg border px-3 py-2 text-sm"
        >
          These figures no longer match the SHA-256 kept when the pack was made.
          The pack cannot be downloaded; tell the CPO.
        </p>
      ) : null}
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Made</dt>
          <dd>
            <span dir="auto">{detail.made_by.display_name}</span>,{" "}
            <span className="tabular-nums">
              {formatDateTime(detail.made_at)}
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">What it is for</dt>
          <dd className="[overflow-wrap:anywhere]" dir="auto">
            {detail.purpose}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Figures SHA-256</dt>
          <dd className="font-mono text-xs break-all">
            {detail.figures_sha256}
          </dd>
        </div>
      </dl>
      <div className="flex flex-col gap-3">
        {sectionStatuses(detail.statuses).map((s) => (
          <SectionPanel
            key={s.key}
            id={s.key}
            title={s.title}
            status={s.status}
            words={figures[s.key].words}
          >
            {bodies[s.key]}
          </SectionPanel>
        ))}
      </div>
      {detail.intact ? (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="text-sm font-medium">Download</h3>
          <DownloadPackForm year={detail.plan_year} packId={detail.id} />
        </div>
      ) : null}
    </section>
  );
}

/** A section folded away, its status always in words (not colour alone). */
function SectionPanel({
  id,
  title,
  status,
  words,
  children,
}: {
  id: string;
  title: string;
  status: SectionStatus;
  words: string;
  children: ReactNode;
}) {
  return (
    <details
      className="group border-border rounded-[14px] border"
      data-testid={`pack-section-${id}`}
    >
      <summary className="focus-visible:ring-ring/50 flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-[14px] px-4 py-2 outline-none focus-visible:ring-3 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{title}</span>
          <span className="text-muted-foreground line-clamp-1 text-sm group-open:hidden">
            {words}
          </span>
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium",
            STATUS_TONE[status],
          )}
          data-testid="section-status"
        >
          {STATUS_LABELS[status]}
        </span>
        <ChevronDown
          aria-hidden
          className="text-muted-foreground size-4 shrink-0 transition-transform duration-200 ease-out group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-4 px-4 pb-4">
        <p className="text-sm [overflow-wrap:anywhere]">{words}</p>
        {children}
      </div>
    </details>
  );
}

function Count({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

const COUNTS = "grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4";

// ---- the sections ---------------------------------------------------------------

function BonusPool({ section }: { section: PackFigures["bonus_pool"] }) {
  if (!section.pools.length && !section.paid.length) return null;
  const decisions = section.pools.flatMap((p) =>
    p.decision ? [{ currency: p.currency, ...p.decision }] : [],
  );
  return (
    <>
      {section.pools.length ? <PoolTable rows={section.pools} /> : null}
      {decisions.length ? (
        <div className="flex flex-col gap-1 text-sm">
          <h4 className="font-medium">
            The CPO&apos;s decision on what remains
          </h4>
          <ul className="flex flex-col gap-1">
            {decisions.map((d) => (
              <li
                key={d.currency}
                className="[overflow-wrap:anywhere]"
                dir="auto"
              >
                {d.currency}: {d.decision} ({d.decided_by ?? "not named"},{" "}
                {d.decided_on}): {d.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {section.paid.length ? (
        <PaidTable
          rows={section.paid}
          caption="The bonus of the run, per currency"
        />
      ) : null}
    </>
  );
}

function Ratings({ section }: { section: PackFigures["ratings"] }) {
  if (!section.overall) return null;
  const rows: ShareRow[] = [
    ...section.overall.shares.map((s) => ({
      ...s,
      id: `all:${s.code}`,
      group: groupLabel({}),
    })),
    ...section.units.flatMap((u) =>
      u.shares.map((s) => ({
        ...s,
        id: `${u.unit_ref}:${s.code}`,
        group: groupLabel(u),
      })),
    ),
  ];
  return (
    <>
      <p className="text-muted-foreground text-sm">
        {section.targets_set
          ? `Against the agreed curve, with a tolerance of ${section.tolerance} points; groups under ${section.min_people} people are not measured.`
          : "No agreed curve is set for the year: the shares are shown without one."}{" "}
        {section.overall.not_proposed
          ? `${section.overall.not_proposed} of ${section.overall.rated} rated people had no rating proposed.`
          : null}
      </p>
      <SharesTable rows={rows} />
      {section.elt.length ? (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">ELT members</h4>
          <EltRatingsTable rows={section.elt} />
        </div>
      ) : null}
    </>
  );
}

function MeritMatrix({ section }: { section: PackFigures["merit_matrix"] }) {
  if (!section.budgets.length) return null;
  return (
    <>
      {section.budgets.map((b) => {
        const head = `${b.entity_name} (${b.currency})`;
        return (
          <div
            key={`${b.entity_ref}:${b.currency}`}
            className="flex flex-col gap-3"
          >
            <h4
              className="text-sm font-medium [overflow-wrap:anywhere]"
              dir="auto"
            >
              {b.status === "approved"
                ? `${head}: option ${b.option} of build ${b.build_no}, approved by ${b.approved_by ?? "not named"} on ${b.approved_on}`
                : `${head}: build ${b.build_no}, waiting for the CPO's approval`}
            </h4>
            <dl className={COUNTS}>
              <Count
                label="Budget"
                value={formatMoney(b.budget_minor, b.currency)}
              />
              {b.status === "approved" ? (
                <>
                  <Count
                    label="Spend"
                    value={
                      b.spend_minor === null || b.spend_minor === undefined
                        ? ""
                        : formatMoney(b.spend_minor, b.currency)
                    }
                  />
                  <Count label="People" value={b.people ?? ""} />
                  <Count
                    label="Lifted to a minimum"
                    value={b.lifted_by_floor ?? ""}
                  />
                </>
              ) : null}
            </dl>
            {b.status === "approved" ? (
              <CellsTable
                rows={b.cells.map((c) => ({
                  ...c,
                  id: `${c.grade_band}:${c.rating}:${c.cr_band}`,
                  currency: b.currency,
                }))}
                caption={`The approved matrix for ${head}`}
              />
            ) : (
              <OptionsTable
                rows={b.options.map((o) => ({ ...o, currency: b.currency }))}
                caption={`The options for ${head}`}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function Fairness({ section }: { section: PackFigures["fairness"] }) {
  return (
    <>
      {section.reports.map((item) => (
        <div key={item.kind} className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">
            {item.kind === "ratings" ? "Ratings" : "Increments"}:{" "}
            {STATUS_LABELS[item.status]}
          </h4>
          <p className="text-muted-foreground text-sm">{item.words}</p>
          {item.report ? (
            <FairnessTable rows={fairnessRows(item.report)} kind={item.kind} />
          ) : null}
        </div>
      ))}
    </>
  );
}

function letterRow(label: string, found: PackLetterCounts | null | undefined) {
  return (
    <tr key={label} className="border-border border-t">
      <th scope="row" className="py-2 pr-4 text-left font-normal">
        {label}
      </th>
      {found ? (
        <>
          <td className="py-2 pr-4 text-right tabular-nums">{found.letters}</td>
          <td className="py-2 pr-4 text-right tabular-nums">{found.shown}</td>
          <td className="py-2 pr-4 text-right tabular-nums">
            {found.kept_back}
          </td>
          <td className="py-2 text-right tabular-nums">{found.acknowledged}</td>
        </>
      ) : (
        <td colSpan={4} className="text-muted-foreground py-2">
          Not yet
        </td>
      )}
    </tr>
  );
}

function Cycle({ section }: { section: PackFigures["cycle"] }) {
  const r = section.ratings;
  const bonus = section.bonus;
  const inc = section.increments;
  return (
    <>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">Ratings</h4>
        <dl className={COUNTS}>
          <Count label="In scope (with a manager)" value={r.in_scope} />
          <Count label="Left out by the HRBP" value={r.left_out} />
          <Count label="Rated" value={r.rated} />
          <Count label="Acknowledged" value={r.acknowledged} />
          <Count label="Disputes raised" value={r.disputes_raised} />
          <Count label="Disputes decided" value={r.disputes_decided} />
          <Count label="Disputes open" value={r.disputes_open} />
        </dl>
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">Bonus</h4>
        {bonus ? (
          <>
            <dl className={COUNTS}>
              <Count label="Run" value={bonus.run_no} />
              <Count label="Eligible" value={bonus.eligible} />
              <Count label="Calculated" value={bonus.calculated} />
              <Count label="Not calculated" value={bonus.not_calculated} />
              <Count
                label="Kept from release"
                value={bonus.kept_back ?? "Not yet"}
              />
              <Count label="Paid in a payroll file" value={bonus.paid} />
            </dl>
            {bonus.totals.length ? (
              <PaidTable
                rows={bonus.totals}
                caption="The bonus total per currency"
              />
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            No final bonus run yet.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">Increments</h4>
        {inc ? (
          <>
            <dl className={COUNTS}>
              <Count label="Pay review" value={inc.desk_no} />
              <Count label="Signed off" value={inc.signed_off ? "Yes" : "No"} />
              <Count label="People" value={inc.people} />
              <Count label="Promoted" value={inc.promoted} />
            </dl>
            {inc.by_currency.map((c) => (
              <dl key={c.currency} className={COUNTS}>
                <Count
                  label={`Merit budget, annual (${c.currency})`}
                  value={formatMoney(c.budget_minor, c.currency)}
                />
                <Count
                  label={`Merit spend, annual (${c.currency})`}
                  value={formatMoney(c.spend_minor, c.currency)}
                />
                <Count
                  label={`Promotions (${c.currency})`}
                  value={c.promoted}
                />
                <Count
                  label={`Promotions, monthly (${c.currency})`}
                  value={formatMoney(c.promotion_monthly_minor, c.currency)}
                />
              </dl>
            ))}
          </>
        ) : (
          <p className="text-muted-foreground text-sm">No pay review yet.</p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">Letters</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Letters</caption>
            <thead>
              <tr className="text-muted-foreground">
                <th scope="col" className="py-2 pr-4 text-left font-normal">
                  Letter
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-normal">
                  Letters
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-normal">
                  Shown
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-normal">
                  Kept back
                </th>
                <th scope="col" className="py-2 text-right font-normal">
                  Acknowledged
                </th>
              </tr>
            </thead>
            <tbody>
              {letterRow("Bonus", section.bonus_letters)}
              {letterRow("Salary", section.salary_letters)}
            </tbody>
          </table>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">Payroll files</h4>
        {section.payroll.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {section.payroll.map((p) => (
              <li key={p.element} className="tabular-nums">
                {ELEMENT_LABELS[p.element]}: {p.files}{" "}
                {p.files === 1 ? "file" : "files"}, {p.approved} approved,{" "}
                {p.reconciled} reconciled
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">No payroll file yet.</p>
        )}
      </div>
    </>
  );
}

function TotalCompensation({
  section,
}: {
  section: PackFigures["total_compensation"];
}) {
  const payReview = section.pay_review;
  return (
    <>
      <p className="text-muted-foreground text-sm">
        Annual base is the monthly base × 12 × FTE. Long-term incentives,
        commission and allowances are not in this system.
      </p>
      {section.currencies.map((c) => (
        <div key={c.currency} className="flex flex-col gap-3">
          {c.elt.length ? (
            <div className="flex flex-col gap-2">
              <h4 className="text-sm font-medium">
                ELT members ({c.currency})
              </h4>
              <CompPeopleTable
                rows={c.elt.map((p) => ({
                  ...p,
                  currency: c.currency,
                  payReview,
                }))}
                caption={`ELT members' pay (${c.currency})`}
              />
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <h4 className="text-sm font-medium">
              By entity and grade band ({c.currency})
            </h4>
            <CompGroupsTable
              rows={c.groups.map((g) => ({
                ...g,
                id: `${g.entity_ref}:${g.grade_band ?? "none"}`,
                currency: c.currency,
                payReview,
              }))}
              caption={`Pay by entity and grade band (${c.currency})`}
            />
            <dl className={COUNTS}>
              <Count label="People" value={c.total.people} />
              <Count
                label="Annual base after"
                value={formatMoney(c.total.new_annual_base_minor, c.currency)}
              />
              <Count
                label="Bonus"
                value={formatMoney(c.total.bonus_minor, c.currency)}
              />
              <Count
                label="Total"
                value={formatMoney(c.total.total_minor, c.currency)}
              />
            </dl>
          </div>
        </div>
      ))}
    </>
  );
}
