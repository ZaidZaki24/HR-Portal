"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import { actAs } from "@/app/actions";
import { startTour } from "@/app/tour/actions";
import { PersonAvatar } from "@/components/people/person-avatar";
import { Button } from "@/components/ui/button";
import {
  askAlex,
  ALEX_ANSWER,
  ALEX_CARD,
  ALEX_MOVE,
  ALEX_STATE,
  namesOf,
  personOf,
  readTour,
  ROLE_LABELS,
  STEPS,
  tell,
  TOUR_EVENT,
  writeTour,
  type Beat,
  type TourState,
} from "@/lib/tour";
import { hush, readingTime, say, warmVoices } from "@/lib/tour-voice";
import { cn } from "@/lib/utils";

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Waits until `ready()` holds, or the time runs out, or the run is replaced. */
async function until(
  ready: () => boolean,
  live: () => boolean,
  within = 60000,
): Promise<void> {
  const end = performance.now() + within;
  while (live() && !ready() && performance.now() < end) await wait(150);
}

/** The shown element a beat points at (a hidden copy is passed over). */
function shownTarget(target: string): Element | null {
  for (const element of document.querySelectorAll(`[data-tour="${target}"]`)) {
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return element;
  }
  return null;
}

/** The element a beat points at, once the page has drawn it. */
async function found(
  target: string,
  live: () => boolean,
): Promise<Element | null> {
  let element: Element | null = null;
  await until(() => (element = shownTarget(target)) !== null, live, 8000);
  return element;
}

/** What the guide is doing now, said under the captions. */
type Doing =
  "moving" | "narrating" | "asking" | "answering" | "tap" | "done" | "paused";

const BUSY = new Set(["connecting", "thinking", "speaking"]);

/**
 * The guided walkthrough (A-117), over the live portal. A narrator explains
 * each step in plain words while a light moves to what each line is about;
 * the person's questions to Alex are spoken in a second voice and Alex
 * answers in its own. It signs in as each step's person (dev sign-in), opens the
 * page, and plays on by itself; the viewer can pause, go back or skip. The
 * changes themselves are only ever made by the viewer's tap on Alex's card.
 */
export function TourGuide({ personRef }: { personRef: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<TourState | null>(null);
  const [beat, setBeat] = useState(0);
  const [doing, setDoing] = useState<Doing>("moving");
  const [spot, setSpot] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [finished, setFinished] = useState(false);
  const [restarting, startRestarting] = useTransition();
  const entered = useRef<string | null>(null);
  const switching = useRef<string | null>(null);
  const run = useRef(0);
  const asked = useRef(new Set<string>());
  const stateRef = useRef<TourState | null>(null);
  const playingRef = useRef(true);
  // What Alex is doing, as its panel says (events), for the beats to wait on.
  const alex = useRef({
    answered: false,
    card: "none" as "none" | "ready" | "done",
    state: "idle",
    since: 0,
  });

  // The tab's progress, kept in session storage across pages.
  useEffect(() => {
    const sync = () => {
      const next = readTour();
      stateRef.current = next;
      setState(next);
      if (!next) {
        entered.current = null;
        setFinished(false);
      }
    };
    sync();
    window.addEventListener(TOUR_EVENT, sync);
    return () => window.removeEventListener(TOUR_EVENT, sync);
  }, []);

  useEffect(() => warmVoices(), []);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    const now = alex.current;
    const onAnswer = () => {
      now.answered = true;
    };
    const onState = (event: Event) => {
      const next = (event as CustomEvent<{ state?: string }>).detail?.state;
      if (next && next !== now.state) {
        now.state = next;
        now.since = performance.now();
      }
    };
    const onCard = (event: Event) => {
      const phase = (event as CustomEvent<{ phase?: string }>).detail?.phase;
      if (phase === "ready" || phase === "done") now.card = phase;
    };
    window.addEventListener(ALEX_ANSWER, onAnswer);
    window.addEventListener(ALEX_STATE, onState);
    window.addEventListener(ALEX_CARD, onCard);
    return () => {
      window.removeEventListener(ALEX_ANSWER, onAnswer);
      window.removeEventListener(ALEX_STATE, onState);
      window.removeEventListener(ALEX_CARD, onCard);
    };
  }, []);

  /** Alex has answered and finished speaking. */
  const alexDone = useCallback(() => {
    const now = alex.current;
    return (
      now.answered &&
      !BUSY.has(now.state) &&
      performance.now() - now.since > 700
    );
  }, []);

  const go = useCallback((to: number) => {
    const now = readTour();
    if (!now) return;
    run.current++;
    hush();
    setPlaying(true);
    if (to >= STEPS.length) {
      setFinished(true);
      setSpot(null);
      tell(ALEX_MOVE, { to: "close" });
      return;
    }
    entered.current = null;
    writeTour({ ...now, step: Math.max(0, to) });
  }, []);

  /** Say the beats of the step from this one on; then, if playing, move on. */
  const play = useCallback(
    async (stepIndex: number, from: number) => {
      const mine = ++run.current;
      const live = () => mine === run.current;
      const step = STEPS[stepIndex];
      const tour = stateRef.current;
      if (!step || !tour) return;
      const names = namesOf(tour);
      const speak = (text: string) =>
        stateRef.current?.sound
          ? say("narrator", text)
          : wait(readingTime(text));

      for (let index = from; index < step.beats.length; index++) {
        if (!live()) return;
        setBeat(index);
        const current: Beat = step.beats[index];
        const text = current.text(names);
        if (current.kind === "narrate") {
          if (current.target && current.target !== "alex") {
            // The page itself: Alex steps aside so it shows.
            tell(ALEX_MOVE, { to: "side" });
            const element = await found(current.target, live);
            if (!live()) return;
            if (element instanceof HTMLDetailsElement) element.open = true;
            element?.scrollIntoView({
              block: "center",
              behavior: reducedMotion() ? "auto" : "smooth",
            });
          }
          setSpot(current.target ?? null);
          setDoing("narrating");
          await speak(text);
        } else if (current.kind === "ask") {
          setSpot(null);
          const key = `${stepIndex}:${index}`;
          if (!asked.current.has(key)) {
            asked.current.add(key);
            Object.assign(alex.current, { answered: false, card: "none" });
            tell(ALEX_MOVE, { to: "focus" });
            await wait(900);
            if (!live()) return;
            setDoing("asking");
            if (stateRef.current?.sound) await say("person", text);
            else await wait(900);
            if (!live()) return;
            askAlex(text);
          }
          setDoing("answering");
          await until(alexDone, live, 45000);
          // A page it opened finishes opening before the narrator goes on.
          await wait(1200);
        } else {
          setDoing("answering");
          await until(
            () => alex.current.card !== "none" && alexDone(),
            live,
            45000,
          );
          if (!live()) return;
          if (alex.current.card === "none") continue; // no card came: go on
          setSpot("alex-card");
          setDoing("narrating");
          await speak(text);
          if (!live()) return;
          setDoing("tap");
          await until(() => alex.current.card === "done", live, 30 * 60000);
          setSpot(null);
        }
        if (!live()) return;
        await wait(350);
      }
      if (!live()) return;
      setDoing("done");
      if (!playingRef.current) return;
      await wait(1400);
      if (live() && playingRef.current) go(stepIndex + 1);
    },
    [alexDone, go],
  );

  // Entering a step: sign in as its person, open its page, then play it.
  useEffect(() => {
    if (!state || finished) return;
    const step = STEPS[state.step];
    if (!step) return;
    const key = `${state.step}`;
    if (entered.current === key) return;
    const wanted = personOf(state, step.as);
    if (!wanted) return;
    if (wanted !== personRef) {
      // Alex closes for the old person (the launcher sees the change).
      if (switching.current !== wanted) {
        switching.current = wanted;
        run.current++;
        hush();
        void actAs(wanted);
      }
      return;
    }
    switching.current = null;
    entered.current = key;
    const stepIndex = state.step;
    const path = step.path(state);
    void (async () => {
      const mine = ++run.current;
      setBeat(0);
      setSpot(null);
      setDoing("moving");
      tell(ALEX_MOVE, { to: "close" });
      if (window.location.pathname !== path) router.push(path);
      await wait(1100);
      if (mine === run.current) void play(stepIndex, 0);
    })();
  }, [state, personRef, finished, router, play]);

  if (!state) return null;
  const step = STEPS[state.step];
  if (!step) return null;
  const names = namesOf(state);
  const person = state.people.find((p) => p.key === step.as);

  function exit() {
    run.current++;
    hush();
    writeTour(null);
  }

  function pause() {
    run.current++;
    hush();
    setPlaying(false);
    setDoing("paused");
  }

  function resume() {
    setPlaying(true);
    playingRef.current = true;
    if (state) void play(state.step, beat);
  }

  function toggleSound() {
    if (!state) return;
    if (state.sound) hush();
    writeTour({ ...state, sound: !state.sound });
  }

  function again() {
    startRestarting(async () => {
      const result = await startTour(state?.sound ?? true);
      if (result.ok) {
        setFinished(false);
        entered.current = null;
        asked.current.clear();
        writeTour(result.state);
      }
    });
  }

  const shown = step.beats.slice(0, beat + 1);

  return (
    <div data-tour-root>
      {/* One light per element: a new target starts unlit until it is found. */}
      <Spotlight
        key={finished ? "none" : (spot ?? "none")}
        target={finished ? undefined : (spot ?? undefined)}
        pathname={pathname}
      />
      <aside
        aria-label="Guided tour"
        className="glass-strong tour-card fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.25rem)] z-[70] flex max-h-[min(34rem,calc(100dvh-7rem))] flex-col rounded-[14px] border md:inset-x-auto md:bottom-3 md:left-3 md:max-h-[calc(100dvh-1.5rem)] md:w-[19rem]"
      >
        <div className="flex items-center gap-2 px-4 pt-3">
          <span className="text-ink-3 text-xs font-bold tabular-nums">
            {finished ? "The end" : `${state.step + 1} of ${STEPS.length}`}
          </span>
          <span
            aria-hidden
            className="bg-surface-2 relative h-1 flex-1 overflow-hidden rounded-full"
          >
            <span
              className="bg-primary absolute inset-y-0 left-0 w-full origin-left rounded-full transition-transform duration-300 ease-[var(--ease-out)] motion-reduce:transition-none"
              style={{
                transform: `scaleX(${finished ? 1 : (state.step + 1) / STEPS.length})`,
              }}
            />
          </span>
          <IconButton
            label={state.sound ? "Turn narration off" : "Turn narration on"}
            onClick={toggleSound}
          >
            {state.sound ? <Volume2 /> : <VolumeX />}
          </IconButton>
          <IconButton label="End the tour" onClick={exit}>
            <X />
          </IconButton>
        </div>

        {finished ? (
          <div key="finished" className="tour-step px-4 pt-2 pb-4">
            <h2 className="text-base font-extrabold tracking-[-0.01em]">
              End of the tour
            </h2>
            <p className="text-ink-2 mt-1.5 text-sm leading-relaxed">
              Goals linked from the company to every person, a goal sent and
              agreed by voice, and every change made by a person&apos;s tap.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" onClick={again} disabled={restarting}>
                <RotateCcw aria-hidden />
                {restarting ? "Resetting" : "Watch again"}
              </Button>
              <Button onClick={exit}>
                <Check aria-hidden />
                Explore on my own
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="px-4 pt-3">
              {person ? (
                <p className="flex items-center gap-2.5">
                  <PersonAvatar name={person.display_name} size="sm" />
                  <span className="min-w-0 text-xs leading-tight">
                    <span className="block font-bold" dir="auto">
                      {person.display_name}
                    </span>
                    <span className="text-ink-3">
                      Seen as the {ROLE_LABELS[step.as]}
                    </span>
                  </span>
                </p>
              ) : null}
              <h2 className="mt-3 text-base leading-snug font-extrabold tracking-[-0.01em] text-balance">
                {step.title(names)}
              </h2>
            </div>

            {/* The captions: each line appears as it is said; the one being
                said now stands out. */}
            <ol
              key={state.step}
              aria-live="polite"
              className="mt-2 flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 pb-1"
            >
              {doing === "moving" ? (
                <li className="text-ink-3 text-sm">Opening the page…</li>
              ) : (
                shown.map((line, index) => (
                  <Caption
                    key={index}
                    beat={line}
                    text={line.text(names)}
                    now={index === beat && doing !== "done"}
                    speaking={
                      index === beat &&
                      (doing === "narrating" || doing === "asking")
                    }
                  />
                ))
              )}
            </ol>

            <p
              role="status"
              className="text-ink-2 min-h-5 px-4 pt-1.5 text-xs font-semibold"
            >
              {statusText(doing, step.beats[beat])}
            </p>

            <div className="flex items-center gap-1.5 px-3 pt-2 pb-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => go(state.step - 1)}
                disabled={state.step === 0}
              >
                <ArrowLeft aria-hidden />
                Back
              </Button>
              <IconButton
                label={playing ? "Pause the tour" : "Play the tour"}
                onClick={playing ? pause : resume}
                className="ml-auto"
              >
                {playing ? <Pause /> : <Play />}
              </IconButton>
              <Button
                size="sm"
                onClick={() => go(state.step + 1)}
                className="active:scale-[0.98]"
              >
                {state.step === STEPS.length - 1 ? "Finish" : "Next"}
                <ArrowRight aria-hidden />
              </Button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "text-ink-2 hover:text-foreground hover:bg-surface-2 focus-visible:ring-ring/50 flex size-9 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-3 active:scale-[0.96] [&_svg]:size-4",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Caption({
  beat,
  text,
  now,
  speaking,
}: {
  beat: Beat;
  text: string;
  now: boolean;
  speaking: boolean;
}) {
  if (beat.kind === "ask") {
    return (
      <li className="tour-step bg-surface-2/70 rounded-xl border px-3 py-2">
        <p className="text-ink-3 flex items-center gap-1.5 text-[11px] font-bold">
          <Mic aria-hidden className="size-3.5" />
          They ask Alex
          {speaking ? <SpeakingBars /> : null}
        </p>
        <p className="mt-0.5 text-sm font-semibold" dir="auto">
          &ldquo;{text}&rdquo;
        </p>
      </li>
    );
  }
  return (
    <li
      className={cn(
        "tour-step border-l-2 pl-3 text-sm leading-relaxed text-pretty transition-colors duration-200",
        now
          ? "border-primary text-foreground font-medium"
          : "text-ink-3 border-transparent",
      )}
    >
      {text}
      {speaking ? <SpeakingBars /> : null}
    </li>
  );
}

function statusText(doing: Doing, beat: Beat | undefined): string {
  switch (doing) {
    case "answering":
      return "Alex is answering…";
    case "tap":
      return beat?.kind === "card"
        ? "Your turn: tap the button on Alex's card."
        : "";
    case "paused":
      return "Paused. Press play to carry on.";
    default:
      return "";
  }
}

/** Three bars while words are said; still under reduced motion. */
function SpeakingBars() {
  return (
    <span
      aria-hidden
      className="tour-bars ml-1.5 inline-flex h-3 items-end gap-[2px] align-middle"
    >
      <span />
      <span />
      <span />
    </span>
  );
}

/**
 * A light on the part of the page a line is about: the rest dims a little.
 * It never takes a click; the page underneath stays usable.
 */
function Spotlight({
  target,
  pathname,
}: {
  target: string | undefined;
  pathname: string;
}) {
  const ring = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!target) return;
    let frame = 0;
    let missing = 0;
    const follow = () => {
      const box = shownTarget(target)?.getBoundingClientRect();
      if (box && box.width > 0 && ring.current) {
        missing = 0;
        const pad = 8;
        const top = Math.max(box.top - pad, 4);
        const bottom = Math.min(box.bottom + pad, window.innerHeight - 4);
        const style = ring.current.style;
        style.transform = `translate(${box.left - pad}px, ${top}px)`;
        style.width = `${box.width + pad * 2}px`;
        style.height = `${Math.max(bottom - top, 24)}px`;
        setShown(true);
      } else if (++missing > 30) {
        setShown(false);
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [target, pathname]);

  return (
    <div
      ref={ring}
      aria-hidden
      data-on={shown && target ? "true" : "false"}
      className="tour-spotlight pointer-events-none fixed top-0 left-0 z-[65]"
    />
  );
}
