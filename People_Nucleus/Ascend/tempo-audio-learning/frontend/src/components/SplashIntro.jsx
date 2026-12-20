import React, { useEffect, useState } from 'react';
import { TempoLogo } from './TempoLogo';

// Level meter heights (in px) that rise under "Level up." like an EQ.
const BARS = [14, 22, 30, 40, 52, 40, 30, 22, 14];

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Brand intro on app load: "Press play. Level up." Click or any key skips it.
export const SplashIntro = () => {
  const [phase, setPhase] = useState('show'); // 'show' | 'exit' | 'done'

  useEffect(() => {
    const holdMs = prefersReducedMotion() ? 700 : 2000;
    const exitTimer = setTimeout(() => setPhase((p) => (p === 'show' ? 'exit' : p)), holdMs);
    const skip = () => setPhase((p) => (p === 'show' ? 'exit' : p));
    window.addEventListener('keydown', skip);
    return () => {
      clearTimeout(exitTimer);
      window.removeEventListener('keydown', skip);
    };
  }, []);

  if (phase === 'done') return null;

  return (
    <div
      onClick={() => setPhase('exit')}
      onAnimationEnd={(e) => {
        if (phase === 'exit' && e.target === e.currentTarget) setPhase('done');
      }}
      className={`theme-dark fixed inset-0 z-[200] flex items-center justify-center bg-ground cursor-pointer select-none overflow-hidden ${
        phase === 'exit' ? 'splash-exit' : ''
      }`}
      role="presentation"
      aria-hidden="true"
    >
      {/* Brand wash */}
      <div className="absolute -top-1/3 left-1/2 -translate-x-1/2 w-[900px] h-[900px] rounded-full bg-brand-magenta/20 blur-[120px]" />
      <div className="absolute -bottom-1/2 -left-1/4 w-[700px] h-[700px] rounded-full bg-brand-purple/20 blur-[120px]" />
      <div className="absolute -bottom-1/2 -right-1/4 w-[600px] h-[600px] rounded-full bg-brand-orange/10 blur-[120px]" />

      <div className="relative flex flex-col items-center text-center px-6">
        <div className="relative">
          <span className="splash-ripple absolute inset-0 m-auto w-40 h-40 rounded-full border-2 border-brand-magenta/70" />
          <TempoLogo size={190} draw className="splash-logo relative" />
        </div>

        <h1 className="mt-8 font-heading font-bold tracking-tight leading-none text-4xl sm:text-6xl">
          <span className="splash-word inline-block text-fg" style={{ animationDelay: '420ms' }}>
            Press play.
          </span>{' '}
          <span className="splash-sheen inline-block">Level up.</span>
        </h1>

        <div className="mt-8 flex items-end gap-1.5 h-[52px]">
          {BARS.map((h, i) => (
            <span
              key={i}
              className="splash-bar w-1.5 rounded-full bg-brand-gradient"
              style={{ height: h, animationDelay: `${1050 + i * 45}ms` }}
            />
          ))}
        </div>

        <p className="splash-word mt-6 text-sm text-fg-muted" style={{ animationDelay: '1300ms' }}>
          Tempo by JazzWorld
        </p>
      </div>
    </div>
  );
};
