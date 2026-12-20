"use client";

import { useEffect, useReducer, useRef, useState } from "react";

import { startEars, type Ears } from "@/lib/voice/ears";
import {
  SILENCE_STOP_MS,
  initial,
  next,
  remaining,
  sending,
  type ListenEvent,
} from "@/lib/voice/listening";

const MODE_WORDS = {
  paused: "Paused",
  standby: "Not listening",
  listening: "Listening",
  busy: "Alex is answering",
} as const;

export function ListeningLab() {
  const [state, dispatch] = useReducer(next, undefined, initial);
  const [ears, setEars] = useState<Ears | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [speechFrames, setSpeechFrames] = useState(0);
  const [now, setNow] = useState(0);
  const send = useRef((event: ListenEvent) => dispatch(event));

  // The clock: a tick four times a second while listening.
  useEffect(() => {
    if (state.mode !== "listening") return;
    const timer = setInterval(() => {
      const at = performance.now();
      setNow(at);
      send.current({ type: "tick", at });
    }, 250);
    return () => clearInterval(timer);
  }, [state.mode]);

  useEffect(() => () => void ears?.stop(), [ears]);

  async function start() {
    setProblem(null);
    try {
      const opened = await startEars({
        onSpeech: (at) => {
          setSpeechFrames((n) => n + 1);
          send.current({ type: "speech", at });
        },
      });
      setEars(opened);
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : "The microphone did not open.",
      );
    }
  }

  // Until the first tick of this listen, the whole silence window is left.
  const left = Math.ceil(
    (now < state.since ? SILENCE_STOP_MS : remaining(state, now)) / 1000,
  );

  return (
    <section
      aria-label="Listening check"
      className="glass mt-6 rounded-2xl p-5"
    >
      {!ears ? (
        <button
          type="button"
          onClick={start}
          className="bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 h-11 rounded-xl px-4 text-sm font-bold text-white outline-none focus-visible:ring-3"
        >
          Start the microphone
        </button>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => dispatch({ type: "tap", at: performance.now() })}
            className="bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 h-11 rounded-xl px-4 text-sm font-bold text-white outline-none focus-visible:ring-3"
          >
            Tap to talk
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "stop" })}
            className="border-border-strong hover:bg-surface-2 focus-visible:ring-ring/50 h-11 rounded-xl border px-4 text-sm font-semibold outline-none focus-visible:ring-3"
          >
            Stop
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "busy" })}
            className="border-border-strong hover:bg-surface-2 focus-visible:ring-ring/50 h-11 rounded-xl border px-4 text-sm font-semibold outline-none focus-visible:ring-3"
          >
            Pretend Alex answers
          </button>
          <button
            type="button"
            onClick={() =>
              dispatch({ type: "answered", at: performance.now() })
            }
            className="border-border-strong hover:bg-surface-2 focus-visible:ring-ring/50 h-11 rounded-xl border px-4 text-sm font-semibold outline-none focus-visible:ring-3"
          >
            Answer finished
          </button>
        </div>
      )}
      {problem ? (
        <p role="alert" className="text-danger mt-3 text-sm font-semibold">
          {problem}
        </p>
      ) : null}
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-ink-3">State</dt>
        <dd
          data-testid="listen-mode"
          data-mode={state.mode}
          className="font-semibold"
        >
          {MODE_WORDS[state.mode]}
        </dd>
        <dt className="text-ink-3">Sending to the speech service</dt>
        <dd data-testid="listen-sending">{sending(state) ? "Yes" : "No"}</dd>
        <dt className="text-ink-3">Last stop</dt>
        <dd data-testid="listen-stopped">
          {state.stopped === "silence"
            ? `${SILENCE_STOP_MS / 1000} seconds without speech`
            : state.stopped === "stop"
              ? "Stop"
              : "None yet"}
        </dd>
        <dt className="text-ink-3">Seconds left</dt>
        <dd className="tabular-nums">
          {state.mode === "listening" ? left : "Not counting"}
        </dd>
        <dt className="text-ink-3">Frames of speech heard</dt>
        <dd data-testid="speech-frames" className="tabular-nums">
          {speechFrames}
        </dd>
      </dl>
    </section>
  );
}
