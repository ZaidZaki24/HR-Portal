import type { CSSProperties } from "react";

/**
 * Small line drawings for empty states (A-102): with the explanatory
 * sentence switched off (A-101), the picture says what kind of empty this
 * is. Each stroke draws itself once, in order (`.scene-stroke` in
 * globals.css); under reduced motion they are simply there. Decorative: the
 * state's title carries the meaning.
 */
export type SceneKind = "cascade" | "check" | "search" | "inbox";

const step = (i: number) => ({ "--i": i }) as CSSProperties;

function Stroke({ d, i }: { d: string; i: number }) {
  return <path className="scene-stroke" d={d} pathLength={1} style={step(i)} />;
}

export function EmptyScene({ kind }: { kind: SceneKind }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 96 64"
      className="text-brand-strong relative mx-auto mb-4 h-16 w-24"
    >
      {kind === "cascade" ? (
        <>
          {/* A goal above, two KPIs under it, and the third place still open. */}
          <Stroke
            i={0}
            d="M48 15 V27 M48 27 H22 V43 M48 27 V43 M48 27 H74 V43"
          />
          <Stroke i={1} d="M48 5 a5 5 0 1 1 0 10 a5 5 0 1 1 0 -10" />
          <Stroke i={2} d="M22 43 a5 5 0 1 1 0 10 a5 5 0 1 1 0 -10" />
          <Stroke i={3} d="M48 43 a5 5 0 1 1 0 10 a5 5 0 1 1 0 -10" />
          <path
            className="scene-stroke opacity-40"
            d="M74 43 a5 5 0 1 1 0 10 a5 5 0 1 1 0 -10"
            pathLength={1}
            style={step(4)}
          />
          <circle className="scene-dot" cx="48" cy="10" r="2" style={step(2)} />
        </>
      ) : kind === "check" ? (
        <>
          {/* All done: a circle closes and a tick lands in it. */}
          <Stroke i={0} d="M48 10 a22 22 0 1 1 0 44 a22 22 0 1 1 0 -44" />
          <Stroke i={2} d="M37 33 L45 41 L60 25" />
        </>
      ) : kind === "search" ? (
        <>
          {/* A lens sweeps and finds nothing. */}
          <Stroke i={0} d="M42 12 a15 15 0 1 1 0 30 a15 15 0 1 1 0 -30" />
          <Stroke i={1} d="M53 38 L66 51" />
          <Stroke i={2} d="M34 22 a10 10 0 0 1 9 -5" />
        </>
      ) : (
        <>
          {/* An empty tray, with nothing on its way in. */}
          <Stroke
            i={0}
            d="M16 36 H34 L38 43 H58 L62 36 H80 V50 a4 4 0 0 1 -4 4 H20 a4 4 0 0 1 -4 -4 Z"
          />
          <Stroke i={1} d="M30 24 H66" />
          <Stroke i={2} d="M36 14 H60" />
        </>
      )}
    </svg>
  );
}
