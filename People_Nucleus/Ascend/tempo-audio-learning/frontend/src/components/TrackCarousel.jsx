import React from 'react';
import { TrackCard } from './TrackCard';

export const TrackCarousel = ({
  whiteTitle = "CURATED",
  pinkTitle = "SELECTION",
  title, // fallback if single string passed
  subtitle,
  badge,
  tracks,
  onTakeCheckpoint
}) => {
  if (!tracks || tracks.length === 0) return null;

  // Stagger offsets for an organic, curated asymmetrical layout
  const STAGGER_OFFSETS = [
    'md:translate-y-0',
    'md:translate-y-12',
    'md:translate-y-4',
    'md:translate-y-16',
    'md:translate-y-8',
    'md:translate-y-14'
  ];

  // If a single title string was passed, split into white and pink parts
  let displayWhite = whiteTitle;
  let displayPink = pinkTitle;
  if (title && whiteTitle === "CURATED" && pinkTitle === "SELECTION") {
    const parts = title.split(' ');
    if (parts.length > 1) {
      displayWhite = parts.slice(0, Math.ceil(parts.length / 2)).join(' ');
      displayPink = parts.slice(Math.ceil(parts.length / 2)).join(' ');
    } else {
      displayWhite = title;
      displayPink = "";
    }
  }

  return (
    <section className="py-8 relative z-10">
      
      {/* Contrasting Editorial Section Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          {badge && (
            <div className="text-[11px] font-condensed uppercase tracking-widest font-bold text-accent mb-1">
              // {badge}
            </div>
          )}
          
          <h2 className="text-3xl sm:text-5xl md:text-6xl font-heading tracking-tight leading-[0.9] uppercase">
            <span className="text-white block">{displayWhite}</span>
            {displayPink && (
              <span className="text-accent block">{displayPink}</span>
            )}
          </h2>

          {subtitle && (
            <p className="text-xs md:text-sm text-fg-muted mt-2 max-w-xl font-sans leading-relaxed">
              {subtitle}
            </p>
          )}
        </div>

        <div className="text-[11px] font-mono text-zinc-500 uppercase tracking-widest hidden md:block">
          [{tracks.length} TITLES AVAILABLE]
        </div>
      </div>

      {/* Asymmetrical Staggered Grid (Curated, Non-Uniform) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 md:gap-8 pb-12">
        {tracks.map((track, index) => {
          const stagger = STAGGER_OFFSETS[index % STAGGER_OFFSETS.length];
          return (
            <TrackCard
              key={track.id}
              track={track}
              staggerClass={stagger}
              onTakeCheckpoint={onTakeCheckpoint}
            />
          );
        })}
      </div>

    </section>
  );
};
