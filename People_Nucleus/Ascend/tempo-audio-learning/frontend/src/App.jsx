import React, { useState, useEffect, useRef } from 'react';
import { AudioProvider, useAudio } from './context/AudioContext';
import { LeftSidebar } from './components/LeftSidebar';
import { RightSidebar } from './components/RightSidebar';
import { PlayerBar } from './components/PlayerBar';
import { TopBar } from './components/TopBar';
import { TrackCard } from './components/TrackCard';
import { Rail } from './components/Rail';
import { PersonalizedHero } from './components/PersonalizedHero';
import { ContinueListening } from './components/ContinueListening';
import { RecommendedNextStep } from './components/RecommendedNextStep';
import { CommitmentCard } from './components/CommitmentCard';
import { AutoPauseModal } from './components/AutoPauseModal';
import { CheckpointModal } from './components/CheckpointModal';
import { ExpandedPlayer } from './components/ExpandedPlayer';
import { GymDriveOverlay } from './components/GymDriveOverlay';
import { LearningDashboard } from './components/LearningDashboard';
import { AdminUploadModal } from './components/AdminUploadModal';
import { EditProfileModal } from './components/EditProfileModal';
import { SplashIntro } from './components/SplashIntro';
import { LoginPage } from './components/LoginPage';
import { AmbientBackdrop } from './components/AmbientBackdrop';
import { SignalRings } from './components/SignalRings';
import { ContentInsights } from './components/ContentInsights';
import { AlertTriangle, SearchX } from 'lucide-react';

const CATEGORIES = [
  { value: 'All', label: 'All' },
  { value: 'AI Fluency', label: 'AI fluency' },
  { value: 'Lead the Change', label: 'Lead the change' },
  { value: 'Digital Ecosystem and Customer', label: 'Digital & customer' },
  { value: 'Me at My Best', label: 'Me at my best' },
  { value: 'Leader Picks', label: 'Leader picks' },
  { value: 'Saved', label: 'Saved' }
];

const CATEGORY_RAILS = [
  { value: 'AI Fluency', title: 'AI fluency', subtitle: 'Work confidently alongside AI' },
  { value: 'Lead the Change', title: 'Lead the change', subtitle: 'Bring people with you through change' },
  { value: 'Digital Ecosystem and Customer', title: 'Digital ecosystem & customer', subtitle: 'Platforms, partners and the people we serve' },
  { value: 'Me at My Best', title: 'Me at my best', subtitle: 'Energy, focus and resilience' }
];

function DashboardContent() {
  const [tracks, setTracks] = useState([]);
  const [activeNav, setActiveNav] = useState('home'); // 'home' | 'leader_picks' | 'profile' | 'notes'
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [checkpointModalTrack, setCheckpointModalTrack] = useState(null);
  const [isSidebarExpanded, setIsSidebarExpanded] = useState(true);
  const [isContextOpen, setIsContextOpen] = useState(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

  const searchInputRef = useRef(null);
  const scrollRef = useRef(null);

  const {
    favorites,
    currentTrack,
    selectedTrack,
    setSelectedTrack,
    userProfile,
    activeUser,
    isCapReached,
    isAdminUploadOpen,
    setIsAdminUploadOpen
  } = useAudio();

  const fetchTracks = async () => {
    try {
      const res = await fetch('/api/tracks');
      if (res.ok) {
        const data = await res.json();
        setTracks(data);
        if (data.length > 0 && !selectedTrack) {
          setSelectedTrack(data[0]);
        }
      }
    } catch (err) {
      console.error('Failed to load tracks:', err);
    }
  };

  useEffect(() => {
    fetchTracks();
  }, []);

  // "/" focuses search, like most catalogue apps.
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target.tagName;
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && !e.target.isContentEditable) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const navigate = (nav) => {
    setActiveNav(nav);
    if (nav === 'leader_picks') setSelectedCategory('Leader Picks');
    if (nav === 'home') {
      setSelectedCategory('All');
      setSearchQuery('');
    }
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const handleSearch = (q) => {
    setSearchQuery(q);
    if (q && activeNav !== 'home' && activeNav !== 'leader_picks') setActiveNav('home');
  };

  const openDetails = () => setIsContextOpen(true);

  const filteredTracks = tracks.filter((t) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      t.title.toLowerCase().includes(q) ||
      (t.author && t.author.toLowerCase().includes(q)) ||
      (t.leader_name && t.leader_name.toLowerCase().includes(q)) ||
      (t.description && t.description.toLowerCase().includes(q));

    const matchesCategory =
      selectedCategory === 'All' ||
      (selectedCategory === 'Leader Picks'
        ? t.is_leader_pick
        : selectedCategory === 'Saved'
        ? favorites.includes(t.id)
        : t.track_category === selectedCategory);

    return matchesSearch && matchesCategory;
  });

  const leaderPickTracks = tracks.filter((t) => t.is_leader_pick);

  // Continue-listening shelf with real progress where available, demo values otherwise.
  const continueListeningTracks = tracks.slice(0, 6).map((t, idx) => {
    const mockPcts = [68, 42, 85, 20, 55, 31];
    const totalMins = t.duration_seconds ? t.duration_seconds / 60 : 15;
    const accMins = t.progress?.accumulated_minutes || 0;
    const computedPct = accMins > 0 ? Math.min(100, Math.round((accMins / totalMins) * 100)) : mockPcts[idx % mockPcts.length];
    return { ...t, progress_pct: computedPct };
  });

  const isFiltering = Boolean(searchQuery) || selectedCategory !== 'All';
  const activeCategoryLabel = CATEGORIES.find((c) => c.value === selectedCategory)?.label || selectedCategory;
  const notes = userProfile?.recent_notes || [];

  const categoryChips = (
    <div className="no-scrollbar -mx-4 sm:-mx-6 px-4 sm:px-6 flex gap-2 overflow-x-auto" role="tablist" aria-label="Browse by category">
      {CATEGORIES.map((c) => {
        const active = selectedCategory === c.value;
        return (
          <button
            key={c.value}
            role="tab"
            aria-selected={active}
            onClick={() => {
              setSelectedCategory(c.value);
              setActiveNav(c.value === 'Leader Picks' ? 'leader_picks' : 'home');
            }}
            className={`press shrink-0 h-8 px-4 rounded-full text-sm font-medium cursor-pointer ${
              active ? 'bg-accent/15 text-accent ring-1 ring-accent/40' : 'bg-white/[0.04] ring-1 ring-white/[0.07] text-fg-muted hover:text-fg hover:bg-white/[0.08]'
            }`}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );

  const renderBody = () => {
    if (activeNav === 'insights' && activeUser?.org_level === 'Executive') {
      return <ContentInsights />;
    }

    if (activeNav === 'profile') {
      return (
        <div className="rise">
          <LearningDashboard />
        </div>
      );
    }

    if (activeNav === 'notes') {
      return (
        <section className="space-y-8">
          <header className="rise flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-fg">Commitments</h1>
              <p className="text-[15px] text-fg-muted leading-relaxed">
                The takeaways and Try Monday actions you recorded at each checkpoint. This is your auditable learning record.
              </p>
            </div>
            <div className="sm:text-right">
              <p className="text-sm text-fg-muted">Verified audio hours</p>
              <p className="text-3xl font-semibold text-fg tabular-nums">
                {(userProfile?.stats?.audio_hours_logged ?? 0).toFixed(1)}h
              </p>
            </div>
          </header>

          {notes.length === 0 ? (
            <div className="rise rounded-2xl bg-raised py-16 px-6 text-center space-y-3" style={{ '--i': 1 }}>
              <p className="text-base font-semibold text-fg">No commitments yet</p>
              <p className="text-sm text-fg-muted max-w-sm mx-auto">
                Finish any title and take its checkpoint to record your first Try Monday action.
              </p>
              <button
                onClick={() => navigate('home')}
                className="press mt-2 h-10 px-5 rounded-full bg-fg text-ground text-sm font-semibold cursor-pointer"
              >
                Browse the catalogue
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {notes.map((note, index) => (
                <div key={index} className="rise" style={{ '--i': Math.min(index + 1, 8) }}>
                  <CommitmentCard note={note} />
                </div>
              ))}
            </div>
          )}
        </section>
      );
    }

    if (isFiltering) {
      return (
        <section className="space-y-6">
          {categoryChips}

          <header className="flex items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight text-fg">
                {searchQuery ? `Results for “${searchQuery}”` : activeCategoryLabel}
              </h1>
              <p className="text-sm text-fg-muted mt-1">
                {filteredTracks.length} {filteredTracks.length === 1 ? 'title' : 'titles'}
                {searchQuery && selectedCategory !== 'All' ? ` in ${activeCategoryLabel}` : ''}
              </p>
            </div>
            <button
              onClick={() => navigate('home')}
              className="text-sm font-semibold text-fg-muted hover:text-fg hover:underline underline-offset-4 cursor-pointer"
            >
              Clear
            </button>
          </header>

          {filteredTracks.length === 0 ? (
            <div className="rounded-2xl bg-raised py-16 px-6 text-center space-y-2">
              <SearchX className="w-8 h-8 text-fg-subtle mx-auto" />
              <p className="text-base font-semibold text-fg">No titles found</p>
              <p className="text-sm text-fg-muted">Try a different word, or browse another category.</p>
            </div>
          ) : (
            <div className="-mx-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {filteredTracks.map((track, i) => (
                <div key={track.id} className="rise" style={{ '--i': Math.min(i, 10) }}>
                  <TrackCard track={track} onOpenDetails={openDetails} />
                </div>
              ))}
            </div>
          )}
        </section>
      );
    }

    return (
      <div className="space-y-10">
        <PersonalizedHero onNavigateProfile={() => navigate('profile')} />
        {categoryChips}
        <ContinueListening tracks={continueListeningTracks} />
        <RecommendedNextStep onOpenDetails={openDetails} index={3} />

        <Rail
          title="Leadership library"
          subtitle="Endorsed by Jazz leaders, with a 60-second note on why"
          onSeeAll={() => navigate('leader_picks')}
          index={4}
        >
          {leaderPickTracks.map((track) => (
            <TrackCard key={track.id} track={track} onOpenDetails={openDetails} />
          ))}
        </Rail>

        {CATEGORY_RAILS.map((rail, i) => (
          <Rail
            key={rail.value}
            title={rail.title}
            subtitle={rail.subtitle}
            onSeeAll={() => setSelectedCategory(rail.value)}
            index={5 + i}
          >
            {tracks
              .filter((t) => t.track_category === rail.value)
              .map((track) => (
                <TrackCard key={track.id} track={track} onOpenDetails={openDetails} />
              ))}
          </Rail>
        ))}

        <section className="space-y-3">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-fg">Your Try Monday commitments</h2>
              <p className="text-sm text-fg-muted mt-0.5">What you said you would do differently</p>
            </div>
            {notes.length > 0 && (
              <button
                onClick={() => navigate('notes')}
                className="text-sm font-semibold text-fg-muted hover:text-fg hover:underline underline-offset-4 cursor-pointer shrink-0"
              >
                Show all
              </button>
            )}
          </div>

          {notes.length === 0 ? (
            <p className="rounded-xl bg-raised p-5 text-sm text-fg-muted">
              Nothing recorded yet. Take a checkpoint after any title to log your first action.
            </p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {notes.slice(0, 2).map((note, index) => (
                <CommitmentCard key={index} note={note} compact />
              ))}
            </div>
          )}
        </section>
      </div>
    );
  };

  return (
    <div className="relative isolate h-dvh w-screen overflow-hidden flex flex-col text-fg antialiased">
      <AmbientBackdrop />

      <div className="flex-1 flex gap-2 p-2 pb-0 min-h-0">
        <LeftSidebar
          activeNav={activeNav}
          setActiveNav={navigate}
          tracks={tracks}
          onSelectTrack={openDetails}
          isExpanded={isSidebarExpanded}
          setIsExpanded={setIsSidebarExpanded}
          searchQuery={searchQuery}
        />

        <main
          ref={scrollRef}
          onScroll={(e) => setIsScrolled(e.currentTarget.scrollTop > 8)}
          className="flex-1 min-w-0 h-full overflow-y-auto custom-scrollbar rounded-xl glass relative isolate"
        >

          {/* Crisp signal rings behind the greeting (the backdrop's own rings blur under the glass) */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[560px] -z-10 overflow-hidden" aria-hidden="true">
            <div className="absolute inset-0 bg-[radial-gradient(45%_70%_at_78%_0%,color-mix(in_oklab,var(--color-accent)_10%,transparent),transparent_70%)]" />
            <SignalRings className="left-[78%] top-[4%] light:opacity-60" strength={0.8} />
          </div>

          <TopBar
            searchQuery={searchQuery}
            setSearchQuery={handleSearch}
            searchInputRef={searchInputRef}
            activeNav={activeNav}
            setActiveNav={navigate}
            onEditProfile={() => setIsEditProfileOpen(true)}
            isScrolled={isScrolled}
          />

          <div className="px-4 sm:px-6 pt-2 pb-12 max-w-[1600px] mx-auto space-y-8">
            {isCapReached && (
              <div className="animate-in fade-in slide-in-from-top-2 rounded-xl bg-warn/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4" role="status">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-warn shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-fg">You've reached the 50% audio cap</p>
                    <p className="text-sm text-fg-muted mt-0.5">
                      {userProfile?.stats?.annual_hours_cap || '20.0'} hours are credited this year. You can keep listening, but further audio won't count toward your learning hours.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => navigate('profile')}
                  className="press h-9 px-4 rounded-full bg-fg text-ground text-sm font-semibold shrink-0 cursor-pointer"
                >
                  View record
                </button>
              </div>
            )}

            {renderBody()}
          </div>
        </main>
      </div>

      <PlayerBar
        onTakeCheckpoint={(t) => setCheckpointModalTrack(t)}
        isContextOpen={isContextOpen}
        setIsContextOpen={(open) => {
          if (open && currentTrack) setSelectedTrack(currentTrack);
          setIsContextOpen(open);
        }}
      />

      <RightSidebar
        onTakeCheckpoint={(t) => setCheckpointModalTrack(t)}
        isOpen={isContextOpen}
        onClose={() => setIsContextOpen(false)}
      />

      <AutoPauseModal />
      <GymDriveOverlay />
      <ExpandedPlayer onTakeCheckpoint={(t) => setCheckpointModalTrack(t)} />

      {checkpointModalTrack && (
        <CheckpointModal
          track={checkpointModalTrack}
          onClose={() => setCheckpointModalTrack(null)}
          onCompleted={fetchTracks}
        />
      )}

      <AdminUploadModal
        isOpen={isAdminUploadOpen}
        onClose={() => setIsAdminUploadOpen(false)}
        onTrackUploaded={(newTrack) => {
          fetchTracks();
          setSelectedTrack(newTrack);
        }}
      />

      <EditProfileModal isOpen={isEditProfileOpen} onClose={() => setIsEditProfileOpen(false)} />
    </div>
  );
}

// Signed out: the login page. Signed in: the platform. The intro plays once per load over either.
function AppGate() {
  const { isAuthenticated } = useAudio();
  return (
    <>
      {isAuthenticated ? <DashboardContent /> : <LoginPage />}
      <SplashIntro />
    </>
  );
}

export default function App() {
  return (
    <AudioProvider>
      <AppGate />
    </AudioProvider>
  );
}
