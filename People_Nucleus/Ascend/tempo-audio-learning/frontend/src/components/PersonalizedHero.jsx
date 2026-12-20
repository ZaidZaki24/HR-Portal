import React, { useState } from 'react';
import { useAudio } from '../context/AudioContext';
import { ChevronRight } from 'lucide-react';

const greetingFor = (hour) => {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
};

// Greeting with a slim, clickable 50% audio-cap meter directly underneath.
export const PersonalizedHero = ({ onNavigateProfile }) => {
  const { userProfile, activeUser } = useAudio();
  const [greeting] = useState(() => greetingFor(new Date().getHours()));

  const user = userProfile?.user || {};
  const stats = userProfile?.stats || {};

  const fullName = activeUser?.name || user.name || 'Tazeen Shahid';
  const firstName = fullName.trim().split(' ')[0];

  const loggedHours = stats.audio_hours_logged ?? 0;
  const maxCapHours = stats.max_audio_cap_hours ?? 20.0;
  const capRatio = Math.min(1, loggedHours / maxCapHours);
  const remainingHours = Math.max(0, maxCapHours - loggedHours);
  const isCapReached = loggedHours >= maxCapHours || stats.cap_reached;

  return (
    <section className="rise space-y-4" style={{ '--i': 0 }}>
      <h1 className="text-4xl sm:text-5xl font-semibold tracking-[-0.035em] text-fg leading-[1.05]">
        {greeting}, <span className="text-accent text-glow">{firstName}</span>
      </h1>

      <button
        onClick={onNavigateProfile}
        className="group w-full max-w-2xl flex items-center gap-3 sm:gap-4 text-left cursor-pointer"
        aria-label={`Audio hours: ${loggedHours.toFixed(1)} of ${maxCapHours.toFixed(0)}. Open your learning record`}
      >
        <span className="shrink-0 text-sm whitespace-nowrap">
          <span className="text-fg font-semibold tabular-nums">{loggedHours.toFixed(1)}</span>
          <span className="text-fg-muted"> / {maxCapHours.toFixed(0)}h audio</span>
        </span>

        <span
          className="relative flex-1 h-2 rounded-full bg-white/[0.08]"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={maxCapHours}
          aria-valuenow={loggedHours}
        >
          <span
            className={`meter-fill absolute inset-y-0 left-0 w-full origin-left rounded-full ${isCapReached ? 'bg-warn' : 'bg-brand-gradient'}`}
            style={{ transform: `scaleX(${capRatio})` }}
          />
          {/* Glowing playhead at the current position */}
          <span
            className="meter-head absolute top-1/2 w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full bg-fg shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-accent)_25%,transparent),0_0_16px_color-mix(in_oklab,var(--color-accent)_70%,transparent)] transition-transform duration-200 group-hover:scale-125"
            style={{ left: `${capRatio * 100}%` }}
          />
        </span>

        <span className={`shrink-0 text-sm whitespace-nowrap ${isCapReached ? 'text-warn font-medium' : 'text-fg-muted'}`}>
          {isCapReached ? 'Cap reached' : `${remainingHours.toFixed(1)}h left`}
        </span>
        <ChevronRight className="w-4 h-4 shrink-0 text-fg-subtle transition-[color,transform] duration-200 group-hover:text-fg group-hover:translate-x-0.5" />
      </button>
    </section>
  );
};
