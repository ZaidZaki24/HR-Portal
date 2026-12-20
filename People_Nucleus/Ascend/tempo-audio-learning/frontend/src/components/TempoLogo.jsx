import React, { useId } from 'react';

// The Tempo mark: a play button whose apex becomes a pulse, rising into level
// bars and the T of Tempo ("Press play. Level up."). Stroke-only so it stays
// crisp at any size; colours come from the theme, so it works in light mode too.
// `draw` animates the strokes in (used by the intro).
const STROKES = [
  { d: 'M18 64 L18 106 L50 85 Z', len: 1 },              // play
  { d: 'M50 85 H56 L61 98 L67 70 L72 93 L76 85 H104' },   // pulse, running along the baseline
  { d: 'M58 85 V61 H68 V85' },                             // level 1
  { d: 'M76 85 V45 H86 V85' },                             // level 2
  { d: 'M84 22 H120' },                                    // T crossbar
  { d: 'M104 22 V85' }                                     // T stem
];

export const TempoLogo = ({ size = 40, glow = true, draw = false, className = '', title }) => {
  const uid = useId().replace(/:/g, '');
  const grad = `tempo-grad-${uid}`;
  const blur = `tempo-glow-${uid}`;

  const strokes = (props) =>
    STROKES.map((s, i) => (
      <path
        key={i}
        d={s.d}
        pathLength={1}
        className={draw ? 'logo-draw' : undefined}
        style={draw ? { animationDelay: `${120 + i * 110}ms` } : undefined}
        {...props}
      />
    ));

  return (
    <svg
      width={size}
      height={size}
      viewBox="8 12 120 104"
      fill="none"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <linearGradient id={grad} x1="12" y1="100" x2="124" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: 'var(--color-fg)' }} />
          <stop offset="0.38" style={{ stopColor: 'var(--color-brand-a)' }} />
          <stop offset="1" style={{ stopColor: 'var(--color-brand-b)' }} />
        </linearGradient>
        <filter id={blur} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
      </defs>

      <g stroke={`url(#${grad})`} strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round">
        {glow && (
          <g filter={`url(#${blur})`} opacity="0.75" className="light:opacity-0">
            {strokes()}
          </g>
        )}
        {strokes()}
      </g>
    </svg>
  );
};
