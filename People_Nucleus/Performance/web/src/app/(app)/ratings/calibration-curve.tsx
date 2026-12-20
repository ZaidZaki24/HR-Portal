"use client";

import { useEffect, useRef, useState } from "react";

import {
  Z_MAX,
  cutsFor,
  ratingColour,
  type CalibrationShare,
  type RatingCode,
} from "@/lib/calibration";
import { useReducedMotion } from "@/lib/use-reduced-motion";

/**
 * The group's ratings as areas under a bell curve, lowest on the left (plan
 * R3-2B; the owner's sketch of 5 Nov 2026). Each area is the share the API
 * sent; the dashed lines are the agreed curve's. When a rating moves, the
 * cuts slide to their new place (240 ms, ease-out); the figures never
 * tween: they are the API's from the first frame. Under reduced motion the
 * cuts jump.
 */

const W = 1000;
const PAD = 30;
const TOP = 58;
const BASE = 288;
const H = 340;
const MOVE_MS = 240; // a data screen's motion answers an action in 150-250 ms

const pdf = (z: number) => Math.exp((-z * z) / 2);
const xOf = (z: number) => PAD + ((z + Z_MAX) / (2 * Z_MAX)) * (W - 2 * PAD);
const yOf = (z: number) => BASE - pdf(z) * (BASE - TOP);

function area(from: number, to: number): string {
  if (to - from < 1e-4) return "";
  const steps = Math.max(4, Math.ceil((to - from) / 0.04));
  let d = `M${xOf(from).toFixed(2)},${BASE}`;
  for (let i = 0; i <= steps; i++) {
    const z = from + ((to - from) * i) / steps;
    d += ` L${xOf(z).toFixed(2)},${yOf(z).toFixed(2)}`;
  }
  return `${d} L${xOf(to).toFixed(2)},${BASE} Z`;
}

const OUTLINE = (() => {
  let d = "";
  for (let z = -Z_MAX; z <= Z_MAX + 1e-9; z += 0.04) {
    d += `${d ? " L" : "M"}${xOf(z).toFixed(2)},${yOf(z).toFixed(2)}`;
  }
  return d;
})();

type Cut = { code: RatingCode; from: number; to: number };

/** The cuts drawn now, sliding towards `target` when it changes. */
function useSlidingCuts(target: Cut[]): Cut[] {
  const reduced = useReducedMotion();
  const [drawn, setDrawn] = useState(target);
  const shown = useRef(target);
  const key = target.map((c) => `${c.code}:${c.from}:${c.to}`).join("|");
  useEffect(() => {
    const start = shown.current;
    const same =
      start.length === target.length &&
      start.every((c, i) => c.code === target[i].code);
    let frame = 0;
    const begin = performance.now();
    const step = (now: number) => {
      const k = reduced || !same ? 1 : Math.min(1, (now - begin) / MOVE_MS);
      const eased = 1 - Math.pow(1 - k, 3);
      const next = target.map((c, i) => ({
        code: c.code,
        from: same ? start[i].from + (c.from - start[i].from) * eased : c.from,
        to: same ? start[i].to + (c.to - start[i].to) * eased : c.to,
      }));
      shown.current = next;
      setDrawn(next);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // `key` stands for `target`'s values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reduced]);
  return drawn;
}

export function BellCurve({
  shares,
  selected,
  onSelect,
  label,
}: {
  shares: CalibrationShare[]; // lowest first, as shown
  selected: string | null;
  onSelect: (code: RatingCode) => void;
  label: string;
}) {
  const target = cutsFor(
    shares.map((s) => ({ code: s.code, value: Number(s.percent ?? 0) })),
  );
  const cuts = useSlidingCuts(target);
  const curveCuts =
    shares.every((s) => s.target !== null) && shares.length > 0
      ? cutsFor(shares.map((s) => ({ code: s.code, value: Number(s.target) })))
          .slice(0, -1)
          .map((c) => c.to)
      : [];
  const [hover, setHover] = useState<{
    share: CalibrationShare;
    x: number;
    y: number;
  } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const anyone = shares.some((s) => s.count > 0);
  const byCode = new Map(shares.map((s) => [s.code, s]));

  return (
    <div ref={wrap} className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label={label}
        className="block h-auto w-full overflow-visible"
      >
        <line
          x1={PAD}
          x2={W - PAD}
          y1={BASE}
          y2={BASE}
          stroke="var(--border)"
          strokeWidth={1}
        />
        {cuts.map((cut) => {
          const share = byCode.get(cut.code);
          const d = area(cut.from, cut.to);
          if (!share || !d) return null;
          return (
            <path
              key={cut.code}
              d={d}
              className="curve-segment"
              data-dim={selected !== null && selected !== cut.code}
              fill={ratingColour(cut.code)}
              role="button"
              tabIndex={0}
              aria-label={`${cut.code}: ${share.count} ${share.count === 1 ? "person" : "people"}${share.percent === null ? "" : `, ${share.percent}%`}. Show them.`}
              aria-pressed={selected === cut.code}
              onClick={() => onSelect(cut.code)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(cut.code);
                }
              }}
              onPointerMove={(event) => {
                const box = wrap.current?.getBoundingClientRect();
                if (box) {
                  setHover({
                    share,
                    x: event.clientX - box.left,
                    y: event.clientY - box.top,
                  });
                }
              }}
              onPointerLeave={() => setHover(null)}
            />
          );
        })}
        <path
          d={OUTLINE}
          fill="none"
          stroke="var(--ink-3)"
          strokeWidth={1}
          opacity={0.5}
          pointerEvents="none"
        />
        {curveCuts.map((z, i) => (
          <line
            key={i}
            x1={xOf(z)}
            x2={xOf(z)}
            y1={TOP - 18}
            y2={BASE}
            stroke="var(--ink-3)"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            pointerEvents="none"
          />
        ))}
        {anyone
          ? cuts.map((cut) => {
              const share = byCode.get(cut.code);
              if (!share || share.count === 0) return null;
              const { x, y, inside } = labelAt(cut);
              return (
                <g key={cut.code} pointerEvents="none">
                  <text
                    x={x}
                    y={y}
                    textAnchor="middle"
                    fontSize={26}
                    fontWeight={700}
                    fill="var(--foreground)"
                    className={
                      inside ? "tabular-nums" : "curve-halo tabular-nums"
                    }
                  >
                    {share.percent}%
                  </text>
                  <text
                    x={x}
                    y={y + 19}
                    textAnchor="middle"
                    fontSize={13}
                    fill={
                      inside ? "var(--foreground)" : "var(--muted-foreground)"
                    }
                    className={inside ? undefined : "curve-halo"}
                  >
                    {share.count === 1 ? "1 person" : `${share.count} people`}
                  </text>
                </g>
              );
            })
          : null}
        {!anyone ? (
          <text
            x={W / 2}
            y={BASE - 80}
            textAnchor="middle"
            fontSize={15}
            fill="var(--muted-foreground)"
          >
            No ratings yet
          </text>
        ) : null}
        {cuts.map((cut) => {
          const share = byCode.get(cut.code);
          if (!share) return null;
          const mid =
            share.count === 0
              ? cut.code === shares[0]?.code
                ? -Z_MAX + 0.3
                : cut.code === shares.at(-1)?.code
                  ? Z_MAX - 0.3
                  : (cut.from + cut.to) / 2
              : (Math.max(cut.from, -2.6) + Math.min(cut.to, 2.6)) / 2;
          const x = xOf(mid);
          return (
            <g key={cut.code} pointerEvents="none">
              <rect
                x={x - 20}
                y={BASE + 12}
                width={10}
                height={10}
                rx={3}
                fill={ratingColour(cut.code)}
              />
              <text
                x={x - 5}
                y={BASE + 21.5}
                fontSize={13}
                fontWeight={650}
                fill="var(--foreground)"
              >
                {cut.code}
              </text>
            </g>
          );
        })}
        <text
          x={PAD}
          y={BASE + 44}
          fontSize={11}
          fill="var(--muted-foreground)"
        >
          Lower
        </text>
        <text
          x={W - PAD}
          y={BASE + 44}
          textAnchor="end"
          fontSize={11}
          fill="var(--muted-foreground)"
        >
          Higher
        </text>
      </svg>
      {hover ? (
        <div
          aria-hidden
          className="bg-foreground text-background pointer-events-none absolute z-10 rounded-md px-2.5 py-1.5 text-xs whitespace-nowrap shadow-[var(--shadow-2)]"
          style={{
            left: hover.x,
            top: hover.y,
            transform: "translate(-50%, calc(-100% - 10px))",
          }}
        >
          <span className="font-semibold">{hover.share.code}</span>:{" "}
          {hover.share.count === 1 ? "1 person" : `${hover.share.count} people`}
          {hover.share.percent === null ? "" : `, ${hover.share.percent}%`}
          {hover.share.target === null ? "" : `. Curve ${hover.share.target}%`}
        </div>
      ) : null}
    </div>
  );
}

/** Above a tail's peak, or inside a wide middle area. */
function labelAt(cut: Cut): { x: number; y: number; inside: boolean } {
  const wide = cut.to - cut.from > 0.9 && cut.from < 0 && cut.to > 0;
  if (wide) {
    const z = (Math.max(cut.from, -2.5) + Math.min(cut.to, 2.5)) / 2;
    return { x: xOf(z), y: yOf(z) + 52, inside: true };
  }
  const top = Math.max(cut.from, Math.min(0, cut.to));
  const z =
    cut.to <= 0
      ? Math.max(-2.75, cut.to - 0.6)
      : cut.from >= 0
        ? Math.min(2.75, cut.from + 0.6)
        : (cut.from + cut.to) / 2;
  return { x: xOf(z), y: yOf(top) - 34, inside: false };
}
