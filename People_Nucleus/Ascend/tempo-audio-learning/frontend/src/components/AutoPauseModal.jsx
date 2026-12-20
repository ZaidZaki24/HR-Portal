import React from 'react';
import { useAudio } from '../context/AudioContext';
import {
  Clock,
  Play,
  ShieldAlert
} from 'lucide-react';

export const AutoPauseModal = () => {
  const {
    showAutoPauseModal,
    resumeFromAutoPause,
    pauseTrack,
    setShowAutoPauseModal,
    sessionSimulatedSeconds,
    devSpeed
  } = useAudio();

  if (!showAutoPauseModal) return null;

  const simulatedMinutes = Math.round(sessionSimulatedSeconds / 60);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 light:bg-black/40 backdrop-blur-md animate-in fade-in duration-200">
      
      <div className="relative w-full max-w-md bg-ground border border-white/10 p-8 text-center rounded-minimal shadow-2xl">
        
        {/* Pulsing Pink Icon */}
        <div className="mx-auto w-14 h-14 rounded-full bg-accent flex items-center justify-center text-on-accent shadow-xl mb-5">
          <Clock className="w-7 h-7" />
        </div>

        {/* Heading */}
        <div className="text-[11px] font-condensed font-bold uppercase tracking-widest text-accent mb-1">
          // CREDITING RULE #2 AUTO-CHECK
        </div>

        <h3 className="text-3xl sm:text-4xl font-heading text-white uppercase tracking-tight leading-none mb-3">
          ARE YOU STILL LISTENING?
        </h3>

        <p className="text-xs sm:text-sm text-fg-muted leading-relaxed mb-6 font-sans">
          Playback automatically halts every 30 minutes to ensure left-on audio is not accidentally counted toward your corporate learning hours.
        </p>

        {/* Status Box */}
        <div className="bg-panel p-4 mb-6 text-left flex items-center justify-between rounded-minimal">
          <div>
            <div className="text-[11px] font-condensed uppercase tracking-wider text-fg-muted">
              Session Active Time
            </div>
            <div className="text-lg font-heading text-white uppercase tracking-wide">
              {simulatedMinutes} Simulated Minutes
            </div>
          </div>
          <div className="text-right">
            <div className="text-[11px] font-condensed uppercase tracking-wider text-fg-muted">
              Telemetry Status
            </div>
            <div className="text-xs font-condensed font-bold uppercase tracking-wider text-accent">
              PAUSED FOR CONFIRMATION
            </div>
          </div>
        </div>

        {/* Action Buttons (Pill shaped, no borders) */}
        <div className="flex flex-col gap-3">
          <button
            onClick={resumeFromAutoPause}
            className="pill-btn w-full py-4 text-xs flex items-center justify-center gap-2 shadow-xl cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>I'm Still Listening (Resume & Credit Hours)</span>
          </button>

          <button
            onClick={() => {
              pauseTrack();
              setShowAutoPauseModal(false);
            }}
            className="w-full py-3 rounded-full bg-white/5 hover:bg-white/10 text-fg-muted hover:text-white font-condensed uppercase tracking-wider text-xs font-bold transition-colors cursor-pointer"
          >
            I'm Done for Now (Save Logged Time)
          </button>
        </div>

        {/* Guardrail note */}
        <div className="mt-5 pt-3 border-t border-white/10 text-[11px] font-condensed uppercase tracking-wider text-zinc-500 flex items-center justify-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 text-accent" />
          <span>Protects corporate learning transcript integrity</span>
        </div>

      </div>

    </div>
  );
};
