"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

import { useReducedMotion } from "@/lib/use-reduced-motion";
import { cn } from "@/lib/utils";

/** What the voice assistant is doing, shown by its character. */
export type AvatarState =
  "idle" | "connecting" | "listening" | "thinking" | "speaking" | "off";

export type Character = "beret" | "buddy";

export const CHARACTERS: { id: Character; label: string; src: string }[] = [
  { id: "beret", label: "Alex", src: "/voice/beret.png" },
  { id: "buddy", label: "Specs", src: "/voice/buddy.png" },
];

/** Docked size in pixels; on the stage it is scaled to the stage's spot. */
const SIZE = 112;
const MARGIN = 24;

/** Where it can be: home, the middle of the stage, or perched on a link. */
export type BuddyPlace = "dock" | { stage: DOMRect } | { perch: DOMRect };

export type BuddyHandle = {
  /** Fly there on a spring along an arc; resolves on landing. */
  flyTo: (place: BuddyPlace) => Promise<void>;
  /** A jubilant hello: hops, squash and a happy wiggle. */
  greet: () => Promise<void>;
  /** A quick "here!" bounce where it stands. */
  pulse: () => Promise<void>;
  /** Take the keyboard focus (it is the way back in once closed). */
  focus: () => void;
};

type Spot = { x: number; y: number; s: number };

function reduced() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A damped spring as a CSS linear() easing: a small overshoot that settles,
 * which reads as weight instead of a mechanical slide.
 */
let springCache: string | null = null;
function spring(): string {
  if (springCache) return springCache;
  if (!CSS.supports("animation-timing-function", "linear(0, 1)")) {
    springCache = "cubic-bezier(0.34, 1.3, 0.5, 1)";
    return springCache;
  }
  const zeta = 0.6;
  const omega = 11;
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  const points: string[] = [];
  const steps = 56;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const v =
      1 -
      Math.exp(-zeta * omega * t) *
        (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
    points.push((i === steps ? 1 : v).toFixed(4));
  }
  springCache = `linear(${points.join(", ")})`;
  return springCache;
}

/** Home: bottom right, above the phone tab bar. */
function dockSpot(): Spot {
  const phone = window.innerWidth < 768;
  const bottom = phone ? 72 + 12 : MARGIN;
  const right = phone ? 12 : MARGIN;
  return {
    x: window.innerWidth - right - SIZE,
    y: window.innerHeight - bottom - SIZE,
    s: 1,
  };
}

function spotFor(place: BuddyPlace): Spot {
  if (place === "dock") return dockSpot();
  if ("stage" in place) {
    const box = place.stage;
    return {
      x: box.left + box.width / 2 - SIZE / 2,
      y: box.top + box.height / 2 - SIZE / 2,
      s: box.height / SIZE,
    };
  }
  // Perch at the link's right end, so its label stays readable.
  const box = place.perch;
  const s = Math.max(0.5, Math.min(0.8, (box.height * 1.6) / SIZE));
  return {
    x: box.right - (SIZE * s) / 2 - SIZE / 2 - 4,
    y: box.top + box.height / 2 - SIZE / 2,
    s,
  };
}

const translate = (p: Spot) => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`;

/** Where the element is right now, even partway through a flight. */
function current(el: HTMLElement): Spot {
  const style = getComputedStyle(el);
  const [x = "0", y = "0"] = (
    style.translate === "none" ? "0px 0px" : style.translate
  ).split(" ");
  return {
    x: parseFloat(x),
    y: parseFloat(y),
    s: style.scale === "none" ? 1 : parseFloat(style.scale),
  };
}

/**
 * The voice assistant's character: one fixed element that is both the way in
 * (bottom right, every screen) and the agent itself. It flies onto the stage
 * on a spring, hops onto whatever it opens, then flies home. Its body bobs and
 * squashes with the loudness of whoever is speaking, sways while thinking,
 * breathes while idle, and the beret one blinks. Each layer owns one job and
 * only transform and opacity move, so it stays on the compositor; a new
 * flight starts from wherever the last one had got to. Under reduced motion
 * it simply moves, without flying or hopping.
 */
export const VoiceBuddy = forwardRef<
  BuddyHandle,
  {
    character: Character;
    state: AvatarState;
    level?: () => number;
    open: boolean;
    /** Where it should be after a window resize. */
    home: () => BuddyPlace;
    onClick: () => void;
  }
>(function VoiceBuddy({ character, state, level, open, home, onClick }, ref) {
  const outer = useRef<HTMLButtonElement>(null);
  const flight = useRef<HTMLSpanElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  const live = useRef<HTMLSpanElement>(null);
  const glow = useRef<HTMLSpanElement>(null);
  const blink = useRef<HTMLImageElement>(null);
  const levelRef = useRef(level);
  const homeRef = useRef(home);
  const calm = useReducedMotion();
  const flightId = useRef(0);
  useEffect(() => {
    levelRef.current = level;
    homeRef.current = home;
  }, [level, home]);

  // Start docked, and follow the window when it resizes.
  useEffect(() => {
    const settle = () => {
      const el = outer.current;
      if (!el) return;
      const spot = spotFor(homeRef.current());
      el.getAnimations().forEach((a) => a.cancel());
      el.style.translate = translate(spot);
      el.style.scale = String(spot.s);
      el.style.opacity = "1";
    };
    settle();
    window.addEventListener("resize", settle);
    return () => window.removeEventListener("resize", settle);
  }, []);

  useImperativeHandle(ref, () => ({
    async flyTo(where) {
      const el = outer.current;
      const arc = flight.current;
      if (!el || !arc) return;
      const from = current(el);
      const to = spotFor(where);
      // Stop what is running; the element is already where it was caught.
      el.getAnimations().forEach((a) => a.cancel());
      arc.getAnimations().forEach((a) => a.cancel());
      const mine = ++flightId.current;
      const land = () => {
        el.style.translate = translate(to);
        el.style.scale = String(to.s);
      };
      if (reduced()) {
        // No travel, but not a teleport either: a short fade into place.
        land();
        const fade = el.animate([{ opacity: 0.2 }, { opacity: 1 }], {
          duration: 160,
          easing: "ease-out",
        });
        await fade.finished.catch(() => undefined);
        return;
      }

      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      if (distance < 4 && Math.abs(to.s - from.s) < 0.02) {
        land();
        return;
      }
      // Anticipation: a quick crouch where it stands before it sets off, so
      // the leap has weight. Short hops (a perch, a nudge) skip it.
      if (distance > 160 && body.current) {
        const crouch = body.current.animate(
          [
            { transform: "scale(1, 1)" },
            { transform: "translateY(2%) scale(1.07, 0.88)" },
          ],
          { duration: 90, easing: "ease-out", fill: "forwards" },
        );
        await crouch.finished.catch(() => undefined);
        crouch.cancel();
        if (mine !== flightId.current) return; // a newer flight took over
      }
      land();
      // Hero-sized moves take 560 to 900 ms; a longer way takes a little longer.
      const duration = Math.round(Math.min(900, 560 + distance * 0.3));
      const move = el.animate(
        [
          { translate: translate(from), scale: String(from.s) },
          { translate: translate(to), scale: String(to.s) },
        ],
        { duration, easing: spring() },
      );
      // The arc and the lean ride on their own layer: up and over, then down.
      // Up and over, but never off the top of the screen (it is bigger mid-flight).
      const biggest = Math.max(from.s, to.s);
      const headroom = Math.min(from.y, to.y) - ((biggest - 1) * SIZE) / 2 - 16;
      const lift = Math.max(0, Math.min(120, distance * 0.2, headroom));
      const lean = Math.max(-10, Math.min(10, (to.x - from.x) / 50));
      arc.animate(
        [
          { transform: "translateY(0) rotate(0deg)" },
          {
            transform: `translateY(${-lift}px) rotate(${lean}deg)`,
            offset: 0.42,
          },
          { transform: "translateY(0) rotate(0deg)" },
        ],
        { duration: duration * 0.8, easing: "cubic-bezier(.45,.05,.55,.95)" },
      );
      await move.finished.catch(() => undefined);
    },
    async greet() {
      const el = body.current;
      if (!el || reduced()) return;
      const hop = el.animate(
        [
          { transform: "translateY(0) scale(1, 1)" },
          { transform: "translateY(0) scale(1.08, 0.9)", offset: 0.12 },
          {
            transform: "translateY(-22%) scale(0.95, 1.07) rotate(-5deg)",
            offset: 0.32,
          },
          { transform: "translateY(0) scale(1.1, 0.9)", offset: 0.5 },
          {
            transform: "translateY(-12%) scale(0.97, 1.04) rotate(4deg)",
            offset: 0.66,
          },
          { transform: "translateY(0) scale(1.04, 0.96)", offset: 0.8 },
          { transform: "translateY(0) scale(1, 1) rotate(0deg)" },
        ],
        { duration: 1100, easing: "cubic-bezier(.37,0,.63,1)" },
      );
      await hop.finished.catch(() => undefined);
    },
    async pulse() {
      const el = body.current;
      if (!el || reduced()) return;
      const bounce = el.animate(
        [
          { transform: "scale(1, 1)" },
          { transform: "translateY(-14%) scale(0.95, 1.06)", offset: 0.35 },
          { transform: "scale(1.08, 0.92)", offset: 0.7 },
          { transform: "scale(1, 1)" },
        ],
        { duration: 460, easing: "ease-out" },
      );
      await bounce.finished.catch(() => undefined);
    },
    focus() {
      outer.current?.focus({ preventScroll: true });
    },
  }));

  // The beret one blinks at random, now and then twice.
  useEffect(() => {
    if (character !== "beret" || calm) return;
    let timer: ReturnType<typeof setTimeout>;
    const shut = (ms: number) =>
      new Promise<void>((done) => {
        if (blink.current) blink.current.style.opacity = "1";
        setTimeout(() => {
          if (blink.current) blink.current.style.opacity = "0";
          done();
        }, ms);
      });
    const next = () => {
      timer = setTimeout(
        async () => {
          await shut(130);
          if (Math.random() < 0.22) {
            await new Promise((done) => setTimeout(done, 150));
            await shut(110);
          }
          next();
        },
        2200 + Math.random() * 3400,
      );
    };
    next();
    return () => clearTimeout(timer);
  }, [character, calm]);

  // Alive: driven each frame by the voice's loudness, never by re-render.
  useEffect(() => {
    if (calm) return;
    let frame = 0;
    let smooth = 0;
    const tick = (now: number) => {
      let target = 0;
      let sway = 0;
      if (state === "speaking" || state === "listening") {
        target = Math.min(1, (levelRef.current?.() ?? 0) * 2.2);
        if (state === "listening") sway = Math.sin(now / 650) * 1.6;
      } else if (state === "thinking" || state === "connecting") {
        target = 0.16 + 0.1 * Math.sin(now / 260);
        sway = Math.sin(now / 420) * 3;
      } else {
        target = 0.06 + 0.05 * Math.sin(now / 900);
      }
      smooth += (target - smooth) * 0.18;
      if (live.current) {
        live.current.style.transform = `translateY(${(-smooth * 10).toFixed(2)}%) rotate(${sway.toFixed(2)}deg) scale(${(1 + smooth * 0.05).toFixed(3)}, ${(1 + smooth * 0.08).toFixed(3)})`;
      }
      if (glow.current) {
        glow.current.style.opacity = String(0.3 + smooth * 0.7);
        glow.current.style.transform = `scale(${(0.85 + smooth * 0.4).toFixed(3)})`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state, calm]);

  const src = CHARACTERS.find((c) => c.id === character)?.src;

  return (
    <button
      ref={outer}
      type="button"
      data-tour="alex"
      onClick={onClick}
      aria-label={open ? "Voice assistant character" : "Talk to the portal"}
      aria-expanded={open}
      title={open ? undefined : "Talk to Alex (Ctrl+Shift+Space)"}
      className="voice-buddy group focus-visible:ring-ring/50 fixed top-0 left-0 z-[47] rounded-full will-change-[translate,scale] outline-none focus-visible:ring-4"
      style={{ width: SIZE, height: SIZE, opacity: 0 }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-[3%] left-[14%] h-[8%] w-[72%] rounded-[50%] bg-black/50 blur-md"
      />
      <span
        ref={glow}
        aria-hidden
        className="pointer-events-none absolute -inset-1/4 rounded-full will-change-transform"
        style={{
          background:
            "radial-gradient(closest-side, rgb(236 72 180 / 0.45), rgb(126 14 142 / 0.18) 60%, transparent)",
        }}
      />
      <span
        ref={flight}
        className="relative block size-full will-change-transform"
      >
        <span
          ref={body}
          className="block size-full origin-bottom transition-transform duration-300 ease-out group-hover:scale-105"
        >
          <span
            ref={live}
            className="relative block size-full origin-bottom will-change-transform"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={src}
              src={src}
              alt=""
              draggable={false}
              className={cn(
                "block size-full drop-shadow-[0_14px_18px_rgb(0_0_0/0.35)] select-none",
                state === "off" && "opacity-60 grayscale",
              )}
            />
            {character === "beret" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                ref={blink}
                src="/voice/beret-blink.png"
                alt=""
                draggable={false}
                className="pointer-events-none absolute inset-0 size-full opacity-0 select-none"
              />
            ) : null}
          </span>
        </span>
      </span>
    </button>
  );
});
