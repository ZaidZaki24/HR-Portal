import React from 'react';
import { useAudio } from '../context/AudioContext';
import { Play, Pause, Bookmark, FileText, CheckCircle2, Sparkles, Mic } from 'lucide-react';

export const HeroBanner = ({ track, onTakeCheckpoint }) => {
  const {
    currentTrack,
    isPlaying,
    playTrack,
    pauseTrack,
    playLeaderNote,
    toggleFavorite,
    isFavorite,
    setSelectedTrack
  } = useAudio();

  if (!track) return null;

  const isCurrentPlaying =
    (currentTrack?.id === track.id || currentTrack?.id === track.id + 1000) && isPlaying;
  const rawId = track.id > 1000 ? track.id - 1000 : track.id;
  const favorited = isFavorite(rawId);
  const isCompleted = track.progress?.completed || track.progress?.verified_badge;

  const handlePlayToggle = () => {
    if (isCurrentPlaying) {
      pauseTrack();
    } else {
      playTrack(track);
    }
  };

  return (
    <section className="relative rounded-xl overflow-hidden bg-gradient-to-r from-zinc-900/90 via-zinc-900/60 to-zinc-950/40 p-6 sm:p-8 flex flex-col md:flex-row items-center gap-6 border border-white/5 shadow-2xl transition-all duration-300">
      
      {/* Ambient background glow accent */}
      <div
        className="absolute -right-20 -top-20 w-64 h-64 rounded-full bg-accent/10 blur-3xl pointer-events-none"
        aria-hidden="true"
      />

      {/* Cover Art with subtle tactile zoom */}
      <div className="relative group shrink-0 cursor-pointer" onClick={handlePlayToggle}>
        <img
          src={track.cover_url}
          alt={track.title}
          className="w-36 h-36 sm:w-44 sm:h-44 rounded-lg object-cover shadow-2xl bg-zinc-800 transition-transform duration-300 group-hover:scale-105"
        />
        <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity rounded-lg flex items-center justify-center">
          <div className="w-12 h-12 rounded-full bg-accent text-on-accent flex items-center justify-center shadow-lg">
            {isCurrentPlaying ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current translate-x-0.5" />
            )}
          </div>
        </div>
      </div>

      {/* Dynamic Metadata & Controls */}
      <div className="flex-1 space-y-2.5 text-center md:text-left min-w-0">
        
        {/* Badges */}
        <div className="flex items-center justify-center md:justify-start gap-2 flex-wrap">
          <span className="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded bg-accent text-on-accent shadow-sm">
            {track.is_leader_pick ? 'Executive Pick' : 'Now Selected'}
          </span>
          <span className="text-xs text-zinc-400 font-mono">
            {track.track_category}
          </span>
          <span className="text-zinc-600">•</span>
          <span className="text-xs text-zinc-400 font-mono">
            {track.duration_display}
          </span>
          {isCompleted && (
            <span className="text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/10 text-accent flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> Verified
            </span>
          )}
        </div>

        {/* Dynamic Title */}
        <h1 className="text-2xl sm:text-4xl font-heading font-bold text-white uppercase tracking-tight leading-tight line-clamp-2">
          {track.title}
        </h1>

        {/* Dynamic Subtitle / Leader Recommendation */}
        <div className="text-xs text-zinc-400 font-medium truncate">
          {track.leader_name ? (
            <span className="text-zinc-300">
              Curated by <span className="text-white font-semibold">{track.leader_name}</span> ({track.leader_role})
            </span>
          ) : (
            <span>{track.subtitle || track.author}</span>
          )}
        </div>

        {/* Dynamic Description */}
        <p className="text-xs text-zinc-300 max-w-xl line-clamp-2 leading-relaxed">
          {track.description}
        </p>

        {/* Interactive Action Buttons */}
        <div className="flex items-center justify-center md:justify-start gap-3 pt-2 flex-wrap">
          <button
            onClick={handlePlayToggle}
            className="px-5 py-2.5 rounded-full bg-accent hover:bg-accent-press text-on-accent text-xs font-semibold uppercase tracking-wider flex items-center gap-2 shadow-lg transition-transform active:scale-95 cursor-pointer"
          >
            {isCurrentPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current" />
                <span>Pause Audio</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Play Now</span>
              </>
            )}
          </button>

          {track.leader_voice_note_url && (
            <button
              onClick={() => playLeaderNote(track)}
              className="px-4 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold uppercase tracking-wider transition-colors flex items-center gap-1.5 cursor-pointer"
              title="Play 60s Executive Voice Note"
            >
              <Mic className="w-3.5 h-3.5 text-accent" />
              <span>Voice Note</span>
            </button>
          )}

          {onTakeCheckpoint && (
            <button
              onClick={() => onTakeCheckpoint(track)}
              className="px-4 py-2.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 hover:text-white text-xs font-semibold uppercase tracking-wider transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Checkpoint</span>
            </button>
          )}

          <button
            onClick={() => toggleFavorite(rawId)}
            className={`p-2.5 rounded-full border transition-all cursor-pointer ${
              favorited
                ? 'bg-accent border-accent text-on-accent shadow-sm'
                : 'border-white/10 text-zinc-400 hover:text-white hover:bg-white/5'
            }`}
            title={favorited ? 'Saved in Your Library' : 'Save to Library'}
            aria-label="Bookmark to library"
          >
            <Bookmark className={`w-3.5 h-3.5 ${favorited ? 'fill-current' : ''}`} />
          </button>
        </div>

      </div>
    </section>
  );
};
