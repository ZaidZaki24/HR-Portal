import React, { useEffect } from 'react';
import { useAudio } from '../context/AudioContext';
import { Play, Pause, Bookmark, ClipboardCheck, Mic, CheckCircle2, X, Star } from 'lucide-react';

// Slide-over details drawer for the playing (or selected) title.
export const RightSidebar = ({ onTakeCheckpoint, isOpen = false, onClose }) => {
  const {
    currentTrack,
    selectedTrack,
    isPlaying,
    playTrack,
    pauseTrack,
    playLeaderNote,
    toggleFavorite,
    isFavorite
  } = useAudio();

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Selected wins while browsing so clicking a card shows that card's details.
  const activeTrack = selectedTrack || currentTrack;

  let keyTakeaways = [];
  try {
    if (activeTrack?.key_takeaways) {
      keyTakeaways = typeof activeTrack.key_takeaways === 'string'
        ? JSON.parse(activeTrack.key_takeaways)
        : activeTrack.key_takeaways;
    }
  } catch {
    keyTakeaways = [];
  }

  const rawId = activeTrack ? (activeTrack.id > 1000 ? activeTrack.id - 1000 : activeTrack.id) : null;
  const isCurrent = activeTrack && ((currentTrack?.id === activeTrack.id) || (currentTrack?.id === activeTrack.id + 1000));
  const isThisPlaying = isCurrent && isPlaying;
  const favorited = rawId ? isFavorite(rawId) : false;
  const isCompleted = activeTrack?.progress?.completed || activeTrack?.progress?.verified_badge;

  return (
    <>
      <div
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-black/60 light:bg-black/25 transition-opacity duration-300 ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        aria-hidden="true"
      />

      <aside
        className={`fixed top-2 right-2 bottom-2 z-50 w-[calc(100%-1rem)] sm:w-[400px] rounded-2xl glass-strong shadow-2xl shadow-black/60 flex flex-col overflow-hidden transition-transform duration-[450ms] ease-[var(--ease-drawer)] ${
          isOpen ? 'translate-x-0' : 'translate-x-[calc(100%+1rem)]'
        }`}
        aria-label="Title details"
        aria-hidden={!isOpen}
        inert={!isOpen}
      >
        <div className="h-14 flex items-center justify-between px-5 shrink-0">
          <span className="text-sm font-semibold text-fg">Details</span>
          <button
            onClick={onClose}
            className="press w-8 h-8 rounded-full text-fg-muted hover:text-fg hover:bg-white/10 flex items-center justify-center cursor-pointer"
            aria-label="Close details"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!activeTrack ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <p className="text-sm font-medium text-fg">Nothing selected</p>
            <p className="text-sm text-fg-muted mt-1">Choose any title to see its summary, key insights and leader notes.</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto custom-scrollbar px-5 pb-6 space-y-7">
            <div className="space-y-4">
              <img
                src={activeTrack.cover_url}
                alt={activeTrack.title}
                className="aspect-square w-full rounded-xl object-cover bg-slate-900"
              />

              <div className="space-y-1.5">
                <h2 className="text-2xl font-semibold tracking-tight text-fg leading-tight">{activeTrack.title}</h2>
                <p className="text-sm text-fg-muted">{activeTrack.subtitle || activeTrack.author}</p>
                <p className="text-xs text-fg-subtle">
                  {[activeTrack.format, activeTrack.duration_display, activeTrack.track_category, activeTrack.level].filter(Boolean).join(' · ')}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => (isThisPlaying ? pauseTrack() : playTrack(activeTrack))}
                  className="btn-brand flex-1 h-11 rounded-full text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isThisPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                  {isThisPlaying ? 'Pause' : isCurrent ? 'Resume' : 'Play'}
                </button>

                <button
                  onClick={() => toggleFavorite(rawId)}
                  className={`press w-11 h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center cursor-pointer ${
                    favorited ? 'text-accent' : 'text-fg'
                  }`}
                  title={favorited ? 'Saved to your library' : 'Save to your library'}
                  aria-label={favorited ? 'Remove from library' : 'Save to library'}
                  aria-pressed={favorited}
                >
                  <Bookmark className={`w-4 h-4 ${favorited ? 'fill-current' : ''}`} />
                </button>
              </div>
            </div>

            {activeTrack.leader_name && (
              <section className="rounded-xl bg-raised p-4 space-y-3">
                <div className="flex items-center gap-3">
                  {activeTrack.leader_avatar && (
                    <img src={activeTrack.leader_avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-fg truncate">{activeTrack.leader_name}</p>
                    <p className="text-xs text-fg-muted truncate">{activeTrack.leader_role}</p>
                  </div>
                  {activeTrack.leader_rating && (
                    <span className="flex items-center gap-1 text-xs text-fg-muted shrink-0">
                      <Star className="w-3.5 h-3.5 fill-current text-fg" />
                      {activeTrack.leader_rating}
                    </span>
                  )}
                </div>

                {activeTrack.leader_quote && (
                  <blockquote className="text-sm text-fg leading-relaxed">“{activeTrack.leader_quote}”</blockquote>
                )}

                {activeTrack.leader_voice_note_url && (
                  <button
                    onClick={() => playLeaderNote(activeTrack)}
                    className="press w-full h-10 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-fg text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Mic className="w-4 h-4 text-accent" />
                    Hear the 60-second note
                  </button>
                )}
              </section>
            )}

            <section className="space-y-3">
              <h3 className="text-base font-semibold text-fg">About</h3>
              <p className="text-sm text-fg-muted leading-relaxed">{activeTrack.description}</p>

              {keyTakeaways.length > 0 && (
                <ul className="space-y-2 pt-1">
                  {keyTakeaways.map((item, idx) => (
                    <li key={idx} className="text-sm text-fg flex items-start gap-2.5 leading-snug">
                      <CheckCircle2 className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl bg-raised p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-fg">Checkpoint</h3>
                {isCompleted ? (
                  <span className="text-xs font-medium text-accent flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                  </span>
                ) : (
                  <span className="text-xs text-fg-subtle">Not verified yet</span>
                )}
              </div>

              <p className="text-sm text-fg-muted leading-relaxed">
                {isCompleted
                  ? 'Quiz passed. Your takeaway and Try Monday action are on record.'
                  : 'Three quick questions, a takeaway and one Try Monday action verify your listening hours.'}
              </p>

              <button
                onClick={() => onTakeCheckpoint(activeTrack)}
                className="press w-full h-10 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-fg text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <ClipboardCheck className="w-4 h-4" />
                {isCompleted ? 'Review takeaway & action' : 'Take the checkpoint'}
              </button>
            </section>
          </div>
        )}
      </aside>
    </>
  );
};
