import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { formatMinutes } from "@/lib/format";
import { PROFICIENCY_LABELS } from "@/lib/types";
import type { ProficiencyLevel } from "@/lib/types";
import { LEVELS, MAX_LEVEL } from "@/lib/types";

/* ==================================================================== *
 * The overview's charts.
 *
 * One rule runs through all of them: the encoding has to match the shape
 * of the number. A share of a whole gets angle, a bounded ordinal scale
 * gets position, a profile across many axes gets a radar, and time gets a
 * line. Everything here was a bar or a sentence, which is why the page
 * read as a wall.
 *
 * Colours come from --prof-1..5, the same five hue-separated stops the
 * learner side uses for proficiency, so a colour means the same kind of
 * thing on both sides of the product.
 * ==================================================================== */

const SLICE = ["var(--prof-1)", "var(--prof-2)", "var(--prof-3)", "var(--prof-4)", "var(--prof-5)", "var(--prof-6)", "var(--prof-7)"];

const TAU = Math.PI * 2;

export interface Slice {
  label: string;
  count: number;
  /** Shown under the label in the legend — what this group needs next. */
  note?: string;
  href?: string;
}

/**
 * Where every learner has got to, as a share of the workforce.
 *
 * This is a true partition: each learner appears in exactly one slice, the
 * furthest stage they reached. That is what makes a pie legitimate here —
 * the funnel it replaced showed nested subsets, which sum to well over the
 * whole and cannot honestly be sliced.
 *
 * A donut rather than a solid pie: the hole carries the headcount, and arc
 * length at the rim is easier to compare than wedge area at the centre.
 */
export function StageDonut({ slices, total }: { slices: Slice[]; total: number }) {
  const size = 200;
  const r = 88;
  const inner = 56;
  const c = size / 2;

  const point = (radius: number, turn: number) => {
    const a = turn - Math.PI / 2;
    return [c + radius * Math.cos(a), c + radius * Math.sin(a)];
  };

  let cursor = 0;
  const arcs = slices.map((slice, i) => {
    const share = total > 0 ? slice.count / total : 0;
    const start = cursor * TAU;
    cursor += share;
    const end = cursor * TAU;
    const sweep = end - start;

    // A full circle cannot be drawn as a single arc: start and end coincide,
    // so the path collapses to nothing. One group holding everyone is the
    // normal state of a young pilot, not an edge case.
    const path =
      sweep >= TAU - 0.0001
        ? `M ${c} ${c - r} A ${r} ${r} 0 1 1 ${c - 0.01} ${c - r} L ${c - 0.01} ${c - inner} A ${inner} ${inner} 0 1 0 ${c} ${c - inner} Z`
        : (() => {
            const [x1, y1] = point(r, start);
            const [x2, y2] = point(r, end);
            const [x3, y3] = point(inner, end);
            const [x4, y4] = point(inner, start);
            const large = sweep > Math.PI ? 1 : 0;
            return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} L ${x3} ${y3} A ${inner} ${inner} 0 ${large} 0 ${x4} ${y4} Z`;
          })();

    return { path, colour: SLICE[i % SLICE.length], share, slice };
  });

  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:gap-8">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-auto w-[190px] shrink-0"
        role="img"
        aria-label={slices.map((s) => `${s.label}: ${s.count} of ${total}`).join("; ")}
      >
        <circle
          cx={c}
          cy={c}
          r={(r + inner) / 2}
          fill="none"
          stroke="var(--track-empty)"
          strokeWidth={r - inner}
        />
        {arcs.map(({ path, colour, slice, share }) =>
          share > 0 ? (
            <path
              key={slice.label}
              d={path}
              fill={colour}
              stroke="var(--surface)"
              strokeWidth={1.5}
            />
          ) : null,
        )}
        <text
          x={c}
          y={c - 2}
          textAnchor="middle"
          className="fill-[var(--text-1)] text-[30px] font-semibold"
        >
          {total}
        </text>
        <text x={c} y={c + 18} textAnchor="middle" className="fill-[var(--text-3)] text-[11px]">
          {total === 1 ? "learner" : "learners"}
        </text>
      </svg>

      {/* The legend carries the numbers, so nothing crowds the rim. */}
      <ul className="min-w-0 flex-1 self-stretch">
        {slices.map((slice, i) => {
          const pct = total > 0 ? Math.round((slice.count / total) * 100) : 0;
          return (
            <li
              key={slice.label}
              className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 border-b border-rule-soft py-2 last:border-0"
            >
              <span
                aria-hidden
                className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-[3px]"
                style={{ background: SLICE[i % SLICE.length] }}
              />
              <span className="text-support font-medium">{slice.label}</span>
              <span className="tnum ml-auto shrink-0 text-support">
                <span className="font-semibold">{slice.count}</span>
                <span className="ml-1.5 text-muted">{pct}%</span>
              </span>
              {slice.count > 0 && slice.note ? (
                <span className="w-full pl-5 text-label text-muted">
                  {slice.note}
                  {slice.href ? (
                    <Link
                      href={slice.href}
                      className="ml-1.5 inline-flex items-center gap-1 font-medium text-brand hover:underline"
                    >
                      Fix <ArrowRight size={11} />
                    </Link>
                  ) : null}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export interface RadarAxis {
  label: string;
  measured: number;
  target: number;
}

/**
 * Measured capability against what the roles require, as one shape.
 *
 * A ranked list of gaps answers "which is worst". It cannot answer "what
 * shape is this workforce", which is the question an HR administrator is
 * actually asking. Two overlaid polygons answer both: the distance between
 * them on any axis is that gap, and the outline shows at a glance whether
 * capability is lopsided or uniformly short.
 */
export function CapabilityRadar({ axes }: { axes: RadarAxis[] }) {
  if (axes.length < 3) return null;

  const size = 300;
  const c = size / 2;
  const r = 96;

  const point = (value: number, i: number) => {
    // Levels run 1..MAX_LEVEL, so level 1 sits off the centre rather than on it.
    const radius = ((Math.max(1, Math.min(MAX_LEVEL, value)) - 1) / (MAX_LEVEL - 1)) * r;
    const angle = (i / axes.length) * TAU - Math.PI / 2;
    return [c + radius * Math.cos(angle), c + radius * Math.sin(angle)];
  };

  const polygon = (pick: (a: RadarAxis) => number) =>
    axes.map((a, i) => point(pick(a), i).join(",")).join(" ");

  return (
    <div className="flex flex-col items-center gap-5 lg:flex-row lg:gap-7">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="h-auto w-[300px] shrink-0"
        role="img"
        aria-label={axes
          .map((a) => `${a.label}: measured ${a.measured.toFixed(1)}, target ${a.target}`)
          .join("; ")}
      >
        {LEVELS.map((level) => (
          <polygon
            key={level}
            points={axes.map((_, i) => point(level, i).join(",")).join(" ")}
            fill="none"
            stroke="var(--line)"
            strokeWidth={1}
          />
        ))}
        {axes.map((a, i) => {
          const [x, y] = point(5, i);
          return (
            <line key={a.label} x1={c} y1={c} x2={x} y2={y} stroke="var(--line)" strokeWidth={1} />
          );
        })}

        {/* Target underneath, so the measured shape reads on top of it. */}
        <polygon
          points={polygon((a) => a.target)}
          fill="var(--prof-4)"
          fillOpacity={0.1}
          stroke="var(--prof-4)"
          strokeWidth={2}
          strokeDasharray="5 4"
        />
        <polygon
          points={polygon((a) => a.measured)}
          fill="var(--prof-2)"
          fillOpacity={0.28}
          stroke="var(--prof-2)"
          strokeWidth={2.5}
        />
        {axes.map((a, i) => {
          const [x, y] = point(a.measured, i);
          return <circle key={a.label} cx={x} cy={y} r={3.5} fill="var(--prof-2)" />;
        })}
      </svg>

      <div className="min-w-0 flex-1">
        <ul className="mb-2.5 flex flex-wrap gap-x-5 gap-y-1.5 border-b border-rule-soft pb-2.5">
          <li className="flex items-center gap-2 text-label text-muted">
            <span aria-hidden className="h-2.5 w-2.5 rounded-[3px] bg-[var(--prof-2)]" /> Measured
          </li>
          <li className="flex items-center gap-2 text-label text-muted">
            <span aria-hidden className="h-0 w-4 border-t-2 border-dashed border-[var(--prof-4)]" />
            Role target
          </li>
        </ul>
        <ul className="space-y-1.5">
          {axes.map((a) => {
            const gap = a.target - a.measured;
            return (
              <li key={a.label} className="flex items-baseline gap-2 text-label">
                <span className="min-w-0 flex-1 truncate text-muted">{a.label}</span>
                <span className="tnum shrink-0">{a.measured.toFixed(1)}</span>
                <span className="tnum w-16 shrink-0 text-right">
                  {gap > 0.05 ? (
                    <span className="text-warning">−{gap.toFixed(1)}</span>
                  ) : (
                    <span className="text-success">on target</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Average measured level, as a position on the scale rather than a bar.
 *
 * A bar says "bigger is more". A level is a position between two named
 * stops, so the marker sits on a banded 1..MAX_LEVEL track and you read it against
 * the band it lands in — the way a level is read everywhere else here.
 */
export function LevelScale({ rows }: { rows: { label: string; value: number }[] }) {
  if (!rows.length) return null;

  return (
    <div>
      <div className="space-y-3.5">
        {rows.map((row) => {
          const pct = ((Math.max(1, Math.min(MAX_LEVEL, row.value)) - 1) / (MAX_LEVEL - 1)) * 100;
          const band = Math.max(1, Math.round(row.value)) as ProficiencyLevel;
          return (
            <div key={row.label}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-support">{row.label}</span>
                <span className="tnum shrink-0 text-label text-muted">
                  {row.value.toFixed(1)} · {PROFICIENCY_LABELS[band]}
                </span>
              </div>
              <div
                className="relative mt-2 h-2.5"
                role="img"
                aria-label={`${row.label}: level ${row.value.toFixed(1)}`}
              >
                <div className="absolute inset-0 flex gap-0.5 overflow-hidden rounded-pill">
                  {LEVELS.map((level) => (
                    <span
                      key={level}
                      className="h-full flex-1"
                      style={{ background: SLICE[level - 1], opacity: 0.3 }}
                    />
                  ))}
                </div>
                <span
                  className="absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-fg shadow-sm"
                  style={{ left: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-line pt-3">
        {LEVELS.map((level) => (
          <li key={level} className="flex items-center gap-1.5 text-label text-muted">
            <span
              aria-hidden
              className="h-2 w-2 rounded-[2px]"
              style={{ background: SLICE[level - 1], opacity: 0.75 }}
            />
            {PROFICIENCY_LABELS[level as ProficiencyLevel]}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */

/* A wide, shallow viewBox. The SVG scales to the card width and takes its
   height from this ratio, so a squarer box turns a full-width card into
   300px of mostly-empty plot. */
const W = 900;
const H = 165;
/* right: enough for the last x-label, which is centred on the final point. */
const PAD = { top: 12, right: 30, bottom: 24, left: 46 };

/**
 * Learning time per week, as a line.
 *
 * Time is continuous, so it gets an axis rather than a row per week. The
 * y-axis is drawn from a floor of one hour even when every week is zero,
 * because a chart that rescales to its own emptiness makes "nobody learned
 * anything" look identical to "everybody did".
 */
export function MinutesTrend({ weeks }: { weeks: { label: string; minutes: number }[] }) {
  if (weeks.length < 2) return null;

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const peak = Math.max(60, ...weeks.map((w) => w.minutes));

  const x = (i: number) => PAD.left + (i / (weeks.length - 1)) * plotW;
  const y = (m: number) => PAD.top + plotH - (m / peak) * plotH;

  const line = weeks.map((w, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(w.minutes)}`).join(" ");
  const area = `${line} L${x(weeks.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full min-w-[460px]"
        role="img"
        aria-label={`Learning time per week: ${weeks.map((w) => `${w.label}, ${formatMinutes(w.minutes)}`).join("; ")}`}
      >
        <defs>
          <linearGradient id="minutes-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--prof-2)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--prof-2)" stopOpacity={0.02} />
          </linearGradient>
        </defs>

        {[0, peak / 2, peak].map((tick) => (
          <g key={tick}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--line)"
              strokeWidth={1}
            />
            <text
              x={PAD.left - 8}
              y={y(tick) + 4}
              textAnchor="end"
              className="fill-[var(--text-3)] text-[10px]"
            >
              {Math.round(tick)}m
            </text>
          </g>
        ))}

        <path d={area} fill="url(#minutes-fill)" />
        <path
          d={line}
          fill="none"
          stroke="var(--prof-2)"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {weeks.map((w, i) => (
          <circle key={w.label} cx={x(i)} cy={y(w.minutes)} r={3} fill="var(--prof-2)" />
        ))}

        {weeks.map((w, i) => (
          <text
            key={`${w.label}-x`}
            x={x(i)}
            y={H - 6}
            textAnchor="middle"
            className="fill-[var(--text-3)] text-[10px]"
          >
            {w.label}
          </text>
        ))}
      </svg>
    </div>
  );
}
