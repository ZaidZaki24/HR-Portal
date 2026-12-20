import clsx from "clsx";
import { PROFICIENCY_LABELS } from "@/lib/types";
import type { ProficiencyLevel } from "@/lib/types";
import { LEVELS, MAX_LEVEL } from "@/lib/types";

/* ==================================================================== *
 * Every competency's measured level, on one plot.
 *
 * A grid of one-line sparklines could only ever answer "did this one go
 * up?". The question a learner actually has is comparative — what is
 * climbing, what has stalled, and what is falling behind the rest — and that
 * needs the series on shared axes.
 *
 * Series are keyed by colour in a legend directly beneath the plot. Labels
 * at the end of each line read better in principle, but they pile on top of
 * one another the moment two competencies finish at the same level — which
 * on a five-stop scale is most of the time.
 *
 * A competency measured in only some attempts leaves a gap rather than a
 * line drawn through a level it was never measured at.
 * ==================================================================== */

const SERIES_STROKE = [
  "stroke-[var(--prof-1)]",
  "stroke-[var(--prof-2)]",
  "stroke-[var(--prof-3)]",
  "stroke-[var(--prof-4)]",
  "stroke-[var(--prof-5)]",
];
const SERIES_FILL = [
  "fill-[var(--prof-1)]",
  "fill-[var(--prof-2)]",
  "fill-[var(--prof-3)]",
  "fill-[var(--prof-4)]",
  "fill-[var(--prof-5)]",
];
const SERIES_SWATCH = [
  "bg-[var(--prof-1)]",
  "bg-[var(--prof-2)]",
  "bg-[var(--prof-3)]",
  "bg-[var(--prof-4)]",
  "bg-[var(--prof-5)]",
];

export interface TrendSeries {
  id: string;
  name: string;
  /** One entry per attempt, oldest first. null where not measured. */
  points: (ProficiencyLevel | null)[];
}

const W = 720;
const H = 260;
const PAD = { top: 16, right: 18, bottom: 34, left: 96 };

export function LevelTrend({
  series,
  attemptDates,
  className,
}: {
  series: TrendSeries[];
  /** ISO date per attempt, oldest first — the x axis labels. */
  attemptDates: string[];
  className?: string;
}) {
  const attempts = attemptDates.length;
  if (attempts < 2 || series.length === 0) return null;

  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const x = (i: number) => PAD.left + (attempts === 1 ? plotW / 2 : (i / (attempts - 1)) * plotW);

  /**
   * Levels are a five-stop discrete scale, so competencies sitting at the
   * same level land on exactly the same pixels and all but the last drawn
   * disappear — a legend of five against three visible lines reads as a bug.
   *
   * Each series is nudged by a few pixels, spread around the gridline. The
   * offset is at most 4px against a 52px gap between levels, so it separates
   * the lines without ever suggesting a value between two levels.
   */
  const nudge = (index: number) =>
    series.length < 2 ? 0 : ((index - (series.length - 1) / 2) / Math.max(1, series.length - 1)) * 8;

  const y = (level: number, index = -1) =>
    PAD.top + plotH - ((level - 1) / (MAX_LEVEL - 1)) * plotH + (index >= 0 ? nudge(index) : 0);

  return (
    <div className={clsx("w-full", className)}>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full min-w-[560px]"
          role="img"
          aria-label={`Measured level across ${attempts} attempts for ${series.map((s) => s.name).join(", ")}`}
        >
          {/* Level gridlines. Five, because the scale has five stops — a
              chart of levels should not invent intermediate ticks. */}
          {LEVELS.map((level) => (
            <g key={level}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(level)}
                y2={y(level)}
                stroke="var(--line)"
                strokeWidth={1}
              />
              <text
                x={PAD.left - 10}
                y={y(level) + 4}
                textAnchor="end"
                className="fill-[var(--text-3)] text-[11px]"
              >
                {PROFICIENCY_LABELS[level as ProficiencyLevel]}
              </text>
            </g>
          ))}

          {/* Attempt labels */}
          {attemptDates.map((date, i) => (
            <text
              key={date + i}
              x={x(i)}
              y={H - 12}
              textAnchor="middle"
              className="fill-[var(--text-3)] text-[11px]"
            >
              {date.slice(5)}
            </text>
          ))}

          {series.map((s, index) => {
            const stroke = SERIES_STROKE[index % SERIES_STROKE.length];
            const fill = SERIES_FILL[index % SERIES_FILL.length];
            // Dash the second lap through the palette so a sixth series is
            // still separable from the first.
            const dashed = index >= SERIES_STROKE.length;

            // Break the line where a competency was not measured, rather
            // than interpolating a level that was never recorded.
            const runs: { i: number; level: ProficiencyLevel }[][] = [];
            let current: { i: number; level: ProficiencyLevel }[] = [];
            s.points.forEach((level, i) => {
              if (level === null) {
                if (current.length) runs.push(current);
                current = [];
              } else {
                current.push({ i, level });
              }
            });
            if (current.length) runs.push(current);

            return (
              <g key={s.id}>
                {runs.map((run, r) => (
                  <polyline
                    key={r}
                    points={run.map((p) => `${x(p.i)},${y(p.level, index)}`).join(" ")}
                    fill="none"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={dashed ? "6 4" : undefined}
                    className={stroke}
                  />
                ))}
                {s.points.map((level, i) =>
                  level === null ? null : (
                    <circle key={i} cx={x(i)} cy={y(level, index)} r={3.5} className={fill} />
                  ),
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* The key. The lines carry no labels of their own. */}
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4">
        {series.map((s, index) => (
          <li key={s.id} className="flex items-center gap-2 text-label text-muted">
            <span
              aria-hidden
              className={clsx("h-2.5 w-2.5 rounded-[2px]", SERIES_SWATCH[index % SERIES_SWATCH.length])}
            />
            {s.name}
          </li>
        ))}
      </ul>

      {/* The same numbers, for anyone not reading the picture */}
      <table className="sr-only">
        <caption>Measured level by attempt</caption>
        <thead>
          <tr>
            <th scope="col">Competency</th>
            {attemptDates.map((d, i) => (
              <th key={d + i} scope="col">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {series.map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.name}</th>
              {s.points.map((level, i) => (
                <td key={i}>{level ?? "not measured"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
