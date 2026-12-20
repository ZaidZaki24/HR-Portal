import { cn } from "@/lib/utils";

/**
 * A KPI's progress toward its target as a ring (A-84). The value is the
 * backend's `progress_percent`, as sent; the browser only draws it. Past
 * 100% the ring is full and glows; the digits say how far. The arc sweeps
 * in once (CSS); the digits never count (perf-ui-design).
 */
export function ProgressRing({
  value,
  size = 48,
  thickness = 4,
  showValue = true,
  label,
  className,
}: {
  value: string | null | undefined;
  size?: number;
  /** Stroke width on the ring's 40-unit box. */
  thickness?: number;
  showValue?: boolean;
  /** What the ring stands for, read out first ("Progress"). */
  label?: string;
  className?: string;
}) {
  const known = value !== null && value !== undefined && value !== "";
  const drawn = known ? Math.min(100, Math.max(0, Number(value))) : 0;
  const over = known && Number(value) > 100;
  const radius = 20 - thickness / 2 - 0.5;
  const spoken = known
    ? `${label ? `${label}: ` : ""}${value}% of target`
    : `${label ? `${label}: ` : ""}no progress recorded`;
  return (
    <span
      role="img"
      aria-label={spoken}
      className={cn(
        "relative inline-grid shrink-0 place-items-center",
        className,
      )}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
        <circle
          className="ring-track"
          cx="20"
          cy="20"
          r={radius}
          strokeWidth={thickness}
          strokeDasharray={known ? undefined : "2 3"}
        />
        {known ? (
          <circle
            className="ring-arc"
            cx="20"
            cy="20"
            r={radius}
            strokeWidth={thickness}
            pathLength={100}
            data-over={over ? "true" : "false"}
            style={{ "--p": drawn } as React.CSSProperties}
          />
        ) : null}
      </svg>
      {showValue ? (
        <span
          aria-hidden
          className={cn(
            "relative leading-none font-extrabold tracking-[-0.03em] tabular-nums",
            size >= 96
              ? "text-2xl"
              : size >= 64
                ? "text-[13px]"
                : size >= 48
                  ? "text-[11px]"
                  : "text-[10px] tracking-[-0.05em]",
            known ? "text-foreground" : "text-ink-3",
          )}
        >
          {known ? `${value}%` : "–"}
        </span>
      ) : null}
    </span>
  );
}
