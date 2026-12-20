"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TempoTrack } from "@/lib/tempo";

/* ==================================================================== *
 * The Tempo player: one <audio> element for the whole learner area, so a
 * title keeps playing while the learner moves between Ascend pages.
 *
 * Listening is reported to the server every 15 seconds of real playback
 * (seconds the audio actually advanced, at any speed, never while paused or
 * buffering). After `autoPauseMinutes` of unbroken playback with no touch on
 * the controls the player pauses and asks whether anyone is still there —
 * only verified attention counts.
 * ==================================================================== */

type PlayerTrack = Pick<TempoTrack, "id" | "title" | "author" | "coverUrl" | "category" | "durationSeconds" | "audioUrl" | "keyTakeaways"> & {
  leader?: TempoTrack["leader"];
};

interface PlayerState {
  track: PlayerTrack | null;
  playing: boolean;
  time: number;
  duration: number;
  rate: number;
  volume: number;
  expanded: boolean;
  driveMode: boolean;
  autoPaused: boolean;
  capReached: boolean;
  /** The voice note playing, if one is — separate from the title and never credited. */
  voiceNoteFor: string | null;
}

interface PlayerApi extends PlayerState {
  play: (track: PlayerTrack, from?: number) => void;
  toggle: () => void;
  pause: () => void;
  seek: (t: number) => void;
  skip: (delta: number) => void;
  setRate: (r: number) => void;
  setVolume: (v: number) => void;
  setExpanded: (v: boolean) => void;
  setDriveMode: (v: boolean) => void;
  resumeFromAutoPause: () => void;
  playVoiceNote: (trackId: string, url: string) => void;
  stopVoiceNote: () => void;
  close: () => void;
  /** Bumps when the server records progress, so screens can refetch. */
  revision: number;
  autoPauseMinutes: number;
}

const PlayerContext = createContext<PlayerApi | null>(null);

export const useTempoPlayer = () => {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("useTempoPlayer must be used inside TempoPlayerProvider");
  return ctx;
};

/** For components that render outside the learner area too. */
export const useOptionalTempoPlayer = () => useContext(PlayerContext);

const HEARTBEAT_SECONDS = 15;

export function TempoPlayerProvider({ children, autoPauseMinutes = 30 }: { children: ReactNode; autoPauseMinutes?: number }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const voice = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<PlayerState>({
    track: null,
    playing: false,
    time: 0,
    duration: 0,
    rate: 1,
    volume: 0.9,
    expanded: false,
    driveMode: false,
    autoPaused: false,
    capReached: false,
    voiceNoteFor: null,
  });
  const [revision, setRevision] = useState(0);
  const trackRef = useRef<PlayerTrack | null>(null);
  const pending = useRef(0); // listened seconds not yet reported
  const unbroken = useRef(0); // listened seconds since the last touch on the controls
  const lastTime = useRef(0);

  const patch = useCallback((p: Partial<PlayerState>) => setState((s) => ({ ...s, ...p })), []);

  const report = useCallback(async (opts?: { pause?: boolean }) => {
    const track = trackRef.current;
    const el = audio.current;
    if (!track || !el) return;
    const seconds = pending.current;
    pending.current = 0;
    if (!seconds && !opts?.pause) return;
    try {
      const res = await fetch("/api/tempo/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          seconds
            ? { trackId: track.id, activeSeconds: Math.round(seconds * 10) / 10, position: el.currentTime }
            : { trackId: track.id, position: el.currentTime, pause: true },
        ),
        keepalive: true,
      });
      const data = (await res.json()) as { capReached?: boolean };
      if (data.capReached !== undefined) patch({ capReached: Boolean(data.capReached) });
      setRevision((r) => r + 1);
    } catch {
      // Lost heartbeat: put the seconds back so the next one carries them.
      pending.current += seconds;
    }
  }, [patch]);

  // One audio element for the life of the learner area.
  useEffect(() => {
    const el = new Audio();
    el.preload = "metadata";
    audio.current = el;
    const v = new Audio();
    voice.current = v;

    const onTime = () => {
      const now = el.currentTime;
      const delta = now - lastTime.current;
      lastTime.current = now;
      // Only forward progress of real playback counts — not seeks, not stalls.
      if (!el.paused && delta > 0 && delta < 2) {
        pending.current += delta;
        unbroken.current += delta;
      }
      patch({ time: now });
    };
    const onMeta = () => patch({ duration: el.duration || trackRef.current?.durationSeconds || 0 });
    const onPlay = () => patch({ playing: true });
    const onPause = () => {
      patch({ playing: false });
      void report({ pause: true });
    };
    const onEnded = () => {
      patch({ playing: false });
      void report();
    };
    const onSeeked = () => {
      lastTime.current = el.currentTime;
    };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnded);
    el.addEventListener("seeked", onSeeked);
    v.addEventListener("ended", () => patch({ voiceNoteFor: null }));
    return () => {
      el.pause();
      v.pause();
      el.src = "";
      v.src = "";
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("seeked", onSeeked);
    };
  }, [patch, report]);

  // Heartbeat and the auto-pause gate.
  useEffect(() => {
    const id = setInterval(() => {
      const el = audio.current;
      if (!el || el.paused) return;
      if (pending.current >= HEARTBEAT_SECONDS) void report();
      if (unbroken.current >= autoPauseMinutes * 60) {
        unbroken.current = 0;
        el.pause();
        patch({ autoPaused: true });
      }
    }, 1000);
    // Report what is outstanding when the page goes away.
    const flush = () => void report();
    window.addEventListener("pagehide", flush);
    return () => {
      clearInterval(id);
      window.removeEventListener("pagehide", flush);
    };
  }, [report, patch, autoPauseMinutes]);

  const touch = () => {
    unbroken.current = 0;
  };

  const api = useMemo<PlayerApi>(
    () => ({
      ...state,
      revision,
      autoPauseMinutes,
      play: (track, from) => {
        const el = audio.current;
        if (!el) return;
        voice.current?.pause();
        touch();
        if (trackRef.current?.id !== track.id) {
          void report();
          trackRef.current = track;
          el.src = track.audioUrl;
          el.currentTime = from ?? 0;
          lastTime.current = from ?? 0;
          patch({ track, time: from ?? 0, duration: track.durationSeconds, voiceNoteFor: null });
        }
        el.playbackRate = state.rate;
        el.volume = state.volume;
        void el.play().catch(() => patch({ playing: false }));
      },
      toggle: () => {
        const el = audio.current;
        if (!el || !trackRef.current) return;
        touch();
        if (el.paused) void el.play().catch(() => {});
        else el.pause();
      },
      pause: () => audio.current?.pause(),
      seek: (t) => {
        const el = audio.current;
        if (!el) return;
        touch();
        el.currentTime = Math.max(0, Math.min(t, el.duration || t));
        lastTime.current = el.currentTime;
        patch({ time: el.currentTime });
      },
      skip: (delta) => {
        const el = audio.current;
        if (!el) return;
        touch();
        el.currentTime = Math.max(0, Math.min(el.currentTime + delta, el.duration || el.currentTime + delta));
        lastTime.current = el.currentTime;
      },
      setRate: (r) => {
        if (audio.current) audio.current.playbackRate = r;
        touch();
        patch({ rate: r });
      },
      setVolume: (v) => {
        if (audio.current) audio.current.volume = v;
        patch({ volume: v });
      },
      setExpanded: (v) => patch({ expanded: v }),
      setDriveMode: (v) => patch({ driveMode: v, expanded: false }),
      resumeFromAutoPause: () => {
        touch();
        patch({ autoPaused: false });
        void audio.current?.play().catch(() => {});
      },
      playVoiceNote: (trackId, url) => {
        const v = voice.current;
        if (!v) return;
        audio.current?.pause();
        v.src = url;
        void v.play().catch(() => {});
        patch({ voiceNoteFor: trackId });
      },
      stopVoiceNote: () => {
        voice.current?.pause();
        patch({ voiceNoteFor: null });
      },
      close: () => {
        void report();
        audio.current?.pause();
        trackRef.current = null;
        patch({ track: null, playing: false, expanded: false, driveMode: false });
      },
    }),
    [state, revision, autoPauseMinutes, patch, report],
  );

  return <PlayerContext.Provider value={api}>{children}</PlayerContext.Provider>;
}
