import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type Segment = { value: string; tone: "brand" | "muted" | "white" | "faint" };

const STROKE: Record<Segment["tone"], string> = {
  brand: "url(#jw-arc)",
  muted: "var(--chart-5)",
  white: "#ffffff",
  faint: "rgb(255 255 255 / 0.45)",
};

/** Where each arc starts: after the one before, or at the top when layered. */
function placeArcs(segments: Segment[], layered: boolean) {
  const placed: { tone: Segment["tone"]; value: number; start: number }[] = [];
  let start = 0;
  for (const segment of segments) {
    const room = layered ? 100 : 100 - start;
    const value = Math.min(room, Math.max(0, Number(segment.value)));
    placed.push({ tone: segment.tone, value, start: layered ? 0 : start });
    start += value;
  }
  return placed;
}

/**
 * A ring of shares out of 100, one after another round the circle. The
 * shares are the backend's, as sent; the browser only places the arcs. They
 * draw in one after another, once; the words in the middle say the same in
 * text, so the ring itself is decorative.
 */
export function Donut({
  segments,
  size = 132,
  onBrand = false,
  layered = false,
  children,
  className,
}: {
  segments: Segment[];
  size?: number;
  onBrand?: boolean;
  /** Every arc starts at the top, each over the one before (a part of a whole). */
  layered?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const placed = placeArcs(segments, layered);
  return (
    <figure
      className={cn("relative grid shrink-0 place-items-center", className)}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 40 40"
        aria-hidden
        className="absolute inset-0 -rotate-90"
      >
        <circle
          cx="20"
          cy="20"
          r="16"
          fill="none"
          strokeWidth="5"
          stroke={onBrand ? "rgb(255 255 255 / 0.16)" : "var(--ring-track)"}
        />
        {placed
          .filter((arc) => arc.value > 0)
          .map((arc, index) => (
            <circle
              key={index}
              className="ring-segment"
              cx="20"
              cy="20"
              r="16"
              strokeWidth="5"
              pathLength={100}
              stroke={STROKE[arc.tone]}
              transform={`rotate(${arc.start * 3.6} 20 20)`}
              style={
                {
                  "--i": index,
                  strokeDasharray: `${arc.value} 100`,
                } as React.CSSProperties
              }
            />
          ))}
      </svg>
      <figcaption className="relative flex flex-col items-center px-3 text-center">
        {children}
      </figcaption>
    </figure>
  );
}

/**
 * How much of a person's 100% is taken, as the backend counted it
 * (`WeightSummary`): agreed and submitted weight, then drafts.
 */
export function WeightDonut({
  allocated,
  drafted,
  size = 132,
  tone = "card",
  compact = false,
  className,
}: {
  allocated: string;
  drafted: string;
  size?: number;
  /** "brand" sits on the logo gradient: white arcs and text. */
  tone?: "card" | "brand";
  /** A small ring: the figure alone, its caption kept for screen readers. */
  compact?: boolean;
  className?: string;
}) {
  const onBrand = tone === "brand";
  return (
    <Donut
      size={size}
      onBrand={onBrand}
      className={className}
      segments={[
        { value: allocated, tone: onBrand ? "white" : "brand" },
        { value: drafted, tone: onBrand ? "faint" : "muted" },
      ]}
    >
      <span
        className={cn(
          "leading-none font-extrabold tracking-[-0.04em] tabular-nums",
          compact ? "text-xl" : "text-3xl",
        )}
      >
        {allocated}%
      </span>
      <span
        className={cn(
          compact ? "sr-only" : "mt-1 text-xs font-semibold",
          onBrand ? "text-white/90" : "text-ink-3",
        )}
      >
        weight allocated
        {Number(drafted) > 0 ? (
          <span className="block">{drafted}% in drafts</span>
        ) : null}
      </span>
    </Donut>
  );
}
