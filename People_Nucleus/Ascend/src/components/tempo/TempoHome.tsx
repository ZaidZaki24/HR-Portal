"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";
import {
  BadgeCheck,
  Bookmark,
  BookmarkCheck,
  CalendarCheck,
  Clock,
  Crown,
  Headphones,
  Lightbulb,
  Lock,
  Mic,
  Pause,
  Play,
  Search,
  Sparkles,
  Square,
  Trophy,
} from "lucide-react";
import { Badge, Button, Drawer, EmptyState, Input, Progress, ProgressRing, Segmented } from "@/components/ui";
import { QuestionMotion } from "@/components/assessment/QuestionMotion";
import { TEMPO_CATEGORIES, formatDuration, hoursLabel, type TempoTrackView, type TempoView } from "@/lib/tempo";
import { CheckpointDialog } from "./CheckpointDialog";
import { NowPlayingBars, TrackCover, metaFor } from "./TempoParts";
import { useTempoPlayer } from "./TempoPlayer";

/* ==================================================================== *
 * Tempo — the learner's audio library, in Ascend's own look.
 * ==================================================================== */

type Tab = "discover" | "leaders" | "saved" | "mine";

export function TempoHome({ initial }: { initial: TempoView }) {
  const player = useTempoPlayer();
  const [view, setView] = useState(initial);
  const [tab, setTab] = useState<Tab>("discover");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("All");
  const [openId, setOpenId] = useState<string | null>(null);
  const [checkpointId, setCheckpointId] = useState<string | null>(null);

  // Progress lands as the player reports it; refresh the view to match.
  const refresh = async () => {
    const res = await fetch("/api/tempo");
    if (res.ok) setView((await res.json()) as TempoView);
  };
  useEffect(() => {
    if (player.revision) void refresh();
  }, [player.revision]);

  const byId = useMemo(() => new Map(view.tracks.map((t) => [t.id, t])), [view.tracks]);
  const open = openId ? byId.get(openId) : undefined;
  const checkpointTrack = checkpointId ? byId.get(checkpointId) : undefined;

  const filtered = view.tracks.filter((t) => {
    if (category !== "All" && t.category !== category) return false;
    const q = query.trim().toLowerCase();
    return !q || [t.title, t.author, t.description, t.leader?.name ?? "", ...t.skillTags].join(" ").toLowerCase().includes(q);
  });
  const recs = view.recommendations.map((r) => ({ track: byId.get(r.trackId), match: r.matchPct })).filter((r) => r.track) as { track: TempoTrackView; match: number }[];
  const continuing = view.tracks.filter((t) => t.progress && t.progress.seconds > 0 && !t.progress.completed);
  const hero = recs.find((r) => !r.track.progress?.completed) ?? recs[0];
  const pct = view.stats.capSeconds ? Math.min(100, (view.stats.creditedSeconds / view.stats.capSeconds) * 100) : 0;
  const searching = Boolean(query.trim()) || category !== "All";

  const playTrack = (t: TempoTrackView) =>
    player.play(t, t.progress && !t.progress.completed ? t.progress.position : 0);

  const toggleSaved = async (t: TempoTrackView) => {
    setView((v) => ({ ...v, tracks: v.tracks.map((x) => (x.id === t.id ? { ...x, favorite: !x.favorite } : x)) }));
    await fetch("/api/tempo/favorite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackId: t.id }),
    });
  };

  return (
    <div className="space-y-6">
      {/* ------------------------------ header ------------------------------ */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-soft via-surface to-ai-soft p-5 shadow-[inset_0_0_0_1px_var(--line)] sm:p-8">
        <span aria-hidden className="q-float absolute -right-10 -top-10 h-40 w-40 rounded-full bg-brand/10" />
        <span aria-hidden className="q-float absolute -bottom-12 right-32 h-28 w-28 rounded-full bg-ai/10" style={{ animationDelay: "0.8s" }} />
        <div className="relative flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-xl">
            <p className="eyebrow flex items-center gap-1.5">
              <Headphones size={13} /> Tempo · screen-free learning
            </p>
            <h1 className="mt-2 text-[clamp(1.8rem,3.4vw,2.6rem)] font-semibold leading-[1.05] tracking-[-0.02em]">Press play. Level up.</h1>
            <p className="mt-2 text-support leading-relaxed text-muted">
              Short audio titles picked for your role and your leaders&rsquo; recommendations — for the commute, the gym, or a walk.
              Finish a title and pass its checkpoint to earn a verified badge.
            </p>
          </div>
          <div className="flex items-center gap-5 rounded-2xl bg-surface/80 p-4 shadow-sm ring-1 ring-[var(--line)] backdrop-blur">
            <ProgressRing value={pct} size={76} stroke={7} label="Audio hours used this year">
              <span className="tnum text-support font-bold">{hoursLabel(view.stats.creditedSeconds)}</span>
            </ProgressRing>
            <dl className="space-y-1 text-label">
              <div className="flex gap-2">
                <dt className="text-muted">Allowance</dt>
                <dd className="tnum font-semibold">{hoursLabel(view.stats.capSeconds)} / yr</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted">Finished</dt>
                <dd className="tnum font-semibold">{view.stats.completed}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted">Verified</dt>
                <dd className="tnum font-semibold">{view.stats.verified}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: "discover", label: "Discover" },
          { value: "leaders", label: "Leaders" },
          { value: "saved", label: `Saved (${view.tracks.filter((t) => t.favorite).length})` },
          { value: "mine", label: "Progress" },
        ]}
      />

      <QuestionMotion id={`${tab}-${searching}`} revealed={false}>
        {tab === "discover" ? (
          <div className="space-y-7">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search titles, authors, skills or leaders" className="pl-9" aria-label="Search Tempo" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {["All", ...TEMPO_CATEGORIES].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    aria-pressed={category === c}
                    className={clsx(
                      "q-press rounded-pill px-3 py-1.5 text-label font-semibold transition-colors",
                      category === c ? "bg-brand text-onbrand" : "bg-sunken text-muted hover:text-fg",
                    )}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {searching ? (
              filtered.length ? (
                <Grid>
                  {filtered.map((t) => (
                    <TrackCard key={t.id} track={t} onOpen={() => setOpenId(t.id)} onPlay={() => playTrack(t)} />
                  ))}
                </Grid>
              ) : (
                <EmptyState icon={<Search size={20} />} title="Nothing matches that" description="Try another word or category." />
              )
            ) : (
              <>
                {hero ? <Hero track={hero.track} match={hero.match} onPlay={() => playTrack(hero.track)} onOpen={() => setOpenId(hero.track.id)} /> : null}
                {continuing.length ? (
                  <Rail title="Continue listening" icon={<Clock size={15} />}>
                    {continuing.map((t) => (
                      <TrackCard key={t.id} track={t} onOpen={() => setOpenId(t.id)} onPlay={() => playTrack(t)} />
                    ))}
                  </Rail>
                ) : null}
                <Rail title="Recommended for you" icon={<Sparkles size={15} />} hint="Matched to what you've finished and your role">
                  {recs.map(({ track, match }) => (
                    <TrackCard key={track.id} track={track} match={match} onOpen={() => setOpenId(track.id)} onPlay={() => playTrack(track)} />
                  ))}
                </Rail>
                {/* Full rails for categories with a row's worth of titles; the
                    small ones pair up side by side so no row is half empty. */}
                {(() => {
                  const sections = TEMPO_CATEGORIES.map((c) => ({ c, items: view.tracks.filter((t) => t.category === c) })).filter((x) => x.items.length);
                  const rail = ({ c, items }: { c: string; items: TempoTrackView[] }, half: boolean) => {
                    const Icon = metaFor(c).icon;
                    return (
                      <Rail key={c} title={c} icon={<Icon size={15} />} half={half}>
                        {items.map((t) => (
                          <TrackCard key={t.id} track={t} onOpen={() => setOpenId(t.id)} onPlay={() => playTrack(t)} />
                        ))}
                      </Rail>
                    );
                  };
                  const big = sections.filter((x) => x.items.length > 2);
                  const small = sections.filter((x) => x.items.length <= 2);
                  return (
                    <>
                      {big.map((x) => rail(x, false))}
                      {small.length ? <div className="grid gap-7 lg:grid-cols-2">{small.map((x) => rail(x, true))}</div> : null}
                    </>
                  );
                })()}
              </>
            )}
          </div>
        ) : null}

        {tab === "leaders" ? (
          <div className="space-y-4">
            <p data-q="panel" className="max-w-2xl text-support leading-relaxed text-muted">
              People read what their leaders read. These titles come with a personal recommendation — tap the mic to hear it in their own voice.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              {view.tracks
                .filter((t) => t.leader)
                .map((t) => (
                  <LeaderCard key={t.id} track={t} onOpen={() => setOpenId(t.id)} onPlay={() => playTrack(t)} />
                ))}
            </div>
            {!view.tracks.some((t) => t.leader) ? <EmptyState icon={<Crown size={20} />} title="No leader picks yet" description="Leader recommendations appear here when an administrator adds them." /> : null}
          </div>
        ) : null}

        {tab === "saved" ? (
          view.tracks.some((t) => t.favorite) ? (
            <Grid>
              {view.tracks
                .filter((t) => t.favorite)
                .map((t) => (
                  <TrackCard key={t.id} track={t} onOpen={() => setOpenId(t.id)} onPlay={() => playTrack(t)} />
                ))}
            </Grid>
          ) : (
            <EmptyState icon={<Bookmark size={20} />} title="Nothing saved yet" description="Tap the bookmark on any title to keep it here for later." />
          )
        ) : null}

        {tab === "mine" ? <MyListening view={view} onOpen={setOpenId} onCheckpoint={setCheckpointId} /> : null}
      </QuestionMotion>

      {open ? (
        <TrackDrawer
          track={open}
          onClose={() => setOpenId(null)}
          onPlay={() => playTrack(open)}
          onSave={() => void toggleSaved(open)}
          onCheckpoint={() => {
            setOpenId(null);
            setCheckpointId(open.id);
          }}
        />
      ) : null}
      {checkpointTrack ? <CheckpointDialog track={checkpointTrack} onClose={() => setCheckpointId(null)} onDone={() => void refresh()} /> : null}
    </div>
  );
}

/* ------------------------------ pieces ------------------------------ */

/** Cards that always fill the row: 2, 3 or 4 across, wrapping beyond that. */
const CARD_GRID = "grid grid-cols-2 gap-x-5 gap-y-6 md:grid-cols-3 lg:grid-cols-4";

function Grid({ children }: { children: ReactNode }) {
  return <div className={CARD_GRID}>{children}</div>;
}

function Rail({ title, icon, hint, half, children }: { title: string; icon: ReactNode; hint?: string; half?: boolean; children: ReactNode }) {
  return (
    <section data-q="panel">
      <div className="mb-3 flex items-baseline gap-2">
        <h2 className="flex items-center gap-2 text-body font-semibold">
          <span className="text-brand">{icon}</span> {title}
        </h2>
        {hint ? <span className="text-label text-subtle">{hint}</span> : null}
      </div>
      <div className={half ? "grid grid-cols-2 gap-x-5 gap-y-6" : CARD_GRID}>{children}</div>
    </section>
  );
}

function PlayOverlay({ track, onPlay }: { track: TempoTrackView; onPlay: () => void }) {
  const player = useTempoPlayer();
  const current = player.track?.id === track.id;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (current) player.toggle();
        else onPlay();
      }}
      aria-label={current && player.playing ? `Pause ${track.title}` : `Play ${track.title}`}
      className={clsx(
        "q-press absolute bottom-2.5 right-2.5 grid h-11 w-11 place-items-center rounded-full bg-brand text-onbrand shadow-lg transition-[opacity,transform] duration-200",
        current ? "opacity-100" : "translate-y-1 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:opacity-100",
      )}
    >
      {current && player.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="translate-x-[1px]" />}
    </button>
  );
}

function TrackCard({ track, match, onOpen, onPlay }: { track: TempoTrackView; match?: number; onOpen: () => void; onPlay: () => void }) {
  const player = useTempoPlayer();
  const p = track.progress;
  const pct = p ? Math.min(100, (p.seconds / track.durationSeconds) * 100) : 0;
  return (
    <article data-q="card" className="group relative">
      <div className="relative">
        <button type="button" onClick={onOpen} className="block w-full" aria-label={`Details for ${track.title}`}>
          <TrackCover url={track.coverUrl} title={track.title} category={track.category} className="aspect-[4/3] w-full shadow-sm transition-[transform,box-shadow] duration-300 group-hover:-translate-y-1 group-hover:shadow-lg" rounded="rounded-2xl" />
        </button>
        <PlayOverlay track={track} onPlay={onPlay} />
        <span className="pointer-events-none absolute left-2.5 top-2.5 flex flex-wrap gap-1">
          {track.leader ? (
            <span className="flex items-center gap-1 rounded-pill bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur">
              <Crown size={10} /> Leader pick
            </span>
          ) : null}
          {match ? <span className="rounded-pill bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur">{match}% match</span> : null}
        </span>
        {p?.checkpointPassed ? (
          <span className="pointer-events-none absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full bg-success text-white shadow" title="Verified">
            <BadgeCheck size={15} />
          </span>
        ) : null}
      </div>
      <button type="button" onClick={onOpen} className="mt-2.5 block w-full text-left">
        <p className="flex items-center gap-1.5 text-support font-semibold leading-snug">
          {player.track?.id === track.id ? <NowPlayingBars playing={player.playing} className="shrink-0 text-brand" /> : null}
          <span className="line-clamp-2">{track.title}</span>
        </p>
        <p className="mt-0.5 truncate text-label text-muted">
          {track.author} · {formatDuration(track.durationSeconds)}
        </p>
      </button>
      {p && pct > 0 ? <Progress value={pct} size="xs" tone={p.completed ? "success" : "brand"} className="mt-2" label={`${Math.round(pct)}% listened`} /> : null}
    </article>
  );
}

function Hero({ track, match, onPlay, onOpen }: { track: TempoTrackView; match: number; onPlay: () => void; onOpen: () => void }) {
  const meta = metaFor(track.category);
  return (
    <section data-q="card" className="relative overflow-hidden rounded-3xl bg-surface shadow-md ring-1 ring-[var(--line)]">
      {track.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={track.coverUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-2xl" />
      ) : null}
      <div className="relative flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:p-8">
        <TrackCover url={track.coverUrl} title={track.title} category={track.category} className="aspect-square w-40 shadow-xl sm:w-48" rounded="rounded-2xl" />
        <div className="min-w-0 flex-1">
          <p className={clsx("eyebrow flex items-center gap-1.5", meta.tone)}>
            <Sparkles size={13} /> Your next step · {match}% match
          </p>
          <h2 className="mt-2 text-heading font-semibold leading-tight tracking-[-0.015em]">{track.title}</h2>
          <p className="mt-1 text-support text-muted">
            {track.author} · {formatDuration(track.durationSeconds)} · {track.category}
          </p>
          <p className="mt-3 line-clamp-2 max-w-2xl text-support leading-relaxed">{track.description}</p>
          {track.leader ? (
            <p className="mt-3 flex items-center gap-2 text-label text-muted">
              <Crown size={13} className="text-gold" /> Recommended by <span className="font-semibold text-fg">{track.leader.name}</span>
            </p>
          ) : null}
          <div className="mt-5 flex flex-wrap gap-2">
            <Button size="lg" onClick={onPlay}>
              <Play size={16} fill="currentColor" /> {track.progress?.seconds && !track.progress.completed ? "Resume" : "Play"}
            </Button>
            <Button size="lg" variant="secondary" onClick={onOpen}>
              Details
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function LeaderVoice({ track }: { track: TempoTrackView }) {
  const player = useTempoPlayer();
  if (!track.leader?.voiceNoteUrl) return null;
  const on = player.voiceNoteFor === track.id;
  return (
    <button
      type="button"
      onClick={() => (on ? player.stopVoiceNote() : player.playVoiceNote(track.id, track.leader!.voiceNoteUrl!))}
      aria-label={on ? "Stop the voice note" : `Hear ${track.leader.name}'s voice note`}
      className={clsx("q-press flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-label font-semibold transition-colors", on ? "bg-gold text-white" : "bg-gold-soft text-gold hover:bg-gold hover:text-white")}
    >
      {on ? <Square size={12} fill="currentColor" /> : <Mic size={13} />} {on ? "Playing…" : "Voice note"}
    </button>
  );
}

function LeaderCard({ track, onOpen, onPlay }: { track: TempoTrackView; onOpen: () => void; onPlay: () => void }) {
  const l = track.leader!;
  return (
    <article data-q="card" className="flex flex-col gap-4 rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-[var(--line)]">
      <div className="flex items-center gap-3">
        {l.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={l.avatar} alt="" className="h-12 w-12 rounded-full object-cover ring-2 ring-[var(--gold)]" />
        ) : (
          <span className="grid h-12 w-12 place-items-center rounded-full bg-gold-soft text-body font-bold text-gold">{l.name.slice(0, 1)}</span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-support font-semibold">{l.name}</p>
          <p className="truncate text-label text-muted">{l.role}</p>
        </div>
        <LeaderVoice track={track} />
      </div>
      <blockquote className="text-support italic leading-relaxed text-muted">&ldquo;{l.quote}&rdquo;</blockquote>
      <div className="flex items-center gap-3 rounded-xl bg-surface-2 p-2.5">
        <TrackCover url={track.coverUrl} title={track.title} category={track.category} className="h-14 w-14" rounded="rounded-lg" />
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <p className="truncate text-support font-semibold">{track.title}</p>
          <p className="truncate text-label text-muted">
            {track.author} · {formatDuration(track.durationSeconds)}
          </p>
        </button>
        <Button size="sm" onClick={onPlay}>
          <Play size={13} fill="currentColor" /> Play
        </Button>
      </div>
    </article>
  );
}

function TrackDrawer({
  track,
  onClose,
  onPlay,
  onSave,
  onCheckpoint,
}: {
  track: TempoTrackView;
  onClose: () => void;
  onPlay: () => void;
  onSave: () => void;
  onCheckpoint: () => void;
}) {
  const p = track.progress;
  const pct = p ? Math.min(100, (p.seconds / track.durationSeconds) * 100) : 0;
  const heard = Math.min(track.durationSeconds, p?.seconds ?? 0);
  return (
    <Drawer
      open
      onClose={onClose}
      title={track.title}
      subtitle={`${track.author} · ${formatDuration(track.durationSeconds)}`}
      width={620}
      footer={
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" onClick={onPlay}>
            <Play size={15} fill="currentColor" /> {p?.seconds && !p.completed ? "Resume" : "Play"}
          </Button>
          <Button size="lg" variant="secondary" onClick={onSave}>
            {track.favorite ? <BookmarkCheck size={15} /> : <Bookmark size={15} />} {track.favorite ? "Saved" : "Save"}
          </Button>
          <div className="ml-auto">
            {p?.checkpointPassed ? (
              <Badge tone="success">
                <BadgeCheck size={12} /> Verified
              </Badge>
            ) : p?.completed ? (
              <Button size="lg" variant="ai" onClick={onCheckpoint}>
                <Trophy size={15} /> Take the checkpoint
              </Button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-support text-subtle">
                <Lock size={14} /> Checkpoint unlocks when you finish
              </span>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-7 p-6">
        <TrackCover url={track.coverUrl} title={track.title} category={track.category} className="aspect-[16/9] w-full" rounded="rounded-2xl" />

        <div className="space-y-3">
          {track.subtitle ? <p className="text-heading leading-snug">{track.subtitle}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">{track.category}</Badge>
            <Badge tone="neutral">{track.format}</Badge>
            <Badge tone="neutral">{track.level}</Badge>
          </div>
        </div>

        {p ? (
          <div className="rounded-2xl bg-sunken/60 p-4 ring-1 ring-[var(--line)]">
            <div className="mb-2.5 flex items-baseline justify-between gap-3">
              <span className="text-support font-semibold">{p.completed ? "Listened" : "Your progress"}</span>
              <span className="tnum text-support text-muted">
                {formatDuration(heard)} of {formatDuration(track.durationSeconds)} · <strong className="text-fg">{Math.round(pct)}%</strong>
              </span>
            </div>
            <Progress value={pct} tone={p.completed ? "success" : "brand"} label="Listening progress" />
          </div>
        ) : null}

        <section>
          <p className="eyebrow mb-2.5">About this title</p>
          <p className="text-body leading-relaxed text-muted">{track.description}</p>
        </section>

        {track.keyTakeaways.length ? (
          <section>
            <p className="eyebrow mb-3">Key takeaways</p>
            <ul className="space-y-3">
              {track.keyTakeaways.map((k, i) => (
                <li key={i} className="flex items-start gap-3 text-body leading-relaxed">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gold-soft text-gold">
                    <Lightbulb size={13} />
                  </span>
                  <span>{k}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {track.leader ? (
          <section className="rounded-2xl bg-gold-soft/50 p-5 ring-1 ring-[var(--gold-line)]">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-body font-semibold">
                  <Crown size={15} className="text-gold" /> {track.leader.name}
                </p>
                <p className="mt-0.5 text-support text-muted">{track.leader.role}</p>
              </div>
              <LeaderVoice track={track} />
            </div>
            <p className="mt-3 text-body italic leading-relaxed">&ldquo;{track.leader.quote}&rdquo;</p>
          </section>
        ) : null}

        {track.skillTags.length ? (
          <section>
            <p className="eyebrow mb-2.5">Skills</p>
            <div className="flex flex-wrap gap-2">
              {track.skillTags.map((s) => (
                <span key={s} className="rounded-pill bg-sunken px-3 py-1 text-support text-muted">
                  {s}
                </span>
              ))}
            </div>
          </section>
        ) : null}

        {p?.tryMonday ? (
          <p className="flex items-start gap-3 rounded-2xl bg-brand-soft p-4 text-body">
            <CalendarCheck size={16} className="mt-1 shrink-0 text-brand" />
            <span>
              <strong>Try Monday:</strong> {p.tryMonday}
            </span>
          </p>
        ) : null}
      </div>
    </Drawer>
  );
}

function MyListening({ view, onOpen, onCheckpoint }: { view: TempoView; onOpen: (id: string) => void; onCheckpoint: (id: string) => void }) {
  const awaiting = view.tracks.filter((t) => t.progress?.completed && !t.progress.checkpointPassed);
  const maxCat = Math.max(1, ...Object.values(view.stats.secondsByCategory));
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-5">
        <section data-q="panel" className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-[var(--line)]">
          <h2 className="text-body font-semibold">This year&rsquo;s listening</h2>
          <p className="mt-1 text-label text-muted">
            Audio can make up {Math.round(view.settings.audioCapPct * 100)}% of your {view.settings.annualTargetHours}-hour learning target — {hoursLabel(view.stats.capSeconds)}.
          </p>
          <div className="mt-4">
            <div className="mb-1.5 flex justify-between text-support">
              <span className="tnum font-semibold">{hoursLabel(view.stats.creditedSeconds)} credited</span>
              <span className="tnum text-muted">{hoursLabel(Math.max(0, view.stats.capSeconds - view.stats.creditedSeconds))} left</span>
            </div>
            <Progress value={view.stats.capSeconds ? (view.stats.creditedSeconds / view.stats.capSeconds) * 100 : 0} tone={view.stats.capReached ? "gold" : "brand"} label="Audio allowance used" />
          </div>
          <ul className="mt-5 space-y-2.5">
            {TEMPO_CATEGORIES.map((c) => {
              const s = view.stats.secondsByCategory[c] ?? 0;
              const Icon = metaFor(c).icon;
              return (
                <li key={c} className="flex items-center gap-3 text-support">
                  <Icon size={14} className={metaFor(c).tone} />
                  <span className="w-48 shrink-0 truncate">{c}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken">
                    <span className="block h-full rounded-full bg-brand transition-[width] duration-700" style={{ width: `${(s / maxCat) * 100}%` }} />
                  </span>
                  <span className="tnum w-14 text-right text-label text-muted">{formatDuration(s)}</span>
                </li>
              );
            })}
          </ul>
        </section>

        {awaiting.length ? (
          <section data-q="panel" className="rounded-2xl bg-ai-soft/60 p-5 ring-1 ring-[var(--ai-line)]">
            <h2 className="flex items-center gap-2 text-body font-semibold">
              <Trophy size={16} className="text-ai" /> Ready for a checkpoint
            </h2>
            <ul className="mt-3 space-y-2">
              {awaiting.map((t) => (
                <li key={t.id} className="flex items-center gap-3">
                  <TrackCover url={t.coverUrl} title={t.title} category={t.category} className="h-11 w-11" rounded="rounded-lg" />
                  <button type="button" onClick={() => onOpen(t.id)} className="min-w-0 flex-1 truncate text-left text-support font-medium hover:text-brand">
                    {t.title}
                  </button>
                  <Button size="sm" variant="ai" onClick={() => onCheckpoint(t.id)}>
                    Take it
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section data-q="panel" className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-[var(--line)]">
          <h2 className="flex items-center gap-2 text-body font-semibold">
            <CalendarCheck size={16} className="text-brand" /> Notes &amp; Try Monday commitments
          </h2>
          {view.notes.length ? (
            <ul className="mt-3 divide-y divide-rule-soft">
              {view.notes.map((n) => (
                <li key={n.trackId} className="py-3">
                  <button type="button" onClick={() => onOpen(n.trackId)} className="text-support font-semibold hover:text-brand">
                    {n.title}
                  </button>
                  {n.note ? <p className="mt-1 flex gap-2 text-support text-muted"><Lightbulb size={14} className="mt-0.5 shrink-0 text-gold" /> {n.note}</p> : null}
                  {n.tryMonday ? <p className="mt-1 flex gap-2 text-support"><CalendarCheck size={14} className="mt-0.5 shrink-0 text-brand" /> {n.tryMonday}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-support text-muted">Finish a title and its checkpoint to record your first Try Monday action.</p>
          )}
        </section>
      </div>

      <section data-q="panel" className="h-fit rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-[var(--line)]">
        <h2 className="flex items-center gap-2 text-body font-semibold">
          <BadgeCheck size={16} className="text-success" /> Badges
        </h2>
        <ul className="mt-3 grid gap-2.5">
          {view.badges.map((b) => (
            <li key={b.id} className={clsx("flex items-center gap-3 rounded-xl p-3", b.unlocked ? "bg-success-soft" : "bg-sunken opacity-70")}>
              <span className={clsx("grid h-10 w-10 shrink-0 place-items-center rounded-full", b.unlocked ? "bg-success text-white" : "bg-surface text-subtle")}>
                {b.unlocked ? <Trophy size={17} /> : <Lock size={15} />}
              </span>
              <span>
                <span className="block text-support font-semibold">{b.name}</span>
                <span className="block text-label text-muted">{b.description}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-label text-muted">
          Your Tempo level: <span className="font-semibold text-fg">{view.level}</span> — titles are matched to it.
        </p>
      </section>
    </div>
  );
}
