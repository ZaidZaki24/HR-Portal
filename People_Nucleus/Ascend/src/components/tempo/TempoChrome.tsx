"use client";

import clsx from "clsx";
import {
  CarFront,
  ChevronDown,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui";
import { formatClock } from "@/lib/tempo";
import { NowPlayingBars, TrackCover } from "./TempoParts";
import { useTempoPlayer } from "./TempoPlayer";

/* ==================================================================== *
 * Playback chrome for the learner area: the bar along the bottom, the
 * full-screen player, drive/gym mode, and the auto-pause check-in.
 * ==================================================================== */

const RATES = [1, 1.25, 1.5, 1.75, 2];

/** Keeps page content clear of the player bar. */
export function TempoSpacer() {
  const { track } = useTempoPlayer();
  return track ? <div aria-hidden className="h-24" /> : null;
}

function Scrubber({ big }: { big?: boolean }) {
  const { time, duration, seek } = useTempoPlayer();
  const pct = duration ? (time / duration) * 100 : 0;
  return (
    <div className="flex w-full items-center gap-3">
      <span className={clsx("tnum w-11 text-right text-muted", big ? "text-support" : "text-label")}>{formatClock(time)}</span>
      <input
        type="range"
        min={0}
        max={duration || 1}
        step={1}
        value={Math.min(time, duration || 0)}
        onChange={(e) => seek(Number(e.target.value))}
        aria-label="Seek"
        className="tempo-range flex-1"
        style={{ ["--pct" as string]: `${pct}%` }}
      />
      <span className={clsx("tnum w-11 text-muted", big ? "text-support" : "text-label")}>{formatClock(duration)}</span>
    </div>
  );
}

function Transport({ size = "md" }: { size?: "md" | "lg" | "xl" }) {
  const { playing, toggle, skip } = useTempoPlayer();
  const main = size === "xl" ? "h-28 w-28" : size === "lg" ? "h-16 w-16" : "h-11 w-11";
  const side = size === "xl" ? "h-20 w-20" : size === "lg" ? "h-12 w-12" : "h-9 w-9";
  const icon = size === "xl" ? 52 : size === "lg" ? 28 : 18;
  return (
    <div className="flex items-center justify-center gap-3">
      <button type="button" onClick={() => skip(-15)} aria-label="Back 15 seconds" className={clsx("q-press grid place-items-center rounded-full text-muted hover:bg-sunken hover:text-fg", side)}>
        <RotateCcw size={icon * 0.7} />
      </button>
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause" : "Play"}
        className={clsx("q-press grid place-items-center rounded-full bg-brand text-onbrand shadow-md hover:bg-brand-hover", main)}
      >
        {playing ? <Pause size={icon} fill="currentColor" /> : <Play size={icon} fill="currentColor" className="translate-x-[2px]" />}
      </button>
      <button type="button" onClick={() => skip(15)} aria-label="Forward 15 seconds" className={clsx("q-press grid place-items-center rounded-full text-muted hover:bg-sunken hover:text-fg", side)}>
        <RotateCw size={icon * 0.7} />
      </button>
    </div>
  );
}

function RateButton() {
  const { rate, setRate } = useTempoPlayer();
  return (
    <button
      type="button"
      onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
      aria-label={`Playback speed ${rate}×, change`}
      className="tnum q-press h-8 min-w-[3rem] rounded-pill bg-sunken px-2.5 text-label font-semibold text-muted hover:text-fg"
    >
      {rate}×
    </button>
  );
}

export function TempoChrome() {
  const p = useTempoPlayer();
  if (!p.track) return null;
  const t = p.track;

  return (
    <>
      {/* ------------------------------ the bar ------------------------------ */}
      <div
        role="region"
        aria-label="Tempo player"
        className="q-pop fixed inset-x-3 bottom-[76px] z-40 rounded-2xl bg-surface/95 p-2.5 shadow-xl ring-1 ring-[var(--line-strong)] backdrop-blur-xl lg:inset-x-auto lg:bottom-5 lg:right-6 lg:w-[min(calc(100vw-330px),920px)]"
      >
        {p.capReached ? (
          <p className="mb-2 flex items-center gap-1.5 rounded-lg bg-warning-soft px-3 py-1.5 text-label text-warning">
            <TriangleAlert size={13} /> You&rsquo;ve used this year&rsquo;s audio allowance — listening still plays but no longer adds hours.
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => p.setExpanded(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label="Open the full player">
            <TrackCover url={t.coverUrl} title={t.title} category={t.category} className="h-12 w-12" rounded="rounded-lg" />
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-support font-semibold">
                <span className="truncate">{t.title}</span>
                <NowPlayingBars playing={p.playing} className="shrink-0 text-brand" />
              </span>
              <span className="block truncate text-label text-muted">{t.author}</span>
            </span>
          </button>
          <div className="hidden w-[38%] md:block">
            <Scrubber />
          </div>
          <Transport />
          <div className="hidden items-center gap-1 sm:flex">
            <RateButton />
            <button type="button" onClick={() => p.setVolume(p.volume ? 0 : 0.9)} aria-label={p.volume ? "Mute" : "Unmute"} className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-sunken hover:text-fg">
              {p.volume ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </button>
            <button type="button" onClick={() => p.setDriveMode(true)} aria-label="Drive and gym mode" className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-sunken hover:text-fg">
              <CarFront size={16} />
            </button>
            <button type="button" onClick={() => p.setExpanded(true)} aria-label="Full player" className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-sunken hover:text-fg">
              <Maximize2 size={15} />
            </button>
          </div>
          <button type="button" onClick={p.close} aria-label="Close the player" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-subtle hover:bg-sunken hover:text-fg">
            <X size={15} />
          </button>
        </div>
        <div className="mt-1.5 md:hidden">
          <Scrubber />
        </div>
      </div>

      {/* --------------------------- full player --------------------------- */}
      {p.expanded ? (
        <div className="fixed inset-0 z-[60] overflow-y-auto bg-canvas/97 backdrop-blur-xl" role="dialog" aria-modal="true" aria-label="Now playing">
          <div className="q-slide-in mx-auto flex min-h-full max-w-3xl flex-col px-6 py-6">
            <div className="flex items-center justify-between">
              <button type="button" onClick={() => p.setExpanded(false)} className="flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-support text-muted hover:bg-sunken hover:text-fg">
                <ChevronDown size={16} /> Minimise
              </button>
              <span className="eyebrow">Now playing · Tempo</span>
              <Button size="sm" variant="secondary" onClick={() => p.setDriveMode(true)}>
                <CarFront size={14} /> Drive mode
              </Button>
            </div>
            <div className="mt-8 flex flex-1 flex-col items-center text-center">
              <TrackCover url={t.coverUrl} title={t.title} category={t.category} className={clsx("aspect-square w-[min(70vw,320px)] shadow-2xl transition-transform duration-500", p.playing ? "scale-100" : "scale-95")} rounded="rounded-3xl" />
              <h2 className="mt-7 text-heading font-semibold leading-tight tracking-[-0.015em]">{t.title}</h2>
              <p className="mt-1 text-body text-muted">{t.author}</p>
              <div className="mt-7 w-full max-w-xl">
                <Scrubber big />
              </div>
              <div className="mt-6">
                <Transport size="lg" />
              </div>
              <div className="mt-5 flex items-center gap-2">
                <RateButton />
              </div>
              {t.keyTakeaways?.length ? (
                <div className="mt-10 w-full max-w-xl rounded-2xl bg-surface-2 p-5 text-left shadow-[inset_0_0_0_1px_var(--line)]">
                  <p className="eyebrow mb-3">Key takeaways</p>
                  <ul className="space-y-2.5">
                    {t.keyTakeaways.map((k, i) => (
                      <li key={i} className="flex gap-2.5 text-support leading-relaxed">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                        {k}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* --------------------------- drive / gym mode --------------------------- */}
      {p.driveMode ? (
        <div className="fixed inset-0 z-[70] flex flex-col bg-[#05070c] text-white" role="dialog" aria-modal="true" aria-label="Drive and gym mode">
          {t.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={t.coverUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-3xl" />
          ) : null}
          <div className="relative flex items-center justify-between px-6 py-5">
            <span className="flex items-center gap-2 text-body font-semibold">
              <CarFront size={20} /> Drive &amp; gym mode
            </span>
            <button type="button" onClick={() => p.setDriveMode(false)} className="rounded-pill bg-white/10 px-5 py-3 text-body font-semibold hover:bg-white/20">
              Exit
            </button>
          </div>
          <div className="relative flex flex-1 flex-col items-center justify-center gap-8 px-6 text-center">
            <h2 className="line-clamp-2 max-w-4xl text-[clamp(2rem,6vw,4.5rem)] font-semibold leading-[1.05] tracking-tight">{t.title}</h2>
            <p className="text-xl text-white/70">{t.author}</p>
            <div className="[&_button]:text-white [&_button:hover]:bg-white/10">
              <Transport size="xl" />
            </div>
            <p className="tnum text-2xl text-white/80">
              {formatClock(p.time)} / {formatClock(p.duration)}
            </p>
          </div>
        </div>
      ) : null}

      {/* --------------------------- auto-pause check --------------------------- */}
      {p.autoPaused ? (
        <div className="fixed inset-0 z-[80] grid place-items-center bg-black/60 p-6" role="alertdialog" aria-modal="true" aria-labelledby="tempo-autopause">
          <div className="q-pop max-w-sm rounded-2xl bg-surface p-7 text-center shadow-xl ring-1 ring-[var(--line-strong)]">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-brand-soft text-brand">
              <Pause size={22} />
            </span>
            <h2 id="tempo-autopause" className="mt-4 text-title font-semibold">
              Still listening?
            </h2>
            <p className="mt-2 text-support leading-relaxed text-muted">
              Tempo pauses after {p.autoPauseMinutes} minutes without a touch, so only real listening counts towards your hours.
            </p>
            <Button className="mt-5" onClick={p.resumeFromAutoPause}>
              <Play size={14} /> I&rsquo;m here — keep playing
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
