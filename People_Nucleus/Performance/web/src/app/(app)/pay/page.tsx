import { Search, X } from "lucide-react";
import Link from "next/link";

import { TabTransition } from "@/components/app-shell/page-transition";
import { EmptyState, LoadError, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/server";
import { formatDateTime, formatDay, formatMoney } from "@/lib/format";
import {
  APPLIES_LABELS,
  HOLD_TYPE_LABELS,
  PAY_TABS,
  holdStateLabel,
  tabsFor,
  windowText,
  type PayTab,
} from "@/lib/pay";
import { getSession } from "@/lib/session";
import { cn } from "@/lib/utils";

import { BonusTab } from "./bonus-tab";
import { DisputesTab } from "./disputes-tab";
import { PacksTab } from "./packs-tab";
import { ExportForm, LiftHoldForm, RaiseHoldForm } from "./pay-forms";
import { PayReviewTab } from "./pay-review-tab";
import { PayrollTab } from "./payroll-tab";
import { HoldsTable, PeopleTable, TotalsTable } from "./pay-tables";
import { SalaryReviewTab } from "./salary-review-tab";

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

const PANEL = "glass mb-8 flex flex-col gap-4 rounded-[14px] p-5";

/**
 * Pay (plan R3-1B; section 12; A-177): the pay records each person may see,
 * the totals, pay holds, the bonus (plan R3-3A) and the salary review's merit
 * matrix (plan R3-4A). Who sees what, the salary-review window and the
 * release dates are the backend's (the pay review desk and the salary letter,
 * plan R3-4B, the payroll file, plan R3-5A, pay disputes, plan R3-5B, and the
 * committee packs, plan R3-5C, too): this page shows the tabs and rows the API
 * returns, and every look at someone else's record is logged by the backend.
 */
export default async function PayPage(props: PageProps<"/pay">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const params = await props.searchParams;
  const api = await apiClient();
  const { data: overview } = await api.GET("/api/v1/pay");
  if (!overview) return <LoadError title="Pay could not be loaded" />;
  const tabs = tabsFor(overview);
  const asked = first(params.tab) as PayTab;
  const tab: PayTab | undefined = tabs.includes(asked) ? asked : tabs[0];

  const header = (
    <PageHeader
      title="Pay"
      description="Pay is kept apart from performance. You see only what section 12 lets you see, and every look at someone else's pay is logged."
    />
  );
  if (!tab) {
    return (
      <>
        {header}
        <EmptyState title="Nothing to show yet" scene="inbox">
          {overview.own_pay_released
            ? "There is no pay record for you."
            : "Your own pay shows here once the CPO releases it."}
        </EmptyState>
      </>
    );
  }

  let body;
  if (tab === "people") {
    body = await PeopleTab({
      person: first(params.person),
      canExport: overview.can_export,
    });
  } else if (tab === "totals") {
    const { data } = await api.GET("/api/v1/pay/totals");
    body = !data ? (
      <LoadError title="The totals could not be loaded" />
    ) : data.totals.length === 0 ? (
      <EmptyState title="No totals" scene="inbox">
        Nobody you may total has a pay record.
      </EmptyState>
    ) : (
      <TotalsTable rows={data.totals} />
    );
  } else if (tab === "bonus") {
    const year = Number(first(params.year)) || overview.bonus_year;
    const run = Number(first(params.run)) || undefined;
    body = year ? (
      await BonusTab({ year, run, person: first(params.person) })
    ) : (
      <EmptyState title="No plan year yet" scene="inbox">
        The bonus shows here once Rewards has started a plan year.
      </EmptyState>
    );
  } else if (tab === "salary-review") {
    const year = Number(first(params.year)) || overview.bonus_year;
    body = year ? (
      await SalaryReviewTab({
        year,
        build: Number(first(params.build)) || undefined,
        option: first(params.option) || undefined,
      })
    ) : (
      <EmptyState title="No plan year yet" scene="inbox">
        The salary review shows here once Rewards has started a plan year.
      </EmptyState>
    );
  } else if (tab === "pay-review") {
    const year = Number(first(params.year)) || overview.bonus_year;
    body = year ? (
      await PayReviewTab({
        year,
        sheet: first(params.sheet) || undefined,
        person: first(params.person) || undefined,
      })
    ) : (
      <EmptyState title="No plan year yet" scene="inbox">
        The pay review shows here once Rewards has started a plan year.
      </EmptyState>
    );
  } else if (tab === "payroll") {
    const year = Number(first(params.year)) || overview.bonus_year;
    body = year ? (
      await PayrollTab({ year, file: first(params.file) || undefined })
    ) : (
      <EmptyState title="No plan year yet" scene="inbox">
        The payroll shows here once Rewards has started a plan year.
      </EmptyState>
    );
  } else if (tab === "disputes") {
    const year = Number(first(params.year)) || overview.bonus_year;
    body = year ? (
      await DisputesTab({ year, person: first(params.person) || undefined })
    ) : (
      <EmptyState title="No plan year yet" scene="inbox">
        Pay disputes show here once Rewards has started a plan year.
      </EmptyState>
    );
  } else if (tab === "packs") {
    const year = Number(first(params.year)) || overview.bonus_year;
    body = year ? (
      await PacksTab({ year, pack: first(params.pack) || undefined })
    ) : (
      <EmptyState title="No plan year yet" scene="inbox">
        Committee packs show here once Rewards has started a plan year.
      </EmptyState>
    );
  } else {
    body = await HoldsTab({
      hold: first(params.hold),
      q: first(params.q).trim(),
      canRaise: overview.can_raise_holds,
    });
  }

  const shown = PAY_TABS.filter((t) => tabs.includes(t.id));
  return (
    <>
      {header}
      <p
        className="text-muted-foreground -mt-4 mb-6 text-sm"
        data-testid="review-window"
      >
        {windowText(overview)}
      </p>
      {shown.length > 1 ? (
        <nav
          aria-label="Pay"
          className="border-border mb-6 flex gap-1 overflow-x-auto border-b"
        >
          {shown.map((t, index) => (
            <Link
              key={t.id}
              href={`/pay?tab=${t.id}`}
              transitionTypes={[
                index > shown.findIndex((other) => other.id === tab)
                  ? "nav-lateral-right"
                  : "nav-lateral-left",
              ]}
              aria-current={t.id === tab ? "page" : undefined}
              className={cn(
                "focus-visible:ring-ring/50 -mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm outline-none focus-visible:ring-3 md:min-h-9",
                t.id === tab
                  ? "border-brand text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground border-transparent",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      ) : null}
      <TabTransition tab={tab}>{body}</TabTransition>
    </>
  );
}

function ClosePanel({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex size-11 items-center justify-center rounded-md outline-none focus-visible:ring-3 md:size-8"
    >
      <X aria-hidden className="size-4" />
    </Link>
  );
}

async function PeopleTab({
  person,
  canExport,
}: {
  person: string;
  canExport: boolean;
}) {
  const api = await apiClient();
  const [{ data: list }, detail] = await Promise.all([
    api.GET("/api/v1/pay/people"),
    person
      ? api.GET("/api/v1/pay/people/{person_ref}", {
          params: { path: { person_ref: person } },
        })
      : Promise.resolve(null),
  ]);
  if (!list) return <LoadError title="The pay records could not be loaded" />;
  const record = detail?.data;
  return (
    <div className="flex flex-col gap-6">
      {person && !record ? (
        <p role="status" className="text-muted-foreground text-sm">
          That pay record is not yours to see, or there is none.
        </p>
      ) : null}
      {record ? (
        <section aria-labelledby="pay-record-heading" className={PANEL}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="pay-record-heading"
                className="title-section break-words"
                dir="auto"
              >
                {record.person.display_name}
              </h2>
              <p className="text-muted-foreground text-sm">
                {[record.unit_name, record.grade].filter(Boolean).join(" · ")}
              </p>
            </div>
            <ClosePanel href="/pay?tab=people" label="Close the pay record" />
          </div>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Monthly base salary</dt>
              <dd className="font-medium tabular-nums">
                {formatMoney(record.monthly_base, record.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">FTE</dt>
              <dd className="tabular-nums">{record.fte}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-muted-foreground">You see it as</dt>
              <dd>{record.seen_as}</dd>
            </div>
          </dl>
          <div>
            <h3 className="mb-2 text-sm font-medium">Segments</h3>
            <ul className="flex flex-col gap-1 text-sm">
              {record.segment_list.map((s) => (
                <li key={s.starts_on} className="tabular-nums">
                  {formatDay(s.starts_on)} to{" "}
                  {s.ends_on ? formatDay(s.ends_on) : "now"}:{" "}
                  <span dir="auto">{s.unit_name}</span>, {s.grade}
                  {s.entity_name ? ` (${s.entity_name})` : ""}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-medium">Unpaid leave</h3>
            {record.unpaid_leave.length === 0 ? (
              <p className="text-muted-foreground text-sm">None.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm tabular-nums">
                {record.unpaid_leave.map((u) => (
                  <li key={u.starts_on}>
                    {formatDay(u.starts_on)} to {formatDay(u.ends_on)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null}
      {list.people.length === 0 ? (
        <EmptyState title="No pay records to show" scene="inbox">
          Managers see their line&apos;s pay only while the salary-review window
          is open.
        </EmptyState>
      ) : (
        <PeopleTable rows={list.people} selected={record?.person.person_ref} />
      )}
      {canExport ? (
        <section
          aria-labelledby="export-heading"
          className="mt-6 flex flex-col gap-3"
        >
          <h2 id="export-heading" className="title-section">
            Export
          </h2>
          <ExportForm />
        </section>
      ) : null}
    </div>
  );
}

async function HoldsTab({
  hold,
  q,
  canRaise,
}: {
  hold: string;
  q: string;
  canRaise: boolean;
}) {
  const api = await apiClient();
  const [{ data: list }, chosen, { data: found }] = await Promise.all([
    api.GET("/api/v1/pay/holds"),
    hold
      ? api.GET("/api/v1/pay/holds/{hold_id}", {
          params: { path: { hold_id: hold } },
        })
      : Promise.resolve(null),
    canRaise && q
      ? api.GET("/api/v1/pay/holds/candidates", { params: { query: { q } } })
      : Promise.resolve({ data: [] }),
  ]);
  if (!list) return <LoadError title="The pay holds could not be loaded" />;
  const open = chosen?.data;
  return (
    <div className="flex flex-col gap-6">
      {open ? (
        <section
          id={`hold-${open.id}`}
          aria-labelledby="hold-heading"
          className={PANEL}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2
                id="hold-heading"
                className="title-section break-words"
                dir="auto"
              >
                {open.person.display_name}
              </h2>
              <p className="text-muted-foreground text-sm">
                {APPLIES_LABELS[open.applies_to]} · {holdStateLabel(open)}
              </p>
            </div>
            <ClosePanel href="/pay?tab=holds" label="Close the hold" />
          </div>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Case</dt>
              <dd className="break-all" dir="auto">
                {open.case_reference} ({HOLD_TYPE_LABELS[open.hold_type]})
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Raised</dt>
              <dd>
                {open.raised_by.display_name},{" "}
                <span className="tabular-nums">
                  {formatDateTime(open.raised_at)}
                </span>
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Reason</dt>
              <dd className="break-words whitespace-pre-line" dir="auto">
                {open.reason}
              </dd>
            </div>
            {open.lifted_at ? (
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Lifted</dt>
                <dd className="break-words" dir="auto">
                  {open.lifted_by?.display_name},{" "}
                  <span className="tabular-nums">
                    {formatDateTime(open.lifted_at)}
                  </span>
                  : {open.lift_reason}
                </dd>
              </div>
            ) : null}
          </dl>
          {open.allowed_actions.includes("lift") ? (
            <LiftHoldForm holdId={open.id} />
          ) : null}
        </section>
      ) : null}
      {list.holds.length === 0 ? (
        <EmptyState title="No pay holds" scene="check">
          A hold stops a person&apos;s bonus or increment being released. It is
          still calculated.
        </EmptyState>
      ) : (
        <HoldsTable rows={list.holds} selected={open?.id} />
      )}
      {canRaise ? (
        <section
          aria-labelledby="raise-heading"
          className="mt-6 flex flex-col gap-4"
        >
          <h2 id="raise-heading" className="title-section">
            Put pay on hold
          </h2>
          <form
            method="get"
            role="search"
            aria-label="Find the person"
            className="flex max-w-xl flex-col gap-2"
          >
            <input type="hidden" name="tab" value="holds" />
            <Label htmlFor="hold-person-search">Find the person</Label>
            <div className="flex gap-2">
              <Input
                id="hold-person-search"
                name="q"
                type="search"
                defaultValue={q}
                autoComplete="off"
                placeholder="Name or reference"
                className="h-11 md:h-9"
              />
              <Button type="submit" variant="outline" className="h-11 md:h-9">
                <Search aria-hidden />
                Find
              </Button>
            </div>
          </form>
          {!q ? null : !found || found.length === 0 ? (
            <EmptyState title={`Nobody found for “${q}”`} scene="search">
              Try part of their name, or their reference.
            </EmptyState>
          ) : (
            <RaiseHoldForm candidates={found} />
          )}
        </section>
      ) : null}
    </div>
  );
}
