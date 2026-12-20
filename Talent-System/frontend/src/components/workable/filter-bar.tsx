"use client";
/**
 * Filter bar for the candidate workspace.
 *
 * Two tiers on purpose. Quick chips cover what a recruiter reaches for every
 * day and are one click; everything else lives behind "All filters" so the
 * common path stays fast and the long tail is still reachable. Options come
 * from the server with counts, so a stage nobody remembers still appears if it
 * exists in ten years of history.
 */
import * as React from "react";
import { Search, SlidersHorizontal, X, Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type Filters = Record<string, any>;

export type Facets = {
  stage?: { value: string; n: number }[];
  stage_kind?: { value: string; n: number }[];
  source?: { value: string; n: number }[];
  reason?: { value: string; n: number }[];
  job_title?: { value: string; n: number }[];
  years?: { value: number; n: number }[];
};

const QUICK: { key: string; value: any; label: string; tone?: string }[] = [
  { key: "hired", value: "true", label: "Hired", tone: "success" },
  { key: "offered", value: "true", label: "Offered", tone: "info" },
  { key: "stage_kind", value: "interview", label: "In interview", tone: "info" },
  { key: "silver_medallist", value: "true", label: "Silver medallists", tone: "ai" },
  { key: "repeat_applicant", value: "true", label: "Repeat applicants" },
  { key: "disqualified", value: "true", label: "Rejected", tone: "danger" },
];

const LABELS: Record<string, string> = {
  search: "Search", job_title: "Role", stage: "Stage", stage_kind: "Stage type",
  source: "Source", source_detail: "Source detail", reason: "Rejection reason",
  name: "Name", email: "Email", phone: "Phone", domain: "Domain", outlet: "Outlet",
  hired: "Hired", offered: "Offered", disqualified: "Rejected", sourced: "Sourced",
  has_email: "Has email", has_phone: "Has phone", year: "Year",
  applied_from: "Applied after", applied_to: "Applied before",
  hired_from: "Hired after", hired_to: "Hired before",
  updated_from: "Updated after", silver_medallist: "Silver medallist",
  repeat_applicant: "Repeat applicant", job: "Job code",
};

export function FilterBar({
  filters, onChange, facets, total,
}: {
  filters: Filters;
  onChange: (f: Filters) => void;
  facets: Facets;
  total?: number;
}) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(filters.search || "");

  // Debounced: each keystroke is a query across 1.58M rows.
  React.useEffect(() => {
    const t = setTimeout(() => {
      if ((filters.search || "") !== draft) set("search", draft || undefined);
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const set = (k: string, v: any) => {
    const next = { ...filters };
    if (v === undefined || v === "" || v === null) delete next[k];
    else next[k] = v;
    onChange(next);
  };

  const active = Object.entries(filters).filter(([, v]) => v !== undefined && v !== "");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[280px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search name, email, phone or role…"
            className="h-9 w-full rounded-md border border-input bg-card pl-9 pr-3 text-sm outline-none transition-colors focus:border-foreground/30"
          />
        </div>
        <Button
          variant={open ? "default" : "outline"} size="sm"
          onClick={() => setOpen((v) => !v)} className="h-9">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          All filters
          {active.length > 0 && (
            <span className="ml-1 rounded bg-foreground/10 px-1.5 text-xs tabular-nums">
              {active.length}
            </span>
          )}
        </Button>
        {active.length > 0 && (
          <Button variant="ghost" size="sm" className="h-9" onClick={() => onChange({})}>
            Clear all
          </Button>
        )}
      </div>

      {/* Quick chips — the everyday path */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK.map((q) => {
          const on = String(filters[q.key] ?? "") === String(q.value);
          return (
            <button
              key={q.label}
              onClick={() => set(q.key, on ? undefined : q.value)}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                on
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground",
              )}
            >
              {on && <Check className="mr-1 inline h-3 w-3" />}
              {q.label}
            </button>
          );
        })}
      </div>

      {/* Active filters, individually removable */}
      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {active.map(([k, v]) => (
            <span key={k}
              className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
              <span className="text-muted-foreground">{LABELS[k] ?? k}:</span>
              <span className="font-medium">{String(v)}</span>
              <button onClick={() => set(k, undefined)}
                      className="ml-0.5 text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          {total != null && (
            <span className="ml-1 text-xs text-muted-foreground tabular-nums">
              {total.toLocaleString()} matching
            </span>
          )}
        </div>
      )}

      {open && (
        <div className="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3">
          <Select label="Role" value={filters.job_title} options={facets.job_title}
                  onChange={(v: any) => set("job_title", v)} />
          <Select label="Stage" value={filters.stage} options={facets.stage}
                  onChange={(v: any) => set("stage", v)} />
          <Select label="Stage type" value={filters.stage_kind} options={facets.stage_kind}
                  onChange={(v: any) => set("stage_kind", v)} />
          <Select label="Source" value={filters.source} options={facets.source}
                  onChange={(v: any) => set("source", v)} />
          <Select label="Rejection reason" value={filters.reason} options={facets.reason}
                  onChange={(v: any) => set("reason", v)} />
          <Select label="Year applied" value={filters.year}
                  options={(facets.years || []).map((y) => ({ value: String(y.value), n: y.n }))}
                  onChange={(v: any) => set("year", v)} />

          <Text label="Name contains" value={filters.name} onChange={(v: any) => set("name", v)} />
          <Text label="Email contains" value={filters.email} onChange={(v: any) => set("email", v)} />
          <Text label="Phone contains" value={filters.phone} onChange={(v: any) => set("phone", v)} />

          <DateField label="Applied after" value={filters.applied_from}
                     onChange={(v: any) => set("applied_from", v)} />
          <DateField label="Applied before" value={filters.applied_to}
                     onChange={(v: any) => set("applied_to", v)} />
          <DateField label="Hired after" value={filters.hired_from}
                     onChange={(v: any) => set("hired_from", v)} />

          <Tri label="Has email" value={filters.has_email} onChange={(v: any) => set("has_email", v)} />
          <Tri label="Has phone" value={filters.has_phone} onChange={(v: any) => set("has_phone", v)} />
          <Tri label="Sourced (not inbound)" value={filters.sourced}
               onChange={(v: any) => set("sourced", v)} />

          {/* Being explicit about what the data cannot answer is more useful
              than hiding the control and looking like a missing feature. */}
          <div className="sm:col-span-2 lg:col-span-3 rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
            Department, location, salary, skills and years of experience are not
            filterable for historical Workable candidates — those fields are not in
            the extract, because the <code>/jobs</code> endpoint is denied to the
            current API token.
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: any) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus:border-foreground/30";

function Select({ label, value, options, onChange }: any) {
  return (
    <Field label={label}>
      <div className="relative">
        <select value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)}
                className={cn(inputCls, "appearance-none pr-8")}>
          <option value="">Any</option>
          {(options || []).map((o: any) => (
            <option key={o.value} value={o.value}>
              {o.value} ({Number(o.n).toLocaleString()})
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      </div>
    </Field>
  );
}

function Text({ label, value, onChange }: any) {
  return (
    <Field label={label}>
      <input value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)}
             className={inputCls} placeholder="Any" />
    </Field>
  );
}

function DateField({ label, value, onChange }: any) {
  return (
    <Field label={label}>
      <input type="date" value={value ?? ""}
             onChange={(e) => onChange(e.target.value || undefined)} className={inputCls} />
    </Field>
  );
}

function Tri({ label, value, onChange }: any) {
  const opts = [
    { v: undefined, t: "Any" }, { v: "true", t: "Yes" }, { v: "false", t: "No" },
  ];
  return (
    <Field label={label}>
      <div className="flex h-9 rounded-md border border-input p-0.5">
        {opts.map((o) => (
          <button key={o.t} onClick={() => onChange(o.v)}
            className={cn("flex-1 rounded text-xs font-medium transition-colors",
              String(value ?? "") === String(o.v ?? "")
                ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
            {o.t}
          </button>
        ))}
      </div>
    </Field>
  );
}
