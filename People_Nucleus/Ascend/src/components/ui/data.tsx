import clsx from "clsx";
import type { ReactNode } from "react";
import { PROFICIENCY_LABELS } from "@/lib/types";
import type { ProficiencyLevel } from "@/lib/types";
import { LEVELS, MAX_LEVEL } from "@/lib/types";

/* ============================== Progress ============================ */

export function Progress({
  value,
  tone = "brand",
  size = "md",
  className,
  label,
}: {
  value: number;
  tone?: "brand" | "success" | "ai" | "gold" | "neutral";
  size?: "xs" | "sm" | "md";
  className?: string;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={clsx(
        // The rail carries a hairline as well as a fill: it is a container,
        // and a light fill alone disappears against a white card.
        "w-full overflow-hidden rounded-full bg-track-empty shadow-[inset_0_0_0_1px_var(--track-line)]",
        { xs: "h-1.5", sm: "h-2", md: "h-2.5" }[size],
        className,
      )}
    >
      <div
        className={clsx(
          "h-full rounded-full transition-[width] duration-700 ease-out",
          {
            brand: "bg-brand",
            success: "bg-success",
            ai: "bg-ai",
            gold: "bg-gold",
            neutral: "bg-line-heavy",
          }[tone],
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/** Circular progress used for headline completion figures. */
export function ProgressRing({
  value,
  size = 56,
  stroke = 5,
  tone = "brand",
  children,
  label,
}: {
  value: number;
  size?: number;
  stroke?: number;
  tone?: "brand" | "success" | "ai" | "gold";
  children?: ReactNode;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const colour = {
    brand: "var(--brand)",
    success: "var(--success)",
    ai: "var(--ai)",
    gold: "var(--gold)",
  }[tone];

  return (
    <div
      className="relative inline-flex items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={label ?? `${Math.round(pct)} percent complete`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--track-empty)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={colour}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (pct / 100) * c}
          style={{ transition: "stroke-dashoffset 0.8s cubic-bezier(0.22,1,0.36,1)" }}
        />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center">
        {children ?? (
          <span className="data font-semibold" style={{ fontSize: size * 0.28 }}>
            {Math.round(pct)}%
          </span>
        )}
      </span>
    </div>
  );
}

/* =============================== Rungs ============================== *
 * The platform's signature mark.
 *
 * Ascend measures capability on a five-level scale and builds everything
 * from the distance between the level a person holds and the level their
 * role requires. That distance is the product, so it gets a real object
 * rather than a percentage bar borrowed from a progress widget.
 *
 * A ladder, drawn as five rungs that ascend in height:
 *
 *                            ░
 *                        ┌ ┐ ░        climbed  solid, deepest at the top
 *                    █   │ │ ░        required dashed, not yet reached
 *                █   █   └ ┘ ░        beyond   quiet, outside the target
 *            █   █   █    4   5
 *            1   2   3
 *
 * Three cues carry the reading, so none of them carries it alone:
 *   · how many rungs are filled (count)
 *   · how tall the filled run climbs (form)
 *   · the level name and ordinal printed beside it at every call site
 *
 * That matters because a five-step sequential colour ramp cannot pass
 * 3:1 at its light end — so colour is reinforcement here, never the
 * message.
 * ==================================================================== */

const RUNG_SIZES = {
  xs: { height: 16, gap: 2, radius: 2 },
  sm: { height: 24, gap: 3, radius: 3 },
  md: { height: 34, gap: 4, radius: 3 },
  lg: { height: 56, gap: 7, radius: 5 },
  xl: { height: 80, gap: 9, radius: 6 },
} as const;

export type RungSize = keyof typeof RUNG_SIZES;

/**
 * How tall rung `n` stands, as a fraction of the tallest. A straight
 * staircase: the shape says "climb" before any colour is read, which is
 * what lets the mark work for someone who cannot separate the hues.
 */
const RUNG_HEIGHTS = [0.4, 0.55, 0.7, 0.85, 1] as const;

export function Rungs({
  current,
  target,
  size = "md",
  className,
  animate = true,
  label,
}: {
  current?: ProficiencyLevel;
  target?: ProficiencyLevel;
  size?: RungSize;
  className?: string;
  /** The climb entrance. Turn it off in long lists and dense tables. */
  animate?: boolean;
  /** Overrides the generated description when the caller has a better one. */
  label?: string;
}) {
  const { height, gap, radius } = RUNG_SIZES[size];
  const levels: ProficiencyLevel[] = LEVELS;

  const described =
    label ??
    (current === undefined
      ? target === undefined
        ? "Not yet measured"
        : `Not yet measured. Role expects ${PROFICIENCY_LABELS[target]}, level ${target} of ${MAX_LEVEL}`
      : `Measured ${PROFICIENCY_LABELS[current]}, level ${current} of ${MAX_LEVEL}${
          target === undefined
            ? ""
            : target > current
              ? `. Role expects ${PROFICIENCY_LABELS[target]}, level ${target} — ${
                  target - current
                } ${target - current === 1 ? "level" : "levels"} to climb`
              : ". At the level the role expects"
        }`);

  return (
    <span
      role="img"
      aria-label={described}
      className={clsx("inline-flex shrink-0 items-end justify-start", animate && "climb", className)}
      style={{ gap, height }}
    >
      {levels.map((level) => {
        const climbed = current !== undefined && level <= current;
        const here = current !== undefined && level === current;
        const required =
          !climbed && target !== undefined && level <= target;
        return (
          <span
            key={level}
            aria-hidden
            className={clsx(
              "block flex-1 transition-colors duration-500",
              climbed
                ? // Solid. The rung actually reached is a shade deeper, so the
                  // top of the climb is findable at a glance.
                  here
                  ? "bg-rung-here"
                  : "bg-rung-climbed"
                : required
                  ? // Dashed outline over a faint tint: "not here yet, but the
                    // role needs you to be". An outline is a non-colour cue.
                    "border-[1.5px] border-dashed border-rung-todo bg-brand-soft"
                  : // Outside the target. A plain light block: quiet enough
                    // never to compete with the rungs that carry the message,
                    // but filled, so an unmeasured ladder reads as a track
                    // waiting to be climbed rather than five empty boxes.
                    "bg-track-empty",
            )}
            style={{
              height: `${RUNG_HEIGHTS[level - 1] * 100}%`,
              borderRadius: radius,
              minWidth: size === "xs" ? 4 : 6,
              // Capped against the mark's own height. Without this a rung in a
              // wide container stretches into a slab and the staircase — the
              // thing that makes the mark legible — stops reading as one.
              maxWidth: height * 0.8,
            }}
          />
        );
      })}
    </span>
  );
}

/**
 * The full proficiency readout: the ladder with its current and target
 * levels written out above it. Used wherever there is room for the whole
 * statement rather than just the mark.
 */
export function ProficiencyMeter({
  current,
  target,
  className,
  showLabels = true,
  size = "md",
}: {
  current?: ProficiencyLevel;
  target?: ProficiencyLevel;
  className?: string;
  showLabels?: boolean;
  size?: RungSize;
}) {
  return (
    <div className={clsx("min-w-0", className)}>
      {showLabels ? (
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="text-label text-muted">
            {current ? (
              <>
                Now{" "}
                <span className="font-semibold text-fg">
                  {PROFICIENCY_LABELS[current]} <span className="data text-subtle">({current})</span>
                </span>
              </>
            ) : (
              <span className="text-subtle">Not yet measured</span>
            )}
          </span>
          {target ? (
            <span className="text-label text-muted">
              Role expects{" "}
              <span className="font-semibold text-fg">
                {PROFICIENCY_LABELS[target]} <span className="data text-subtle">({target})</span>
              </span>
            </span>
          ) : null}
        </div>
      ) : null}
      <Rungs current={current} target={target} size={size} className="w-full" />
    </div>
  );
}

/** Compact five-rung indicator for dense lists. */
export function LevelDots({
  level,
  target,
  className,
}: {
  level?: ProficiencyLevel;
  target?: ProficiencyLevel;
  className?: string;
}) {
  return <Rungs current={level} target={target} size="xs" animate={false} className={clsx("w-16", className)} />;
}

/* ============================== Stat =============================== */

export function Stat({
  label,
  value,
  unit,
  hint,
  trend,
  icon,
  className,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  trend?: { direction: "up" | "down" | "flat"; label: string };
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("min-w-0", className)}>
      <div className="flex items-center gap-1.5">
        {icon ? <span className="text-subtle">{icon}</span> : null}
        <span className="eyebrow">{label}</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="data text-title font-semibold leading-none">{value}</span>
        {unit ? <span className="text-label text-muted">{unit}</span> : null}
      </div>
      {hint ? <p className="mt-1.5 text-label leading-snug text-muted">{hint}</p> : null}
      {trend ? (
        <p
          className={clsx(
            "mt-1.5 text-label font-medium",
            trend.direction === "up"
              ? "text-success"
              : trend.direction === "down"
                ? "text-danger"
                : "text-muted",
          )}
        >
          {trend.label}
        </p>
      ) : null}
    </div>
  );
}

/* ============================ Activity ============================= */

/** Fourteen-day learning-minutes strip. Intensity, not exact minutes. */
export function ActivityStrip({
  activity,
  days = 14,
  today,
  className,
}: {
  activity: Record<string, number>;
  days?: number;
  /** ISO date the strip ends on, passed in so server and client agree. */
  today: string;
  className?: string;
}) {
  const end = new Date(`${today}T00:00:00Z`);
  const cells = Array.from({ length: days }, (_, i) => {
    const d = new Date(end);
    d.setUTCDate(end.getUTCDate() - (days - 1 - i));
    const iso = d.toISOString().slice(0, 10);
    return { iso, minutes: activity[iso] ?? 0 };
  });

  // Height as well as tint, so a quiet day and a heavy day differ in shape.
  const level = (m: number) => (m === 0 ? 0 : m < 20 ? 1 : m < 45 ? 2 : 3);

  return (
    <div
      className={clsx("flex items-end gap-[3px]", className)}
      role="img"
      aria-label={`Learning activity over the last ${days} days`}
    >
      {cells.map((c) => {
        const l = level(c.minutes);
        return (
          <span
            key={c.iso}
            title={`${c.iso} — ${c.minutes} min`}
            className={clsx(
              "flex-1 rounded-[3px] transition-colors",
              [
                "bg-track-empty shadow-[inset_0_0_0_1px_var(--track-line)]",
                "bg-level-2",
                "bg-level-4",
                "bg-level-5",
              ][l],
            )}
            style={{ height: [8, 14, 20, 26][l] }}
          />
        );
      })}
    </div>
  );
}

/* ============================ Sparkline ============================ */

/** Small line chart for score history. Accessible via an adjacent table. */
export function Sparkline({
  points,
  width = 160,
  height = 40,
  className,
  tone = "brand",
}: {
  points: number[];
  width?: number;
  height?: number;
  className?: string;
  tone?: "brand" | "success";
}) {
  if (points.length < 2) return null;
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const y = (v: number) => height - 4 - ((v - min) / span) * (height - 8);
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"}${i * step},${y(p)}`).join(" ");
  const colour = tone === "brand" ? "var(--brand)" : "var(--success)";
  const area = `${path} L${(points.length - 1) * step},${height} L0,${height} Z`;

  return (
    // A viewBox lets the line scale down to fit narrow containers (phones)
    // instead of forcing the layout wider than the screen.
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      preserveAspectRatio="none"
      className={clsx("h-auto max-w-full", className)}
      aria-hidden
    >
      <path d={area} fill={colour} opacity={0.1} />
      <path
        d={path}
        fill="none"
        stroke={colour}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.map((p, i) => (
        <circle key={i} cx={i * step} cy={y(p)} r={2.5} fill={colour} />
      ))}
    </svg>
  );
}

/* ============================== Bars =============================== */

/** Horizontal comparison bars — used for competency and score breakdowns. */
export function BarList({
  items,
  className,
  max,
}: {
  items: { label: string; value: number; hint?: string; tone?: "brand" | "success" | "neutral" }[];
  className?: string;
  max?: number;
}) {
  const ceiling = max ?? Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className={clsx("space-y-3.5", className)}>
      {items.map((item) => (
        <li key={item.label}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <span className="truncate text-support text-fg">{item.label}</span>
            <span className="data shrink-0 text-label text-muted">{item.hint ?? item.value}</span>
          </div>
          <Progress
            value={(item.value / ceiling) * 100}
            size="sm"
            tone={item.tone ?? "brand"}
            label={`${item.label}: ${item.hint ?? item.value}`}
          />
        </li>
      ))}
    </ul>
  );
}
