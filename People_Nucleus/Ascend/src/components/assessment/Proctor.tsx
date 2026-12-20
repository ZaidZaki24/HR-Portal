"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Expand, EyeOff, Layers, MonitorX, ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui";
import { MAX_VIOLATIONS, SERIOUS, type IntegrityKind } from "@/lib/integrity";

/* ==================================================================== *
 * Proctoring in the browser.
 *
 * The page cannot stop the candidate pressing Alt-Tab — nothing in a browser
 * can. It can require fullscreen, notice immediately when the candidate
 * leaves (another tab, another app, out of fullscreen), block copy, paste,
 * right-click and the usual shortcuts, and refuse to run in two tabs at
 * once. Every serious event is reported to the server, which keeps the
 * count and ends the paper at the limit, so a reload does not reset it.
 * ==================================================================== */

const CHANNEL = "ascend-assessment";

const fullscreenSupported = () =>
  typeof document !== "undefined" && Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen);

const isFullscreen = () => typeof document !== "undefined" && Boolean(document.fullscreenElement);

export async function enterFullscreen(): Promise<boolean> {
  if (!fullscreenSupported()) return false;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    return true;
  } catch {
    return false;
  }
}

export async function exitFullscreen() {
  if (isFullscreen()) await document.exitFullscreen().catch(() => {});
}

/** Shortcuts that copy, paste, save, print, view source or open dev tools. */
function blockedShortcut(e: KeyboardEvent): boolean {
  const key = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (key === "f12" || key === "printscreen") return true;
  if (mod && ["c", "v", "x", "a", "p", "s", "u"].includes(key)) return true;
  if (mod && e.shiftKey && ["i", "j", "c", "k"].includes(key)) return true;
  if (e.metaKey && e.altKey && ["i", "j", "c", "u"].includes(key)) return true;
  return false;
}

export interface ProctorState {
  /** Fullscreen is required but not currently on. */
  needsFullscreen: boolean;
  /** The assessment is already open in another tab of this browser. */
  otherTab: boolean;
  reenter: () => Promise<void>;
}

/**
 * Watches the page while `enabled`. `onEvent` receives every event; serious
 * ones are deduplicated here (leaving a tab fires blur, hidden and a
 * fullscreen exit together) and again on the server.
 */
export function useProctor({
  enabled,
  onEvent,
}: {
  enabled: boolean;
  onEvent: (kind: IntegrityKind) => void;
}): ProctorState {
  const [fullscreen, setFullscreen] = useState(isFullscreen());
  const [otherTab, setOtherTab] = useState(false);
  const lastSerious = useRef(0);
  const graceUntil = useRef(0);
  const report = useRef(onEvent);
  report.current = onEvent;

  const emit = useCallback((kind: IntegrityKind) => {
    const now = Date.now();
    if (now < graceUntil.current) return;
    if (SERIOUS.includes(kind)) {
      if (now - lastSerious.current < 2000) return;
      lastSerious.current = now;
    }
    report.current(kind);
  }, []);

  // A short grace period when proctoring starts or fullscreen is re-entered:
  // the browser's own fullscreen transition fires focus events.
  useEffect(() => {
    if (enabled) graceUntil.current = Date.now() + 1500;
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const onVisibility = () => {
      if (document.hidden) emit("tab_hidden");
    };
    const onBlur = () => {
      // Hidden already covers switching tabs; blur alone means another
      // window or app took focus.
      setTimeout(() => {
        if (!document.hidden && !document.hasFocus()) emit("window_blur");
      }, 300);
    };
    const onFullscreen = () => {
      const on = isFullscreen();
      setFullscreen(on);
      if (!on && fullscreenSupported()) emit("fullscreen_exit");
      if (on) graceUntil.current = Date.now() + 1200;
    };
    const block = (kind: IntegrityKind) => (e: Event) => {
      // Typing into the answer box is fine; moving text in or out is not.
      e.preventDefault();
      emit(kind);
    };
    const onCopy = block("copy");
    const onCut = block("copy");
    const onPaste = block("paste");
    const onMenu = block("context_menu");
    const onKey = (e: KeyboardEvent) => {
      if (blockedShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        emit("shortcut");
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    document.addEventListener("contextmenu", onMenu);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    setFullscreen(isFullscreen());
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("contextmenu", onMenu);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [enabled, emit]);

  // One tab at a time: a tab that opens later hears the earlier one answer
  // and stands down.
  useEffect(() => {
    if (!enabled || typeof BroadcastChannel === "undefined") return;
    const id = Math.random().toString(36).slice(2);
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<{ type: string; from: string }>) => {
      if (event.data.from === id) return;
      if (event.data.type === "hello") channel.postMessage({ type: "here", from: id });
      if (event.data.type === "here") {
        setOtherTab(true);
        emit("multiple_tabs");
      }
    };
    channel.postMessage({ type: "hello", from: id });
    return () => channel.close();
  }, [enabled, emit]);

  return {
    needsFullscreen: enabled && fullscreenSupported() && !fullscreen,
    otherTab,
    reenter: async () => {
      graceUntil.current = Date.now() + 1500;
      await enterFullscreen();
    },
  };
}

/* ------------------------------ the UI ------------------------------ */

export function ProctorRules({ accepted, onAccept, compact = false }: { accepted: boolean; onAccept: (v: boolean) => void; compact?: boolean }) {
  if (compact) {
    return (
      <div>
        <p className="flex items-center gap-2 text-support font-semibold">
          <ShieldCheck size={16} className="text-brand" /> Proctored
        </p>
        <p className="mt-1 text-support text-muted">
          Fullscreen, one tab, no copy-paste. Leaving counts: {MAX_VIOLATIONS - 1} warnings, then it ends.
        </p>
        <label className="mt-3 flex items-center gap-2 text-support font-medium">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => onAccept(e.target.checked)}
            className="h-4 w-4 accent-[var(--brand)]"
          />
          I agree to these rules
        </label>
      </div>
    );
  }
  const rules = [
    { icon: Expand, text: "The assessment runs in fullscreen." },
    { icon: EyeOff, text: "Don't switch tabs, windows or apps, or minimise the browser." },
    { icon: Copy, text: "Copy, paste, right-click and shortcuts are switched off." },
    { icon: Layers, text: "Open it in one tab only." },
  ];
  return (
    <div className="mt-5 rounded-xl bg-sunken p-4">
      <p className="flex items-center gap-2 text-support font-semibold">
        <ShieldCheck size={16} className="text-brand" /> This is a proctored assessment
      </p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {rules.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2 text-support text-muted">
            <Icon size={14} className="mt-0.5 shrink-0" /> {text}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-label leading-relaxed text-muted">
        Leaving the assessment is recorded. You get {MAX_VIOLATIONS - 1} warnings; the {ordinal(MAX_VIOLATIONS)} time,
        the assessment ends, is scored on what you answered, and is flagged to your administrator.
      </p>
      <label className="mt-3 flex items-center gap-2 text-support font-medium">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => onAccept(e.target.checked)}
          className="h-4 w-4 accent-[var(--brand)]"
        />
        I understand and agree to these rules
      </label>
    </div>
  );
}

const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

/** Full-screen blocking layer: re-enter fullscreen, or another tab is open. */
export function ProctorBlocker({ state }: { state: ProctorState }) {
  if (!state.otherTab && !state.needsFullscreen) return null;
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-canvas/95 p-6 backdrop-blur-sm" role="alertdialog" aria-modal="true">
      <div className="q-pop max-w-md rounded-2xl bg-surface p-7 text-center shadow-xl ring-1 ring-[var(--line-strong)]">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-warning-soft text-warning">
          {state.otherTab ? <Layers size={22} /> : <MonitorX size={22} />}
        </span>
        {state.otherTab ? (
          <>
            <h2 className="mt-4 text-title font-semibold">Assessment open in another tab</h2>
            <p className="mt-2 text-support leading-relaxed text-muted">
              It can only run in one tab. Close this one and continue in the other. This has been recorded.
            </p>
          </>
        ) : (
          <>
            <h2 className="mt-4 text-title font-semibold">Return to fullscreen</h2>
            <p className="mt-2 text-support leading-relaxed text-muted">
              The assessment is paused until you go back to fullscreen. Leaving it has been recorded.
            </p>
            <Button className="mt-5" onClick={() => void state.reenter()}>
              <Expand size={14} /> Back to fullscreen
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** The warning shown after a serious event. */
export function ProctorWarning({
  violations,
  onClose,
}: {
  violations: number;
  onClose: () => void;
}) {
  const left = MAX_VIOLATIONS - violations;
  return (
    <div className="fixed inset-0 z-[110] grid place-items-center bg-black/60 p-6" role="alertdialog" aria-modal="true">
      <div className="q-pop max-w-md rounded-2xl bg-surface p-7 text-center shadow-xl ring-1 ring-[var(--danger)]">
        <span className="q-shake mx-auto grid h-12 w-12 place-items-center rounded-full bg-danger-soft text-danger">
          <ShieldAlert size={22} />
        </span>
        <h2 className="mt-4 text-title font-semibold">
          Warning {violations} of {MAX_VIOLATIONS - 1}
        </h2>
        <p className="mt-2 text-support leading-relaxed text-muted">
          You left the assessment. This has been recorded.{" "}
          {left === 1
            ? "Leave once more and the assessment ends and is flagged."
            : `You can leave ${left - 1} more time${left - 1 === 1 ? "" : "s"} before it ends.`}
        </p>
        <Button className="mt-5" onClick={onClose}>
          Continue the assessment
        </Button>
      </div>
    </div>
  );
}
