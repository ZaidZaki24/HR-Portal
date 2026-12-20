import React from 'react';
import { useAudio } from '../context/AudioContext';
import { Play, Pause, Bookmark, CheckCircle2, Mic } from 'lucide-react';
import { NowPlayingBars } from './NowPlayingBars';

// Spotify-style poster card: the whole card opens details, the floating
// play button rises in on hover and stays pinned while the track plays.
export const TrackCard = ({ track, onOpenDetails, caption }) => {
  const {
    currentTrack,
    isPlaying,
    playTrack,
    pauseTrack,
    playLeaderNote,
    setSelectedTrack,
    toggleFavorite,
    isFavorite
  } = useAudio();

  const isCurrent = (currentTrack?.id === track.id) || (currentTrack?.id === track.id + 1000);
  const isThisPlaying = isCurrent && isPlaying;
  const isCompleted = track.progress?.completed || track.progress?.verified_badge;
  const favorited = isFavorite(track.id);

  const leaderName = track.leader_endorsement?.leader_name || track.leader_name;
  const hasVoiceNote = Boolean(track.leader_endorsement?.voice_note_url || track.leader_voice_note_url);

  const totalDurationMins = track.duration_seconds ? track.duration_seconds / 60 : 15;
  const accumulatedMins = track.progress?.accumulated_minutes || 0;
  const progressPct = track.progress_pct
    ? track.progress_pct
    : (isCompleted ? 100 : Math.min(100, Math.round((accumulatedMins / totalDurationMins) * 100)));
  const showProgress = progressPct > 0 && progressPct < 100;

  const meta = caption || [track.format, track.duration_display].filter(Boolean).join(' · ');

  const openDetails = () => {
    setSelectedTrack(track);
    if (onOpenDetails) onOpenDetails(track);
  };

  const handlePlayToggle = (e) => {
    e.stopPropagation();
    if (isThisPlaying) {
      pauseTrack();
    } else {
      playTrack(track);
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={openDetails}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openDetails();
        }
      }}
      className={`group relative flex flex-col gap-3 p-3 rounded-xl cursor-pointer select-none outline-none transition-colors duration-200 hover:bg-raised focus-visible:bg-raised`}
    >
      {/* Cover */}
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-slate-900">
        <img
          src={track.cover_url}
          alt=""
          className="h-full w-full object-cover"
          loading="lazy"
          onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
        />

        {isCompleted && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-on-media">
            <CheckCircle2 className="w-3 h-3 text-accent" />
            Verified
          </span>
        )}

        <button
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(track.id);
          }}
          className={`press absolute top-2 right-2 w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
            favorited
              ? 'bg-black/70 text-accent'
              : 'bg-black/60 text-on-media opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
          }`}
          title={favorited ? 'Saved to your library' : 'Save to your library'}
          aria-label={favorited ? 'Remove from library' : 'Save to library'}
          aria-pressed={favorited}
        >
          <Bookmark className={`w-4 h-4 ${favorited ? 'fill-current' : ''}`} />
        </button>

        <button
          onClick={handlePlayToggle}
          className={`absolute bottom-2 right-2 w-11 h-11 rounded-full bg-accent text-on-accent flex items-center justify-center shadow-lg shadow-black/40 cursor-pointer transition-[transform,opacity] duration-200 ease-[var(--ease-out)] active:scale-95 ${
            isThisPlaying
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0'
          }`}
          title={isThisPlaying ? 'Pause' : 'Play'}
          aria-label={isThisPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
        >
          {isThisPlaying ? (
            <Pause className="w-5 h-5 fill-current" />
          ) : (
            <Play className="w-5 h-5 fill-current translate-x-px" />
          )}
        </button>

        {showProgress && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-black/60">
            <div className="h-full bg-brand-gradient" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      {/* Meta */}
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2 min-w-0">
          {isCurrent && <NowPlayingBars isPlaying={isPlaying} className="shrink-0" />}
          <h3
            className={`text-sm font-semibold truncate leading-tight ${isCurrent ? 'text-accent' : 'text-fg'}`}
            title={track.title}
          >
            {track.title}
          </h3>
        </div>

        <p className="text-[13px] text-fg-muted truncate leading-snug">
          {leaderName ? `Picked by ${leaderName}` : (track.author || track.subtitle)}
        </p>

        <div className="flex items-center justify-between gap-2 text-xs text-fg-subtle">
          <span className="truncate">{meta}</span>
          {hasVoiceNote && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                playLeaderNote(track);
              }}
              className="press shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-fg-muted hover:text-fg hover:bg-white/10 cursor-pointer"
              title={`Play ${leaderName || 'leader'}'s 60-second voice note`}
            >
              <Mic className="w-3 h-3" />
              Note
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
