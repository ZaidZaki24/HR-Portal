/**
 * "Switching views" loader: slats turning. From circle-loaders (venetian.svg,
 * CC0, Dominika Kissi), inlined with the bare `svg {}` rule scoped to `.ven`
 * so it cannot recolour other icons; the ink follows the text colour.
 * Honours prefers-reduced-motion (slats rest at fixed angles).
 */

import type { CSSProperties } from "react";

const SLATS = Array.from({ length: 9 }, (_, i) => i);

export function VenetianLoader({
  size = 16,
  label = "Loading",
}: {
  size?: number;
  label?: string;
}) {
  return (
    <span role="status" className="inline-flex shrink-0">
      <svg
        className="ven"
        viewBox="0 0 64 64"
        width={size}
        height={size}
        fill="none"
        aria-hidden
      >
        <style>{`
          .ven { --dur: 2.6s; --n: 9; --rate: 1; }
          .ven-slat {
            fill: url(#ven-face);
            transform-box: fill-box;
            transform-origin: center;
            animation: ven-turn calc(var(--dur) * var(--rate, 1)) infinite;
            animation-delay: calc(var(--i) * var(--dur) * var(--rate, 1) / var(--n) * -1);
          }
          @keyframes ven-turn {
            0%   { transform: scaleY(1);   opacity: 1;  animation-timing-function: ease-in; }
            50%  { transform: scaleY(.02); opacity: .5; animation-timing-function: ease-out; }
            100% { transform: scaleY(1);   opacity: 1; }
          }
          @media (prefers-reduced-motion: reduce) {
            .ven-slat {
              animation: none;
              transform: scaleY(calc(.15 + .85 * (1 - var(--i) / var(--n))));
            }
          }
        `}</style>
        <defs>
          <clipPath id="ven-disc">
            <circle cx="32" cy="32" r="32" />
          </clipPath>
          <linearGradient id="ven-face" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity=".55" />
            <stop offset="100%" stopColor="currentColor" stopOpacity=".08" />
          </linearGradient>
        </defs>
        <g clipPath="url(#ven-disc)">
          {SLATS.map((i) => (
            <rect
              key={i}
              className="ven-slat"
              x="-2"
              y={(i * 64) / 9}
              width="68"
              height={64 / 9}
              style={{ "--i": i } as CSSProperties}
            />
          ))}
        </g>
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}
