import React from 'react';

const RINGS = [120, 210, 310, 430, 570, 730];

// Concentric "signal" rings with two slow ripples, centred on the element's
// position. Decorative only; place it inside a positioned container.
export const SignalRings = ({ className = '', strength = 1 }) => (
  <svg
    className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 overflow-visible ${className}`}
    width="1500"
    height="1500"
    viewBox="-750 -750 1500 1500"
    aria-hidden="true"
  >
    {RINGS.map((r, i) => (
      <circle
        key={r}
        r={r}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth={i === 2 ? 1.25 : 1}
        opacity={(i === 2 ? 0.28 : 0.12 - i * 0.012) * strength}
      />
    ))}
    <circle className="signal-ripple" r="430" fill="none" stroke="var(--color-accent)" strokeWidth="1.5" opacity={strength} />
    <circle className="signal-ripple" r="430" fill="none" stroke="var(--color-accent)" strokeWidth="1" opacity={strength} style={{ animationDelay: '3.5s' }} />
  </svg>
);
