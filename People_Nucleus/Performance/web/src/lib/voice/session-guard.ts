/**
 * The voice session's life with the panel (A-86). `@elevenlabs/react`'s
 * `startSession` returns nothing and reports a failed start (microphone
 * refused, a bad conversation token) through `onError`, so the panel cannot
 * await it; and the panel's session is minted by an async call, which may
 * finish after the panel has closed. This guard keeps the order straight:
 * start only while the panel is open, and only once; end only what was
 * started, and only once. React's strict-mode unmount and remount happens
 * before anything starts, so it ends nothing.
 */
export type SessionGuard = {
  /** The panel is (again) on screen. */
  mount: () => void;
  /** The panel left the screen: end the session if one was started. */
  unmount: (end: () => void) => void;
  /** Start once, and only while the panel is open. True if it started. */
  start: (begin: () => void) => boolean;
  /** End what was started, once (Close, or the panel leaving). */
  end: (finish: () => void) => void;
  /** The start failed: there is nothing to end. */
  failed: () => void;
};

export function sessionGuard(): SessionGuard {
  let open = true;
  let state: "idle" | "started" | "ended" = "idle";
  const end = (finish: () => void) => {
    if (state !== "started") return;
    state = "ended";
    finish();
  };
  return {
    mount: () => {
      open = true;
    },
    unmount: (finish) => {
      open = false;
      end(finish);
    },
    start: (begin) => {
      if (!open || state !== "idle") return false;
      state = "started";
      begin();
      return true;
    },
    end,
    failed: () => {
      if (state === "started") state = "ended";
    },
  };
}

/**
 * Whether a call ended by itself (ElevenLabs' 19-minute limit, A-110, or a
 * dropped connection) rather than by the person closing Alex: then the
 * next Tap to talk connects a new call.
 */
export function endedByItself(details: { reason: string }): boolean {
  return details.reason !== "user";
}

/** A failed voice start, said plainly; typing still works. */
export function voiceStartProblem(message: string, context?: unknown): string {
  const name =
    context && typeof context === "object" && "name" in context
      ? String((context as { name: unknown }).name)
      : "";
  const said = `${name} ${message}`;
  if (/NotAllowed|Permission|denied|dismissed/i.test(said)) {
    return "Alex can't hear you: the microphone is blocked. Allow it in the browser's address bar, or type instead.";
  }
  if (/NotFound|NotReadable|no (audio|microphone)|device/i.test(said)) {
    return "No microphone was found. Plug one in, or type instead.";
  }
  if (/token|unauthori[sz]ed|401|403|expired/i.test(said)) {
    return "Voice could not connect: the session has expired. Close and open Alex again, or type instead.";
  }
  return "Voice could not start. You can keep typing.";
}
