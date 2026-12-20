"use client";

import clsx from "clsx";
import { Check } from "lucide-react";

/* ==================================================================== *
 * "Your assessment is being written" — as a picture rather than a list.
 *
 * A ring of competency nodes around a pulsing core, with a sweep hand that
 * rotates over them. Each node fills and ticks as its questions land, so the
 * shape itself carries the progress and the wait reads as work happening
 * rather than a stalled page.
 *
 * Geometry note: nodes are positioned with left/top computed from cos/sin
 * rather than a percentage translate. A percentage translate resolves
 * against the element's own box, and these boxes are sized by their content,
 * so that route collapses them onto the centre.
 *
 * Every motion here is decorative. Under prefers-reduced-motion the
 * animations stop and the same information is still readable from the fill
 * and the tick — see the reduced-motion block in globals.css.
 * ==================================================================== */

export function PreparingDial({
  competencies,
  ready,
  centre,
}: {
  competencies: { id: string; name: string }[];
  /** Ids whose work has landed. Empty for a job with no per-item progress. */
  ready: string[];
  /**
   * Overrides the core readout. Used where the job reports no per-item
   * progress — a plan is written in one pass, and showing a percentage for
   * it would be a made-up number.
   */
  centre?: { value: string; caption: string };
}) {
  const count = Math.max(competencies.length, 1);
  const done = competencies.filter((c) => ready.includes(c.id)).length;
  const percent = Math.round((done / count) * 100);

  // Radius as a share of the square, leaving room for the node itself.
  const radius = 38;

  return (
    <div className="flex flex-col items-center">
      <div className="relative aspect-square w-full max-w-[320px]">
        {/* Orbit guide */}
        <span
          aria-hidden
          className="absolute inset-[12%] rounded-full"
          style={{ boxShadow: "inset 0 0 0 1px var(--line)" }}
        />

        {/* Sweep hand — one rotation every four seconds */}
        <span
          aria-hidden
          className="prep-sweep absolute inset-[12%] rounded-full"
          style={{
            background:
              "conic-gradient(from 0deg, transparent 0deg, transparent 300deg, var(--brand-soft) 350deg, transparent 360deg)",
          }}
        />

        {/* Core: the count, and a pulse that says the job is alive */}
        <span
          aria-hidden
          className="prep-core absolute left-1/2 top-1/2 flex h-[86px] w-[86px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]"
        >
          <span className="tnum text-title font-semibold leading-none">
            {centre ? centre.value : `${percent}%`}
          </span>
          <span className="mt-1 text-label text-subtle">
            {centre ? centre.caption : `${done} of ${count}`}
          </span>
        </span>

        {competencies.map((competency, index) => {
          // Start at twelve o'clock and go clockwise.
          const angle = (index / count) * 2 * Math.PI - Math.PI / 2;
          const left = 50 + radius * Math.cos(angle);
          const top = 50 + radius * Math.sin(angle);
          const isReady = ready.includes(competency.id);

          return (
            <span
              key={competency.id}
              className="absolute flex h-9 w-9 items-center justify-center"
              style={{
                left: `${left}%`,
                top: `${top}%`,
                marginLeft: -18,
                marginTop: -18,
              }}
            >
              {/* Ping ring while this one is still being written */}
              {!isReady ? (
                <span
                  aria-hidden
                  className="prep-ping absolute inset-0 rounded-full"
                  style={{
                    boxShadow: "0 0 0 1px var(--line-strong)",
                    animationDelay: `${index * 0.35}s`,
                  }}
                />
              ) : null}

              <span
                className={clsx(
                  "relative flex h-9 w-9 items-center justify-center rounded-full transition-all duration-500",
                  isReady
                    ? "bg-success text-white shadow-sm"
                    : "bg-surface-2 text-subtle shadow-[inset_0_0_0_1px_var(--line-strong)]",
                )}
                title={competency.name}
              >
                {isReady ? (
                  <Check size={16} strokeWidth={3} />
                ) : (
                  <span className="tnum text-label font-semibold">{index + 1}</span>
                )}
              </span>
            </span>
          );
        })}
      </div>

      {/* The names, so the picture is not the only way to read it */}
      <ul className="mt-5 flex flex-wrap justify-center gap-2">
        {competencies.map((competency, index) => {
          const isReady = ready.includes(competency.id);
          return (
            <li
              key={competency.id}
              className={clsx(
                "flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-label transition-colors duration-500",
                isReady
                  ? "bg-success-soft text-success"
                  : "bg-surface-2 text-muted shadow-[inset_0_0_0_1px_var(--line)]",
              )}
            >
              <span className="tnum font-semibold opacity-70">{index + 1}</span>
              {competency.name}
            </li>
          );
        })}
      </ul>

      <p aria-live="polite" className="sr-only">
        {done} of {count} competencies ready.
      </p>
    </div>
  );
}
