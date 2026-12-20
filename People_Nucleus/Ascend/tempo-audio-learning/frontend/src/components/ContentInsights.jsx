import React, { useEffect, useState } from 'react';
import { useAudio } from '../context/AudioContext';
import { Upload, ChevronDown, CheckCircle2, Users, Clock, BookOpen, Award } from 'lucide-react';

const STATS = [
  { key: 'titles_published', label: 'Titles published', icon: BookOpen, format: (v) => v },
  { key: 'unique_listeners', label: 'People reached', icon: Users, format: (v) => v },
  { key: 'hours_listened', label: 'Hours listened', icon: Clock, format: (v) => Number(v).toFixed(1) },
  { key: 'completions', label: 'Completions', icon: Award, format: (v) => v }
];

const formatMinutes = (mins) => (mins >= 60 ? `${(mins / 60).toFixed(1)}h` : `${Math.round(mins)}m`);

// Executive-only view: how people are listening to the titles this executive uploaded.
export const ContentInsights = () => {
  const { activeUserId, setIsAdminUploadOpen } = useAudio();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [openTrackId, setOpenTrackId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/executive/${activeUserId}/content-insights`);
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(body.detail || 'Could not load insights');
        setData(body);
        setError('');
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [activeUserId]);

  return (
    <section className="space-y-8">
      <header className="rise flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-fg">My content</h1>
          <p className="text-[15px] text-fg-muted leading-relaxed">
            How people across Jazz are listening to the titles you have published.
          </p>
        </div>
        <button
          onClick={() => setIsAdminUploadOpen(true)}
          className="btn-brand h-11 px-5 rounded-full text-sm font-semibold flex items-center gap-2 cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <Upload className="w-4 h-4" />
          Upload a title
        </button>
      </header>

      {error && <p className="rounded-xl bg-raised p-5 text-sm text-fg-muted">{error}</p>}

      {!data && !error && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-busy="true">
          {STATS.map((s) => (
            <div key={s.key} className="h-28 rounded-xl bg-raised animate-pulse" />
          ))}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {STATS.map(({ key, label, icon: Icon, format }, i) => (
              <div key={key} className="rise rounded-xl bg-raised p-5" style={{ '--i': i + 1 }}>
                <div className="flex items-center gap-2 text-sm text-fg-muted">
                  <Icon className="w-4 h-4" />
                  {label}
                </div>
                <p className="mt-3 text-3xl font-semibold text-fg tabular-nums">{format(data.summary[key])}</p>
              </div>
            ))}
          </div>

          {data.tracks.length === 0 ? (
            <div className="rounded-2xl bg-raised py-16 px-6 text-center space-y-2">
              <p className="text-base font-semibold text-fg">You haven't published anything yet</p>
              <p className="text-sm text-fg-muted">Upload a title and you'll see who listens, for how long, and who finishes it.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <h2 className="text-xl font-semibold tracking-tight text-fg">Your titles</h2>
              {data.tracks.map((t, i) => {
                const isOpen = openTrackId === t.id;
                return (
                  <article key={t.id} className="rise rounded-xl bg-raised overflow-hidden" style={{ '--i': Math.min(i + 5, 10) }}>
                    <button
                      onClick={() => setOpenTrackId(isOpen ? null : t.id)}
                      className="w-full p-4 grid grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_auto] items-center gap-4 text-left cursor-pointer hover:bg-white/[0.03] transition-colors"
                      aria-expanded={isOpen}
                    >
                      <img src={t.cover_url} alt="" className="w-14 h-14 rounded-lg object-cover bg-slate-900" />
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-fg truncate">{t.title}</p>
                        <p className="text-xs text-fg-muted mt-0.5 truncate">{t.track_category}</p>
                      </div>

                      <div className="hidden md:block">
                        <p className="text-xl font-semibold text-fg tabular-nums">{t.listeners}</p>
                        <p className="text-xs text-fg-muted">{t.listeners === 1 ? 'listener' : 'listeners'}</p>
                      </div>
                      <div className="hidden md:block">
                        <p className="text-xl font-semibold text-fg tabular-nums">{formatMinutes(t.minutes_listened)}</p>
                        <p className="text-xs text-fg-muted">listened</p>
                      </div>
                      <div className="hidden md:block space-y-1.5">
                        <div className="flex items-baseline justify-between text-xs">
                          <span className="text-fg-muted">Completion</span>
                          <span className="text-fg font-semibold tabular-nums">{t.completion_rate}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div className="h-full bg-brand-gradient rounded-full" style={{ width: `${t.completion_rate}%` }} />
                        </div>
                      </div>

                      <ChevronDown className={`w-5 h-5 text-fg-muted transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {/* Phone summary */}
                    <p className="md:hidden px-4 -mt-1 pb-3 text-xs text-fg-muted">
                      {t.listeners} listeners · {formatMinutes(t.minutes_listened)} listened · {t.completion_rate}% completed
                    </p>

                    {isOpen && (
                      <div className="animate-in fade-in px-4 pb-4 space-y-3">
                        <p className="text-xs text-fg-muted">
                          {t.checkpoint_passes} passed the checkpoint
                          {t.avg_checkpoint_score != null ? ` · average score ${t.avg_checkpoint_score}/3` : ''}
                        </p>
                        {t.listener_details.length === 0 ? (
                          <p className="text-sm text-fg-muted">No one has listened yet.</p>
                        ) : (
                          <ul className="divide-y divide-white/[0.06] rounded-lg bg-white/[0.03]">
                            {t.listener_details.map((l) => (
                              <li key={l.user_id} className="flex items-center gap-3 p-3">
                                <img src={l.avatar} alt="" className="w-9 h-9 rounded-full object-cover bg-slate-800 shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-medium text-fg truncate">{l.name}</p>
                                  <p className="text-xs text-fg-muted">{l.org_level}</p>
                                </div>
                                <div className="hidden sm:block w-40">
                                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                                    <div className="h-full bg-brand-gradient rounded-full" style={{ width: `${l.progress_pct}%` }} />
                                  </div>
                                </div>
                                <span className="text-sm text-fg tabular-nums w-14 text-right">{formatMinutes(l.minutes_listened)}</span>
                                {l.completed ? (
                                  <span className="flex items-center gap-1 text-xs font-medium text-accent w-24 justify-end">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Finished
                                  </span>
                                ) : (
                                  <span className="text-xs text-fg-subtle w-24 text-right tabular-nums">{l.progress_pct}% through</span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
};
