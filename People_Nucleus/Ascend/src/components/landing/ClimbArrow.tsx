"use client";

import { useEffect, useRef, useState } from "react";

/* ==================================================================== *
 * The climb arrow.
 *
 * A bold red curve that runs from each tread of the staircase to the
 * next, drawn progressively as the section scrolls past and led by an
 * arrowhead that travels along it. The arrow is the transition made
 * visible: it says the five steps hand off to each other rather than
 * merely sitting side by side.
 *
 * Geometry is measured from the rendered treads rather than recomputed
 * from the step heights, so gaps, padding and any responsive change stay
 * correct without this file knowing about them.
 *
 * Drawn twice — a casing in the section's own ground, then the red on top
 * — because no single red clears 3:1 against the cream ground, the dark
 * ground AND the blue treads the curve crosses.
 * ==================================================================== */

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How far above a tread's top edge the curve passes. */
const CLEARANCE = 26;

export function ClimbArrow() {
  const host = useRef<HTMLDivElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const [d, setD] = useState("");
  const [len, setLen] = useState(0);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [progress, setProgress] = useState(0);

  /* ---- Measure the treads and build the curve ------------------- */
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const container = el.parentElement;
    if (!container) return;

    const build = () => {
      const treads = Array.from(container.querySelectorAll<HTMLElement>("[data-tread]"));
      if (treads.length < 2) return;

      const base = container.getBoundingClientRect();
      const points = treads.map((t) => {
        const r = t.getBoundingClientRect();
        return {
          x: r.left - base.left + r.width / 2,
          y: r.top - base.top - CLEARANCE,
        };
      });

      // Cubic segments with horizontal control handles: the curve leaves each
      // tread level and arrives at the next level, which reads as a hand-off
      // rather than a straight diagonal.
      let path = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const dx = (b.x - a.x) * 0.5;
        path +=
          ` C ${(a.x + dx).toFixed(1)} ${a.y.toFixed(1)}` +
          ` ${(b.x - dx).toFixed(1)} ${b.y.toFixed(1)}` +
          ` ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      }

      setBox({ w: base.width, h: base.height });
      setD(path);
    };

    build();
    const ro = new ResizeObserver(build);
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  /* ---- Path length, once the path exists ------------------------ */
  useEffect(() => {
    if (pathRef.current && d) setLen(pathRef.current.getTotalLength());
  }, [d]);

  /* ---- Draw with scroll ----------------------------------------- */
  useEffect(() => {
    const el = host.current;
    if (!el || !d) return;

    if (prefersReducedMotion()) {
      setProgress(1);
      return;
    }

    let raf = 0;
    const measure = () => {
      raf = 0;
      const container = el.parentElement;
      if (!container) return;
      const r = container.getBoundingClientRect();
      const vh = window.innerHeight;
      // Starts as the staircase clears the lower third of the viewport and
      // completes over roughly its own height of scrolling.
      const p = (vh * 0.82 - r.top) / Math.max(1, r.height * 0.85);
      setProgress(Math.max(0, Math.min(1, p)));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [d]);

  /* ---- Where the arrowhead sits, and which way it points -------- */
  let head: { x: number; y: number; angle: number } | null = null;
  if (pathRef.current && len > 0 && progress > 0.01) {
    const at = len * progress;
    const p1 = pathRef.current.getPointAtLength(at);
    const p0 = pathRef.current.getPointAtLength(Math.max(0, at - 6));
    head = {
      x: p1.x,
      y: p1.y,
      angle: (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI,
    };
  }

  return (
    <div ref={host} className="pointer-events-none absolute inset-0 z-10" aria-hidden>
      {d ? (
        <svg
          width={box.w}
          height={box.h}
          viewBox={`0 0 ${box.w} ${box.h}`}
          className="overflow-visible"
        >
          {/* Casing: the section's own ground, so the curve reads as cut out
              of the page where it crosses a tread. */}
          <path
            d={d}
            fill="none"
            stroke="var(--highlight-soft)"
            strokeWidth="11"
            strokeLinecap="round"
            strokeDasharray={len}
            strokeDashoffset={len * (1 - progress)}
          />
          <path
            ref={pathRef}
            d={d}
            fill="none"
            stroke="var(--climb-arrow)"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={len}
            strokeDashoffset={len * (1 - progress)}
          />
          {head ? (
            <g transform={`translate(${head.x} ${head.y}) rotate(${head.angle})`}>
              <path
                d="M -3 -8.5 L 11 0 L -3 8.5 Z"
                fill="var(--climb-arrow)"
                stroke="var(--highlight-soft)"
                strokeWidth="2.5"
                strokeLinejoin="round"
                paintOrder="stroke"
              />
            </g>
          ) : null}
        </svg>
      ) : null}
    </div>
  );
}
