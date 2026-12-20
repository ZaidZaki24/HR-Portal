/**
 * When Alex listens (A-92, A-113, A-328): a pure state machine, driven by the
 * panel and the launcher, so the rules can be tested without a microphone.
 *
 * - It starts listening only on Tap to talk; there is no wake word (A-328).
 * - It stops on Stop, or after 3 seconds without speech (A-113; was 4).
 *   Only speech counts: the speech detector decides, never loudness, so
 *   noise does not keep it listening.
 * - While Alex thinks or speaks the clock is paused; when it finishes, it
 *   listens again for a fresh 3 seconds, so a follow-up needs no tap.
 * - Hidden tab or the CPO's switch: paused, nothing heard at all.
 *
 * Audio goes to the speech service only while listening or busy (busy so
 * the person can still talk over Alex; ElevenLabs handles interruptions).
 * In standby nothing is heard.
 */

export const SILENCE_STOP_MS = 3000;

export type ListenMode = "paused" | "standby" | "listening" | "busy";

export type ListenState = {
  mode: ListenMode;
  /** When listening last started (a tap, or the end of an answer). */
  since: number;
  /** The last moment speech was heard while listening; 0 if none yet. */
  lastSpeech: number;
  hidden: boolean;
  switchedOff: boolean;
  /** Why it last stopped listening, for the screen and the tests. */
  stopped?: "stop" | "silence";
};

export type ListenEvent =
  | { type: "tap"; at: number }
  | { type: "stop" }
  | { type: "speech"; at: number }
  | { type: "tick"; at: number }
  | { type: "busy" }
  | { type: "answered"; at: number }
  | { type: "hidden" }
  | { type: "visible" }
  | { type: "switched"; on: boolean };

export function initial(): ListenState {
  return {
    mode: "standby",
    since: 0,
    lastSpeech: 0,
    hidden: false,
    switchedOff: false,
  };
}

function resting(state: ListenState): ListenMode {
  return state.hidden || state.switchedOff ? "paused" : "standby";
}

export function next(state: ListenState, event: ListenEvent): ListenState {
  switch (event.type) {
    case "tap":
      // Tapping while Alex speaks is talking over it: listening again.
      if (state.mode === "paused") return state;
      return {
        ...state,
        mode: "listening",
        since: event.at,
        lastSpeech: 0,
        stopped: undefined,
      };
    case "stop":
      if (state.mode !== "listening" && state.mode !== "busy") return state;
      return { ...state, mode: resting(state), stopped: "stop" };
    case "speech":
      return state.mode === "listening"
        ? { ...state, lastSpeech: event.at }
        : state;
    case "tick":
      if (state.mode !== "listening") return state;
      if (remaining(state, event.at) > 0) return state;
      return { ...state, mode: resting(state), stopped: "silence" };
    case "busy":
      return state.mode === "listening" ? { ...state, mode: "busy" } : state;
    case "answered":
      return state.mode === "busy"
        ? { ...state, mode: "listening", since: event.at, lastSpeech: 0 }
        : state;
    case "hidden": {
      const hidden = { ...state, hidden: true };
      return { ...hidden, mode: "paused" };
    }
    case "visible": {
      const shown = { ...state, hidden: false };
      return state.mode === "paused"
        ? { ...shown, mode: resting(shown) }
        : shown;
    }
    case "switched": {
      const switched = { ...state, switchedOff: !event.on };
      if (!event.on) return { ...switched, mode: "paused" };
      return state.mode === "paused"
        ? { ...switched, mode: resting(switched) }
        : switched;
    }
  }
}

/** Milliseconds left before it stops for silence (only while listening). */
export function remaining(state: ListenState, now: number): number {
  if (state.mode !== "listening") return SILENCE_STOP_MS;
  const from = Math.max(state.since, state.lastSpeech);
  return Math.max(0, SILENCE_STOP_MS - (now - from));
}

/** Whether audio may go to the speech service now. */
export function sending(state: ListenState): boolean {
  return state.mode === "listening" || state.mode === "busy";
}
