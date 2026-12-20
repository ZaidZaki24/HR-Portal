import React from 'react';
import { useAudio } from '../context/AudioContext';
import {
  Mic,
  Star,
  Play,
  CheckCircle2,
  Bookmark
} from 'lucide-react';

export const LeadershipLibrary = ({ tracks, onTakeCheckpoint }) => {
  const {
    playTrack,
    playLeaderNote,
    currentTrack,
    isPlaying,
    toggleFavorite,
    isFavorite
  } = useAudio();

  // Filter only leader picks
  const leaderPicks = (tracks || []).filter(t => t.is_leader_pick);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-12 animate-in fade-in duration-300">
      
      {/* Editorial Header Banner */}
      <div className="relative border-b border-white/10 pb-8">
        <div className="max-w-3xl space-y-3">
          <div className="text-[11px] font-condensed font-bold uppercase tracking-widest text-accent">
            // EXECUTIVE COMMITTEE SIGNATURE PICKS
          </div>

          <h1 className="text-4xl sm:text-6xl md:text-7xl font-heading tracking-tight leading-[0.9] uppercase">
            <span className="text-white block">THE LEADERSHIP</span>
            <span className="text-accent block">LIBRARY REVEAL</span>
          </h1>

          <p className="text-sm md:text-base text-fg-muted leading-relaxed max-w-2xl font-sans pt-1">
            "People read what their leaders read. A title picked by someone you know beats an anonymous catalogue every time." Listen to 60-second voice recommendations directly from Jazz leadership before tuning in.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2 text-xs font-condensed uppercase tracking-wider">
            <span className="px-3 py-1 rounded-full bg-white/10 text-white font-bold">
              ✓ Verified Leader Voice Notes
            </span>
            <span className="px-3 py-1 rounded-full bg-white/5 text-fg-muted">
              ✓ Dual Leader & Colleague Ratings
            </span>
          </div>
        </div>
      </div>

      {/* Grid of Leaders & Their Picks (Asymmetrical, Borderless, Editorial) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-10">
        {leaderPicks.map((track) => {
          const isThisTrackPlaying = currentTrack?.id === track.id && isPlaying;
          const isCompleted = track.progress?.completed || track.progress?.verified_badge;
          const favorited = isFavorite(track.id);

          return (
            <div
              key={track.id}
              className="bg-panel p-6 sm:p-8 flex flex-col justify-between rounded-minimal transition-all duration-300 group hover:bg-raised"
            >
              <div className="space-y-5">
                {/* Leader Info Header */}
                <div className="flex items-start gap-4 pb-4 border-b border-white/10">
                  <img
                    src={track.leader_avatar}
                    alt={track.leader_name}
                    className="w-14 h-14 rounded-full object-cover"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <h3 className="font-heading text-xl text-white uppercase tracking-wide truncate">
                        {track.leader_name}
                      </h3>
                      {track.leader_voice_note_url && (
                        <button
                          onClick={() => playLeaderNote(track)}
                          className="px-3 py-1 rounded-full bg-accent text-on-accent text-[11px] font-condensed font-bold uppercase tracking-wider flex items-center gap-1.5 shadow-md hover:bg-accent-press transition-all"
                          title="Listen to 60s personal voice note"
                        >
                          <Mic className="w-3 h-3" />
                          <span>60s Note</span>
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-accent font-condensed uppercase tracking-wider font-bold">
                      {track.leader_role}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-fg-muted mt-1 font-mono">
                      <span className="flex items-center text-white">
                        <Star className="w-3 h-3 fill-white mr-1" />
                        {track.leader_rating} Leader
                      </span>
                      <span>/</span>
                      <span>{track.colleague_reviews_count} Colleague Ratings</span>
                    </div>
                  </div>
                </div>

                {/* Leader Quote Block */}
                <div className="pl-3 border-l-2 border-accent text-xs text-zinc-300 italic leading-relaxed">
                  "{track.leader_quote}"
                </div>

                {/* Selected Title Details (Sharp image, no borders) */}
                <div className="flex gap-4 items-center bg-black/50 p-3 rounded-minimal">
                  <img
                    src={track.cover_url}
                    alt={track.title}
                    className="w-16 h-20 object-cover rounded-minimal bg-zinc-900 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-0.5 text-[11px] font-condensed uppercase tracking-wider font-bold">
                      <span className="text-accent">
                        {track.track_category}
                      </span>
                      <span className="text-zinc-500">•</span>
                      <span className="text-zinc-400">
                        {track.duration_display}
                      </span>
                    </div>
                    <h4 className="font-heading text-lg text-white uppercase tracking-wide truncate group-hover:text-accent transition-colors">
                      {track.title}
                    </h4>
                    <p className="text-xs text-fg-muted truncate">
                      {track.author}
                    </p>
                  </div>

                  <button
                    onClick={() => toggleFavorite(track.id)}
                    className={`p-2 rounded-full transition-colors ${
                      favorited ? 'text-accent' : 'text-zinc-600 hover:text-white'
                    }`}
                  >
                    <Bookmark className={`w-4 h-4 ${favorited ? 'fill-current' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Action Buttons (Pill shaped, no borders) */}
              <div className="grid grid-cols-2 gap-3 pt-6">
                <button
                  onClick={() => playTrack(track)}
                  className="pill-btn py-3 px-4 text-xs flex items-center justify-center gap-2 shadow-lg"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{isThisTrackPlaying ? 'Playing' : 'Play Track'}</span>
                </button>

                <button
                  onClick={() => onTakeCheckpoint(track)}
                  className={`py-3 px-4 rounded-full font-condensed font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors ${
                    isCompleted
                      ? 'bg-zinc-800 text-zinc-300'
                      : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isCompleted ? 'Verified ✓' : 'Take Checkpoint'}</span>
                </button>
              </div>

            </div>
          );
        })}
      </div>

    </div>
  );
};
