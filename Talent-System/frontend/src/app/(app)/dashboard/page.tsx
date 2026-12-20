"use client";

/**
 * HR dashboard — "Overview".
 *
 * Mirrors the information the HR team tracks in their existing summary board
 * (headcount KPIs, hiring by division, open jobs by grade, closed-by-grade,
 * internal vs external, gender split, hiring reason, current hiring stage, new
 * hire attrition) and keeps the valuable "Hires by source" breakdown — all in
 * our own card/theme look.
 *
 * Year + Division filters recompute the figures; the four separate pie charts
 * are consolidated into one "Composition" donut with a breakdown switch, and
 * time-to-hire is shown as a monthly line chart.
 */
import * as React from "react";
import { Download, ChevronDown, Briefcase, UserPlus, UserMinus, PauseCircle, Clock, Info, X } from "lucide-react";
import { getRole } from "@/lib/api";
import { isLineManager } from "@/config/nav";
import { ManagerDashboard } from "@/components/dashboard/manager-dashboard";

/* ── data-accent palette (surfaces come from theme tokens) ─────────────────── */
const C = {
  indigo: "#B5195A", violet: "#7E3C9E", purple: "#D0589C", sky: "#2F78C4",
  emerald: "#1E9E64", amber: "#C77D0E", rose: "#DD5A3C", slate: "#9A8A95",
  teal: "#009A84",
};
const GREEN = C.emerald, AMBER = C.amber, RED = C.rose;
// JazzWorld chart order (validated for colour-blind separation): crimson,
// amber, teal, plum, coral, blue, green, pink.
const PALETTE = [C.indigo, C.amber, C.teal, C.violet, C.rose, C.sky, "#5B9A2A", C.purple];

const DIVISIONS = ["Deodar", "Software & Data", "Technology", "Commercial", "Finance"] as const;
type Division = (typeof DIVISIONS)[number] | "All";
// rough share of activity per division — lets the Division filter scale figures
const DIV_WEIGHT: Record<string, number> = {
  "Deodar": 0.30, "Software & Data": 0.25, "Technology": 0.21, "Commercial": 0.16, "Finance": 0.08,
};

export default function DashboardPage() {
  // Line managers and HODs get their own dashboard; HR keeps the overview.
  // Wait for the role so a manager never sees the HR board flash first.
  const [role, setRole] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => { setRole(getRole()); }, []);
  if (role === undefined) return null;
  if (isLineManager(role)) return <ManagerDashboard />;
  return <HrOverview />;
}

function HrOverview() {
  const [year, setYear] = React.useState("2025");
  const [division, setDivision] = React.useState<Division>("All");

  const yearF = year === "2025" ? 1 : 0.88;
  const divF = division === "All" ? 1 : (DIV_WEIGHT[division] ?? 1);
  const countF = yearF * divF;
  const tatShift = year === "2025" ? 0 : 6;

  const kpis: KpiT[] = [
    { label: "Open jobs", value: r(29 * countF), sub: division === "All" ? "across 5 divisions" : `in ${division}`, icon: Briefcase, tone: C.indigo,
      explain: "Distinct requisitions open right now — counted once each, even when a role carries several headcount." },
    { label: "Total open positions", value: r(41 * countF), sub: "incl. multi-headcount", icon: Briefcase, tone: C.violet,
      explain: "Every vacant seat to fill. One requisition can hold several headcount, so this runs above open jobs." },
    { label: "New hires", value: r(27 * countF), sub: `YTD ${year}`, icon: UserPlus, tone: C.emerald,
      explain: "People who joined year-to-date — a read on how much the pipeline is actually delivering." },
    { label: "Leavers", value: r(21 * countF), sub: `YTD ${year}`, icon: UserMinus, tone: C.rose,
      explain: "People who left year-to-date. Against new hires, it shows net headcount movement." },
    { label: "On hold", value: r(3 * countF), sub: "paused requisitions", icon: PauseCircle, tone: C.amber,
      explain: "Requisitions approved but paused by the business — e.g. awaiting budget sign-off." },
    { label: "Avg time to hire", value: `${38 + tatShift}d`, sub: year === "2025" ? "↓ 6d vs 2024" : "↑ 6d vs 2023", icon: Clock, tone: C.sky,
      explain: "Average days from a role opening to an accepted offer. Lower means faster hiring." },
  ];

  // Hiring-by-division: always the full breakdown (year-scaled), selected one highlighted.
  const hiringByDivision: Bar[] = DIVISIONS.map((d, i) => ({
    label: d,
    value: r(HIRING_BY_DIVISION_BASE[d] * yearF),
    color: division === "All" ? PALETTE[i % PALETTE.length] : d === division ? C.indigo : C.slate,
    dim: division !== "All" && d !== division,
  }));

  const openByGrade = scaleBars(OPEN_BY_GRADE, countF);
  const attrition = scaleBars(ATTRITION, countF);
  const stage = scaleBars(HIRING_STAGE, countF);
  const tatTrend = (year === "2025" ? TAT_MONTHLY : TAT_MONTHLY.map((v) => v + tatShift));

  return (
    <div className="space-y-6">
      {/* Filter bar (working) */}
      <div data-tour="dash-filters" className="flex flex-wrap items-center justify-end gap-2">
        <FilterSelect label="Year" value={year} onChange={setYear} options={["2025", "2024"]} />
        <FilterSelect label="Division" value={division} onChange={(v) => setDivision(v as Division)} options={["All", ...DIVISIONS]} />
        <button className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted">
          <Download className="h-4 w-4" /> Export
        </button>
      </div>

      {/* KPI summary */}
      <section data-tour="dashboard-kpis" className="grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => <Kpi key={k.label} {...k} />)}
      </section>

      {/* Row: Hiring by division · Open jobs by grade · New hire attrition */}
      <section data-tour="dash-breakdown" className="grid auto-rows-fr grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Hiring by division" subtitle={`New hires · ${year}`}
          explain="New hires for the selected year, split by division. Use it to see which parts of the business are growing fastest; picking a division in the filter highlights it here.">
          <HBars data={hiringByDivision} />
        </Card>
        <Card title="Open jobs by grade" subtitle="Live requisitions"
          explain="Live requisitions grouped by job grade (L1–L3 and mixed). Shows where current demand sits on the seniority ladder.">
          <HBars data={openByGrade} />
        </Card>
        <Card title="New hire attrition" subtitle="Left within first year, by unit"
          explain="People who left within their first year, by business unit — an early-warning signal for onboarding, role-fit or manager issues.">
          <HBars data={attrition} />
        </Card>
      </section>

      {/* Row: composition (one donut + breakdown switch) · current hiring stage */}
      <section data-tour="dash-composition" className="grid auto-rows-fr grid-cols-1 gap-4 lg:grid-cols-2">
        <CompositionCard countF={countF} />
        <Card title="Current hiring stage" subtitle="Open roles by stage"
          explain="Open roles by where they sit in the funnel, from sourcing through to offer. A tall bar flags a stage where roles are piling up — a likely bottleneck.">
          <HBars data={stage} />
        </Card>
      </section>

      {/* Hires by source + Time to hire — side by side (less vertical scroll) */}
      <section data-tour="dash-source" className="grid auto-rows-fr grid-cols-1 gap-4 lg:grid-cols-2">
        <HiresBySourceCard />
        <Card title="Time to hire" subtitle={`Avg days from open to offer, by month · ${year}`}
          explain="Average days from open to offer, month by month, with a per-grade breakdown below. A downward trend means roles are being filled faster.">
          <LineChart labels={MONTHS} points={tatTrend} unit="d" color={C.sky} />
          <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
            {scaleBars(TAT_BY_GRADE, 1).map((g, i) => (
              <span key={g.label} className="inline-flex items-center gap-1.5 rounded-lg bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
                {g.label} <span className="font-semibold text-foreground tabular-nums">{g.value + tatShift}d</span>
              </span>
            ))}
          </div>
        </Card>
      </section>
    </div>
  );
}

const r = (n: number) => Math.max(0, Math.round(n));
function scaleBars(bars: Bar[], f: number): Bar[] {
  return bars.map((b) => ({ ...b, value: r(b.value * f) }));
}

/* ── filter select (native — options always show) ──────────────────────────── */
function FilterSelect({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void; options: string[];
}) {
  return (
    <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-xs transition-colors focus-within:ring-2 focus-within:ring-primary/30 hover:bg-muted">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="relative inline-flex items-center">
        <select value={value} onChange={(e) => onChange(e.target.value)}
          className="cursor-pointer appearance-none bg-transparent pr-5 text-sm font-medium text-foreground outline-none">
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-0 h-4 w-4 text-muted-foreground" />
      </div>
    </div>
  );
}

function Card({ title, subtitle, children, right, explain }: {
  title: string; subtitle?: string; children: React.ReactNode; right?: React.ReactNode; explain?: React.ReactNode;
}) {
  const [flipped, setFlipped] = React.useState(false);

  // Plain card (no explanation) — unchanged look.
  if (!explain) {
    return (
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-foreground">{title}</p>
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          {right}
        </div>
        {children}
      </div>
    );
  }

  // Flippable card: the "i" button or a double-click on the chart turns it over
  // to reveal what the visual depicts.
  return (
    <FlipShell
      flipped={flipped}
      front={
        <div className="flex h-full flex-col rounded-2xl border border-border bg-card p-5 shadow-sm">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">{title}</p>
              {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
            </div>
            <div className="flex items-center gap-2">
              {right}
              <InfoButton onClick={() => setFlipped(true)} />
            </div>
          </div>
          <div className="min-h-0 flex-1" onDoubleClick={() => setFlipped(true)}>{children}</div>
        </div>
      }
      back={<ExplainBack title={title} onBack={() => setFlipped(false)}>{explain}</ExplainBack>}
    />
  );
}

/* ── flip plumbing ────────────────────────────────────────────────────────── */
function FlipShell({ flipped, front, back }: {
  flipped: boolean; front: React.ReactNode; back: React.ReactNode;
}) {
  return (
    <div className={cx("flip h-full", flipped && "is-flipped")}>
      <div className="flip-inner">
        <div className="flip-face flip-front">{front}</div>
        <div className="flip-face flip-back">{back}</div>
      </div>
    </div>
  );
}

/** Small circular "i" that flips a card to its explanation. */
function InfoButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="What does this show?"
      title="What does this show?"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <Info className="h-3.5 w-3.5" />
    </button>
  );
}

/** The brand-coloured back face shown after a chart card is flipped. */
function ExplainBack({ title, children, onBack }: {
  title: string; children: React.ReactNode; onBack: () => void;
}) {
  return (
    <div
      onDoubleClick={onBack}
      className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-5 text-white shadow-sm"
    >
      <div className="mb-2 flex items-start justify-between gap-3">
        <p className="text-sm font-semibold">{title}</p>
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to chart"
          title="Back to chart"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className="min-h-0 flex-1 overflow-auto text-[13px] leading-relaxed text-white/90">{children}</p>
      <p className="mt-3 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
        <Info className="h-3 w-3" /> Click to flip back
      </p>
    </div>
  );
}

/* ── KPI card (bold + flippable) ────────────────────────────────────────────── */
type KpiT = { label: string; value: string | number; sub?: string; icon: any; tone: string; explain?: React.ReactNode };
function Kpi({ label, value, sub, icon: Icon, tone, explain }: KpiT) {
  const [flipped, setFlipped] = React.useState(false);
  return (
    <FlipShell
      flipped={flipped}
      front={
        <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-border bg-card p-4 pt-[18px] shadow-sm">
          {/* brand accent along the top edge */}
          <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#880939] via-[#B12A5B] to-[#5A024E]" />
          <div className="flex items-start justify-between gap-2">
            <p className="text-[13px] font-semibold text-muted-foreground">{label}</p>
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
              style={{ background: `linear-gradient(135deg, ${tone} 0%, color-mix(in srgb, ${tone} 60%, #2b0124) 100%)` }}
            >
              <Icon className="h-[18px] w-[18px]" />
            </span>
          </div>
          <div onDoubleClick={() => explain && setFlipped(true)}>
            <p className="mt-3 text-[32px] font-extrabold leading-none tracking-tight text-foreground tabular-nums">{value}</p>
            {sub && <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p>}
          </div>
          {explain && (
            <button
              type="button"
              onClick={() => setFlipped(true)}
              aria-label="What does this show?"
              title="What does this show?"
              className="absolute bottom-2.5 right-2.5 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-card/70 text-muted-foreground backdrop-blur transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      }
      back={
        <div
          onDoubleClick={() => setFlipped(false)}
          className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-4 text-white shadow-sm"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-[13px] font-semibold leading-snug">{label}</p>
            <button
              type="button"
              onClick={() => setFlipped(false)}
              aria-label="Back"
              title="Back"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1.5 min-h-0 flex-1 overflow-auto text-[11.5px] leading-relaxed text-white/90">{explain}</p>
        </div>
      }
    />
  );
}

/* ── horizontal bars ──────────────────────────────────────────────────────── */
type Bar = { label: string; value: number; color?: string; dim?: boolean };
function HBars({ data, unit }: { data: Bar[]; unit?: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="space-y-3">
      {data.map((d, i) => {
        const color = d.color || PALETTE[i % PALETTE.length];
        return (
          <div key={d.label} className="flex items-center gap-3" style={{ opacity: d.dim ? 0.45 : 1 }}>
            <span className="w-28 shrink-0 truncate text-xs text-muted-foreground" title={d.label}>{d.label}</span>
            <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full" style={{ width: `${Math.max(3, (d.value / max) * 100)}%`, background: color }} />
            </div>
            <span className="w-10 shrink-0 text-right text-sm font-semibold text-foreground tabular-nums">{d.value}{unit || ""}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ── line chart (time series) ──────────────────────────────────────────────── */
function LineChart({ labels, points, unit, color }: {
  labels: string[]; points: number[]; unit?: string; color: string;
}) {
  const W = 680, H = 210, padL = 30, padR = 14, padT = 14, padB = 26;
  const niceMax = niceCeil(Math.max(1, ...points));
  const n = labels.length;
  const x = (i: number) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (W - padL - padR));
  const y = (v: number) => padT + (1 - v / niceMax) * (H - padT - padB);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(niceMax * t));
  const uid = React.useId().replace(/[:]/g, "");
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"} ${x(i)} ${y(p)}`).join(" ");
  const area = `${line} L ${x(n - 1)} ${H - padB} L ${x(0)} ${H - padB} Z`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Time series">
      <defs>
        <linearGradient id={`${uid}-f`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} y1={y(t)} x2={W - padR} y2={y(t)} stroke="hsl(var(--border))" strokeWidth="1" strokeDasharray="3 4" />
          <text x={padL - 6} y={y(t) + 3} textAnchor="end" className="fill-muted-foreground" style={{ fontSize: 10 }}>{t}{unit || ""}</text>
        </g>
      ))}
      {labels.map((l, i) => (
        <text key={l} x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 10 }}>{l}</text>
      ))}
      <path d={area} fill={`url(#${uid}-f)`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p)} r={i === n - 1 ? 3.6 : 2.4} fill={color} />)}
    </svg>
  );
}
function niceCeil(v: number) {
  if (v <= 5) return 5;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const step = pow / 2;
  return Math.ceil(v / step) * step;
}

/* ── composition: ONE donut, switchable breakdown (replaces 4 pies) ────────── */
type Seg = { label: string; value: number; color: string };
const COMPOSITIONS: Record<string, { data: Seg[]; centerLabel: string }> = {
  "Grade": { centerLabel: "Closed", data: [
    { label: "L2", value: 18, color: C.indigo }, { label: "L1", value: 12, color: C.violet },
    { label: "L3", value: 8, color: C.sky }, { label: "Contractual", value: 4, color: C.amber }] },
  "Source": { centerLabel: "Hires", data: [
    { label: "External", value: 21, color: C.indigo }, { label: "Internal", value: 6, color: C.teal }] },
  "Gender": { centerLabel: "Hires", data: [
    { label: "Male", value: 17, color: C.sky }, { label: "Female", value: 10, color: C.purple }] },
  "Reason": { centerLabel: "Roles", data: [
    { label: "New headcount", value: 20, color: C.indigo }, { label: "Replacement", value: 14, color: C.violet },
    { label: "Backfill", value: 9, color: C.sky }, { label: "Maternity cover", value: 3, color: C.amber }] },
};
function CompositionCard({ countF }: { countF: number }) {
  const keys = Object.keys(COMPOSITIONS);
  const [key, setKey] = React.useState(keys[0]);
  const base = COMPOSITIONS[key];
  const data = base.data.map((s) => ({ ...s, value: r(s.value * countF) }));
  return (
    <Card
      title="Composition"
      subtitle="Breakdown of this year's hiring"
      explain="One view of how this year's hiring breaks down. Use the switch to move between grade, source (internal vs external), gender and the reason a role was opened — each slice shows its share of the total."
      right={
        <div className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5">
          {keys.map((k) => (
            <button key={k} onClick={() => setKey(k)}
              className={cx("rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                k === key ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
              {k}
            </button>
          ))}
        </div>
      }
    >
      <Donut data={data} centerLabel={base.centerLabel} centerValue={data.reduce((a, s) => a + s.value, 0)} />
    </Card>
  );
}
function cx(...c: (string | false | undefined)[]) { return c.filter(Boolean).join(" "); }

/* ── donut ────────────────────────────────────────────────────────────────── */
function Donut({ data, centerLabel, centerValue, size = 132, thickness = 20 }: {
  data: Seg[]; centerLabel?: string; centerValue?: number; size?: number; thickness?: number;
}) {
  const total = data.reduce((a, s) => a + s.value, 0) || 1;
  const rad = (size - thickness) / 2;
  const circ = 2 * Math.PI * rad;
  let acc = 0;
  return (
    <div className="flex items-center gap-4">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle cx={size / 2} cy={size / 2} r={rad} fill="none" stroke="hsl(var(--muted))" strokeWidth={thickness} />
          {data.map((s) => {
            const dash = (s.value / total) * circ;
            const el = (
              <circle key={s.label} cx={size / 2} cy={size / 2} r={rad} fill="none" stroke={s.color}
                strokeWidth={thickness} strokeDasharray={`${dash} ${circ - dash}`} strokeDashoffset={-acc} strokeLinecap="butt" />
            );
            acc += dash;
            return el;
          })}
        </g>
        {centerValue != null && (
          <text x="50%" y="47%" textAnchor="middle" className="fill-foreground" style={{ fontSize: 22, fontWeight: 700 }}>{centerValue}</text>
        )}
        {centerLabel && (
          <text x="50%" y="62%" textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 11 }}>{centerLabel}</text>
        )}
      </svg>
      <div className="min-w-0 flex-1 space-y-1.5">
        {data.map((s) => (
          <div key={s.label} className="flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
              <span className="truncate">{s.label}</span>
            </span>
            <span className="shrink-0 font-semibold text-foreground tabular-nums">{Math.round((s.value / total) * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── demo HR data ──────────────────────────────────────────────────────────── */
const HIRING_BY_DIVISION_BASE: Record<string, number> = {
  "Deodar": 33, "Software & Data": 28, "Technology": 24, "Commercial": 19, "Finance": 11,
};
const OPEN_BY_GRADE: Bar[] = [
  { label: "L2", value: 15 }, { label: "L1", value: 8 }, { label: "L3", value: 5 }, { label: "L1 / L2", value: 1 },
];
const ATTRITION: Bar[] = [
  { label: "Consumer", value: 6 }, { label: "Jazz Business", value: 5 }, { label: "Data Analytics", value: 4 },
  { label: "Technology", value: 3 }, { label: "JazzCash", value: 2 }, { label: "Corporate & Reg.", value: 1 },
];
const HIRING_STAGE: Bar[] = [
  { label: "Sourcing", value: 6 }, { label: "Screening", value: 9 }, { label: "Interview", value: 7 },
  { label: "Final round", value: 4 }, { label: "Offer", value: 3 },
];
const TAT_BY_GRADE: Bar[] = [
  { label: "L1", value: 26 }, { label: "L2", value: 35 }, { label: "L3", value: 48 }, { label: "Contractual", value: 19 },
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"];
const TAT_MONTHLY = [44, 43, 41, 40, 39, 38, 37, 36, 35, 34];

/* ── Hires-by-source (kept from before) ───────────────────────────────────── */
const SOURCES = [
  { name: "LinkedIn", total: 233, rows: [
    { label: "Shortlisted", value: 140, color: GREEN },
    { label: "Interview", value: 62, color: AMBER },
    { label: "Offer", value: 31, color: RED }], rate: 14 },
  { name: "Referral", total: 321, rows: [
    { label: "Shortlisted", value: 120, color: GREEN },
    { label: "Interview", value: 57, color: AMBER },
    { label: "Offer", value: 90, color: RED }], rate: 14 },
  { name: "Career page", total: 254, rows: [
    { label: "Shortlisted", value: 91, color: GREEN },
    { label: "Interview", value: 85, color: AMBER },
    { label: "Offer", value: 24, color: RED }], rate: 14 },
];
function HiresBySourceCard() {
  const names = SOURCES.map((s) => s.name);
  const [sel, setSel] = React.useState("All");

  // "All" aggregates every source; otherwise the picked source.
  const stages = ["Shortlisted", "Interview", "Offer"];
  const colors = [GREEN, AMBER, RED];
  const current = sel === "All"
    ? {
        total: SOURCES.reduce((a, s) => a + s.total, 0),
        rate: Math.round(SOURCES.reduce((a, s) => a + s.rate, 0) / SOURCES.length),
        rows: stages.map((label, i) => ({
          label, color: colors[i],
          value: SOURCES.reduce((a, s) => a + (s.rows.find((r) => r.label === label)?.value ?? 0), 0),
        })),
      }
    : SOURCES.find((s) => s.name === sel)!;
  const max = Math.max(...current.rows.map((r) => r.value), 1);

  return (
    <Card
      title="Hires by source"
      subtitle={sel === "All" ? "Shortlist to offer funnel, all sources" : `Shortlist to offer funnel · ${sel}`}
      explain="The shortlist → interview → offer funnel for each sourcing channel, with total applicants and average conversion. Switch channels to compare where quality hires actually come from."
      right={
        <div className="inline-flex flex-wrap rounded-lg border border-border bg-muted/50 p-0.5">
          {["All", ...names].map((k) => (
            <button key={k} onClick={() => setSel(k)}
              className={cx("rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                k === sel ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
              {k}
            </button>
          ))}
        </div>
      }
    >
      <div className="flex flex-wrap items-end gap-x-8 gap-y-1">
        <div>
          <p className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">{current.total}</p>
          <p className="text-xs text-muted-foreground">total applicants</p>
        </div>
        <div className="ml-auto text-right">
          <p className="text-3xl font-semibold tracking-tight text-foreground tabular-nums">{current.rate}%</p>
          <p className="text-xs text-muted-foreground">avg conversion</p>
        </div>
      </div>
      <div className="mt-5 space-y-4">
        {current.rows.map((rrow) => (
          <div key={rrow.label} className="flex items-center gap-3">
            <span className="flex w-24 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: rrow.color }} />{rrow.label}
            </span>
            <DotBar value={rrow.value} max={max} color={rrow.color} dots={22} />
            <span className="w-10 shrink-0 text-right text-sm font-semibold text-foreground tabular-nums">{rrow.value}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
function DotBar({ value, max, color, dots = 24 }: { value: number; max: number; color: string; dots?: number }) {
  const filled = Math.max(1, Math.min(dots, Math.round((value / max) * dots)));
  return (
    <div className="flex min-w-0 flex-1 items-center gap-[3px] overflow-hidden">
      {Array.from({ length: dots }).map((_, i) => (
        <span key={i} className="h-[7px] w-[7px] shrink-0 rounded-full"
          style={i < filled ? { background: color } : { border: "1.5px solid hsl(var(--border))" }} />
      ))}
    </div>
  );
}
