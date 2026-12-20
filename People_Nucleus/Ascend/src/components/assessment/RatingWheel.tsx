"use client";

import { useState, type KeyboardEvent } from "react";
import clsx from "clsx";
import { LEVELS, MAX_LEVEL, PROFICIENCY_LABELS, type ProficiencyLevel as Level } from "@/lib/types";

/* ==================================================================== *
 * A wheel of seven segments, P1 at the top running clockwise to P7. The
 * candidate taps the segment for the level they work at today; segments up
 * to it fill in that level's colour. The role's target is marked with a bar
 * on the rim. Arrow keys move the rating; it is a radio group to assistive
 * technology.
 * ==================================================================== */

const SIZE = 168;
const C = SIZE / 2;
const R_OUT = 72;
const R_IN = 49;
const GAP_DEG = 4;
const STEP = 360 / MAX_LEVEL;

const polar = (r: number, deg: number) => {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(rad), C + r * Math.sin(rad)] as const;
};

function segment(level: number) {
  const a0 = (level - 1) * STEP + GAP_DEG / 2;
  const a1 = level * STEP - GAP_DEG / 2;
  const [x0, y0] = polar(R_OUT, a0);
  const [x1, y1] = polar(R_OUT, a1);
  const [x2, y2] = polar(R_IN, a1);
  const [x3, y3] = polar(R_IN, a0);
  return `M${x0} ${y0} A${R_OUT} ${R_OUT} 0 0 1 ${x1} ${y1} L${x2} ${y2} A${R_IN} ${R_IN} 0 0 0 ${x3} ${y3} Z`;
}

export function RatingWheel({
  label,
  value,
  target,
  onChange,
}: {
  /** The skill's name, for assistive technology. */
  label: string;
  value?: Level;
  target?: Level;
  onChange: (level: Level) => void;
}) {
  const [hover, setHover] = useState<Level | null>(null);
  const shown = hover ?? value ?? null;
  const tone = value ? `var(--prof-${value})` : "var(--brand)";

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = Math.min(MAX_LEVEL, Math.max(1, (value ?? (step > 0 ? 0 : 2)) + step)) as Level;
    onChange(next);
  };

  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      width={SIZE}
      height={SIZE}
      role="radiogroup"
      aria-label={`Your level in ${label}`}
      tabIndex={0}
      onKeyDown={onKey}
      onMouseLeave={() => setHover(null)}
      className="mx-auto block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-4 focus-visible:ring-offset-[var(--surface)]"
    >
      {LEVELS.map((l) => {
        const filled = value !== undefined && l <= value;
        const previewed = hover !== null && l <= hover && !filled;
        const [tx, ty] = polar((R_OUT + R_IN) / 2, (l - 0.5) * STEP);
        return (
          <g
            key={l}
            role="radio"
            aria-checked={value === l}
            aria-label={`P${l} ${PROFICIENCY_LABELS[l]}`}
            onClick={() => onChange(l)}
            onMouseEnter={() => setHover(l)}
            className="cursor-pointer"
          >
            <path
              d={segment(l)}
              style={{
                fill: filled ? tone : previewed ? "color-mix(in srgb, var(--brand) 22%, transparent)" : "var(--sunken)",
                stroke: value === l ? "var(--text-1)" : "transparent",
                strokeWidth: 1.5,
              }}
              className="motion-safe:transition-[fill] motion-safe:duration-150"
            />
            <text
              x={tx}
              y={ty}
              textAnchor="middle"
              dominantBaseline="central"
              className={clsx("pointer-events-none select-none text-[11px] font-semibold", filled ? "fill-[var(--surface)]" : "fill-[var(--text-2)]")}
            >
              {l}
            </text>
          </g>
        );
      })}

      {target ? (() => {
        // The role's target: a bar along the outside of its segment.
        const a0 = (target - 1) * STEP + GAP_DEG;
        const a1 = target * STEP - GAP_DEG;
        const [x0, y0] = polar(R_OUT + 6, a0);
        const [x1, y1] = polar(R_OUT + 6, a1);
        return (
          <path
            d={`M${x0} ${y0} A${R_OUT + 6} ${R_OUT + 6} 0 0 1 ${x1} ${y1}`}
            fill="none"
            strokeWidth={3}
            strokeLinecap="round"
            className="stroke-[var(--text-1)]"
            aria-hidden="true"
          />
        );
      })() : null}

      <text x={C} y={C - 6} textAnchor="middle" dominantBaseline="central" className={clsx("select-none text-[26px] font-bold", shown ? "fill-[var(--text-1)]" : "fill-[var(--text-3)]")}>
        {shown ? `P${shown}` : "—"}
      </text>
      <text x={C} y={C + 16} textAnchor="middle" dominantBaseline="central" className="select-none fill-[var(--text-2)] text-[11px] font-medium">
        {shown ? PROFICIENCY_LABELS[shown] : "Tap to rate"}
      </text>
    </svg>
  );
}
