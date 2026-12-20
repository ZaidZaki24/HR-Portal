"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export function Waveform({
  bars = 40,
  active = true,
  className,
  color = "bg-primary",
}: {
  bars?: number;
  active?: boolean;
  className?: string;
  color?: string;
}) {
  const [heights, setHeights] = React.useState<number[]>(() => Array.from({ length: bars }, () => 20));

  React.useEffect(() => {
    if (!active) return;
    let raf: number;
    let last = 0;
    const tick = (t: number) => {
      if (t - last > 90) {
        setHeights((prev) => prev.map(() => 15 + Math.floor(Math.abs(Math.sin(t / 200 + Math.random() * 6)) * 85)));
        last = t;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return (
    <div className={cn("flex h-full items-center justify-center gap-[3px]", className)}>
      {heights.map((h, i) => (
        <span
          key={i}
          className={cn("w-[3px] rounded-full transition-[height] duration-100", active ? color : "bg-muted-foreground/30")}
          style={{ height: active ? `${h}%` : "18%" }}
        />
      ))}
    </div>
  );
}
