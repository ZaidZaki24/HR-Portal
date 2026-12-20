"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { DotField } from "./DotField";
import { Wordmark } from "./Wordmark";

/* ==================================================================== *
 * Landing motion.
 *
 * Three pieces, all of them small and all of them optional: if the
 * script never runs, the page is still complete and readable — the
 * reveal styles only arm themselves once the observer is confirmed
 * running, and the curtain only exists once mounted.
 *
 * No animation library. Everything is CSS keyframes plus one
 * IntersectionObserver, which keeps the marketing page off the critical
 * path of a product employees open every day.
 * ==================================================================== */

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ------------------------------------------------------------------ *
 * Intro timing. These three numbers are the single source of truth for
 * the opening, and `--intro-end` in globals.css is derived from them —
 * the hero's own entrance delays hang off that variable, so the content
 * starts moving as the curtain clears rather than behind it. Change a
 * number here and you must change `--intro-end` to match.
 *
 *   COUNT  the counter climbing 0 → 100
 *   HOLD   sitting at 100, so the reader registers that it finished
 *   LIFT   the curtain travelling up and off (matches curtain-lift)
 * ------------------------------------------------------------------ */
const COUNT = 2600;
const HOLD = 700;
const LIFT = 900;

/**
 * The branded curtain. Counts to 100, holds, lifts, and removes itself.
 * Plays on every load — it is the front door, not a one-time greeting.
 * Skipped outright when reduced motion is requested, because a curtain
 * that cannot animate is just a blank screen in the way.
 */
export function Curtain() {
  const [gone, setGone] = useState(true);
  const [pct, setPct] = useState(0);

  useEffect(() => {
    if (prefersReducedMotion()) return;

    setGone(false);
    document.documentElement.style.overflow = "hidden";

    const started = Date.now();
    let raf = 0;
    const tick = () => {
      const t = Math.min(1, (Date.now() - started) / COUNT);
      // Ease out, so the counter decelerates into 100 rather than snapping.
      setPct(Math.round((1 - Math.pow(1 - t, 3)) * 100));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    // Scrolling is released the moment the curtain starts moving, not when
    // it finishes, so a fast reader is never held at the top.
    const unlock = window.setTimeout(() => {
      document.documentElement.style.overflow = "";
    }, COUNT + HOLD);

    const done = window.setTimeout(() => setGone(true), COUNT + HOLD + LIFT + 60);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(unlock);
      window.clearTimeout(done);
      document.documentElement.style.overflow = "";
    };
  }, []);

  if (gone) return null;

  const delay = `${(COUNT + HOLD) / 1000}s`;

  return (
    <div className="curtain" style={{ ["--curtain-delay" as string]: delay }} aria-hidden>
      {/* The field turns behind the wordmark and is sized to the shorter
          viewport axis, so it stays a circle rather than an ellipse. */}
      <DotField className="pointer-events-none absolute left-1/2 top-1/2 h-[96vmin] w-[96vmin] -translate-x-1/2 -translate-y-1/2" />

      <div
        className="curtain-mark relative text-center"
        style={{ ["--curtain-delay" as string]: delay }}
      >
        {/* Ink, dots and ground all come from the curtain's own token trio,
            so the opening is correct in either theme rather than fixed to
            one. 5.49:1 on light, 7.46:1 on dark. */}
        <Wordmark
          className="text-[clamp(2.6rem,9.5vw,6rem)] text-curtain-ink"
        />
        <p className="data mt-6 text-support tracking-[0.42em] text-curtain-ink/50">{pct}%</p>
      </div>
    </div>
  );
}

/**
 * Arms `[data-reveal]` elements and reveals them as they enter. The
 * `reveal-ready` class is what hides them in the first place, so it is
 * only ever added when this effect actually runs.
 */
export function RevealProvider({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;

    const targets = Array.from(el.querySelectorAll<HTMLElement>("[data-reveal]"));
    if (!targets.length) return;

    if (prefersReducedMotion()) {
      targets.forEach((t) => t.classList.add("is-in"));
      return;
    }

    el.classList.add("reveal-ready");

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-in");
          io.unobserve(entry.target); // reveal once, never re-hide on scroll back
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.12 },
    );

    targets.forEach((t) => io.observe(t));
    return () => io.disconnect();
  }, []);

  return <div ref={root}>{children}</div>;
}

/** A figure that counts up the first time it is seen. */
export function CountUp({
  to,
  suffix,
  className,
  duration = 1400,
}: {
  to: number;
  suffix?: string;
  className?: string;
  duration?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState(to);

  useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;

    setValue(0);
    let raf = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        const started = Date.now();
        const tick = () => {
          const t = Math.min(1, (Date.now() - started) / duration);
          setValue(Math.round((1 - Math.pow(1 - t, 3)) * to));
          if (t < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to, duration]);

  return (
    <span ref={ref} className={className}>
      {/* The true figure stays in the accessibility tree; the animated one
          is decorative, so a screen reader is never read a running total. */}
      <span aria-hidden>{value}</span>
      <span className="sr-only">{to}</span>
      {suffix}
    </span>
  );
}

/**
 * A seamless horizontal band. Children are rendered twice and the track
 * translates by half its width, so the loop is continuous for any content.
 */
export function Marquee({
  children,
  duration = 38,
  className,
  reverse,
}: {
  children: React.ReactNode;
  duration?: number;
  className?: string;
  reverse?: boolean;
}) {
  return (
    <div className={clsx("marquee-hover overflow-hidden", className)} aria-hidden>
      <div
        className="marquee"
        style={{
          ["--dur" as string]: `${duration}s`,
          animationDirection: reverse ? "reverse" : undefined,
        }}
      >
        <div className="flex shrink-0">{children}</div>
        <div className="flex shrink-0">{children}</div>
      </div>
    </div>
  );
}
