"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

interface ScoreRingProps {
  value: number; // 0-100
  size?: number;
  strokeWidth?: number;
  label?: string;
  className?: string;
  /** Opt-in: count up + draw the ring from 0 on mount (the "verdict resolves"
   *  focus-pull). Off by default so dense list rings stay static. */
  animate?: boolean;
}

function colorFor(v: number) {
  if (v >= 80) return "hsl(var(--success))";
  if (v >= 65) return "hsl(var(--primary))";
  if (v >= 50) return "hsl(var(--warning))";
  return "hsl(var(--danger))";
}

export function ScoreRing({ value, size = 72, strokeWidth = 7, label, className, animate = false }: ScoreRingProps) {
  const [v, setV] = useState(animate ? 0 : value);

  useEffect(() => {
    if (!animate) { setV(value); return; }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setV(value); return; }
    let raf = 0;
    const start = performance.now();
    const dur = 850;
    const tick = (n: number) => {
      const p = Math.min((n - start) / dur, 1);
      const e = 1 - Math.pow(1 - p, 3); // ease-out
      setV(Math.round(e * value));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, animate]);

  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (v / 100) * c;
  return (
    <div className={cn("relative inline-flex items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={strokeWidth} className="stroke-muted" fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={strokeWidth}
          stroke={colorFor(v)}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          className={animate ? undefined : "transition-all duration-700"}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="tabular text-lg font-semibold text-foreground">{v}</span>
        {label && <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>}
      </div>
    </div>
  );
}

export function ScorePill({ value, className }: { value: number; className?: string }) {
  const tone =
    value >= 80 ? "bg-success/10 text-success" : value >= 65 ? "bg-primary/10 text-primary" : value >= 50 ? "bg-warning/10 text-[hsl(var(--warning))]" : "bg-danger/10 text-danger";
  return (
    <span className={cn("tabular inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-semibold", tone, className)}>
      {value}
    </span>
  );
}
