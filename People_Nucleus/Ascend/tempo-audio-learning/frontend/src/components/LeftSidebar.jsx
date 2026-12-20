import React, { useEffect, useState } from 'react';
import { useAudio } from '../context/AudioContext';
import {
  Award,
  User,
  Car,
  FileText,
  CheckCircle2,
  ChevronLeft,
  BarChart3,
  Library
} from 'lucide-react';
import { NowPlayingBars } from './NowPlayingBars';
import { TempoLogo } from './TempoLogo';

// Home lives on the logo, so the list starts with destinations.
const NAV_ITEMS = [
  { id: 'leader_picks', label: 'Leader picks', icon: Award },
  { id: 'profile', label: 'Profile & goals', icon: User },
  { id: 'notes', label: 'Commitments', icon: FileText },
  { id: 'insights', label: 'My content', icon: BarChart3, executiveOnly: true }
];

const LIBRARY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'saved', label: 'Saved' },
  { id: 'done', label: 'Completed' }
];

export const LeftSidebar = ({
  tracks = [],
  activeNav = 'home',
  setActiveNav,
  isExpanded = false,
  setIsExpanded,
  onSelectTrack,
  searchQuery = ''
}) => {
  const {
    favorites,
    currentTrack,
    isPlaying,
    selectedTrack,
    setSelectedTrack,
    userProfile,
    isGymDriveMode,
    setIsGymDriveMode,
    activeUser
  } = useAudio();
  const isExecutive = activeUser?.org_level === 'Executive';

  const [libraryFilter, setLibraryFilter] = useState('all');

  const loggedHours = userProfile?.stats?.audio_hours_logged ?? 0;
  const maxCapHours = userProfile?.stats?.max_audio_cap_hours ?? 20.0;
  const capRatio = Math.min(1, loggedHours / maxCapHours);

  const safeTracks = Array.isArray(tracks) ? tracks : [];
  const filteredLibrary = safeTracks.filter((t) => {
    if (libraryFilter === 'saved') return favorites.includes(t.id);
    if (libraryFilter === 'done') return t.progress?.completed;
    return true;
  });

  const isNavActive = (id) => activeNav === id;
  const isHome = activeNav === 'home' && !searchQuery;

  // Ctrl/Cmd + B toggles the sidebar, as in most editors.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsExpanded((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setIsExpanded]);

  return (
    <aside
      className={`group/sidebar relative hidden md:flex shrink-0 flex-col gap-2 h-full select-none transition-[width] duration-300 ease-[var(--ease-in-out)] ${
        isExpanded ? 'w-64' : 'w-[76px]'
      }`}
      aria-label="Main navigation"
    >
      {/* Edge toggle: appears on hover, chevron flips with the state */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="absolute -right-3.5 top-[30px] z-30 w-7 h-7 rounded-full bg-raised text-fg-muted hover:text-fg hover:bg-hover ring-1 ring-white/10 shadow-lg shadow-black/50 flex items-center justify-center cursor-pointer opacity-0 scale-90 group-hover/sidebar:opacity-100 group-hover/sidebar:scale-100 focus-visible:opacity-100 focus-visible:scale-100 transition-[opacity,transform,background-color,color] duration-200 ease-[var(--ease-out)]"
        title={`${isExpanded ? 'Collapse' : 'Expand'} sidebar (Ctrl+B)`}
        aria-label={isExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
        aria-expanded={isExpanded}
      >
        <ChevronLeft
          className={`w-4 h-4 transition-transform duration-300 ease-[var(--ease-in-out)] ${isExpanded ? '' : 'rotate-180'}`}
          strokeWidth={2.4}
        />
      </button>

      {/* Brand + primary navigation */}
      <nav className="rounded-xl glass p-2 shrink-0">
        <button
          onClick={() => setActiveNav('home')}
          className={`press w-full h-14 flex items-center gap-2 rounded-lg cursor-pointer transition-colors duration-150 hover:bg-white/[0.04] ${
            isExpanded ? 'px-2' : 'justify-center'
          }`}
          title="Home"
          aria-label="Tempo home"
          aria-current={isHome ? 'page' : undefined}
        >
          <TempoLogo size={36} className="shrink-0" />
          {isExpanded && (
            <span className="font-mono text-[15px] font-medium tracking-[0.34em] text-fg">TEMPO</span>
          )}
        </button>

        <ul className="mt-1 space-y-0.5">
          {NAV_ITEMS.filter((item) => !item.executiveOnly || isExecutive).map(({ id, label, icon: Icon }) => {
            const active = isNavActive(id);
            return (
              <li key={id}>
                <button
                  onClick={() => setActiveNav(id)}
                  className={`press w-full h-11 flex items-center rounded-lg text-sm font-semibold cursor-pointer ${
                    isExpanded ? 'gap-3.5 px-3' : 'justify-center'
                  } ${active ? 'text-fg bg-accent/10 ring-1 ring-accent/20' : 'text-fg-muted hover:text-fg hover:bg-white/[0.04]'}`}
                  title={isExpanded ? undefined : label}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon className={`w-5 h-5 shrink-0 ${active ? 'text-accent' : ''}`} strokeWidth={active ? 2.2 : 1.8} />
                  {isExpanded && <span className="truncate">{label}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Library */}
      <section className="flex-1 min-h-0 flex flex-col rounded-xl glass">
        <div className={`pt-3 pb-2 ${isExpanded ? 'px-4' : 'px-2'}`}>
          <div className={`flex items-center gap-2.5 text-fg-muted ${isExpanded ? '' : 'justify-center'}`} title="Your library">
            <Library className="w-5 h-5 shrink-0" />
            {isExpanded && <span className="text-sm font-semibold">Your library</span>}
          </div>

          {isExpanded && (
            <div className="mt-3 flex items-center gap-1.5" role="tablist" aria-label="Filter library">
              {LIBRARY_FILTERS.map((f) => (
                <button
                  key={f.id}
                  role="tab"
                  aria-selected={libraryFilter === f.id}
                  onClick={() => setLibraryFilter(f.id)}
                  className={`press h-7 px-3 rounded-full text-xs font-medium cursor-pointer ${
                    libraryFilter === f.id ? 'bg-accent/15 text-accent ring-1 ring-accent/40' : 'bg-white/[0.04] ring-1 ring-white/[0.07] text-fg-muted hover:text-fg hover:bg-white/[0.08]'
                  }`}
                >
                  {f.label}
                  {f.id === 'saved' && favorites.length > 0 ? ` ${favorites.length}` : ''}
                </button>
              ))}
            </div>
          )}
        </div>

        <ul className={`flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar pb-2 ${isExpanded ? 'px-2' : 'px-2 flex flex-col items-center'}`}>
          {filteredLibrary.length === 0 ? (
            isExpanded && (
              <li className="px-3 py-8 text-sm text-fg-muted">
                {libraryFilter === 'saved'
                  ? 'Bookmark a title and it shows up here, ready for your commute.'
                  : 'Finish a checkpoint to see completed titles here.'}
              </li>
            )
          ) : (
            filteredLibrary.map((t) => {
              const isCurrent = (currentTrack?.id === t.id) || (currentTrack?.id === t.id + 1000);
              const isSelected = selectedTrack?.id === t.id;

              return (
                <li key={t.id}>
                  <button
                    onClick={() => {
                      setSelectedTrack(t);
                      if (onSelectTrack) onSelectTrack(t);
                    }}
                    className={`w-full rounded-lg flex items-center text-left cursor-pointer transition-colors duration-150 hover:bg-white/[0.06] ${
                      isExpanded ? 'p-2 gap-3' : 'p-1.5 justify-center'
                    } ${isSelected ? 'bg-white/[0.08]' : ''}`}
                    title={isExpanded ? undefined : t.title}
                  >
                    <img src={t.cover_url} alt="" className="w-11 h-11 rounded-md object-cover bg-slate-900 shrink-0" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />

                    {isExpanded && (
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm font-medium truncate leading-tight ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                          {t.title}
                        </span>
                        <span className="block text-xs text-fg-muted truncate mt-1">
                          {t.leader_name ? `Picked by ${t.leader_name}` : t.author}
                        </span>
                      </span>
                    )}

                    {isExpanded && isCurrent && <NowPlayingBars isPlaying={isPlaying} className="shrink-0" />}
                    {isExpanded && !isCurrent && t.progress?.completed && (
                      <CheckCircle2 className="w-4 h-4 text-fg-subtle shrink-0" aria-label="Completed" />
                    )}
                  </button>
                </li>
              );
            })
          )}
        </ul>

        {/* Audio cap + hands-free mode */}
        <div className={`shrink-0 p-3 space-y-3 ${isExpanded ? '' : 'flex flex-col items-center'}`}>
          {isExpanded ? (
            <div className="px-1 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-fg-muted">50% audio cap</span>
                <span className="text-fg font-medium tabular-nums">
                  {loggedHours.toFixed(1)} / {maxCapHours.toFixed(0)}h
                </span>
              </div>
              <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full origin-left bg-brand-gradient transition-transform duration-500 ease-[var(--ease-out)]"
                  style={{ transform: `scaleX(${capRatio})` }}
                />
              </div>
            </div>
          ) : (
            <span className="text-[11px] font-medium text-fg-muted tabular-nums" title={`50% audio cap: ${loggedHours.toFixed(1)} of ${maxCapHours.toFixed(0)}h`}>
              {Math.round(capRatio * 100)}%
            </span>
          )}

          <button
            onClick={() => setIsGymDriveMode(!isGymDriveMode)}
            className={`press rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-fg text-sm font-medium flex items-center justify-center gap-2 cursor-pointer ${
              isExpanded ? 'w-full h-10' : 'w-11 h-11'
            }`}
            title="Gym & drive mode"
          >
            <Car className="w-4 h-4 text-accent" />
            {isExpanded && <span>Gym & drive mode</span>}
          </button>
        </div>
      </section>
    </aside>
  );
};
