"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";

const axis = {
  stroke: "hsl(var(--muted-foreground))",
  fontSize: 10,
  tickLine: false,
  axisLine: false,
  // Tabular figures so axis ticks line up the way the tables do.
  style: { fontVariantNumeric: "tabular-nums" as const },
};

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    // Same glass + hairline + shadow language as every panel, so a tooltip
    // reads as part of the product rather than as the chart library's default.
    <div className="glass-card min-w-[128px] px-2.5 py-2 text-xs">
      {label && <p className="label-eyebrow mb-1.5">{label}</p>}
      <div className="space-y-1">
        {payload.map((p: any, i: number) => (
          <div key={i} className="flex items-center gap-2 text-muted-foreground">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: p.color || p.fill }} />
            <span className="capitalize">{p.name}</span>
            <span className="ml-auto tabular font-semibold text-foreground">
              {typeof p.value === "number" ? p.value.toLocaleString() : p.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AreaTrend({
  data,
  series,
  height = 240,
}: {
  data: any[];
  series: { key: string; color: string; label?: string }[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ left: -18, right: 8, top: 8, bottom: 0 }}>
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={`hsl(var(--${s.color}))`} stopOpacity={0.28} />
              <stop offset="100%" stopColor={`hsl(var(--${s.color}))`} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke="hsl(var(--hairline))" strokeOpacity={0.7} vertical={false} />
        <XAxis dataKey={Object.keys(data[0])[0]} {...axis} dy={8} />
        <YAxis {...axis} width={44} />
        <Tooltip content={<ChartTooltip />} />
        {series.map((s) => (
          <Area
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label ?? s.key}
            stroke={`hsl(var(--${s.color}))`}
            strokeWidth={1.75}
            fill={`url(#grad-${s.key})`}
            activeDot={{ r: 4 }}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function LineTrend({
  data,
  dataKey,
  color = "chart-1",
  height = 200,
}: {
  data: any[];
  dataKey: string;
  color?: string;
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ left: -18, right: 8, top: 8, bottom: 0 }}>
        <CartesianGrid stroke="hsl(var(--hairline))" strokeOpacity={0.7} vertical={false} />
        <XAxis dataKey={Object.keys(data[0])[0]} {...axis} dy={8} />
        <YAxis {...axis} width={44} />
        <Tooltip content={<ChartTooltip />} />
        <Line
          type="monotone"
          dataKey={dataKey}
          stroke={`hsl(var(--${color}))`}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4 }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function BarSeries({
  data,
  bars,
  xKey,
  height = 260,
  layout = "horizontal",
}: {
  data: any[];
  bars: { key: string; color: string; label?: string }[];
  xKey: string;
  height?: number;
  layout?: "horizontal" | "vertical";
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout={layout} margin={{ left: layout === "vertical" ? 8 : -18, right: 8, top: 8, bottom: 0 }}>
        <CartesianGrid stroke="hsl(var(--hairline))" strokeOpacity={0.7} vertical={layout === "vertical"} horizontal={layout === "horizontal"} />
        {layout === "horizontal" ? (
          <>
            <XAxis dataKey={xKey} {...axis} dy={8} />
            <YAxis {...axis} width={44} />
          </>
        ) : (
          <>
            <XAxis type="number" {...axis} />
            <YAxis type="category" dataKey={xKey} {...axis} width={110} />
          </>
        )}
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.5 }} />
        {bars.length > 1 && <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />}
        {bars.map((b) => (
          <Bar key={b.key} dataKey={b.key} name={b.label ?? b.key} fill={`hsl(var(--${b.color}))`} radius={[3, 3, 0, 0]} maxBarSize={34} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function RadarComparison({
  data,
  series,
  height = 320,
}: {
  data: { subject: string; [k: string]: any }[];
  series: { key: string; color: string; label?: string }[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <RadarChart data={data} outerRadius="72%">
        <PolarGrid stroke="hsl(var(--border))" />
        <PolarAngleAxis dataKey="subject" tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} />
        <PolarRadiusAxis domain={[0, 100]} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 10 }} axisLine={false} />
        <Tooltip content={<ChartTooltip />} />
        {series.length > 1 && <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />}
        {series.map((s) => (
          <Radar
            key={s.key}
            name={s.label ?? s.key}
            dataKey={s.key}
            stroke={`hsl(var(--${s.color}))`}
            fill={`hsl(var(--${s.color}))`}
            fillOpacity={0.18}
            strokeWidth={1.75}
          />
        ))}
      </RadarChart>
    </ResponsiveContainer>
  );
}

/** Custom funnel — proportional bars, cleaner than Recharts funnel for hiring. */
export function HiringFunnel({ data }: { data: { stage: string; value: number; color: string }[] }) {
  const max = data[0]?.value ?? 1;
  return (
    <div className="space-y-2.5">
      {data.map((d, i) => {
        const pct = (d.value / max) * 100;
        const conv = i === 0 ? 100 : (d.value / data[i - 1].value) * 100;
        return (
          <div key={d.stage} className="group">
            <div className="mb-1 flex items-center justify-between text-sm">
              <span className="font-medium text-foreground">{d.stage}</span>
              <span className="flex items-center gap-2">
                <span className="tabular font-semibold text-foreground">{d.value.toLocaleString()}</span>
                {i > 0 && <span className="tabular text-xs text-muted-foreground">{conv.toFixed(0)}%</span>}
              </span>
            </div>
            <div className="h-7 w-full overflow-hidden rounded-lg bg-muted">
              <div
                className="flex h-full items-center rounded-lg transition-all duration-700"
                style={{ width: `${pct}%`, background: `hsl(var(--${d.color}))` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Heatmap grid (days x hours). */
export function Heatmap({
  data,
  rows,
  cols,
  className,
}: {
  data: number[][];
  rows: string[];
  cols: string[];
  className?: string;
}) {
  const max = Math.max(...data.flat()) || 1;
  return (
    <div className={cn("flex gap-2", className)}>
      <div className="flex flex-col justify-between pt-6 pb-1 text-[10px] text-muted-foreground">
        {rows.map((r) => (
          <span key={r} className="h-6 leading-6">{r}</span>
        ))}
      </div>
      <div className="flex-1">
        <div className="mb-1 grid gap-1" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0,1fr))` }}>
          {cols.map((c) => (
            <span key={c} className="text-center text-[10px] text-muted-foreground">{c}</span>
          ))}
        </div>
        <div className="space-y-1">
          {data.map((row, ri) => (
            <div key={ri} className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0,1fr))` }}>
              {row.map((v, ci) => (
                <div
                  key={ci}
                  className="aspect-[2/1] rounded-md transition-transform hover:scale-110"
                  style={{
                    background: v === 0 ? "hsl(var(--muted))" : `hsl(var(--primary) / ${0.15 + (v / max) * 0.85})`,
                  }}
                  title={`${v} interviews`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
