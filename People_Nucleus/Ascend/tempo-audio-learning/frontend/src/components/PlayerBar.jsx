import React from 'react';
import { useAudio } from '../context/AudioContext';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Bookmark,
  ClipboardCheck,
  Volume2,
  VolumeX,
  Car,
  Mic,
  PanelRight,
  Maximize2
} from 'lucide-react';

const RATES = [1.0, 1.25, 1.5];

const formatTime = (seconds) => {
  if (!seconds || isNaN(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

// Docked, full-width player (Spotify layout): track | transport | tools.
export const PlayerBar = ({ onTakeCheckpoint, isContextOpen = false, setIsContextOpen }) => {
  const {
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    playbackRate,
    devSpeed,
    togglePlay,
    skip,
    seek,
    changePlaybackRate,
    volume,
    setVolume,
    isMuted,
    toggleMute,
    isLoggingActive,
    userProfile,
    playLeaderNote,
    isFavorite,
    toggleFavorite,
    isGymDriveMode,
    setIsGymDriveMode,
    setIsExpandedPlayer
  } = useAudio();

  const isCapReached = userProfile?.stats?.is_cap_reached;
  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const rawId = currentTrack ? (currentTrack.id > 1000 ? currentTrack.id - 1000 : currentTrack.id) : 1;
  const favorited = currentTrack ? isFavorite(rawId) : false;
  const volumePercent = (isMuted ? 0 : volume) * 100;

  const iconButton =
    'press w-9 h-9 rounded-full flex items-center justify-center text-fg-muted hover:text-fg cursor-pointer disabled:opacity-40 disabled:cursor-default';

  const nextRate = () => {
    const i = RATES.indexOf(playbackRate);
    changePlaybackRate(RATES[(i + 1) % RATES.length]);
  };

  return (
    <footer
      className="shrink-0 h-[76px] m-2 rounded-xl glass px-2 sm:px-4 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_minmax(0,560px)_minmax(0,1fr)] items-center gap-4 select-none"
      aria-label="Audio player"
    >
      {/* Track */}
      <div className="flex items-center gap-3 min-w-0">
        {currentTrack ? (
          <>
            <button
              onClick={() => setIsExpandedPlayer(true)}
              className="press group relative shrink-0 cursor-pointer"
              title="Open full-screen player"
              aria-label="Open full-screen player"
            >
              <img src={currentTrack.cover_url} alt="" className="w-14 h-14 rounded-md object-cover bg-slate-900" />
              <span className="absolute inset-0 rounded-md bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <Maximize2 className="w-4 h-4 text-on-media" />
              </span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-1">
                <p className="text-sm font-semibold text-fg truncate">{currentTrack.title}</p>
                <button
                  onClick={() => toggleFavorite(rawId)}
                  className={`press shrink-0 p-1 cursor-pointer ${favorited ? 'text-accent' : 'text-fg-muted hover:text-fg'}`}
                  title={favorited ? 'Saved to your library' : 'Save to your library'}
                  aria-label={favorited ? 'Remove from library' : 'Save to library'}
                  aria-pressed={favorited}
                >
                  <Bookmark className={`w-4 h-4 ${favorited ? 'fill-current' : ''}`} />
                </button>
              </div>
              <p className="text-xs text-fg-muted truncate">
                {currentTrack.leader_name ? `Picked by ${currentTrack.leader_name}` : (currentTrack.author || currentTrack.narrator)}
              </p>
              <p className="text-[11px] mt-0.5 truncate flex items-center gap-1.5">
                {isCapReached ? (
                  <span className="text-warn">50% audio cap reached, not credited</span>
                ) : isLoggingActive ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                    <span className="text-fg-muted">
                      Counting toward your hours{devSpeed > 1 ? ` · ${devSpeed}× demo time` : ''}
                    </span>
                  </>
                ) : (
                  <span className="text-fg-subtle">Paused, not counting</span>
                )}
              </p>
            </div>
          </>
        ) : (
          <div className="min-w-0">
            <p className="text-sm font-semibold text-fg">Nothing playing</p>
            <p className="text-xs text-fg-muted truncate">Pick a title to start listening, screen-free.</p>
          </div>
        )}
      </div>

      {/* Transport */}
      <div className="flex flex-col items-center gap-1 min-w-0">
        <div className="flex items-center gap-2 sm:gap-4">
          <button
            onClick={nextRate}
            disabled={!currentTrack}
            className="press hidden sm:flex w-12 h-8 rounded-full items-center justify-center text-xs font-semibold tabular-nums text-fg-muted hover:text-fg cursor-pointer disabled:opacity-40"
            title="Playback speed"
            aria-label={`Playback speed ${playbackRate}x`}
          >
            {playbackRate}×
          </button>

          <button onClick={() => skip(-15)} disabled={!currentTrack} className={iconButton} title="Back 15 seconds" aria-label="Back 15 seconds">
            <RotateCcw className="w-[18px] h-[18px]" />
          </button>

          <button
            onClick={togglePlay}
            disabled={!currentTrack}
            className="press w-10 h-10 rounded-full bg-fg text-ground flex items-center justify-center cursor-pointer hover:scale-[1.04] disabled:opacity-40 disabled:cursor-default"
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current translate-x-px" />}
          </button>

          <button onClick={() => skip(15)} disabled={!currentTrack} className={iconButton} title="Forward 15 seconds" aria-label="Forward 15 seconds">
            <RotateCw className="w-[18px] h-[18px]" />
          </button>

          <button
            onClick={() => currentTrack && playLeaderNote(currentTrack)}
            disabled={!currentTrack?.leader_voice_note_url}
            className={`${iconButton} hidden sm:flex`}
            title="Leader's 60-second voice note"
            aria-label="Play leader voice note"
          >
            <Mic className="w-[18px] h-[18px]" />
          </button>
        </div>

        <div className="hidden md:flex w-full items-center gap-2">
          <span className="text-[11px] text-fg-muted tabular-nums w-10 text-right">{formatTime(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.5}
            value={currentTime}
            disabled={!currentTrack}
            onChange={(e) => seek(parseFloat(e.target.value))}
            className="tempo-range flex-1"
            style={{ '--pct': `${progressPercent}%` }}
            aria-label="Seek"
          />
          <span className="text-[11px] text-fg-muted tabular-nums w-10">{formatTime(duration)}</span>
        </div>
      </div>

      {/* Tools */}
      <div className="hidden md:flex items-center justify-end gap-1">
        <button
          onClick={() => currentTrack && onTakeCheckpoint(currentTrack)}
          disabled={!currentTrack}
          className="press h-8 px-3.5 mr-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-fg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          title="Take the checkpoint to verify this title"
        >
          <ClipboardCheck className="w-4 h-4" />
          <span className="hidden lg:inline">Checkpoint</span>
        </button>

        <button
          onClick={() => setIsGymDriveMode(!isGymDriveMode)}
          className={iconButton}
          title="Gym & drive mode"
          aria-label="Gym and drive mode"
        >
          <Car className="w-[18px] h-[18px]" />
        </button>

        {setIsContextOpen && (
          <button
            onClick={() => setIsContextOpen(!isContextOpen)}
            className={`${iconButton} relative ${isContextOpen ? '!text-accent' : ''}`}
            title={isContextOpen ? 'Hide details' : 'Show details'}
            aria-label="Track details"
            aria-pressed={isContextOpen}
          >
            <PanelRight className="w-[18px] h-[18px]" />
            {isContextOpen && <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-accent" />}
          </button>
        )}

        <div className="hidden lg:flex items-center gap-1 ml-1">
          <button onClick={toggleMute} className={iconButton} title={isMuted ? 'Unmute' : 'Mute'} aria-label={isMuted ? 'Unmute' : 'Mute'}>
            {isMuted || volume === 0 ? <VolumeX className="w-[18px] h-[18px]" /> : <Volume2 className="w-[18px] h-[18px]" />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={isMuted ? 0 : volume}
            onChange={(e) => setVolume && setVolume(parseFloat(e.target.value))}
            className="tempo-range w-24"
            style={{ '--pct': `${volumePercent}%` }}
            aria-label="Volume"
          />
        </div>
      </div>
    </footer>
  );
};
