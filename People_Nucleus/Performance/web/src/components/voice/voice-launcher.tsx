"use client";

import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { ALEX_MOVE, tourActive } from "@/lib/tour";
import { startEars, type Ears } from "@/lib/voice/ears";
import {
  initial,
  next,
  type ListenEvent,
  type ListenState,
} from "@/lib/voice/listening";

import {
  VoiceBuddy,
  type AvatarState,
  type BuddyHandle,
  type BuddyPlace,
  type Character,
} from "./voice-buddy";

// The conversation and the ElevenLabs SDK load only when someone opens it.
const VoicePanel = dynamic(
  () => import("./voice-panel").then((module) => module.VoicePanel),
  { ssr: false, loading: () => null },
);

export type VoiceMode = "closed" | "focus" | "side";

const CHARACTER_KEY = "voice-character";
const CHARACTER_EVENT = "voice-character-change";

function readCharacter(): Character {
  try {
    return window.localStorage.getItem(CHARACTER_KEY) === "buddy"
      ? "buddy"
      : "beret";
  } catch {
    return "beret"; // Storage blocked: the default.
  }
}

function subscribeCharacter(notify: () => void) {
  window.addEventListener(CHARACTER_EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(CHARACTER_EVENT, notify);
    window.removeEventListener("storage", notify);
  };
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const nextFrame = () =>
  new Promise((done) => requestAnimationFrame(() => done(null)));

/** The nav link (side nav or tab bar) that opens this page, if one shows. */
function linkFor(path: string): HTMLElement | null {
  const pathname = new URL(path, window.location.origin).pathname;
  const links = Array.from(
    document.querySelectorAll<HTMLAnchorElement>("a[href]"),
  ).filter((link) => {
    if (link.closest("[data-voice]")) return false;
    const href = new URL(link.href, window.location.origin).pathname;
    if (href !== pathname && !(pathname.startsWith(href) && href !== "/"))
      return false;
    const box = link.getBoundingClientRect();
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.bottom > 0 &&
      box.top < window.innerHeight
    );
  });
  // The closest match wins: /kpis/new before /kpis.
  links.sort(
    (a, b) => new URL(b.href).pathname.length - new URL(a.href).pathname.length,
  );
  return links[0] ?? null;
}

/**
 * While the stage is up, the rest of the page is inert: nothing behind it
 * can be clicked, focused or read out, so only the agent is talking to you.
 */
function setPageInert(root: HTMLElement | null, inert: boolean) {
  let node: HTMLElement | null = root;
  while (node && node !== document.body) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const sibling of Array.from(parent.children)) {
      // The walkthrough's guide stays usable over the stage (A-117).
      if (sibling instanceof HTMLElement && "tourRoot" in sibling.dataset)
        continue;
      if (sibling !== node && sibling instanceof HTMLElement) {
        if (inert) {
          if (!sibling.inert) {
            sibling.inert = true;
            sibling.dataset.voiceInert = "";
          }
        } else if ("voiceInert" in sibling.dataset) {
          sibling.inert = false;
          delete sibling.dataset.voiceInert;
        }
      }
    }
    node = parent;
  }
}

/**
 * The voice assistant (A-86): its character, Alex, waits bottom right on
 * every screen (or Ctrl+Shift+Space). Two modes once opened:
 * - focus: the page blurs away and goes inert; Alex flies to the middle of
 *   the stage, greets you and listens. Only the conversation is there.
 * - side: when it acts, the stage dissolves, Alex hops onto the link it opens
 *   and flies home, and a small card beside it shows what it did, so the
 *   action happens in plain view on the real page.
 * Tapping Alex or "talk" brings the stage back; Esc or "show the page" sends
 * it to the side; End closes it. It speaks for nobody but the signed-in
 * person, and only opens pages and forms.
 *
 * When it listens (A-92, A-94, A-328), decided here because the launcher is
 * on every screen: with speech set up, the stage opens with a spoken greeting
 * on every page load (A-98); listening starts only on Tap to talk (there is
 * no wake word) and stops on Stop or 3 seconds without speech
 * (`lib/voice/listening.ts`). The microphone opens on the first tap
 * (`lib/voice/ears.ts`), closes when the tab is hidden, and never opens while
 * the CPO's switch is off.
 */
export function VoiceLauncher({
  enabled,
  speech,
  personRef,
}: {
  enabled: boolean;
  speech: boolean;
  /** Who is signed in: a conversation is theirs alone. */
  personRef: string;
}) {
  const [mode, setMode] = useState<VoiceMode>("closed");
  const [session, setSession] = useState(0);
  const [listen, dispatch] = useReducer(next, undefined, (): ListenState =>
    next(initial(), { type: "switched", on: enabled }),
  );
  const [ears, setEars] = useState<Ears | null>(null);
  // Opened quietly (a reconnect or the walkthrough): no greeting.
  const [quiet, setQuiet] = useState(false);
  const earsStarting = useRef<Promise<Ears | null> | null>(null);
  const greetedOnce = useRef(false);
  const ready = enabled && speech;
  const [avatar, setAvatar] = useState<{
    state: AvatarState;
    level?: () => number;
  }>({ state: "idle" });
  const buddy = useRef<BuddyHandle>(null);
  const spot = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const modeRef = useRef<VoiceMode>("closed");
  const acting = useRef(false);
  const router = useRouter();
  const params = useSearchParams();
  const year = Number(params.get("year")) || undefined;

  const character = useSyncExternalStore(
    subscribeCharacter,
    readCharacter,
    () => "beret" as Character,
  );
  const chooseCharacter = useCallback((next: Character) => {
    try {
      window.localStorage.setItem(CHARACTER_KEY, next);
    } catch {
      // Not remembered; it still changes now.
    }
    window.dispatchEvent(new Event(CHARACTER_EVENT));
    void buddy.current?.pulse();
  }, []);

  const place = useCallback((): BuddyPlace => {
    if (modeRef.current === "focus" && spot.current) {
      return { stage: spot.current.getBoundingClientRect() };
    }
    return "dock";
  }, []);

  const changeMode = useCallback((next: VoiceMode) => {
    modeRef.current = next;
    setMode(next);
    setPageInert(root.current, next === "focus");
  }, []);

  const toFocus = useCallback(
    async (hello: boolean) => {
      if (acting.current) return;
      changeMode("focus");
      await nextFrame();
      if (modeRef.current !== "focus") return;
      await buddy.current?.flyTo(place());
      if (hello && modeRef.current === "focus") await buddy.current?.greet();
    },
    [changeMode, place],
  );

  const toSide = useCallback(async () => {
    changeMode("side");
    await buddy.current?.flyTo("dock");
  }, [changeMode]);

  const open = useCallback(
    (quietly = false) => {
      setQuiet(quietly);
      setSession((n) => n + 1);
      void toFocus(!quietly);
    },
    [toFocus],
  );

  const close = useCallback(() => {
    // Was the keyboard in the conversation? Then it comes back to Alex, the
    // button that opened it, instead of being dropped on the page.
    const inside = root.current?.contains(document.activeElement) ?? false;
    changeMode("closed");
    setAvatar({ state: "idle" });
    if (inside) buddy.current?.focus();
    void buddy.current?.flyTo("dock");
  }, [changeMode]);

  // Never leave the page inert behind, whatever happens.
  useEffect(() => () => setPageInert(root.current, false), []);

  const listenRef = useRef(listen);
  useEffect(() => {
    listenRef.current = listen;
  }, [listen]);
  const onListen = useCallback((event: ListenEvent) => dispatch(event), []);

  // A call that ended by itself (A-110): a fresh session and call when the
  // person next talks: no greeting, straight to listening.
  const reconnect = useCallback(() => {
    setQuiet(true);
    setSession((n) => n + 1);
  }, []);

  /** The ears, started on the first tap and kept while the tab is on screen. */
  const ensureEars = useCallback(async (): Promise<Ears | null> => {
    if (!ready) return null;
    earsStarting.current ??= startEars({
      onSpeech: (at) => dispatch({ type: "speech", at }),
    })
      .then((started) => {
        setEars(started);
        // From now on speech can be told from silence: the 3 seconds
        // count from here, not from a tap made while the ears loaded.
        dispatch({ type: "speech", at: performance.now() });
        return started;
      })
      .catch(() => {
        earsStarting.current = null;
        return null; // Microphone refused: typing still works.
      });
    return earsStarting.current;
  }, [ready]);

  // Hidden tab: nothing is heard; the ears close, and open again on the
  // next tap.
  useEffect(() => {
    function onVisibility() {
      if (document.hidden) {
        dispatch({ type: "hidden" });
        const running = earsStarting.current;
        earsStarting.current = null;
        setEars(null);
        void running?.then((started) => started?.stop());
      } else {
        dispatch({ type: "visible" });
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => () => void ears?.stop(), [ears]);

  // The 4-second clock, while listening, and only while the speech detector
  // runs: without it nothing could tell speech from silence, and the person
  // would be cut off mid-sentence. Then Stop (and ElevenLabs' own end of
  // turn) still end it.
  useEffect(() => {
    if (listen.mode !== "listening" || !ears) return;
    const timer = setInterval(
      () => dispatch({ type: "tick", at: performance.now() }),
      250,
    );
    return () => clearInterval(timer);
  }, [listen.mode, ears]);

  // The CPO's switch, as the server says now.
  useEffect(() => {
    dispatch({ type: "switched", on: enabled });
  }, [enabled]);

  // A conversation speaks for one person. Acting as someone else (dev
  // sign-in) ends it; the next one opens for them.
  const speaksFor = useRef(personRef);
  useEffect(() => {
    if (speaksFor.current === personRef) return;
    speaksFor.current = personRef;
    if (modeRef.current !== "closed") close();
  }, [personRef, close]);

  // The walkthrough moves Alex (A-117): opened quietly (no greeting), to
  // the side, or away.
  useEffect(() => {
    function onMove(event: Event) {
      const to = (event as CustomEvent<{ to?: string }>).detail?.to;
      if (to === "close") {
        if (modeRef.current !== "closed") close();
      } else if (to === "side") {
        if (modeRef.current === "focus") void toSide();
      } else if (to === "focus") {
        void (async () => {
          // Still flying to a page it opened: let it land first, or the
          // stage would refuse to open mid-flight.
          for (let tries = 0; tries < 40 && acting.current; tries++) {
            await wait(100);
          }
          if (modeRef.current === "closed") open(true);
          else if (modeRef.current === "side") void toFocus(false);
        })();
      }
    }
    window.addEventListener(ALEX_MOVE, onMove);
    return () => window.removeEventListener(ALEX_MOVE, onMove);
  }, [open, close, toSide, toFocus]);

  // Every page load, with speech set up: the stage and a spoken hello (A-98).
  // Moving between screens keeps the launcher, so it greets once per load.
  // During the walkthrough the guide decides when Alex comes up.
  useEffect(() => {
    if (!ready || greetedOnce.current) return;
    if (tourActive()) {
      greetedOnce.current = true;
      return;
    }
    // After the first paint, so the stage rises over the portal it opens on.
    const frame = requestAnimationFrame(() => {
      greetedOnce.current = true;
      open();
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, open]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey && event.shiftKey && event.code === "Space") {
        event.preventDefault();
        if (modeRef.current === "closed") open();
        else close();
      } else if (event.key === "Escape" && modeRef.current === "focus") {
        if (event.defaultPrevented) return;
        event.preventDefault();
        void toSide();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, close, toSide]);

  // Time to act: the stage dissolves, Alex hops onto the link it opens, the
  // page changes under it, then it flies home. Resolves when it has landed.
  const act = useCallback(
    async (path: string) => {
      if (acting.current) {
        router.push(path);
        return;
      }
      acting.current = true;
      changeMode("side");
      try {
        await wait(180); // let the stage start to fade first
        const link = linkFor(path);
        if (link) {
          await buddy.current?.flyTo({ perch: link.getBoundingClientRect() });
          await buddy.current?.pulse();
        }
        router.push(path);
        // The page transition captures the screen; fly once it has played.
        await wait(420);
        await buddy.current?.flyTo("dock");
      } finally {
        acting.current = false;
      }
    },
    [changeMode, router],
  );

  const onState = useCallback(
    (state: AvatarState, level?: () => number) => setAvatar({ state, level }),
    [],
  );

  return (
    <div ref={root} data-voice className="voice-root">
      {/* The stage: the page blurred away, a spotlight, and the spot Alex
          flies to. The conversation itself is drawn by the panel. */}
      <div
        aria-hidden
        data-on={mode === "focus" ? "true" : "false"}
        className="voice-stage-bg fixed inset-0 z-[44]"
        onClick={() => void toSide()}
      >
        <div className="voice-spotlight" />
        <div ref={spot} className="voice-spot" />
      </div>
      {mode !== "closed" ? (
        <VoicePanel
          key={session}
          mode={mode}
          planYear={year}
          onClose={close}
          onRetry={() => setSession((n) => n + 1)}
          onFocus={() => void toFocus(false)}
          onSide={() => void toSide()}
          onNavigate={act}
          onState={onState}
          character={character}
          onCharacter={chooseCharacter}
          listen={listen}
          onListen={onListen}
          quiet={quiet}
          onTalk={() => void ensureEars()}
          onReconnect={reconnect}
        />
      ) : null}
      <VoiceBuddy
        ref={buddy}
        character={character}
        state={avatar.state}
        level={avatar.level}
        open={mode !== "closed"}
        home={place}
        onClick={() => {
          if (modeRef.current === "closed") open();
          else if (modeRef.current === "side") void toFocus(false);
          else void buddy.current?.pulse();
        }}
      />
    </div>
  );
}
