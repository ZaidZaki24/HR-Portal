/* ==================================================================== *
 * The revolving dot field behind the wordmark.
 *
 * A disc of small dots, biased toward the rim so the shape reads as a
 * ring rather than a blob, turning slowly with a counter-turning inner
 * field so the motion never looks like a single rigid object.
 *
 * Positions are generated from a fixed seed rather than Math.random, so
 * the server and the client agree and React never has to reconcile a
 * different set of circles.
 * ==================================================================== */

/** mulberry32 — small, fast, and identical on both sides of hydration. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* The field follows the curtain's own ground, so it inverts with the
   theme instead of disappearing into it. Depth comes from size and
   opacity, not from hue. */
const DOT = "var(--curtain-dot)";

function makeDots(count: number, seed: number, innerBias: number) {
  const next = rng(seed);
  return Array.from({ length: count }, (_, i) => {
    const angle = next() * Math.PI * 2;
    // pow < 0.5 pushes samples outward; the constant is the ring's tightness.
    const radius = 11 + 38 * Math.pow(next(), innerBias);
    const twinkle = next();
    return {
      key: i,
      cx: 50 + Math.cos(angle) * radius,
      cy: 50 + Math.sin(angle) * radius,
      r: 0.12 + next() * 0.26,
      opacity: 0.16 + next() * 0.74,
      dur: 2.6 + twinkle * 4.2,
      delay: twinkle * 5,
    };
  });
}

const OUTER = makeDots(340, 20260814, 0.38);
const INNER = makeDots(130, 99001, 0.92);

function Ring({
  dots,
  seconds,
  reverse,
}: {
  dots: ReturnType<typeof makeDots>;
  seconds: number;
  reverse?: boolean;
}) {
  return (
    <g
      style={{
        transformOrigin: "50% 50%",
        animation: `spin ${seconds}s linear infinite${reverse ? " reverse" : ""}`,
      }}
    >
      {dots.map((d) => (
        <circle
          key={d.key}
          cx={d.cx}
          cy={d.cy}
          r={d.r}
          fill={DOT}
          opacity={d.opacity}
          style={{
            animation: `pulse-soft ${d.dur}s ease-in-out ${d.delay}s infinite`,
          }}
        />
      ))}
    </g>
  );
}

export function DotField({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
      focusable="false"
    >
      <Ring dots={OUTER} seconds={90} />
      <Ring dots={INNER} seconds={64} reverse />
    </svg>
  );
}
