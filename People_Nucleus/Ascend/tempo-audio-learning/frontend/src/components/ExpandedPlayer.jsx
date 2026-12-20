import React from 'react';
import { useAudio } from '../context/AudioContext';
import {
  X,
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  FileText,
  Mic,
  Clock,
  Bookmark
} from 'lucide-react';

export const ExpandedPlayer = ({ onTakeCheckpoint }) => {
  const {
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    togglePlay,
    skip,
    seek,
    playbackRate,
    changePlaybackRate,
    isExpandedPlayer,
    setIsExpandedPlayer,
    playLeaderNote,
    toggleFavorite,
    isFavorite
  } = useAudio();

  if (!isExpandedPlayer || !currentTrack) return null;

  const formatTime = (secs) => {
    if (isNaN(secs) || secs < 0) return '0:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const rawId = currentTrack.id > 1000 ? currentTrack.id - 1000 : currentTrack.id;
  const favorited = isFavorite(rawId);

  let parsedTakeaways = [];
  try {
    parsedTakeaways = currentTrack.key_takeaways ? JSON.parse(currentTrack.key_takeaways) : [];
  } catch (e) {
    parsedTakeaways = [];
  }

  return (
    <div className="theme-dark fixed inset-0 z-50 bg-ground/95 backdrop-blur-2xl flex flex-col justify-between p-6 sm:p-10 animate-in slide-in-from-bottom duration-300 overflow-y-auto custom-scrollbar relative">
      
      {/* Background Subtle Pink Blob */}
      <div className="absolute top-1/4 right-1/4 w-[500px] h-[500px] pointer-events-none opacity-20 blur-[120px] bg-accent rounded-full"></div>

      {/* Top Header */}
      <div className="flex items-center justify-between border-b border-white/10 pb-4 max-w-4xl mx-auto w-full relative z-10">
        <div className="text-[11px] font-condensed uppercase tracking-widest text-accent font-bold">
          // NOW PLAYING • {currentTrack.track_category}
        </div>

        <button
          onClick={() => setIsExpandedPlayer(false)}
          className="p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          aria-label="Collapse player"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Body */}
      <div className="my-auto max-w-4xl mx-auto w-full grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-12 items-center py-6 relative z-10">
        
        {/* Left: Edge-to-Edge Artwork (Sharp Corners) */}
        <div className="space-y-4">
          <div className="relative aspect-[3/4] w-full max-w-sm mx-auto overflow-hidden bg-panel rounded-minimal shadow-2xl">
            <img
              src={currentTrack.cover_url}
              alt={currentTrack.title}
              className="w-full h-full object-cover"
            />
          </div>

          {currentTrack.is_leader_pick && (
            <div className="bg-panel p-4 rounded-minimal border-l-2 border-accent flex items-center gap-3.5">
              <img
                src={currentTrack.leader_avatar}
                alt={currentTrack.leader_name}
                className="w-11 h-11 rounded-full object-cover"
              />
              <div className="flex-1 min-w-0">
                <div className="text-[11px] uppercase font-condensed font-bold text-accent tracking-wider">
                  LEADER RECOMMENDATION
                </div>
                <div className="font-heading text-base text-white uppercase truncate">
                  {currentTrack.leader_name}
                </div>
                <div className="text-[11px] text-fg-muted truncate">
                  {currentTrack.leader_role}
                </div>
              </div>

              {currentTrack.leader_voice_note_url && (
                <button
                  onClick={() => playLeaderNote(currentTrack)}
                  className="px-3 py-1.5 rounded-full bg-accent text-on-accent text-[11px] font-condensed font-bold uppercase tracking-wider flex items-center gap-1 shrink-0 shadow-md"
                >
                  <Mic className="w-3 h-3" />
                  <span>60s Note</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right: Editorial Typography */}
        <div className="space-y-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[11px] font-condensed uppercase tracking-wider px-2 py-0.5 bg-white/10 text-white font-bold rounded-full">
                {currentTrack.format}
              </span>
              <button
                onClick={() => toggleFavorite(rawId)}
                className={`px-3 py-0.5 rounded-full text-[11px] font-condensed font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all ${
                  favorited
                    ? 'bg-accent text-on-accent'
                    : 'bg-white/5 text-zinc-400 hover:text-white'
                }`}
              >
                <Bookmark className={`w-3 h-3 ${favorited ? 'fill-current' : ''}`} />
                <span>{favorited ? 'In Library' : 'Save'}</span>
              </button>
            </div>

            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-heading text-white uppercase tracking-tight leading-none">
              {currentTrack.title}
            </h2>
            <p className="text-xs text-fg-muted mt-1 font-sans">
              By {currentTrack.author} • Narrated by {currentTrack.narrator}
            </p>
          </div>

          {currentTrack.leader_quote && (
            <div className="pl-3 border-l-2 border-accent text-xs text-zinc-300 italic leading-relaxed">
              "{currentTrack.leader_quote}"
            </div>
          )}

          <p className="text-xs text-fg-muted leading-relaxed font-sans">
            {currentTrack.description}
          </p>

          {parsedTakeaways.length > 0 && (
            <div className="bg-panel p-4 rounded-minimal space-y-2">
              <span className="text-[11px] font-condensed uppercase tracking-wider text-accent font-bold block">
                Key Insights:
              </span>
              <ul className="space-y-1 text-xs text-zinc-300">
                {parsedTakeaways.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-accent">•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="pt-2">
            <button
              onClick={() => {
                setIsExpandedPlayer(false);
                onTakeCheckpoint(currentTrack);
              }}
              className="pill-btn w-full py-3.5 text-xs shadow-xl cursor-pointer"
            >
              <FileText className="w-4 h-4 mr-2" />
              <span>Take Checkpoint & Verify Hours</span>
            </button>
          </div>
        </div>

      </div>

      {/* Bottom Controls Bar (Neon Pink Scrubber) */}
      <div className="max-w-3xl mx-auto w-full pt-4 border-t border-white/10 space-y-3 relative z-10">
        <div className="space-y-1">
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.5}
            value={currentTime}
            onChange={(e) => seek(parseFloat(e.target.value))}
            className="w-full h-1 bg-zinc-800 accent-accent cursor-pointer appearance-none"
            style={{
              background: `linear-gradient(to right, #00D2FF ${progressPercent}%, #27272A ${progressPercent}%)`
            }}
          />
          <div className="flex justify-between text-xs font-mono text-zinc-500">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1 bg-white/5 rounded-full p-1 text-xs font-condensed uppercase">
            {[0.75, 1.0, 1.25, 1.5, 2.0].map((rate) => (
              <button
                key={rate}
                onClick={() => changePlaybackRate(rate)}
                className={`px-2.5 py-0.5 rounded-full ${
                  playbackRate === rate ? 'bg-accent text-on-accent font-bold' : 'text-zinc-400'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          <div className="flex items-center gap-5">
            <button
              onClick={() => skip(-15)}
              className="p-2 text-zinc-400 hover:text-white"
            >
              <RotateCcw className="w-5 h-5" />
            </button>

            <button
              onClick={togglePlay}
              className="w-14 h-14 rounded-full bg-accent text-on-accent flex items-center justify-center shadow-xl active:scale-95 transition-transform"
            >
              {isPlaying ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current translate-x-0.5" />
              )}
            </button>

            <button
              onClick={() => skip(15)}
              className="p-2 text-zinc-400 hover:text-white"
            >
              <RotateCw className="w-5 h-5" />
            </button>
          </div>

          <div className="text-[11px] font-condensed uppercase font-bold text-accent flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            <span>Active Telemetry</span>
          </div>
        </div>
      </div>

    </div>
  );
};
