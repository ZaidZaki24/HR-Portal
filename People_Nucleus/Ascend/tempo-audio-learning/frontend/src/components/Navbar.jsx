import React, { useState } from 'react';
import { useAudio } from '../context/AudioContext';
import {
  Headphones,
  Zap,
  Car,
  RotateCcw,
  Sparkles,
  Award,
  BookOpen,
  User,
  Clock,
  ShieldCheck,
  ChevronDown
} from 'lucide-react';

export const Navbar = ({ activeTab, setActiveTab }) => {
  const {
    devSpeed,
    setDevSpeed,
    triggerInstantAutoPauseTest,
    isGymDriveMode,
    setIsGymDriveMode,
    userProfile,
    refreshProfile,
    isLoggingActive
  } = useAudio();

  const [showDevMenu, setShowDevMenu] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const handleResetDemo = async () => {
    setIsResetting(true);
    try {
      await fetch('/api/reset-demo', { method: 'POST' });
      refreshProfile();
    } catch (e) {
      console.error(e);
    } finally {
      setTimeout(() => setIsResetting(false), 400);
    }
  };

  const loggedHours = userProfile?.stats?.audio_hours_logged ?? 13.4;
  const maxCapHours = userProfile?.stats?.max_audio_cap_hours ?? 20.0;
  const capPercent = Math.min(100, Math.round((loggedHours / maxCapHours) * 100));

  return (
    <header className="sticky top-0 z-40 w-full bg-ground/90 backdrop-blur-md border-b border-white/5 px-4 lg:px-8 py-3 transition-all">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
        
        {/* Brand & Tagline in Wunderwell Typography */}
        <div className="flex items-center gap-3 cursor-pointer" onClick={() => setActiveTab('listen')}>
          <div className="w-9 h-9 rounded-full bg-accent flex items-center justify-center text-on-accent shadow-lg">
            <Headphones className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-heading tracking-wide text-white uppercase leading-none">
                TEM<span className="text-accent">PO</span>
              </span>
              <span className="text-[11px] uppercase font-condensed font-bold tracking-widest px-2 py-0.5 rounded-full bg-white/10 text-white">
                Wunderwell
              </span>
            </div>
            <p className="text-[11px] text-fg-muted uppercase tracking-wider font-condensed hidden sm:block">
              Screen-Free Audio Learning
            </p>
          </div>
        </div>

        {/* Center Navigation Tabs (Pill-shaped buttons) */}
        <nav className="flex items-center gap-1.5 bg-black/60 p-1 rounded-full border border-white/10">
          <button
            onClick={() => setActiveTab('listen')}
            className={`px-4 py-1.5 rounded-full text-xs font-condensed font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 ${
              activeTab === 'listen'
                ? 'bg-accent text-on-accent shadow-md'
                : 'text-fg-muted hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Listen</span>
          </button>

          <button
            onClick={() => setActiveTab('leadership')}
            className={`px-4 py-1.5 rounded-full text-xs font-condensed font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 ${
              activeTab === 'leadership'
                ? 'bg-accent text-on-accent shadow-md'
                : 'text-fg-muted hover:text-white'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>Leadership</span>
          </button>

          <button
            onClick={() => setActiveTab('profile')}
            className={`px-4 py-1.5 rounded-full text-xs font-condensed font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 ${
              activeTab === 'profile'
                ? 'bg-accent text-on-accent shadow-md'
                : 'text-fg-muted hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">My Cap & Hours</span>
            <span className="sm:hidden">Hours</span>
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-white/15 text-white font-mono ml-0.5">
              {loggedHours.toFixed(1)}h
            </span>
          </button>
        </nav>

        {/* Right Action Tools: Dev Speed Warp & Controls */}
        <div className="flex items-center gap-2">
          
          {/* Gym & Drive Mode Pill */}
          <button
            onClick={() => setIsGymDriveMode(!isGymDriveMode)}
            title="Toggle Big-Button Drive Mode"
            className={`px-3 py-1.5 rounded-full text-xs font-condensed uppercase tracking-wider font-bold flex items-center gap-1.5 transition-all ${
              isGymDriveMode
                ? 'bg-accent text-on-accent shadow-md'
                : 'bg-white/10 text-white/90 hover:bg-white/20'
            }`}
          >
            <Car className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{isGymDriveMode ? 'Drive Mode' : 'Drive'}</span>
          </button>

          {/* Dev Telemetry Speed Warp Dropdown */}
          <div className="relative">
            <button
              onClick={() => setShowDevMenu(!showDevMenu)}
              className="px-3 py-1.5 rounded-full text-xs font-condensed uppercase tracking-wider font-bold flex items-center gap-1 bg-accent/20 text-accent hover:bg-accent hover:text-on-accent transition-all"
              title="Dev Telemetry Speed"
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span>{devSpeed}x Warp</span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {showDevMenu && (
              <div className="absolute right-0 mt-2 w-64 p-3.5 rounded-2xl bg-panel border border-white/10 shadow-2xl z-50 text-xs animate-in fade-in">
                <div className="font-condensed font-bold text-white uppercase tracking-wider mb-1 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-accent" />
                  <span>Telemetry Speed Accelerator</span>
                </div>
                <p className="text-[11px] text-fg-muted mb-3 leading-relaxed">
                  Fast-forward simulated minutes to demonstrate the 30-min auto-pause rule to the CPO.
                </p>

                <div className="grid grid-cols-4 gap-1.5 mb-3">
                  {[1, 10, 30, 60].map((rate) => (
                    <button
                      key={rate}
                      onClick={() => {
                        setDevSpeed(rate);
                        setShowDevMenu(false);
                      }}
                      className={`py-1 rounded-full text-center font-condensed font-bold text-xs uppercase transition-all ${
                        devSpeed === rate
                          ? 'bg-accent text-on-accent shadow-md'
                          : 'bg-white/5 text-fg-muted hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>

                <div className="pt-2 border-t border-white/10 flex flex-col gap-1.5">
                  <button
                    onClick={() => {
                      triggerInstantAutoPauseTest();
                      setShowDevMenu(false);
                    }}
                    className="w-full py-1.5 px-3 rounded-full bg-accent/15 hover:bg-accent text-accent hover:text-on-accent text-[11px] font-condensed font-bold uppercase tracking-wider text-left flex items-center gap-1.5 transition-all"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>⚡ Test 30-Min Auto Pause</span>
                  </button>

                  <button
                    onClick={() => {
                      handleResetDemo();
                      setShowDevMenu(false);
                    }}
                    disabled={isResetting}
                    className="w-full py-1.5 px-3 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 text-[11px] font-condensed font-bold uppercase tracking-wider text-left flex items-center gap-1.5 transition-all"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${isResetting ? 'animate-spin' : ''}`} />
                    <span>Reset Hours to 13.4h</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* User Profile Avatar */}
          <div
            onClick={() => setActiveTab('profile')}
            className="flex items-center gap-2 pl-1 cursor-pointer group"
          >
            <img
              src="https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&q=80&w=256"
              alt="Ayesha Tariq"
              className="w-8 h-8 rounded-full object-cover group-hover:ring-2 group-hover:ring-accent transition-all"
            />
          </div>

        </div>

      </div>
    </header>
  );
};
