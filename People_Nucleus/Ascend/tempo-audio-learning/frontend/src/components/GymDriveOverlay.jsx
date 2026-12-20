import React, { useEffect } from 'react';
import { useAudio } from '../context/AudioContext';
import { Play, Pause, RotateCcw, RotateCw, X } from 'lucide-react';
import { NowPlayingBars } from './NowPlayingBars';
import { TempoLogo } from './TempoLogo';

const formatTime = (secs) => {
  if (!secs || isNaN(secs) || secs < 0) return '0:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
};

// Eyes-free, big-touch player for driving and workouts. Styled like the home
// spotlight: blurred cover backdrop, large artwork and an unmistakable title.
export const GymDriveOverlay = () => {
  const {
    isGymDriveMode,
    setIsGymDriveMode,
    currentTrack,
    selectedTrack,
    playTrack,
    isPlaying,
    togglePlay,
    skip,
    currentTime,
    duration,
    devSpeed,
    isLoggingActive
  } = useAudio();

  useEffect(() => {
    if (!isGymDriveMode) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setIsGymDriveMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isGymDriveMode, setIsGymDriveMode]);

  if (!isGymDriveMode) return null;

  // With nothing playing, offer the title the listener last selected.
  const track = currentTrack || selectedTrack;
  const isLoaded = Boolean(currentTrack);
  const progressPct = isLoaded && duration > 0 ? (currentTime / duration) * 100 : 0;
  const leaderName = track?.leader_endorsement?.leader_name || track?.leader_name;
  const leaderAvatar = track?.leader_endorsement?.leader_avatar || track?.leader_avatar;

  const handlePlay = () => {
    if (isLoaded) togglePlay();
    else if (track) playTrack(track);
  };

  return (
    <div className="theme-dark animate-in fade-in fixed inset-0 z-50 bg-ground text-fg flex flex-col overflow-hidden isolate" role="dialog" aria-label="Drive and gym mode">
      {track && (
        <img
          key={track.id}
          src={track.cover_url}
          alt=""
          aria-hidden="true"
          className="animate-in fade-in absolute inset-0 -z-10 w-full h-full object-cover scale-125 blur-[24px] opacity-45"
        />
      )}
      <div className="absolute inset-0 -z-10 bg-gradient-to-b from-ground/50 via-ground/75 to-ground" aria-hidden="true" />

      {/* Header */}
      <header className="flex items-center justify-between gap-4 px-6 sm:px-12 pt-6 sm:pt-8">
        <div className="flex items-center gap-3">
          <TempoLogo size={40} />
          <div>
            <p className="text-lg font-semibold text-fg leading-tight">Drive & gym mode</p>
            <p className="text-sm text-fg-muted">Big controls, eyes-free listening</p>
          </div>
        </div>
        <button
          onClick={() => setIsGymDriveMode(false)}
          className="press h-11 px-5 rounded-full bg-white/10 hover:bg-white/15 text-fg text-sm font-semibold flex items-center gap-2 cursor-pointer"
        >
          <X className="w-4 h-4" />
          Exit
        </button>
      </header>

      {/* Now playing */}
      <main className="flex-1 min-h-0 flex items-center px-6 sm:px-12">
        {track ? (
          <div key={track.id} className="animate-in fade-in slide-in-from-bottom-4 w-full max-w-5xl mx-auto grid gap-8 md:gap-12 md:grid-cols-[auto_minmax(0,1fr)] items-center">
            <img
              src={track.cover_url}
              alt={track.title}
              className="w-40 h-40 sm:w-56 sm:h-56 md:w-72 md:h-72 rounded-2xl object-cover shadow-2xl shadow-black/60 mx-auto md:mx-0"
            />

            <div className="min-w-0 space-y-5 text-center md:text-left">
              <p className="flex items-center justify-center md:justify-start gap-2.5 text-sm font-medium text-fg-muted">
                {isLoaded && isPlaying ? (
                  <>
                    <NowPlayingBars />
                    Now playing
                  </>
                ) : isLoaded ? (
                  'Paused'
                ) : (
                  'Ready to play'
                )}
              </p>

              <div className="space-y-2">
                <h1 className="text-3xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-[1.05] text-fg line-clamp-2">
                  {track.title}
                </h1>
                <p className="text-lg sm:text-xl text-fg-muted truncate">{track.author || track.narrator}</p>
              </div>

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-4 gap-y-2 text-sm text-fg-muted">
                {leaderName && (
                  <span className="flex items-center gap-2">
                    {leaderAvatar && <img src={leaderAvatar} alt="" className="w-7 h-7 rounded-full object-cover" />}
                    Picked by <span className="text-fg font-medium">{leaderName}</span>
                  </span>
                )}
                {track.track_category && <span>{track.track_category}</span>}
                {track.format && <span>{track.format}</span>}
              </div>

              <div className="space-y-2 pt-1">
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full rounded-full bg-brand-gradient transition-[width] duration-300 ease-linear" style={{ width: `${progressPct}%` }} />
                </div>
                <div className="flex items-center justify-between text-sm tabular-nums text-fg-muted">
                  <span>{formatTime(isLoaded ? currentTime : 0)}</span>
                  <span>
                    {isLoggingActive
                      ? `Counting toward your hours${devSpeed > 1 ? ` · ${devSpeed}×` : ''}`
                      : 'Paused, not counting'}
                  </span>
                  <span>{isLoaded ? formatTime(duration) : track.duration_display}</span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto text-center space-y-2">
            <p className="text-2xl sm:text-3xl font-semibold text-fg">Pick something to listen to</p>
            <p className="text-fg-muted">Exit, choose any title from the catalogue, and come back here.</p>
          </div>
        )}
      </main>

      {/* Big touch controls */}
      <footer className="px-6 sm:px-12 pb-8 sm:pb-12 pt-6">
        <div className="grid grid-cols-[1fr_1.4fr_1fr] gap-3 sm:gap-4 max-w-2xl mx-auto">
          <button
            onClick={() => skip(-30)}
            disabled={!isLoaded}
            className="press h-24 sm:h-28 rounded-2xl bg-white/[0.08] hover:bg-white/[0.12] text-fg flex flex-col items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-default"
            aria-label="Back 30 seconds"
          >
            <RotateCcw className="w-8 h-8" />
            <span className="text-sm font-semibold">30s</span>
          </button>

          <button
            onClick={handlePlay}
            disabled={!track}
            className="btn-brand h-24 sm:h-28 rounded-2xl flex flex-col items-center justify-center gap-1.5 shadow-2xl shadow-brand-magenta/30 cursor-pointer disabled:opacity-40"
            aria-label={isLoaded && isPlaying ? 'Pause' : 'Play'}
          >
            {isLoaded && isPlaying ? <Pause className="w-11 h-11 fill-current" /> : <Play className="w-11 h-11 fill-current translate-x-0.5" />}
            <span className="text-sm font-semibold">{isLoaded && isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            onClick={() => skip(30)}
            disabled={!isLoaded}
            className="press h-24 sm:h-28 rounded-2xl bg-white/[0.08] hover:bg-white/[0.12] text-fg flex flex-col items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-default"
            aria-label="Forward 30 seconds"
          >
            <RotateCw className="w-8 h-8" />
            <span className="text-sm font-semibold">30s</span>
          </button>
        </div>
      </footer>
    </div>
  );
};
