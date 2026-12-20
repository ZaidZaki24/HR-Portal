import React from 'react';
import { useAudio } from '../context/AudioContext';
import { Play, Pause } from 'lucide-react';
import { NowPlayingBars } from './NowPlayingBars';

// Spotify "quick picks" tiles: one click resumes the title.
export const ContinueListening = ({ tracks = [] }) => {
  const { currentTrack, isPlaying, playTrack, pauseTrack } = useAudio();

  if (tracks.length === 0) return null;

  return (
    <section className="rise space-y-3" style={{ '--i': 2 }}>
      <h2 className="text-xl font-semibold tracking-tight text-fg">Continue listening</h2>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
        {tracks.map((track) => {
          const isCurrent = (currentTrack?.id === track.id) || (currentTrack?.id === track.id + 1000);
          const isThisPlaying = isCurrent && isPlaying;
          const pct = track.progress_pct ?? 0;

          return (
            <button
              key={track.id}
              onClick={() => (isThisPlaying ? pauseTrack() : playTrack(track))}
              className="press group relative flex items-center h-16 rounded-xl bg-white/[0.035] ring-1 ring-white/[0.06] hover:bg-white/[0.07] hover:ring-accent/30 overflow-hidden text-left cursor-pointer"
              aria-label={`${isThisPlaying ? 'Pause' : 'Resume'} ${track.title}`}
            >
              <img src={track.cover_url} alt="" className="h-16 w-16 object-cover shrink-0 bg-slate-900" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />

              <div className="min-w-0 flex-1 px-3">
                <p className={`text-sm font-semibold truncate ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                  {track.title}
                </p>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="h-1 flex-1 max-w-[120px] rounded-full bg-white/15 overflow-hidden">
                    <div className="h-full bg-brand-gradient" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="text-xs text-fg-muted tabular-nums">{pct}%</span>
                </div>
              </div>

              <span className="mr-3 shrink-0 w-9 h-9 flex items-center justify-center">
                {isThisPlaying ? (
                  <>
                    <NowPlayingBars className="group-hover:hidden" />
                    <span className="hidden group-hover:flex w-9 h-9 rounded-full bg-accent text-on-accent items-center justify-center">
                      <Pause className="w-4 h-4 fill-current" />
                    </span>
                  </>
                ) : (
                  <span className="w-9 h-9 rounded-full bg-accent text-on-accent flex items-center justify-center shadow-lg shadow-black/40 opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:scale-100 transition-[transform,opacity] duration-200 ease-[var(--ease-out)]">
                    <Play className="w-4 h-4 fill-current translate-x-px" />
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
